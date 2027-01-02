import { renewalDb } from '../renewal/db.js';
import { log } from '../utils/logger.js';
import { addIsoDays, beijingIsoToday } from './personalAttendance.js';

/** 关键经营数据的本地覆盖地图：按月/周/日展开最近观察窗口，只陈述库内有无记录，不推断业务为零。 */
export type CoverageCadence = 'month' | 'week' | 'day';
export type CoverageState = 'covered' | 'missing';
export type CoverageScope = 'account' | 'shared';
export interface CoveragePeriod {
  period: string;
  label: string;
  start: string;
  end: string;
  current: boolean;
}
export interface CoverageCell {
  period: string;
  state: CoverageState;
  rows: number;
  latestAt: string | null;
}
export interface CoverageRow {
  key: string;
  label: string;
  domain: string;
  source: string;
  scope: CoverageScope;
  description: string;
  cadence: CoverageCadence;
  cells: CoverageCell[];
  covered: number;
  missing: number;
  latestAt: string | null;
}
export interface CoverageSection {
  cadence: CoverageCadence;
  label: string;
  hint: string;
  periods: CoveragePeriod[];
  items: CoverageRow[];
}
export interface CoverageSnapshot {
  key: string;
  label: string;
  domain: string;
  source: string;
  scope: CoverageScope;
  description: string;
  status: CoverageState;
  snapshotDate: string | null;
  fetchedAt: string | null;
  rows: number;
  range: { from: string; to: string } | null;
}
export interface DataCoverageMap {
  asOf: string;
  sections: CoverageSection[];
  snapshots: CoverageSnapshot[];
  summary: {
    calendarDatasets: number;
    snapshotDatasets: number;
    cellsCovered: number;
    cellsMissing: number;
    datasetsWithGaps: number;
  };
  notes: string[];
}

interface Bucket {
  rows: number;
  latestAt: string | null;
}
export interface CalendarSpec {
  key: string;
  label: string;
  domain: string;
  source: string;
  scope: CoverageScope;
  cadence: CoverageCadence;
  description: string;
  sql: string;
  accountParams?: boolean;
}
const MONTHS = 12;
const WEEKS = 8;
const DAYS = 14;

function isMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}
function isDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
  );
}
function monthStart(month: string): string {
  return month + '-01';
}
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function mondayOf(date: string): string {
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  return addIsoDays(date, day === 0 ? -6 : 1 - day);
}

function monthPeriods(today: string): CoveragePeriod[] {
  const [year, month] = today.slice(0, 7).split('-').map(Number);
  const out: CoveragePeriod[] = [];
  for (let offset = MONTHS - 1; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    const period = date.toISOString().slice(0, 7);
    out.push({ period, label: period, start: monthStart(period), end: monthEnd(period), current: offset === 0 });
  }
  return out;
}
function weekPeriods(today: string): CoveragePeriod[] {
  const current = mondayOf(today);
  const out: CoveragePeriod[] = [];
  for (let offset = WEEKS - 1; offset >= 0; offset -= 1) {
    const start = addIsoDays(current, -offset * 7);
    const end = addIsoDays(start, 6);
    out.push({ period: start, label: start.slice(5) + '–' + end.slice(5), start, end, current: offset === 0 });
  }
  return out;
}
function dayPeriods(today: string): CoveragePeriod[] {
  const out: CoveragePeriod[] = [];
  for (let offset = DAYS - 1; offset >= 0; offset -= 1) {
    const date = addIsoDays(today, -offset);
    out.push({ period: date, label: date.slice(5), start: date, end: date, current: offset === 0 });
  }
  return out;
}
function hasTable(name: string): boolean {
  try {
    return Boolean(renewalDb.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  } catch {
    return false;
  }
}
function readBuckets(spec: CalendarSpec, ownerId: number, today: string, failed?: string[]): Map<string, Bucket> {
  const out = new Map<string, Bucket>();
  // 防止扩展描述符或旧库缺表时抛出；读取失败按「没有记录」展示，不伪造数据。
  try {
    const rows = renewalDb.prepare(spec.sql).all(ownerId) as Array<{ period: unknown; n: unknown; latest_at: unknown }>;
    for (const row of rows) {
      const period = String(row.period ?? '').trim();
      if (!period) continue;
      const valid =
        spec.cadence === 'month'
          ? isMonth(period)
          : spec.cadence === 'week'
            ? isDate(period) && new Date(period + 'T00:00:00Z').getUTCDay() === 1
            : isDate(period);
      if (!valid) continue;
      // 只暴露观察窗口内的细粒度数量，历史总计不在此接口展开。
      if (spec.cadence === 'month' && period > today.slice(0, 7)) continue;
      if (spec.cadence === 'week' && period > mondayOf(today)) continue;
      if (spec.cadence === 'day' && period > today) continue;
      const n = Math.max(0, Math.trunc(Number(row.n) || 0));
      if (n <= 0) continue;
      const latestAt =
        row.latest_at === null || row.latest_at === undefined || row.latest_at === '' ? null : String(row.latest_at);
      const prev = out.get(period);
      if (!prev) out.set(period, { rows: n, latestAt });
      else {
        prev.rows += n;
        if (latestAt && (!prev.latestAt || latestAt > prev.latestAt)) prev.latestAt = latestAt;
      }
    }
  } catch (err) {
    // 缺表（旧库未迁移）是预期情况，保持空缺；其余 SQL 错误必须留痕，避免像列名歧义那样被静默吞成「没有记录」。
    const message = err instanceof Error ? err.message : String(err);
    if (!/no such table/i.test(message)) {
      log.warn({ dataset: spec.key, err: message }, '覆盖地图数据集读取失败，按空缺展示');
      failed?.push(spec.label);
    }
  }
  return out;
}

export const CALENDAR_SPECS: CalendarSpec[] = [
  // 所有数据集（含 BI / BOSS / 教学平台同步表）都按当前账号归属过滤。
  {
    key: 'subject_detail',
    label: '续科率科次明细',
    domain: 'renewal',
    source: 'BI / Excel',
    scope: 'account',
    cadence: 'month',
    description: '学生×科目的续科与剩余课时清单',
    accountParams: true,
    sql: 'SELECT r.stat_month AS period, COUNT(*) AS n, MAX(r.uploaded_at) AS latest_at FROM renewal_subject_detail d JOIN renewal_report r ON r.id = d.report_id WHERE r.uploaded_by = ? GROUP BY r.stat_month',
  },
  {
    key: 'student_detail',
    label: '续生率学生明细',
    domain: 'renewal',
    source: 'BI / Excel',
    scope: 'account',
    cadence: 'month',
    description: '学生级的续生结果清单',
    accountParams: true,
    sql: 'SELECT r.stat_month AS period, COUNT(*) AS n, MAX(r.uploaded_at) AS latest_at FROM renewal_student_detail d JOIN renewal_report r ON r.id = d.report_id WHERE r.uploaded_by = ? GROUP BY r.stat_month',
  },
  {
    key: 'live_perf',
    label: '个人业绩明细',
    domain: 'performance',
    source: 'BOSS',
    scope: 'account',
    cadence: 'month',
    description: '合同级续费业绩；初始页面不等同财务确认收入',
    sql: 'SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_live_perf WHERE uploaded_by = ? GROUP BY stat_month',
  },
  {
    key: 'month_consume',
    label: '月度课时消耗',
    domain: 'finance',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '学生×科目×月的课时消耗与收入回填',
    sql: 'SELECT m.stat_month AS period, COUNT(*) AS n, MAX(m.fetched_at) AS latest_at FROM renewal_month_consume m JOIN renewal_report r ON r.id = m.report_id WHERE r.uploaded_by = ? GROUP BY m.stat_month',
  },
  {
    key: 'status_month',
    label: '科目状态月度快照',
    domain: 'schedule',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '在读、停课、结课与剩余课时分段',
    sql: 'SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_subject_status_month WHERE owner_id = ? GROUP BY stat_month',
  },
  {
    key: 'stop_event',
    label: '停课 / 激活事件',
    domain: 'schedule',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '新增停课与停课激活的月份清单',
    sql: 'SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_active_stop_event WHERE owner_id = ? GROUP BY stat_month',
  },
  {
    key: 'monthly_metrics',
    label: '经营月度指标事实',
    domain: 'metrics',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '各 BI 月度报表沉淀的指标；按账号或报表细分时仍以指标同步记录为准',
    sql: "SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_metric_fact WHERE owner_id = ? AND report_code NOT LIKE 'teaching.%' GROUP BY stat_month",
  },
  {
    key: 'cashflow_month',
    label: '现金流月快照',
    domain: 'finance',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '经营总览的月度新签、续费与目标额',
    sql: 'SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_ops_cashflow_month WHERE owner_id = ? GROUP BY stat_month',
  },
  {
    key: 'ops_target',
    label: '经营目标',
    domain: 'finance',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '月度课时与金额目标',
    sql: 'SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_ops_target WHERE owner_id = ? GROUP BY stat_month',
  },
  {
    key: 'teacher_income_month',
    label: '教师营收（月）',
    domain: 'finance',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '教师维度月汇总',
    sql: "SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_teacher_income WHERE owner_id = ? AND period_kind = 'month' GROUP BY stat_month",
  },
  {
    key: 'ops_teach_month',
    label: '分科教学月报',
    domain: 'teaching',
    source: 'BI',
    scope: 'account',
    cadence: 'month',
    description: '各科实际与计划课时；属于经营口径',
    sql: 'SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_ops_teach_month WHERE owner_id = ? GROUP BY stat_month',
  },
  {
    key: 'teaching_3s',
    label: '教学服务 3S 指标',
    domain: 'teaching',
    source: '教学平台',
    scope: 'account',
    cadence: 'month',
    description: '备课、课堂反馈、个辅方案与阶段评估事实',
    sql: "SELECT stat_month AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_metric_fact WHERE owner_id = ? AND report_code LIKE 'teaching.%' GROUP BY stat_month",
  },
  {
    key: 'plan_course',
    label: '排课计划（周）',
    domain: 'schedule',
    source: 'BI',
    scope: 'account',
    cadence: 'week',
    description: '按自然周留存的排课快照，是余额缺口与单科周均 A/B 的排课依据',
    sql: 'SELECT week_start AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_plan_course c JOIN renewal_report r ON r.id = c.report_id WHERE r.uploaded_by = ? GROUP BY c.week_start',
  },
  {
    key: 'weekly_avg_row',
    label: '单科周平均明细',
    domain: 'weekly',
    source: 'BI',
    scope: 'account',
    cadence: 'week',
    description: '学生与科次两级周均明细；单科周均 C 名单的分母',
    sql: 'SELECT w.week_start AS period, COUNT(*) AS n, MAX(w.fetched_at) AS latest_at FROM renewal_weekly_avg_row r JOIN renewal_weekly_avg_week w ON w.week_id = r.week_id AND w.owner_id = r.owner_id WHERE w.owner_id = ? GROUP BY w.week_start',
  },
  {
    key: 'weekly_groups',
    label: '科组周报汇总',
    domain: 'weekly',
    source: 'BI',
    scope: 'account',
    cadence: 'week',
    description: '单科 / 单位学员周平均的科组级汇总行',
    sql: 'SELECT week_start AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_weekly_group_metric WHERE owner_id = ? GROUP BY week_start',
  },
  {
    key: 'daily_income',
    label: '财务日营业收入',
    domain: 'finance',
    source: 'BI',
    scope: 'account',
    cadence: 'day',
    description: '财务确认口径的逐日收入',
    sql: 'SELECT stat_date AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_ops_daily_income WHERE owner_id = ? GROUP BY stat_date',
  },
  {
    key: 'daily_consume',
    label: '逐日课消',
    domain: 'finance',
    source: 'BI',
    scope: 'account',
    cadence: 'day',
    description: '按日的课消小时与金额',
    sql: 'SELECT stat_date AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_ops_daily_consume WHERE owner_id = ? GROUP BY stat_date',
  },
  {
    key: 'teacher_income_day',
    label: '教师营收（日）',
    domain: 'finance',
    source: 'BI',
    scope: 'account',
    cadence: 'day',
    description: '教师维度的逐日营收',
    sql: "SELECT period_key AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_teacher_income WHERE owner_id = ? AND period_kind = 'day' GROUP BY period_key",
  },
  {
    key: 'plan_day',
    label: '排课计划（日）',
    domain: 'schedule',
    source: 'BI',
    scope: 'account',
    cadence: 'day',
    description: '单日排课快照，不与周表混算',
    sql: 'SELECT plan_date AS period, COUNT(*) AS n, MAX(fetched_at) AS latest_at FROM renewal_plan_day d JOIN renewal_report r ON r.id = d.report_id WHERE r.uploaded_by = ? GROUP BY d.plan_date',
  },
];

function snapshot(
  key: string,
  label: string,
  domain: string,
  source: string,
  scope: CoverageScope,
  description: string,
  query: () => Omit<CoverageSnapshot, 'key' | 'label' | 'domain' | 'source' | 'scope' | 'description'>,
): CoverageSnapshot {
  let value: Omit<CoverageSnapshot, 'key' | 'label' | 'domain' | 'source' | 'scope' | 'description'> = {
    status: 'missing',
    snapshotDate: null,
    fetchedAt: null,
    rows: 0,
    range: null,
  };
  try {
    value = query();
  } catch (err) {
    // 缺表或未迁移按无快照展示；其余错误记日志，避免静默吞掉。
    const message = err instanceof Error ? err.message : String(err);
    if (!/no such table/i.test(message)) {
      log.warn({ dataset: key, err: message }, '覆盖地图快照读取失败，按空缺展示');
    }
  }
  return { key, label, domain, source, scope, description, ...value };
}
function simpleSnapshot(
  table: string,
  ownerId: number,
): Omit<CoverageSnapshot, 'key' | 'label' | 'domain' | 'source' | 'scope' | 'description'> {
  if (!hasTable(table)) return { status: 'missing', snapshotDate: null, fetchedAt: null, rows: 0, range: null };
  const head = renewalDb
    .prepare(
      'SELECT t.snapshot_dt, MAX(t.fetched_at) AS fetched_at, COUNT(*) AS n FROM ' +
        table +
        ' t JOIN renewal_report r ON r.id = t.report_id WHERE r.uploaded_by = ? GROUP BY t.snapshot_dt ORDER BY t.snapshot_dt DESC, MAX(t.fetched_at) DESC LIMIT 1',
    )
    .get(ownerId) as { snapshot_dt?: string; fetched_at?: string | null; n?: number } | undefined;
  const rows = Number(head?.n ?? 0);
  return {
    status: rows > 0 ? 'covered' : 'missing',
    snapshotDate: head?.snapshot_dt ?? null,
    fetchedAt: head?.fetched_at ?? null,
    rows,
    range: null,
  };
}

/** 以北京自然日为今天；传入 now 便于测试固定观察窗口。只读，不触发同步、不写库。 */
export function getDataCoverageMap(ownerId: number, now: Date = new Date()): DataCoverageMap {
  const today = beijingIsoToday(now);
  const sections: CoverageSection[] = [
    {
      cadence: 'month',
      label: '月度数据',
      hint: '近 ' + MONTHS + ' 个自然月（含本月）',
      periods: monthPeriods(today),
      items: [],
    },
    {
      cadence: 'week',
      label: '周度数据',
      hint: '近 ' + WEEKS + ' 个自然周（含本周，周一至周日）',
      periods: weekPeriods(today),
      items: [],
    },
    {
      cadence: 'day',
      label: '逐日数据',
      hint: '近 ' + DAYS + ' 个自然日（含今天）',
      periods: dayPeriods(today),
      items: [],
    },
  ];
  const failed: string[] = [];
  for (const spec of CALENDAR_SPECS) {
    const section = sections.find((item) => item.cadence === spec.cadence)!;
    const buckets =
      Number.isInteger(ownerId) && ownerId > 0 ? readBuckets(spec, ownerId, today, failed) : new Map<string, Bucket>();
    const cells: CoverageCell[] = section.periods.map((period) => {
      const bucket = buckets.get(period.period);
      const rows = bucket?.rows ?? 0;
      return {
        period: period.period,
        state: rows > 0 ? 'covered' : 'missing',
        rows,
        latestAt: rows > 0 ? (bucket?.latestAt ?? null) : null,
      };
    });
    const latestAt = cells.reduce<string | null>(
      (latest, cell) => (cell.latestAt && (!latest || cell.latestAt > latest) ? cell.latestAt : latest),
      null,
    );
    section.items.push({
      key: spec.key,
      label: spec.label,
      domain: spec.domain,
      source: spec.source,
      scope: spec.scope,
      description: spec.description,
      cadence: spec.cadence,
      cells,
      covered: cells.filter((cell) => cell.state === 'covered').length,
      missing: cells.filter((cell) => cell.state === 'missing').length,
      latestAt,
    });
  }
  const snapshots: CoverageSnapshot[] = [
    snapshot(
      'plan_balance',
      '科目余额快照',
      'schedule',
      'BI',
      'account',
      '最近一次学生×科目余额观测；有快照不等于余额实时',
      () => simpleSnapshot('renewal_plan_balance', ownerId),
    ),
    snapshot(
      'student_register',
      '在册学生快照',
      'schedule',
      'BI',
      'account',
      '最近一次学生级总余额与在读状态观测',
      () => simpleSnapshot('renewal_student_register', ownerId),
    ),
    snapshot(
      'attendance',
      '个性化逐节考勤最新快照',
      'schedule',
      'BI',
      'account',
      '当前账号最新月份、最新快照日；包含该批次已排的逐节课程',
      () => {
        if (!hasTable('renewal_personal_attendance'))
          return { status: 'missing', snapshotDate: null, fetchedAt: null, rows: 0, range: null };
        const head = renewalDb
          .prepare(
            'SELECT stat_month, snapshot_dt, fetched_at FROM renewal_personal_attendance WHERE owner_id = ? ORDER BY stat_month DESC, snapshot_dt DESC, fetched_at DESC LIMIT 1',
          )
          .get(ownerId) as { stat_month: string; snapshot_dt: string; fetched_at: string | null } | undefined;
        if (!head) return { status: 'missing', snapshotDate: null, fetchedAt: null, rows: 0, range: null };
        const agg = renewalDb
          .prepare(
            'SELECT COUNT(*) AS n, MIN(course_date) AS date_from, MAX(course_date) AS date_to FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ?',
          )
          .get(ownerId, head.stat_month, head.snapshot_dt) as {
          n: number;
          date_from: string | null;
          date_to: string | null;
        };
        const rows = Number(agg.n);
        return {
          status: rows > 0 ? 'covered' : 'missing',
          snapshotDate: head.snapshot_dt,
          fetchedAt: head.fetched_at,
          rows,
          range: agg.date_from && agg.date_to ? { from: agg.date_from, to: agg.date_to } : null,
        };
      },
    ),
    snapshot(
      'capacity',
      '排课产能预测窗口',
      'schedule',
      'BI',
      'account',
      '最近一次未来 30 天产能快照；是预测排课窗口，不是历史逐日事实覆盖',
      () => {
        if (!hasTable('renewal_ops_capacity_snapshot') || !hasTable('renewal_ops_capacity_day'))
          return { status: 'missing', snapshotDate: null, fetchedAt: null, rows: 0, range: null };
        const head = renewalDb
          .prepare(
            'SELECT range_from, range_to, fetched_at FROM renewal_ops_capacity_snapshot WHERE owner_id = ? ORDER BY fetched_at DESC LIMIT 1',
          )
          .get(ownerId) as
          { range_from: string | null; range_to: string | null; fetched_at: string | null } | undefined;
        if (!head?.range_from || !head.range_to)
          return { status: 'missing', snapshotDate: null, fetchedAt: head?.fetched_at ?? null, rows: 0, range: null };
        const n = Number(
          (
            renewalDb
              .prepare(
                'SELECT COUNT(*) AS n FROM renewal_ops_capacity_day WHERE owner_id = ? AND stat_date BETWEEN ? AND ?',
              )
              .get(ownerId, head.range_from, head.range_to) as { n: number }
          ).n,
        );
        return {
          status: n > 0 ? 'covered' : 'missing',
          snapshotDate: head.fetched_at ? head.fetched_at.slice(0, 10) : null,
          fetchedAt: head.fetched_at,
          rows: n,
          range: { from: head.range_from, to: head.range_to },
        };
      },
    ),
  ];
  const calendarItems = sections.flatMap((section) => section.items);
  const cellsCovered = calendarItems.reduce((sum, item) => sum + item.covered, 0);
  const cellsMissing = calendarItems.reduce((sum, item) => sum + item.missing, 0);
  return {
    asOf: today,
    sections,
    snapshots,
    summary: {
      calendarDatasets: calendarItems.length,
      snapshotDatasets: snapshots.length,
      cellsCovered,
      cellsMissing,
      datasetsWithGaps: calendarItems.filter((item) => item.missing > 0).length,
    },
    notes: [
      '只检查本地库在每个观察周期内有没有数据行；没有记录可能是还没同步、尚未产生业务或表未映射，不等于业务为零，更不能据此判断流失。',
      '月度看近 ' +
        MONTHS +
        ' 个月、周度看近 ' +
        WEEKS +
        ' 周、逐日看近 ' +
        DAYS +
        ' 天，都包含尚未结束的本期。本期行数少不等于中断；窗口之外不判定为缺失。',
      '所有表都只汇总当前账号归属的数据。快照仅展示最近一次观测，不把历史观测缺口当作待回填周期。',
      ...(failed.length > 0 ? ['以下数据集读取失败，暂按空缺展示：' + failed.join('、') + '。'] : []),
    ],
  };
}
