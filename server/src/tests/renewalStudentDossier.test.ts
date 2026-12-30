import './setup.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { initRenewalActions } from '../renewal/actionRoutes.js';
import { getStudentDossier } from '../renewal/studentDossier.js';

const ME = 43;
const DATE = '2026-12-24';
initRenewalDb();
initRenewalActions();

function report(userId = ME, month = '2026-12', center = '中心A'): number {
  return Number(
    renewalDb
      .prepare(
        "INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, uploaded_by, uploaded_at, row_count, status) VALUES ('dossier.xlsx', 100, ?, ?, ?, '2026-12-22T09:00:00Z', 1, 'committed')",
      )
      .run(month, center, userId).lastInsertRowid,
  );
}
function subject(
  reportId: number,
  studentId: string,
  name: string,
  subjectName: string,
  hours: number,
  renewed: number | null,
): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, teacher, manager, grade, subject_group, subject, remaining_hours, last_month_subject_status, course_product, subject_renewed, renew_product, renew_hours, source_row) VALUES (?, ?, ?, '赵老师', '李学管', '初二', '数学组', ?, ?, '在读', '1对1', ?, '1对1', ?, 1)",
    )
    .run(reportId, studentId, name, subjectName, hours, renewed, renewed === 1 ? 20 : 0);
}
function balance(
  reportId: number,
  studentId: string,
  name: string,
  subjectName: string,
  hours: number,
  snapshot: string,
  status = '在读',
): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, subject, subject_status, remaining_hours, fetched_at) VALUES (?, ?, ?, ?, '初二', '李学管', ?, ?, ?, ?)",
    )
    .run(reportId, snapshot, studentId, name, subjectName, status, hours, snapshot + 'T08:00:00Z');
}
function plan(
  reportId: number,
  studentId: string,
  name: string,
  subjectName: string,
  hours: number,
  week = '2026-12-21',
): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, grade, manager, teacher, subject, product_type, student_status, charge_status, course_num, plan_hours, fetched_at) VALUES (?, ?, '2026-12-27', ?, ?, '初二', '李学管', '赵老师', ?, '1对1', '在读', '已排', 1, ?, '2026-12-23T08:00:00Z')",
    )
    .run(reportId, week, studentId, name, subjectName, hours);
}
function coupon(reportId: number, studentIds: string, name: string, amount: number): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_deposit_coupon (report_id, employee, amount, created_at, use_status, contract_no, pay_status, student_id, student_name, grade, intended_grade) VALUES (?, '王老师', ?, '2026-12-01', '未使用', 'HT-1', '已支付', ?, ?, '初二', '初三')",
    )
    .run(reportId, amount, studentIds, name);
}
function attendance(
  ownerId: number,
  snapshot: string,
  month: string,
  studentId: string,
  name: string,
  subjectName: string,
  hours: number,
  charged: number,
): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_id, course_date, duration_hours, student_id, student_name, subject, attend_status, charged, paid_at) VALUES (?, ?, ?, ?, ?, '2026-12-20', ?, ?, ?, ?, '已上课', ?, ?)",
    )
    .run(
      ownerId,
      month,
      snapshot,
      snapshot + 'T09:00:00Z',
      'C-' + Math.random(),
      hours,
      studentId,
      name,
      subjectName,
      charged,
      charged ? '2026-12-20T10:00:00Z' : null,
    );
}

beforeEach(() => {
  renewalDb.exec(
    'DELETE FROM renewal_action_followup; DELETE FROM renewal_personal_attendance; DELETE FROM renewal_plan_course; DELETE FROM renewal_plan_balance; DELETE FROM renewal_student_register; DELETE FROM renewal_deposit_coupon; DELETE FROM renewal_live_perf; DELETE FROM renewal_student_detail; DELETE FROM renewal_subject_detail; DELETE FROM renewal_report;',
  );
});

test('档案按学生 ID 汇总续科续生、最新余额、排课、逐节考勤和跟进，多值券号精准拆分', () => {
  const r = report();
  subject(r, 'S1', '张三', '数学', 8, 1);
  subject(r, 'S1', '张三', '英语', 5, null);
  subject(r, 'S2', '李四', '数学', 99, 0);
  renewalDb
    .prepare(
      "INSERT INTO renewal_student_detail (report_id, student_id, student_name, manager, grade, first_enroll_date, type, course_product, renewed, renew_time) VALUES (?, 'S1', '张三', '李学管', '初二', '2025-09-01', '续费', '1对1', 0, NULL)",
    )
    .run(r);
  renewalDb
    .prepare(
      "INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, grade, manager, school, student_status, rest_quantity) VALUES (?, '2026-12-10', 'S1', '张三', '初二', '李学管', '实验中学', '在读', 99)",
    )
    .run(r);
  renewalDb
    .prepare(
      "INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, grade, manager, school, student_status, rest_quantity) VALUES (?, '2026-12-23', 'S1', '张三', '初二', '李学管', '实验中学', '在读', 18)",
    )
    .run(r);
  balance(r, 'S1', '张三', '数学', 12, '2026-12-23');
  balance(r, 'S1', '张三', '英语', 2, '2026-12-23', '待开课');
  balance(r, 'S1', '张三', '数学', 77, '2026-12-10');
  balance(r, 'S2', '李四', '数学', 66, '2026-12-23');
  plan(r, 'S1', '张三', '数学', 1.5);
  plan(r, 'S1', '张三', '英语', 0.5);
  plan(r, 'S2', '李四', '数学', 8);
  coupon(r, 'S2, S1', '张三', 500);
  coupon(r, 'S2', '张三', 800);
  renewalDb
    .prepare(
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, student, grade, contract_type, product_type, new_amount, renew_amount, total_amount, fetched_at) VALUES (?, ?, '2026-12', '王老师', '张三', '初二', '续费合同', '一对多', 0, 500, 500, '2026-12-22T09:00:00Z')",
    )
    .run(r, ME);
  renewalDb
    .prepare(
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, student, grade, contract_type, product_type, new_amount, renew_amount, total_amount, fetched_at) VALUES (?, ?, '2026-12', '王老师', '张三', '初二', '续费合同', '班课', 0, 300, 300, '2026-12-22T09:00:00Z')",
    )
    .run(r, ME);
  renewalDb
    .prepare(
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, student, grade, contract_type, product_type, new_amount, renew_amount, total_amount, fetched_at) VALUES (?, ?, '2026-12', '王老师', '张三', '初三', '续费合同', '一对一', 0, 999, 999, '2026-12-22T09:00:00Z')",
    )
    .run(r, ME);
  attendance(ME, '2026-12-15', '2026-12', 'S1', '张三', '数学', 9, 1);
  attendance(ME + 1, '2026-12-29', '2026-12', 'S1', '张三', '数学', 9, 1);
  attendance(ME, '2026-12-23', '2026-12', 'S1', '张三', '数学', 1.5, 1);
  attendance(ME, '2026-12-23', '2026-12', 'S1', '张三', '英语', 1, 1);
  attendance(ME, '2026-12-23', '2026-12', 'S1', '张三', '数学', 2, 0);
  renewalDb
    .prepare(
      "INSERT INTO renewal_action_followup (user_id, action_key, source_report_id, action_date, student_id, student_name, kind, owner, assignee, status, channel, note, next_follow_date) VALUES (?, 'hours:S1:数学', ?, ?, 'S1', '张三', 'hours', '李学管', '王顾问', 'scheduled', 'phone', '周六沟通', '2026-12-27')",
    )
    .run(ME, r, DATE);
  const d = getStudentDossier(r, ME, ' S1 ', DATE);
  assert.equal(d.studentId, 'S1');
  assert.equal(d.identity.name, '张三');
  assert.equal(d.identity.grade, '初二');
  assert.equal(d.identity.manager, '李学管');
  assert.equal(d.blocks.rates.status, 'ok');
  assert.equal(d.blocks.rates.cutoff, '2026-12-22T09:00:00Z');
  assert.deepEqual(
    d.blocks.rates.subjectRows.map((x) => [x.subject, x.renewed]),
    [
      ['数学', true],
      ['英语', null],
    ],
  );
  assert.equal(d.blocks.rates.student?.renewed, false);
  assert.equal(d.blocks.balance.status, 'ok');
  assert.equal(d.blocks.balance.snapshotDate, '2026-12-23');
  assert.equal(d.blocks.balance.register?.restQuantity, 18);
  assert.equal(d.blocks.balance.totals.subjectHours, 14);
  assert.equal(d.blocks.balance.totals.studentHours, 18);
  assert.equal(d.blocks.balance.totals.studentSource, 'register');
  assert.equal(d.blocks.balance.totals.registerHours, 18);
  assert.equal(d.blocks.balance.totals.unallocatedHours, 4);
  assert.equal(d.blocks.balance.totals.pendingContractHours, 2);
  assert.equal(d.blocks.balance.totals.hasUnallocatedContract, true);
  assert.equal(d.blocks.plans.weeks.length, 1);
  assert.equal(d.blocks.plans.weeks[0].plannedHours, 2);
  assert.equal(d.blocks.plans.weeks[0].courseNum, 2);
  assert.equal(d.blocks.deposit.status, 'ok');
  assert.equal(d.blocks.deposit.reportCouponCount, 2);
  assert.deepEqual(
    d.blocks.deposit.rows.map((x) => x.amount),
    [500],
  );
  assert.equal(d.blocks.deposit.fallbackFromReportId, null);
  assert.equal(d.blocks.performance.status, 'unlinked');
  assert.equal(d.blocks.performance.idLinked, false);
  assert.equal(d.blocks.performance.rows.length, 2);
  assert.equal(
    d.blocks.performance.rows.reduce((s, x) => s + x.totalAmount, 0),
    800,
  );
  assert.equal(d.blocks.attendance.status, 'ok');
  assert.equal(d.blocks.attendance.snapshotDate, '2026-12-23');
  assert.equal(d.blocks.attendance.rows.length, 3);
  assert.equal(d.blocks.attendance.chargedHours, 2.5);
  assert.equal(d.blocks.actions.records.length, 1);
  assert.equal(d.blocks.actions.records[0].status, 'scheduled');
  assert.equal(d.blocks.actions.records[0].assignee, '王顾问');
  assert.equal(d.blocks.actions.records[0].note, '周六沟通');
});

test('有源但没记录或没 ID 时显式 no_record/unlinked，不用姓名猜关联，也不把空当零', () => {
  const r = report();
  subject(r, 'S1', '张三', '数学', 8, 0);
  balance(r, 'S2', '李四', '数学', 10, '2026-12-23');
  plan(r, 'S2', '李四', '数学', 1);
  coupon(r, 'S2', '张三', 500);
  renewalDb
    .prepare(
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, student, grade, contract_type, total_amount) VALUES (?, ?, '2026-12', '王老师', '张三', '初三', '续费合同', 500)",
    )
    .run(r, ME);
  attendance(ME, '2026-12-23', '2026-12', 'S2', '李四', '数学', 1, 1);
  const d = getStudentDossier(r, ME, 'S1', DATE);
  assert.equal(d.blocks.balance.status, 'no_record');
  assert.ok(d.blocks.balance.snapshotDate);
  assert.equal(d.blocks.balance.totals.studentHours, null);
  assert.equal(d.blocks.balance.totals.unallocatedHours, null);
  assert.equal(d.blocks.balance.totals.studentSource, 'none');
  assert.equal(d.blocks.plans.status, 'no_record');
  assert.equal(d.blocks.plans.weeks.length, 0);
  assert.equal(d.blocks.deposit.status, 'unlinked');
  assert.equal(d.blocks.deposit.rows.length, 0);
  assert.equal(d.blocks.deposit.reportCouponCount, 1);
  assert.ok(d.blocks.deposit.reason);
  assert.equal(d.blocks.performance.status, 'no_record');
  assert.equal(d.blocks.performance.rows.length, 0);
  assert.equal(d.blocks.performance.idLinked, false);
  assert.equal(d.blocks.attendance.status, 'no_record');
  assert.equal(d.blocks.attendance.rows.length, 0);
  assert.equal(d.blocks.attendance.chargedHours, 0);
  assert.ok(d.blocks.attendance.snapshotDate);
  assert.deepEqual(d.blocks.actions.items, []);
  assert.deepEqual(d.blocks.actions.records, []);
});

test('同批次未存券时可追溯同账号同月同中心最近已提交批次的券，跨账号副本不参与', () => {
  const own = report();
  subject(own, 'S1', '张三', '数学', 8, 0);
  const earlier = report(ME, '2026-12', '中心A');
  coupon(earlier, 'S1', '张三', 200);
  const newer = report(ME, '2026-12', '中心A');
  coupon(newer, 'S1', '张三', 500);
  const otherOwner = report(ME + 1, '2026-12', '中心A');
  coupon(otherOwner, 'S1', '张三', 900);
  renewalDb.prepare("UPDATE renewal_deposit_coupon SET pay_status = '已支付' WHERE report_id = ?").run(newer);
  // 只有同月、同中心、同账号的已提交批次可回退；不同月份不混用。
  const otherMonth = report(ME, '2026-11', '中心A');
  coupon(otherMonth, 'S1', '张三', 700);
  const d = getStudentDossier(own, ME, 'S1', DATE);
  assert.equal(d.blocks.deposit.status, 'ok');
  assert.equal(d.blocks.deposit.fallbackFromReportId, newer);
  assert.deepEqual(
    d.blocks.deposit.rows.map((x) => x.amount),
    [500],
  );
  const noBackup = report(ME, '2026-12', '中心B');
  subject(noBackup, 'S1', '张三', '数学', 8, 0);
  const empty = getStudentDossier(noBackup, ME, 'S1', DATE);
  assert.equal(empty.blocks.deposit.status, 'missing');
  assert.equal(empty.blocks.deposit.fallbackFromReportId, null);
  assert.equal(empty.blocks.rates.status, 'ok');
  assert.equal(empty.blocks.balance.status, 'missing');
  assert.equal(empty.blocks.plans.status, 'missing');
  assert.equal(empty.blocks.attendance.status, 'missing');
  assert.equal(empty.blocks.performance.status, 'missing');
});

test('档案按账号隔离并校验 reportId、学生 ID 与日期回退', () => {
  const mine = report();
  subject(mine, 'S1', '张三', '数学', 8, 0);
  assert.throws(
    () => getStudentDossier(mine, ME + 1, 'S1', DATE),
    (e: unknown) => (e as { statusCode?: number }).statusCode === 404,
  );
  for (const bad of [undefined, '', '   ', 'x'.repeat(129), 'S\n1']) {
    assert.throws(
      () => getStudentDossier(mine, ME, bad, DATE),
      (e: unknown) => (e as { statusCode?: number }).statusCode === 400,
    );
  }
  assert.throws(
    () => getStudentDossier(mine, ME, 'UNKNOWN', DATE),
    (e: unknown) => (e as { statusCode?: number }).statusCode === 404,
  );
  assert.throws(
    () => getStudentDossier(999999, ME, 'S1', DATE),
    (e: unknown) => (e as { statusCode?: number }).statusCode === 404,
  );
  assert.match(getStudentDossier(mine, ME, 'S1', '2026-02-31').date, /^\d{4}-\d{2}-\d{2}$/);
});
