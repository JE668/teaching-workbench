import { api } from '../api/client';

/**
 * 教学服务 3S 指标。
 *
 * 数据来自后端「指标事实表」：BI 七张报表 + 教学平台四次提取，都按月存成一格一格的数。
 * 页面只读本地库，BI 会话过期不影响查看，只影响「同步」。
 */

export type MetricUnit = 'pct' | 'money' | 'hours' | 'count' | 'number';

export type MetricSyncStatus = 'succeeded' | 'empty' | 'auth_expired' | 'failed' | 'pending';

export interface MetricValue {
  key: string;
  label: string;
  unit: MetricUnit;
  value: number;
  /** 这列由几行汇总而来（率类取平均 / 分子合计除分母合计） */
  rows: number;
  primary: boolean;
}

export interface MetricReport {
  code: string;
  title: string;
  group: 'subject' | 'service' | 'study';
  source: 'bi' | 'teaching';
  note: string;
  status: MetricSyncStatus;
  message: string;
  fetchedAt: string | null;
  rows: number;
  metrics: MetricValue[];
  missing: string[];
}

export interface MetricGroup {
  key: 'subject' | 'service' | 'study';
  label: string;
  title: string;
  hint: string;
  reports: MetricReport[];
}

export interface MetricBoard {
  months: string[];
  month: string | null;
  groups: MetricGroup[];
  coverage: { ready: number; total: number };
}

export interface MetricSyncOutcome {
  code: string;
  title: string;
  status: 'succeeded' | 'empty' | 'auth_expired' | 'failed';
  rows: number;
  months: string[];
  facts: number;
  /** 原始行落库行数（renewal_metric_raw） */
  rawRows?: number;
  message: string;
}

export interface MetricSyncResponse {
  months: string[];
  results?: MetricSyncOutcome[];
  board?: MetricBoard;
  error?: string;
  code?: string;
}

export async function fetchMetricBoard(month?: string | null): Promise<MetricBoard> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  const res = await api.get<{ board: MetricBoard }>('/operations/metrics' + query);
  return res.board;
}

/** 同步最近 N 个月 × 全部 BI 报表。BI 过期时抛错（带后端的中文提示）。 */
export async function syncMetrics(monthCount = 6): Promise<MetricSyncResponse> {
  return api.post<MetricSyncResponse>('/operations/metrics/sync', { monthCount });
}

export interface TeachingBatch {
  batchId: number;
  modelType: string;
  dept: string;
  startDate: string;
  endDate: string;
  rows: number;
  createdAt: string;
}

export async function fetchTeachingBatches(): Promise<TeachingBatch[]> {
  const res = await api.get<{ batches?: TeachingBatch[] }>('/teaching-data/batches');
  return Array.isArray(res.batches) ? res.batches : [];
}

export interface TeachingColumn {
  key: string;
  label: string;
}

export interface TeachingRows {
  batch: TeachingBatch;
  rows: Array<Record<string, unknown>>;
  total: number;
  columns: TeachingColumn[];
}

/** 某次提取落库的明细行（点「明细」才拉，不随页面一起加载） */
export async function fetchTeachingRows(batchId: number, limit = 500): Promise<TeachingRows> {
  return api.get<TeachingRows>('/teaching-data/batches/' + batchId + '/rows?limit=' + limit);
}

export interface MetricRaw {
  code: string;
  title: string;
  month: string;
  rows: number;
  truncated: boolean;
  fetchedAt: string;
  payload: Array<Record<string, unknown>>;
}

/** BI 原始行：某张报表某个月 BI 原样返回的行，用来回答「这个数怎么算出来的」 */
export async function fetchMetricRaw(code: string, month?: string | null): Promise<MetricRaw> {
  const query = month ? '&month=' + encodeURIComponent(month) : '';
  return api.get<MetricRaw>('/operations/metrics/raw?code=' + encodeURIComponent(code) + query);
}

/** 值的显示：率带 %、钱按万、课时带 h、其余整数/两位小数 */
export function formatMetric(value: number, unit: MetricUnit): string {
  if (!Number.isFinite(value)) return '—';
  if (unit === 'pct') return (Math.round(value * 100) / 100).toFixed(2) + '%';
  if (unit === 'money') {
    if (Math.abs(value) >= 10000) return (value / 10000).toFixed(2) + ' 万';
    return value.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  }
  if (unit === 'hours') return (Math.round(value * 100) / 100).toLocaleString('zh-CN') + ' h';
  if (unit === 'count') return (Math.round(value * 100) / 100).toLocaleString('zh-CN');
  return Math.round(value * 100) / 100 === Math.round(value)
    ? String(Math.round(value))
    : (Math.round(value * 100) / 100).toFixed(2);
}

/** 报表状态 → 页面芯片文案与色调 */
export function describeMetricStatus(report: MetricReport): { text: string; tone: 'ok' | 'idle' | 'warn' | 'bad' } {
  if (report.metrics.length > 0) {
    return { text: report.source === 'teaching' ? '已入库' : '已同步', tone: 'ok' };
  }
  if (report.status === 'pending') return { text: '还没同步', tone: 'idle' };
  if (report.status === 'empty') return { text: '这张表没数据', tone: 'warn' };
  if (report.status === 'auth_expired') return { text: 'BI 授权过期', tone: 'bad' };
  if (report.status === 'failed') return { text: '同步失败', tone: 'bad' };
  return { text: '这个月没数', tone: 'idle' };
}
