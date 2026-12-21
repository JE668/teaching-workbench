import './setup.js';
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { courseDurationHours, dateOnly, getPersonalAttendance, syncPersonalAttendance } from '../operations/personalAttendance.js';
import { getSubjectChurnWarnings } from '../operations/subjectChurnWarning.js';
import type { BiSession } from '../renewal/biClient.js';

const USER = 7801; const OTHER = 7802; const MONTH = '2026-12'; const AS_OF = '2026-12-21';
const session = { orgId: 'ORG0000000706' } as BiSession;
const now = new Date('2026-12-21T00:00:00.000Z');
type Raw = Record<string, unknown>;
function raw(date: string, time: string, student: string, subject: string, opts: { attended?: boolean; paid?: boolean; dt?: string } = {}): Raw {
  const attended = opts.attended ?? true; const paid = opts.paid ?? attended;
  return { course_id: 'COU-' + student + '-' + date, course_date: date, course_time: time, student_id: student, student_name: '学生' + student, grade_name: '高一', subject_name: subject, product_type_name: '1对1', teacher_name: '老师甲', teacher_no: 'T1', stumgr_name: '学管甲', stumgr_no: 'M1', attend_status: attended ? '按时考勤' : '未考勤未逾期', exception_name: '否', teacher_attend_time: attended ? date.replace(/\//g, '-') + ' 20:00:00' : null, study_manager_audit_time: attended ? date.replace(/\//g, '-') + ' 20:10:00' : null, course_paid_time: paid ? date.replace(/\//g, '-') + ' 21:00:00' : null, dt: opts.dt ?? '20261221', campus_name: '校区甲', branch_name: '中山', area_name: '广东省' };
}
let calls = 0;
const rows: Raw[] = [raw('2026/12/01', '09:00 - 11:00', 'S1', '数学')];
for (const day of [15, 16, 17, 18, 19, 20]) rows.push(raw('2026/12/' + day, '19:00 - 21:00', 'S' + day, '英语'));
rows.push(raw('2026/12/22', '14:00 - 16:00', 'S22', '物理', { attended: false, paid: false }));
rows.push(raw('bad-date', '09:00 - 11:00', 'SX', '数学'));
const fetcher = async (_session: BiSession, _code: string, select: Record<string, unknown>, _orderBy?: object[]) => { calls += 1; assert.deepEqual(select.dt, ['20261201$$20261231']); assert.equal(select.period_type?.[0] ?? (select.period_type as string[])[0], 'M'); return rows; };

before(() => { initRenewalDb(); renewalDb.prepare('DELETE FROM renewal_personal_attendance WHERE owner_id IN (?, ?)').run(USER, OTHER); });

test('逐节考勤：按账号×月原子替换，计划/确认/扣费分层，空响应保留旧快照', async () => {
  const result = await syncPersonalAttendance(USER, MONTH, session, { fetcher, now });
  assert.deepEqual({ status: result.status, rows: result.rows, attendedRows: result.attendedRows, chargedRows: result.chargedRows, attendedHours: result.attendedHours, chargedHours: result.chargedHours, skippedRows: result.skippedRows, snapshotDate: result.snapshotDate }, { status: 'succeeded', rows: 8, attendedRows: 7, chargedRows: 7, attendedHours: 14, chargedHours: 14, skippedRows: 1, snapshotDate: '2026-12-21' });
  assert.equal(calls, 1);
  assert.equal((renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ?').get(USER, MONTH) as { n: number }).n, 8);
  const empty = await syncPersonalAttendance(USER, MONTH, session, { fetcher: async () => [], now });
  assert.equal(empty.status, 'empty');
  assert.equal((renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ?').get(USER, MONTH) as { n: number }).n, 8);
});

test('逐日进度：当前周、近 7 日扣费节奏、预测与口径说明', () => {
  const board = getPersonalAttendance(USER, MONTH, { asOf: AS_OF })!;
  assert.equal(board.snapshotDate, '2026-12-21');
  assert.deepEqual({ rows: board.rows, scheduledRows: board.scheduledRows, scheduledHours: board.scheduledHours, attendedRows: board.attendedRows, attendedHours: board.attendedHours, chargedRows: board.chargedRows, chargedHours: board.chargedHours, unchargedAttendedRows: board.unchargedAttendedRows, datesWithChargedHours: board.datesWithChargedHours }, { rows: 8, scheduledRows: 8, scheduledHours: 16, attendedRows: 7, attendedHours: 14, chargedRows: 7, chargedHours: 14, unchargedAttendedRows: 0, datesWithChargedHours: 7 });
  assert.deepEqual([board.week.weekStart, board.week.weekEnd, board.week.scheduledHours, board.week.scheduledToDateHours, board.week.chargedHours, board.week.attendanceConfirmPct, board.week.chargedOverScheduledPct, board.week.priorWeekChargedHours], ['2026-12-21', '2026-12-27', 2, 0, 0, null, null, 12]);
  assert.deepEqual([board.forecast.status, board.forecast.windowFrom, board.forecast.observedDays, board.forecast.windowChargedHours, board.forecast.dailyAverageHours, board.forecast.cumulativeChargedHours, board.forecast.remainingDays, board.forecast.projectedMonthHours, board.forecast.upcomingScheduledHours], ['ok', '2026-12-15', 7, 12, 1.71, 14, 10, 31.1, 2]);
  assert.ok(board.notes.some(note => note.includes('不把未来排课算作已完成')));
  assert.ok(board.notes.some(note => note.includes('财务月累计仍以月报为准')));
  assert.equal(getPersonalAttendance(OTHER, MONTH, { asOf: AS_OF }), null);
});

test('课程时间与日期只做可验证解析，不猜跨零点或非法格式', () => {
  assert.equal(courseDurationHours('09:00 - 11:30'), 2.5);
  assert.equal(courseDurationHours('19:00 - 21:00'), 2);
  assert.equal(courseDurationHours('24:00 - 02:00'), null);
  assert.equal(courseDurationHours('abc'), null);
  assert.equal(courseDurationHours('10:00 - 10:00'), null);
  assert.equal(dateOnly('2026/12/01'), '2026-12-01');
  assert.equal(dateOnly('20261221'), '2026-12-21');
  assert.equal(dateOnly('2026-02-30'), null);
});

test('停课预警优先用逐节考勤的已扣费日，旧课次更晚时按旧证据回退', () => {
  const owner = 7803; renewalDb.prepare('DELETE FROM renewal_personal_attendance WHERE owner_id = ?').run(owner);
  const reportId = Number(renewalDb.prepare("INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by, uploaded_at, status) VALUES ('attendance-churn', 'attendance-churn', '2026-12', ?, '2026-12-20 00:00:00', 'committed')").run(owner).lastInsertRowid);
  renewalDb.prepare("INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, subject_status, course_product, remaining_hours, change_date) VALUES (?, '2026-12-18', 'ATT-STOP-1', '停课学生', '高一', '学管甲', 'M1', '数学', '在读', '1对1', 8, '20261101')").run(reportId);
  renewalDb.prepare("INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, duration_hours, student_id, subject, attended, charged, paid_at) VALUES (?, '2026-12', '2026-12-21', '2026-12-21T00:00:00.000Z', '2026-12-01', 2, 'ATT-STOP-1', '数学', 1, 1, '2026-12-01 10:00:00')").run(owner);
  const first = getSubjectChurnWarnings(owner, { asOf: '2026-12-21', reportId })!;
  const row = first.stop.find(item => item.studentId === 'ATT-STOP-1')!;
  assert.deepEqual([row.lastSettledDate, row.daysSinceSettled, row.settlementSource], ['2026-12-01', 20, 'attendance']);
  renewalDb.prepare("INSERT INTO renewal_lesson_session (report_id, lesson_date, student_id, student_name, subject, actual_hours, status) VALUES (?, '2026-12-20', 'ATT-STOP-1', '停课学生', '数学', 2, '已结算')").run(reportId);
  const second = getSubjectChurnWarnings(owner, { asOf: '2026-12-21', reportId })!;
  assert.equal(second.stop.some(item => item.studentId === 'ATT-STOP-1'), false);
});
