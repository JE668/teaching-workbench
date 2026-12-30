import './setup.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { initRenewalActions } from '../renewal/actionRoutes.js';
import { RenewalActionError } from '../renewal/actionService.js';
import { getActionLedger, saveActionLedger } from '../renewal/actionLedger.js';

const ME = 42;
const OTHER = 43;
const THIS_WEEK = '2026-12-14';
const LAST_WEEK = '2026-12-07';
const NEXT_WEEK = '2026-12-21';
const DATE = '2026-12-17';

initRenewalDb();
initRenewalActions();

function seedReport(userId = ME): number {
  const result = renewalDb
    .prepare(
      `INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES ('ledger.xlsx', 100, '2026-12', '中心A', 1, 0, 'committed', ?)`,
    )
    .run(userId);
  return Number(result.lastInsertRowid);
}

function seedPlan(
  reportId: number,
  weekStart: string,
  weekEnd: string,
  studentId: string,
  studentName: string,
  manager: string,
  hours: number,
): void {
  renewalDb
    .prepare(
      `INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, grade, manager, subject, student_status, course_num, plan_hours, fetched_at) VALUES (?, ?, ?, ?, ?, '初二', ?, '数学', '在读', 1, ?, '2026-12-17T08:00:00Z')`,
    )
    .run(reportId, weekStart, weekEnd, studentId, studentName, manager, hours);
}

function seedRemaining(reportId: number, studentId: string, studentName: string, hours: number): void {
  renewalDb
    .prepare(
      `INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject, remaining_hours, last_month_subject_status) VALUES (?, ?, ?, '数学', ?, '在读')`,
    )
    .run(reportId, studentId, studentName, hours);
}

function seedBase(): number {
  const reportId = seedReport();
  seedPlan(reportId, THIS_WEEK, '2026-12-20', 'S1', '张三', '李学管', 10);
  seedPlan(reportId, LAST_WEEK, '2026-12-13', 'S2', '李四', '王学管', 8);
  seedRemaining(reportId, 'S1', '张三', 6);
  seedRemaining(reportId, 'S2', '李四', 12);
  return reportId;
}

beforeEach(() => {
  renewalDb.exec(
    'DELETE FROM renewal_action_followup; DELETE FROM renewal_action_log; DELETE FROM renewal_plan_course; DELETE FROM renewal_subject_detail; DELETE FROM renewal_report;',
  );
});

test('台账保存指派人、状态、备注与下次跟进；逾期与闭环率按当前日期计算', () => {
  const reportId = seedBase();
  const saved = saveActionLedger(reportId, ME, {
    reportId,
    date: DATE,
    actionKey: 'hours:id:S1',
    status: 'contacted',
    assignee: '李学管',
    channel: 'phone',
    note: '家长考虑周末面谈',
    nextFollowDate: '2026-12-16',
  });
  assert.equal(saved.studentName, '张三');
  assert.equal(saved.status, 'contacted');
  assert.equal(saved.assignee, '李学管');
  assert.equal(saved.note, '家长考虑周末面谈');
  assert.equal(saved.autoClosed, false);

  saveActionLedger(reportId, ME, { reportId, date: DATE, actionKey: 'noPlan:id:S2', status: 'closed', note: '已续费' });
  const ledger = getActionLedger(reportId, ME, DATE);
  assert.equal(ledger.summary.total, 2);
  assert.equal(ledger.summary.open, 1);
  assert.equal(ledger.summary.contacted, 1);
  assert.equal(ledger.summary.closed, 1);
  assert.equal(ledger.summary.overdue, 1);
  assert.equal(ledger.summary.closureRate, 50);
  const closed = ledger.records.find((record) => record.actionKey === 'noPlan:id:S2')!;
  assert.equal(closed.closeReason, 'manual_closed');
  assert.equal(closed.nextFollowDate, null);
  assert.ok(closed.closedAt);
});

test('下一周期数据到位且风险点消失才自动闭环；来源缺数时保留未闭环', () => {
  const reportId = seedBase();
  saveActionLedger(reportId, ME, {
    reportId,
    date: DATE,
    actionKey: 'hours:id:S1',
    status: 'contacted',
    nextFollowDate: '2026-12-18',
  });

  const emptyReport = seedReport();
  const noData = getActionLedger(emptyReport, ME, '2026-12-24');
  assert.equal(noData.records[0].status, 'contacted', '新批次没有任何排课行时不误判闭环');
  assert.equal(noData.summary.closed, 0);

  // 下一周：S3 在本周有排课（说明本周排课来源已加载），但 S1 已不在「即将结课」名单里
  seedPlan(reportId, NEXT_WEEK, '2026-12-27', 'S3', '王五', '李学管', 10);
  const next = getActionLedger(reportId, ME, '2026-12-24');
  const record = next.records.find((item) => item.actionKey === 'hours:id:S1')!;
  assert.equal(record.status, 'closed');
  assert.equal(record.autoClosed, true);
  assert.equal(record.closeReason, 'next_cycle_absent');
  assert.equal(record.nextFollowDate, null);
  assert.equal(record.lastVerifiedDate, '2026-12-24');
  assert.equal(next.summary.closed, 1);
  assert.equal(next.summary.autoClosed, 1);
  assert.equal(next.summary.overdue, 0);
  assert.equal(next.summary.closureRate, 100);
});

test('同一天同一批次不自动闭环；账号隔离且别的账号不能读写本账号报表', () => {
  const reportId = seedBase();
  saveActionLedger(reportId, ME, {
    reportId,
    date: DATE,
    actionKey: 'hours:id:S1',
    status: 'scheduled',
    nextFollowDate: '2026-12-17',
  });
  assert.equal(getActionLedger(reportId, ME, DATE).records[0].status, 'scheduled');
  assert.equal(getActionLedger(reportId, ME, DATE).summary.dueToday, 1);

  assert.throws(
    () => getActionLedger(reportId, OTHER, DATE),
    (error: unknown) => error instanceof RenewalActionError && error.statusCode === 404,
  );
  assert.throws(
    () => saveActionLedger(reportId, OTHER, { reportId, date: DATE, actionKey: 'hours:id:S1', status: 'contacted' }),
    (error: unknown) => error instanceof RenewalActionError && error.statusCode === 404,
  );
  const otherReport = seedReport(OTHER);
  assert.equal(getActionLedger(otherReport, OTHER, DATE).records.length, 0);
});

test('非法状态、日期、超长备注与不在当前清单的行动会被拒绝', () => {
  const reportId = seedBase();
  assert.throws(
    () => saveActionLedger(reportId, ME, { reportId, date: DATE, actionKey: 'hours:id:S1', status: 'done' }),
    /status/,
  );
  assert.throws(
    () => saveActionLedger(reportId, ME, { reportId, date: '2026-02-30', actionKey: 'hours:id:S1', status: 'pending' }),
    /date/,
  );
  assert.throws(
    () =>
      saveActionLedger(reportId, ME, {
        reportId,
        date: DATE,
        actionKey: 'hours:id:S1',
        status: 'pending',
        note: 'x'.repeat(1001),
      }),
    /note/,
  );
  assert.throws(
    () => saveActionLedger(reportId, ME, { reportId, date: DATE, actionKey: 'hours:id:NOT_THERE', status: 'pending' }),
    (error: unknown) => error instanceof RenewalActionError && error.statusCode === 409,
  );
});
