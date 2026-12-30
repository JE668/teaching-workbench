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
  /** 财务确认的实际营收按校区拆分；原始成本月快照没有可解析校区行时为空。 */
  byCampus: IncomePart[];
  /** 个性化（1对1 + 1对多）/ 班课（小班）/ 其他；实际营收之和不平时由 adjustments 明示差额。 */
  byBusiness: IncomePart[];
  /** 产品/校区明细与财务总额之间的显式调整，不把差额吞进任一业务线。 */
  actualAdjustments: Array<{ key: string; label: string; value: number }>;
  /** 产品小计之外、归入营业收入合计的项目；用于把明细与合计对上账。 */
  otherAdjustments: Array<{ key: string; label: string; value: number }>;
  yoy: IncomeComparison | null;
  fetchedAt: string | null;
}

type RawIncome = Record<string, unknown>;

function rawNumber(row: RawIncome, key: string): number | null {
  const value = row[key];
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? round2(n) : null;
}

function rawPrefixActual(row: RawIncome, prefix: string): number | null {
  const real = rawNumber(row, prefix + '_real_amount');
  const wash = rawNumber(row, prefix + '_real_wash_amount');
  return real === null && wash === null ? null : round2((real ?? 0) - (wash ?? 0));
}

function incomeRawRows(month: string, ownerId = 1): RawIncome[] {
  const row = renewalDb
    .prepare(
      'SELECT payload FROM renewal_metric_raw WHERE owner_id = ? AND report_code = ? AND stat_month = ? ORDER BY fetched_at DESC, id DESC LIMIT 1',
    )
    .get(ownerId, INCOME_REPORT, month) as { payload: string } | undefined;
  if (!row) return [];
  try {
    const parsed: unknown = JSON.parse(row.payload);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    // 只接受带校区与总额的月度校区汇总行，避免把多粒度行重复相加。
    return rows.filter(
      (item): item is RawIncome =>
        !!item &&
        typeof item === 'object' &&
        !!String((item as RawIncome).campus_name ?? '').trim() &&
        rawNumber(item as RawIncome, 'total_income') !== null,
    );
  } catch {
    return [];
  }
}

function rawBusiness(
  rows: RawIncome[],
  key: string,
  label: string,
  prefixes: string[],
  total: number,
): IncomePart | null {
  const actuals = prefixes.map((prefix) => {
    const values = rows.map((row) => rawPrefixActual(row, prefix));
    return values.length > 0 && values.every((value) => value !== null)
      ? round2(values.reduce((sum, value) => sum + (value ?? 0), 0))
      : null;
  });
  const totals = prefixes
    .map((prefix) => {
      const values = rows.map((row) => rawNumber(row, prefix + '_income_total')).filter((v): v is number => v !== null);
      return values.length > 0 && values.length === rows.length
        ? round2(values.reduce((sum, value) => sum + value, 0))
        : null;
    })
    .filter((v): v is number => v !== null);
  if (actuals.every((value) => value === null) || totals.length === 0) return null;
  const actual = actuals.some((value) => value === null)
    ? null
    : round2(actuals.reduce<number>((sum, value) => sum + (value as number), 0));
  const subtotal = round2(totals.reduce((sum, value) => sum + value, 0));
  return {
    key,
    label,
    total: subtotal,
    actual,
    promotion: actual === null ? null : round2(subtotal - actual),
    share: total === 0 ? null : Math.round((subtotal / total) * 10000) / 100,
  };
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function fact(month: string, key: string, ownerId = 1): number | null {
  const row = renewalDb
    .prepare(
      "SELECT value FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ? AND metric_key = ? AND dim_type = 'total' AND dim_value = ''",
    )
    .get(ownerId, INCOME_REPORT, month, key) as { value: unknown } | undefined;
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
function product(month: string, key: string, label: string, prefix: string, total: number, ownerId = 1): IncomePart {
  const actualRaw = fact(month, prefix + '_real_amount', ownerId);
  const actualWash = fact(month, prefix + '_real_wash_amount', ownerId);
  const promoRaw = fact(month, prefix + '_promotion_amount', ownerId);
  const promoWash = fact(month, prefix + '_promotion_wash_amount', ownerId);
  const actual = subtractIfKnown(actualRaw, actualWash);
  const promotion = subtractIfKnown(promoRaw, promoWash);
  return { key, label, total: round2(total), actual, promotion, share: null };
}

export function listOperatingIncomeMonths(ownerId = 1): string[] {
  const rows = renewalDb
    .prepare(
      "SELECT DISTINCT stat_month AS month FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND dim_type = 'total' AND metric_key = 'total_income' AND stat_month LIKE '____-__' ORDER BY stat_month DESC",
    )
    .all(ownerId, INCOME_REPORT) as Array<{ month: string }>;
  return rows.map((row) => row.month);
}

/** 读取指定月份的财务确认收入；月份不存在返回 null（路由据此回 404）。 */
export function getOperatingIncome(requestedMonth: string, ownerId = 1): OperatingIncome | null {
  const f = (month: string, key: string) => fact(month, key, ownerId);
  const months = listOperatingIncomeMonths(ownerId);
  if (!months.includes(requestedMonth)) return null;

  const totalRaw = f(requestedMonth, 'total_income');
  if (totalRaw === null) return null;
  const total = round2(totalRaw);

  const actualDirect = f(requestedMonth, 'total_real_total_amount');
  const actualTotal =
    actualDirect !== null
      ? round2(actualDirect)
      : subtractIfKnown(f(requestedMonth, 'total_real_amount'), f(requestedMonth, 'total_real_wash_amount'));
  const promoDirect = f(requestedMonth, 'total_promotion_total_amount');
  const promotionTotal =
    promoDirect !== null
      ? round2(promoDirect)
      : subtractIfKnown(f(requestedMonth, 'total_promotion_amount'), f(requestedMonth, 'total_promotion_wash_amount'));

  const definitions: Array<[string, string, string]> = [
    ['one_on_one', '1对1', 'one_on_one'],
    ['otm_class', '1对多', 'otm_class'],
    ['small_class', '小班', 'small_class'],
    ['others', '其他', 'others'],
  ];
  const byProduct = definitions
    .map(([key, label, prefix]) => ({ key, label, prefix, value: f(requestedMonth, prefix + '_income_total') }))
    .filter((item): item is { key: string; label: string; prefix: string; value: number } => item.value !== null)
    .map((item) => {
      const part = product(requestedMonth, item.key, item.label, item.prefix, item.value, ownerId);
      return { ...part, share: total === 0 ? null : Math.round((part.total / total) * 10000) / 100 };
    });

  const productTotal = round2(byProduct.reduce((sum, row) => sum + row.total, 0));
  const normal = f(requestedMonth, 'is_normal_income_total');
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
  const base = f(baseMonth, 'total_income');
  const yoy =
    base === null
      ? null
      : {
          month: baseMonth,
          value: round2(base),
          growth: base === 0 ? null : Math.round(((total - base) / Math.abs(base)) * 10000) / 100,
        };
  const fetched = renewalDb
    .prepare(
      'SELECT MAX(fetched_at) AS t FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ? AND dim_type = ?',
    )
    .get(ownerId, INCOME_REPORT, requestedMonth, 'total') as { t: string | null } | undefined;

  const rawRows = incomeRawRows(requestedMonth, ownerId);
  const rawTotal =
    rawRows.length > 0 ? round2(rawRows.reduce((sum, row) => sum + (rawNumber(row, 'total_income') ?? 0), 0)) : null;
  const sumRaw = (fn: (row: RawIncome) => number | null): number | null => {
    const values = rawRows.map(fn);
    return values.length > 0 && values.every((value) => value !== null)
      ? round2(values.reduce((sum, value) => sum + (value ?? 0), 0))
      : null;
  };
  const rawActualTotal =
    rawRows.length > 0
      ? rawRows.every((row) => rawNumber(row, 'total_real_total_amount') !== null)
        ? sumRaw((row) => rawNumber(row, 'total_real_total_amount'))
        : sumRaw((row) => rawPrefixActual(row, 'total'))
      : null;
  const byBusiness =
    rawRows.length > 0 && rawTotal !== null
      ? [
          rawBusiness(rawRows, 'personalized', '个性化', ['one_on_one', 'otm_class'], rawTotal),
          rawBusiness(rawRows, 'class', '班课', ['small_class'], rawTotal),
          rawBusiness(rawRows, 'other', '其他', ['others'], rawTotal),
        ].filter((row): row is IncomePart => row !== null)
      : [
          ...(() => {
            const find = (key: string) => byProduct.find((row) => row.key === key);
            const sumPart = (key: string, label: string, parts: Array<IncomePart | undefined>): IncomePart | null => {
              const known = parts.filter((part): part is IncomePart => !!part);
              if (known.length === 0) return null;
              const total = round2(known.reduce((sum, part) => sum + part.total, 0));
              const actual = known.some((part) => part.actual === null)
                ? null
                : round2(known.reduce((sum, part) => sum + (part.actual ?? 0), 0));
              return {
                key,
                label,
                total,
                actual,
                promotion: actual === null ? null : round2(total - actual),
                share:
                  total === 0
                    ? null
                    : Math.round((total / round2(byProduct.reduce((s, p) => s + p.total, 0))) * 10000) / 100,
              };
            };
            return [
              sumPart('personalized', '个性化', [find('one_on_one'), find('otm_class')]),
              sumPart('class', '班课', [find('small_class')]),
              sumPart('other', '其他', [find('others')]),
            ].filter((part): part is IncomePart => part !== null);
          })(),
        ];
  let byCampus: IncomePart[] = [];
  if (rawRows.length > 0 && rawActualTotal !== null) {
    const grouped = new Map<string, RawIncome[]>();
    for (const row of rawRows) {
      const campus = String(row.campus_name).trim();
      grouped.set(campus, [...(grouped.get(campus) ?? []), row]);
    }
    byCampus = [...grouped.entries()]
      .map(([campus, rows]) => {
        const subtotal = round2(rows.reduce((sum, row) => sum + (rawNumber(row, 'total_income') ?? 0), 0));
        const actual = rows.every((row) => rawNumber(row, 'total_real_total_amount') !== null)
          ? round2(rows.reduce((sum, row) => sum + (rawNumber(row, 'total_real_total_amount') ?? 0), 0))
          : round2(rows.reduce((sum, row) => sum + (rawPrefixActual(row, 'total') ?? 0), 0));
        const promotion = rows.every((row) => rawNumber(row, 'total_promotion_total_amount') !== null)
          ? round2(rows.reduce((sum, row) => sum + (rawNumber(row, 'total_promotion_total_amount') ?? 0), 0))
          : round2(subtotal - actual);
        return {
          key: campus,
          label: campus,
          total: subtotal,
          actual,
          promotion,
          share: total === 0 ? null : Math.round((subtotal / total) * 10000) / 100,
        };
      })
      .sort((a, b) => b.total - a.total);
  }
  const businessActual = byBusiness.every((part) => part.actual !== null)
    ? round2(byBusiness.reduce((sum, part) => sum + (part.actual ?? 0), 0))
    : null;
  const actualAdjustments: OperatingIncome['actualAdjustments'] = [];
  if (businessActual !== null && actualTotal !== null && Math.abs(round2(actualTotal - businessActual)) > 0.004) {
    actualAdjustments.push({
      key: 'business_adjustment',
      label: '业务线外调整（如划归收入）',
      value: round2(actualTotal - businessActual),
    });
  }

  return {
    month: requestedMonth,
    months,
    title: '营业收入（财务月度）',
    total,
    actualTotal,
    promotionTotal,
    byProduct,
    byCampus,
    byBusiness,
    actualAdjustments,
    otherAdjustments,
    yoy,
    fetchedAt: fetched?.t ? String(fetched.t) : null,
  };
}
