import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';

/**
 * BI「智能排班 / 排课产能监控」未来 30 天已排计划快照。
 *
 * 口径来自 BI 页面实测：rptXhScheduleCapacityIndex 返回 31 天（今天起含今天与未来 30 天）。
 * 页面核心指标把 total_course_minutes 标成「已排课小时」、total_teacher_num 是区间已排课教师、
 * total_avg_teacher_num 是区间师均小时。源列名虽叫 minutes，但数值与页面小时数一致，不能除以 60。
 * 这里只表示排课计划，不是实际授课/课消；未来日期越远仍可能尚未排完。
 */
export const OPS_CAPACITY_REPORT = 'rptXhScheduleCapacityIndex';

export interface OpsCapacityDay {
  date: string;
  scheduledHours: number;
  scheduledTeachers: number;
  avgTeacherHours: number;
}

export interface OpsCapacityLive {
  rangeFrom: string | null;
  rangeTo: string | null;
  rows: OpsCapacityDay[];
  totalHours: number;
  totalTeachers: number;
  avgTeacherHours: number;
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
function isoDateOf(value: unknown): string | null {
  const compact = text(value).match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!compact) return null;
  const month = Number(compact[2]);
  const day = Number(compact[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return compact[1] + '-' + compact[2] + '-' + compact[3];
}
function addDaysIso(iso: string, days: number): string {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 只取请求区间内的日期；同日期重复时保留第一条。区间合计保留源表头 total_*，不用逐日重新求和覆盖。 */
export function mapCapacityRows(
  rawRows: Array<Record<string, unknown>>,
  from: string,
  to: string,
): {
  rows: OpsCapacityDay[];
  totalHours: number;
  totalTeachers: number;
  avgTeacherHours: number;
} {
  const byDate = new Map<string, OpsCapacityDay>();
  let totals: { totalHours: number; totalTeachers: number; avgTeacherHours: number } | null = null;
  for (const raw of rawRows) {
    const date = isoDateOf(raw.dt);
    if (!date || date < from || date > to) continue;
    if (!totals)
      totals = {
        totalHours: round2(numberValue(raw.total_course_minutes)),
        totalTeachers: round2(numberValue(raw.total_teacher_num)),
        avgTeacherHours: round2(numberValue(raw.total_avg_teacher_num)),
      };
    if (byDate.has(date)) continue;
    byDate.set(date, {
      date,
      scheduledHours: round2(numberValue(raw.course_minutes)),
      scheduledTeachers: Math.max(0, Math.round(numberValue(raw.teacher_num))),
      avgTeacherHours: round2(numberValue(raw.avg_teacher_num)),
    });
  }
  const rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { rows, ...(totals ?? { totalHours: 0, totalTeachers: 0, avgTeacherHours: 0 }) };
}

export function getOpsCapacity(ownerId = 1): OpsCapacityLive {
  const head = renewalDb
    .prepare(
      'SELECT range_from, range_to, total_hours, total_teachers, avg_teacher_hours, fetched_at FROM renewal_ops_capacity_snapshot WHERE owner_id = ?',
    )
    .get(ownerId) as
    | {
        range_from: string;
        range_to: string;
        total_hours: number;
        total_teachers: number;
        avg_teacher_hours: number;
        fetched_at: string | null;
      }
    | undefined;
  if (!head)
    return {
      rangeFrom: null,
      rangeTo: null,
      rows: [],
      totalHours: 0,
      totalTeachers: 0,
      avgTeacherHours: 0,
      fetchedAt: null,
    };
  const rows = (
    renewalDb
      .prepare(
        'SELECT stat_date, scheduled_hours, scheduled_teachers, avg_teacher_hours FROM renewal_ops_capacity_day WHERE owner_id = ? ORDER BY stat_date',
      )
      .all(ownerId) as Array<{
      stat_date: string;
      scheduled_hours: number;
      scheduled_teachers: number;
      avg_teacher_hours: number;
    }>
  ).map((row) => ({
    date: row.stat_date,
    scheduledHours: round2(numberValue(row.scheduled_hours)),
    scheduledTeachers: numberValue(row.scheduled_teachers),
    avgTeacherHours: round2(numberValue(row.avg_teacher_hours)),
  }));
  return {
    rangeFrom: head.range_from,
    rangeTo: head.range_to,
    rows,
    totalHours: round2(numberValue(head.total_hours)),
    totalTeachers: round2(numberValue(head.total_teachers)),
    avgTeacherHours: round2(numberValue(head.avg_teacher_hours)),
    fetchedAt: head.fetched_at,
  };
}

/** 取今天（北京时间）起 31 天的排课产能；请求失败在写库前抛出，成功则整张最新快照替换。 */
export async function syncOpsCapacity(
  session: BiSession,
  fetcher: Fetcher = fetchReportRows,
  now = new Date(),
  ownerId = 1,
): Promise<{
  status: 'succeeded' | 'empty';
  rows: number;
  rangeFrom: string;
  rangeTo: string;
  totalHours: number;
  fetchedAt: string;
}> {
  const bjToday = new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const rangeTo = addDaysIso(bjToday, 30);
  const rawRows = await fetcher(
    session,
    OPS_CAPACITY_REPORT,
    {
      dt: [bjToday.replace(/-/g, '') + '$$' + rangeTo.replace(/-/g, '')],
      org_id: [session.orgId],
      org_type: ['CAMPUS'],
    },
    [{ key: 'dt', asc: true }],
  );
  const mapped = mapCapacityRows(rawRows, bjToday, rangeTo);
  const fetchedAt = new Date().toISOString();
  if (mapped.rows.length === 0) {
    return { status: 'empty', rows: 0, rangeFrom: bjToday, rangeTo, totalHours: 0, fetchedAt };
  }
  const save = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_ops_capacity_day WHERE owner_id = ?').run(ownerId);
    renewalDb.prepare('DELETE FROM renewal_ops_capacity_snapshot WHERE owner_id = ?').run(ownerId);
    renewalDb
      .prepare(
        'INSERT INTO renewal_ops_capacity_snapshot (owner_id, range_from, range_to, total_hours, total_teachers, avg_teacher_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(ownerId, bjToday, rangeTo, mapped.totalHours, mapped.totalTeachers, mapped.avgTeacherHours, fetchedAt);
    const insert = renewalDb.prepare(
      'INSERT INTO renewal_ops_capacity_day (owner_id, stat_date, scheduled_hours, scheduled_teachers, avg_teacher_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const row of mapped.rows)
      insert.run(ownerId, row.date, row.scheduledHours, row.scheduledTeachers, row.avgTeacherHours, fetchedAt);
  });
  save();
  return {
    status: 'succeeded',
    rows: mapped.rows.length,
    rangeFrom: bjToday,
    rangeTo,
    totalHours: mapped.totalHours,
    fetchedAt,
  };
}
