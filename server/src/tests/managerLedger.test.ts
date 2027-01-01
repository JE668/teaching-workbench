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

before(async () => {
  await startServer();
});
after(async () => {
  await stopServer();
});

function seedReport(userId: number, month: string): number {
  const result = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('ledger ' + month, 'ledger:' + month.replace('-', ''), month, userId);
  return Number(result.lastInsertRowid);
}

describe('学管综合管理台账', () => {
  test('在册学生与剩余课时按学管汇总，续生率只认续生率明细', async () => {
    const token = await createUser('ledger-basic');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, student_status, manager, manager_no, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-18', 'S001', '张三', '小榄中学', '在读', '学管乙', 'X1', 10.5);
    register.run(reportId, '2026-12-18', 'S002', '李四', '小榄中学', '在读', '学管乙', 'X1', 4);
    register.run(reportId, '2026-12-18', 'S003', '王五', '古镇中学', '在读', '沈老师', 'X2', 8);
    // 更早的快照不参与：旧快照里的学生不能重复计数
    register.run(reportId, '2026-12-11', 'S009', '旧快照学生', '古镇中学', '在读', '沈老师', 'X2', 99);

    const detail = renewalDb.prepare(
      'INSERT INTO renewal_student_detail (report_id, student_id, student_name, manager, grade, renewed) VALUES (?, ?, ?, ?, ?, ?)',
    );
    detail.run(reportId, 'S001', '张三', '学管乙', '初二', 1);
    detail.run(reportId, 'S002', '李四', '学管乙', '初二', 0);
    detail.run(reportId, 'S003', '王五', '沈老师', '初一', 1);
    // 只有续生率记录、没有在册记录的学生也要出现，避免学管漏人
    detail.run(reportId, 'S004', '赵六', '学管丁', '初三', 0);

    const ledger = getManagerLedger(reportId);
    const zheng = ledger.rows.find((row) => row.manager === '学管乙');
    assert.ok(zheng);
    assert.equal(zheng.students, 2);
    assert.equal(zheng.hours, 14.5);
    assert.equal(zheng.renewStudents, 2);
    assert.equal(zheng.renewed, 1);
    assert.equal(zheng.notRenewed, 1);
    assert.equal(zheng.renewRate, 50);
    assert.deepEqual(zheng.notRenewedStudents, ['李四·初二']);

    const li = ledger.rows.find((row) => row.manager === '学管丁');
    assert.ok(li);
    assert.equal(li.students, 0);
    assert.equal(li.renewStudents, 1);
    assert.equal(li.renewRate, 0);
    // 旧快照的学生不进任何学管
    assert.equal(
      ledger.rows.some((row) => row.manager === '沈老师' && row.students === 2),
      false,
    );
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
    register.run(reportId, '2026-12-18', 'S001', '张三', '小榄中学', '在读', '学管乙', 'X1', 10);
    register.run(reportId, '2026-12-18', 'S002', '李四', '古镇中学', '在读', '沈老师', 'X2', 6);

    const coupon = renewalDb.prepare(
      'INSERT INTO renewal_deposit_coupon (report_id, employee, amount, created_at, use_status, pay_status, student_id, student_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    // 一张券挂两个不同学管的学生：金额各 250，张数两人各 1
    coupon.run(reportId, '学管乙', 500, '2026-11-20 10:00:00', '正常', '未支付', 'S001,S002', '张三,李四');
    // 一张只归学管乙
    coupon.run(reportId, '学管乙', 300, '2026-11-21 10:00:00', '正常', '未支付', 'S001', '张三');
    // 已支付与已取消都不算待收
    coupon.run(reportId, '学管乙', 999, '2026-11-22 10:00:00', '正常', '已支付', 'S001', '张三');
    coupon.run(reportId, '沈老师', 888, '2026-11-23 10:00:00', '已作废', '已取消', 'S002', '李四');

    const ledger = getManagerLedger(reportId);
    const zheng = ledger.rows.find((row) => row.manager === '学管乙');
    const lin = ledger.rows.find((row) => row.manager === '沈老师');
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
    perf.run(reportId, '学管乙(X49763)', 1200);
    perf.run(reportId, '学管乙(X49763)', 800);
    perf.run(reportId, '沈老师（X138492）', 500);

    const ledger = getManagerLedger(reportId);
    assert.equal(ledger.meta.perfSource, 'actual_perf');
    assert.equal(ledger.rows.find((row) => row.manager === '学管乙')?.perf, 2000);
    assert.equal(ledger.rows.find((row) => row.manager === '沈老师')?.perf, 500);
    assert.equal(ledger.totals.perf, 2500);

    const emptyReport = seedReport(userIdOf(token), '2026-11');
    const empty = getManagerLedger(emptyReport);
    assert.equal(empty.meta.perfSource, 'none');
    assert.equal(empty.totals.perf, null);
    assert.equal(
      empty.meta.notes.some((note) => note.includes('业绩')),
      true,
    );
  });

  test('本月退费只取最新统计月份、金额取绝对值、按业绩人员归到学管', async () => {
    const token = await createUser('ledger-refund');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const perf = renewalDb.prepare(
      'INSERT INTO renewal_actual_perf (report_id, person, renew_amount) VALUES (?, ?, ?)',
    );
    perf.run(reportId, '学管乙(X49763)', 1200);
    perf.run(reportId, '沈老师(X138492)', 500);

    const live = renewalDb.prepare(
      'INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, refund_amount) VALUES (?, ?, ?, ?, ?)',
    );
    // 同一学管两张退费合同：金额相加、合同数相加；退费金额是负数也要按绝对值算
    live.run(reportId, userIdOf(token), '2026-12', '学管乙(X49763)', -6000);
    live.run(reportId, userIdOf(token), '2026-12', '学管乙(X49763)', 200);
    // 11 月的历史退费不计进本月
    live.run(reportId, userIdOf(token), '2026-11', '学管乙(X49763)', 9000);
    // 没写业绩人员的退费行不进任何学管，避免造出一个空名学管
    live.run(reportId, userIdOf(token), '2026-12', '', 4820);

    const ledger = getManagerLedger(reportId);
    assert.equal(ledger.meta.refundMonth, '2026-12');
    const zheng = ledger.rows.find((row) => row.manager === '学管乙');
    assert.ok(zheng);
    assert.equal(zheng.refund, 6200);
    assert.equal(zheng.refundContracts, 2);
    // 有业绩表但这个月没退过费：写 0，不是 null
    const lin = ledger.rows.find((row) => row.manager === '沈老师');
    assert.ok(lin);
    assert.equal(lin.refund, 0);
    assert.equal(lin.refundContracts, 0);
    assert.equal(ledger.totals.refund, 6200);
    assert.equal(ledger.totals.refundContracts, 2);
    assert.equal(
      ledger.rows.some((row) => row.manager === ''),
      false,
    );
    assert.equal(
      ledger.meta.notes.some((note) => note.includes('退费') && note.includes('2026-12')),
      true,
    );

    // 整批没有业绩表：退费跟着业绩一起留空，说明只写一条，不重复两条空说明
    const bare = getManagerLedger(seedReport(userIdOf(token), '2026-11'));
    assert.equal(bare.meta.refundMonth, null);
    assert.equal(bare.totals.refund, null);
    assert.equal(
      bare.meta.notes.some((note) => note.includes('没有个人业绩统计')),
      true,
    );
  });

  test('停课课时与本月课消分开算，周转率只在有课消数据时给出', async () => {
    const token = await createUser('ledger-flow');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, grade, school, student_status, manager, manager_no, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-18', 'S001', '张三', '初二', '小榄中学', '在读', '学管乙', 'X1', 10);
    register.run(reportId, '2026-12-18', 'S002', '李四', '初二', '小榄中学', '停课', '学管乙', 'X1', 8);
    register.run(reportId, '2026-12-18', 'S003', '王五', '初一', '小榄中学', '停课', '学管乙', 'X1', 4.5);
    register.run(reportId, '2026-12-18', 'S004', '赵六', '初三', '古镇中学', '在读', '沈老师', 'X2', 6);

    const consume = renewalDb.prepare(
      'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, student_name, manager, manager_no, subject, consume_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    // 上月 100h 不能混进本月：只取 MAX(stat_month) 那一档
    consume.run(reportId, '2026-11', 'S001', '张三', '学管乙', 'X1', '数学', 100);
    consume.run(reportId, '2026-12', 'S001', '张三', '学管乙', 'X1', '数学', 3);
    // 同一学生同月两个科目：学生数只算一次，小时相加
    consume.run(reportId, '2026-12', 'S001', '张三', '学管乙', 'X1', '英语', 1);
    consume.run(reportId, '2026-12', 'S004', '赵六', '沈老师', 'X2', '语文', 0.5);

    const ledger = getManagerLedger(reportId);
    const zheng = ledger.rows.find((row) => row.manager === '学管乙');
    const lin = ledger.rows.find((row) => row.manager === '沈老师');
    assert.ok(zheng && lin);

    // 停课课时是剩余课时的子集：仍算在 22.5h 里，不重复扣减
    assert.equal(zheng.hours, 22.5);
    assert.equal(zheng.pausedStudents, 2);
    assert.equal(zheng.pausedHours, 12.5);
    assert.deepEqual([...zheng.pausedStudentList].sort(), ['李四·初二 8.0h', '王五·初一 4.5h']);
    assert.equal(zheng.consumeHours, 4);
    assert.equal(zheng.consumeStudents, 1);
    assert.equal(zheng.turnoverRate, 17.8);

    assert.equal(lin.pausedStudents, 0);
    assert.equal(lin.consumeHours, 0.5);
    assert.equal(lin.consumeStudents, 1);
    assert.equal(lin.turnoverRate, 8.3);

    assert.equal(ledger.totals.pausedStudents, 2);
    assert.equal(ledger.totals.pausedHours, 12.5);
    assert.equal(ledger.totals.consumeHours, 4.5);
    assert.equal(ledger.totals.consumeStudents, 2);
    assert.equal(ledger.totals.turnoverRate, 15.8);
    assert.equal(ledger.meta.consumeMonth, '2026-12');

    // 没有课消数据的批次：周转率留空，并在 notes 里说清楚，不拿 0 冒充「周转极慢」
    const noConsume = seedReport(userIdOf(token), '2026-10');
    renewalDb
      .prepare(
        'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, student_status, manager, manager_no, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(noConsume, '2026-10-18', 'S001', '张三', '小榄中学', '在读', '学管乙', 'X1', 10);
    const bare = getManagerLedger(noConsume);
    assert.equal(bare.rows[0].turnoverRate, null);
    assert.equal(bare.meta.consumeMonth, null);
    assert.equal(
      bare.meta.notes.some((note) => note.includes('课消')),
      true,
    );
  });

  test('学管台账按「业绩人员部门归属」过滤，非学管不进入学习管理部，合计一起重算', async () => {
    const token = await createUser('ledger-department');
    const userId = userIdOf(token);
    const reportId = seedReport(userId, '2026-12');
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, student_status, manager, manager_no, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-18', 'S001', '张三', '小榄中学', '在读', '学管乙', 'X1', 10);
    register.run(reportId, '2026-12-18', 'S002', '李四', '小榄中学', '在读', '外区顾问', 'X9', 20);
    const perf = renewalDb.prepare(
      'INSERT INTO renewal_actual_perf (report_id, person, renew_amount) VALUES (?, ?, ?)',
    );
    perf.run(reportId, '学管乙(X1)', 1200);
    perf.run(reportId, '外区顾问(X9)', 5000);
    // 业绩人员在「设置归属」里的部门：学管乙=学习管理部，外区顾问=学习规划部
    const manual = renewalDb.prepare(
      'INSERT INTO renewal_person_department (user_id, person, department) VALUES (?, ?, ?)',
    );
    manual.run(userId, '学管乙', '学习管理部');
    manual.run(userId, '外区顾问', '学习规划部');

    const ledger = getManagerLedger(reportId, { userId, department: '学习管理部' });
    assert.deepEqual(
      ledger.rows.map((row) => row.manager),
      ['学管乙'],
      '学管看板只留学习管理部人员',
    );
    assert.equal(
      ledger.rows.some((row) => row.manager === '外区顾问'),
      false,
    );
    assert.equal(ledger.totals.hours, 10, '合计只统计当前部门');
    assert.equal(ledger.totals.perf, 1200);
    assert.equal(ledger.meta.department, '学习管理部');
    assert.ok(ledger.meta.notes.some((note) => note.includes('学习管理部')));

    const all = getManagerLedger(reportId, { userId, department: '全部' });
    assert.equal(all.rows.length, 2);
    assert.equal(all.totals.hours, 30);
    assert.equal(all.totals.perf, 6200);
    assert.equal(getManagerLedger(reportId).rows.length, 2, '不传部门的旧调用仍返回全量，避免破坏历史报表');

    // 改了归属，下一次读取跟着变：把外区顾问设回学习管理部，他就可以进学管台账
    renewalDb
      .prepare('UPDATE renewal_person_department SET department = ? WHERE user_id = ? AND person = ?')
      .run('学习管理部', userId, '外区顾问');
    const changed = getManagerLedger(reportId, { userId, department: '学习管理部' });
    assert.equal(changed.rows.length, 2);
    assert.equal(changed.totals.perf, 6200);
  });
});
