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
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, person_no, student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount, live_income_amount, live_refund_amount, total_amount, bonus_type, source_row) VALUES (?, ?, '2026-12', '学管乙', 'M1', ?, ?, ?, '一对一', 0, ?, 0, 0, 0, ?, ?, 1)",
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
function winterSeed(rows: { student: string; subject: string; teacher: string }[]): void {
  renewalDb.prepare('DELETE FROM winter_schedule WHERE owner_id = ?').run(USER);
  const stmt = renewalDb.prepare(
    'INSERT INTO winter_schedule (owner_id, subject, teacher, student, fetched_at) VALUES (?, ?, ?, ?, ?)',
  );
  const now = new Date().toISOString();
  for (const r of rows) stmt.run(USER, r.subject, r.teacher, r.student, now);
}

test('教师续费提成：3月/9月起累计、只认最新授课快照、学生×科目拆分且未分配不丢', () => {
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
    students: 6,
    assignedStudents: 4,
    unassignedStudents: 2,
    nonPersonalAmount: 0,
  });
  // 学生甲数学：老师A 唯一（30h 秋季20+寒假10）；英语：老师B 唯一（40h 秋20+寒20）
  const jiaMath = board.rows.find((r) => r.studentName === '学生甲' && r.subject === '数学')!;
  const jiaEng = board.rows.find((r) => r.studentName === '学生甲' && r.subject === '英语')!;
  assert.equal(jiaMath.eligibleRenewAmount, 642.86);
  assert.equal(jiaEng.eligibleRenewAmount, 857.14);
  assert.deepEqual(
    jiaMath.allocations.map((a) => [
      a.teacherName,
      a.share,
      a.allocatedAmount,
      a.commission,
      a.autumnHours,
      a.winterHours,
    ]),
    [['老师A', 1, 642.86, 12.86, 20, 10]],
  );
  assert.deepEqual(
    jiaEng.allocations.map((a) => [
      a.teacherName,
      a.share,
      a.allocatedAmount,
      a.commission,
      a.autumnHours,
      a.winterHours,
    ]),
    [['老师B', 1, 857.14, 17.14, 20, 20]],
  );
  // 学生乙数学=老师C（15h），物理=老师D（15h，班课行排除）
  const yiMath = board.rows.find((r) => r.studentName === '学生乙' && r.subject === '数学')!;
  const yiPhys = board.rows.find((r) => r.studentName === '学生乙' && r.subject === '物理')!;
  assert.equal(yiMath.allocations[0].teacherName, '老师C');
  assert.equal(yiPhys.allocations[0].teacherName, '老师D');
  assert.equal(yiMath.eligibleRenewAmount, 500);
  assert.equal(yiPhys.eligibleRenewAmount, 500);
  assert.equal(board.rows.find((r) => r.studentName === '学生丙')!.unassigned?.reason, 'student_not_found');
  assert.equal(board.rows.find((r) => r.studentName === '学生丁')!.unassigned?.reason, 'ambiguous_student');
  assert.equal(board.teachers.length, 4);
  const march = getTeacherCommission(reportId, 'mar');
  assert.equal(march.sinceMonth, '2026-03');
  assert.equal(
    march.rows.find((r) => r.studentName === '学生甲' && r.subject === '数学')!.allocations[0].cumulativeHours,
    60,
  );
});

test('规则①首次课程12月前+累计>6h；规则③30%阈值；规则⑤阶段均分+寒假排课表归属', () => {
  const reportId = newReport();
  perf(reportId, '学生庚', '高三', 2000);
  // 老师X：9月4h+10月3h（2个月，非代课；秋累计7h，占比7/27=25.9%<30%）→ 应被 30% 阈值剔除
  // 老师Y：9月20h+12月10h（秋20h，占比74%≥30%）→ 保留
  consume(reportId, '2026-09', 'id-g', '学生庚', '高三', '老师X', 'T1', '数学', 4);
  consume(reportId, '2026-10', 'id-g', '学生庚', '高三', '老师X', 'T1', '数学', 3);
  consume(reportId, '2026-09', 'id-g', '学生庚', '高三', '老师Y', 'T2', '数学', 20);
  consume(reportId, '2026-12', 'id-g', '学生庚', '高三', '老师Y', 'T2', '数学', 10);
  // 寒假排课表：学生庚数学由老师Y带（归属）
  winterSeed([{ student: '学生庚', subject: '数学', teacher: '老师Y' }]);
  const board = getTeacherCommission(reportId, 'sep');
  const row = board.rows.find((r) => r.studentName === '学生庚' && r.subject === '数学')!;
  assert.equal(row.allocations.length, 2);
  assert.equal(row.allocations[0].teacherName, '老师Y');
  assert.equal(row.allocations[0].share, 1);
  // 老师X 9月占比 <30% → 不参与（用户本意：占比低者出局），保留显示 0%
  const xAlloc = row.allocations.find((a) => a.teacherName === '老师X');
  assert.ok(xAlloc, '老师X 应保留显示');
  assert.equal(xAlloc.excludedByThreshold, true);
  assert.equal(xAlloc.share, 0);
  assert.equal(xAlloc.allocatedAmount, 0);
  // 阶段拆分：老师Y 秋季 10h / 寒假 10h（排课归属 1）
  assert.equal(row.allocations[0].autumnHours, 20);
  assert.equal(row.allocations[0].winterHours, 10);
  assert.equal(xAlloc.autumnHours, 7);
  assert.equal(xAlloc.winterHours, 0);
  assert.ok(Math.abs(row.allocations[0].autumnShare - 1) < 1e-9);
  assert.ok(Math.abs(row.allocations[0].winterShare - 1) < 1e-9);
  // 总提成 = 2000 * 2% = 40
  assert.equal(board.totals.commission, 40);
});

test('规则⑤寒假排课表多老师均分 + 规则④代课单列', () => {
  const reportId = newReport();
  perf(reportId, '学生辛', '高二', 1500);
  // 老师P：秋季主带 30h；老师Q：仅 11 月代课 7h（>6h 且单月 < 主带月均一半）
  consume(reportId, '2026-09', 'id-h', '学生辛', '高二', '老师P', 'T1', '数学', 12);
  consume(reportId, '2026-10', 'id-h', '学生辛', '高二', '老师P', 'T1', '数学', 10);
  consume(reportId, '2026-11', 'id-h', '学生辛', '高二', '老师Q', 'T2', '数学', 7);
  consume(reportId, '2026-12', 'id-h', '学生辛', '高二', '老师P', 'T1', '数学', 8);
  // 寒假排课表：学生辛数学由老师P带
  winterSeed([{ student: '学生辛', subject: '数学', teacher: '老师P' }]);
  const board = getTeacherCommission(reportId, 'sep');
  const row = board.rows.find((r) => r.studentName === '学生辛' && r.subject === '数学')!;
  const main = row.allocations.find((a) => a.teacherName === '老师P')!;
  const sub = row.allocations.find((a) => a.teacherName === '老师Q')!;
  // 老师P 主带（30h 秋 + 8h 寒），share=1
  assert.equal(main.share, 1);
  assert.equal(main.allocatedAmount, 1500);
  assert.equal(main.isSubstitute, false);
  // 老师Q 代课单列：share=0，allocatedAmount=0，isSubstitute=true
  assert.equal(sub.isSubstitute, true);
  assert.equal(sub.share, 0);
  assert.equal(sub.allocatedAmount, 0);
  // 总提成 1500*2% = 30
  assert.equal(board.totals.commission, 30);
});

test('比例保存按当前老师校验，归一化后更新金额与提成，恢复默认回到均分', () => {
  const reportId = newReport();
  perf(reportId, '学生己', '初三', 1000);
  consume(reportId, '2026-11', 'id-e', '学生己', '初三', '老师A', 'T1', '数学', 20);
  consume(reportId, '2026-12', 'id-e', '学生己', '初三', '老师A', 'T1', '数学', 10);
  consume(reportId, '2026-11', 'id-e', '学生己', '初三', '老师B', 'T2', '数学', 40);
  consume(reportId, '2026-12', 'id-e', '学生己', '初三', '老师B', 'T2', '数学', 20);
  let board = getTeacherCommission(reportId, 'sep');
  const row = board.rows[0];
  assert.equal(row.subject, '数学');
  assert.deepEqual(
    row.allocations.map((a) => a.allocatedAmount),
    [416.67, 583.33],
  );
  assert.deepEqual(
    row.allocations.map((a) => a.commission),
    [8.33, 11.67],
  );
  assert.equal(board.totals.commission, 20);
  const weights = row.allocations.map((a) => ({
    teacherKey: a.teacherKey,
    weight: a.teacherName === '老师A' ? 30 : 70,
  }));
  board = saveCommissionSplit(reportId, USER, row.studentKey, weights, 'mar');
  assert.equal(board.since, 'mar');
  assert.equal(board.rows[0].splitSource, 'ratio');
  assert.deepEqual(
    Object.fromEntries(board.rows[0].allocations.map((a) => [a.teacherName, [a.allocatedAmount, a.commission]])),
    { 老师A: [300, 6], 老师B: [700, 14] },
  );
  assert.equal(
    getTeacherCommission(reportId).rows[0].allocations.find((a) => a.teacherName === '老师B')?.allocatedAmount,
    700,
  );
  assert.throws(() => saveCommissionSplit(reportId, USER, row.studentKey, weights.slice(0, 1)), /每位上课老师/);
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
  consume(reportId, '2026-11', 'id-a', '学生甲', '初三', '老师A', 'T1', '数学', 4);
  consume(reportId, '2026-11', 'id-a', '学生甲', '初三', '老师B', 'T2', '数学', 20);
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
