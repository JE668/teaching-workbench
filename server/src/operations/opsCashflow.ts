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
 * 请求失败会在写库前抛出，旧快照保留；成功但返回空行时如实清空。
 */
export async function syncOpsCashflow(
  session: BiSession,
  fetcher: Fetcher = fetchReportRows,
  ownerId = 1,
): Promise<{ rows: number; fetchedAt: string }> {
  const raw = await fetcher(session, OPS_CASHFLOW_REPORT, { org_id: [session.orgId] }, []);
  const rows = mapCashflowRows(raw);
  const fetchedAt = new Date().toISOString();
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
  return { rows: rows.length, fetchedAt };
}
