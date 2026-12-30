import { renewalDb } from './db.js';
import { groupOfSubject } from '../operations/monthlyFacts.js';

/**
 * 停课复课清单：一位学生一个停课科目一行。
 *
 * 数据来源与口径（页面顶部口径条会原样写明，别在这里偷偷兜底）：
 *   1) 停课科次只认最新余额快照里 subject_status='停课' 的科目；
 *   2) 学生级状态=停课、但余额里没有任何停课科目的学生（余额已被清空）单独补一行「整生停课」；
 *   3) 停课天数取停课事件（新增停课/停课激活）里该学生该科目最早的业务日期，没有事件就留空，不拿快照日期倒推；
 *   4) 最近课消取考勤快照里 charged=1 的最大课程日期；停课学生大多为空，空就是「一直没有上课」。
 */

export const PAUSED_SUBJECT_UNKNOWN = '（整生停课）';
const STOP_EVENT_STATUSES = ['停课激活', '新增停课'] as const;
export const PAUSED_HIGH_DAYS = 30;

export type PausedTier = 'high' | 'watch' | 'unknown';

export interface PausedUnitRow {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  subject: string;
  group: string;
  productType: string | null;
  remainingHours: number;
  studentRemainingHours: number;
  studentStatus: string | null;
  pausedSource: 'subject' | 'student';
  stopStartDate: string | null;
  pausedDays: number | null;
  lastChargedDate: string | null;
  idleDays: number | null;
  lastPlanWeekStart: string | null;
  lastPlanHours: number | null;
  tier: PausedTier;
  /** 停课状态与数据冲突：近两周还扣过课时或还有排课，说明状态可能没更新，先核对再催 */
  conflict: boolean;
}

export interface PausedStudentsPayload {
  rows: PausedUnitRow[];
  totals: {
    units: number;
    students: number;
    hours: number;
    withStopDate: number;
    over30Days: number;
    over30Hours: number;
  };
  meta: {
    snapshotDate: string | null;
    balanceSnapshot: string | null;
    stopEvents: number;
    lastChargedRows: number;
    /** 台账口径（学生状态=停课）的数，用来解释两个口径为什么不一样 */
    registerPausedStudents: number;
    registerPausedHours: number;
    note: string;
  };
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function daysBetween(from: string, to: string): number | null {
  const start = Date.parse(from + 'T00:00:00Z');
  const end = Date.parse(to + 'T00:00:00Z');
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function latestSnapshot(table: string, reportId: number): string | null {
  const row = renewalDb.prepare(`SELECT MAX(snapshot_dt) AS dt FROM ${table} WHERE report_id = ?`).get(reportId) as
    { dt: string | null } | undefined;
  return row?.dt ?? null;
}

/** 近两周还有课消或还有排课：停课状态和数据对不上，先核对再催 */
function isConflicted(chargedDate: string | null, planWeekStart: string | null, asOf: string | null): boolean {
  if (!asOf) return false;
  const chargedDays = chargedDate ? daysBetween(chargedDate, asOf) : null;
  if (chargedDays != null && chargedDays <= 14) return true;
  const planDays = planWeekStart ? daysBetween(planWeekStart, asOf) : null;
  return planDays != null && planDays <= 14;
}

export function getPausedStudents(reportId: number): PausedStudentsPayload {
  const ownerId =
    (
      renewalDb.prepare('SELECT uploaded_by FROM renewal_report WHERE id = ?').get(reportId) as
        { uploaded_by: number | null } | undefined
    )?.uploaded_by ?? 1;
  const registerSnapshot = latestSnapshot('renewal_student_register', reportId);
  const balanceSnapshot = latestSnapshot('renewal_plan_balance', reportId);

  const registers = registerSnapshot
    ? renewalDb
        .prepare(
          'SELECT student_id, student_name, grade, manager, manager_no, student_status, rest_quantity FROM renewal_student_register WHERE report_id = ? AND snapshot_dt = ?',
        )
        .all(reportId, registerSnapshot)
    : [];
  const registerByStudent = new Map<string, Record<string, unknown>>();
  for (const row of registers as Record<string, unknown>[]) {
    const id = str(row.student_id);
    if (id) registerByStudent.set(id, row);
  }

  const balances = balanceSnapshot
    ? renewalDb
        .prepare(
          'SELECT student_id, student_name, grade, manager, manager_no, subject, subject_status, course_product, remaining_hours FROM renewal_plan_balance WHERE report_id = ? AND snapshot_dt = ?',
        )
        .all(reportId, balanceSnapshot)
    : [];
  const studentHours = new Map<string, number>();
  for (const row of balances as Record<string, unknown>[]) {
    const id = str(row.student_id);
    studentHours.set(id, (studentHours.get(id) ?? 0) + num(row.remaining_hours));
  }

  // 停课事件：只认停课类状态，按 学生+科目 取最早一条作为停课起点
  const events = renewalDb
    .prepare(
      `SELECT student_id, subject, biz_date FROM renewal_active_stop_event WHERE owner_id = ? AND status IN (${STOP_EVENT_STATUSES.map(() => '?').join(',')})`,
    )
    .all(ownerId, ...STOP_EVENT_STATUSES) as Record<string, unknown>[];
  const stopStart = new Map<string, string>();
  // 学生级最早停课日期：整生停课那一行没有科目可对，只能按学生取最早的一条
  const stopStartByStudent = new Map<string, string>();
  for (const row of events) {
    const id = str(row.student_id);
    const subject = str(row.subject);
    const date = str(row.biz_date);
    if (!id || !subject || !date) continue;
    const key = id + '\u0001' + subject;
    const current = stopStart.get(key);
    if (!current || date < current) stopStart.set(key, date);
    const studentCurrent = stopStartByStudent.get(id);
    if (!studentCurrent || date < studentCurrent) stopStartByStudent.set(id, date);
  }

  // 最近一次真正扣课时：charged=1 的最大课程日期
  const charged = renewalDb
    .prepare(
      'SELECT student_id, MAX(course_date) AS dt FROM renewal_personal_attendance WHERE owner_id = ? AND charged = 1 GROUP BY student_id',
    )
    .all(ownerId) as Record<string, unknown>[];
  const lastCharged = new Map<string, string>();
  for (const row of charged) {
    const id = str(row.student_id);
    const date = str(row.dt);
    if (id && date) lastCharged.set(id, date);
  }

  // 最近一次还有排课的周：判断是不是「课还在排，只是没来上」
  const plans = renewalDb
    .prepare(
      'SELECT student_id, week_start, SUM(plan_hours) AS hours FROM renewal_plan_course WHERE report_id = ? AND plan_hours > 0 GROUP BY student_id, week_start',
    )
    .all(reportId) as Record<string, unknown>[];
  const lastPlan = new Map<string, { weekStart: string; hours: number }>();
  for (const row of plans) {
    const id = str(row.student_id);
    const weekStart = str(row.week_start);
    if (!id || !weekStart) continue;
    const current = lastPlan.get(id);
    if (!current || weekStart > current.weekStart) lastPlan.set(id, { weekStart, hours: round2(num(row.hours)) });
  }

  const rows: PausedUnitRow[] = [];
  const covered = new Set<string>();
  // 「今天」取所有证据里最新的那个日期：余额快照常常比考勤/排课旧几天，
  // 若按旧快照算，快照之后才发生的课消会算成负数天（显示「0 天前」），读起来像今天刚扣过。
  const asOf = [registerSnapshot, balanceSnapshot, ...lastCharged.values(), ...plans.map((row) => str(row.week_start))]
    .filter((value): value is string => Boolean(value))
    .reduce<string | null>((latest, value) => (!latest || value > latest ? value : latest), null);

  for (const row of balances as Record<string, unknown>[]) {
    if (str(row.subject_status) !== '停课') continue;
    const id = str(row.student_id);
    const subject = str(row.subject) || '（未填科目）';
    covered.add(id);
    const register = registerByStudent.get(id);
    const manager = str(row.manager) || str(register?.manager) || null;
    const stop = stopStart.get(id + '\u0001' + subject) ?? null;
    const pausedDays = stop && asOf ? daysBetween(stop, asOf) : null;
    const chargedDate = lastCharged.get(id) ?? null;
    rows.push({
      key: id + '\u0001' + subject,
      studentId: id,
      studentName: str(row.student_name) || str(register?.student_name) || id,
      grade: str(row.grade) || str(register?.grade) || null,
      manager,
      managerNo: str(row.manager_no) || str(register?.manager_no) || null,
      subject,
      group: groupOfSubject(subject) ?? '未归类科组',
      productType: str(row.course_product) || null,
      remainingHours: round2(num(row.remaining_hours)),
      studentRemainingHours: round2(studentHours.get(id) ?? num(register?.rest_quantity)),
      studentStatus: str(register?.student_status) || null,
      pausedSource: 'subject',
      stopStartDate: stop,
      pausedDays,
      lastChargedDate: chargedDate,
      idleDays: chargedDate && asOf ? daysBetween(chargedDate, asOf) : null,
      lastPlanWeekStart: lastPlan.get(id)?.weekStart ?? null,
      lastPlanHours: lastPlan.get(id)?.hours ?? null,
      tier: pausedDays == null ? 'unknown' : pausedDays >= PAUSED_HIGH_DAYS ? 'high' : 'watch',
      conflict: isConflicted(chargedDate, lastPlan.get(id)?.weekStart ?? null, asOf),
    });
  }

  // 学生级停课但余额里没有任何停课科目：余额已被清空，单独补一行，避免整生停课从名单里消失
  for (const row of registers as Record<string, unknown>[]) {
    if (str(row.student_status) !== '停课') continue;
    const id = str(row.student_id);
    if (!id || covered.has(id)) continue;
    const stop = stopStartByStudent.get(id) ?? null;
    const pausedDays = stop && asOf ? daysBetween(stop, asOf) : null;
    const chargedDate = lastCharged.get(id) ?? null;
    rows.push({
      key: id + '\u0001' + PAUSED_SUBJECT_UNKNOWN,
      studentId: id,
      studentName: str(row.student_name) || id,
      grade: str(row.grade) || null,
      manager: str(row.manager) || null,
      managerNo: str(row.manager_no) || null,
      subject: PAUSED_SUBJECT_UNKNOWN,
      group: '未归类科组',
      productType: null,
      remainingHours: round2(num(row.rest_quantity)),
      studentRemainingHours: round2(num(row.rest_quantity)),
      studentStatus: '停课',
      pausedSource: 'student',
      stopStartDate: stop,
      pausedDays,
      lastChargedDate: chargedDate,
      idleDays: chargedDate && asOf ? daysBetween(chargedDate, asOf) : null,
      lastPlanWeekStart: lastPlan.get(id)?.weekStart ?? null,
      lastPlanHours: lastPlan.get(id)?.hours ?? null,
      tier: pausedDays == null ? 'unknown' : pausedDays >= PAUSED_HIGH_DAYS ? 'high' : 'watch',
      conflict: isConflicted(chargedDate, lastPlan.get(id)?.weekStart ?? null, asOf),
    });
  }

  rows.sort(
    (a, b) =>
      b.remainingHours - a.remainingHours ||
      (b.pausedDays ?? -1) - (a.pausedDays ?? -1) ||
      a.studentName.localeCompare(b.studentName, 'zh-Hans-CN') ||
      a.subject.localeCompare(b.subject, 'zh-Hans-CN'),
  );

  const hours = round2(rows.reduce((sum, row) => sum + row.remainingHours, 0));
  const over30 = rows.filter((row) => row.tier === 'high');
  const registerPaused = (registers as Record<string, unknown>[]).filter((row) => str(row.student_status) === '停课');
  const students = new Set(rows.map((row) => row.studentId));
  const withStopDate = rows.filter((row) => row.stopStartDate).length;

  return {
    rows,
    totals: {
      units: rows.length,
      students: students.size,
      hours,
      withStopDate,
      over30Days: over30.length,
      over30Hours: round2(over30.reduce((sum, row) => sum + row.remainingHours, 0)),
    },
    meta: {
      snapshotDate: registerSnapshot,
      balanceSnapshot,
      stopEvents: events.length,
      lastChargedRows: charged.length,
      registerPausedStudents: registerPaused.length,
      registerPausedHours: round2(registerPaused.reduce((sum, row) => sum + num(row.rest_quantity), 0)),
      note:
        withStopDate < rows.length
          ? `有 ${rows.length - withStopDate} 个停课科次查不到停课事件，停课天数留空而不是按快照日期倒推。`
          : '',
    },
  };
}
