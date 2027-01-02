import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';

/**
 * BI「现金流 / 组织现金流月报」。
 * 这是月级的新签/续费资金与目标，不是银行流水，也没有逐日净额；
 * 与财务确认营业收入、个人合同业绩分开存，避免跨口径混算。
 */
export const OPS_CASHFLOW_REPORT = 'cashflowOrgViewMon';

export interface OpsCashflowMonth {
  month: string;
  /** funds_amount_new：新签资金 */
  newAmount: number;
  /** funds_amount_re：续费资金 */
  renewalAmount: number;
  /** funds_amount_real：现金流实际（源表新签 + 续费） */
  totalAmount: number;
  /** target_value：现金流月度目标 */
  targetAmount: number;
}

export interface OpsCashflowLive {
  rows: OpsCashflowMonth[];
  fetchedAt: string | null;
}

/** 现金流趋势外推：只用月级实际值做线性趋势，不含目标与合同口径。 */
export interface OpsCashflowForecastPoint {
  month: string;
  /** 预测的现金流实际（新签 + 续费） */
  totalAmount: number;
  /** 残差 1σ 置信区间下沿，不低于 0 */
  low: number;
  /** 残差 1σ 置信区间上沿 */
  high: number;
}

export interface OpsCashflowForecast {
  /** insufficient = 月份不足 3 个，不做外推；linear = 最小二乘线性趋势 */
  method: 'insufficient' | 'linear';
  /** 参与拟合的历史月份（最多近 12 个月） */
  basisMonths: string[];
  /** 斜率：每月平均变化额，元 */
  slope: number;
  points: OpsCashflowForecastPoint[];
  note: string;
}

function addMonths(month: string, delta: number): string {
  const [year, mon] = month.split('-').map(Number);
  const total = year * 12 + (mon - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMon = (total % 12) + 1;
  return String(nextYear).padStart(4, '0') + '-' + String(nextMon).padStart(2, '0');
}

/**
 * 用最近最多 12 个月的实际现金流做最小二乘线性外推，给出未来 monthsAhead 个月的预测与 ±1σ 区间。
 * 只读已落库的月级实际值；月份不足 3 个时明确返回 insufficient，不外推、不补 0。
 */
export function forecastCashflow(rows: OpsCashflowMonth[], monthsAhead = 3): OpsCashflowForecast {
  const history = rows
    .filter((row) => Number.isFinite(row.totalAmount))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-12);
  const basisMonths = history.map((row) => row.month);
  if (history.length < 3) {
    return {
      method: 'insufficient',
      basisMonths,
      slope: 0,
      points: [],
      note: '至少需要 3 个月的实际现金流才能做趋势外推，当前数据不足，不做预测。',
    };
  }
  const n = history.length;
  const values = history.map((row) => row.totalAmount);
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i++) {
    numerator += (i - meanX) * (values[i] - meanY);
    denominator += (i - meanX) * (i - meanX);
  }
  const slope = denominator === 0 ? 0 : numerator / denominator;
  const intercept = meanY - slope * meanX;
  const residuals = values.map((value, i) => value - (intercept + slope * i));
  const sigma = Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0) / n);
  const lastMonth = history[n - 1].month;
  const points: OpsCashflowForecastPoint[] = [];
  for (let step = 1; step <= monthsAhead; step++) {
    const x = n - 1 + step;
    const predicted = intercept + slope * x;
    points.push({
      month: addMonths(lastMonth, step),
      totalAmount: round2(Math.max(0, predicted)),
      low: round2(Math.max(0, predicted - sigma)),
      high: round2(Math.max(0, predicted + sigma)),
    });
  }
  return {
    method: 'linear',
    basisMonths,
    slope: round2(slope),
    points,
    note:
      '按最近 ' +
      n +
      ' 个月实际现金流（新签 + 续费资金）做最小二乘线性外推，区间为残差 ±1σ；仅供参考，不替代目标与预算。',
  };
}

type Fetcher = (
  session: BiSession,
  reportCode: string,
  select: Record<string, unknown>,
  orderBy: object[],
) => Promise<Array<Record<string, unknown>>>;

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : String(value).trim();
function numberValue(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(text(value).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}
function monthOf(value: unknown): string | null {
  const raw = text(value).replace(/\D/g, '');
  if (!/^\d{6}$/.test(raw)) return null;
  const month = Number(raw.slice(4, 6));
  return month >= 1 && month <= 12 ? raw.slice(0, 4) + '-' + raw.slice(4, 6) : null;
}

/** 映射现金流月报。同月多校区行相加，保留新签、续费、实际、目标；非法月份丢弃。 */
export function mapCashflowRows(rawRows: Array<Record<string, unknown>>): OpsCashflowMonth[] {
  const byMonth = new Map<string, OpsCashflowMonth>();
  for (const raw of rawRows) {
    const month = monthOf(raw.sum_month);
    if (!month) continue;
    const current = byMonth.get(month) ?? { month, newAmount: 0, renewalAmount: 0, totalAmount: 0, targetAmount: 0 };
    current.newAmount += numberValue(raw.funds_amount_new);
    current.renewalAmount += numberValue(raw.funds_amount_re);
    current.totalAmount += numberValue(raw.funds_amount_real);
    current.targetAmount += numberValue(raw.target_value);
    byMonth.set(month, current);
  }
  return [...byMonth.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((row) => ({
      month: row.month,
      newAmount: round2(row.newAmount),
      renewalAmount: round2(row.renewalAmount),
      totalAmount: round2(row.totalAmount),
      targetAmount: round2(row.targetAmount),
    }));
}

/** 读取已落库的月度现金流快照；无数据时返回空数组，不拿其他报表兜底。 */
export function getOpsCashflow(ownerId = 1): OpsCashflowLive {
  const rows = renewalDb
    .prepare(
      `
    SELECT stat_month, new_amount, renewal_amount, total_amount, target_amount, fetched_at
    FROM renewal_ops_cashflow_month WHERE owner_id = ? ORDER BY stat_month
  `,
    )
    .all(ownerId) as Array<Record<string, unknown>>;
  return {
    rows: rows.map((row) => ({
      month: String(row.stat_month),
      newAmount: round2(numberValue(row.new_amount)),
      renewalAmount: round2(numberValue(row.renewal_amount)),
      totalAmount: round2(numberValue(row.total_amount)),
      targetAmount: round2(numberValue(row.target_amount)),
    })),
    fetchedAt: rows.reduce<string | null>(
      (latest, row) =>
        row.fetched_at && (!latest || String(row.fetched_at) > latest) ? String(row.fetched_at) : latest,
      null,
    ),
  };
}

/**
 * 拉取当前组织的完整月现金流快照并整体替换。
 * 请求失败会在写库前抛出，旧快照保留；成功但返回空行时也不动旧表（防止报表口径切换或权限变化把快照清空），返回 empty 由调用方标「跳过」。
 */
export async function syncOpsCashflow(
  session: BiSession,
  fetcher: Fetcher = fetchReportRows,
  ownerId = 1,
): Promise<{ status: 'succeeded' | 'empty'; rows: number; fetchedAt: string }> {
  const raw = await fetcher(session, OPS_CASHFLOW_REPORT, { org_id: [session.orgId] }, []);
  const rows = mapCashflowRows(raw);
  const fetchedAt = new Date().toISOString();
  if (rows.length === 0) return { status: 'empty', rows: 0, fetchedAt };
  const save = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_ops_cashflow_month WHERE owner_id = ?').run(ownerId);
    const insert = renewalDb.prepare(`
      INSERT INTO renewal_ops_cashflow_month
      (owner_id, stat_month, new_amount, renewal_amount, total_amount, target_amount, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows) {
      insert.run(ownerId, row.month, row.newAmount, row.renewalAmount, row.totalAmount, row.targetAmount, fetchedAt);
    }
  });
  save();
  return { status: 'succeeded', rows: rows.length, fetchedAt };
}
