import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';

/**
 * BI「财务类 / 营业收入」日表。
 * 与 /operations/income 的月度快照分开存：它是财务确认口径，不是银行到账流水，
 * 更不是现金流净额。实收资金、历史冲销、实际/优惠营收均保留源表原值。
 */
export const OPS_DAILY_INCOME_REPORT = 'rptXhIncomeCampusDay';

export interface OpsDailyIncomePoint {
  date: string;
  /** total_real_amount：实收资金（未扣历史冲销） */
  cashReceived: number;
  /** total_real_wash_amount：实收历史冲销（源表通常为负数） */
  cashReversal: number;
  /** total_real_total_amount = cashReceived - cashReversal */
  actualIncome: number;
  /** total_promotion_amount：优惠资金（未扣优惠历史冲销） */
  discountReceived: number;
  /** total_promotion_wash_amount：优惠历史冲销 */
  discountReversal: number;
  /** total_promotion_total_amount：优惠营收总额 */
  promotionIncome: number;
  /** total_income：实际营收总额 + 优惠营收总额 */
  totalIncome: number;
}

export interface OpsDailyIncomeLive {
  month: string | null;
  rows: OpsDailyIncomePoint[];
  fetchedAt: string | null;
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
function dateOf(value: unknown): string | null {
  const raw = text(value).replace(/\D/g, '');
  if (!/^\d{8}$/.test(raw)) return null;
  const month = Number(raw.slice(4, 6));
  const day = Number(raw.slice(6, 8));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31
    ? raw.slice(0, 4) + '-' + raw.slice(4, 6) + '-' + raw.slice(6, 8)
    : null;
}

/** 逐日财务字段映射。同一天多行时相加，非所选月或非法日期直接丢弃。 */
export function mapDailyIncomeRows(rawRows: Array<Record<string, unknown>>, month: string): OpsDailyIncomePoint[] {
  const byDate = new Map<string, OpsDailyIncomePoint>();
  for (const raw of rawRows) {
    const date = dateOf(raw.dt);
    if (!date || date.slice(0, 7) !== month) continue;
    const current = byDate.get(date) ?? {
      date,
      cashReceived: 0,
      cashReversal: 0,
      actualIncome: 0,
      discountReceived: 0,
      discountReversal: 0,
      promotionIncome: 0,
      totalIncome: 0,
    };
    current.cashReceived += numberValue(raw.total_real_amount);
    current.cashReversal += numberValue(raw.total_real_wash_amount);
    current.actualIncome += numberValue(raw.total_real_total_amount);
    current.discountReceived += numberValue(raw.total_promotion_amount);
    current.discountReversal += numberValue(raw.total_promotion_wash_amount);
    current.promotionIncome += numberValue(raw.total_promotion_total_amount);
    current.totalIncome += numberValue(raw.total_income);
    byDate.set(date, current);
  }
  return [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((row) => ({
      date: row.date,
      cashReceived: round2(row.cashReceived),
      cashReversal: round2(row.cashReversal),
      actualIncome: round2(row.actualIncome),
      discountReceived: round2(row.discountReceived),
      discountReversal: round2(row.discountReversal),
      promotionIncome: round2(row.promotionIncome),
      totalIncome: round2(row.totalIncome),
    }));
}

/** 读取某月财务日表快照；不传月份时使用库里最新有数据的月份。 */
export function getOpsDailyIncome(month?: string | null, ownerId = 1): OpsDailyIncomeLive {
  const targetMonth =
    month ??
    (
      renewalDb
        .prepare('SELECT stat_month FROM renewal_ops_daily_income WHERE owner_id = ? ORDER BY stat_date DESC LIMIT 1')
        .get(ownerId) as { stat_month: string } | undefined
    )?.stat_month ??
    null;
  if (!targetMonth) return { month: null, rows: [], fetchedAt: null };
  const rows = renewalDb
    .prepare(
      `
    SELECT stat_date, cash_received, cash_reversal, actual_income, discount_received, discount_reversal, promotion_income, total_income, fetched_at
    FROM renewal_ops_daily_income WHERE owner_id = ? AND stat_month = ? ORDER BY stat_date
  `,
    )
    .all(ownerId, targetMonth) as Array<Record<string, unknown>>;
  return {
    month: targetMonth,
    rows: rows.map((row) => ({
      date: String(row.stat_date),
      cashReceived: round2(numberValue(row.cash_received)),
      cashReversal: round2(numberValue(row.cash_reversal)),
      actualIncome: round2(numberValue(row.actual_income)),
      discountReceived: round2(numberValue(row.discount_received)),
      discountReversal: round2(numberValue(row.discount_reversal)),
      promotionIncome: round2(numberValue(row.promotion_income)),
      totalIncome: round2(numberValue(row.total_income)),
    })),
    fetchedAt: rows.reduce<string | null>(
      (latest, row) =>
        row.fetched_at && (!latest || String(row.fetched_at) > latest) ? String(row.fetched_at) : latest,
      null,
    ),
  };
}

/**
 * 拉取所选月的财务日营业收入并替换该月快照。
 * 请求失败会在写库前抛出，上个月/该月原快照保留；返回空行则如实清空该月，不用旧数字冒充本次快照。
 */
export async function syncOpsDailyIncome(
  month: string,
  session: BiSession,
  fetcher: Fetcher = fetchReportRows,
  ownerId = 1,
): Promise<{ rows: number; fetchedAt: string }> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月份格式应为 YYYY-MM');
  const compact = month.replace('-', '');
  const filter = {
    org_id: [session.orgId],
    branch_tag_id0: ['ALL_ID'],
    branch_tag_id_list: ['ALL_ID'],
    grade_id0: ['ALL_ID'],
    grade_id_list: ['ALL_ID'],
    dt_f: [compact + '01'],
    dt_t: [compact + '31'],
  };
  const raw = await fetcher(session, OPS_DAILY_INCOME_REPORT, filter, [
    { key: 'dt', asc: true },
    { key: 'org_order', asc: true },
  ]);
  const rows = mapDailyIncomeRows(raw, month);
  const fetchedAt = new Date().toISOString();
  const save = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_ops_daily_income WHERE owner_id = ? AND stat_month = ?').run(ownerId, month);
    const insert = renewalDb.prepare(`
      INSERT INTO renewal_ops_daily_income
      (owner_id, stat_date, stat_month, cash_received, cash_reversal, actual_income, discount_received, discount_reversal, promotion_income, total_income, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows) {
      insert.run(
        ownerId,
        row.date,
        month,
        row.cashReceived,
        row.cashReversal,
        row.actualIncome,
        row.discountReceived,
        row.discountReversal,
        row.promotionIncome,
        row.totalIncome,
        fetchedAt,
      );
    }
  });
  save();
  return { rows: rows.length, fetchedAt };
}
