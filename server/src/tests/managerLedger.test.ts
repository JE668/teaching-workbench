import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, createUser, userIdOf } from './helpers.js';
import { renewalDb } from '../renewal/db.js';
import { getManagerLedger } from '../renewal/managerLedger.js';

/**
 * 学管综合管理台账：一位学管一行。这里锁住四件容易读错的事：
 *   1) 在册学生与剩余课时只认最新余额快照；
 *   2) 续生率只按续生率明细自己的学管归，没有明细的学管不给编一个率；
 *   3) 未支付定金券按学生当前学管归，一张券挂两个学管的学生时金额平分、张数各记一次；
 *   4) 业绩表里写的是「姓名(工号)」，汇总前必须拆掉括号，否则永远对不上学管名。
 */

before(async () => { await startServer(); });
after(async () => { await stopServer(); });

function seedReport(userId: number, month: string): number {
  const result = renewalDb.prepare(
    'INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)',
  ).run('ledger ' + month, 'ledger:' + month.replace('-', ''), month, userId);
  return Number(result.lastInsertRowid);
}

describe('学管综合管理台账', () => {
  test('在册学生与剩余课时按学管汇总，续生率只认续生率明细', async () => {
    const token = await createUser('ledger-basic');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, student_status, manager, manager_no, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-18', 'S001', '张三', '小榄中学', '在读', '郑淼林', 'X1', 10.5);
    register.run(reportId, '2026-12-18', 'S002', '李四', '小榄中学', '在读', '郑淼林', 'X1', 4);
    register.run(reportId, '2026-12-18', 'S003', '王五', '古镇中学', '在读', '林碧桃', 'X2', 8);
    // 更早的快照不参与：旧快照里的学生不能重复计数
    register.run(reportId, '2026-12-11', 'S009', '旧快照学生', '古镇中学', '在读', '林碧桃', 'X2', 99);

    const detail = renewalDb.prepare(
      'INSERT INTO renewal_student_detail (report_id, student_id, student_name, manager, grade, renewed) VALUES (?, ?, ?, ?, ?, ?)',
    );
    detail.run(reportId, 'S001', '张三', '郑淼林', '初二', 1);
    detail.run(reportId, 'S002', '李四', '郑淼林', '初二', 0);
    detail.run(reportId, 'S003', '王五', '林碧桃', '初一', 1);
    // 只有续生率记录、没有在册记录的学生也要出现，避免学管漏人
    detail.run(reportId, 'S004', '赵六', '李文梅', '初三', 0);

    const ledger = getManagerLedger(reportId);
    const zheng = ledger.rows.find(row => row.manager === '郑淼林');
    assert.ok(zheng);
    assert.equal(zheng.students, 2);
    assert.equal(zheng.hours, 14.5);
    assert.equal(zheng.renewStudents, 2);
    assert.equal(zheng.renewed, 1);
    assert.equal(zheng.notRenewed, 1);
    assert.equal(zheng.renewRate, 50);
    assert.deepEqual(zheng.notRenewedStudents, ['李四·初二']);

    const li = ledger.rows.find(row => row.manager === '李文梅');
    assert.ok(li);
    assert.equal(li.students, 0);
    assert.equal(li.renewStudents, 1);
    assert.equal(li.renewRate, 0);
    // 旧快照的学生不进任何学管
    assert.equal(ledger.rows.some(row => row.manager === '林碧桃' && row.students === 2), false);
    assert.equal(ledger.totals.students, 3);
    assert.equal(ledger.totals.renewRate, 50);
    assert.equal(ledger.meta.snapshotDate, '2026-12-18');
  });

  test('未支付定金券按学生当前学管归：跨学管平分金额、张数各记一次', async () => {
    const token = await createUser('ledger-coupon');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, student_status, manager, manager_no, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-18', 'S001', '张三', '小榄中学', '在读', '郑淼林', 'X1', 10);
    register.run(reportId, '2026-12-18', 'S002', '李四', '古镇中学', '在读', '林碧桃', 'X2', 6);

    const coupon = renewalDb.prepare(
      'INSERT INTO renewal_deposit_coupon (report_id, employee, amount, created_at, use_status, pay_status, student_id, student_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    // 一张券挂两个不同学管的学生：金额各 250，张数两人各 1
    coupon.run(reportId, '郑淼林', 500, '2026-11-20 10:00:00', '正常', '未支付', 'S001,S002', '张三,李四');
    // 一张只归郑淼林
    coupon.run(reportId, '郑淼林', 300, '2026-11-21 10:00:00', '正常', '未支付', 'S001', '张三');
    // 已支付与已取消都不算待收
    coupon.run(reportId, '郑淼林', 999, '2026-11-22 10:00:00', '正常', '已支付', 'S001', '张三');
    coupon.run(reportId, '林碧桃', 888, '2026-11-23 10:00:00', '已作废', '已取消', 'S002', '李四');

    const ledger = getManagerLedger(reportId);
    const zheng = ledger.rows.find(row => row.manager === '郑淼林');
    const lin = ledger.rows.find(row => row.manager === '林碧桃');
    assert.ok(zheng && lin);
    assert.equal(zheng.depositUnpaid, 550);
    assert.equal(zheng.depositCoupons, 2);
    assert.equal(lin.depositUnpaid, 250);
    assert.equal(lin.depositCoupons, 1);
    // 合计是券自己的口径：80 张券就是 80 张，不因为跨学管被算成 113
    assert.equal(ledger.totals.depositUnpaid, 800);
    assert.equal(ledger.meta.couponCount, 2);
    assert.equal(ledger.meta.couponAmount, 800);
  });

  test('业绩按「姓名(工号)」拆姓名汇总；没有业绩表时留空并说明', async () => {
    const token = await createUser('ledger-perf');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const perf = renewalDb.prepare(
      'INSERT INTO renewal_actual_perf (report_id, person, renew_amount) VALUES (?, ?, ?)',
    );
    perf.run(reportId, '郑淼林(X49763)', 1200);
    perf.run(reportId, '郑淼林(X49763)', 800);
    perf.run(reportId, '林碧桃（X138492）', 500);

    const ledger = getManagerLedger(reportId);
    assert.equal(ledger.meta.perfSource, 'actual_perf');
    assert.equal(ledger.rows.find(row => row.manager === '郑淼林')?.perf, 2000);
    assert.equal(ledger.rows.find(row => row.manager === '林碧桃')?.perf, 500);
    assert.equal(ledger.totals.perf, 2500);

    const emptyReport = seedReport(userIdOf(token), '2026-11');
    const empty = getManagerLedger(emptyReport);
    assert.equal(empty.meta.perfSource, 'none');
    assert.equal(empty.totals.perf, null);
    assert.equal(empty.meta.notes.some(note => note.includes('业绩')), true);
  });
});
