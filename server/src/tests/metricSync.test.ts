import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { BiAuthError, BiQueryError, type BiStructColumn } from '../renewal/biClient.js';
import {
  factsOf,
  parseNameError,
  resolveSelect,
  syncMetricReport,
  syncWeeklyGroupArchive,
  type MetricReader,
} from '../operations/metricSync.js';
import { settledWeekOf } from '../operations/weeklyRisk.js';
import { getMetricBoard } from '../operations/metrics.js';
import { recordTeachingBatch, teachingFacts } from '../services/teachingData/persist.js';

/**
 * 3S 指标：筛选项自适应、率与量的汇总、落库、看板组装、教学提取落库。
 *
 * 这一层最容易出两种哑巴错：①筛选项少一个 BI 就 400，整张报表没数；
 * ②率列直接相加得出 300%，页面上看着像真数据。两个都锁住。
 */

initRenewalDb();

let metricOwnerSeq = 7000;

function ownedReport(owner?: number): number {
  const useOwner = owner ?? metricOwnerSeq++;
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES ('x.xlsx', NULL, 1, '2026-12', '示例学习中心', ?, 0, 0, 'committed', '', '2026-12-08 10:00:00')
  `,
    )
    .run(useOwner);
  return Number(inserted.lastInsertRowid);
}

const COLUMNS: BiStructColumn[] = [
  { prop: 'sum_month', label: '统计月份' },
  { prop: 'org_id', label: '学习中心ID' },
  { prop: 'income_total', label: '营业收入合计' },
  { prop: 'income_rate', label: '收入完成率' },
];

test('筛选项自适应：BI 说缺 grade_id 就补上，说 staff_account 不认就删掉', async () => {
  const select = await (async () => {
    let attempt = 0;
    const reader: MetricReader = {
      orgId: 'ORG_DEMO',
      struct: async () => COLUMNS,
      rows: async (_code, given) => {
        attempt += 1;
        if (attempt === 1) throw new BiQueryError('could not find name grade_id in map[sum_month org_id]');
        if (attempt === 2) {
          assert.ok('grade_id' in given, '第二轮应该补上 grade_id');
          throw new BiQueryError('could not find name staff_account in map[sum_month org_id grade_id]');
        }
        assert.ok(!('staff_account' in given), '这张表不认 staff_account，应该删掉');
        assert.ok('grade_id' in given);
        return [{ income_total: 1200 }];
      },
    };
    const resolved = await resolveSelect(
      {
        code: 'demo',
        title: 'demo',
        group: 'study',
        source: 'bi',
        monthKeys: ['sum_month'],
        extraKeys: ['staff_account'],
      },
      reader,
      '2026-12',
      '2026-12-08',
    );
    return resolved;
  })();
  assert.equal(select.rows.length, 1);
  assert.equal(select.select.sum_month instanceof Object, true);
});

test('率列取平均、量列取合计，且都记下「几行汇出来的」', () => {
  const rows = [
    { income_rate: 50, income_total: 100 },
    { income_rate: 70, income_total: 200 },
  ];
  const facts = factsOf(
    [
      { prop: 'income_rate', label: '收入完成率' },
      { prop: 'income_total', label: '营业收入合计' },
    ],
    rows,
  );
  const rate = facts.find((fact) => fact.key === 'income_rate');
  const total = facts.find((fact) => fact.key === 'income_total');
  assert.equal(rate?.value, 60, '两个 50/70 的率平均是 60，不是 120');
  assert.equal(rate?.unit, 'pct');
  assert.equal(total?.value, 300, '金额要合计');
  assert.equal(total?.rows, 2);
});

test('parseNameError 认得出 BI 的两种参数报错', () => {
  assert.deepEqual(parseNameError('could not find name grade_id in map[sum_month org_id]'), {
    name: 'grade_id',
    known: ['sum_month', 'org_id'],
  });
  assert.equal(parseNameError('别的错'), null);
});

test('同步一张报表：按月写事实，没取到值的列进 missing，状态记进 sync 表', async () => {
  const reportId = ownedReport();
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => COLUMNS,
    rows: async () => [
      { sum_month: 202612, income_total: 5000, income_rate: 80 },
      { sum_month: 202612, income_total: 3000, income_rate: 60 },
    ],
  };
  const result = await syncMetricReport('rptXhIncomeCampusMon', reader, { months: ['2026-12'], reportId });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.rows, 2);
  assert.deepEqual(result.months, ['2026-12']);
  assert.ok(result.missing.includes('学习中心ID'), '没有值的列要说出来');

  const facts = renewalDb
    .prepare(
      "SELECT metric_key, value, rows FROM renewal_metric_fact WHERE report_code = 'rptXhIncomeCampusMon' AND stat_month = '2026-12' ORDER BY metric_key",
    )
    .all() as Array<{ metric_key: string; value: number; rows: number }>;
  assert.equal(facts.length, 2, 'ID 列不该当指标落库');
  const total = facts.find((fact) => fact.metric_key === 'income_total');
  assert.equal(total?.value, 8000);

  const sync = renewalDb
    .prepare("SELECT status, rows FROM renewal_metric_sync WHERE report_code = 'rptXhIncomeCampusMon'")
    .get() as { status: string; rows: number };
  assert.equal(sync.status, 'succeeded');
  assert.equal(sync.rows, 2);
});

test('BI 授权过期：状态记 auth_expired，不写事实', async () => {
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => {
      throw new BiAuthError();
    },
    rows: async () => [],
  };
  const result = await syncMetricReport('subjectGroupSaturationMon', reader, { months: ['2026-11'] });
  assert.equal(result.status, 'auth_expired');
  assert.match(result.message, /会话已过期/);
  const count = renewalDb
    .prepare("SELECT COUNT(*) AS n FROM renewal_metric_fact WHERE report_code = 'subjectGroupSaturationMon'")
    .get() as { n: number };
  assert.equal(count.n, 0);
});

test('0 行分两种：当前月是月初未出数，历史月才提示口径可能不对', async () => {
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => COLUMNS,
    rows: async () => [],
  };
  const current = await syncMetricReport('rptXhIncomeCampusMon', reader, {
    months: ['2026-12'],
    reportId: ownedReport(),
    today: '2026-12-03',
  });
  assert.equal(current.status, 'empty');
  assert.match(current.message, /2026-12 是当前月，BI 月报还没出数/);
  assert.doesNotMatch(current.message, /筛选条件可能对不上/);

  const history = await syncMetricReport('rptXhIncomeCampusMon', reader, {
    months: ['2026-10'],
    reportId: ownedReport(),
    today: '2026-12-03',
  });
  assert.equal(history.status, 'empty');
  assert.match(history.message, /BI 这个月返回 0 行（筛选条件可能对不上这张报表）/);
});

test('0 行不清旧事实与原始行：保留上一次成功快照', async () => {
  const owner = metricOwnerSeq++;
  const reportId = ownedReport(owner);
  const full: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => COLUMNS,
    rows: async () => [{ sum_month: '2026-11', income_total: 1200 }],
  };
  const first = await syncMetricReport('rptXhIncomeCampusMon', full, { months: ['2026-11'], reportId, ownerId: owner });
  assert.equal(first.status, 'succeeded');
  const before = renewalDb
    .prepare(
      "SELECT COUNT(*) AS n FROM renewal_metric_fact WHERE owner_id = ? AND report_code = 'rptXhIncomeCampusMon'",
    )
    .get(owner) as { n: number };
  assert.ok(before.n > 0);
  const rawBefore = renewalDb
    .prepare("SELECT COUNT(*) AS n FROM renewal_metric_raw WHERE owner_id = ? AND report_code = 'rptXhIncomeCampusMon'")
    .get(owner) as { n: number };
  assert.ok(rawBefore.n > 0);

  const empty: MetricReader = { orgId: 'ORG_DEMO', struct: async () => COLUMNS, rows: async () => [] };
  const second = await syncMetricReport('rptXhIncomeCampusMon', empty, {
    months: ['2026-11'],
    reportId,
    ownerId: owner,
  });
  assert.equal(second.status, 'empty');
  const after = renewalDb
    .prepare(
      "SELECT COUNT(*) AS n FROM renewal_metric_fact WHERE owner_id = ? AND report_code = 'rptXhIncomeCampusMon'",
    )
    .get(owner) as { n: number };
  assert.equal(after.n, before.n, '0 行不应清掉旧事实');
  const rawAfter = renewalDb
    .prepare("SELECT COUNT(*) AS n FROM renewal_metric_raw WHERE owner_id = ? AND report_code = 'rptXhIncomeCampusMon'")
    .get(owner) as { n: number };
  assert.equal(rawAfter.n, rawBefore.n, '0 行不应清掉旧原始行');
});

test('看板按 3S 分组组装，没同步过的报表给 pending 而不是一排 0', () => {
  const owner = 7333;
  const reportId = ownedReport(owner);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_metric_fact (owner_id, report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows, fetched_at)
    VALUES (?, ?, 'subjectGroupSaturationMon', '2026-10', 'saturation', '饱和度', 'pct', 72.5, 'total', '', 3, '2026-10-31 10:00:00')
  `,
    )
    .run(owner, reportId);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_metric_sync (owner_id, report_code, title, status, rows, months, columns_used, missing, message, fetched_at, duration_ms)
    VALUES (?, 'subjectGroupSaturationMon', '饱和度（科组·月）', 'succeeded', 3, '["2026-10"]', '{"saturation":"饱和度"}', '[]', '拿到 3 行', '2026-10-31 10:00:00', 800)
    ON CONFLICT(owner_id, report_code) DO UPDATE SET status = excluded.status, rows = excluded.rows, fetched_at = excluded.fetched_at
  `,
    )
    .run(owner);

  const board = getMetricBoard(owner, '2026-10');
  assert.deepEqual(board.months, ['2026-10']);
  assert.equal(board.month, '2026-10');
  assert.equal(board.groups.length, 3);
  assert.equal(board.coverage.total, 14, '十张 BI 月报 + 教学平台四块');
  const subject = board.groups.find((group) => group.key === 'subject');
  const saturation = subject?.reports.find((report) => report.code === 'subjectGroupSaturationMon');
  assert.equal(saturation?.metrics[0].value, 72.5);
  assert.equal(saturation?.metrics[0].unit, 'pct');
  const cashflow = board.groups
    .find((group) => group.key === 'study')
    ?.reports.find((report) => report.code === 'cashflowOrgViewMon');
  assert.equal(cashflow?.status, 'pending');
  assert.equal(cashflow?.metrics.length, 0);
});

test('教学平台提取：率用分子合计除分母合计，行按上课日期分月落库', () => {
  const rows = [
    {
      teacherName: '钱老师',
      studentName: '张三',
      studentNo: 'S1',
      courseDate: '2026-11-03',
      mustUploadNum: 2,
      uploadNum: 1,
      courseNum: 1,
    },
    {
      teacherName: '钱老师',
      studentName: '李四',
      studentNo: 'S2',
      courseDate: '2026-11-18',
      mustUploadNum: 2,
      uploadNum: 2,
      courseNum: 1,
    },
    {
      teacherName: '吴老师',
      studentName: '王五',
      studentNo: 'S3',
      courseDate: '2026-12-02',
      mustUploadNum: 1,
      uploadNum: 0,
      courseNum: 1,
    },
  ];
  const november = teachingFacts(rows.slice(0, 2), 'feedback');
  const rate = november.find((fact) => fact.key === 'uploadRate');
  assert.equal(rate?.value, 75, '3 / 4 应是 75%，不是 (50+100)/2');
  assert.equal(november.find((fact) => fact.key === 'students')?.value, 2);
  assert.equal(november.find((fact) => fact.key === 'teachers')?.value, 1);

  const owner = 7444;
  const result = recordTeachingBatch({
    ownerId: owner,
    fetchId: 'f-1',
    modelType: 'feedback',
    dept: 'all',
    startDate: '2026-11-01',
    endDate: '2026-12-31',
    schoolYear: '',
    term: '',
    examType: '',
    rows,
    warnings: [],
  });
  assert.equal(result.rows, 3);
  assert.deepEqual(result.months, ['2026-11', '2026-12']);
  const stored = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM teaching_fetch_row WHERE batch_id = ?')
    .get(result.batchId) as { n: number };
  assert.equal(stored.n, 3, '全量行要落库，不只是预览那几列');
  const facts = renewalDb
    .prepare(
      "SELECT SUM(value) AS v FROM renewal_metric_fact WHERE report_code = 'teaching.feedback' AND stat_month = '2026-11' AND metric_key = 'uploadNum'",
    )
    .get() as { v: number };
  assert.equal(facts.v, 3);
});

test('parseNameError 也认得 SQL 的未知列与无法解析列报错', () => {
  assert.deepEqual(parseNameError("Unknown column 'subject_group_type' in 'where clause'"), {
    name: 'subject_group_type',
    known: [],
  });
  assert.deepEqual(parseNameError("Column 'r.sum_month' cannot be resolved"), { name: 'sum_month', known: [] });
});

test('饱和度只带它认识的筛选键，不再发送被 BI 拒绝的科组类型等列', async () => {
  let seen: Record<string, unknown> | null = null;
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => [
      { prop: 'sum_month', label: '年月' },
      { prop: 'saturation_value', label: '本月课消饱和度' },
      { prop: 'consume_hours', label: '饱和度课消' },
    ],
    rows: async (_code, select) => {
      seen = select;
      return [{ sum_month: 202611, saturation_value: 0.6243, consume_hours: 2785.5 }];
    },
  };
  const result = await syncMetricReport('subjectGroupSaturationMon', reader, { months: ['2026-11'] });
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(seen, {
    org_id: ['ORG_DEMO'],
    sum_month: ['202611'],
    subject_group_id: ['ALL_ID'],
    subject_id: ['ALL_ID'],
  });
});

test('返学率按 BI 默认统计期取一次并写入所选月，不拿自然月当 dt', async () => {
  let seen: Record<string, unknown> | null = null;
  let periodCalls = 0;
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => [
      { prop: 'period_name', label: '统计周期' },
      { prop: 'return_rate', label: '科次返学率' },
      { prop: 'dm_student_num', label: '前期排课科次数' },
    ],
    rows: async (_code, select) => {
      seen = select;
      return [{ period_name: '2027学年秋季9月', return_rate: 0.6517, dm_student_num: 379, mc_student_num: 247 }];
    },
    defaultPeriod: async (tableId) => {
      periodCalls += 1;
      assert.equal(tableId, 'returnPeriod');
      return { id: '20271', name: '2027学年秋季9月' };
    },
  };
  const result = await syncMetricReport('rptXhReturnSubjectRate', reader, { months: ['2026-12', '2026-11'] });
  assert.equal(result.status, 'succeeded');
  assert.equal(periodCalls, 1, '一次同步只取一次默认统计期');
  assert.equal(result.rows, 1);
  assert.deepEqual(result.months, ['2026-12'], '统计期不是月报，只记录到最新所选月');
  assert.deepEqual(seen, {
    org_id: ['ORG_DEMO'],
    dt: ['20271'],
    product_type: ['ALL_ID'],
    grade_id: ['GRADE_ALL_ID'],
    subject_group_id: ['ALL_ID'],
    subject_id: ['ALL_ID'],
    teacher_type: ['ALL_ID'],
    study_manager_type: ['ALL_ID'],
  });
  assert.match(result.message, /2027学年秋季9月/);
  assert.equal(result.rawRows, 1);
  const fact = renewalDb
    .prepare(
      "SELECT value FROM renewal_metric_fact WHERE report_code = 'rptXhReturnSubjectRate' AND stat_month = '2026-12' AND metric_key = 'return_rate'",
    )
    .get() as { value: number };
  assert.equal(fact.value, 0.6517);
});

test('通用指标里的现金流只复用本地快照，不再问返回空列定义的 BI 报表', async () => {
  const month = '2034-01';
  renewalDb
    .prepare(
      "INSERT OR REPLACE INTO renewal_ops_cashflow_month (stat_month, new_amount, renewal_amount, total_amount, target_amount, fetched_at) VALUES (?, 1000, 2000, 3000, 4000, '2034-02-01T00:00:00.000Z')",
    )
    .run(month);
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => {
      throw new Error('现金流指标不应再请求 /struct');
    },
    rows: async () => {
      throw new Error('现金流指标不应再请求 /report');
    },
  };
  const result = await syncMetricReport('cashflowOrgViewMon', reader, { months: [month] });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.rows, 1);
  assert.equal(result.facts, 4);
  assert.equal(result.fetchedAt, '2034-02-01T00:00:00.000Z');
  const facts = renewalDb
    .prepare(
      "SELECT metric_key, value FROM renewal_metric_fact WHERE report_code = 'cashflowOrgViewMon' AND stat_month = ? ORDER BY metric_key",
    )
    .all(month) as Array<{ metric_key: string; value: number }>;
  assert.deepEqual(facts, [
    { metric_key: 'new_amount', value: 1000 },
    { metric_key: 'renewal_amount', value: 2000 },
    { metric_key: 'target_amount', value: 4000 },
    { metric_key: 'total_amount', value: 3000 },
  ]);
  const sync = renewalDb
    .prepare("SELECT status, rows FROM renewal_metric_sync WHERE report_code = 'cashflowOrgViewMon'")
    .get() as { status: string; rows: number };
  assert.deepEqual(sync, { status: 'succeeded', rows: 1 });
});

test('现金流快照没有当前月时提示月初未出数，不让人以为同步坏了', async () => {
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    struct: async () => {
      throw new Error('现金流指标不应再请求 /struct');
    },
    rows: async () => {
      throw new Error('现金流指标不应再请求 /report');
    },
  };
  const result = await syncMetricReport('cashflowOrgViewMon', reader, {
    months: ['2034-03'],
    today: '2034-03-02',
  });
  assert.equal(result.status, 'empty');
  assert.match(result.message, /月初属正常/);
  assert.match(result.message, /2034-03/);
});

test('周均指标逐组取周报：中心与科组事实分行保存，原始汇总整周归档', async () => {
  const reportId = ownedReport(7511);
  const seen: Array<{ code: string; select: Record<string, unknown> }> = [];
  const subjectCode = 'rptXhPersonSubjectGroupSubjectAvgWeek';
  const studentCode = 'rptXhPersonSubjectGroupStudentAvgWeek';
  const subjectGroups = [
    {
      id: 'DEPT_MATH',
      name: '数学组',
      subject: { hours: 307, total: 181, avg: 1.7 },
      student: { hours: 307, total: 181, avg: 1.7 },
    },
    {
      id: 'DEPT_SCIENCE',
      name: '理综组',
      subject: { hours: 127, total: 73, avg: 1.74 },
      student: { hours: 127, total: 66, avg: 1.92 },
    },
    {
      id: 'DEPT_ARTS',
      name: '文科组',
      subject: { hours: 204.34, total: 114, avg: 1.79 },
      student: { hours: 204.34, total: 107, avg: 1.91 },
    },
  ];
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    dimensions: async (tableId) => {
      assert.equal(tableId, 'subjectGroup');
      return [{ id: 'ALL_ID', name: '汇总' }, ...subjectGroups.map((item) => ({ id: item.id, name: item.name }))];
    },
    struct: async (code) =>
      code.endsWith('SubjectAvgWeek')
        ? [
            { prop: 'week_id', label: '周' },
            { prop: 'week_name', label: '周' },
            { prop: 'week_duration', label: '周起止日期' },
            { prop: 'consume_hours', label: '学生课消' },
            { prop: 'total_subject_count', label: '总科次' },
            { prop: 'subject_avg_count', label: '单科周平均' },
          ]
        : [
            { prop: 'week_id', label: '周' },
            { prop: 'week_name', label: '周' },
            { prop: 'week_duration', label: '周起止日期' },
            { prop: 'consume_hours', label: '学生课消' },
            { prop: 'total_student_count', label: '总学生数' },
            { prop: 'student_avg_count', label: '单位学员周平均' },
          ],
    rows: async (code, select) => {
      seen.push({ code, select });
      const requested = Number(String((select.week_id as string[])[0]).split('$$')[0]);
      const groupId = String((select.subject_group_id as string[])[0]);
      const subjectReport = code.endsWith('SubjectAvgWeek');
      const group = subjectGroups.find((item) => item.id === groupId);
      const data = group
        ? subjectReport
          ? group.subject
          : group.student
        : subjectReport
          ? { hours: 638.34, total: 368, avg: 1.73 }
          : { hours: 638.34, total: 263, avg: 2.43 };
      return [
        {
          week_id: requested,
          week_name: '2026-12 第2周',
          week_duration: '20261207 ~ 20261213',
          subject_group_id: groupId,
          subject_group_name: group?.name ?? '全中心',
          consume_hours: data.hours,
          ...(subjectReport
            ? { total_subject_count: data.total, subject_avg_count: data.avg }
            : { total_student_count: data.total, student_avg_count: data.avg }),
        },
      ];
    },
  };
  const subject = await syncMetricReport(subjectCode, reader, {
    months: ['2034-02', '2034-01'],
    reportId,
    today: '2026-12-19',
  });
  const student = await syncMetricReport(studentCode, reader, {
    months: ['2034-02', '2034-01'],
    reportId,
    today: '2026-12-19',
  });
  assert.equal(subject.status, 'succeeded', subject.message);
  assert.equal(student.status, 'succeeded', student.message);
  assert.equal(seen.length, 8, '两张周报各查中心一次、三个具体科组各一次；不按月份重复');
  const subjectQueries = seen.filter((item) => item.code === subjectCode);
  assert.equal(subjectQueries.length, 4);
  for (const query of subjectQueries) assert.deepEqual(query.select.week_id, ['2026122$$2026122']);
  assert.deepEqual(subjectQueries[0].select.grade_id, ['GRADE_ALL_ID']);
  assert.deepEqual(subjectQueries[0].select.teacher_id, ['ALL_ID']);
  assert.deepEqual(
    subjectQueries.map((item) => (item.select.subject_group_id as string[])[0]),
    ['ALL_ID', 'DEPT_MATH', 'DEPT_SCIENCE', 'DEPT_ARTS'],
  );
  assert.equal('teacher_id' in seen.find((item) => item.code === studentCode)!.select, false);
  assert.match(subject.message, /2026-12-07 ~ 2026-12-13/);
  assert.match(subject.message, /逐科组归档 4 条，其中 3 个具体科组/);
  assert.deepEqual(subject.months, ['2034-02']);
  const facts = renewalDb
    .prepare(
      'SELECT report_code, stat_month, metric_key, dim_type, dim_value, value FROM renewal_metric_fact WHERE report_id = ? ORDER BY report_code, metric_key',
    )
    .all(reportId) as Array<{
    report_code: string;
    stat_month: string;
    metric_key: string;
    dim_type: string;
    dim_value: string;
    value: number;
  }>;
  assert.ok(facts.length > 0 && facts.every((row) => row.stat_month === '2034-02'));
  const valueOf = (code: string, key: string, dimType: string, dimValue: string) =>
    facts.find(
      (row) =>
        row.report_code === code && row.metric_key === key && row.dim_type === dimType && row.dim_value === dimValue,
    )?.value;
  assert.equal(valueOf(subjectCode, 'subject_avg_count', 'total', ''), 1.73);
  assert.equal(valueOf(subjectCode, 'subject_avg_count', 'subjectGroup', '数学组'), 1.7);
  assert.equal(valueOf(subjectCode, 'subject_avg_count', 'subjectGroup', '文科组'), 1.79);
  assert.equal(valueOf(studentCode, 'student_avg_count', 'total', ''), 2.43);
  assert.equal(valueOf(studentCode, 'student_avg_count', 'subjectGroup', '数学组'), 1.7);
  assert.equal(valueOf(studentCode, 'student_avg_count', 'subjectGroup', '理综组'), 1.92);
  assert.equal(valueOf(studentCode, 'student_avg_count', 'subjectGroup', '文科组'), 1.91);
  assert.equal(valueOf(studentCode, 'consume_hours', 'subjectGroup', '文科组'), 204.34);
  assert.equal(
    valueOf(studentCode, 'student_avg_count', 'subjectGroup', '全中心'),
    undefined,
    '中心只记 total，不能再伪造一个 summary 组',
  );
  const archived = renewalDb
    .prepare(
      'SELECT report_code, week_id, subject_group_id, subject_group_name, rows, payload FROM renewal_weekly_group_metric WHERE report_id = ? ORDER BY report_code, id',
    )
    .all(reportId) as Array<{
    report_code: string;
    week_id: number;
    subject_group_id: string;
    subject_group_name: string;
    rows: number;
    payload: string;
  }>;
  assert.equal(archived.length, 8);
  assert.ok(archived.every((row) => row.week_id === 2026122 && row.rows === 1));
  assert.deepEqual(
    archived.filter((row) => row.report_code === subjectCode).map((row) => row.subject_group_name),
    ['全中心', '数学组', '理综组', '文科组'],
  );
  const artsArchive = archived.find((row) => row.report_code === studentCode && row.subject_group_id === 'DEPT_ARTS');
  assert.equal((JSON.parse(artsArchive!.payload) as Array<{ consume_hours: number }>)[0].consume_hours, 204.34);
  const raw = renewalDb
    .prepare('SELECT report_code, rows FROM renewal_metric_raw WHERE report_id = ? ORDER BY report_code')
    .all(reportId) as Array<{ report_code: string; rows: number }>;
  assert.deepEqual(
    raw,
    [
      { report_code: studentCode, rows: 1 },
      { report_code: subjectCode, rows: 1 },
    ],
    'raw 表是中心汇总快照；完整分组原文在周归档表',
  );
  assert.equal(subject.rows, 4);
  assert.equal(subject.rawRows, 1);
});

test('逐组取数中途失败：不更新事实、中心 raw 或科组归档，旧快照原样保留', async () => {
  const reportId = ownedReport(7512);
  const code = 'rptXhPersonSubjectGroupStudentAvgWeek';
  const oldWeek = 2026121;
  const fetchedWeek = 2026122;
  const insertFact = renewalDb.prepare(
    'INSERT INTO renewal_metric_fact (report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  insertFact.run(
    reportId,
    code,
    '2034-03',
    'student_avg_count',
    '单位学员周平均',
    'ratio',
    9.99,
    'subjectGroup',
    '数学组',
    1,
  );
  insertFact.run(reportId, code, '2034-03', 'student_avg_count', '单位学员周平均', 'ratio', 8.88, 'total', '', 1);
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_raw (report_id, report_code, stat_month, rows, payload, truncated) VALUES (?, ?, ?, ?, ?, 0)',
    )
    .run(reportId, code, '2034-03', 1, JSON.stringify([{ old: true }]));
  renewalDb
    .prepare(
      'INSERT INTO renewal_weekly_group_metric (report_id, report_code, week_id, week_name, week_start, week_end, subject_group_id, subject_group_name, rows, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      reportId,
      code,
      oldWeek,
      '旧周',
      '2026-11-30',
      '2026-12-06',
      'DEPT_MATH',
      '数学组',
      1,
      JSON.stringify([{ consume_hours: 1, old: true }]),
    );
  let calls = 0;
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    dimensions: async () => [
      { id: 'ALL_ID', name: '汇总' },
      { id: 'DEPT_MATH', name: '数学组' },
      { id: 'DEPT_SCIENCE', name: '理综组' },
    ],
    struct: async () => [
      { prop: 'week_id', label: '周' },
      { prop: 'consume_hours', label: '学生课消' },
      { prop: 'student_avg_count', label: '单位学员周平均' },
    ],
    rows: async (_code, select) => {
      calls += 1;
      const groupId = String((select.subject_group_id as string[])[0]);
      if (groupId === 'DEPT_SCIENCE') throw new BiQueryError('模拟理综组请求超时');
      return [
        {
          week_id: fetchedWeek,
          subject_group_id: groupId,
          consume_hours: groupId === 'ALL_ID' ? 200 : 100,
          student_avg_count: groupId === 'ALL_ID' ? 2 : 3,
        },
      ];
    },
  };
  const result = await syncMetricReport(code, reader, { months: ['2034-03'], reportId, today: '2026-12-19' });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /模拟理综组请求超时/);
  assert.equal(calls, 3, '中心、数学组成功，理综组失败后不继续写库');
  const facts = renewalDb
    .prepare('SELECT value FROM renewal_metric_fact WHERE report_id = ? ORDER BY value DESC')
    .all(reportId) as Array<{ value: number }>;
  assert.deepEqual(
    facts.map((row) => row.value),
    [9.99, 8.88],
  );
  const raw = renewalDb.prepare('SELECT payload FROM renewal_metric_raw WHERE report_id = ?').get(reportId) as {
    payload: string;
  };
  assert.deepEqual(JSON.parse(raw.payload), [{ old: true }]);
  const archive = renewalDb
    .prepare('SELECT week_name, subject_group_name, payload FROM renewal_weekly_group_metric WHERE report_id = ?')
    .all(reportId) as Array<{ week_name: string; subject_group_name: string; payload: string }>;
  assert.equal(archive.length, 1);
  assert.equal(archive[0].week_name, '旧周');
  assert.equal(archive[0].subject_group_name, '数学组');
  assert.equal(
    (
      renewalDb
        .prepare('SELECT COUNT(*) AS n FROM renewal_weekly_group_metric WHERE report_id = ? AND week_id = ?')
        .get(reportId, fetchedWeek) as { n: number }
    ).n,
    0,
    '失败的新周快照没有写入任何科组',
  );
  assert.deepEqual(JSON.parse(archive[0].payload), [{ consume_hours: 1, old: true }]);
});

test('历史周回填只归档两张周报的中心与逐科组原行，不改当前事实或中心 raw', async () => {
  const reportId = ownedReport(7513);
  const code = 'rptXhPersonSubjectGroupStudentAvgWeek';
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_fact (report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, code, '2034-05', 'consume_hours', '学生课消', 'hour', 777, 'total', '', 1);
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_raw (report_id, report_code, stat_month, rows, payload, truncated) VALUES (?, ?, ?, 1, ?, 0)',
    )
    .run(reportId, code, '2034-05', JSON.stringify([{ current: true }]));
  const target = settledWeekOf('2026-11-30');
  const reader: MetricReader = {
    orgId: 'ORG_DEMO',
    dimensions: async () => [
      { id: 'ALL_ID', name: '汇总' },
      { id: 'DEPT_MATH', name: '数学组' },
    ],
    struct: async () => [
      { prop: 'week_id', label: '周' },
      { prop: 'consume_hours', label: '学生课消' },
      { prop: 'student_avg_count', label: '单位学员周平均' },
      { prop: 'subject_avg_count', label: '单科周平均' },
    ],
    rows: async (_code, select) => {
      const groupId = String((select.subject_group_id as string[])[0]);
      return [
        {
          week_id: target.weekId,
          week_name: '历史周',
          subject_group_id: groupId,
          subject_group_name: groupId === 'ALL_ID' ? '汇总' : '数学组',
          consume_hours: groupId === 'ALL_ID' ? 200 : 120,
          student_avg_count: groupId === 'ALL_ID' ? 2 : 1.5,
          subject_avg_count: groupId === 'ALL_ID' ? 1.8 : 1.4,
        },
      ];
    },
  };
  const result = await syncWeeklyGroupArchive(reader, { weekStart: '2026-11-30', factMonth: null, reportId });
  assert.equal(result.weekId, target.weekId);
  assert.equal(result.rows, 4);
  assert.equal(result.archiveRows, 4);
  const facts = renewalDb
    .prepare('SELECT value, stat_month FROM renewal_metric_fact WHERE report_id = ?')
    .all(reportId) as Array<{ value: number; stat_month: string }>;
  assert.deepEqual(facts, [{ value: 777, stat_month: '2034-05' }]);
  const raw = renewalDb.prepare('SELECT payload FROM renewal_metric_raw WHERE report_id = ?').get(reportId) as {
    payload: string;
  };
  assert.deepEqual(JSON.parse(raw.payload), [{ current: true }]);
  const archive = renewalDb
    .prepare(
      'SELECT report_code, week_start, week_end, subject_group_name, payload FROM renewal_weekly_group_metric WHERE report_id = ? ORDER BY report_code, subject_group_name',
    )
    .all(reportId) as Array<{
    report_code: string;
    week_start: string;
    week_end: string;
    subject_group_name: string;
    payload: string;
  }>;
  assert.equal(archive.length, 4);
  assert.ok(archive.every((row) => row.week_start === '2026-11-30' && row.week_end === '2026-12-06'));
  assert.deepEqual([...new Set(archive.map((row) => row.subject_group_name))].sort(), ['汇总', '数学组'].sort());
  const math = JSON.parse(
    archive.find((row) => row.report_code.endsWith('StudentAvgWeek') && row.subject_group_name === '数学组')!.payload,
  )[0];
  assert.equal(math.consume_hours, 120);
  assert.equal(math.week_id, target.weekId);
});

test('阶段评估行里没有上课日期，落库归到提取当月并说明口径', () => {
  const result = recordTeachingBatch(
    {
      ownerId: 7555,
      fetchId: 'f-2',
      modelType: 'evaluate_analysis',
      dept: 'math',
      startDate: '',
      endDate: '',
      schoolYear: '2025-2026',
      term: '1',
      examType: '1',
      rows: [{ teacherName: '钱老师', studentName: '张三', mustUploadNum: 4, uploadNum: 3 }],
      warnings: [],
    },
    '2026-12-08',
  );
  assert.deepEqual(result.months, ['2026-12']);
  const rate = renewalDb
    .prepare(
      "SELECT value FROM renewal_metric_fact WHERE report_code = 'teaching.evaluate_analysis' AND stat_month = '2026-12' AND metric_key = 'assessRate'",
    )
    .get() as { value: number };
  assert.equal(rate.value, 75);
});
