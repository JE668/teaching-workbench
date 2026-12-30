/**
 * 排课—考勤—扣费履约地图：按学生×科目×自然周定位逐节考勤快照中每节安排走到哪一步。
 * 只回答「已安排的课次是否履约」，不把没有安排的学生推断为流失，不把逐节课时当财务结算。
 */
import { renewalDb } from '../renewal/db.js';
import { addIsoDays, beijingIsoToday, dateOnly } from './personalAttendance.js';

export type FulfillmentSessionState =
  'fulfilled' | 'pending_charge' | 'overdue_attendance' | 'overdue_confirm' | 'pending_today' | 'scheduled';
export type FulfillmentCellState =
  'no_class' | 'scheduled' | 'in_progress' | 'fulfilled' | 'pending_charge' | 'pending_today' | 'overdue';

export interface FulfillmentSession {
  id: number;
  courseId: string | null;
  date: string;
  time: string | null;
  hours: number | null;
  attended: boolean;
  charged: boolean;
  paidAt: string | null;
  teacherName: string | null;
  teachStatus: string | null;
  teacherSubmitted: boolean;
  state: FulfillmentSessionState;
}
export interface FulfillmentCounts {
  scheduledSessions: number;
  scheduledHours: number;
  dueSessions: number;
  dueHours: number;
  attendedSessions: number;
  attendedHours: number;
  chargedSessions: number;
  chargedHours: number;
  pendingChargeSessions: number;
  pendingChargeHours: number;
  overdueSessions: number;
  overdueHours: number;
  overdueAttendanceSessions: number;
  overdueConfirmSessions: number;
  pendingTodaySessions: number;
  upcomingSessions: number;
  upcomingHours: number;
  missingDurationSessions: number;
}
export interface FulfillmentCell extends FulfillmentCounts {
  weekStart: string;
  weekEnd: string;
  status: FulfillmentCellState;
}
export interface FulfillmentRow extends FulfillmentCounts {
  key: string;
  studentKey: string;
  studentId: string | null;
  studentName: string;
  subject: string;
  grade: string | null;
  manager: string | null;
  productTypes: string[];
  status: FulfillmentCellState;
  lastScheduledDate: string | null;
  /** 截至基准日所有应履约课次都已扣费、之后也没有排课，且距所选月末至少还有一天；只描述本月收尾，不是合同结课。 */
  monthClosing: boolean;
  cells: FulfillmentCell[];
  sessions: FulfillmentSession[];
}
export interface FulfillmentMap {
  month: string;
  monthStart: string;
  monthEnd: string;
  snapshotDate: string;
  fetchedAt: string;
  asOf: string;
  weeks: Array<{ weekStart: string; weekEnd: string; label: string }>;
  rows: FulfillmentRow[];
  stats: FulfillmentCounts & {
    pairs: number;
    students: number;
    issuePairs: number;
    closingPairs: number;
    chargedRatePct: number | null;
  };
  notes: string[];
}
export interface FulfillmentMonth {
  month: string;
  snapshotDate: string;
  rows: number;
}

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
const clean = (value: unknown): string => String(value ?? '').trim();
const textOrNull = (value: unknown): string | null => clean(value) || null;
const isMonth = (value: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const isDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && dateOnly(value) === value;
function utcMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
function bounds(month: string): { start: string; end: string } {
  const [y, m] = month.split('-').map(Number);
  return { start: month + '-01', end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
function mondayOf(date: string): string {
  const weekday = new Date(utcMs(date)).getUTCDay();
  return addIsoDays(date, weekday === 0 ? -6 : 1 - weekday);
}
function hoursOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? round2(number) : null;
}
function emptyCounts(): FulfillmentCounts {
  return {
    scheduledSessions: 0,
    scheduledHours: 0,
    dueSessions: 0,
    dueHours: 0,
    attendedSessions: 0,
    attendedHours: 0,
    chargedSessions: 0,
    chargedHours: 0,
    pendingChargeSessions: 0,
    pendingChargeHours: 0,
    overdueSessions: 0,
    overdueHours: 0,
    overdueAttendanceSessions: 0,
    overdueConfirmSessions: 0,
    pendingTodaySessions: 0,
    upcomingSessions: 0,
    upcomingHours: 0,
    missingDurationSessions: 0,
  };
}
function addSession(target: FulfillmentCounts, session: FulfillmentSession): void {
  const hours = session.hours ?? 0;
  target.scheduledSessions += 1;
  target.scheduledHours = round2(target.scheduledHours + hours);
  if (session.hours === null) target.missingDurationSessions += 1;
  if (session.state === 'scheduled') {
    target.upcomingSessions += 1;
    target.upcomingHours = round2(target.upcomingHours + hours);
    return;
  }
  target.dueSessions += 1;
  target.dueHours = round2(target.dueHours + hours);
  if (session.state === 'fulfilled' || session.state === 'pending_charge') {
    target.attendedSessions += 1;
    target.attendedHours = round2(target.attendedHours + hours);
  }
  if (session.state === 'fulfilled') {
    target.chargedSessions += 1;
    target.chargedHours = round2(target.chargedHours + hours);
  } else if (session.state === 'pending_charge') {
    target.pendingChargeSessions += 1;
    target.pendingChargeHours = round2(target.pendingChargeHours + hours);
  } else if (session.state === 'overdue_attendance' || session.state === 'overdue_confirm') {
    target.overdueSessions += 1;
    target.overdueHours = round2(target.overdueHours + hours);
    if (session.state === 'overdue_confirm') target.overdueConfirmSessions += 1;
    else target.overdueAttendanceSessions += 1;
  } else if (session.state === 'pending_today') target.pendingTodaySessions += 1;
}
export function addCounts(target: FulfillmentCounts, source: FulfillmentCounts): void {
  for (const key of Object.keys(emptyCounts()) as Array<keyof FulfillmentCounts>)
    target[key] = round2(target[key] + source[key]);
}
function stateOf(counts: FulfillmentCounts): FulfillmentCellState {
  if (counts.scheduledSessions === 0) return 'no_class';
  if (counts.overdueSessions > 0) return 'overdue';
  if (counts.pendingChargeSessions > 0) return 'pending_charge';
  if (counts.pendingTodaySessions > 0) return 'pending_today';
  if (counts.upcomingSessions > 0) return counts.dueSessions > 0 ? 'in_progress' : 'scheduled';
  return counts.dueSessions > 0 ? 'fulfilled' : 'no_class';
}
const RANK: Record<FulfillmentCellState, number> = {
  overdue: 0,
  pending_charge: 1,
  pending_today: 2,
  in_progress: 3,
  scheduled: 4,
  fulfilled: 5,
  no_class: 6,
};

interface StoredRow {
  id: number;
  course_id: string | null;
  course_date: string;
  course_time: string | null;
  duration_hours: number | null;
  student_id: string | null;
  student_name: string | null;
  grade: string | null;
  subject: string | null;
  product_type: string | null;
  teacher_name: string | null;
  manager_name: string | null;
  attend_status: string | null;
  teacher_attend_at: string | null;
  paid_at: string | null;
  attended: number;
  charged: number;
}

/** 当前账号已有逐节考勤快照的月份，最新月份在前。 */
export function getFulfillmentMonths(ownerId: number): FulfillmentMonth[] {
  if (!Number.isInteger(ownerId) || ownerId <= 0) return [];
  const heads = renewalDb
    .prepare(
      'SELECT stat_month AS month, MAX(snapshot_dt) AS snapshotDate FROM renewal_personal_attendance WHERE owner_id = ? GROUP BY stat_month ORDER BY stat_month DESC',
    )
    .all(ownerId) as Array<{ month: string; snapshotDate: string }>;
  const count = renewalDb.prepare(
    'SELECT COUNT(*) AS n FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ?',
  );
  return heads.map((head) => ({
    month: head.month,
    snapshotDate: head.snapshotDate,
    rows: Number((count.get(ownerId, head.month, head.snapshotDate) as { n: number }).n),
  }));
}

/** 读取当前账号指定月份最新快照；无快照返回 null。月份为空取最新已有月份。 */
export function getFulfillmentMap(
  ownerId: number,
  requestedMonth?: string | null,
  options: { asOf?: string; now?: Date } = {},
): FulfillmentMap | null {
  if (!Number.isInteger(ownerId) || ownerId <= 0) return null;
  if (requestedMonth && !isMonth(requestedMonth)) return null;
  const months = getFulfillmentMonths(ownerId);
  const month = requestedMonth || months[0]?.month;
  if (!month) return null;
  const head = renewalDb
    .prepare(
      'SELECT snapshot_dt, fetched_at FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? ORDER BY snapshot_dt DESC, fetched_at DESC LIMIT 1',
    )
    .get(ownerId, month) as { snapshot_dt: string; fetched_at: string } | undefined;
  if (!head) return null;
  const rows = renewalDb
    .prepare(
      "SELECT id, course_id, course_date, course_time, duration_hours, student_id, student_name, grade, subject, product_type, teacher_name, manager_name, attend_status, teacher_attend_at, paid_at, attended, charged FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ? ORDER BY course_date, COALESCE(course_time, ''), id",
    )
    .all(ownerId, month, head.snapshot_dt) as StoredRow[];
  const { start: monthStart, end: monthEnd } = bounds(month);
  const today = beijingIsoToday(options.now ?? new Date());
  const requested = options.asOf && isDate(options.asOf) ? options.asOf : today;
  const upper = requested > head.snapshot_dt ? head.snapshot_dt : requested;
  const asOf = upper < monthStart ? monthStart : upper > monthEnd ? monthEnd : upper;

  const weekKeys: string[] = [];
  for (let monday = mondayOf(monthStart); monday <= monthEnd; monday = addIsoDays(monday, 7)) weekKeys.push(monday);
  const weeks = weekKeys.map((weekStart) => ({
    weekStart,
    weekEnd: addIsoDays(weekStart, 6),
    label: weekStart.slice(5) + '–' + addIsoDays(weekStart, 6).slice(5),
  }));

  interface RowBuild extends FulfillmentRow {
    byWeek: Map<string, FulfillmentCell>;
  }
  const grouped = new Map<string, RowBuild>();
  const sessionInsert = (session: FulfillmentSession, source: StoredRow): void => {
    const studentId = textOrNull(source.student_id);
    const studentName = textOrNull(source.student_name) || '未填学生';
    const studentKey = studentId || 'missing-id:' + studentName;
    const subject = textOrNull(source.subject) || '（未填写科目）';
    const key = encodeURIComponent(studentKey) + '|' + encodeURIComponent(subject);
    let item = grouped.get(key);
    if (!item) {
      item = {
        key,
        studentKey,
        studentId,
        studentName,
        subject,
        grade: textOrNull(source.grade),
        manager: textOrNull(source.manager_name),
        productTypes: [],
        ...emptyCounts(),
        status: 'no_class',
        lastScheduledDate: null,
        monthClosing: false,
        cells: [],
        sessions: [],
        byWeek: new Map(),
      };
      grouped.set(key, item);
    }
    if (!item.manager) item.manager = textOrNull(source.manager_name);
    if (!item.grade) item.grade = textOrNull(source.grade);
    const product = textOrNull(source.product_type);
    if (product && !item.productTypes.includes(product)) item.productTypes.push(product);
    const weekStart = mondayOf(session.date);
    let cell = item.byWeek.get(weekStart);
    if (!cell) {
      cell = { weekStart, weekEnd: addIsoDays(weekStart, 6), ...emptyCounts(), status: 'no_class' };
      item.byWeek.set(weekStart, cell);
    }
    addSession(cell, session);
    cell.status = stateOf(cell);
    addSession(item, session);
    item.sessions.push(session);
    if (!item.lastScheduledDate || session.date > item.lastScheduledDate) item.lastScheduledDate = session.date;
  };

  for (const source of rows) {
    const date = dateOnly(source.course_date);
    if (!date || !date.startsWith(month + '-')) continue;
    const hours = hoursOf(source.duration_hours);
    const attended = Number(source.attended) === 1 && date <= asOf;
    const paidDate = dateOnly(clean(source.paid_at).slice(0, 10));
    const charged = attended && Number(source.charged) === 1 && paidDate !== null && paidDate <= asOf;
    const teacherSubmitted = Boolean(textOrNull(source.teacher_attend_at));
    let state: FulfillmentSessionState;
    if (date > asOf) state = 'scheduled';
    else if (charged) state = 'fulfilled';
    else if (attended) state = 'pending_charge';
    else if (date < asOf) state = teacherSubmitted ? 'overdue_confirm' : 'overdue_attendance';
    else state = 'pending_today';
    sessionInsert(
      {
        id: source.id,
        courseId: textOrNull(source.course_id),
        date,
        time: textOrNull(source.course_time),
        hours,
        attended,
        charged,
        paidAt: textOrNull(source.paid_at),
        teacherName: textOrNull(source.teacher_name),
        teachStatus: textOrNull(source.attend_status),
        teacherSubmitted,
        state,
      },
      source,
    );
  }

  const resultRows: FulfillmentRow[] = [];
  const stats = {
    ...emptyCounts(),
    pairs: 0,
    students: 0,
    issuePairs: 0,
    closingPairs: 0,
    chargedRatePct: null as number | null,
  };
  for (const build of grouped.values()) {
    const { byWeek, ...row } = build;
    row.cells = weeks.map(
      (week) =>
        byWeek.get(week.weekStart) ?? {
          weekStart: week.weekStart,
          weekEnd: week.weekEnd,
          ...emptyCounts(),
          status: 'no_class',
        },
    );
    row.status = stateOf(row);
    row.monthClosing =
      row.dueSessions > 0 &&
      row.chargedSessions === row.dueSessions &&
      row.upcomingSessions === 0 &&
      row.pendingTodaySessions === 0 &&
      row.lastScheduledDate !== null &&
      row.lastScheduledDate < monthEnd;
    row.productTypes.sort();
    resultRows.push(row);
    addCounts(stats, row);
    if (row.overdueSessions > 0 || row.pendingChargeSessions > 0) stats.issuePairs += 1;
    if (row.monthClosing) stats.closingPairs += 1;
  }
  resultRows.sort(
    (a, b) =>
      RANK[a.status] - RANK[b.status] ||
      b.overdueHours - a.overdueHours ||
      b.pendingChargeHours - a.pendingChargeHours ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.subject.localeCompare(b.subject, 'zh-CN'),
  );
  stats.pairs = resultRows.length;
  stats.students = new Set(resultRows.map((row) => row.studentKey)).size;
  stats.chargedRatePct = stats.dueHours > 0 ? round2((stats.chargedHours / stats.dueHours) * 100) : null;

  const notes = [
    '口径：本月已排课次来自当前账号该月最新逐节考勤快照（' +
      head.snapshot_dt +
      '）；一行对应一名学生的一节课，按学生 ID × 科目归并。',
    '仅统计快照中已经安排的课次。没有安排的学生不在这张表里，应到余额排课缺口或科次流失雷达查看，不能用这里判断有没有流失。',
    '截至 ' +
      asOf +
      '：已扣费要求老师提交、学管确认考勤，且扣费时间不晚于基准日；已考勤未扣费单列。课期早于基准日仍未确认考勤为逾期；基准日当天未确认单列，不提前算逾期。',
    '未来排课只作待履约安排，不算完成或失败。逐节小时来自课程时间段，是课次口径，不等同财务月结课消或实际到账金额。',
    stats.missingDurationSessions > 0
      ? '有 ' + stats.missingDurationSessions + ' 节课程时间段无法解析：节次照常计入，小时不完整，不补成 0 小时。'
      : '快照内所有课次均有可解析的课程时长。',
    '「本月收尾」只表示截至基准日应上课程均已扣费、快照中之后没有排课，且距月末仍有日期；系统没有用它推断合同提前结课、续科或退费。',
  ];
  return {
    month,
    monthStart,
    monthEnd,
    snapshotDate: head.snapshot_dt,
    fetchedAt: head.fetched_at,
    asOf,
    weeks,
    rows: resultRows,
    stats,
    notes,
  };
}
