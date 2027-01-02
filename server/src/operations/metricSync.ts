import { log } from '../utils/logger.js';
import { renewalDb, SQL_NOW } from '../renewal/db.js';
import type { BiStructColumn } from '../renewal/biClient.js';
import { BiAuthError, BiQueryError } from '../renewal/biClient.js';
import {
  ALL_METRIC_REPORTS,
  BI_ORG_ALL,
  guessUnit,
  isDimensionNoise,
  metricReportOf,
  type MetricReportDef,
  type MetricUnit,
} from './metricCatalog.js';
import { getOpsCashflow } from './opsCashflow.js';
import { previousSettledWeek, settledWeekOf } from './weeklyRisk.js';
import { DEFAULT_ORG_ID as PLATFORM_ORG_ID } from '../config/platform.js';

/**
 * 3S 指标同步：把 BI 报表按月抓成「指标事实」。
 *
 * 三条规则（改代码前先读）：
 *  1. 先问列、再取数：BI 的 /struct 只要 reportID，先把列名和中文标签拿全，
 *     指标按标签认。列名变了就记进 missing，不猜 Prop 名（猜过一次，全栏恒为 null）。
 *  2. 一条报表一个月写一遍：先删该 (报表, 月份) 的旧事实再插，任何一步抛错都回滚，
 *     库里不能出现「删了旧的、新的没进去」。
 *  3. 失败要能查：报错原文（BI 的 msg）原样写进 renewal_metric_sync.message，
 *     页面上直接显示，而不是只留一句「同步失败」。
 */

export interface MetricReader {
  orgId: string;
  struct(reportCode: string): Promise<BiStructColumn[]>;
  rows(reportCode: string, select: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  /** 读 BI 维度的默认项（返学率的 returnPeriod 等）；普通月报不用实现 */
  defaultPeriod?(tableId: string): Promise<{ id: string; name: string } | null>;
  /** 列出维度全部选项；周报必须逐科组查询，不能用中心汇总冒充各组 */
  dimensions?(tableId: string): Promise<Array<{ id: string; name: string }>>;
}

export type MetricSyncStatus = 'succeeded' | 'empty' | 'auth_expired' | 'failed';

export interface MetricFactDraft {
  key: string;
  label: string;
  unit: MetricUnit;
  value: number;
  rows: number;
}

export interface MetricSyncResult {
  code: string;
  title: string;
  status: MetricSyncStatus;
  rows: number;
  months: string[];
  facts: number;
  /** 原始行落库的行数（renewal_metric_raw，含 truncated 前） */
  rawRows: number;
  /** 用上的列：{ 指标键: 中文标签 } */
  columnsUsed: Record<string, string>;
  /** BI 报表里有、但这次没取到值的列（或整张报表都取不到） */
  missing: string[];
  message: string;
  fetchedAt: string | null;
  durationMs: number;
}

/** 最近 N 个月的 YYYY-MM，倒序（含当月） */
export function recentMonths(count: number, now = new Date()): string[] {
  const months: string[] = [];
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  for (let i = 0; i < count; i += 1) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    months.push(d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'));
  }
  return months;
}

/** '2026-12' → 202612（BI 的 sum_month 形态） */
function sumMonthOf(statMonth: string): string {
  return statMonth.replace('-', '');
}

function monthValueOf(key: string, statMonth: string, today: string): string {
  if (/^dt|date/i.test(key)) return today.replace(/-/g, '');
  if (/sum_month|month|period/i.test(key)) return /sum_month/i.test(key) ? sumMonthOf(statMonth) : statMonth;
  return BI_ORG_ALL;
}

/** 「could not find name X in map[a b c]」或 SQL 的未知列报错里取 X；后者没有可选列清单 */
export function parseNameError(message: string): { name: string; known: string[] } | null {
  const hit = /could not find name ([\w.-]+) in map\[([^\]]*)\]/i.exec(message);
  if (hit) return { name: hit[1], known: hit[2].split(/[,\s]+/).filter(Boolean) };
  const sql = /(?:Unknown column|Column)\s+['`]([\w.]+)['`]\s+(?:in ['`]where clause['`]|cannot be resolved)/i.exec(
    message,
  );
  if (!sql) return null;
  return { name: sql[1].split('.').pop() ?? sql[1], known: [] };
}

/**
 * 自适应 select：BI 各报表的必填筛选项不同，缺一个就 400，
 * 多给一个不认的也 400。两种都从同一句报错里读得出来：
 *  - X 不在我们这次给的键里 → 它是要我们补的必填项，按值语义补 ALL_ID / 月份；
 *  - X 在我们给的键里 → 说明这张报表不认这个键，删掉。
 * 最多试 8 轮，仍然失败就把最后一轮的原话带回去。
 */
export async function resolveSelect(
  def: MetricReportDef,
  reader: MetricReader,
  statMonth: string,
  today: string,
  periodId?: string,
): Promise<{ select: Record<string, unknown>; rows: Array<Record<string, unknown>>; attempts: string[] }> {
  const select: Record<string, unknown> = { org_id: [reader.orgId || PLATFORM_ORG_ID] };
  if (def.periodTable) {
    if (!periodId) throw new BiQueryError(def.code + '：缺少 BI 默认统计期（' + def.periodTable + '）');
    select[def.monthKeys[0] ?? 'dt'] = [periodId];
  } else {
    select[def.monthKeys[0] ?? 'sum_month'] = [monthValueOf(def.monthKeys[0] ?? 'sum_month', statMonth, today)];
  }
  for (const key of def.extraKeys) select[key] = [def.filterValues?.[key] ?? BI_ORG_ALL];
  const banned = new Set<string>();
  const attempts: string[] = [];

  for (let round = 0; round < 8; round += 1) {
    try {
      const rows = await reader.rows(def.code, select);
      return { select, rows, attempts };
    } catch (error) {
      if (error instanceof BiAuthError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      attempts.push(message.slice(0, 200));
      const parsed = error instanceof BiQueryError || message ? parseNameError(message) : null;
      if (!parsed) throw error;
      if (Object.prototype.hasOwnProperty.call(select, parsed.name)) {
        delete select[parsed.name];
        banned.add(parsed.name);
        continue;
      }
      // 补一个缺失的必填项；成对的 <filter>_id0 / _id_list 一起补
      select[parsed.name] = [monthValueOf(parsed.name, statMonth, today)];
      if (/_id0$/.test(parsed.name)) {
        const pair = parsed.name.replace(/_id0$/, '_id_list');
        if (!(pair in select)) select[pair] = [BI_ORG_ALL];
      }
      if (/_id_list$/.test(parsed.name)) {
        const pair = parsed.name.replace(/_id_list$/, '_id0');
        if (!(pair in select)) select[pair] = [BI_ORG_ALL];
      }
      if (banned.size > 4) throw error;
    }
  }
  throw new BiQueryError(def.code + '：筛选项自动适配 8 轮仍未成功（' + attempts.slice(-1)[0] + '）');
}

/**
 * 一行报表的数值列 → 指标事实。
 * 率类取平均（多行直接相加会得到 300% 这种数）、量类取合计；
 * 每一列都带上「几行汇总出来的」，页面据此标口径。
 */
export function factsOf(columns: BiStructColumn[], rows: Array<Record<string, unknown>>): MetricFactDraft[] {
  const facts: MetricFactDraft[] = [];
  for (const column of columns) {
    if (isDimensionNoise(column.prop)) continue;
    const values: number[] = [];
    for (const row of rows) {
      const raw = row[column.prop];
      const value =
        typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
      if (Number.isFinite(value)) values.push(value);
    }
    if (values.length === 0) continue;
    const unit = guessUnit(column.prop, column.label);
    const total = values.reduce((sum, value) => sum + value, 0);
    facts.push({
      key: column.prop,
      label: column.label || column.prop,
      unit,
      value: unit === 'pct' ? Math.round((total / values.length) * 10000) / 10000 : Math.round(total * 100) / 100,
      rows: values.length,
    });
  }
  return facts;
}

/** 覆盖写一个 (报表, 月份) 的全部事实。教学平台落库也用它，口径与 BI 一致。 */
export function writeFacts(
  reportId: number | null,
  code: string,
  statMonth: string,
  facts: MetricFactDraft[],
  ownerId = 1,
): void {
  const remove = renewalDb.prepare(
    'DELETE FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ?',
  );
  const insert = renewalDb.prepare(`
    INSERT INTO renewal_metric_fact
      (owner_id, report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'total', '', ?, ${SQL_NOW})
    ON CONFLICT(owner_id, report_code, stat_month, metric_key, dim_type, dim_value)
    DO UPDATE SET report_id = excluded.report_id, metric_label = excluded.metric_label,
      unit = excluded.unit, value = excluded.value, rows = excluded.rows, fetched_at = ${SQL_NOW}
  `);
  remove.run(ownerId, code, statMonth);
  for (const fact of facts) {
    insert.run(ownerId, reportId, code, statMonth, fact.key, fact.label, fact.unit, fact.value, fact.rows);
  }
}

/** 单月原始行上限：一行 BI 记录几百字节，2 万行约 5–8MB，够任何一张月报表 */
export const RAW_ROW_LIMIT = 20000;

/**
 * 原样存 BI 这个月返回的行（JSON 数组）。
 *
 * 指标事实是「算过的结论」，这里是「没算过的证据」：以后要按学管/科目/年级重算，
 * 或者换了聚合口径，不用再登 BI 抓一遍。字段名一律不改——BI 改了名也要能看出来。
 */
export function writeRaw(
  reportId: number | null,
  code: string,
  statMonth: string,
  rows: Array<Record<string, unknown>>,
  ownerId = 1,
): { rows: number; truncated: boolean } {
  const truncated = rows.length > RAW_ROW_LIMIT;
  const kept = truncated ? rows.slice(0, RAW_ROW_LIMIT) : rows;
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_metric_raw (owner_id, report_id, report_code, stat_month, rows, truncated, payload, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ${SQL_NOW})
    ON CONFLICT(owner_id, report_code, stat_month) DO UPDATE SET
      report_id = excluded.report_id, rows = excluded.rows, truncated = excluded.truncated,
      payload = excluded.payload, fetched_at = ${SQL_NOW}
  `,
    )
    .run(ownerId, reportId, code, statMonth, rows.length, truncated ? 1 : 0, JSON.stringify(kept));
  return { rows: kept.length, truncated };
}

/** 一张 BI 报表同一周期的多维度事实。ALL_ID 为全中心，其余为科组；任一插入失败整批回滚。 */
export function writeFactsByDimension(
  reportId: number | null,
  code: string,
  statMonth: string,
  groups: Array<{ dimType: 'total' | 'subjectGroup'; dimValue: string; facts: MetricFactDraft[] }>,
  ownerId = 1,
): void {
  const remove = renewalDb.prepare(
    'DELETE FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ?',
  );
  const insert = renewalDb.prepare(`
    INSERT INTO renewal_metric_fact
      (owner_id, report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${SQL_NOW})
    ON CONFLICT(owner_id, report_code, stat_month, metric_key, dim_type, dim_value)
    DO UPDATE SET report_id = excluded.report_id, metric_label = excluded.metric_label,
      unit = excluded.unit, value = excluded.value, rows = excluded.rows, fetched_at = ${SQL_NOW}
  `);
  renewalDb.transaction(() => {
    remove.run(ownerId, code, statMonth);
    for (const group of groups) {
      for (const fact of group.facts) {
        insert.run(
          ownerId,
          reportId,
          code,
          statMonth,
          fact.key,
          fact.label,
          fact.unit,
          fact.value,
          group.dimType,
          group.dimValue,
          fact.rows,
        );
      }
    }
  })();
}

export interface WeeklyGroupTarget {
  weekId: number;
  weekStart: string;
  weekEnd: string;
}
export interface WeeklyGroupArchiveEntry {
  subjectGroupId: string;
  subjectGroupName: string;
  rows: Array<Record<string, unknown>>;
}
export interface WeeklyGroupSnapshot {
  code: string;
  target: WeeklyGroupTarget;
  columns: BiStructColumn[];
  entries: WeeklyGroupArchiveEntry[];
  totalRows: number;
  centralRows: Array<Record<string, unknown>>;
}

export const WEEKLY_GROUP_CODES = [
  'rptXhPersonSubjectGroupSubjectAvgWeek',
  'rptXhPersonSubjectGroupStudentAvgWeek',
] as const;

/** 只有 confirmation 为 exact 的 id 才是有效筛选；维度列表里的 ALL_ID/NULL_ID 不是具体科组。 */
function specificGroups(options: Array<{ id: string; name: string }>): Array<{ id: string; name: string }> {
  const seen = new Set<string>();
  return options
    .map((option) => ({ id: String(option.id ?? '').trim(), name: String(option.name ?? '').trim() }))
    .filter(
      (option) =>
        option.id && option.id !== BI_ORG_ALL && option.id !== 'NULL_ID' && !seen.has(option.id) && seen.add(option.id),
    )
    .map((option) => ({ id: option.id, name: option.name || option.id }));
}

/** 逐组拉同一周的原始汇总。先校验再落库：筛选未生效、返回错周或混入其他科组都直接失败，不污染旧数据。 */
export async function fetchWeeklyGroupSnapshot(
  code: string,
  reader: MetricReader,
  columns: BiStructColumn[],
  target: WeeklyGroupTarget,
): Promise<WeeklyGroupSnapshot> {
  if (!WEEKLY_GROUP_CODES.includes(code as (typeof WEEKLY_GROUP_CODES)[number]))
    throw new BiQueryError(code + '：不是科组周报');
  if (!reader.dimensions) throw new BiQueryError(code + '：读取科组周报需要 dimensions 适配器');
  const options = specificGroups(await reader.dimensions('subjectGroup'));
  if (options.length === 0) throw new BiQueryError(code + '：BI 科组维度没有具体科组，不能只保存中心汇总冒充分组结果');
  const base: Record<string, unknown> = {
    week_id: [target.weekId + '$$' + target.weekId],
    org_id: [reader.orgId],
    branch_tag_id: [BI_ORG_ALL],
    product_type: [BI_ORG_ALL],
    grade_id: ['GRADE_ALL_ID'],
    subject_group_id: [BI_ORG_ALL],
    subject_id: [BI_ORG_ALL],
    ...(code.endsWith('SubjectAvgWeek') ? { teacher_id: [BI_ORG_ALL] } : {}),
  };
  const checkWeek = (rows: Array<Record<string, unknown>>) => {
    for (const row of rows) {
      if (row.week_id !== undefined && row.week_id !== null && String(row.week_id) !== String(target.weekId)) {
        throw new BiQueryError(code + '：BI 返回了非目标周 ' + String(row.week_id) + '（需要 ' + target.weekId + '）');
      }
    }
  };
  const centralRows = await reader.rows(code, base);
  checkWeek(centralRows);
  for (const row of centralRows) {
    const id =
      row.subject_group_id === undefined || row.subject_group_id === null ? '' : String(row.subject_group_id).trim();
    if (id && id !== BI_ORG_ALL) throw new BiQueryError(code + '：中心汇总查询混入了科组 ' + id + '，拒绝重复计算');
  }
  const entries: WeeklyGroupArchiveEntry[] = [];
  if (centralRows.length > 0) {
    const first = centralRows[0];
    entries.push({
      subjectGroupId: BI_ORG_ALL,
      subjectGroupName:
        typeof first.subject_group_name === 'string' && first.subject_group_name.trim()
          ? first.subject_group_name.trim()
          : '全中心',
      rows: centralRows,
    });
    for (const option of options) {
      const rows = await reader.rows(code, { ...base, subject_group_id: [option.id] });
      checkWeek(rows);
      for (const row of rows) {
        const id =
          row.subject_group_id === undefined || row.subject_group_id === null
            ? ''
            : String(row.subject_group_id).trim();
        if (id !== option.id)
          throw new BiQueryError(
            code + '：科组筛选未生效（请求 ' + option.id + '，返回 ' + (id || '缺少 subject_group_id') + '）',
          );
      }
      if (rows.length > 0) entries.push({ subjectGroupId: option.id, subjectGroupName: option.name, rows });
    }
  }
  const totalRows = entries.reduce((sum, entry) => sum + entry.rows.length, 0);
  return { code, target, columns, entries, totalRows, centralRows };
}

/** 替换一张周报某一自然周的全部科组归档；payload 保留 BI 返回字段，不改列名。 */
export function writeWeeklyGroupArchive(
  reportId: number | null,
  snapshot: WeeklyGroupSnapshot,
  fetchedAt = new Date().toISOString(),
  ownerId = 1,
): number {
  const first = snapshot.centralRows[0] ?? snapshot.entries[0]?.rows[0] ?? {};
  const weekName =
    typeof first.week_name === 'string' && first.week_name.trim()
      ? first.week_name.trim()
      : snapshot.target.weekStart + ' ~ ' + snapshot.target.weekEnd;
  const remove = renewalDb.prepare(
    'DELETE FROM renewal_weekly_group_metric WHERE owner_id = ? AND report_code = ? AND week_id = ?',
  );
  const insert = renewalDb.prepare(`
    INSERT INTO renewal_weekly_group_metric
      (owner_id, report_id, report_code, week_id, week_name, week_start, week_end, subject_group_id, subject_group_name, rows, payload, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  renewalDb.transaction(() => {
    remove.run(ownerId, snapshot.code, snapshot.target.weekId);
    for (const entry of snapshot.entries) {
      insert.run(
        ownerId,
        reportId,
        snapshot.code,
        snapshot.target.weekId,
        weekName,
        snapshot.target.weekStart,
        snapshot.target.weekEnd,
        entry.subjectGroupId,
        entry.subjectGroupName,
        entry.rows.length,
        JSON.stringify(entry.rows),
        fetchedAt,
      );
    }
  })();
  return snapshot.entries.length;
}

/** 最新周：在一个事务内替换该报表/月份的事实、中心原始行与逐组归档，失败一起回滚。 */
function persistLatestWeeklyGroup(
  reportId: number | null,
  statMonth: string,
  snapshot: WeeklyGroupSnapshot,
  ownerId = 1,
): { facts: number; rawRows: number; archiveRows: number } {
  const groups = snapshot.entries.map((entry) => ({
    dimType: entry.subjectGroupId === BI_ORG_ALL ? ('total' as const) : ('subjectGroup' as const),
    dimValue: entry.subjectGroupId === BI_ORG_ALL ? '' : entry.subjectGroupName,
    facts: factsOf(snapshot.columns, entry.rows),
  }));
  const facts = groups.reduce((sum, group) => sum + group.facts.length, 0);
  const fetchedAt = new Date().toISOString();
  let rawRows = 0;
  let archiveRows = 0;
  renewalDb.transaction(() => {
    writeFactsByDimension(reportId, snapshot.code, statMonth, groups, ownerId);
    rawRows = writeRaw(reportId, snapshot.code, statMonth, snapshot.centralRows, ownerId).rows;
    archiveRows = writeWeeklyGroupArchive(reportId, snapshot, fetchedAt, ownerId);
  })();
  return { facts, rawRows, archiveRows };
}

export interface WeeklyArchiveSyncResult {
  weekId: number;
  weekStart: string;
  weekEnd: string;
  fetchedAt: string;
  rows: number;
  archiveRows: number;
  reports: Array<{ code: string; rows: number; groups: number; archiveRows: number }>;
}

/** 指定周的科组汇总归档（供同步中心历史回填）。默认不碰最新月份的指标事实。 */
export async function syncWeeklyGroupArchive(
  reader: MetricReader,
  options: {
    weekStart: string;
    factMonth?: string | null;
    reportId?: number | null;
    reportCodes?: string[];
    ownerId?: number;
  },
): Promise<WeeklyArchiveSyncResult> {
  const ownerId = options.ownerId ?? 1;
  const target = settledWeekOf(options.weekStart);
  const codes = (options.reportCodes ?? [...WEEKLY_GROUP_CODES]).filter((code) =>
    WEEKLY_GROUP_CODES.includes(code as (typeof WEEKLY_GROUP_CODES)[number]),
  );
  if (codes.length === 0) throw new BiQueryError('没有可归档的科组周报');
  // 先把所有报表、所有科组取完并校验，再写库；中途授权过期不会留下半套周归档。
  const snapshots: WeeklyGroupSnapshot[] = [];
  for (const code of codes) {
    const columns = await reader.struct(code);
    if (columns.length === 0) throw new BiQueryError(code + '：BI 没有返回列定义');
    const snapshot = await fetchWeeklyGroupSnapshot(code, reader, columns, target);
    if (snapshot.totalRows === 0) throw new BiQueryError(code + '：目标周 BI 返回 0 行，保留已有归档');
    snapshots.push(snapshot);
  }
  const fetchedAt = new Date().toISOString();
  const reports: WeeklyArchiveSyncResult['reports'] = snapshots.map((snapshot) => ({
    code: snapshot.code,
    rows: snapshot.totalRows,
    groups: Math.max(0, snapshot.entries.length - 1),
    archiveRows: 0,
  }));
  let archiveRows = 0;
  renewalDb.transaction(() => {
    for (let index = 0; index < snapshots.length; index += 1) {
      const snapshot = snapshots[index];
      archiveRows += writeWeeklyGroupArchive(options.reportId ?? null, snapshot, fetchedAt, ownerId);
      if (options.factMonth) {
        const groups = snapshot.entries.map((entry) => ({
          dimType: entry.subjectGroupId === BI_ORG_ALL ? ('total' as const) : ('subjectGroup' as const),
          dimValue: entry.subjectGroupId === BI_ORG_ALL ? '' : entry.subjectGroupName,
          facts: factsOf(snapshot.columns, entry.rows),
        }));
        writeFactsByDimension(options.reportId ?? null, snapshot.code, options.factMonth, groups, ownerId);
        writeRaw(options.reportId ?? null, snapshot.code, options.factMonth, snapshot.centralRows, ownerId);
      }
      reports[index].archiveRows = snapshot.entries.length;
    }
  })();
  return { ...target, fetchedAt, rows: reports.reduce((sum, report) => sum + report.rows, 0), archiveRows, reports };
}

export interface MetricRawResult {
  month: string;
  rows: number;
  truncated: boolean;
  fetchedAt: string;
  payload: Array<Record<string, unknown>>;
}

/**
 * 读回某张报表某个月的原始行（不传月份取最新一个月）。
 *
 * 用途：页面上「这个数怎么算出来的」要能点开看原始行；也方便直接查数复核，
 * 不用再登 BI。
 */
export function readRaw(code: string, month?: string | null, ownerId = 1): MetricRawResult | null {
  const row = renewalDb
    .prepare(
      `
    SELECT stat_month, rows, truncated, payload, fetched_at
    FROM renewal_metric_raw
    WHERE owner_id = ? AND report_code = ? AND (? IS NULL OR stat_month = ?)
    ORDER BY stat_month DESC
    LIMIT 1
  `,
    )
    .get(ownerId, code, month ?? null, month ?? null) as
    | {
        stat_month: string;
        rows: number;
        truncated: number;
        payload: string;
        fetched_at: string;
      }
    | undefined;
  if (!row) return null;
  let payload: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(row.payload) as unknown;
    if (Array.isArray(parsed)) payload = parsed as Array<Record<string, unknown>>;
  } catch {
    payload = [];
  }
  return {
    month: row.stat_month,
    rows: Number(row.rows ?? 0),
    truncated: Number(row.truncated ?? 0) === 1,
    fetchedAt: row.fetched_at,
    payload,
  };
}

function recordSync(result: MetricSyncResult, ownerId = 1): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_metric_sync (report_code, title, status, rows, months, columns_used, missing, message, fetched_at, duration_ms, owner_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${SQL_NOW}, ?, ?)
    ON CONFLICT(owner_id, report_code) DO UPDATE SET
      title = excluded.title, status = excluded.status, rows = excluded.rows, months = excluded.months,
      columns_used = excluded.columns_used, missing = excluded.missing, message = excluded.message,
      fetched_at = ${SQL_NOW}, duration_ms = excluded.duration_ms
  `,
    )
    .run(
      result.code,
      result.title,
      result.status,
      result.rows,
      JSON.stringify(result.months),
      JSON.stringify(result.columnsUsed),
      JSON.stringify(result.missing),
      result.message,
      result.durationMs,
      ownerId,
    );
}

/**
 * 通用指标里的「现金流（运营视窗·月）」直接映射本地现金流月快照。
 * 该 BI 报表 /struct 不返回列定义，且独立快照已经负责取数落库；这里只复用快照，
 * 让 3S 页与就绪面板有正确的指标事实/同步状态，不再重复打 BI 或保留旧的失败记录。
 */
function syncCashflowSnapshot(
  def: MetricReportDef,
  options: { months: string[]; reportId?: number | null; today?: string; ownerId?: number },
  started: number,
): MetricSyncResult {
  const ownerId = options.ownerId ?? 1;
  const snapshot = getOpsCashflow(ownerId);
  const months = options.months.length > 0 ? options.months : [new Date().toISOString().slice(0, 7)];
  const today = options.today ?? new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);
  const isCurrentMonth = months.length > 0 && months.every((m) => m === currentMonth);
  const byMonth = new Map(snapshot.rows.map((row) => [row.month, row]));
  const columnsUsed: Record<string, string> = {
    new_amount: '新签资金',
    renewal_amount: '续费资金',
    total_amount: '现金流实际',
    target_amount: '现金流月度目标',
  };
  const done: string[] = [];
  let rowCount = 0;
  let factCount = 0;
  let rawRows = 0;
  for (const statMonth of months) {
    const row = byMonth.get(statMonth);
    const facts: MetricFactDraft[] = row
      ? [
          { key: 'new_amount', label: '新签资金', unit: 'money', value: row.newAmount, rows: 1 },
          { key: 'renewal_amount', label: '续费资金', unit: 'money', value: row.renewalAmount, rows: 1 },
          { key: 'total_amount', label: '现金流实际', unit: 'money', value: row.totalAmount, rows: 1 },
          { key: 'target_amount', label: '现金流月度目标', unit: 'money', value: row.targetAmount, rows: 1 },
        ]
      : [];
    const raw = row
      ? [
          {
            month: row.month,
            new_amount: row.newAmount,
            renewal_amount: row.renewalAmount,
            total_amount: row.totalAmount,
            target_amount: row.targetAmount,
          },
        ]
      : [];
    if (row) {
      writeFacts(options.reportId ?? null, def.code, statMonth, facts, ownerId);
      rawRows += writeRaw(options.reportId ?? null, def.code, statMonth, raw, ownerId).rows;
      factCount += facts.length;
      rowCount += 1;
    }
    done.push(statMonth);
  }
  const result: MetricSyncResult = {
    code: def.code,
    title: def.title,
    status: rowCount === 0 ? 'empty' : 'succeeded',
    rows: rowCount,
    months: done,
    facts: factCount,
    rawRows,
    columnsUsed,
    missing: [],
    message:
      rowCount === 0
        ? isCurrentMonth
          ? '本地月度现金流快照还没有当前月（' + months[0] + '）数据：现金流月报按月出数，月初属正常，稍后自动同步即可'
          : '本地月度现金流快照没有所选月份；先在数据接入页同步，通用指标不再向不返回列定义的 BI 报表取数'
        : '已复用本地月度现金流快照 ' + rowCount + ' 个月（新签/续费资金与目标）；未重复请求 BI',
    fetchedAt: rowCount > 0 ? snapshot.fetchedAt : null,
    durationMs: Date.now() - started,
  };
  recordSync(result, ownerId);
  return result;
}

/** 同步一张 BI 报表的若干个月 */
export async function syncMetricReport(
  code: string,
  reader: MetricReader,
  options: { months: string[]; reportId?: number | null; today?: string; ownerId?: number },
): Promise<MetricSyncResult> {
  const ownerId = options.ownerId ?? 1;
  const started = Date.now();
  const def = metricReportOf(code);
  // 周报按北京时间选最近已结算周；用 UTC 日期会在北京时间周一凌晨错一周。
  const today = options.today ?? new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  if (!def) {
    return {
      code,
      title: code,
      status: 'failed',
      rows: 0,
      months: [],
      facts: 0,
      rawRows: 0,
      columnsUsed: {},
      missing: [],
      message: '这张报表不在 3S 清单里（看 metricCatalog.ts）',
      fetchedAt: null,
      durationMs: 0,
    };
  }
  if (def.source !== 'bi') {
    return {
      code,
      title: def.title,
      status: 'failed',
      rows: 0,
      months: [],
      facts: 0,
      rawRows: 0,
      columnsUsed: {},
      missing: [],
      message: '这张表不是 BI 报表，数据来自教学数据提取',
      fetchedAt: null,
      durationMs: 0,
    };
  }

  if (def.snapshot === 'cashflow-month') return syncCashflowSnapshot(def, options, started);

  const done: string[] = [];
  let columns: BiStructColumn[] = [];
  let rowCount = 0;
  let factCount = 0;
  let rawRows = 0;
  let archiveRows = 0;
  let archiveGroups = 0;
  const columnsUsed: Record<string, string> = {};
  const notes: string[] = [];
  let periodName = '';
  let weekPeriod = '';

  try {
    columns = await reader.struct(code);
    if (columns.length === 0) {
      throw new BiQueryError(code + '：BI 没有返回这张报表的列定义（可能没有权限，或报表已改名）');
    }
    let periodId: string | undefined;
    let months = options.months;
    if (def.weeklyLatest) {
      // 旧 AvgMon 是失效报表；真实周报只认 week_id 范围控件，取最近已结算周（周一更新）。
      const target = previousSettledWeek(today);
      weekPeriod = target.weekStart + ' ~ ' + target.weekEnd;
      const statMonth = options.months[0] ?? today.slice(0, 7);
      const snapshot = await fetchWeeklyGroupSnapshot(code, reader, columns, target);
      if (snapshot.totalRows === 0) throw new BiQueryError(code + '：BI 这个周返回 0 行，保留旧快照');
      for (const entry of snapshot.entries) {
        for (const fact of factsOf(columns, entry.rows)) columnsUsed[fact.key] = fact.label;
      }
      const saved = persistLatestWeeklyGroup(options.reportId ?? null, statMonth, snapshot, ownerId);
      rowCount += snapshot.totalRows;
      factCount += saved.facts;
      rawRows += saved.rawRows;
      archiveRows = saved.archiveRows;
      archiveGroups = Math.max(0, snapshot.entries.length - 1);
      done.push(statMonth);
      months = [statMonth];
    } else if (def.periodTable) {
      if (!reader.defaultPeriod) throw new BiQueryError(def.code + '：读取 BI 默认统计期需要 defaultPeriod 适配器');
      const period = await reader.defaultPeriod(def.periodTable);
      if (!period?.id) throw new BiQueryError(def.code + '：BI 没有返回当前统计期（' + def.periodTable + '）');
      periodId = period.id;
      periodName = period.name;
      // 返学率是统计期快照，不是逐月流水：只取一次，记到所选月（默认最新月），避免重复覆盖。
      months = options.months.length > 0 ? [options.months[0]] : [today.slice(0, 7)];
    }
    for (const statMonth of def.weeklyLatest ? [] : months) {
      const { rows } = await resolveSelect(def, reader, statMonth, today, periodId);
      rowCount += rows.length;
      const facts = factsOf(columns, rows);
      for (const fact of facts) columnsUsed[fact.key] = fact.label;
      // 0 行不清旧事实：保留上一次成功快照，避免一次空响应把已落库的月度指标抹掉。
      if (rows.length > 0) {
        writeFacts(options.reportId ?? null, code, statMonth, facts, ownerId);
        factCount += facts.length;
        // 同一批行再存一份原始 JSON：事实是结论，原始行是以后重算的凭据
        rawRows += writeRaw(options.reportId ?? null, code, statMonth, rows, ownerId).rows;
      }
      done.push(statMonth);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status: MetricSyncStatus = error instanceof BiAuthError ? 'auth_expired' : 'failed';
    const result: MetricSyncResult = {
      code,
      title: def.title,
      status,
      rows: rowCount,
      months: done,
      facts: factCount,
      rawRows,
      columnsUsed,
      missing: columns.map((column) => column.label).slice(0, 40),
      message,
      fetchedAt: null,
      durationMs: Date.now() - started,
    };
    recordSync(result, ownerId);
    log.warn({ err: message, code, months: done.length }, '3S 指标同步失败');
    return result;
  }

  if (done.length === 0) notes.push('一个月份都没取到');
  const missing = columns.filter((column) => !(column.prop in columnsUsed)).map((column) => column.label);
  // 0 行分两种：月初（所选月就是当前月，上游月报还没出数）与历史月（口径/筛选可能不对）。
  const currentMonth = today.slice(0, 7);
  const isCurrentMonth = done.length > 0 && done.every((m) => m === currentMonth);
  const result: MetricSyncResult = {
    code,
    title: def.title,
    status: rowCount === 0 ? 'empty' : 'succeeded',
    rows: rowCount,
    months: done,
    facts: factCount,
    rawRows,
    columnsUsed,
    missing,
    message:
      (rowCount === 0
        ? isCurrentMonth
          ? code + '：' + done[0] + ' 是当前月，BI 月报还没出数（月初属正常，稍后自动同步即可）'
          : code + '：BI 这个月返回 0 行（筛选条件可能对不上这张报表）'
        : '拿到 ' +
          rowCount +
          ' 行 / ' +
          Object.keys(columnsUsed).length +
          ' 个数值列，覆盖 ' +
          done.join('、') +
          '；原始行 ' +
          rawRows +
          ' 行已入库' +
          (missing.length > 0 ? '；未取到值的列：' + missing.slice(0, 6).join('、') : '')) +
      (periodName ? '；BI 当前统计期：' + periodName + '（非自然月，快照记在 ' + done[0] + '）' : '') +
      (weekPeriod
        ? '；BI 最近已结算周：' +
          weekPeriod +
          '（周一更新，事实快照记在 ' +
          done[0] +
          '；逐科组归档 ' +
          archiveRows +
          ' 条，其中 ' +
          archiveGroups +
          ' 个具体科组）'
        : ''),
    fetchedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  };
  recordSync(result, ownerId);
  return result;
}

/** 一次同步多张（串行：BI 会话对并发不友好，且要按报表定位报错） */
export async function syncMetricReports(
  codes: string[],
  reader: MetricReader,
  options: { months: string[]; reportId?: number | null; today?: string; ownerId?: number },
): Promise<MetricSyncResult[]> {
  const results: MetricSyncResult[] = [];
  const list =
    codes.length > 0 ? codes : ALL_METRIC_REPORTS.filter((def) => def.source === 'bi').map((def) => def.code);
  for (const code of list) {
    results.push(await syncMetricReport(code, reader, options));
  }
  return results;
}
