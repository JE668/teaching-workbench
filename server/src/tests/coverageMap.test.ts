import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { CALENDAR_SPECS, getDataCoverageMap } from '../operations/coverageMap.js';

initRenewalDb();
const NOW = new Date('2026-12-24T09:00:00+08:00');
const OWNER = 88001;
const OTHER = 88002;
function report(owner: number, month: string, name: string): number {
  return Number(
    renewalDb
      .prepare(
        "INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by, status, uploaded_at) VALUES (?, ?, ?, ?, 'committed', ?)",
      )
      .run(name, name, month, owner, month + '-20T08:00:00Z').lastInsertRowid,
  );
}
function rowOf(map: ReturnType<typeof getDataCoverageMap>, key: string) {
  const found = map.sections.flatMap((section) => section.items).find((item) => item.key === key);
  assert.ok(found, 'missing coverage row ' + key);
  return found;
}

test('覆盖地图：月/周/日窗口按自然周期对齐，本期标记正确且总格子数守恒', () => {
  const map = getDataCoverageMap(OWNER, NOW);
  assert.equal(map.asOf, '2026-12-24');
  const [months, weeks, days] = map.sections;
  assert.deepEqual(
    months.periods.map((p) => p.period),
    [
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ],
  );
  assert.equal(months.periods.at(-1)?.current, true);
  assert.equal(months.periods.at(-2)?.current, false);
  assert.deepEqual(
    weeks.periods.map((p) => p.period),
    ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'],
  );
  assert.equal(weeks.periods.at(-1)?.end, '2026-12-27');
  assert.equal(weeks.periods.at(-1)?.current, true);
  assert.equal(days.periods.length, 14);
  assert.equal(days.periods[0]?.period, '2026-12-11');
  assert.equal(days.periods.at(-1)?.period, '2026-12-24');
  assert.equal(days.periods.at(-1)?.current, true);
  assert.equal(map.summary.calendarDatasets, 19);
  assert.equal(map.summary.snapshotDatasets, 4);
  const total = map.sections.flatMap((s) => s.items).reduce((sum, item) => sum + item.cells.length, 0);
  assert.equal(total, 12 * 12 + 3 * 8 + 4 * 14);
  assert.equal(map.summary.cellsCovered + map.summary.cellsMissing, total);
  assert.equal(
    map.sections
      .flatMap((s) => s.items)
      .every((item) => item.cells.length === (item.cadence === 'month' ? 12 : item.cadence === 'week' ? 8 : 14)),
    true,
  );
  assert.ok(map.notes.some((note) => note.includes('不等于业务为零')));
});

test('覆盖地图：本账号明细互不串数，共享表按各周期取行数，逐日不填零', () => {
  const nov = report(OWNER, '2026-11', 'cov-owner-nov');
  const dec = report(OWNER, '2026-12', 'cov-owner-dec');
  const other = report(OTHER, '2026-12', 'cov-other-dec');
  for (const [rid, id] of [
    [nov, 'A1'],
    [dec, 'A2'],
    [dec, 'A3'],
    [other, 'B1'],
    [other, 'B2'],
    [other, 'B3'],
  ] as const)
    renewalDb
      .prepare(
        'INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject, subject_renewed) VALUES (?, ?, ?, ?, 0)',
      )
      .run(rid, id, id, '数学');
  renewalDb
    .prepare(
      "INSERT INTO renewal_student_detail (report_id, student_id, student_name, renewed, source_row) VALUES (?, 'A2', '甲', 0, 1)",
    )
    .run(dec);
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, student_status, course_num, plan_hours) VALUES (?, '2026-12-14', '2026-12-20', 'A2', '甲', '在读', 1, 1)",
    )
    .run(dec);
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, student_status, course_num, plan_hours) VALUES (?, '2026-12-28', '2027-01-03', 'A2', '甲', '在读', 1, 1)",
    )
    .run(dec);
  renewalDb
    .prepare(
      "INSERT INTO renewal_ops_daily_income (owner_id, stat_date, stat_month, total_income, fetched_at) VALUES (?, '2026-12-23', '2026-12', 10, '2026-12-24T01:00:00Z')",
    )
    .run(OWNER);
  renewalDb
    .prepare(
      "INSERT INTO renewal_ops_daily_income (owner_id, stat_date, stat_month, total_income, fetched_at) VALUES (?, '2026-12-25', '2026-12', 99, '2026-12-25T01:00:00Z')",
    )
    .run(OTHER);
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_day (report_id, plan_date, student_id, subject, plan_hours, fetched_at) VALUES (?, '2026-12-24', 'A2', '数学', 1, '2026-12-24T02:00:00Z')",
    )
    .run(dec);
  const map = getDataCoverageMap(OWNER, NOW);
  const subject = rowOf(map, 'subject_detail');
  assert.equal(subject.scope, 'account');
  assert.equal(subject.covered, 2);
  assert.equal(subject.cells.find((cell) => cell.period === '2026-11')?.rows, 1);
  assert.equal(subject.cells.find((cell) => cell.period === '2026-12')?.rows, 2, '不包含其他账号同月 3 行');
  assert.equal(subject.latestAt, '2026-12-20T08:00:00Z');
  assert.equal(rowOf(map, 'student_detail').cells.find((cell) => cell.period === '2026-12')?.rows, 1);
  const plan = rowOf(map, 'plan_course');
  assert.equal(plan.scope, 'account');
  assert.equal(plan.cells.find((cell) => cell.period === '2026-12-14')?.rows, 1);
  assert.equal(
    plan.cells.some((cell) => cell.period === '2026-12-28'),
    false,
  );
  const income = rowOf(map, 'daily_income');
  assert.equal(income.cells.find((cell) => cell.period === '2026-12-23')?.rows, 1);
  assert.equal(income.cells.find((cell) => cell.period === '2026-12-22')?.state, 'missing');
  assert.equal(income.cells.find((cell) => cell.period === '2026-12-22')?.rows, 0);
  assert.equal(rowOf(map, 'plan_day').cells.find((cell) => cell.period === '2026-12-24')?.rows, 1);
  const otherOwner = getDataCoverageMap(OTHER, NOW);
  assert.equal(rowOf(otherOwner, 'subject_detail').cells.find((cell) => cell.period === '2026-12')?.rows, 3);
  const nobody = getDataCoverageMap(99999, NOW);
  assert.equal(rowOf(nobody, 'subject_detail').covered, 0);
  assert.equal(rowOf(nobody, 'plan_course').covered, 0, '排课也按报告归属账号过滤');
});

test('覆盖地图：最新考勤只认本账号最新快照，产能窗口带范围和行数，不把快照历史当逐日', () => {
  const att =
    "INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_id, course_date, duration_hours, student_id, student_name, subject, charged) VALUES (?, '2026-12', ?, ?, ?, ?, 1, 'A1', '甲', '数学', 1)";
  for (const [date, snap, id] of [
    ['2026-12-22', '2026-12-22', 'old1'],
    ['2026-12-22', '2026-12-22', 'old2'],
    ['2026-12-23', '2026-12-23', 'new1'],
    ['2026-12-24', '2026-12-24', 'other'],
  ] as const)
    renewalDb.prepare(att).run(date === '2026-12-24' ? OTHER : OWNER, snap, snap + 'T02:00:00Z', id, date);
  renewalDb
    .prepare(
      "INSERT INTO renewal_ops_capacity_snapshot (owner_id, range_from, range_to, fetched_at) VALUES (?, '2026-12-19', '2027-01-18', '2026-12-19T03:00:00Z')",
    )
    .run(OWNER);
  renewalDb
    .prepare(
      "INSERT INTO renewal_ops_capacity_day (owner_id, stat_date, scheduled_hours, fetched_at) VALUES (?, '2026-12-18', 0, '2026-12-19T03:00:00Z'), (?, '2026-12-19', 1, '2026-12-19T03:00:00Z'), (?, '2026-12-20', 2, '2026-12-19T03:00:00Z'), (?, '2026-12-21', 3, '2026-12-19T03:00:00Z')",
    )
    .run(OWNER, OWNER, OWNER, OWNER);
  const map = getDataCoverageMap(OWNER, NOW);
  const attendance = map.snapshots.find((s) => s.key === 'attendance');
  const capacity = map.snapshots.find((s) => s.key === 'capacity');
  assert.equal(attendance?.status, 'covered');
  assert.equal(attendance?.scope, 'account');
  assert.equal(attendance?.snapshotDate, '2026-12-23');
  assert.equal(attendance?.rows, 1, '仅统计最新快照，旧日和别的账号不计入');
  assert.deepEqual(attendance?.range, { from: '2026-12-23', to: '2026-12-23' });
  assert.equal(attendance?.fetchedAt, '2026-12-23T02:00:00Z');
  assert.equal(capacity?.status, 'covered');
  assert.equal(capacity?.rows, 3, '只统计声明范围内的逐日行，不含范围前一日');
  assert.deepEqual(capacity?.range, { from: '2026-12-19', to: '2027-01-18' });
  assert.equal(map.snapshots.find((s) => s.key === 'plan_balance')?.status, 'missing');
  assert.equal(getDataCoverageMap(99999, NOW).snapshots.find((s) => s.key === 'attendance')?.status, 'missing');
});

test('覆盖地图：月度课时消耗按报告归属账号统计，SQL 列名不歧义', () => {
  const rep = report(OWNER, '2026-11', 'consume-own.xlsx');
  renewalDb
    .prepare(
      "INSERT INTO renewal_month_consume (report_id, stat_month, student_id, student_name, subject, consume_hours, real_amount, fetched_at) VALUES (?, '2026-11', 'S1', '甲', '数学', 2, 100, '2026-11-30T10:00:00Z'), (?, '2026-12', 'S2', '乙', '英语', 3, 200, '2026-12-20T10:00:00Z')",
    )
    .run(rep, rep);
  const otherRep = report(OTHER, '2026-11', 'consume-other.xlsx');
  renewalDb
    .prepare(
      "INSERT INTO renewal_month_consume (report_id, stat_month, student_id, student_name, subject, consume_hours, real_amount, fetched_at) VALUES (?, '2026-11', 'S9', '丙', '数学', 1, 50, '2026-11-30T10:00:00Z')",
    )
    .run(otherRep);
  const map = getDataCoverageMap(OWNER, NOW);
  const row = rowOf(map, 'month_consume');
  const cells = new Map(row.cells.map((cell) => [cell.period, cell]));
  assert.equal(cells.get('2026-11')?.rows, 1, '只统计本账号报告下的月度课时消耗');
  assert.equal(cells.get('2026-12')?.rows, 1);
  assert.equal(cells.get('2026-10')?.rows, 0);
  assert.equal(cells.get('2026-11')?.latestAt, '2026-11-30T10:00:00Z');
});

test('覆盖地图：每个日历数据集的 SQL 都能执行且返回 period/n/latest_at', () => {
  for (const spec of CALENDAR_SPECS) {
    assert.ok(spec.sql.includes('?'), spec.key + ' 应带账号参数占位符');
    const rows = renewalDb.prepare(spec.sql).all(OWNER) as Array<Record<string, unknown>>;
    for (const row of rows) {
      assert.ok('period' in row, spec.key + ' 缺 period 列');
      assert.ok('n' in row, spec.key + ' 缺 n 列');
      assert.ok('latest_at' in row, spec.key + ' 缺 latest_at 列');
    }
  }
});

test('覆盖地图：SQL 报错不会静默吞掉，会写进说明', () => {
  // 模拟列名歧义（真实 bug 类型）：JOIN 后未限定 stat_month。
  renewalDb.exec(
    'CREATE TEMP VIEW cov_ambiguous AS SELECT stat_month AS period, COUNT(*) AS n, MAX(uploaded_at) AS latest_at FROM renewal_report a JOIN renewal_report b ON a.id = b.id GROUP BY stat_month',
  );
  const spec = CALENDAR_SPECS.find((item) => item.key === 'ops_target');
  assert.ok(spec, '缺少 ops_target 数据集');
  const original = spec.sql;
  try {
    spec.sql = 'SELECT period, n, latest_at FROM cov_ambiguous';
    const map = getDataCoverageMap(OWNER, NOW);
    assert.ok(
      map.notes.some((note) => note.includes('读取失败') && note.includes(spec.label)),
      '读取失败应出现在说明里，而不是显示成没有记录',
    );
  } finally {
    spec.sql = original;
  }
});
