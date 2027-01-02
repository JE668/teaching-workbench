import { renewalDb } from '../renewal/db.js';

/**
 * 数据资产目录：本地库里每一类源数据到底有什么、覆盖到哪、最后一次写是什么时候。
 *
 * 这张目录同时服务于三件事：
 *   1. 数据接入页按业务域展示覆盖情况，解决「库里有数但页面看不见」；
 *   2. 同步任务按数据类别报告结果，不再把一整块指标糊成一步；
 *   3. 全量重拉时确认每个分区该替换哪张表。
 *
 * 约定：只读 sqlite_master 与聚合查询；表不存在时回 0 而不是抛错。
 */

export type InventorySource = 'BI' | 'BOSS' | '教学平台' | 'Excel' | '手工录入' | 'BI / Excel' | 'BOSS / Excel';

export type InventoryDomain =
  'renewal' | 'performance' | 'schedule' | 'weekly' | 'metrics' | 'teaching' | 'finance' | 'archive' | 'manual';

export type InventoryCadence = 'month' | 'week' | 'day' | 'snapshot' | 'batch' | 'manual';

export type InventoryState = 'ok' | 'stale' | 'empty' | 'unknown';

export interface InventoryDomainDef {
  key: InventoryDomain;
  label: string;
  hint: string;
}

export const INVENTORY_DOMAINS: InventoryDomainDef[] = [
  { key: 'renewal', label: '续费与续生', hint: '续科率、续生率与学员明细：看板标色和续费分析的底表' },
  { key: 'performance', label: '业绩与预存', hint: '个人业绩、定金券、续费分配：业绩归属与预存转化' },
  { key: 'schedule', label: '排课与课消', hint: '排课计划、余额、在册、逐日课消与课次流水' },
  { key: 'weekly', label: '周均与学管', hint: '单科周平均、单位学员周平均及学管维度明细' },
  { key: 'metrics', label: '经营指标', hint: 'BI 月度指标事实、原始行与指标同步记录' },
  { key: 'teaching', label: '教学平台', hint: '3S 服务指标与教学平台原始抓取明细' },
  { key: 'finance', label: '财务与目标', hint: '现金流、财务日收入、课时消耗、教师营收与目标' },
  { key: 'archive', label: '原始归档', hint: 'BI 原始行归档：排查口径与重放数据用的审计底稿' },
  { key: 'manual', label: '人工维护', hint: '人工录入的目标、核销、跟进与规则，不随同步覆盖' },
];

export interface InventoryItem {
  key: string;
  label: string;
  source: InventorySource;
  domain: InventoryDomain;
  table: string;
  rows: number;
  months: number;
  range: string;
  latest: string | null;
  note: string;
  /** 覆盖单位的显示后缀 */
  unit: '月' | '周' | '日' | '批';
  /** 数据更新节奏，用来判断「有没有过期」 */
  cadence: InventoryCadence;
  state: InventoryState;
  stateLabel: string;
  /** Excel 已退役后只留历史归档的旧表：不参与缺口/过期统计，界面上单列 */
  retired: boolean;
}

export interface InventoryDomainSummary {
  key: InventoryDomain;
  label: string;
  hint: string;
  items: number;
  rows: number;
  empty: number;
  stale: number;
  /** 该业务域里已退役的历史归档表数量 */
  archived: number;
  latest: string | null;
}

export interface DataInventory {
  items: InventoryItem[];
  domains: InventoryDomainSummary[];
  totalRows: number;
  generatedAt: string;
}

const CADENCE_DAYS: Record<InventoryCadence, number> = {
  month: 45,
  week: 14,
  day: 5,
  snapshot: 7,
  batch: 60,
  manual: 3650,
};

const STATE_TEXT: Record<InventoryState, string> = {
  ok: '正常',
  stale: '该更新了',
  empty: '暂无数据',
  unknown: '无时间',
};

function hasTable(name: string): boolean {
  const hit = renewalDb.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as
    { ok?: number } | undefined;
  return hit?.ok === 1;
}

function scalar(sql: string, params: unknown[] = []): number {
  try {
    const row = renewalDb.prepare(sql).get(...params) as Record<string, unknown> | undefined;
    const value = row ? Object.values(row)[0] : 0;
    return Number(value ?? 0);
  } catch {
    return 0;
  }
}

function text(sql: string, params: unknown[] = []): string | null {
  try {
    const row = renewalDb.prepare(sql).get(...params) as Record<string, unknown> | undefined;
    const value = row ? Object.values(row)[0] : null;
    return value === null || value === undefined || value === '' ? null : String(value);
  } catch {
    return null;
  }
}

function latestDate(value: string | null): number | null {
  if (!value) return null;
  if (/^\d{8}$/.test(value))
    return Date.parse(value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6, 8) + 'T00:00:00+08:00');
  if (/^\d{14}$/.test(value))
    return Date.parse(
      value.slice(0, 4) +
        '-' +
        value.slice(4, 6) +
        '-' +
        value.slice(6, 8) +
        'T' +
        value.slice(8, 10) +
        ':' +
        value.slice(10, 12) +
        ':' +
        value.slice(12, 14) +
        '+08:00',
    );
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

interface ItemSeed {
  key: string;
  label: string;
  source: InventorySource;
  domain: InventoryDomain;
  table: string;
  note: string;
  cadence: InventoryCadence;
  rowsSql: string;
  monthsSql?: string;
  firstSql?: string;
  lastSql?: string;
  latestSql?: string;
  unit?: InventoryItem['unit'];
  /** Excel 退役后只留历史归档的旧表 */
  retired?: boolean;
  /** 一行一个 months 字段值（可能混存 JSON 数组与逗号分隔），用于按月展开后取范围 */
  monthValuesSql?: string;
}

/** 把 months 字段里的单月、逗号分隔或 JSON 数组统一展开成 YYYY-MM 列表。 */
function expandMonthValues(raw: unknown): string[] {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return [];
  let parts: string[] = [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) parts = parsed.map((value) => String(value ?? '').trim());
    } catch {
      parts = [];
    }
  }
  if (parts.length === 0) parts = text.split(',').map((part) => part.trim());
  return parts.filter((part) => /^\d{4}-\d{2}$/.test(part));
}

function collectMonths(sql: string): string[] {
  try {
    const rows = renewalDb.prepare(sql).all() as Array<Record<string, unknown>>;
    const values = new Set<string>();
    for (const row of rows) {
      for (const month of expandMonthValues(Object.values(row)[0])) values.add(month);
    }
    return [...values].sort();
  } catch {
    return [];
  }
}

function buildItem(seed: ItemSeed, now = Date.now()): InventoryItem {
  const rows = scalar(seed.rowsSql);
  const latest = seed.latestSql ? text(seed.latestSql) : null;
  const time = latestDate(latest);
  let state: InventoryState;
  if (rows === 0) state = 'empty';
  else if (time === null) state = 'unknown';
  else state = now - time > CADENCE_DAYS[seed.cadence] * 86400000 ? 'stale' : 'ok';
  let months = seed.monthsSql ? scalar(seed.monthsSql) : 0;
  let range = [seed.firstSql ? text(seed.firstSql) : null, seed.lastSql ? text(seed.lastSql) : null]
    .filter((part): part is string => !!part)
    .join(' ~ ');
  if (seed.monthValuesSql) {
    const values = collectMonths(seed.monthValuesSql);
    months = values.length;
    range = [values[0], values[values.length - 1]].filter((part): part is string => !!part).join(' ~ ');
  }
  return {
    key: seed.key,
    label: seed.label,
    source: seed.source,
    domain: seed.domain,
    table: seed.table,
    note: seed.note,
    unit: seed.unit ?? '月',
    cadence: seed.cadence,
    state,
    stateLabel: seed.retired ? '历史归档' : STATE_TEXT[state],
    retired: seed.retired === true,
    rows,
    months,
    range,
    latest,
  };
}

/** 从 renewal_report 挂靠批次取月份与上传时间，供 Excel/BI 落库的明细共用。 */
function reportScope(table: string) {
  return {
    rowsSql: 'SELECT COUNT(*) FROM ' + table,
    monthsSql: 'SELECT COUNT(DISTINCT r.stat_month) FROM ' + table + ' d JOIN renewal_report r ON r.id = d.report_id',
    firstSql: 'SELECT MIN(r.stat_month) FROM ' + table + ' d JOIN renewal_report r ON r.id = d.report_id',
    lastSql: 'SELECT MAX(r.stat_month) FROM ' + table + ' d JOIN renewal_report r ON r.id = d.report_id',
    latestSql: 'SELECT MAX(r.uploaded_at) FROM ' + table + ' d JOIN renewal_report r ON r.id = d.report_id',
  };
}

function directScope(
  table: string,
  dateCol: string,
  latestCol = dateCol,
  endCol = dateCol,
  unit: InventoryItem['unit'] = '月',
) {
  return {
    rowsSql: 'SELECT COUNT(*) FROM ' + table,
    monthsSql: 'SELECT COUNT(DISTINCT ' + dateCol + ') FROM ' + table,
    firstSql: 'SELECT MIN(' + dateCol + ') FROM ' + table,
    lastSql: 'SELECT MAX(' + endCol + ') FROM ' + table,
    latestSql: 'SELECT MAX(' + latestCol + ') FROM ' + table,
    unit,
  };
}

function reportItem(
  seed: Omit<ItemSeed, 'rowsSql' | 'monthsSql' | 'firstSql' | 'lastSql' | 'latestSql'> & { table: string },
): ItemSeed {
  return { ...seed, ...reportScope(seed.table) };
}

function directItem(
  seed: Omit<ItemSeed, 'rowsSql' | 'monthsSql' | 'firstSql' | 'lastSql' | 'latestSql'> & {
    dateCol: string;
    latestCol?: string;
    endCol?: string;
  },
): ItemSeed {
  const scope = directScope(seed.table, seed.dateCol, seed.latestCol, seed.endCol, seed.unit);
  return { ...seed, ...scope };
}

function seeds(): ItemSeed[] {
  const out: ItemSeed[] = [];
  const table = (name: string) => hasTable(name);

  if (table('renewal_report')) {
    out.push({
      key: 'report',
      label: '续费导出批次',
      source: 'BI',
      domain: 'renewal',
      table: 'renewal_report',
      note: 'BI / BOSS 同步挂靠的批次容器；旧 Excel 批次只作历史归档，不再参与当前口径',
      cadence: 'batch',
      rowsSql: 'SELECT COUNT(*) FROM renewal_report',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_report',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_report',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_report',
      latestSql: 'SELECT MAX(uploaded_at) FROM renewal_report',
    });
  }
  if (table('renewal_subject_detail'))
    out.push(
      reportItem({
        key: 'subject_detail',
        label: '续科率科次明细',
        source: 'BI',
        domain: 'renewal',
        table: 'renewal_subject_detail',
        note: '续科率标紫的底表；学生×科目粒度',
        cadence: 'month',
      }),
    );
  if (table('renewal_student_detail'))
    out.push(
      reportItem({
        key: 'student_detail',
        label: '续生率学生明细',
        source: 'BI',
        domain: 'renewal',
        table: 'renewal_student_detail',
        note: '续生标绿与续费分析的底表；一名学生一行',
        cadence: 'month',
      }),
    );
  if (table('renewal_bi_sync'))
    out.push({
      key: 'bi_sync',
      label: 'BI 续费同步记录',
      source: 'BI',
      domain: 'renewal',
      table: 'renewal_bi_sync',
      note: '每个月是否取过续科/续生、结果与行数；不存明细',
      cadence: 'month',
      rowsSql: 'SELECT COUNT(*) FROM renewal_bi_sync',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_bi_sync',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_bi_sync',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_bi_sync',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_bi_sync',
    });
  if (table('renewal_boss_sync'))
    out.push({
      key: 'boss_sync',
      label: 'BOSS 业绩同步记录',
      source: 'BOSS',
      domain: 'performance',
      table: 'renewal_boss_sync',
      note: '每个月是否取过个人业绩与定金券、结果与金额',
      cadence: 'month',
      rowsSql: 'SELECT COUNT(*) FROM renewal_boss_sync',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_boss_sync',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_boss_sync',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_boss_sync',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_boss_sync',
    });
  if (table('renewal_live_perf'))
    out.push({
      key: 'live_perf',
      label: '个人业绩明细',
      source: 'BOSS',
      domain: 'performance',
      table: 'renewal_live_perf',
      note: '现金流与业绩归属的底表；合同级一行',
      cadence: 'month',
      rowsSql: 'SELECT COUNT(*) FROM renewal_live_perf',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_live_perf',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_live_perf',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_live_perf',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_live_perf',
    });
  if (table('renewal_deposit_coupon'))
    out.push(
      reportItem({
        key: 'deposit_coupon',
        label: '定金券明细',
        source: 'BOSS',
        domain: 'performance',
        table: 'renewal_deposit_coupon',
        note: '预存转化与待收定金的底表；一张券一行',
        cadence: 'month',
      }),
    );
  if (table('renewal_plan_allocation'))
    out.push(
      reportItem({
        key: 'plan_allocation',
        label: '续费分配',
        source: 'Excel',
        retired: true,
        domain: 'performance',
        table: 'renewal_plan_allocation',
        note: 'Excel 退役：历史归档，只读保留，不再作为当前业绩或目标的兜底',
        cadence: 'batch',
      }),
    );
  if (table('renewal_actual_perf'))
    out.push(
      reportItem({
        key: 'actual_perf',
        label: '个人业绩统计',
        source: 'Excel',
        retired: true,
        domain: 'performance',
        table: 'renewal_actual_perf',
        note: 'Excel 退役：历史归档，只读保留，当前业绩走 BOSS 实时个人业绩',
        cadence: 'batch',
      }),
    );
  if (table('renewal_close_event'))
    out.push(
      reportItem({
        key: 'close_event',
        label: '续结比事件',
        source: 'Excel',
        retired: true,
        domain: 'renewal',
        table: 'renewal_close_event',
        note: 'Excel 退役：历史归档，只读保留，当前续结比走 BI 月度事实',
        cadence: 'batch',
      }),
    );
  if (table('renewal_remaining_hours'))
    out.push(
      reportItem({
        key: 'remaining_hours',
        label: '在册科次明细',
        source: 'Excel',
        retired: true,
        domain: 'renewal',
        table: 'renewal_remaining_hours',
        note: 'Excel 退役：历史归档，只读保留，当前余额走 BI 科目余额快照',
        cadence: 'batch',
      }),
    );
  if (table('renewal_consumption_monthly'))
    out.push(
      reportItem({
        key: 'consumption_monthly',
        label: '课消月度汇总',
        source: 'Excel',
        retired: true,
        domain: 'schedule',
        table: 'renewal_consumption_monthly',
        note: 'Excel 退役：历史归档，只读保留，当前课消走 BI 月度课时消耗',
        cadence: 'batch',
      }),
    );
  if (table('renewal_lesson_session'))
    out.push(
      reportItem({
        key: 'lesson_session',
        label: '已结课次流水',
        source: 'Excel',
        retired: true,
        domain: 'schedule',
        table: 'renewal_lesson_session',
        note: 'Excel 退役：历史归档，只读保留，当前逐节课次走教学平台',
        cadence: 'batch',
      }),
    );
  if (table('renewal_plan_course'))
    out.push(
      directItem({
        key: 'plan_course',
        label: '排课计划（周）',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_plan_course',
        note: '本周/下周排课与结课预警；按自然周整窗覆盖',
        cadence: 'week',
        dateCol: 'week_start',
        endCol: 'week_end',
        latestCol: 'fetched_at',
        unit: '周',
      }),
    );
  if (table('renewal_plan_day'))
    out.push(
      directItem({
        key: 'plan_day',
        label: '排课计划（日）',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_plan_day',
        note: '单日排课快照；不能与周表混算',
        cadence: 'day',
        dateCol: 'plan_date',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('renewal_plan_day_sync'))
    out.push(
      directItem({
        key: 'plan_day_sync',
        label: '排课日快照记录',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_plan_day_sync',
        note: '每个自然日是否取过排课、取到多少行',
        cadence: 'day',
        dateCol: 'plan_date',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('renewal_plan_balance'))
    out.push(
      directItem({
        key: 'plan_balance',
        label: '科目余额快照',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_plan_balance',
        note: '学生×科目的实时余额；一周均调控的剩余课时来源',
        cadence: 'snapshot',
        dateCol: 'snapshot_dt',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('renewal_student_register'))
    out.push(
      directItem({
        key: 'student_register',
        label: '在册学生快照',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_student_register',
        note: '学生级总余额、状态与在读产品',
        cadence: 'snapshot',
        dateCol: 'snapshot_dt',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('renewal_month_consume'))
    out.push(
      directItem({
        key: 'month_consume',
        label: '月度课时消耗',
        source: 'BI',
        domain: 'finance',
        table: 'renewal_month_consume',
        note: '课时消耗与收入回填；学生×科目×月',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_personal_attendance'))
    out.push(
      directItem({
        key: 'personal_attendance',
        label: '个性化逐节考勤明细',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_personal_attendance',
        note: '学生×课程的逐节计划、考勤确认与扣费时间；按账号×月保留最新完整快照',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_subject_status_month'))
    out.push(
      directItem({
        key: 'status_month',
        label: '科目状态快照',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_subject_status_month',
        note: '停课/结课与剩余课时分段',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_active_stop_event'))
    out.push(
      directItem({
        key: 'stop_event',
        label: '停课 / 激活明细',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_active_stop_event',
        note: '流失率分子的权威来源：新增停课与停课激活',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_weekly_avg_week'))
    out.push(
      directItem({
        key: 'weekly_avg_week',
        label: '单科周平均周表',
        source: 'BI',
        domain: 'weekly',
        table: 'renewal_weekly_avg_week',
        note: '每个自然周的中心/学生/科次分母与课消小时',
        cadence: 'week',
        dateCol: 'week_start',
        endCol: 'week_end',
        latestCol: 'fetched_at',
        unit: '周',
      }),
    );
  if (table('renewal_weekly_group_metric'))
    out.push(
      directItem({
        key: 'weekly_group_metric',
        label: '科组周报汇总',
        source: 'BI',
        domain: 'weekly',
        table: 'renewal_weekly_group_metric',
        note: '单科/单位周平均的原始科组行，含全中心（ALL_ID）；每行是一张周报×自然周×科组，不是学生或教师明细',
        cadence: 'week',
        dateCol: 'week_start',
        endCol: 'week_end',
        latestCol: 'fetched_at',
        unit: '周',
      }),
    );
  if (table('renewal_weekly_avg_row'))
    out.push({
      key: 'weekly_avg_row',
      label: '单科周平均明细',
      source: 'BI',
      domain: 'weekly',
      table: 'renewal_weekly_avg_row',
      note: '学生与科次两级明细；单科周均调控 A/B/C 的分母',
      cadence: 'week',
      rowsSql: 'SELECT COUNT(*) FROM renewal_weekly_avg_row',
      monthsSql:
        'SELECT COUNT(DISTINCT w.week_start) FROM renewal_weekly_avg_row r JOIN renewal_weekly_avg_week w ON w.week_id = r.week_id',
      firstSql:
        'SELECT MIN(w.week_start) FROM renewal_weekly_avg_row r JOIN renewal_weekly_avg_week w ON w.week_id = r.week_id',
      lastSql:
        'SELECT MAX(w.week_end) FROM renewal_weekly_avg_row r JOIN renewal_weekly_avg_week w ON w.week_id = r.week_id',
      latestSql:
        'SELECT MAX(w.fetched_at) FROM renewal_weekly_avg_row r JOIN renewal_weekly_avg_week w ON w.week_id = r.week_id',
      unit: '周',
    });
  if (table('renewal_metric_fact')) {
    out.push({
      key: 'metric_fact',
      label: '经营月度指标',
      source: 'BI',
      domain: 'metrics',
      table: 'renewal_metric_fact',
      note: '九项指标矩阵、流失与营收结构；按账号/报表/月存事实',
      cadence: 'month',
      rowsSql: "SELECT COUNT(*) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      monthsSql: "SELECT COUNT(DISTINCT stat_month) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      firstSql: "SELECT MIN(stat_month) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      lastSql: "SELECT MAX(stat_month) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      latestSql: "SELECT MAX(fetched_at) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
    });
    out.push({
      key: 'teaching_fact',
      label: '教学服务 3S',
      source: '教学平台',
      domain: 'teaching',
      table: 'renewal_metric_fact',
      note: '课堂反馈 / 个辅方案 / 课前备课 / 阶段评估',
      cadence: 'month',
      rowsSql: "SELECT COUNT(*) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      monthsSql: "SELECT COUNT(DISTINCT stat_month) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      firstSql: "SELECT MIN(stat_month) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      lastSql: "SELECT MAX(stat_month) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      latestSql: "SELECT MAX(fetched_at) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
    });
  }
  if (table('renewal_metric_raw'))
    out.push({
      key: 'metric_raw',
      label: 'BI 指标原始行',
      source: 'BI',
      domain: 'metrics',
      table: 'renewal_metric_raw',
      note: '每张指标报表最近一次原始 payload，供排查列与口径',
      cadence: 'month',
      rowsSql: 'SELECT COUNT(*) FROM renewal_metric_raw',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_metric_raw',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_metric_raw',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_metric_raw',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_metric_raw',
    });
  if (table('renewal_metric_sync'))
    out.push({
      key: 'metric_sync',
      label: '指标同步记录',
      source: 'BI',
      domain: 'metrics',
      table: 'renewal_metric_sync',
      note: '每张报表最近一次同步状态、行数、缺失列；不存明细',
      cadence: 'month',
      rowsSql: 'SELECT COUNT(*) FROM renewal_metric_sync',
      monthValuesSql: 'SELECT months FROM renewal_metric_sync',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_metric_sync',
    });
  if (table('renewal_teacher_income'))
    out.push(
      directItem({
        key: 'teacher_income',
        label: '教师营收',
        source: 'BI',
        domain: 'finance',
        table: 'renewal_teacher_income',
        note: '教师维度的月汇总与逐日营收',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_ops_target'))
    out.push(
      directItem({
        key: 'ops_target',
        label: '经营目标',
        source: 'BI',
        domain: 'finance',
        table: 'renewal_ops_target',
        note: '月度课消目标与达成率',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_ops_daily_consume'))
    out.push(
      directItem({
        key: 'ops_daily_consume',
        label: '逐日课消',
        source: 'BI',
        domain: 'finance',
        table: 'renewal_ops_daily_consume',
        note: '按天记录课消小时与金额',
        cadence: 'day',
        dateCol: 'stat_date',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('renewal_ops_daily_income'))
    out.push(
      directItem({
        key: 'ops_daily_income',
        label: '财务日营业收入',
        source: 'BI',
        domain: 'finance',
        table: 'renewal_ops_daily_income',
        note: '财务确认口径的日收入；不与银行现金流混算',
        cadence: 'day',
        dateCol: 'stat_date',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('renewal_ops_cashflow_month'))
    out.push(
      directItem({
        key: 'ops_cashflow_month',
        label: '现金流月快照',
        source: 'BI',
        domain: 'finance',
        table: 'renewal_ops_cashflow_month',
        note: '经营总览与现金流看板的月度快照来源',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_ops_teach_month'))
    out.push(
      directItem({
        key: 'ops_teach_month',
        label: '分科教学月报',
        source: 'BI',
        domain: 'teaching',
        table: 'renewal_ops_teach_month',
        note: '实际/计划课时的分科月报；教学平台之外的教学经营口径',
        cadence: 'month',
        dateCol: 'stat_month',
        latestCol: 'fetched_at',
        unit: '月',
      }),
    );
  if (table('renewal_ops_capacity_snapshot'))
    out.push(
      directItem({
        key: 'ops_capacity_snapshot',
        label: '排课产能快照',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_ops_capacity_snapshot',
        note: '未来 30 天排课产能汇总',
        cadence: 'snapshot',
        dateCol: 'range_from',
        endCol: 'range_to',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('renewal_ops_capacity_day'))
    out.push(
      directItem({
        key: 'ops_capacity_day',
        label: '排课产能逐日',
        source: 'BI',
        domain: 'schedule',
        table: 'renewal_ops_capacity_day',
        note: '未来 30 天逐日排课小时与教师数',
        cadence: 'day',
        dateCol: 'stat_date',
        latestCol: 'fetched_at',
        unit: '日',
      }),
    );
  if (table('teaching_fetch_batch'))
    out.push({
      key: 'teaching_batch',
      label: '教学平台抓取批次',
      source: '教学平台',
      domain: 'teaching',
      table: 'teaching_fetch_batch',
      note: '每次 3S 抓取的批次头：模型、日期范围、行数',
      cadence: 'batch',
      rowsSql: 'SELECT COUNT(*) FROM teaching_fetch_batch',
      monthsSql: 'SELECT COUNT(DISTINCT start_date) FROM teaching_fetch_batch',
      firstSql: 'SELECT MIN(start_date) FROM teaching_fetch_batch',
      lastSql: 'SELECT MAX(end_date) FROM teaching_fetch_batch',
      latestSql: 'SELECT MAX(created_at) FROM teaching_fetch_batch',
      unit: '批',
    });
  if (table('teaching_fetch_row'))
    out.push({
      key: 'teaching_row',
      label: '教学平台抓取明细',
      source: '教学平台',
      domain: 'teaching',
      table: 'teaching_fetch_row',
      note: '3S 原始抓取行；按批次挂靠，不直接参与指标聚合',
      cadence: 'batch',
      rowsSql: 'SELECT COUNT(*) FROM teaching_fetch_row',
      monthsSql:
        'SELECT COUNT(DISTINCT b.start_date) FROM teaching_fetch_row r JOIN teaching_fetch_batch b ON b.id = r.batch_id',
      firstSql: 'SELECT MIN(b.start_date) FROM teaching_fetch_row r JOIN teaching_fetch_batch b ON b.id = r.batch_id',
      lastSql: 'SELECT MAX(b.end_date) FROM teaching_fetch_row r JOIN teaching_fetch_batch b ON b.id = r.batch_id',
      latestSql: 'SELECT MAX(b.created_at) FROM teaching_fetch_row r JOIN teaching_fetch_batch b ON b.id = r.batch_id',
      unit: '批',
    });
  if (table('renewal_source_archive_batch'))
    out.push({
      key: 'archive_batch',
      label: 'BI 原始归档批次',
      source: 'BI',
      domain: 'archive',
      table: 'renewal_source_archive_batch',
      note: '每次 BI 取数的原始行归档头；审计与重放用',
      cadence: 'batch',
      rowsSql: 'SELECT COUNT(*) FROM renewal_source_archive_batch',
      monthsSql: "SELECT COUNT(DISTINCT source || ':' || dataset) FROM renewal_source_archive_batch",
      firstSql: 'SELECT MIN(substr(fetched_at,1,10)) FROM renewal_source_archive_batch',
      lastSql: 'SELECT MAX(substr(fetched_at,1,10)) FROM renewal_source_archive_batch',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_source_archive_batch',
      unit: '批',
    });
  if (table('renewal_source_archive_row'))
    out.push({
      key: 'archive_row',
      label: 'BI 原始归档行',
      source: 'BI',
      domain: 'archive',
      table: 'renewal_source_archive_row',
      note: '归档批次里的原始 payload；行数很大，只用于追溯',
      cadence: 'batch',
      rowsSql: 'SELECT COUNT(*) FROM renewal_source_archive_row',
      monthsSql:
        'SELECT COUNT(DISTINCT b.dataset) FROM renewal_source_archive_row r JOIN renewal_source_archive_batch b ON b.id = r.batch_id',
      firstSql:
        'SELECT MIN(substr(b.fetched_at,1,10)) FROM renewal_source_archive_row r JOIN renewal_source_archive_batch b ON b.id = r.batch_id',
      lastSql:
        'SELECT MAX(substr(b.fetched_at,1,10)) FROM renewal_source_archive_row r JOIN renewal_source_archive_batch b ON b.id = r.batch_id',
      latestSql:
        'SELECT MAX(b.fetched_at) FROM renewal_source_archive_row r JOIN renewal_source_archive_batch b ON b.id = r.batch_id',
      unit: '批',
    });
  if (table('renewal_import_error'))
    out.push({
      key: 'import_error',
      label: '导入校验错误',
      source: 'Excel',
      retired: true,
      domain: 'renewal',
      table: 'renewal_import_error',
      note: 'Excel 退役：历史归档，只读保留；旧上传时被拦下的行与原因',
      cadence: 'batch',
      rowsSql: 'SELECT COUNT(*) FROM renewal_import_error',
    });
  if (table('renewal_manager_target'))
    out.push({
      key: 'manager_target',
      label: '学管目标人工覆盖',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_manager_target',
      note: '人工录入的学管目标额，不随同步覆盖',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_manager_target',
      monthsSql: 'SELECT COUNT(DISTINCT report_id) FROM renewal_manager_target',
      latestSql: 'SELECT MAX(updated_at) FROM renewal_manager_target',
    });
  if (table('renewal_person_department'))
    out.push({
      key: 'person_department',
      label: '业绩人员归属部门',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_person_department',
      note: '人工修正的业绩人员部门归属',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_person_department',
      latestSql: 'SELECT MAX(updated_at) FROM renewal_person_department',
    });
  if (table('renewal_recon_note'))
    out.push({
      key: 'recon_note',
      label: '对账差额核销',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_recon_note',
      note: '人工标注的已解释/待确认差额，不改金额口径',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_recon_note',
      latestSql: 'SELECT MAX(updated_at) FROM renewal_recon_note',
    });
  if (table('renewal_prepaid_rule'))
    out.push({
      key: 'prepaid_rule',
      label: '预存转化规则',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_prepaid_rule',
      note: '按账号与月份配置的预存面额规则',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_prepaid_rule',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_prepaid_rule',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_prepaid_rule',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_prepaid_rule',
      latestSql: 'SELECT MAX(updated_at) FROM renewal_prepaid_rule',
    });
  if (table('renewal_risk_followup'))
    out.push({
      key: 'risk_followup',
      label: '续费风险跟进',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_risk_followup',
      note: '人工记录的跟进状态与下次跟进日',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_risk_followup',
      latestSql: 'SELECT MAX(updated_at) FROM renewal_risk_followup',
    });
  if (table('renewal_action_log'))
    out.push({
      key: 'action_log',
      label: '行动记录',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_action_log',
      note: '今日行动/跟进的操作留痕',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_action_log',
      latestSql: 'SELECT MAX(updated_at) FROM renewal_action_log',
    });
  if (table('renewal_action_followup'))
    out.push({
      key: 'action_followup',
      label: '行动闭环台账',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_action_followup',
      note: '行动跟进状态、指派人、下次跟进日、备注与自动验证闭环',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_action_followup',
      latestSql: 'SELECT MAX(updated_at) FROM renewal_action_followup',
    });
  if (table('renewal_boss_mini_class_student'))
    out.push({
      key: 'boss_mini_class_student',
      label: 'BOSS 小班学生名单',
      source: 'BOSS',
      domain: 'renewal',
      table: 'renewal_boss_mini_class_student',
      note: 'BOSS 小班在读学生名单，在读学校分布按学生 ID 合并个性化学生',
      cadence: 'day',
      rowsSql: 'SELECT COUNT(*) FROM renewal_boss_mini_class_student',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_boss_mini_class_student',
    });
  if (table('renewal_boss_student'))
    out.push({
      key: 'boss_student',
      label: 'BOSS 学生名单',
      source: 'BOSS',
      domain: 'renewal',
      table: 'renewal_boss_student',
      note: 'BOSS 全量学生名单（上课中 / 新签 / 停课 / 结课），在读学校分布的唯一学生来源',
      cadence: 'day',
      rowsSql: 'SELECT COUNT(*) FROM renewal_boss_student',
      monthsSql: 'SELECT COUNT(DISTINCT substr(fetched_at,1,10)) FROM renewal_boss_student',
      firstSql: 'SELECT MIN(substr(fetched_at,1,10)) FROM renewal_boss_student',
      lastSql: 'SELECT MAX(substr(fetched_at,1,10)) FROM renewal_boss_student',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_boss_student',
      unit: '日',
    });
  if (table('renewal_school_roster'))
    out.push({
      key: 'school_roster',
      label: '在校生人数分母',
      source: 'Excel',
      domain: 'manual',
      table: 'renewal_school_roster',
      note: '管理员上传的各学校各年级在校生人数，在读学校分布渗透率的分母',
      cadence: 'manual',
      rowsSql: 'SELECT COUNT(*) FROM renewal_school_roster',
      latestSql: 'SELECT MAX(imported_at) FROM renewal_school_roster',
    });

  return out;
}

// 数据资产目录按账号隔离：所有清单 SQL 在运行时把表名替换成“归属当前账号”的子查询。
// 直接带归属列的表按列过滤；父子表（report_id / batch_id）通过父表归属过滤；后台 Robin 读取的是同一份数据库。
const DIRECT_OWNER_COLUMN: Record<string, string> = {
  renewal_report: 'uploaded_by',
  renewal_live_perf: 'uploaded_by',
  renewal_bi_sync: 'uploaded_by',
  renewal_boss_sync: 'uploaded_by',
  renewal_metric_fact: 'owner_id',
  renewal_subject_status_month: 'owner_id',
  renewal_active_stop_event: 'owner_id',
  renewal_metric_sync: 'owner_id',
  renewal_metric_raw: 'owner_id',
  renewal_weekly_group_metric: 'owner_id',
  renewal_source_archive_batch: 'owner_id',
  renewal_weekly_avg_week: 'owner_id',
  renewal_weekly_avg_row: 'owner_id',
  renewal_teacher_income: 'owner_id',
  renewal_ops_target: 'owner_id',
  renewal_ops_daily_consume: 'owner_id',
  renewal_ops_daily_income: 'owner_id',
  renewal_ops_cashflow_month: 'owner_id',
  renewal_ops_teach_month: 'owner_id',
  renewal_ops_capacity_snapshot: 'owner_id',
  renewal_ops_capacity_day: 'owner_id',
  renewal_personal_attendance: 'owner_id',
  teaching_fetch_batch: 'owner_id',
  renewal_person_department: 'user_id',
  renewal_prepaid_rule: 'user_id',
  renewal_action_followup: 'user_id',
  renewal_manager_target: 'user_id',
  renewal_school_roster: 'owner_id',
  renewal_boss_mini_class_student: 'owner_id',
  renewal_boss_student: 'owner_id',
};
const REPORT_OWNED_TABLES = new Set([
  'renewal_subject_detail',
  'renewal_student_detail',
  'renewal_deposit_coupon',
  'renewal_plan_allocation',
  'renewal_actual_perf',
  'renewal_close_event',
  'renewal_remaining_hours',
  'renewal_consumption_monthly',
  'renewal_lesson_session',
  'renewal_plan_course',
  'renewal_plan_day',
  'renewal_plan_day_sync',
  'renewal_plan_balance',
  'renewal_student_register',
  'renewal_month_consume',
  'renewal_import_error',
  'renewal_recon_note',
  'renewal_risk_followup',
  'renewal_action_log',
]);
function ownerScopedSql(sql: string, ownerId: number): string {
  return sql.replace(/\b(renewal_[a-z_]+|teaching_fetch_[a-z_]+)\b/g, (table) => {
    const column = DIRECT_OWNER_COLUMN[table];
    if (column) return '(SELECT * FROM ' + table + ' WHERE ' + column + ' = ' + ownerId + ')';
    if (REPORT_OWNED_TABLES.has(table)) {
      return (
        '(SELECT d.* FROM ' +
        table +
        ' d JOIN renewal_report rep ON rep.id = d.report_id WHERE rep.uploaded_by = ' +
        ownerId +
        ')'
      );
    }
    if (table === 'renewal_source_archive_row') {
      return (
        '(SELECT r.* FROM renewal_source_archive_row r JOIN renewal_source_archive_batch b ON b.id = r.batch_id WHERE b.owner_id = ' +
        ownerId +
        ')'
      );
    }
    if (table === 'teaching_fetch_row') {
      return (
        '(SELECT r.* FROM teaching_fetch_row r JOIN teaching_fetch_batch b ON b.id = r.batch_id WHERE b.owner_id = ' +
        ownerId +
        ')'
      );
    }
    throw new Error('dataInventory: 表 ' + table + ' 未配置账号归属');
  });
}
function scopeSeed(seed: ItemSeed, ownerId: number): ItemSeed {
  const scope = { ...seed };
  for (const field of ['rowsSql', 'monthsSql', 'firstSql', 'lastSql', 'latestSql'] as const) {
    if (scope[field]) scope[field] = ownerScopedSql(scope[field]!, ownerId);
  }
  if (scope.monthValuesSql) scope.monthValuesSql = ownerScopedSql(scope.monthValuesSql, ownerId);
  return scope;
}

export function getDataInventory(now = Date.now(), ownerId = 1): DataInventory {
  const items = seeds().map((seed) => buildItem(scopeSeed(seed, ownerId), now));
  const domains = INVENTORY_DOMAINS.map((def) => {
    const own = items.filter((item) => item.domain === def.key);
    const latest =
      own
        .map((item) => item.latest)
        .filter((value): value is string => !!value)
        .sort((a, b) => (latestDate(a) ?? 0) - (latestDate(b) ?? 0))
        .at(-1) ?? null;
    return {
      key: def.key,
      label: def.label,
      hint: def.hint,
      items: own.length,
      rows: own.reduce((sum, item) => sum + item.rows, 0),
      empty: own.filter((item) => !item.retired && item.state === 'empty').length,
      stale: own.filter((item) => !item.retired && item.state === 'stale').length,
      archived: own.filter((item) => item.retired).length,
      latest,
    };
  }).filter((domain) => domain.items > 0);
  return {
    items,
    domains,
    totalRows: items.reduce((sum, item) => sum + item.rows, 0),
    generatedAt: new Date().toISOString(),
  };
}
