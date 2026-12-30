/**
 * 余额排课缺口（只读本地快照）：
 *   取学管台账同一批次的有余额科次，对照同一批次本周、下周的活跃排课行。
 *   只把两周都没有排到的有余额科次列为缺口；停课 / 待开课单独归类。
 *
 * 关键口径：
 *   - 排课行的 subject 可能是「物理,数学」等多科合并值，判定是否已排时拆成科目标签；
 *     但该行 plan_hours 是整行合计，学生级计划小时按排课行只加一次，不摊到单科。
 *   - 余额取学管台账（学生×科已聚合），不重算学生总余额。
 *   - 本周或下周缺排课快照时返回 waiting，不把「没有快照」误报成「没排课」。
 */
import { renewalDb } from '../renewal/db.js';
import { getManagerLedger, type ManagerLedger, type ManagerLedgerStudent } from './managerLedger.js';
import { normalizedPair, readLastSettledDates } from './settlementDates.js';

const SUBJECT_SPLIT = /[,，、;；/]+/;

export interface BalanceGapSubject {
  subject: string;
  remainingHours: number;
  statuses: string[];
  productTypes: string[];
  /** 最近一条已结算且有实际课时的授课日期；未同步课次明细时为 null。 */
  lastSettledDate: string | null;
  /** BI 余额快照的最近变更日（YYYYMMDD），只作辅助，不是结算日。 */
  lastBalanceChangeDate: string | null;
}

export interface BalanceGapStudent {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  managerKey: string;
  managerNo: string | null;
  managerName: string | null;
  status: string;
  restHours: number | null;
  unallocatedHours: number;
  consumeHours: number;
  positiveSubjectCount: number;
  missingSubjects: BalanceGapSubject[];
  missingSubjectCount: number;
  missingHours: number;
  completeMissing: boolean;
  thisWeekPlanHours: number;
  nextWeekPlanHours: number;
}

export interface BalanceGapManager {
  managerKey: string;
  managerNo: string | null;
  managerName: string | null;
  inClassBalanceStudents: number;
  inClassMissingStudents: number;
  inClassCompleteMissingStudents: number;
  inClassMissingSubjects: number;
  inClassMissingHours: number;
  inClassCompleteMissingHours: number;
  stoppedMissingStudents: number;
  stoppedMissingSubjects: number;
  stoppedMissingHours: number;
  pendingMissingStudents: number;
  pendingMissingSubjects: number;
  pendingMissingHours: number;
}

export interface BalanceGapTotals {
  studentsWithPositiveBalance: number;
  positiveSubjects: number;
  inClassBalanceStudents: number;
  stoppedBalanceStudents: number;
  pendingBalanceStudents: number;
  inClassMissingStudents: number;
  inClassCompleteMissingStudents: number;
  inClassMissingSubjects: number;
  inClassMissingHours: number;
  inClassCompleteMissingHours: number;
  stoppedMissingStudents: number;
  stoppedMissingSubjects: number;
  stoppedMissingHours: number;
  pendingMissingStudents: number;
  pendingMissingSubjects: number;
  pendingMissingHours: number;
}

export interface BalanceGapWeekCoverage {
  weekStart: string;
  weekEnd: string;
  rows: number;
  activeRows: number;
  ready: boolean;
  fetchedAt: string | null;
}

export interface BalanceGapBoard {
  status: 'ready' | 'waiting';
  reportId: number;
  month: string | null;
  snapshotAt: string | null;
  today: string;
  thisWeek: { weekStart: string; weekEnd: string };
  nextWeek: { weekStart: string; weekEnd: string };
  coverage: { thisWeek: BalanceGapWeekCoverage; nextWeek: BalanceGapWeekCoverage };
  missingWeeks: string[];
  totals: BalanceGapTotals;
  managers: BalanceGapManager[];
  students: BalanceGapStudent[];
  note: string;
}

type PlanRow = {
  student_id: string | null;
  subject: string | null;
  week_start: string;
  plan_hours: number | null;
  course_num: number | null;
};
type CoverageRow = { rows: number; active_rows: number | null; fetched_at: string | null };

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
function localIsoDate(now: Date): string {
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}
function isoOfUtc(date: Date): string {
  return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate());
}
function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return isoOfUtc(date);
}

/** 以周一为一周起点；today 为本地自然日 YYYY-MM-DD。 */
export function balanceGapWeeks(today = localIsoDate(new Date())): {
  thisWeek: { weekStart: string; weekEnd: string };
  nextWeek: { weekStart: string; weekEnd: string };
} {
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const weekday = date.getUTCDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  date.setUTCDate(date.getUTCDate() + offset);
  const weekStart = isoOfUtc(date);
  const nextStart = addDaysIso(weekStart, 7);
  return {
    thisWeek: { weekStart, weekEnd: addDaysIso(weekStart, 6) },
    nextWeek: { weekStart: nextStart, weekEnd: addDaysIso(nextStart, 6) },
  };
}

function norm(value: string | null | undefined): string {
  return (value ?? '').trim();
}
function splitSubjects(value: string | null | undefined): string[] {
  return norm(value)
    .split(SUBJECT_SPLIT)
    .map((item) => item.trim())
    .filter(Boolean);
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function emptyTotals(): BalanceGapTotals {
  return {
    studentsWithPositiveBalance: 0,
    positiveSubjects: 0,
    inClassBalanceStudents: 0,
    stoppedBalanceStudents: 0,
    pendingBalanceStudents: 0,
    inClassMissingStudents: 0,
    inClassCompleteMissingStudents: 0,
    inClassMissingSubjects: 0,
    inClassMissingHours: 0,
    inClassCompleteMissingHours: 0,
    stoppedMissingStudents: 0,
    stoppedMissingSubjects: 0,
    stoppedMissingHours: 0,
    pendingMissingStudents: 0,
    pendingMissingSubjects: 0,
    pendingMissingHours: 0,
  };
}

function emptyManager(row: ManagerLedgerStudent): BalanceGapManager {
  return {
    managerKey: row.managerKey,
    managerNo: row.managerNo,
    managerName: row.managerName,
    inClassBalanceStudents: 0,
    inClassMissingStudents: 0,
    inClassCompleteMissingStudents: 0,
    inClassMissingSubjects: 0,
    inClassMissingHours: 0,
    inClassCompleteMissingHours: 0,
    stoppedMissingStudents: 0,
    stoppedMissingSubjects: 0,
    stoppedMissingHours: 0,
    pendingMissingStudents: 0,
    pendingMissingSubjects: 0,
    pendingMissingHours: 0,
  };
}

function coverageOf(reportId: number, week: { weekStart: string; weekEnd: string }): BalanceGapWeekCoverage {
  const row = renewalDb
    .prepare(
      `
    SELECT COUNT(*) AS rows,
           SUM(CASE WHEN COALESCE(plan_hours, 0) > 0 OR COALESCE(course_num, 0) > 0 THEN 1 ELSE 0 END) AS active_rows,
           MAX(fetched_at) AS fetched_at
    FROM renewal_plan_course WHERE report_id = ? AND week_start = ?
  `,
    )
    .get(reportId, week.weekStart) as CoverageRow | undefined;
  const rows = Number(row?.rows ?? 0);
  return {
    ...week,
    rows,
    activeRows: Number(row?.active_rows ?? 0),
    ready: rows > 0,
    fetchedAt: row?.fetched_at ?? null,
  };
}

const NOTE =
  '口径：余额取学管台账同一批次（学生×科已聚合），只核对剩余小时大于 0 的科次；排课取同一批次本周、下周活跃行（计划小时或课次大于 0）。同一排课行的学科字段可能是「物理,数学」等多科合并值，本看板拆成科目标签判断是否已排；该行计划小时只按排课行合计到学生，不拆分到单科。停课与待开课单独归类；缺任一周排课快照时不作缺口判断。上次已结算日期取已结算且实际课消小时大于 0 的最近授课日，无记录显示「—」，不拿排课计划或余额变动日代替。';

function assembleBoard(
  ledger: ManagerLedger,
  reportId: number,
  today: string,
  weeks: ReturnType<typeof balanceGapWeeks>,
  ownerId: number,
): BalanceGapBoard {
  const coverageThis = coverageOf(reportId, weeks.thisWeek);
  const coverageNext = coverageOf(reportId, weeks.nextWeek);
  const missingWeeks = [coverageThis, coverageNext].filter((item) => !item.ready).map((item) => item.weekStart);
  const base = {
    reportId,
    month: ledger.month,
    snapshotAt: ledger.snapshotAt,
    today,
    thisWeek: weeks.thisWeek,
    nextWeek: weeks.nextWeek,
    coverage: { thisWeek: coverageThis, nextWeek: coverageNext },
    missingWeeks,
    note: NOTE,
  };
  if (missingWeeks.length > 0) {
    return { ...base, status: 'waiting', totals: emptyTotals(), managers: [], students: [] };
  }

  const planRows = renewalDb
    .prepare(
      `
    SELECT student_id, subject, week_start, plan_hours, course_num
    FROM renewal_plan_course
    WHERE report_id = ? AND week_start IN (?, ?)
      AND (COALESCE(plan_hours, 0) > 0 OR COALESCE(course_num, 0) > 0)
  `,
    )
    .all(reportId, weeks.thisWeek.weekStart, weeks.nextWeek.weekStart) as PlanRow[];

  const pairScheduled = new Map<string, { thisWeek: boolean; nextWeek: boolean }>();
  const studentPlanHours = new Map<string, { thisWeek: number; nextWeek: number }>();
  for (const row of planRows) {
    const studentId = norm(row.student_id);
    if (!studentId) continue;
    const isThis = row.week_start === weeks.thisWeek.weekStart;
    const hours = studentPlanHours.get(studentId) ?? { thisWeek: 0, nextWeek: 0 };
    if (isThis) hours.thisWeek += Number(row.plan_hours ?? 0);
    else hours.nextWeek += Number(row.plan_hours ?? 0);
    studentPlanHours.set(studentId, hours);
    for (const subject of splitSubjects(row.subject)) {
      const key = studentId + '\u0001' + subject;
      const flags = pairScheduled.get(key) ?? { thisWeek: false, nextWeek: false };
      if (isThis) flags.thisWeek = true;
      else flags.nextWeek = true;
      pairScheduled.set(key, flags);
    }
  }

  const lastSettled = readLastSettledDates(ownerId);
  const totals = emptyTotals();
  const managerMap = new Map<string, BalanceGapManager>();
  const students: BalanceGapStudent[] = [];
  const managerFor = (row: ManagerLedgerStudent): BalanceGapManager => {
    const existing = managerMap.get(row.managerKey);
    if (existing) return existing;
    const created = emptyManager(row);
    managerMap.set(row.managerKey, created);
    return created;
  };

  for (const row of ledger.students) {
    const positive = row.subjects.filter((subject) => subject.remainingHours !== null && subject.remainingHours > 0);
    if (positive.length === 0) continue;
    totals.studentsWithPositiveBalance++;
    totals.positiveSubjects += positive.length;
    const manager = managerFor(row);
    if (row.status === '在读') {
      totals.inClassBalanceStudents++;
      manager.inClassBalanceStudents++;
    } else if (row.status === '停课') totals.stoppedBalanceStudents++;
    else if (row.status === '待开课') totals.pendingBalanceStudents++;

    const missing = positive
      .filter((subject) => {
        const flags = pairScheduled.get(norm(row.studentId) + '\u0001' + norm(subject.subject));
        return !(flags && (flags.thisWeek || flags.nextWeek));
      })
      .map((subject) => ({
        subject: norm(subject.subject) || '（未填科目）',
        remainingHours: Number(subject.remainingHours),
        statuses: subject.statuses,
        productTypes: subject.productTypes,
        lastSettledDate: lastSettled.get(normalizedPair(row.studentId, subject.subject)) ?? null,
        lastBalanceChangeDate: subject.lastChangeDate ?? null,
      }))
      .sort((a, b) => b.remainingHours - a.remainingHours || a.subject.localeCompare(b.subject, 'zh-CN'));
    if (missing.length === 0) continue;
    const missingHours = round2(missing.reduce((sum, subject) => sum + subject.remainingHours, 0));
    const complete = missing.length === positive.length;
    const plan = studentPlanHours.get(norm(row.studentId)) ?? { thisWeek: 0, nextWeek: 0 };
    const missingStudents =
      row.status === '在读' || row.status === '停课' || row.status === '待开课' ? missing.length : 0;
    if (missingStudents === 0) continue;

    if (row.status === '在读') {
      totals.inClassMissingStudents++;
      totals.inClassMissingSubjects += missing.length;
      totals.inClassMissingHours = round2(totals.inClassMissingHours + missingHours);
      if (complete) {
        totals.inClassCompleteMissingStudents++;
        totals.inClassCompleteMissingHours = round2(totals.inClassCompleteMissingHours + missingHours);
      }
      manager.inClassMissingStudents++;
      manager.inClassMissingSubjects += missing.length;
      manager.inClassMissingHours = round2(manager.inClassMissingHours + missingHours);
      if (complete) {
        manager.inClassCompleteMissingStudents++;
        manager.inClassCompleteMissingHours = round2(manager.inClassCompleteMissingHours + missingHours);
      }
    } else if (row.status === '停课') {
      totals.stoppedMissingStudents++;
      totals.stoppedMissingSubjects += missing.length;
      totals.stoppedMissingHours = round2(totals.stoppedMissingHours + missingHours);
      manager.stoppedMissingStudents++;
      manager.stoppedMissingSubjects += missing.length;
      manager.stoppedMissingHours = round2(manager.stoppedMissingHours + missingHours);
    } else {
      totals.pendingMissingStudents++;
      totals.pendingMissingSubjects += missing.length;
      totals.pendingMissingHours = round2(totals.pendingMissingHours + missingHours);
      manager.pendingMissingStudents++;
      manager.pendingMissingSubjects += missing.length;
      manager.pendingMissingHours = round2(manager.pendingMissingHours + missingHours);
    }

    students.push({
      key: row.key,
      studentId: row.studentId,
      studentName: row.studentName,
      grade: row.grade,
      managerKey: row.managerKey,
      managerNo: row.managerNo,
      managerName: row.managerName,
      status: row.status,
      restHours: row.restHours,
      unallocatedHours: row.unallocatedHours,
      consumeHours: row.consumeHours,
      positiveSubjectCount: positive.length,
      missingSubjects: missing,
      missingSubjectCount: missing.length,
      missingHours,
      completeMissing: complete,
      thisWeekPlanHours: round2(plan.thisWeek),
      nextWeekPlanHours: round2(plan.nextWeek),
    });
  }

  const statusOrder: Record<string, number> = { 在读: 0, 停课: 1, 待开课: 2 };
  students.sort(
    (a, b) =>
      (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) ||
      b.missingHours - a.missingHours ||
      a.studentName.localeCompare(b.studentName, 'zh-CN'),
  );
  const managers = [...managerMap.values()]
    .filter((item) => item.inClassMissingStudents + item.stoppedMissingStudents + item.pendingMissingStudents > 0)
    .sort(
      (a, b) =>
        b.inClassMissingHours - a.inClassMissingHours ||
        b.inClassMissingSubjects - a.inClassMissingSubjects ||
        b.stoppedMissingHours - a.stoppedMissingHours ||
        b.pendingMissingHours - a.pendingMissingHours ||
        (a.managerName || '未分配学管').localeCompare(b.managerName || '未分配学管', 'zh-CN'),
    );

  return { ...base, status: 'ready', totals, managers, students };
}

export function getBalanceGapBoard(
  userId: number,
  requestedReportId?: number | null,
  today?: string,
): BalanceGapBoard | null {
  const ledger = getManagerLedger(userId, requestedReportId);
  if (!ledger) return null;
  const day = today ?? localIsoDate(new Date());
  return assembleBoard(ledger, ledger.reportId, day, balanceGapWeeks(day), userId);
}
