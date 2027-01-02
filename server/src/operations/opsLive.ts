import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';

/** BI「个人课消完成率(月)」：取产品类型明细，目标只覆盖 1对1；1对多单独保留为不计目标课时。 */
export const OPS_TARGET_REPORT = 'rptXhPersonConsumeFinishRateMon';
const TARGET_PRODUCT_TYPE = 'ONE_ON_ONE_COURSE';
const UNTARGETED_PRODUCT_TYPE = 'ONE_ON_MANY';
/** BI「学习中心课消(日)」：取产品、人员类型、用工类型均为 ALL_ID / TEACHER 的授课老师合计。 */
export const OPS_DAILY_REPORT = 'consumeCampusDay';

export interface OpsTargetMonth {
  month: string;
  /** 计入目标的 1对1 实际课消小时 */
  actualHours: number;
  targetHours: number;
  /** 源表原值：0.508 = 50.8%，不在这里重复换算成百分数 */
  finishPercent: number | null;
  /** 1对多实际课消；源表未对它设目标，不参与达成率，只用于和源表全产品汇总对账 */
  oneOnManyHours: number;
}

export interface OpsDailyConsume {
  date: string;
  hours: number;
  amount: number;
  students: number;
  teachers: number;
}

export interface OpsLive {
  targets: OpsTargetMonth[];
  /** 本次快照所选月的逐日行，只包含源表真实返回的日期 */
  daily: OpsDailyConsume[];
  dailyMonth: string | null;
  dailyFetchedAt: string | null;
  targetFetchedAt: string | null;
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
  const raw = text(value);
  const compact = raw.match(/^(\d{4})(\d{2})$/);
  const match = compact ?? raw.match(/^(\d{4})\D{1,3}(\d{1,2})/);
  if (!match) return null;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? match[1] + '-' + String(month).padStart(2, '0') : null;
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

/**
 * 只保留全中心、全产品组的月度目标明细，并拆出两类产品：
 * - ONE_ON_ONE_COURSE（1对1）才有目标值，是达成率唯一分子/分母；
 * - ONE_ON_MANY（1对多）源表目标为 0，只保留实际课消用于说明全产品汇总为何更高。
 * 直接取 ALL_ID 全产品行会把无目标的 1对多小时算进分子、分母仍是 1对1 目标，虚增达成率，因此不复用那行。
 * 同月同一产品类型按源表顺序取第一条，避免重复汇总。
 */
export function mapTargetRows(
  rawRows: Array<Record<string, unknown>>,
  fromMonth: string,
  toMonth: string,
): OpsTargetMonth[] {
  type Accumulator = OpsTargetMonth & { seenTarget: boolean; seenUntargeted: boolean };
  const byMonth = new Map<string, Accumulator>();
  for (const raw of rawRows) {
    if (text(raw.branch_tag_id) !== 'ALL_ID' || text(raw.product_group_id) !== 'ALL_ID') continue;
    const productType = text(raw.product_type);
    if (productType !== TARGET_PRODUCT_TYPE && productType !== UNTARGETED_PRODUCT_TYPE) continue;
    const month = monthOf(raw.sum_month) ?? monthOf(raw.month_name);
    if (!month || month < fromMonth || month > toMonth) continue;
    let item = byMonth.get(month);
    if (!item) {
      item = {
        month,
        actualHours: 0,
        targetHours: 0,
        finishPercent: null,
        oneOnManyHours: 0,
        seenTarget: false,
        seenUntargeted: false,
      };
      byMonth.set(month, item);
    }
    if (productType === UNTARGETED_PRODUCT_TYPE) {
      if (item.seenUntargeted) continue;
      item.seenUntargeted = true;
      item.oneOnManyHours = round2(numberValue(raw.consume_hours));
      continue;
    }
    if (item.seenTarget) continue;
    item.seenTarget = true;
    const actualHours = round2(numberValue(raw.consume_hours));
    const targetHours = round2(numberValue(raw.target_value));
    const rawPercent = raw.finish_percent;
    const sourcePercent =
      rawPercent === null || rawPercent === undefined || text(rawPercent) === '' ? NaN : numberValue(rawPercent);
    item.actualHours = actualHours;
    item.targetHours = targetHours;
    item.finishPercent = Number.isFinite(sourcePercent)
      ? sourcePercent
      : targetHours > 0
        ? actualHours / targetHours
        : null;
  }
  return [...byMonth.values()]
    .map((item) => ({
      month: item.month,
      actualHours: item.actualHours,
      targetHours: item.targetHours,
      finishPercent: item.finishPercent,
      oneOnManyHours: item.oneOnManyHours,
    }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** 只保留教师合计行，并按日期相加，避免将来多校区返回时同一天出现多根柱。 */
export function mapDailyRows(rawRows: Array<Record<string, unknown>>, month: string): OpsDailyConsume[] {
  const byDate = new Map<string, { hours: number; amount: number; students: number; teachers: number }>();
  for (const raw of rawRows) {
    if (text(raw.product_type) !== 'ALL_ID' || text(raw.staff_type) !== 'TEACHER' || text(raw.work_type) !== 'ALL_ID')
      continue;
    const date = dateOf(raw.dt);
    if (!date || date.slice(0, 7) !== month) continue;
    const current = byDate.get(date) ?? { hours: 0, amount: 0, students: 0, teachers: 0 };
    current.hours += numberValue(raw.consume_hours);
    current.amount += numberValue(raw.consume_amount);
    current.students += numberValue(raw.student_count);
    current.teachers += numberValue(raw.staff_count);
    byDate.set(date, current);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({
      date,
      hours: round2(value.hours),
      amount: round2(value.amount),
      students: value.students,
      teachers: value.teachers,
    }));
}

/** 从库中读取最近一次同步的经营实时快照；没有同步过时返回空数组，页面据此说明未接入。 */
export function getOpsLive(ownerId = 1): OpsLive {
  const targetRows = renewalDb
    .prepare(
      `
    SELECT stat_month, consume_hours, target_value, finish_percent, one_on_many_hours, fetched_at
    FROM renewal_ops_target WHERE owner_id = ? ORDER BY stat_month
  `,
    )
    .all(ownerId) as Array<{
    stat_month: string;
    consume_hours: number;
    target_value: number;
    finish_percent: number | null;
    one_on_many_hours: number;
    fetched_at: string | null;
  }>;
  const dailyMonthRow = renewalDb
    .prepare(
      `
    SELECT stat_month FROM renewal_ops_daily_consume WHERE owner_id = ? ORDER BY stat_date DESC LIMIT 1
  `,
    )
    .get(ownerId) as { stat_month: string } | undefined;
  const dailyMonth = dailyMonthRow?.stat_month ?? null;
  const dailyRows = dailyMonth
    ? (renewalDb
        .prepare(
          `
    SELECT stat_date, consume_hours, consume_amount, student_count, staff_count, fetched_at
    FROM renewal_ops_daily_consume WHERE owner_id = ? AND stat_month = ? ORDER BY stat_date
  `,
        )
        .all(ownerId, dailyMonth) as Array<{
        stat_date: string;
        consume_hours: number;
        consume_amount: number;
        student_count: number;
        staff_count: number;
        fetched_at: string | null;
      }>)
    : [];
  return {
    targets: targetRows.map((row) => ({
      month: row.stat_month,
      actualHours: round2(numberValue(row.consume_hours)),
      targetHours: round2(numberValue(row.target_value)),
      finishPercent: row.finish_percent,
      oneOnManyHours: round2(numberValue(row.one_on_many_hours)),
    })),
    daily: dailyRows.map((row) => ({
      date: row.stat_date,
      hours: round2(numberValue(row.consume_hours)),
      amount: round2(numberValue(row.consume_amount)),
      students: numberValue(row.student_count),
      teachers: numberValue(row.staff_count),
    })),
    dailyMonth,
    dailyFetchedAt: dailyRows[dailyRows.length - 1]?.fetched_at ?? null,
    targetFetchedAt: targetRows.reduce<string | null>(
      (latest, row) => (row.fetched_at && (!latest || row.fetched_at > latest) ? row.fetched_at : latest),
      null,
    ),
  };
}

/**
 * 同步经营实时快照：目标达成取所选年及其上一年整年，供同比看实际/目标；
 * 逐日课消只取所选月。任一请求失败会在写库前抛出，原有快照保持不动。
 */
export async function syncOpsLive(
  month: string,
  session: BiSession,
  fetcher: Fetcher = fetchReportRows,
  ownerId = 1,
): Promise<{ status: 'succeeded' | 'empty'; targetRows: number; dayRows: number; fetchedAt: string }> {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) throw new Error('月份格式应为 YYYY-MM');
  const year = Number(match[1]);
  const compact = month.replace('-', '');
  const fromMonth = year - 1 + '-01';
  const toMonth = year + '-12';
  // 用页面同样的扁平原生 select：传入两个具体产品类型才能同时拿到 1对1 与 1对多两行；
  // 写成 product_type0 会只返回第一个类型，写成全产品 ALL_ID 又只有合并汇总，无法拆出无目标的 1对多小时。
  const targetFilter = {
    org_id: [session.orgId],
    branch_tag_id: ['ALL_ID'],
    product_group_id: ['ALL_ID'],
    product_type: [TARGET_PRODUCT_TYPE, UNTARGETED_PRODUCT_TYPE],
    sum_month: [year - 1 + '01$$' + year + '12'],
  };
  const dailyFilter = {
    org_id: [session.orgId],
    dt: [compact + '01$$' + compact + '31'],
  };
  const targetRaw = await fetcher(session, OPS_TARGET_REPORT, targetFilter, [
    { key: 'sum_month', asc: true },
    { key: 'org_order', asc: true },
  ]);
  const dailyRaw = await fetcher(session, OPS_DAILY_REPORT, dailyFilter, [
    { key: 'dt', asc: true },
    { key: 'org_order', asc: true },
  ]);
  const targets = mapTargetRows(targetRaw, fromMonth, toMonth);
  const daily = mapDailyRows(dailyRaw, month);
  const fetchedAt = new Date().toISOString();
  if (targets.length === 0 && daily.length === 0) {
    return { status: 'empty', targetRows: 0, dayRows: 0, fetchedAt };
  }
  const save = renewalDb.transaction(() => {
    renewalDb
      .prepare('DELETE FROM renewal_ops_target WHERE owner_id = ? AND stat_month BETWEEN ? AND ?')
      .run(ownerId, fromMonth, toMonth);
    const insertTarget = renewalDb.prepare(
      `INSERT INTO renewal_ops_target (owner_id, stat_month, consume_hours, target_value, finish_percent, one_on_many_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of targets)
      insertTarget.run(
        ownerId,
        row.month,
        row.actualHours,
        row.targetHours,
        row.finishPercent,
        row.oneOnManyHours,
        fetchedAt,
      );
    renewalDb
      .prepare('DELETE FROM renewal_ops_daily_consume WHERE owner_id = ? AND stat_month = ?')
      .run(ownerId, month);
    const insertDay = renewalDb.prepare(
      `INSERT INTO renewal_ops_daily_consume (owner_id, stat_date, stat_month, consume_hours, consume_amount, student_count, staff_count, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of daily)
      insertDay.run(ownerId, row.date, month, row.hours, row.amount, row.students, row.teachers, fetchedAt);
  });
  save();
  return { status: 'succeeded', targetRows: targets.length, dayRows: daily.length, fetchedAt };
}
