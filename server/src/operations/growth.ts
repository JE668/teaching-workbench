import { renewalDb } from '../renewal/db.js';
import { listReports } from '../renewal/renewalService.js';
import { getBiDepartmentContext } from '../renewal/analytics.js';
import { departmentOf } from '../renewal/personDepartment.js';

/**
 * 增长归因：本月业绩（新签 / 续费 / 退费）按部门、产品线、学管、校区拆开，
 * 回答「这个月的业绩增长来自哪里」。
 *
 * 口径提醒（前端文案同源）：
 * - 业绩 = BOSS 实时业绩快照（合同口径），不等于财务确认营业收入，也不等于实际到账；
 * - 退费按绝对值计入，净额 = 新签 + 续费 − 退费；
 * - 部门归属与现金流看板共用 getBiDepartmentContext / departmentOf，人工调岗优先。
 */

export interface GrowthRow {
  key: string;
  /** 新签合同金额 */
  newAmount: number;
  /** 续费合同金额 */
  renewAmount: number;
  /** 退费合同金额（绝对值） */
  refundAmount: number;
  /** 净额 = 新签 + 续费 − 退费 */
  netAmount: number;
  /** 占本期净额的比例（0-1） */
  share: number;
  /** 上一月净额，用于环比；没有上月数据时为 null */
  prevNetAmount: number | null;
  /** 环比变化率（0.12 = +12%）；上月为空或为 0 时为 null */
  mom: number | null;
}

export interface GrowthMonthPoint {
  month: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  netAmount: number;
}

export interface GrowthAttribution {
  /** 统计月（YYYY-MM） */
  month: string;
  /** 可选的月份列表（升序） */
  months: string[];
  total: GrowthRow;
  byDepartment: GrowthRow[];
  byProduct: GrowthRow[];
  byManager: GrowthRow[];
  byCampus: GrowthRow[];
  /** 最近 12 个月的净额趋势 */
  trend: GrowthMonthPoint[];
  source: 'live' | 'none';
  syncedAt: string | null;
  generatedAt: string;
}

interface PerfAgg {
  key: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
}

function emptyAgg(key: string): PerfAgg {
  return { key, newAmount: 0, renewAmount: 0, refundAmount: 0 };
}

function addAmount(target: PerfAgg, newAmount: number, renewAmount: number, refundAmount: number): void {
  target.newAmount += newAmount;
  target.renewAmount += renewAmount;
  target.refundAmount += Math.abs(refundAmount);
}

function toRow(agg: PerfAgg, totalNet: number, prevNet: number | null): GrowthRow {
  const net = agg.newAmount + agg.renewAmount - agg.refundAmount;
  return {
    key: agg.key,
    newAmount: Math.round(agg.newAmount * 100) / 100,
    renewAmount: Math.round(agg.renewAmount * 100) / 100,
    refundAmount: Math.round(agg.refundAmount * 100) / 100,
    netAmount: Math.round(net * 100) / 100,
    share: totalNet > 0 ? Math.round((net / totalNet) * 10000) / 10000 : 0,
    prevNetAmount: prevNet === null ? null : Math.round(prevNet * 100) / 100,
    mom: prevNet !== null && prevNet !== 0 ? Math.round(((net - prevNet) / Math.abs(prevNet)) * 10000) / 10000 : null,
  };
}

function sortRows(rows: GrowthRow[]): GrowthRow[] {
  return [...rows].sort((a, b) => Math.abs(b.netAmount) - Math.abs(a.netAmount));
}

function monthKey(offsetMonths: number, base: string): string {
  const [y, m] = base.split('-').map(Number);
  const d = new Date(y, m - 1 + offsetMonths, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

/** 月份前一个月（跨年安全） */
function prevMonthOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

export function getGrowthAttribution(userId: number, requestedMonth?: string | null): GrowthAttribution {
  const month = requestedMonth && /^d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : '';
  const reports = listReports(userId);
  const reportId = reports[0]?.reportId ?? null;

  const base: GrowthAttribution = {
    month: month || new Date().toISOString().slice(0, 7),
    months: [],
    total: toRow(emptyAgg('合计'), 0, null),
    byDepartment: [],
    byProduct: [],
    byManager: [],
    byCampus: [],
    trend: [],
    source: 'none',
    syncedAt: null,
    generatedAt: new Date().toISOString(),
  };
  if (reportId === null) return base;

  const all = renewalDb
    .prepare(
      'SELECT person, student, campus, sign_staff, contract_type, product_type, new_amount, renew_amount, refund_amount, stat_month, fetched_at FROM renewal_live_perf WHERE report_id = ? ORDER BY source_row, id',
    )
    .all(reportId) as Array<Record<string, unknown>>;

  if (all.length === 0) return base;

  const monthsSet = new Set<string>();
  for (const r of all) {
    const m = String(r.stat_month ?? '').trim();
    if (/^d{4}-(0[1-9]|1[0-2])$/.test(m)) monthsSet.add(m);
  }
  const months = [...monthsSet].sort();
  const selectedMonth = month && monthsSet.has(month) ? month : (months[months.length - 1] ?? base.month);
  const prevMonth = prevMonthOf(selectedMonth);

  const ctx = getBiDepartmentContext(reportId, userId);

  const currentRows = all.filter((r) => String(r.stat_month ?? '').trim() === selectedMonth);
  const prevRows = all.filter((r) => String(r.stat_month ?? '').trim() === prevMonth);

  const aggOf = (rows: Array<Record<string, unknown>>, keyFn: (r: Record<string, unknown>) => string) => {
    const map = new Map<string, PerfAgg>();
    for (const r of rows) {
      const key = keyFn(r);
      let target = map.get(key);
      if (!target) {
        target = emptyAgg(key);
        map.set(key, target);
      }
      addAmount(target, Number(r.new_amount) || 0, Number(r.renew_amount) || 0, Number(r.refund_amount) || 0);
    }
    return map;
  };

  const sumNet = (map: Map<string, PerfAgg>) => {
    let n = 0;
    for (const a of map.values()) n += a.newAmount + a.renewAmount - a.refundAmount;
    return n;
  };

  const departmentKey = (r: Record<string, unknown>) =>
    departmentOf(String(r.person ?? '').trim() || '未标注业绩人员', ctx, String(r.contract_type ?? '')).department ||
    '未归属部门';
  const productKey = (r: Record<string, unknown>) => {
    const raw = String(r.product_type ?? '').trim();
    return raw || '未标注产品';
  };
  const managerKey = (r: Record<string, unknown>) => String(r.person ?? '').trim() || '未标注业绩人员';
  const campusKey = (r: Record<string, unknown>) => String(r.campus ?? '').trim() || '未标注校区';

  const build = (keyFn: (r: Record<string, unknown>) => string): GrowthRow[] => {
    const cur = aggOf(currentRows, keyFn);
    const prev = aggOf(prevRows, keyFn);
    const totalNet = sumNet(cur);
    const out: GrowthRow[] = [];
    for (const [key, agg] of cur) {
      out.push(toRow(agg, totalNet, prev.has(key) ? sumNet(new Map([[key, prev.get(key)!]])) : null));
    }
    return sortRows(out);
  };

  const totalCur = aggOf(currentRows, () => '合计');
  const totalPrev = aggOf(prevRows, () => '合计');
  const totalNet = sumNet(totalCur);
  const totalPrevNet = prevRows.length > 0 ? sumNet(totalPrev) : null;

  // 近 12 个月趋势
  const trendMap = new Map<string, GrowthMonthPoint>();
  for (const r of all) {
    const m = String(r.stat_month ?? '').trim();
    if (!/^d{4}-(0[1-9]|1[0-2])$/.test(m)) continue;
    let point = trendMap.get(m);
    if (!point) {
      point = { month: m, newAmount: 0, renewAmount: 0, refundAmount: 0, netAmount: 0 };
      trendMap.set(m, point);
    }
    point.newAmount += Number(r.new_amount) || 0;
    point.renewAmount += Number(r.renew_amount) || 0;
    point.refundAmount += Math.abs(Number(r.refund_amount) || 0);
  }
  const trend: GrowthMonthPoint[] = [...trendMap.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-12)
    .map((p) => ({
      month: p.month,
      newAmount: Math.round(p.newAmount * 100) / 100,
      renewAmount: Math.round(p.renewAmount * 100) / 100,
      refundAmount: Math.round(p.refundAmount * 100) / 100,
      netAmount: Math.round((p.newAmount + p.renewAmount - p.refundAmount) * 100) / 100,
    }));

  let syncedAt: string | null = null;
  for (const r of all) {
    const t = r.fetched_at ? String(r.fetched_at) : null;
    if (t && (!syncedAt || t > syncedAt)) syncedAt = t;
  }

  return {
    month: selectedMonth,
    months,
    total: toRow(totalCur.get('合计') ?? emptyAgg('合计'), totalNet, totalPrevNet),
    byDepartment: build(departmentKey),
    byProduct: build(productKey),
    byManager: build(managerKey),
    byCampus: build(campusKey),
    trend,
    source: 'live',
    syncedAt,
    generatedAt: new Date().toISOString(),
  };
}

// 保留给未来的跨月趋势扩展使用
export { monthKey };
