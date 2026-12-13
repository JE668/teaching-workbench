import { renewalDb } from '../renewal/db.js';

export type InventorySource = 'BI' | 'BOSS' | '教学平台' | 'Excel';

export interface InventoryItem {
  key: string;
  label: string;
  source: InventorySource;
  table: string;
  rows: number;
  months: number;
  range: string;
  latest: string | null;
  note: string;
  /** 覆盖单位的显示后缀；排课按周统计，其余按月 */
  unit?: '月' | '周';
}

export interface DataInventory {
  items: InventoryItem[];
  totalRows: number;
  generatedAt: string;
}

function hasTable(name: string): boolean {
  const hit = renewalDb.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { ok?: number } | undefined;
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

function item(input: Omit<InventoryItem, 'rows' | 'months' | 'range' | 'latest'> & {
  rowsSql: string; monthsSql?: string; firstSql?: string; lastSql?: string; latestSql?: string;
}): InventoryItem {
  return {
    key: input.key, label: input.label, source: input.source, table: input.table, note: input.note,
    unit: input.unit,
    rows: scalar(input.rowsSql),
    months: input.monthsSql ? scalar(input.monthsSql) : 0,
    range: [input.firstSql ? text(input.firstSql) : null, input.lastSql ? text(input.lastSql) : null]
      .filter((part): part is string => !!part)
      .join(' ~ '),
    latest: input.latestSql ? text(input.latestSql) : null,
  };
}

/**
 * 本地库现状：每张表到底进来了多少行、覆盖哪几个月、最后一次写入是什么时候。
 *
 * 只读 sqlite_master 与 COUNT，不碰上游；表不存在时回 0 而不是抛，
 * 这样旧库升级后页面也能打开，用户能看到「哪块还没同步」而不是一个 500。
 */
export function getDataInventory(): DataInventory {
  const items: InventoryItem[] = [];

  if (hasTable('renewal_subject_detail')) {
    items.push(item({
      key: 'subject_detail', label: '续科率科次明细', source: 'BI', table: 'renewal_subject_detail',
      note: '续科率标紫/标绿的底表',
      rowsSql: 'SELECT COUNT(*) FROM renewal_subject_detail',
      monthsSql: 'SELECT COUNT(DISTINCT r.stat_month) FROM renewal_subject_detail d JOIN renewal_report r ON r.id = d.report_id',
      firstSql: 'SELECT MIN(r.stat_month) FROM renewal_subject_detail d JOIN renewal_report r ON r.id = d.report_id',
      lastSql: 'SELECT MAX(r.stat_month) FROM renewal_subject_detail d JOIN renewal_report r ON r.id = d.report_id',
      latestSql: 'SELECT MAX(r.uploaded_at) FROM renewal_subject_detail d JOIN renewal_report r ON r.id = d.report_id',
    }));
  }

  if (hasTable('renewal_student_detail')) {
    items.push(item({
      key: 'student_detail', label: '续生率学生明细', source: 'BI', table: 'renewal_student_detail',
      note: '续生标绿的底表',
      rowsSql: 'SELECT COUNT(*) FROM renewal_student_detail',
      monthsSql: 'SELECT COUNT(DISTINCT r.stat_month) FROM renewal_student_detail d JOIN renewal_report r ON r.id = d.report_id',
      firstSql: 'SELECT MIN(r.stat_month) FROM renewal_student_detail d JOIN renewal_report r ON r.id = d.report_id',
      lastSql: 'SELECT MAX(r.stat_month) FROM renewal_student_detail d JOIN renewal_report r ON r.id = d.report_id',
      latestSql: 'SELECT MAX(r.uploaded_at) FROM renewal_student_detail d JOIN renewal_report r ON r.id = d.report_id',
    }));
  }

  if (hasTable('renewal_live_perf')) {
    items.push(item({
      key: 'live_perf', label: '个人业绩明细', source: 'BOSS', table: 'renewal_live_perf',
      note: '现金流与业绩归属的底表',
      rowsSql: 'SELECT COUNT(*) FROM renewal_live_perf',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_live_perf',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_live_perf',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_live_perf',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_live_perf',
    }));
  }

  if (hasTable('renewal_metric_fact')) {
    items.push(item({
      key: 'metric_fact', label: '经营月度指标', source: 'BI', table: 'renewal_metric_fact',
      note: '九项指标矩阵、流失与营收结构',
      rowsSql: "SELECT COUNT(*) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      monthsSql: "SELECT COUNT(DISTINCT stat_month) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      firstSql: "SELECT MIN(stat_month) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      lastSql: "SELECT MAX(stat_month) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
      latestSql: "SELECT MAX(fetched_at) FROM renewal_metric_fact WHERE report_code NOT LIKE 'teaching.%'",
    }));
    items.push(item({
      key: 'teaching_fact', label: '教学服务 3S', source: '教学平台', table: 'renewal_metric_fact',
      note: '课堂反馈 / 个辅方案 / 课前备课 / 阶段评估',
      rowsSql: "SELECT COUNT(*) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      monthsSql: "SELECT COUNT(DISTINCT stat_month) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      firstSql: "SELECT MIN(stat_month) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      lastSql: "SELECT MAX(stat_month) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
      latestSql: "SELECT MAX(fetched_at) FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
    }));
  }

  if (hasTable('renewal_plan_course')) {
    items.push(item({
      key: 'plan_course', label: '排课计划', source: 'BI', table: 'renewal_plan_course',
      note: '本周 / 下周排课与结课预警',
      unit: '周',
      rowsSql: 'SELECT COUNT(*) FROM renewal_plan_course',
      monthsSql: 'SELECT COUNT(DISTINCT week_start) FROM renewal_plan_course',
      firstSql: 'SELECT MIN(week_start) FROM renewal_plan_course',
      lastSql: 'SELECT MAX(week_end) FROM renewal_plan_course',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_plan_course',
    }));
  }

  if (hasTable('renewal_subject_status_month')) {
    items.push(item({
      key: 'status_month', label: '科目状态快照', source: 'BI', table: 'renewal_subject_status_month',
      note: '停课 / 结课与剩余课时分段',
      rowsSql: 'SELECT COUNT(*) FROM renewal_subject_status_month',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_subject_status_month',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_subject_status_month',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_subject_status_month',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_subject_status_month',
    }));
  }

  if (hasTable('renewal_active_stop_event')) {
    items.push(item({
      key: 'stop_event', label: '停课 / 激活明细', source: 'BI', table: 'renewal_active_stop_event',
      note: '流失率分子的权威来源',
      rowsSql: 'SELECT COUNT(*) FROM renewal_active_stop_event',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_active_stop_event',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_active_stop_event',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_active_stop_event',
      latestSql: 'SELECT MAX(fetched_at) FROM renewal_active_stop_event',
    }));
  }

  if (hasTable('renewal_lesson_session')) {
    items.push(item({
      key: 'lesson_session', label: '已结课次', source: 'Excel', table: 'renewal_lesson_session',
      note: '教师课时与排课断档（按已结课次）',
      rowsSql: 'SELECT COUNT(*) FROM renewal_lesson_session',
      monthsSql: 'SELECT COUNT(DISTINCT lesson_month) FROM renewal_lesson_session',
      firstSql: 'SELECT MIN(lesson_month) FROM renewal_lesson_session',
      lastSql: 'SELECT MAX(lesson_month) FROM renewal_lesson_session',
      latestSql: 'SELECT MAX(r.uploaded_at) FROM renewal_lesson_session l JOIN renewal_report r ON r.id = l.report_id',
    }));
  }

  if (hasTable('renewal_month_consume')) {
    items.push(item({
      key: 'month_consume', label: '月度课时消耗', source: 'BI', table: 'renewal_month_consume',
      note: '课时消耗与收入回填',
      rowsSql: 'SELECT COUNT(*) FROM renewal_month_consume',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_month_consume',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_month_consume',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_month_consume',
      latestSql: "SELECT MAX(substr(snapshot_dt,1,4) || '-' || substr(snapshot_dt,5,2) || '-' || substr(snapshot_dt,7,2)) FROM renewal_month_consume",
    }));
  }

  if (hasTable('renewal_report')) {
    items.push(item({
      key: 'report', label: '续费批次', source: 'Excel', table: 'renewal_report',
      note: 'Excel 上传与 BI 同步挂靠的批次',
      rowsSql: 'SELECT COUNT(*) FROM renewal_report',
      monthsSql: 'SELECT COUNT(DISTINCT stat_month) FROM renewal_report',
      firstSql: 'SELECT MIN(stat_month) FROM renewal_report',
      lastSql: 'SELECT MAX(stat_month) FROM renewal_report',
      latestSql: 'SELECT MAX(uploaded_at) FROM renewal_report',
    }));
  }

  return {
    items,
    totalRows: items.reduce((sum, row) => sum + row.rows, 0),
    generatedAt: new Date().toISOString(),
  };
}
