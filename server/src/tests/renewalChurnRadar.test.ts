import './setup.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { initRenewalActions } from '../renewal/actionRoutes.js';
import { evaluateChurnRadar, getChurnRadar } from '../renewal/churnRadar.js';
import { getActionList } from '../renewal/actionList.js';
import { getActionLedger, saveActionLedger } from '../renewal/actionLedger.js';

const ME = 42;
const DATE = '2026-12-24';
const PREV_START = '2026-12-07';
const LAST_START = '2026-12-14';
const THIS_START = '2026-12-21';
const NEXT_START = '2026-12-28';
const SNAPSHOT = '2026-12-28';
initRenewalDb();
initRenewalActions();

function seedReport(userId = ME): number {
  return Number(
    renewalDb
      .prepare(
        "INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES ('churn.xlsx', 100, '2026-12', '中心A', 1, 0, 'committed', ?)",
      )
      .run(userId).lastInsertRowid,
  );
}
function seedBalance(
  reportId: number,
  studentId: string,
  name: string,
  subject: string,
  hours: number,
  snapshot = '2026-12-23',
  status = '在读',
): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, subject, subject_status, remaining_hours, fetched_at) VALUES (?, ?, ?, ?, '初二', '李学管', ?, ?, ?, ?)",
    )
    .run(reportId, snapshot, studentId, name, subject, status, hours, snapshot + 'T08:00:00Z');
}
function seedPlan(reportId: number, weekStart: string, studentId: string, subject: string, hours: number): void {
  const weekEnd = new Date(Date.parse(weekStart + 'T00:00:00Z') + 6 * 86400000).toISOString().slice(0, 10);
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, grade, manager, subject, student_status, course_num, plan_hours, fetched_at) VALUES (?, ?, ?, ?, '占位', '初二', '李学管', ?, '在读', 1, ?, '2026-12-24T08:00:00Z')",
    )
    .run(reportId, weekStart, weekEnd, studentId, subject, hours);
}
function seedAttendance(
  ownerId: number,
  snapshot: string,
  courseDate: string,
  studentId: string,
  subject: string,
  hours: number,
  charged = 1,
): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_id, course_date, duration_hours, student_id, student_name, subject, charged) VALUES (?, '2026-12', ?, ?, ?, ?, ?, ?, '占位', ?, ?)",
    )
    .run(
      ownerId,
      snapshot,
      snapshot + 'T09:00:00Z',
      'C-' + Math.random(),
      courseDate,
      hours,
      studentId,
      subject,
      charged,
    );
}

beforeEach(() => {
  renewalDb.exec(
    'DELETE FROM renewal_action_followup; DELETE FROM renewal_plan_course; DELETE FROM renewal_plan_balance; DELETE FROM renewal_personal_attendance; DELETE FROM renewal_report;',
  );
});

test('流失雷达：连续两周0h且本周下周未排为沉默；低效、正常与恢复正证据分开', () => {
  const reportId = seedReport();
  seedBalance(reportId, 'S1', '甲', '数学', 12);
  seedBalance(reportId, 'S2', '乙', '数学', 8);
  seedBalance(reportId, 'S3', '丙', '数学', 5);
  seedPlan(reportId, THIS_START, 'S2', '数学', 1);
  seedPlan(reportId, THIS_START, 'S9', '数学', 2);
  seedPlan(reportId, NEXT_START, 'S9', '数学', 2);
  for (const [week, date] of [
    [PREV_START, '2026-12-08'],
    [LAST_START, '2026-12-15'],
  ] as const) {
    void week;
    seedAttendance(ME, SNAPSHOT, date, 'S2', '数学', 0.5);
    seedAttendance(ME, SNAPSHOT, date, 'S3', '数学', 2.5);
    seedAttendance(ME, SNAPSHOT, date, 'S9', '数学', 2);
  }
  const radar = getChurnRadar(reportId, DATE);
  assert.equal(radar.status, 'ready');
  assert.equal(radar.rows.length, 2, '正常课消的 S3 不进入风险行');
  assert.deepEqual(radar.stats, {
    activePairs: 3,
    activeStudents: 3,
    silentPairs: 1,
    silentStudents: 1,
    silentHours: 12,
    highBalancePairs: 1,
    lowEfficiencyPairs: 1,
    confirmedRiskPairs: 2,
    confirmedRiskStudents: 2,
    pendingPairs: 0,
  });
  const silent = radar.rows.find((row) => row.studentId === 'S1')!;
  assert.equal(silent.riskLevel, 'silent');
  assert.deepEqual(silent.riskTags, ['silent', 'low_efficiency']);
  assert.equal(silent.zeroChargeWeeks, 2);
  assert.equal(silent.scheduledThisWeek, false);
  assert.equal(silent.scheduledNextWeek, false);
  const low = radar.rows.find((row) => row.studentId === 'S2')!;
  assert.equal(low.riskLevel, 'low_efficiency');
  assert.equal(low.scheduledThisWeek, true);
  assert.equal(low.lastWeekHours, 0.5);
  const evaluation = evaluateChurnRadar(reportId, DATE);
  assert.equal(evaluation.recovery.get(low.key), undefined);
  assert.equal(evaluation.recovery.get(silent.key), undefined);
  const actions = getActionList(reportId, DATE);
  assert.equal(actions.stats.churn, 2);
  const churnItems = actions.items.filter((item) => item.kind === 'churn');
  assert.equal(churnItems.find((item) => item.studentId === 'S1')?.rank, 0);
  assert.equal(churnItems.find((item) => item.studentId === 'S2')?.subject, '数学');
});

test('缺周快照不判沉默；多科合并考勤不拆成单科0h，待核实不进今日行动', () => {
  const reportId = seedReport();
  seedBalance(reportId, 'S1', '甲', '数学', 10);
  seedBalance(reportId, 'S4', '丁', '英语', 8);
  seedPlan(reportId, THIS_START, 'S9', '数学', 2);
  seedPlan(reportId, NEXT_START, 'S9', '数学', 2);
  seedAttendance(ME, SNAPSHOT, '2026-12-08', 'S9', '数学', 2);
  seedAttendance(ME, SNAPSHOT, '2026-12-15', 'S9', '数学', 2);
  seedAttendance(ME, SNAPSHOT, '2026-12-16', 'S4', '英语,语文', 3);
  const full = getChurnRadar(reportId, DATE);
  const pending = full.rows.find((row) => row.studentId === 'S4')!;
  assert.equal(pending.riskLevel, 'pending');
  assert.match(pending.pendingReasons.join(' '), /多科合并/);
  assert.equal(full.stats.pendingPairs, 1);
  assert.equal(full.rows.find((row) => row.studentId === 'S1')?.riskLevel, 'silent');
  assert.equal(
    getActionList(reportId, DATE).items.some((item) => item.kind === 'churn' && item.studentId === 'S4'),
    false,
  );

  renewalDb.prepare('DELETE FROM renewal_plan_course WHERE report_id = ? AND week_start = ?').run(reportId, NEXT_START);
  const noNext = getChurnRadar(reportId, DATE);
  const downgraded = noNext.rows.find((row) => row.studentId === 'S1')!;
  assert.equal(downgraded.riskLevel, 'low_efficiency');
  assert.equal(downgraded.scheduledNextWeek, null);
  assert.match(downgraded.pendingReasons.join(' '), /缺下周/);
  assert.doesNotMatch(downgraded.riskReason, /本周、下周均未排/);
  assert.ok(
    getActionList(reportId, DATE).items.some(
      (item) => item.kind === 'churn' && item.key.startsWith('churn:low:') && item.studentId === 'S1',
    ),
  );
});

test('闭环只凭正证据：重新排课、实际课消恢复与余额不在读分别自动闭环', () => {
  const reportId = seedReport();
  seedBalance(reportId, 'S1', '甲', '数学', 12);
  seedPlan(reportId, THIS_START, 'S9', '数学', 2);
  seedPlan(reportId, NEXT_START, 'S9', '数学', 2);
  seedAttendance(ME, SNAPSHOT, '2026-12-08', 'S9', '数学', 2);
  seedAttendance(ME, SNAPSHOT, '2026-12-15', 'S9', '数学', 2);
  const silentKey = getActionList(reportId, '2026-12-23').items.find((item) => item.kind === 'churn')!.key;
  assert.match(silentKey, /^churn:silent:/);
  saveActionLedger(reportId, ME, {
    reportId,
    date: '2026-12-23',
    actionKey: silentKey,
    status: 'contacted',
    nextFollowDate: '2026-12-24',
  });

  seedPlan(reportId, THIS_START, 'S1', '数学', 1);
  const afterSchedule = getActionLedger(reportId, ME, DATE);
  assert.equal(afterSchedule.records[0].status, 'closed');
  assert.equal(afterSchedule.records[0].closeReason, 'scheduled_recovery');
  const lowKey = getActionList(reportId, DATE).items.find((item) => item.kind === 'churn')!.key;
  assert.match(lowKey, /^churn:low:/);
  saveActionLedger(reportId, ME, { reportId, date: DATE, actionKey: lowKey, status: 'contacted' });

  const NEW_SNAPSHOT = '2026-12-29';
  seedAttendance(ME, NEW_SNAPSHOT, '2026-12-08', 'S9', '数学', 2);
  seedAttendance(ME, NEW_SNAPSHOT, '2026-12-15', 'S9', '数学', 2);
  seedAttendance(ME, NEW_SNAPSHOT, '2026-12-16', 'S1', '数学', 2.5);
  const afterConsume = getActionLedger(reportId, ME, '2026-12-25');
  const lowRecord = afterConsume.records.find((record) => record.actionKey === lowKey)!;
  assert.equal(lowRecord.status, 'closed');
  assert.equal(lowRecord.closeReason, 'actual_consumption_recovered');

  const report2 = seedReport();
  seedBalance(report2, 'S5', '戊', '数学', 12);
  seedPlan(report2, THIS_START, 'S9', '数学', 2);
  seedPlan(report2, NEXT_START, 'S9', '数学', 2);
  seedAttendance(ME, SNAPSHOT, '2026-12-08', 'S9', '数学', 2);
  seedAttendance(ME, SNAPSHOT, '2026-12-15', 'S9', '数学', 2);
  const key2 = getActionList(report2, '2026-12-23').items.find((item) => item.kind === 'churn')!.key;
  assert.match(key2, /^churn:silent:/, 'report2 的最早 churn key 应是 S5 沉默');
  saveActionLedger(report2, ME, { reportId: report2, date: '2026-12-23', actionKey: key2, status: 'pending' });
  seedBalance(report2, 'S5', '戊', '数学', 12, '2026-12-25', '停课');
  seedBalance(report2, 'S9', '占位', '数学', 3, '2026-12-25');
  const afterInactive = getActionLedger(report2, ME, '2026-12-26');
  const inactiveRecord = afterInactive.records.find((record) => record.actionKey === key2)!;
  assert.equal(inactiveRecord.status, 'closed');
  assert.equal(inactiveRecord.closeReason, 'balance_no_longer_active');
});

test('没有余额快照显式等待，不产风险行也不接行动', () => {
  const reportId = seedReport();
  const radar = getChurnRadar(reportId, DATE);
  assert.equal(radar.status, 'no_balance');
  assert.equal(radar.rows.length, 0);
  assert.match(radar.reason ?? '', /余额快照/);
  assert.equal(getActionList(reportId, DATE).stats.churn, 0);
});

test('流失雷达只读当前账号的逐节考勤，不把其他账号的记录当作自己已覆盖', () => {
  const reportId = seedReport();
  seedBalance(reportId, 'S1', '甲', '数学', 6);
  seedPlan(reportId, THIS_START, 'S9', '数学', 2);
  seedPlan(reportId, NEXT_START, 'S9', '数学', 2);
  // 另一个账号有完整的两周考勤，但当前账号从未同步过逐节考勤。
  seedAttendance(ME + 1, SNAPSHOT, '2026-12-08', 'S1', '数学', 2);
  seedAttendance(ME + 1, SNAPSHOT, '2026-12-15', 'S1', '数学', 2);
  const radar = getChurnRadar(reportId, DATE);
  const row = radar.rows.find((item) => item.studentId === 'S1')!;
  assert.equal(radar.attendanceSnapshots.length, 0, '不能把其他账号的考勤快照当成当前账号已有覆盖');
  assert.equal(row.riskLevel, 'pending');
  assert.equal(row.lastChargedDate, null, '最近扣费日期不能来自其他账号的考勤记录');
  assert.match(row.pendingReasons.join(' '), /缺上上周|缺上周/);
});
