import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { BiAuthError, BiQueryError, type BiStructColumn } from '../renewal/biClient.js';
import { factsOf, parseNameError, resolveSelect, syncMetricReport, type MetricReader } from '../operations/metricSync.js';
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
  const inserted = renewalDb.prepare(`
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES ('x.xlsx', NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-08 10:00:00')
  `).run(useOwner);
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
      orgId: 'ORG0000000706',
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
      { code: 'demo', title: 'demo', group: 'study', source: 'bi', monthKeys: ['sum_month'], extraKeys: ['staff_account'] },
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
  const facts = factsOf([
    { prop: 'income_rate', label: '收入完成率' },
    { prop: 'income_total', label: '营业收入合计' },
  ], rows);
  const rate = facts.find(fact => fact.key === 'income_rate');
  const total = facts.find(fact => fact.key === 'income_total');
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
    orgId: 'ORG0000000706',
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

  const facts = renewalDb.prepare(
    "SELECT metric_key, value, rows FROM renewal_metric_fact WHERE report_code = 'rptXhIncomeCampusMon' AND stat_month = '2026-12' ORDER BY metric_key",
  ).all() as Array<{ metric_key: string; value: number; rows: number }>;
  assert.equal(facts.length, 2, 'ID 列不该当指标落库');
  const total = facts.find(fact => fact.metric_key === 'income_total');
  assert.equal(total?.value, 8000);

  const sync = renewalDb.prepare("SELECT status, rows FROM renewal_metric_sync WHERE report_code = 'rptXhIncomeCampusMon'").get() as { status: string; rows: number };
  assert.equal(sync.status, 'succeeded');
  assert.equal(sync.rows, 2);
});

test('BI 授权过期：状态记 auth_expired，不写事实', async () => {
  const reader: MetricReader = {
    orgId: 'ORG0000000706',
    struct: async () => { throw new BiAuthError(); },
    rows: async () => [],
  };
  const result = await syncMetricReport('subjectGroupSaturationMon', reader, { months: ['2026-11'] });
  assert.equal(result.status, 'auth_expired');
  assert.match(result.message, /会话已过期/);
  const count = renewalDb.prepare(
    "SELECT COUNT(*) AS n FROM renewal_metric_fact WHERE report_code = 'subjectGroupSaturationMon'",
  ).get() as { n: number };
  assert.equal(count.n, 0);
});

test('看板按 3S 分组组装，没同步过的报表给 pending 而不是一排 0', () => {
  const owner = 7333;
  const reportId = ownedReport(owner);
  renewalDb.prepare(`
    INSERT INTO renewal_metric_fact (report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows, fetched_at)
    VALUES (?, 'subjectGroupSaturationMon', '2026-10', 'saturation', '饱和度', 'pct', 72.5, 'total', '', 3, '2026-10-31 10:00:00')
  `).run(reportId);
  renewalDb.prepare(`
    INSERT INTO renewal_metric_sync (report_code, title, status, rows, months, columns_used, missing, message, fetched_at, duration_ms)
    VALUES ('subjectGroupSaturationMon', '饱和度（科组·月）', 'succeeded', 3, '["2026-10"]', '{"saturation":"饱和度"}', '[]', '拿到 3 行', '2026-10-31 10:00:00', 800)
    ON CONFLICT(report_code) DO UPDATE SET status = excluded.status, rows = excluded.rows, fetched_at = excluded.fetched_at
  `).run();

  const board = getMetricBoard(owner, '2026-10');
  assert.deepEqual(board.months, ['2026-10']);
  assert.equal(board.month, '2026-10');
  assert.equal(board.groups.length, 3);
  assert.equal(board.coverage.total, 14, '十张 BI 月报 + 教学平台四块');
  const subject = board.groups.find(group => group.key === 'subject');
  const saturation = subject?.reports.find(report => report.code === 'subjectGroupSaturationMon');
  assert.equal(saturation?.metrics[0].value, 72.5);
  assert.equal(saturation?.metrics[0].unit, 'pct');
  const cashflow = board.groups.find(group => group.key === 'study')?.reports.find(report => report.code === 'cashflowOrgViewMon');
  assert.equal(cashflow?.status, 'pending');
  assert.equal(cashflow?.metrics.length, 0);
});

test('教学平台提取：率用分子合计除分母合计，行按上课日期分月落库', () => {
  const rows = [
    { teacherName: '许迪麟', studentName: '张三', studentNo: 'S1', courseDate: '2026-11-03', mustUploadNum: 2, uploadNum: 1, courseNum: 1 },
    { teacherName: '许迪麟', studentName: '李四', studentNo: 'S2', courseDate: '2026-11-18', mustUploadNum: 2, uploadNum: 2, courseNum: 1 },
    { teacherName: '郑裕玲', studentName: '王五', studentNo: 'S3', courseDate: '2026-12-02', mustUploadNum: 1, uploadNum: 0, courseNum: 1 },
  ];
  const november = teachingFacts(rows.slice(0, 2), 'feedback');
  const rate = november.find(fact => fact.key === 'uploadRate');
  assert.equal(rate?.value, 75, '3 / 4 应是 75%，不是 (50+100)/2');
  assert.equal(november.find(fact => fact.key === 'students')?.value, 2);
  assert.equal(november.find(fact => fact.key === 'teachers')?.value, 1);

  const owner = 7444;
  const result = recordTeachingBatch({
    ownerId: owner, fetchId: 'f-1', modelType: 'feedback', dept: 'all',
    startDate: '2026-11-01', endDate: '2026-12-31', schoolYear: '', term: '', examType: '',
    rows, warnings: [],
  });
  assert.equal(result.rows, 3);
  assert.deepEqual(result.months, ['2026-11', '2026-12']);
  const stored = renewalDb.prepare('SELECT COUNT(*) AS n FROM teaching_fetch_row WHERE batch_id = ?').get(result.batchId) as { n: number };
  assert.equal(stored.n, 3, '全量行要落库，不只是预览那几列');
  const facts = renewalDb.prepare(
    "SELECT SUM(value) AS v FROM renewal_metric_fact WHERE report_code = 'teaching.feedback' AND stat_month = '2026-11' AND metric_key = 'uploadNum'",
  ).get() as { v: number };
  assert.equal(facts.v, 3);
});


test('parseNameError 也认得 SQL 的未知列与无法解析列报错', () => {
  assert.deepEqual(parseNameError("Unknown column 'subject_group_type' in 'where clause'"), { name: 'subject_group_type', known: [] });
  assert.deepEqual(parseNameError("Column 'r.sum_month' cannot be resolved"), { name: 'sum_month', known: [] });
});

test('饱和度只带它认识的筛选键，不再发送被 BI 拒绝的科组类型等列', async () => {
  let seen: Record<string, unknown> | null = null;
  const reader: MetricReader = {
    orgId: 'ORG0000000706',
    struct: async () => [
      { prop: 'sum_month', label: '年月' },
      { prop: 'saturation_value', label: '本月课消饱和度' },
      { prop: 'consume_hours', label: '饱和度课消' },
    ],
    rows: async (_code, select) => { seen = select; return [{ sum_month: 202611, saturation_value: 0.6243, consume_hours: 2785.5 }]; },
  };
  const result = await syncMetricReport('subjectGroupSaturationMon', reader, { months: ['2026-11'] });
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(seen, { org_id: ['ORG0000000706'], sum_month: ['202611'], subject_group_id: ['ALL_ID'], subject_id: ['ALL_ID'] });
});

test('返学率按 BI 默认统计期取一次并写入所选月，不拿自然月当 dt', async () => {
  let seen: Record<string, unknown> | null = null;
  let periodCalls = 0;
  const reader: MetricReader = {
    orgId: 'ORG0000000706',
    struct: async () => [
      { prop: 'period_name', label: '统计周期' },
      { prop: 'return_rate', label: '科次返学率' },
      { prop: 'dm_student_num', label: '前期排课科次数' },
    ],
    rows: async (_code, select) => { seen = select; return [{ period_name: '2027学年秋季9月', return_rate: 0.6517, dm_student_num: 379, mc_student_num: 247 }]; },
    defaultPeriod: async tableId => { periodCalls += 1; assert.equal(tableId, 'returnPeriod'); return { id: '20271', name: '2027学年秋季9月' }; },
  };
  const result = await syncMetricReport('rptXhReturnSubjectRate', reader, { months: ['2026-12', '2026-11'] });
  assert.equal(result.status, 'succeeded');
  assert.equal(periodCalls, 1, '一次同步只取一次默认统计期');
  assert.equal(result.rows, 1);
  assert.deepEqual(result.months, ['2026-12'], '统计期不是月报，只记录到最新所选月');
  assert.deepEqual(seen, {
    org_id: ['ORG0000000706'], dt: ['20271'], product_type: ['ALL_ID'], grade_id: ['GRADE_ALL_ID'],
    subject_group_id: ['ALL_ID'], subject_id: ['ALL_ID'], teacher_type: ['ALL_ID'], study_manager_type: ['ALL_ID'],
  });
  assert.match(result.message, /2027学年秋季9月/);
  assert.equal(result.rawRows, 1);
  const fact = renewalDb.prepare("SELECT value FROM renewal_metric_fact WHERE report_code = 'rptXhReturnSubjectRate' AND stat_month = '2026-12' AND metric_key = 'return_rate'").get() as { value: number };
  assert.equal(fact.value, 0.6517);
});

test('通用指标里的现金流只复用本地快照，不再问返回空列定义的 BI 报表', async () => {
  const month = '2034-01';
  renewalDb.prepare("INSERT OR REPLACE INTO renewal_ops_cashflow_month (stat_month, new_amount, renewal_amount, total_amount, target_amount, fetched_at) VALUES (?, 1000, 2000, 3000, 4000, '2034-02-01T00:00:00.000Z')").run(month);
  const reader: MetricReader = {
    orgId: 'ORG0000000706',
    struct: async () => { throw new Error('现金流指标不应再请求 /struct'); },
    rows: async () => { throw new Error('现金流指标不应再请求 /report'); },
  };
  const result = await syncMetricReport('cashflowOrgViewMon', reader, { months: [month] });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.rows, 1);
  assert.equal(result.facts, 4);
  assert.equal(result.fetchedAt, '2034-02-01T00:00:00.000Z');
  const facts = renewalDb.prepare("SELECT metric_key, value FROM renewal_metric_fact WHERE report_code = 'cashflowOrgViewMon' AND stat_month = ? ORDER BY metric_key").all(month) as Array<{ metric_key: string; value: number }>;
  assert.deepEqual(facts, [
    { metric_key: 'new_amount', value: 1000 }, { metric_key: 'renewal_amount', value: 2000 },
    { metric_key: 'target_amount', value: 4000 }, { metric_key: 'total_amount', value: 3000 },
  ]);
  const sync = renewalDb.prepare("SELECT status, rows FROM renewal_metric_sync WHERE report_code = 'cashflowOrgViewMon'").get() as { status: string; rows: number };
  assert.deepEqual(sync, { status: 'succeeded', rows: 1 });
});

test('周均指标改用真实周报：取最近已结算周并映射事实，记到所选月', async () => {
  const reportId = ownedReport(7511);
  const seen: Array<{ code: string; select: Record<string, unknown> }> = [];
  const reader: MetricReader = {
    orgId: 'ORG0000000706',
    struct: async code => code.endsWith('SubjectAvgWeek')
      ? [
        { prop: 'week_name', label: '周' }, { prop: 'week_duration', label: '周起止日期' },
        { prop: 'consume_hours', label: '学生课消' }, { prop: 'total_subject_count', label: '总科次' },
        { prop: 'subject_avg_count', label: '单科周平均' },
      ]
      : [
        { prop: 'week_name', label: '周' }, { prop: 'week_duration', label: '周起止日期' },
        { prop: 'consume_hours', label: '学生课消' }, { prop: 'total_student_count', label: '总学生数' },
        { prop: 'student_avg_count', label: '单位学员周平均' },
      ],
    rows: async (code, select) => {
      seen.push({ code, select });
      return code.endsWith('SubjectAvgWeek')
        ? [{ week_name: '2026-12 第2周', week_duration: '20261207 ~ 20261213', consume_hours: 623.5, total_subject_count: 368, subject_avg_count: 1.69 }]
        : [{ week_name: '2026-12 第2周', week_duration: '20261207 ~ 20261213', consume_hours: 623.5, total_student_count: 263, student_avg_count: 2.37 }];
    },
  };
  const subject = await syncMetricReport('rptXhPersonSubjectGroupSubjectAvgWeek', reader, { months: ['2034-02', '2034-01'], reportId, today: '2026-12-19' });
  const student = await syncMetricReport('rptXhPersonSubjectGroupStudentAvgWeek', reader, { months: ['2034-02', '2034-01'], reportId, today: '2026-12-19' });
  assert.equal(subject.status, 'succeeded');
  assert.equal(student.status, 'succeeded');
  assert.equal(seen.length, 2, '每张周报只请求一次汇总，不按月份重复打 BI');
  assert.equal(seen[0].code, 'rptXhPersonSubjectGroupSubjectAvgWeek');
  assert.deepEqual(seen[0].select.week_id, ['2026122$$2026122']);
  assert.deepEqual(seen[0].select.grade_id, ['GRADE_ALL_ID']);
  assert.deepEqual(seen[0].select.teacher_id, ['ALL_ID']);
  assert.equal('teacher_id' in seen[1].select, false);
  assert.match(subject.message, /2026-12-07 ~ 2026-12-13/);
  assert.deepEqual(subject.months, ['2034-02']);
  const facts = renewalDb.prepare('SELECT report_code, stat_month, metric_key, value FROM renewal_metric_fact WHERE report_id = ? ORDER BY report_code, metric_key').all(reportId) as Array<{ report_code: string; stat_month: string; metric_key: string; value: number }>;
  assert.ok(facts.every(row => row.stat_month === '2034-02'));
  assert.equal(facts.find(row => row.report_code.endsWith('SubjectAvgWeek') && row.metric_key === 'subject_avg_count')?.value, 1.69);
  assert.equal(facts.find(row => row.report_code.endsWith('StudentAvgWeek') && row.metric_key === 'student_avg_count')?.value, 2.37);
  assert.equal(facts.some(row => row.report_code.endsWith('Mon')), false);
});

test('阶段评估行里没有上课日期，落库归到提取当月并说明口径', () => {
  const result = recordTeachingBatch({
    ownerId: 7555, fetchId: 'f-2', modelType: 'evaluate_analysis', dept: 'math',
    startDate: '', endDate: '', schoolYear: '2025-2026', term: '1', examType: '1',
    rows: [{ teacherName: '许迪麟', studentName: '张三', mustUploadNum: 4, uploadNum: 3 }],
    warnings: [],
  }, '2026-12-08');
  assert.deepEqual(result.months, ['2026-12']);
  const rate = renewalDb.prepare(
    "SELECT value FROM renewal_metric_fact WHERE report_code = 'teaching.evaluate_analysis' AND stat_month = '2026-12' AND metric_key = 'assessRate'",
  ).get() as { value: number };
  assert.equal(rate.value, 75);
});
