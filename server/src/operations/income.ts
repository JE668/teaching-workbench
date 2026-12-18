import { renewalDb } from '../renewal/db.js';

/** BI「财务类 / 营业收入」月度报表。字段标签来自已落库的报表结构。 */
export const INCOME_REPORT = 'rptXhIncomeCampusMon';

export interface IncomePart {
  key: string;
  label: string;
  /** BI 小计。 */
  total: number;
  /** 实际营收总额；该产品未提供分子时为空，不拿 0 冒充。 */
  actual: number | null;
  /** 优惠营收总额；同上。 */
  promotion: number | null;
  share: number | null;
}

export interface IncomeComparison {
  month: string;
  value: number;
  /** 同比百分比；基期为零或缺失时为空。 */
  growth: number | null;
}

export interface OperatingIncome {
  month: string;
  months: string[];
  title: string;
  total: number;
  actualTotal: number | null;
  promotionTotal: number | null;
  byProduct: IncomePart[];
  /** 产品小计之外、归入营业收入合计的项目；用于把明细与合计对上账。 */
  otherAdjustments: Array<{ key: string; label: string; value: number }>;
  yoy: IncomeComparison | null;
  fetchedAt: string | null;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function fact(month: string, key: string): number | null {
  const row = renewalDb.prepare(
    "SELECT value FROM renewal_metric_fact WHERE report_code = ? AND stat_month = ? AND metric_key = ? AND dim_type = 'total' AND dim_value = ''",
  ).get(INCOME_REPORT, month, key) as { value: unknown } | undefined;
  if (!row || row.value === null || row.value === undefined || row.value === '') return null;
  const value = Number(row.value);
  return Number.isFinite(value) ? value : null;
}

function subtractIfKnown(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : round2((a ?? 0) - (b ?? 0));
}

/**
 * 个别产品的 BI 列名与合计列不同；仍守住「实际 + 优惠 = 小计」。
 * 缺失的组成返回 null，不用 0 填补。
 */
function product(month: string, key: string, label: string, prefix: string, total: number): IncomePart {
  const actualRaw = fact(month, prefix + '_real_amount');
  const actualWash = fact(month, prefix + '_real_wash_amount');
  const promoRaw = fact(month, prefix + '_promotion_amount');
  const promoWash = fact(month, prefix + '_promotion_wash_amount');
  const actual = subtractIfKnown(actualRaw, actualWash);
  const promotion = subtractIfKnown(promoRaw, promoWash);
  return { key, label, total: round2(total), actual, promotion, share: null };
}

export function listOperatingIncomeMonths(): string[] {
  const rows = renewalDb.prepare(
    "SELECT DISTINCT stat_month AS month FROM renewal_metric_fact WHERE report_code = ? AND dim_type = 'total' AND metric_key = 'total_income' AND stat_month LIKE '____-__' ORDER BY stat_month DESC",
  ).all(INCOME_REPORT) as Array<{ month: string }>;
  return rows.map(row => row.month);
}

/** 读取指定月份的财务确认收入；月份不存在返回 null（路由据此回 404）。 */
export function getOperatingIncome(requestedMonth: string): OperatingIncome | null {
  const months = listOperatingIncomeMonths();
  if (!months.includes(requestedMonth)) return null;

  const totalRaw = fact(requestedMonth, 'total_income');
  if (totalRaw === null) return null;
  const total = round2(totalRaw);

  const actualDirect = fact(requestedMonth, 'total_real_total_amount');
  const actualTotal = actualDirect !== null
    ? round2(actualDirect)
    : subtractIfKnown(fact(requestedMonth, 'total_real_amount'), fact(requestedMonth, 'total_real_wash_amount'));
  const promoDirect = fact(requestedMonth, 'total_promotion_total_amount');
  const promotionTotal = promoDirect !== null
    ? round2(promoDirect)
    : subtractIfKnown(fact(requestedMonth, 'total_promotion_amount'), fact(requestedMonth, 'total_promotion_wash_amount'));

  const definitions: Array<[string, string, string]> = [
    ['one_on_one', '1对1', 'one_on_one'],
    ['otm_class', '1对多', 'otm_class'],
    ['small_class', '小班', 'small_class'],
    ['others', '其他', 'others'],
  ];
  const byProduct = definitions
    .map(([key, label, prefix]) => ({ key, label, prefix, value: fact(requestedMonth, prefix + '_income_total') }))
    .filter((item): item is { key: string; label: string; prefix: string; value: number } => item.value !== null)
    .map(item => {
      const part = product(requestedMonth, item.key, item.label, item.prefix, item.value);
      return { ...part, share: total === 0 ? null : Math.round((part.total / total) * 10000) / 100 };
    });

  const productTotal = round2(byProduct.reduce((sum, row) => sum + row.total, 0));
  const normal = fact(requestedMonth, 'is_normal_income_total');
  const otherAdjustments: OperatingIncome['otherAdjustments'] = [];
  if (normal !== null && Math.abs(normal) > 0.004) {
    otherAdjustments.push({ key: 'is_normal', label: '划归收入', value: round2(normal) });
  }
  // 小计与四项产品之差如果不是划归收入，也明确列出来，不用暗中的残差。
  const residual = round2(total - productTotal - otherAdjustments.reduce((sum, row) => sum + row.value, 0));
  if (Math.abs(residual) > 0.004) {
    otherAdjustments.push({ key: 'other_adjustments', label: '其他调整', value: residual });
  }

  const [year, mon] = requestedMonth.split('-').map(Number);
  const baseMonth = String(year - 1).padStart(4, '0') + '-' + String(mon).padStart(2, '0');
  const base = fact(baseMonth, 'total_income');
  const yoy = base === null ? null : {
    month: baseMonth,
    value: round2(base),
    growth: base === 0 ? null : Math.round(((total - base) / Math.abs(base)) * 10000) / 100,
  };
  const fetched = renewalDb.prepare(
    'SELECT MAX(fetched_at) AS t FROM renewal_metric_fact WHERE report_code = ? AND stat_month = ? AND dim_type = ?',
  ).get(INCOME_REPORT, requestedMonth, 'total') as { t: string | null } | undefined;

  return {
    month: requestedMonth,
    months,
    title: '营业收入（财务月度）',
    total,
    actualTotal,
    promotionTotal,
    byProduct,
    otherAdjustments,
    yoy,
    fetchedAt: fetched?.t ? String(fetched.t) : null,
  };
}
