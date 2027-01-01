/**
 * 个性化逐节考勤与逐日课消（BI rptXhOooAttendDetail）。
 * 一行 = 一名学生 × 一节课程；1对多可共享 course_id。计划、已确认考勤、已扣费严格分层，
 * 时间只从课程时间段推导，仅作逐日经营进度参考；月结财务课时仍以月报为准。
 */
import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';
import { DEFAULT_ORG_ID as PLATFORM_ORG_ID } from '../config/platform.js';

export const ATTENDANCE_REPORT_CODE = 'rptXhOooAttendDetail';
export const DEFAULT_BI_ORG = PLATFORM_ORG_ID;
export interface AttendanceSyncResult {
  month: string;
  status: 'succeeded' | 'empty';
  rows: number;
  attendedRows: number;
  chargedRows: number;
  attendedHours: number;
  chargedHours: number;
  skippedRows: number;
  snapshotDate: string;
  fetchedAt: string;
  message: string;
}
export interface AttendanceDaily {
  date: string;
  weekday: string;
  scheduledRows: number;
  scheduledHours: number;
  attendedRows: number;
  attendedHours: number;
  chargedRows: number;
  chargedHours: number;
}
export interface AttendanceWeek {
  weekStart: string;
  weekEnd: string;
  scheduledHours: number;
  scheduledToDateHours: number;
  attendedHours: number;
  chargedHours: number;
  chargedRows: number;
  attendanceConfirmPct: number | null;
  chargedOverScheduledPct: number | null;
  priorWeekChargedHours: number | null;
  days: AttendanceDaily[];
}
export interface AttendanceForecast {
  status: 'ok' | 'insufficient_window' | 'incomplete_duration';
  windowFrom: string;
  windowTo: string;
  observedDays: number;
  windowChargedHours: number;
  dailyAverageHours: number | null;
  cumulativeChargedHours: number;
  remainingDays: number;
  projectedMonthHours: number | null;
  targetHours: number | null;
  projectedCompletionPct: number | null;
  projectedGapHours: number | null;
  upcomingScheduledHours: number;
}
export type AttendancePendingState = 'pending_charge' | 'pending_manager_confirm' | 'pending_attendance';
export interface AttendancePendingRow {
  id: number;
  courseId: string | null;
  courseDate: string;
  courseTime: string | null;
  durationHours: number | null;
  studentId: string | null;
  studentName: string;
  subject: string;
  teacherName: string | null;
  managerName: string | null;
  attendStatus: string | null;
  teacherAttendAt: string | null;
  managerAuditAt: string | null;
  paidAt: string | null;
  state: AttendancePendingState;
}
export interface PersonalAttendanceBoard {
  month: string;
  snapshotDate: string;
  fetchedAt: string;
  asOf: string;
  rows: number;
  scheduledRows: number;
  scheduledHours: number;
  attendedRows: number;
  attendedHours: number;
  unchargedAttendedRows: number;
  unchargedAttendedHours: number;
  chargedRows: number;
  chargedHours: number;
  missingDurationRows: number;
  datesWithChargedHours: number;
  week: AttendanceWeek;
  forecast: AttendanceForecast;
  pending: AttendancePendingRow[];
  notes: string[];
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
const clean = (value: unknown): string => String(value ?? '').trim();
const textOrNull = (value: unknown): string | null => clean(value) || null;

export function beijingIsoToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}
function beijingMinuteOfDay(now: Date): number {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23' }).format(now),
  );
  const minute = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', minute: '2-digit' }).format(now));
  return hour * 60 + minute;
}
function courseStartMinute(courseTime: unknown): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(clean(courseTime));
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? hour * 60 + minute : null;
}
function isValidMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}
function utcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
function isoOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
export function dateOnly(value: unknown): string | null {
  const s = clean(value);
  let y = 0;
  let m = 0;
  let d = 0;
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s)) {
    [y, m, d] = s.split(/[-/]/).map(Number);
  } else if (/^\d{8}$/.test(s)) {
    y = Number(s.slice(0, 4));
    m = Number(s.slice(4, 6));
    d = Number(s.slice(6, 8));
  } else return null;
  const iso = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  return isoOf(utcMs(iso)) === iso ? iso : null;
}
export function addIsoDays(date: string, days: number): string {
  return isoOf(utcMs(date) + days * 86400000);
}
function daysBetween(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / 86400000);
}
function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split('-').map(Number);
  return { start: month + '-01', end: isoOf(Date.UTC(y, m, 0)) };
}
function mondayOf(date: string): string {
  const wd = new Date(utcMs(date)).getUTCDay();
  return addIsoDays(date, wd === 0 ? -6 : 1 - wd);
}
function isValidIso(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && dateOnly(value) === value;
}
/** 课程时间段推导小时；只接受同一天开始早于结束的 HH:MM，跨零点或格式不明不猜。 */
export function courseDurationHours(courseTime: unknown): number | null {
  const match = /^(\d{1,2}):(\d{2})\s*[-~—–至]\s*(\d{1,2}):(\d{2})$/.exec(clean(courseTime));
  if (!match) return null;
  const [h1, m1, h2, m2] = match.slice(1).map(Number);
  if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) return null;
  const minutes = h2 * 60 + m2 - (h1 * 60 + m1);
  return minutes > 0 ? round2(minutes / 60) : null;
}

interface MappedAttendance {
  courseId: string | null;
  courseDate: string;
  courseTime: string | null;
  durationHours: number | null;
  studentId: string | null;
  studentName: string | null;
  grade: string | null;
  subject: string | null;
  productType: string | null;
  teacherId: string | null;
  teacherNo: string | null;
  teacherName: string | null;
  managerId: string | null;
  managerNo: string | null;
  managerName: string | null;
  attendStatus: string | null;
  exceptionName: string | null;
  teacherAttendAt: string | null;
  managerAuditAt: string | null;
  paidAt: string | null;
  attended: number;
  charged: number;
  campus: string | null;
  branch: string | null;
  area: string | null;
  snapshotDate: string | null;
}
function mapBiRow(raw: Record<string, unknown>): MappedAttendance | null {
  const courseDate = dateOnly(raw.course_date);
  if (!courseDate) return null;
  const teacherAttendAt = textOrNull(raw.teacher_attend_time);
  const managerAuditAt = textOrNull(raw.study_manager_audit_time);
  const paidAt = textOrNull(raw.course_paid_time);
  const attended = teacherAttendAt && managerAuditAt ? 1 : 0;
  // 只有教师提交且学管确认的考勤，再看到账时间才记为已扣费课消；其余都只是安排。
  const charged = attended && paidAt ? 1 : 0;
  const courseTime = textOrNull(raw.course_time);
  return {
    courseId: textOrNull(raw.course_id),
    courseDate,
    courseTime,
    durationHours: courseDurationHours(courseTime),
    studentId: textOrNull(raw.student_id),
    studentName: textOrNull(raw.student_name),
    grade: textOrNull(raw.grade_name),
    subject: textOrNull(raw.subject_name),
    productType: textOrNull(raw.product_type_name),
    teacherId: textOrNull(raw.teacher_id),
    teacherNo: textOrNull(raw.teacher_no),
    teacherName: textOrNull(raw.teacher_name),
    managerId: textOrNull(raw.study_manager_id),
    managerNo: textOrNull(raw.stumgr_no),
    managerName: textOrNull(raw.stumgr_name),
    attendStatus: textOrNull(raw.attend_status),
    exceptionName: textOrNull(raw.exception_name),
    teacherAttendAt,
    managerAuditAt,
    paidAt,
    attended,
    charged,
    campus: textOrNull(raw.campus_name),
    branch: textOrNull(raw.branch_name),
    area: textOrNull(raw.area_name),
    snapshotDate: dateOnly(raw.dt),
  };
}

export function attendanceSelect(session: BiSession, month: string): Record<string, unknown> {
  const { start, end } = monthBounds(month);
  const compact = (v: string) => v.replace(/-/g, '');
  // 与 BI「考勤异常统计 → 查看」页面一致，只传周期、日期和机构；其它 ALL_ID 过滤不是该明细报表需要的参数。
  return { period_type: ['M'], dt: [compact(start) + '$$' + compact(end)], org_id: [session.orgId || DEFAULT_BI_ORG] };
}
/**
 * BI 的 rptXhOooAttendDetail 依赖报表定义的默认排序；传 course_date 或省略 orderBy 时，
 * BI 后端会报 Column 'student_name' cannot be resolved。必须原样带页面「查看」的排序。
 * 这里只约束取数请求的排序，入库后仍按课程日期、时间展示。
 */
export function attendanceOrderBy(): Array<{ key: string; asc: boolean }> {
  return [
    { key: 'date_name', asc: false },
    { key: 'org_order', asc: false },
    { key: 'teacher_no', asc: true },
  ];
}
type Fetcher = (
  session: BiSession,
  reportCode: string,
  select: Record<string, unknown>,
  orderBy?: object[],
) => Promise<Array<Record<string, unknown>>>;

/** 按账号×月整分区原子替换，只在完整取数成功后写库；空响应保留已有快照并明确返回 empty。 */
export async function syncPersonalAttendance(
  userId: number,
  month: string,
  session: BiSession,
  options: { fetcher?: Fetcher; now?: Date } = {},
): Promise<AttendanceSyncResult> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error('账号不合法');
  if (!isValidMonth(month)) throw new Error('月份格式应为 YYYY-MM');
  const fetcher = options.fetcher ?? fetchReportRows;
  const raw = await fetcher(session, ATTENDANCE_REPORT_CODE, attendanceSelect(session, month), attendanceOrderBy());
  const mapped = raw
    .map(mapBiRow)
    .filter((row): row is MappedAttendance => row !== null)
    .filter((row) => row.courseDate.startsWith(month));
  const fetchedAt = (options.now ?? new Date()).toISOString();
  const snapshotDate =
    mapped.reduce((max, row) => (row.snapshotDate && row.snapshotDate > max ? row.snapshotDate : max), '') ||
    beijingIsoToday(options.now);
  const attended = mapped.filter((row) => row.attended === 1);
  const charged = mapped.filter((row) => row.charged === 1);
  const result: AttendanceSyncResult = {
    month,
    status: mapped.length > 0 ? 'succeeded' : 'empty',
    rows: mapped.length,
    attendedRows: attended.length,
    chargedRows: charged.length,
    attendedHours: round2(attended.reduce((sum, row) => sum + (row.durationHours ?? 0), 0)),
    chargedHours: round2(charged.reduce((sum, row) => sum + (row.durationHours ?? 0), 0)),
    skippedRows: raw.length - mapped.length,
    snapshotDate,
    fetchedAt,
    message: '',
  };
  if (mapped.length === 0) {
    result.message = month + ' 没有取到考勤明细，保留本地已有快照';
    return result;
  }
  const insert = renewalDb.prepare(
    'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, source_row, course_id, course_date, course_time, duration_hours, student_id, student_name, grade, subject, product_type, teacher_id, teacher_no, teacher_name, manager_id, manager_no, manager_name, attend_status, exception_name, teacher_attend_at, manager_audit_at, paid_at, attended, charged, campus, branch, area) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  renewalDb.transaction(() => {
    renewalDb
      .prepare('DELETE FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ?')
      .run(userId, month);
    mapped.forEach((row, index) =>
      insert.run(
        userId,
        month,
        snapshotDate,
        fetchedAt,
        index,
        row.courseId,
        row.courseDate,
        row.courseTime,
        row.durationHours,
        row.studentId,
        row.studentName,
        row.grade,
        row.subject,
        row.productType,
        row.teacherId,
        row.teacherNo,
        row.teacherName,
        row.managerId,
        row.managerNo,
        row.managerName,
        row.attendStatus,
        row.exceptionName,
        row.teacherAttendAt,
        row.managerAuditAt,
        row.paidAt,
        row.attended,
        row.charged,
        row.campus,
        row.branch,
        row.area,
      ),
    );
  })();
  result.message =
    month +
    ' 个性化逐节考勤 ' +
    mapped.length +
    ' 行（' +
    result.attendedRows +
    ' 条已确认考勤，' +
    result.chargedRows +
    ' 条已扣费），扣费确认 ' +
    result.chargedHours +
    'h';
  if (result.skippedRows > 0) result.message += '；忽略无效日期/非本月行 ' + result.skippedRows;
  return result;
}

interface StoredAttendance {
  id: number;
  course_id: string | null;
  course_date: string;
  course_time: string | null;
  duration_hours: number | null;
  student_id: string | null;
  student_name: string | null;
  subject: string | null;
  teacher_name: string | null;
  manager_name: string | null;
  attend_status: string | null;
  teacher_attend_at: string | null;
  manager_audit_at: string | null;
  attended: number;
  charged: number;
  paid_at: string | null;
}
const PENDING_ORDER: Record<AttendancePendingState, number> = {
  pending_charge: 0,
  pending_manager_confirm: 1,
  pending_attendance: 2,
};
function dailyEmpty(date: string): AttendanceDaily {
  return {
    date,
    weekday: WEEKDAYS[new Date(utcMs(date)).getUTCDay()],
    scheduledRows: 0,
    scheduledHours: 0,
    attendedRows: 0,
    attendedHours: 0,
    chargedRows: 0,
    chargedHours: 0,
  };
}
export function getPersonalAttendance(
  ownerId: number,
  requestedMonth?: string | null,
  options: { asOf?: string; now?: Date } = {},
): PersonalAttendanceBoard | null {
  const month = requestedMonth && isValidMonth(requestedMonth) ? requestedMonth : '';
  if (!month || !Number.isInteger(ownerId) || ownerId <= 0) return null;
  const head = renewalDb
    .prepare(
      'SELECT snapshot_dt, fetched_at FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? ORDER BY snapshot_dt DESC, fetched_at DESC LIMIT 1',
    )
    .get(ownerId, month) as { snapshot_dt: string; fetched_at: string } | undefined;
  if (!head) return null;
  const rows = renewalDb
    .prepare(
      'SELECT id, course_id, course_date, course_time, duration_hours, student_id, student_name, subject, teacher_name, manager_name, attend_status, teacher_attend_at, manager_audit_at, attended, charged, paid_at FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ? ORDER BY course_date, course_time, id',
    )
    .all(ownerId, month, head.snapshot_dt) as StoredAttendance[];
  if (rows.length === 0) return null;
  const { start, end } = monthBounds(month);
  const now = options.now ?? new Date();
  const today = beijingIsoToday(now);
  const requestedAsOf = options.asOf && isValidIso(options.asOf) ? options.asOf : today;
  // 不向未来借课消：取请求基准日与 BI 快照日较早者，再夹在本月范围。
  const asOf =
    requestedAsOf > head.snapshot_dt
      ? head.snapshot_dt
      : requestedAsOf < start
        ? start
        : requestedAsOf > end
          ? end
          : requestedAsOf;
  const daily = new Map<string, AttendanceDaily>();
  for (let d = start; d <= end; d = addIsoDays(d, 1)) daily.set(d, dailyEmpty(d));
  let missingDurationRows = 0;
  for (const row of rows) {
    const day = daily.get(row.course_date);
    if (!day) continue;
    const hours = row.duration_hours !== null && Number.isFinite(row.duration_hours) ? row.duration_hours : null;
    if (hours === null) missingDurationRows += 1;
    day.scheduledRows += 1;
    day.scheduledHours = round2(day.scheduledHours + (hours ?? 0));
    if (row.course_date <= asOf && row.attended === 1) {
      day.attendedRows += 1;
      day.attendedHours = round2(day.attendedHours + (hours ?? 0));
    }
    const paidDate = row.paid_at ? dateOnly(row.paid_at.slice(0, 10)) : null;
    if (row.course_date <= asOf && row.charged === 1 && paidDate && paidDate <= asOf) {
      day.chargedRows += 1;
      day.chargedHours = round2(day.chargedHours + (hours ?? 0));
    }
  }
  const days = [...daily.values()];
  const eligible = days.filter((day) => day.date <= asOf);
  const sum = (
    items: AttendanceDaily[],
    key: 'scheduledRows' | 'scheduledHours' | 'attendedRows' | 'attendedHours' | 'chargedRows' | 'chargedHours',
  ): number => round2(items.reduce((total, item) => total + item[key], 0));
  const weekStart = mondayOf(asOf);
  const weekEnd = addIsoDays(weekStart, 6);
  const priorStart = addIsoDays(weekStart, -7);
  const priorEnd = addIsoDays(weekStart, -1);
  const weekDays = days.filter((day) => day.date >= weekStart && day.date <= weekEnd);
  const weekEligible = weekDays.filter((day) => day.date <= asOf);
  const priorEligible = days.filter((day) => day.date >= priorStart && day.date <= priorEnd);
  const week: AttendanceWeek = {
    weekStart,
    weekEnd,
    scheduledHours: sum(weekDays, 'scheduledHours'),
    scheduledToDateHours: sum(weekEligible, 'scheduledHours'),
    attendedHours: sum(weekEligible, 'attendedHours'),
    chargedHours: sum(weekEligible, 'chargedHours'),
    chargedRows: sum(weekEligible, 'chargedRows'),
    attendanceConfirmPct:
      sum(weekEligible, 'scheduledHours') > 0
        ? round2((sum(weekEligible, 'attendedHours') / sum(weekEligible, 'scheduledHours')) * 100)
        : null,
    chargedOverScheduledPct:
      sum(weekEligible, 'scheduledHours') > 0
        ? round2((sum(weekEligible, 'chargedHours') / sum(weekEligible, 'scheduledHours')) * 100)
        : null,
    priorWeekChargedHours: priorEligible.length > 0 ? sum(priorEligible, 'chargedHours') : null,
    days: weekDays,
  };
  const windowFrom = addIsoDays(asOf, -6) < start ? start : addIsoDays(asOf, -6);
  const observedDays = daysBetween(windowFrom, asOf) + 1;
  const remainingDays = daysBetween(asOf, end);
  const windowDays = days.filter((day) => day.date >= windowFrom && day.date <= asOf);
  const windowChargedHours = sum(windowDays, 'chargedHours');
  const targetRow = renewalDb
    .prepare('SELECT target_value FROM renewal_ops_target WHERE owner_id = ? AND stat_month = ? LIMIT 1')
    .get(ownerId, month) as { target_value: number | null } | undefined;
  const targetHours =
    targetRow &&
    targetRow.target_value !== null &&
    targetRow.target_value !== undefined &&
    Number.isFinite(Number(targetRow.target_value))
      ? round2(Number(targetRow.target_value))
      : null;
  const cumulativeChargedHours = sum(eligible, 'chargedHours');
  const dailyAverageHours = observedDays >= 5 ? round2(windowChargedHours / observedDays) : null;
  const status: AttendanceForecast['status'] =
    observedDays < 5 ? 'insufficient_window' : missingDurationRows > 0 ? 'incomplete_duration' : 'ok';
  const projectedMonthHours =
    status === 'ok' && dailyAverageHours !== null
      ? round2(cumulativeChargedHours + dailyAverageHours * remainingDays)
      : null;
  const upcomingScheduledHours = round2(
    days.filter((day) => day.date > asOf).reduce((total, day) => total + day.scheduledHours, 0),
  );
  const forecast: AttendanceForecast = {
    status,
    windowFrom,
    windowTo: asOf,
    observedDays,
    windowChargedHours,
    dailyAverageHours,
    cumulativeChargedHours,
    remainingDays,
    projectedMonthHours,
    targetHours,
    projectedCompletionPct:
      projectedMonthHours !== null && targetHours !== null && targetHours > 0
        ? round2((projectedMonthHours / targetHours) * 100)
        : null,
    projectedGapHours:
      projectedMonthHours !== null && targetHours !== null ? round2(projectedMonthHours - targetHours) : null,
    upcomingScheduledHours,
  };
  const pending: AttendancePendingRow[] = [];
  const nowMinute = beijingMinuteOfDay(now);
  for (const row of rows) {
    if (row.course_date > asOf) continue;
    // 只对「今天且还没有到开始时间」的课免催；历史基准日与时间不明的课仍列出，避免漏办。
    if (asOf === today && row.course_date === today) {
      const startMinute = courseStartMinute(row.course_time);
      if (startMinute !== null && startMinute > nowMinute) continue;
    }
    const paidDate = row.paid_at ? dateOnly(row.paid_at.slice(0, 10)) : null;
    const chargedByAsOf = row.charged === 1 && paidDate !== null && paidDate <= asOf;
    if (chargedByAsOf) continue;
    const state: AttendancePendingState =
      row.attended === 1 ? 'pending_charge' : row.teacher_attend_at ? 'pending_manager_confirm' : 'pending_attendance';
    pending.push({
      id: row.id,
      courseId: row.course_id,
      courseDate: row.course_date,
      courseTime: row.course_time,
      durationHours: row.duration_hours,
      studentId: row.student_id,
      studentName: row.student_name || '未填学生',
      subject: row.subject || '未填科目',
      teacherName: row.teacher_name,
      managerName: row.manager_name,
      attendStatus: row.attend_status,
      teacherAttendAt: row.teacher_attend_at,
      managerAuditAt: row.manager_audit_at,
      paidAt: row.paid_at,
      state,
    });
  }
  pending.sort(
    (a, b) =>
      PENDING_ORDER[a.state] - PENDING_ORDER[b.state] ||
      a.courseDate.localeCompare(b.courseDate) ||
      (a.courseTime || '99:99').localeCompare(b.courseTime || '99:99') ||
      a.studentName.localeCompare(b.studentName, 'zh-CN'),
  );
  return {
    month,
    snapshotDate: head.snapshot_dt,
    fetchedAt: head.fetched_at,
    asOf,
    rows: rows.length,
    scheduledRows: sum(days, 'scheduledRows'),
    scheduledHours: sum(days, 'scheduledHours'),
    attendedRows: sum(eligible, 'attendedRows'),
    attendedHours: sum(eligible, 'attendedHours'),
    unchargedAttendedRows: Math.max(0, sum(eligible, 'attendedRows') - sum(eligible, 'chargedRows')),
    unchargedAttendedHours: Math.max(0, round2(sum(eligible, 'attendedHours') - sum(eligible, 'chargedHours'))),
    chargedRows: sum(eligible, 'chargedRows'),
    chargedHours: cumulativeChargedHours,
    missingDurationRows,
    datesWithChargedHours: eligible.filter((day) => day.chargedHours > 0).length,
    week,
    forecast,
    pending,
    notes: [
      '计划来自课程日期与时间段；老师提交考勤且学管确认才计已确认考勤，再有扣费时间才计已扣费课消。未确认与未扣费单列，不把未来排课算作已完成。',
      '逐日小时按 course_time 起止推导（1对1与1对多都按学生×课程逐条累计）；这是课次口径，不等于财务结算。财务月累计仍以月报为准。',
      '逐日预测只用本月已扣费课时与截至基准日近 7 个自然日的日均节奏外推剩余日历日（含周末、不剔除节假日）；与上方月报工作日线性基线独立，不混用两种口径。',
      missingDurationRows > 0
        ? '有 ' + missingDurationRows + ' 行课程时间无法解析，小时数缺失，预测暂停出数。'
        : '所有行均有可解析的课程时间段。',
    ],
  };
}

/** 最新已扣费的实际授课日（学生×科目）；用于停课预警，先按课程日，不用排课日或余额变动日冒充。 */
export function readAttendanceSettledDates(ownerId: number, asOf: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!Number.isInteger(ownerId) || ownerId <= 0 || !isValidIso(asOf)) return out;
  try {
    const partitions = renewalDb
      .prepare(
        'SELECT stat_month, MAX(snapshot_dt) AS snapshot_dt FROM renewal_personal_attendance WHERE owner_id = ? GROUP BY stat_month',
      )
      .all(ownerId) as Array<{ stat_month: string; snapshot_dt: string }>;
    for (const part of partitions) {
      const rows = renewalDb
        .prepare(
          'SELECT student_id, subject, MAX(course_date) AS last_date FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ? AND charged = 1 AND duration_hours > 0 AND paid_at IS NOT NULL AND course_date <= ? AND student_id IS NOT NULL AND TRIM(student_id) <> ? AND subject IS NOT NULL AND TRIM(subject) <> ? GROUP BY student_id, subject',
        )
        .all(ownerId, part.stat_month, part.snapshot_dt, asOf, '', '') as Array<{
        student_id: string;
        subject: string;
        last_date: string;
      }>;
      for (const row of rows) {
        const key = row.student_id.replace(/\s+/g, '') + '\u0001' + row.subject.replace(/\s+/g, '');
        if (!out.has(key) || row.last_date > out.get(key)!) out.set(key, row.last_date);
      }
    }
  } catch {
    /* 尚未迁移此表时回退旧的已结算课次。 */
  }
  return out;
}
