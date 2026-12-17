import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getActionList } from '../renewal/actionList.js';

initRenewalDb();

function seed(): number {
  renewalDb.exec('DELETE FROM renewal_report;');
  const report = renewalDb.prepare(
    "INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES ('actions.xlsx', 1, '2026-12', '中心A', 0, 0, 'committed', 521)",
  ).run();
  const reportId = Number(report.lastInsertRowid);
  const hours = renewalDb.prepare(
    'INSERT INTO renewal_remaining_hours (report_id, student_name, student_id, grade, subject, student_status, subject_status, remaining_hours, manager) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  hours.run(reportId, '张三', 'S1', '初二', '数学', '在读', '在读', 3, '李学管');
  hours.run(reportId, '李四', 'S2', '初三', '英语', '在读', '在读', 9, '王学管');
  hours.run(reportId, '王五', 'S3', '初一', '物理', '在读', '在读', 20, '李学管');
  const coupon = renewalDb.prepare(
    'INSERT INTO renewal_deposit_coupon (report_id, employee, amount, created_at, pay_status, student_id, student_name, grade, use_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  coupon.run(reportId, '李学管', 500, '2026-12-01T10:00:00+08:00', '未支付', 'S1', '张三', '初二', '未使用');
  coupon.run(reportId, '王学管', 1000, '2026-12-16T09:00:00+08:00', '未支付', 'S4', '赵六', '初二', '未使用');
  coupon.run(reportId, '王学管', 800, '2026-12-02T09:00:00+08:00', '已支付', 'S5', '钱七', '初三', '未使用');
  return reportId;
}

test('今日行动：课时见底与未支付定金合并且按紧急度排序，券龄按传入日期算', () => {
  const reportId = seed();
  const payload = getActionList(reportId, '2026-12-17');
  assert.equal(payload.date, '2026-12-17');
  assert.deepEqual(payload.items.map((item) => item.key), [
    'hours:id:S1:数学',
    'hours:id:S2:英语',
    'deposit:1',
    'deposit:2',
  ]);
  const [zhang, li, coupon1, coupon2] = payload.items;
  assert.equal(zhang.rank, 0);
  assert.equal(zhang.advice, '本周内约谈续科');
  assert.equal(zhang.alsoOther, true);
  assert.equal(li.rank, 1);
  assert.equal(li.remainingHours, 9);
  assert.equal(coupon1.ageDays, 16);
  assert.equal(coupon1.advice, '今天催付（建券超 7 天易流失）');
  assert.equal(coupon1.alsoOther, true);
  assert.equal(coupon2.ageDays, 1);
  assert.equal(coupon2.advice, '提醒家长完成支付');
  assert.deepEqual({ ...payload.stats }, {
    urgent5: 1,
    hours10: 2,
    hoursStudents: 2,
    depositCount: 2,
    depositAmount: 1500,
    oldDeposits: 1,
    students: 3,
    bothStudents: 1,
    bothItems: 2,
  });
});

test('今日行动：日期非法回落今天；没有课时或券时返回空清单而不是报错', () => {
  const reportId = seed();
  const fallback = getActionList(reportId, '2026-02-30');
  assert.match(fallback.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(fallback.date, '2026-02-30');
  renewalDb.exec('DELETE FROM renewal_remaining_hours; DELETE FROM renewal_deposit_coupon;');
  const empty = getActionList(reportId, '2026-12-17');
  assert.deepEqual(empty.items, []);
  assert.equal(empty.stats.students, 0);
});
