import './setup.js';
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getReconciliationCenter } from '../operations/reconciliationCenter.js';

const OWNER = 7931;
const OTHER = 7932;
const NOW = new Date('2031-05-20T09:00:00+08:00');
const report = (month: string, name: string): number =>
  Number(
    renewalDb
      .prepare("INSERT INTO renewal_report (file_name, stat_month, uploaded_by, status) VALUES (?, ?, ?, 'committed')")
      .run(name, month, OWNER).lastInsertRowid,
  );
const cashflow = (month: string, values: [number, number, number, number], fetchedAt = '2031-03-20T00:00:00.000Z') =>
  renewalDb
    .prepare(
      'INSERT INTO renewal_ops_cashflow_month (owner_id, stat_month, new_amount, renewal_amount, total_amount, target_amount, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(OWNER, month, ...values, fetchedAt);
const fact = (
  reportId: number | null,
  code: string,
  month: string,
  key: string,
  value: number,
  dimType = 'total',
  dimValue = '',
  fetchedAt = '2031-03-20T01:00:00.000Z',
  reportCode = code,
) =>
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_fact (owner_id, report_id, report_code, stat_month, metric_key, value, dim_type, dim_value, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(OWNER, reportId, reportCode, month, key, value, dimType, dimValue, fetchedAt);
const consume = (
  reportId: number,
  month: string,
  studentId: string,
  subject: string,
  hours: number,
  fetchedAt: string,
  snapshot = '20310320',
) =>
  renewalDb
    .prepare(
      'INSERT INTO renewal_month_consume (report_id, stat_month, snapshot_dt, student_id, subject, consume_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, month, snapshot, studentId, subject, hours, fetchedAt);
const teach = (
  month: string,
  subjectId: string,
  summary: boolean,
  actual: number,
  plan: number,
  fetchedAt = '2031-03-20T01:00:00.000Z',
) =>
  renewalDb
    .prepare(
      'INSERT INTO renewal_ops_teach_month (owner_id, stat_month, subject_id, subject_name, is_summary, actual_hours, plan_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(OWNER, month, subjectId, summary ? '汇总' : subjectId, summary ? 1 : 0, actual, plan, fetchedAt);
const plan = (reportId: number, start: string, end: string, hours: number, fetchedAt: string) =>
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_course (report_id, week_start, week_end, plan_hours, fetched_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(reportId, start, end, hours, fetchedAt);
const attendance = (
  owner: number,
  month: string,
  snapshot: string,
  charged: number,
  hours: number | null,
  fetchedAt = '2031-03-20T02:00:00.000Z',
) =>
  renewalDb
    .prepare(
      'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_id, course_date, duration_hours, student_id, subject, attended, charged) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      owner,
      month,
      snapshot,
      fetchedAt,
      owner + '-' + snapshot + '-' + charged + '-' + String(hours),
      month + '-02',
      hours,
      'S1',
      '数学',
      charged,
      charged,
    );

before(() => {
  initRenewalDb();
  for (const month of ['2031-03', '2031-04', '2031-05', '2031-06']) {
    renewalDb.prepare('DELETE FROM renewal_ops_cashflow_month WHERE stat_month = ?').run(month);
    renewalDb.prepare('DELETE FROM renewal_ops_teach_month WHERE stat_month = ?').run(month);
    renewalDb
      .prepare(
        "DELETE FROM renewal_metric_fact WHERE stat_month = ? AND report_code IN ('cashflowOrgViewMon', 'rptXhPersonConsumeSubjectMon')",
      )
      .run(month);
    renewalDb
      .prepare('DELETE FROM renewal_personal_attendance WHERE owner_id IN (?, ?) AND stat_month = ?')
      .run(OWNER, OTHER, month);
    renewalDb.prepare("DELETE FROM renewal_report WHERE stat_month = ? AND file_name LIKE '改对账夹具-%'").run(month);
  }
});

test('自动核对发现金额、计数、合计差异时保留两侧和差额，忽略非 total 维度', () => {
  const month = '2031-03';
  const r1 = report(month, '改对账夹具-1.xlsx');
  const r2 = report(month, '改对账夹具-2.xlsx');
  cashflow(month, [100, 75, 175, 200]);
  fact(r1, 'cashflowOrgViewMon', month, 'new_amount', 100);
  fact(r1, 'cashflowOrgViewMon', month, 'renewal_amount', 75);
  fact(r1, 'cashflowOrgViewMon', month, 'total_amount', 175);
  fact(r1, 'cashflowOrgViewMon', month, 'target_amount', 210);
  // 额外科组维度同一指标不能被误当全中心。
  fact(r1, 'cashflowOrgViewMon', month, 'target_amount', 999, 'subject_group', 'MATH');
  consume(r1, month, 'S1', '数学', 2, '2031-03-19T00:00:00.000Z');
  consume(r1, month, 'S1', '英语', 1, '2031-03-19T00:00:00.000Z');
  consume(r1, month, 'S2', '数学', 1.5, '2031-03-19T00:00:00.000Z');
  fact(r1, 'rptXhPersonConsumeSubjectMon', month, 'total_student_count', 2);
  fact(r1, 'rptXhPersonConsumeSubjectMon', month, 'total_subject_count', 4);
  fact(r1, 'rptXhPersonConsumeSubjectMon', month, 'total_subject_count', 999, 'subject_group', 'MATH');
  teach(month, 'ALL_ID', true, 4, 6);
  teach(month, 'MATH', false, 2.5, 3.5);
  teach(month, 'ENG', false, 1.5, 2.5);
  // 完整自然周取各周最新入库快照；跨到上月的周排除。
  plan(r1, '2031-02-24', '2031-03-02', 100, '2031-03-20T03:00:00.000Z');
  plan(r1, '2031-03-03', '2031-03-09', 3, '2031-03-20T03:00:00.000Z');
  plan(r2, '2031-03-03', '2031-03-09', 5, '2031-03-20T04:00:00.000Z');
  plan(r1, '2031-03-10', '2031-03-16', 4, '2031-03-19T03:00:00.000Z');
  attendance(OWNER, month, '2031-03-02', 1, 100, '2031-03-02T00:00:00.000Z');
  attendance(OWNER, month, '2031-03-12', 1, 1.5);
  attendance(OWNER, month, '2031-03-12', 1, 2);
  attendance(OWNER, month, '2031-03-12', 0, 6);
  attendance(OTHER, month, '2031-03-12', 1, 50);
  const data = getReconciliationCenter(OWNER, month, NOW);
  const cash = data.checks.find((check) => check.key === 'cashflow_facts')!;
  assert.equal(cash.status, 'different');
  assert.deepEqual(
    cash.metrics.map((m) => [m.key, m.left, m.right, m.delta, m.state]),
    [
      ['new_amount', 100, 100, 0, 'matched'],
      ['renewal_amount', 75, 75, 0, 'matched'],
      ['total_amount', 175, 175, 0, 'matched'],
      ['target_amount', 200, 210, -10, 'different'],
    ],
  );
  const counts = data.checks.find((check) => check.key === 'consume_counts')!;
  assert.equal(counts.status, 'different');
  assert.deepEqual(
    counts.metrics.map((m) => [m.left, m.right, m.delta, m.state]),
    [
      [2, 2, 0, 'matched'],
      [3, 4, -1, 'different'],
    ],
  );
  const teaching = data.checks.find((check) => check.key === 'teaching_detail_sum')!;
  assert.equal(teaching.status, 'matched');
  const byKey = Object.fromEntries(data.hours.sources.map((source) => [source.key, source]));
  assert.equal(byKey.personalized_month.value, 4.5);
  assert.equal(byKey.personalized_month.source, 'renewal_month_consume #' + r1);
  assert.equal(byKey.teaching_actual.value, 4);
  assert.equal(byKey.plan_full_weeks.value, 9);
  assert.deepEqual(byKey.plan_full_weeks.range, { from: '2031-03-03', to: '2031-03-16' });
  assert.equal(byKey.attendance_charged.value, 3.5);
  assert.equal(byKey.attendance_charged.asOf, '2031-03-12');
  assert.equal(data.hours.monthlyComparison.delta, 0.5);
  assert.equal(data.hours.monthlyComparison.status, 'different');
  assert.match(data.hours.monthlyComparison.message, /待核实.*不归因/);
  assert.ok(data.notes.some((note) => note.includes('不一致') === false && note.includes('不能直接相加')));
});

test('缺失不按零比对：零金额可比而缺快照不完整；逐节考勤按账号隔离、缺失的时长不归零', () => {
  const missing = getReconciliationCenter(OWNER, '2031-04', NOW);
  assert.deepEqual(
    missing.checks.map((check) => check.status),
    ['incomplete', 'incomplete', 'incomplete'],
  );
  assert.ok(
    missing.checks.every((check) =>
      check.metrics.every((metric) => metric.left === null && metric.right === null && metric.delta === null),
    ),
  );
  assert.ok(missing.hours.sources.every((source) => source.value === null));
  assert.equal(missing.hours.monthlyComparison.status, 'incomplete');
  assert.equal(missing.hours.monthlyComparison.delta, null);
  assert.ok(missing.months.includes('2031-04'));
  // 零是有效数值，不是缺数。教学只有分科行而没汇总行仍必须报 incomplete。
  const zero = '2031-05';
  cashflow(zero, [0, 0, 0, 0]);
  for (const key of ['new_amount', 'renewal_amount', 'total_amount', 'target_amount'])
    fact(null, 'cashflowOrgViewMon', zero, key, 0);
  teach(zero, 'MATH', false, 0, 0);
  attendance(OWNER, zero, '2031-05-12', 1, null);
  attendance(OTHER, zero, '2031-05-12', 1, 20);
  const zeroResult = getReconciliationCenter(OWNER, zero, NOW);
  assert.equal(zeroResult.checks[0].status, 'matched');
  assert.ok(
    zeroResult.checks[0].metrics.every(
      (metric) => metric.left === 0 && metric.right === 0 && metric.state === 'matched',
    ),
  );
  assert.equal(zeroResult.checks[2].status, 'incomplete');
  assert.deepEqual(
    zeroResult.checks[2].metrics.map((metric) => [metric.left, metric.right, metric.state]),
    [
      [0, null, 'incomplete'],
      [0, null, 'incomplete'],
    ],
  );
  assert.equal(
    zeroResult.hours.sources.find((source) => source.key === 'attendance_charged')!.value,
    null,
    '没有有效时长时不能伪造 0 小时',
  );
  // 其他账号的数据不污染本账号逐节值。
  const otherOnly = '2031-06';
  attendance(OTHER, otherOnly, '2031-06-12', 1, 9);
  assert.equal(
    getReconciliationCenter(OWNER, otherOnly, NOW).hours.sources.find((source) => source.key === 'attendance_charged')!
      .value,
    null,
  );
  assert.equal(
    getReconciliationCenter(OTHER, otherOnly, NOW).hours.sources.find((source) => source.key === 'attendance_charged')!
      .value,
    9,
  );
});

test('明细计数只取最新入库批次，空学生ID不算学生或科次；默认月按北京时间，月份列表包括可选空月', () => {
  const month = '2031-04';
  const old = report(month, '改对账夹具-old.xlsx');
  const latest = report(month, '改对账夹具-latest.xlsx');
  consume(old, month, 'S1', '数学', 8, '2031-04-18T00:00:00.000Z');
  consume(old, month, 'S2', '数学', 8, '2031-04-18T00:00:00.000Z');
  consume(latest, month, 'S1', '数学', 2, '2031-04-19T00:00:00.000Z');
  consume(latest, month, '   ', '数学', 99, '2031-04-19T00:00:00.000Z');
  fact(null, 'rptXhPersonConsumeSubjectMon', month, 'total_student_count', 1);
  fact(null, 'rptXhPersonConsumeSubjectMon', month, 'total_subject_count', 1);
  const data = getReconciliationCenter(OWNER, month, NOW);
  const check = data.checks.find((item) => item.key === 'consume_counts')!;
  assert.equal(check.status, 'matched');
  assert.equal(check.left.label, '个性化月消明细 #' + latest);
  assert.deepEqual(
    check.metrics.map((metric) => [metric.left, metric.right, metric.state]),
    [
      [1, 1, 'matched'],
      [1, 1, 'matched'],
    ],
  );
  assert.equal(
    data.hours.sources.find((source) => source.key === 'personalized_month')!.value,
    101,
    '课消小时包含全部有金额的明细；空学生ID只从人数与科次去重中排除',
  );
  assert.equal(getReconciliationCenter(OWNER, null, new Date('2031-04-30T16:30:00.000Z')).month, '2031-05');
});
