import { renewalDb } from './db.js';
import { perfProductLabel } from './analytics.js';

/** 退费趋势的一个月：金额都是正数；退费率 = 当月退费 / 当月现金流入 */
export interface RefundTrendPoint {
  month: string;
  gross: number;
  refund: number;
  refundRate: number | null;
  contracts: number;
}

/** 一个学管 / 产品在近几个月的退费走势；没有退费的月份补 0，折线不会断 */
export interface RefundTrendSeries {
  key: string;
  totalRefund: number;
  points: RefundTrendPoint[];
}

export interface RefundTrendOverview {
  months: string[];
  totals: RefundTrendPoint[];
  byManager: RefundTrendSeries[];
  byProduct: RefundTrendSeries[];
  centerName: string | null;
}

function monthKeyOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1);
}

function refundRateOf(refund: number, gross: number): number | null {
  return gross > 0 ? (refund / gross) * 100 : null;
}

/**
 * 退费时间趋势：同一账号、同一学习中心，最近 N 个月按学管 / 产品拆开。
 * 只读实时业绩快照；Excel 业绩表没有退费列，不能拿来凑趋势。
 * 退费金额取绝对值（Boss 有正有负，口径都按正数展示）。
 */
export function getRefundTrend(
  reportId: number,
  userId: number,
  options: { months?: number } = {},
): RefundTrendOverview {
  const report = renewalDb.prepare(
    'SELECT stat_month, center_name FROM renewal_report WHERE id = ? AND uploaded_by = ?',
  ).get(reportId, userId) as { stat_month: string | null; center_name: string | null } | undefined;
  if (!report) return { months: [], totals: [], byManager: [], byProduct: [], centerName: null };
  const center = (report.center_name ?? '').trim();
  const currentMonth = (report.stat_month ?? '').trim() || monthKeyOf(new Date());
  const limit = Math.max(2, Math.min(12, Math.floor(options.months ?? 6)));
  const centerSql = center === '' ? '' : " AND COALESCE(r.center_name, '') = ?";

  const monthRows = renewalDb.prepare(
    'SELECT DISTINCT COALESCE(p.stat_month, r.stat_month) AS month'
    + ' FROM renewal_live_perf p JOIN renewal_report r ON r.id = p.report_id'
    + ' WHERE r.uploaded_by = ? AND COALESCE(p.stat_month, r.stat_month) IS NOT NULL'
    + ' AND COALESCE(p.stat_month, r.stat_month) <= ?' + centerSql
    + ' ORDER BY month DESC LIMIT ?',
  ).all(...(center === '' ? [userId, currentMonth, limit] : [userId, currentMonth, center, limit])) as Array<{ month: string }>;
  const months = monthRows.map((row) => row.month).reverse();
  if (months.length === 0) {
    return { months: [], totals: [], byManager: [], byProduct: [], centerName: report.center_name ?? null };
  }

  const placeholders = months.map(() => '?').join(',');
  const rows = renewalDb.prepare(
    "SELECT COALESCE(p.stat_month, r.stat_month) AS month, COALESCE(p.person, '') AS person,"
    + " COALESCE(p.product_type, '') AS productType, COALESCE(p.refund_amount, 0) AS refundAmount,"
    + ' COALESCE(p.total_amount, 0) AS totalAmount'
    + ' FROM renewal_live_perf p JOIN renewal_report r ON r.id = p.report_id'
    + ' WHERE r.uploaded_by = ? AND COALESCE(p.stat_month, r.stat_month) IN (' + placeholders + ')' + centerSql,
  ).all(...(center === '' ? [userId, ...months] : [userId, ...months, center])) as Array<{
    month: string; person: string; productType: string; refundAmount: number; totalAmount: number;
  }>;

  type PointMap = Map<string, RefundTrendPoint>;
  const emptyPoint = (month: string): RefundTrendPoint => ({ month, gross: 0, refund: 0, refundRate: null, contracts: 0 });
  const monthMap = new Map<string, RefundTrendPoint>();
  for (const month of months) monthMap.set(month, emptyPoint(month));
  const managerMap = new Map<string, PointMap>();
  const productMap = new Map<string, PointMap>();
  const pointOf = (bucket: PointMap, month: string) => {
    let point = bucket.get(month);
    if (!point) {
      point = emptyPoint(month);
      bucket.set(month, point);
    }
    return point;
  };

  for (const row of rows) {
    const monthTotal = monthMap.get(row.month);
    if (!monthTotal) continue;
    const refund = Math.abs(Number(row.refundAmount) || 0);
    const gross = Math.round(((Number(row.totalAmount) || 0) + refund) * 100) / 100;
    const manager = row.person.trim() || '未标注学管';
    const product = perfProductLabel(row.productType);
    monthTotal.refund += refund;
    monthTotal.gross += gross;
    monthTotal.contracts += 1;
    const managerPoints = managerMap.get(manager) ?? new Map<string, RefundTrendPoint>();
    const managerPoint = pointOf(managerPoints, row.month);
    managerPoint.refund += refund;
    managerPoint.gross += gross;
    managerPoint.contracts += 1;
    managerMap.set(manager, managerPoints);
    const productPoints = productMap.get(product) ?? new Map<string, RefundTrendPoint>();
    const productPoint = pointOf(productPoints, row.month);
    productPoint.refund += refund;
    productPoint.gross += gross;
    productPoint.contracts += 1;
    productMap.set(product, productPoints);
  }

  const roundPoint = (point: RefundTrendPoint): RefundTrendPoint => {
    const refund = Math.round(point.refund * 100) / 100;
    const gross = Math.round(point.gross * 100) / 100;
    return { ...point, refund, gross, refundRate: refundRateOf(refund, gross) };
  };
  const toSeries = (map: Map<string, PointMap>): RefundTrendSeries[] =>
    [...map.entries()]
      .map(([key, points]) => {
        const ordered = months.map((month) => roundPoint(points.get(month) ?? emptyPoint(month)));
        return {
          key,
          totalRefund: Math.round(ordered.reduce((sum, point) => sum + point.refund, 0) * 100) / 100,
          points: ordered,
        };
      })
      // 全期没退过费的学管 / 产品不进图例，否则一条 0 线占满空间还看不出信息
      .filter((series) => series.totalRefund > 0.001)
      .sort((a, b) => b.totalRefund - a.totalRefund || a.key.localeCompare(b.key, 'zh-Hans-CN'));

  return {
    months,
    totals: months.map((month) => roundPoint(monthMap.get(month)!)),
    byManager: toSeries(managerMap),
    byProduct: toSeries(productMap),
    centerName: report.center_name ?? null,
  };
}
