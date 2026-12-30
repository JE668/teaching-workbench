import { renewalDb } from '../renewal/db.js';
import { ALL_METRIC_REPORTS, METRIC_GROUPS, type MetricGroupKey, type MetricUnit } from './metricCatalog.js';

/**
 * 指标看板的读侧（经营总览的 BI 指标、教学服务 3S 的四块，共用这张事实表）。
 *
 * 只读 renewal_metric_fact，不碰 BI —— 与经营总览一致：看板永远读本地库，
 * BI 会话过期只影响下一次同步。没同步过的报表返回 pending，页面说「还没同步」，
 * 而不是摆一排 0。
 */

export interface MetricValueView {
  key: string;
  label: string;
  unit: MetricUnit;
  value: number;
  /** 这一列由几行汇总而来（率类取平均） */
  rows: number;
  primary: boolean;
}

export interface MetricReportView {
  code: string;
  title: string;
  group: MetricGroupKey;
  source: 'bi' | 'teaching';
  note: string;
  status: 'succeeded' | 'empty' | 'auth_expired' | 'failed' | 'pending';
  message: string;
  fetchedAt: string | null;
  rows: number;
  metrics: MetricValueView[];
  /** 报表有、这次没取到值的列 */
  missing: string[];
}

export interface MetricGroupView {
  key: MetricGroupKey;
  label: string;
  title: string;
  hint: string;
  reports: MetricReportView[];
}

export interface MetricBoard {
  months: string[];
  month: string | null;
  groups: MetricGroupView[];
  /** 有数据显示的报表数 / 清单里的报表总数 */
  coverage: { ready: number; total: number };
}

interface FactRow {
  report_code: string;
  metric_key: string;
  metric_label: string | null;
  unit: string | null;
  value: number | null;
  rows: number | null;
}

interface SyncRow {
  report_code: string;
  status: string;
  rows: number;
  message: string | null;
  missing: string | null;
  fetched_at: string | null;
}

/** 指标事实覆盖的月份（倒序）。所有事实行都带 owner_id，不再靠 report_id 反推归属。 */
export function metricMonths(userId: number | null = null): string[] {
  const ownerId = userId ?? 1;
  const rows = renewalDb
    .prepare(
      'SELECT DISTINCT stat_month AS month FROM renewal_metric_fact WHERE owner_id = ?' +
        " AND stat_month IS NOT NULL AND stat_month <> '' ORDER BY stat_month DESC",
    )
    .all(ownerId) as Array<{ month: string }>;
  return rows.map((row) => row.month);
}

function syncMap(ownerId: number): Map<string, SyncRow> {
  const rows = renewalDb
    .prepare(
      'SELECT report_code, status, rows, message, missing, fetched_at FROM renewal_metric_sync WHERE owner_id = ?',
    )
    .all(ownerId) as SyncRow[];
  return new Map(rows.map((row) => [row.report_code, row]));
}

function primaryOrderOf(primary: string[] | undefined, label: string): number {
  if (!primary) return 999;
  for (let i = 0; i < primary.length; i += 1) {
    if (label.includes(primary[i])) return i;
  }
  return 999;
}

export function getMetricBoard(userId: number | null = null, requested: string | null = null): MetricBoard {
  const ownerId = userId ?? 1;
  const months = metricMonths(ownerId);
  const month = requested && months.includes(requested) ? requested : (months[0] ?? null);
  const sync = syncMap(ownerId);

  const facts =
    month === null
      ? []
      : (renewalDb
          .prepare(
            'SELECT report_code, metric_key, metric_label, unit, value, rows FROM renewal_metric_fact' +
              ' WHERE owner_id = ? AND stat_month = ? ORDER BY id',
          )
          .all(ownerId, month) as FactRow[]);

  const byReport = new Map<string, FactRow[]>();
  for (const fact of facts) {
    const list = byReport.get(fact.report_code) ?? [];
    list.push(fact);
    byReport.set(fact.report_code, list);
  }

  let ready = 0;
  const groups: MetricGroupView[] = METRIC_GROUPS.map((group) => {
    const reports: MetricReportView[] = ALL_METRIC_REPORTS.filter((def) => def.group === group.key).map((def) => {
      const rows = byReport.get(def.code) ?? [];
      const state = sync.get(def.code);
      const metrics: MetricValueView[] = rows
        .map((row) => ({
          key: row.metric_key,
          label: row.metric_label || row.metric_key,
          unit: (row.unit as MetricUnit | null) ?? 'number',
          value: Number(row.value ?? 0),
          rows: Number(row.rows ?? 0),
          primary: primaryOrderOf(def.primary, row.metric_label || '') < 999,
        }))
        .sort((a, b) => {
          const ai = primaryOrderOf(def.primary, a.label);
          const bi = primaryOrderOf(def.primary, b.label);
          if (ai !== bi) return ai - bi;
          return 0;
        });
      if (metrics.length > 0) ready += 1;
      let missing: string[] = [];
      if (state?.missing) {
        try {
          const parsed = JSON.parse(state.missing) as unknown;
          if (Array.isArray(parsed)) missing = parsed.filter((item): item is string => typeof item === 'string');
        } catch {
          missing = [];
        }
      }
      return {
        code: def.code,
        title: def.title,
        group: def.group,
        source: def.source,
        note: def.note ?? '',
        status: (state?.status as MetricReportView['status'] | undefined) ?? 'pending',
        message: state?.message ?? '',
        fetchedAt: state?.fetched_at ?? null,
        rows: Number(state?.rows ?? 0),
        metrics,
        // 只把「这次没数据」的缺口列出来：有数时 missing 里那堆 ID 列只会吵人
        missing: metrics.length === 0 ? missing : missing.slice(0, 0),
      };
    });
    return { key: group.key, label: group.label, title: group.title, hint: group.hint, reports };
  });

  return { months, month, groups, coverage: { ready, total: ALL_METRIC_REPORTS.length } };
}
