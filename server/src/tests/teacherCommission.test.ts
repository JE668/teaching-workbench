import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getTeacherCommission, saveCommissionSplit, clearCommissionSplit } from '../renewal/teacherCommission.js';

initRenewalDb();
const USER = 707;
function newReport(owner = USER): number {
  const r = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at) VALUES ('t', NULL, 1, '2026-12', '测试中心', ?, 0, 0, 'committed', '', '2026-12-10 08:00:00')",
    )
    .run(owner);
  return Number(r.lastInsertRowid);
}
function perf(
  reportId: number,
  student: string,
  grade: string,
  renew: number,
  opts: { bonus?: string; type?: string } = {},
): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, person_no, student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount, live_income_amount, live_refund_amount, total_amount, bonus_type, source_row) VALUES (?, ?, '2026-12', '学管甲', 'M1', ?, ?, ?, '一对一', 0, ?, 0, 0, 0, ?, ?, 1)",
    )
    .run(reportId, USER, student, grade, opts.type ?? '续费合同', renew, renew, opts.bonus ?? 'USER_USER');
}
function consume(
  reportId: number,
  month: string,
  studentId: string,
  student: string,
  grade: string,
  teacher: string,
  no: string,
  subject: string,
  hours: number,
  opts: { product?: string; fetchedAt?: string } = {},
): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, student_name, grade, subject, teacher, teacher_no, product_type, consume_hours, fetched_at, source_row) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
    )
    .run(
      reportId,
      month,
      studentId,
      student,
      grade,
      subject,
      teacher,
      no,
      opts.product ?? '1对1',
      hours,
      opts.fetchedAt ?? '2026-12-10T08:00:00Z',
    );
}

test('教师续费提成：3月/9月起累计、只认最新授课快照、默认均分且未分配不丢', () => {
  const reportId = newReport();
  const stale = newReport();
  perf(reportId, '学生甲', '初三', 1000);
  perf(reportId, '学生甲', '初三', 500);
  perf(reportId, '学生乙', '初二', 1000);
  perf(reportId, '学生丙', '初一', 400);
  perf(reportId, '学生丁', '初三', 500);
  perf(reportId, '机构', '初三', 9999, { bonus: 'USER_CAMPUS' });
  perf(reportId, '学生戊', '初一', 888, { type: '新签合同' });
  consume(reportId, '2026-03', 'id-a', '学生甲', '初三', '老师A', 'T1', '数学', 30);
  consume(reportId, '2026-09', 'id-a', '学生甲', '初三', '老师A', 'T1', '数学', 20);
  consume(reportId, '2026-12', 'id-a', '学生甲', '初三', '老师A', 'T1', '数学', 10);
  consume(stale, '2026-12', 'id-a', '学生甲', '初三', '老师A', 'T1', '数学', 100, {
    fetchedAt: '2026-12-01T00:00:00Z',
  });
  renewalDb
    .prepare("UPDATE renewal_month_consume SET fetched_at = '2026-12-02T00:00:00Z' WHERE report_id = ?")
    .run(stale);
  renewalDb
    .prepare(
      "UPDATE renewal_month_consume SET fetched_at = '2026-12-01T00:00:00Z' WHERE report_id = ? AND stat_month = '2026-12' AND student_id = 'id-a' AND consume_hours = 100",
    )
    .run(reportId);
  consume(reportId, '2026-11', 'id-a', '学生甲', '初三', '老师B', 'T2', '英语', 20);
  consume(reportId, '2026-12', 'id-a', '学生甲', '初三', '老师B', 'T2', '英语', 20);
  consume(reportId, '2026-12', 'id-b', '学生乙', '初二', '老师C', 'T3', '数学', 5);
  consume(reportId, '2026-09', 'id-b', '学生乙', '初二', '老师C', 'T3', '数学', 10);
  consume(reportId, '2026-12', 'id-b', '学生乙', '初二', '老师D', 'T4', '物理', 5);
  consume(reportId, '2026-10', 'id-b', '学生乙', '初二', '老师D', 'T4', '物理', 10);
  consume(reportId, '2026-12', 'id-b', '学生乙', '初二', '老师D', 'T4', '物理', 50, { product: '班课' });
  consume(reportId, '2026-12', 'id-d1', '学生丁', '初三', '老师C', 'T3', '数学', 8);
  consume(reportId, '2026-09', 'id-d2', '学生丁', '初三', '老师D', 'T4', '数学', 8);

  const board = getTeacherCommission(reportId, 'sep');
  assert.equal(board.sinceMonth, '2026-09');
  assert.equal(board.rate, 2);
  assert.deepEqual(board.totals, {
    eligibleRenewAmount: 3400,
    allocatedAmount: 2500,
    unassignedAmount: 900,
    commission: 50,
    students: 4,
    assignedStudents: 2,
    unassignedStudents: 2,
  });
  const jia = board.rows.find((r) => r.studentName === '学生甲')!;
  assert.equal(jia.eligibleRenewAmount, 1500);
  assert.deepEqual(
    jia.allocations
      .map((a) => [a.teacherName, a.share, a.allocatedAmount, a.commission, a.currentMonthHours, a.cumulativeHours])
      .sort(),
    [
      ['老师A', 0.5, 750, 15, 10, 30],
      ['老师B', 0.5, 750, 15, 20, 40],
    ].sort(),
  );
  assert.equal(board.rows.find((r) => r.studentName === '学生丙')!.unassigned?.reason, 'student_not_found');
  assert.equal(board.rows.find((r) => r.studentName === '学生丁')!.unassigned?.reason, 'ambiguous_student');
  assert.equal(board.teachers.length, 4);
  const march = getTeacherCommission(reportId, 'mar');
  assert.equal(march.sinceMonth, '2026-03');
  assert.equal(march.rows.find((r) => r.studentName === '学生甲')!.allocations[0].cumulativeHours, 60);
});

test('比例保存按当前老师校验，归一化后更新金额与提成，恢复默认回到均分', () => {
  const reportId = newReport();
  perf(reportId, '学生己', '初三', 1000);
  consume(reportId, '2026-12', 'id-e', '学生己', '初三', '老师A', 'T1', '数学', 10);
  consume(reportId, '2026-12', 'id-e', '学生己', '初三', '老师B', 'T2', '数学', 20);
  consume(reportId, '2026-12', 'id-e', '学生己', '初三', '老师C', 'T3', '英语', 30);
  let board = getTeacherCommission(reportId, 'sep');
  const row = board.rows[0];
  assert.deepEqual(
    row.allocations.map((a) => a.allocatedAmount),
    [333.33, 333.33, 333.34],
  );
  assert.deepEqual(
    row.allocations.map((a) => a.commission),
    [6.67, 6.67, 6.66],
  );
  assert.equal(board.totals.commission, 20);
  const weights = row.allocations.map((a) => ({
    teacherKey: a.teacherKey,
    weight: a.teacherName === '老师A' ? 10 : a.teacherName === '老师B' ? 20 : 70,
  }));
  board = saveCommissionSplit(reportId, USER, row.studentKey, weights, 'mar');
  assert.equal(board.since, 'mar');
  assert.equal(board.rows[0].splitSource, 'ratio');
  assert.deepEqual(
    Object.fromEntries(board.rows[0].allocations.map((a) => [a.teacherName, [a.allocatedAmount, a.commission]])),
    { 老师A: [100, 2], 老师B: [200, 4], 老师C: [700, 14] },
  );
  assert.equal(
    getTeacherCommission(reportId).rows[0].allocations.find((a) => a.teacherName === '老师C')?.allocatedAmount,
    700,
  );
  assert.throws(() => saveCommissionSplit(reportId, USER, row.studentKey, weights.slice(0, 2)), /每位上课老师/);
  assert.throws(
    () =>
      saveCommissionSplit(
        reportId,
        USER,
        row.studentKey,
        weights.map((w) => ({ ...w, weight: 0 })),
      ),
    /大于 0/,
  );
  assert.throws(
    () =>
      saveCommissionSplit(
        reportId,
        USER,
        row.studentKey,
        weights.map((w, i) => (i === 0 ? { ...w, weight: -1 } : w)),
      ),
    /负数/,
  );
  assert.throws(
    () => saveCommissionSplit(reportId, USER, row.studentKey, [...weights, { teacherKey: 'other', weight: 10 }]),
    /无效老师/,
  );
  clearCommissionSplit(reportId, row.studentKey);
  assert.equal(getTeacherCommission(reportId).rows[0].splitSource, 'default');
});

test('教师续费提成只采用当前账号批次的授课快照，不串用其他账号更新月的课消', () => {
  const reportId = newReport();
  perf(reportId, '学生甲', '初三', 1000);
  consume(reportId, '2026-12', 'id-a', '学生甲', '初三', '老师A', 'T1', '数学', 10);
  const before = getTeacherCommission(reportId, 'sep');
  // 参与资格已放宽：当月无正课时但历史累计 > 0 的老师仍参与。
  // 同一账号 11 月快照（老师B 20h）来自上一批次，计入累计 → 老师B 也参与分成。
  assert.deepEqual(before.rows[0].allocations.map((a) => a.teacherName).sort(), ['老师A', '老师B']);
  assert.equal(before.rows[0].allocations.find((a) => a.teacherName === '老师A')!.currentMonthHours, 10);
  // 其他账号在同一个月份有更新的快照、不同的老师与课时，不能影响当前账号的分成依据。
  const otherReport = newReport(USER + 1);
  consume(otherReport, '2026-12', 'id-a', '学生甲', '初三', '其他老师', 'T9', '数学', 99, {
    fetchedAt: '2026-12-20T00:00:00Z',
  });
  consume(otherReport, '2026-11', 'id-a', '学生甲', '初三', '其他老师', 'T9', '数学', 88, {
    fetchedAt: '2026-12-20T00:00:00Z',
  });
  const after = getTeacherCommission(reportId, 'sep');
  assert.deepEqual(after.rows[0].allocations, before.rows[0].allocations);
  assert.equal(
    after.teachers.some((t) => t.teacherName === '其他老师'),
    false,
  );
});
