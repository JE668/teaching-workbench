import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';

/** BI 经营总览「个性化教学月报」：按科目给出实际课消课时与计划课时，含全科汇总行。 */
export const OPS_TEACH_REPORT = 'mgtOooTeachMon';

export interface OpsTeachRow {
  subjectId: string;
  subjectName: string;
  /** 全科汇总行（源表 subject_id=ALL_ID / 名称=汇总），不能再和分科行加总 */
  summary: boolean;
  /** 源表 consume_hours：实际课消课时 */
  actualHours: number;
  /** 源表 all_plan_hours：计划课时 */
  planHours: number;
}

export interface OpsTeachFlatRow extends OpsTeachRow {
  month: string;
}

export interface OpsTeachMonth {
  month: string;
  summary: OpsTeachRow | null;
  subjects: OpsTeachRow[];
}

export interface OpsTeachLive {
  months: OpsTeachMonth[];
  latestMonth: string | null;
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
  const raw = text(value);
  const compact = raw.match(/^(\d{4})(\d{2})$/);
  const match = compact ?? raw.match(/^(\d{4})\D{1,3}(\d{1,2})/);
  if (!match) return null;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? match[1] + '-' + String(month).padStart(2, '0') : null;
}

/**
 * 只保留指定月份的 汇总 / 分科 两种行，按「月份 + 科目 ID」去重。
 * BI 的个别历史月份（如 2026-04）会把完全相同的汇总行返回两次；保留第一条，防止页面重复计数。
 * 源表还会带 2027 的计划行，因此这里严格按 [fromMonth, toMonth] 截断，未完成月份不当成完成率样本。
 */
export function mapTeachRows(
  rawRows: Array<Record<string, unknown>>,
  fromMonth: string,
  toMonth: string,
): OpsTeachFlatRow[] {
  const byKey = new Map<string, OpsTeachFlatRow>();
  for (const raw of rawRows) {
    const month = monthOf(raw.sum_month) ?? monthOf(raw.month_name);
    if (!month || month < fromMonth || month > toMonth) continue;
    const subjectId = text(raw.subject_id);
    const subjectName = text(raw.subject_name);
    if (!subjectId) continue;
    const summary = subjectId === 'ALL_ID' || subjectName === '汇总';
    if (!summary && !subjectName) continue;
    const normalizedId = summary ? 'ALL_ID' : subjectId;
    const key = month + '|' + normalizedId;
    if (byKey.has(key)) continue;
    byKey.set(key, {
      month,
      subjectId: normalizedId,
      subjectName: summary ? '汇总' : subjectName,
      summary,
      actualHours: round2(numberValue(raw.consume_hours)),
      planHours: round2(numberValue(raw.all_plan_hours)),
    });
  }
  return [...byKey.values()].sort((a, b) => {
    if (a.month !== b.month) return a.month.localeCompare(b.month);
    if (a.summary !== b.summary) return a.summary ? -1 : 1;
    return a.subjectName.localeCompare(b.subjectName, 'zh-CN');
  });
}

/** 读取最近一次落库的分科教学月报快照。没有同步过时返回空数组，页面据此给空态。 */
export function getOpsTeach(ownerId = 1): OpsTeachLive {
  const rows = renewalDb
    .prepare(
      `
    SELECT stat_month, subject_id, subject_name, is_summary, actual_hours, plan_hours, fetched_at
    FROM renewal_ops_teach_month WHERE owner_id = ? ORDER BY stat_month, is_summary DESC, subject_name
  `,
    )
    .all(ownerId) as Array<{
    stat_month: string;
    subject_id: string;
    subject_name: string;
    is_summary: number;
    actual_hours: number;
    plan_hours: number;
    fetched_at: string | null;
  }>;
  const grouped = new Map<string, OpsTeachMonth>();
  let fetchedAt: string | null = null;
  for (const row of rows) {
    const month = grouped.get(row.stat_month) ?? { month: row.stat_month, summary: null, subjects: [] };
    const item: OpsTeachRow = {
      subjectId: row.subject_id,
      subjectName: row.subject_name,
      summary: Boolean(row.is_summary),
      actualHours: round2(numberValue(row.actual_hours)),
      planHours: round2(numberValue(row.plan_hours)),
    };
    if (item.summary) month.summary = item;
    else month.subjects.push(item);
    grouped.set(row.stat_month, month);
    if (row.fetched_at && (!fetchedAt || row.fetched_at > fetchedAt)) fetchedAt = row.fetched_at;
  }
  const months = [...grouped.values()].sort((a, b) => a.month.localeCompare(b.month));
  for (const month of months) {
    month.subjects.sort(
      (a, b) =>
        b.actualHours - a.actualHours ||
        b.planHours - a.planHours ||
        a.subjectName.localeCompare(b.subjectName, 'zh-CN'),
    );
  }
  return { months, latestMonth: months[months.length - 1]?.month ?? null, fetchedAt };
}

/**
 * 同步分科教学月报：取所选年及其上一年，供页面切换月份与看去年同月基期。
 * 请求失败在写库前抛出，原有快照保持不动；成功则在同一个事务内按范围替换。
 */
export async function syncOpsTeaching(
  month: string,
  session: BiSession,
  fetcher: Fetcher = fetchReportRows,
  ownerId = 1,
): Promise<{ status: 'succeeded' | 'empty'; rows: number; months: number; fetchedAt: string }> {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) throw new Error('月份格式应为 YYYY-MM');
  const year = Number(match[1]);
  const fromMonth = year - 1 + '-01';
  const toMonth = year + '-12';
  const rawRows = await fetcher(session, OPS_TEACH_REPORT, { org_id: [session.orgId] }, [
    { key: 'org_order', asc: true },
  ]);
  const rows = mapTeachRows(rawRows, fromMonth, toMonth);
  const fetchedAt = new Date().toISOString();
  if (rows.length === 0) return { status: 'empty', rows: 0, months: 0, fetchedAt };
  const save = renewalDb.transaction(() => {
    renewalDb
      .prepare('DELETE FROM renewal_ops_teach_month WHERE owner_id = ? AND stat_month BETWEEN ? AND ?')
      .run(ownerId, fromMonth, toMonth);
    const insert = renewalDb.prepare(`
      INSERT INTO renewal_ops_teach_month (owner_id, stat_month, subject_id, subject_name, is_summary, actual_hours, plan_hours, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows)
      insert.run(
        ownerId,
        row.month,
        row.subjectId,
        row.subjectName,
        row.summary ? 1 : 0,
        row.actualHours,
        row.planHours,
        fetchedAt,
      );
  });
  save();
  return { status: 'succeeded', rows: rows.length, months: new Set(rows.map((row) => row.month)).size, fetchedAt };
}
