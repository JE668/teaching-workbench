import { renewalDb } from './db.js';
import { addDays, isoToday, planWindows } from './biPlan.js';

/** 第一版科次流失雷达：只把有余额的在读科次纳入观察，缺快照时不把未知当成零。 */
export const CHURN_LOW_HOURS = 2;
export const CHURN_HIGH_BALANCE_HOURS = 10;

export type ChurnRiskLevel = 'silent' | 'low_efficiency' | 'pending';
export type ChurnRiskTag = 'silent' | 'low_efficiency' | 'pending_coverage';
export type ChurnRecoveryReason = 'actual_consumption_recovered' | 'actual_consumption_resumed' | 'scheduled_recovery';

export interface ChurnRadarRow {
  key: string;
  pairKey: string;
  studentKey: string;
  studentId: string;
  studentName: string;
  owner: string;
  grade: string | null;
  subject: string;
  remainingHours: number;
  previousWeekHours: number | null;
  lastWeekHours: number | null;
  twoWeekAverageHours: number | null;
  lastChargedDate: string | null;
  zeroChargeWeeks: number | null;
  scheduledThisWeek: boolean | null;
  scheduledNextWeek: boolean | null;
  riskLevel: ChurnRiskLevel;
  riskTags: ChurnRiskTag[];
  pendingReasons: string[];
  riskReason: string;
  advice: string;
}

export interface ChurnRadarStats {
  activePairs: number;
  activeStudents: number;
  silentPairs: number;
  silentStudents: number;
  silentHours: number;
  highBalancePairs: number;
  lowEfficiencyPairs: number;
  confirmedRiskPairs: number;
  confirmedRiskStudents: number;
  pendingPairs: number;
}

export interface ChurnRadarPayload {
  reportId: number;
  date: string;
  status: 'ready' | 'no_balance';
  reason: string | null;
  balanceSnapshotDate: string | null;
  weeks: {
    previous: { start: string; end: string };
    last: { start: string; end: string };
    current: { start: string; end: string };
    next: { start: string; end: string };
  };
  attendanceSnapshots: Array<{ weekStart: string; snapshotDate: string }>;
  thresholds: { lowHours: number; highBalanceHours: number };
  rows: ChurnRadarRow[];
  stats: ChurnRadarStats;
  generatedAt: string;
}

export interface ChurnEvaluation {
  radar: ChurnRadarPayload;
  /** 只有来源完整且出现恢复的正证据，才给旧行动自动闭环的理由。 */
  recovery: Map<string, ChurnRecoveryReason>;
  activePairKeys: Set<string>;
}

interface BalancePair {
  pairKey: string;
  studentId: string;
  studentName: string;
  owner: string;
  grade: string | null;
  subject: string;
  remainingHours: number;
}

interface AttendanceFacts {
  hoursByPair: Map<string, number>;
  ambiguous: Set<string>;
  snapshotDate: string;
}

function clean(value: unknown): string {
  return value === null || value === undefined
    ? ''
    : String(value)
        .replace(/\u3000/g, ' ')
        .trim();
}
function normalizeSubject(value: unknown): string {
  return clean(value).normalize('NFKC').replace(/\s+/g, '');
}
function subjectTokens(value: unknown): string[] {
  const tokens = clean(value)
    .normalize('NFKC')
    .split(/[,，、;；/|]/)
    .map(normalizeSubject)
    .filter(Boolean);
  return [...new Set(tokens)];
}
function pairKeyOf(studentId: string, subjectKey: string): string {
  return encodeURIComponent(studentId) + '|' + encodeURIComponent(subjectKey);
}
function actionKeyOf(level: 'silent' | 'low', pairKey: string): string {
  return 'churn:' + level + ':' + pairKey;
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
function fmt(value: number): string {
  return String(round2(value));
}
function monthLastDay(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}
function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return parsed.getFullYear() + '-' + pad(parsed.getMonth() + 1) + '-' + pad(parsed.getDate()) === value ? value : null;
}

function hasPlanRows(reportId: number, weekStart: string): boolean {
  return Boolean(
    renewalDb
      .prepare('SELECT 1 AS ok FROM renewal_plan_course WHERE report_id = ? AND week_start = ? LIMIT 1')
      .get(reportId, weekStart),
  );
}

/** 与周均 C 名单相同的快照门槛：覆盖到的每个自然月都有晚于周末的快照、该周存在已扣费行、且行都有合法时长。 */
function attendanceWeekFacts(ownerId: number, weekStart: string, weekEnd: string): AttendanceFacts | null {
  const months: string[] = [];
  for (let cursor = weekStart; cursor <= weekEnd;) {
    const month = cursor.slice(0, 7);
    if (!months.includes(month)) months.push(month);
    cursor = addDays(monthLastDay(month), 1);
  }
  const marks = months.map(() => '?').join(',');
  const owners = renewalDb
    .prepare(
      'SELECT owner_id, MAX(fetched_at) AS fetched_at FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month IN (' +
        marks +
        ') GROUP BY owner_id ORDER BY fetched_at DESC, owner_id ASC',
    )
    .all(ownerId, ...months) as Array<{ owner_id: number; fetched_at: string }>;
  for (const owner of owners) {
    const snapshots: Array<{ month: string; snapshotDate: string }> = [];
    let covered = true;
    for (const month of months) {
      const coverageEnd = weekEnd < monthLastDay(month) ? weekEnd : monthLastDay(month);
      const head = renewalDb
        .prepare(
          'SELECT snapshot_dt FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt > ? ORDER BY snapshot_dt DESC, fetched_at DESC LIMIT 1',
        )
        .get(owner.owner_id, month, coverageEnd) as { snapshot_dt: string } | undefined;
      if (!head) {
        covered = false;
        break;
      }
      snapshots.push({ month, snapshotDate: head.snapshot_dt });
    }
    if (!covered) continue;
    const hoursByPair = new Map<string, number>();
    const ambiguous = new Set<string>();
    let chargedRows = 0;
    let invalid = false;
    for (const snap of snapshots) {
      const rows = renewalDb
        .prepare(
          'SELECT student_id, subject, duration_hours FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ? AND course_date >= ? AND course_date <= ? AND charged = 1',
        )
        .all(owner.owner_id, snap.month, snap.snapshotDate, weekStart, weekEnd) as Array<{
        student_id: string | null;
        subject: string | null;
        duration_hours: number | null;
      }>;
      for (const row of rows) {
        const studentId = clean(row.student_id);
        if (!studentId || row.duration_hours === null || !Number.isFinite(row.duration_hours)) {
          invalid = true;
          break;
        }
        chargedRows += 1;
        const tokens = subjectTokens(row.subject);
        if (tokens.length === 1) {
          const key = pairKeyOf(studentId, tokens[0]);
          hoursByPair.set(key, (hoursByPair.get(key) ?? 0) + row.duration_hours);
        } else if (tokens.length > 1) {
          // 多科合并的考勤时长无法可靠拆分到单科，不能把其他科算成 0h。
          for (const token of tokens) ambiguous.add(pairKeyOf(studentId, token));
        }
      }
      if (invalid) break;
    }
    if (invalid || chargedRows === 0) continue;
    const snapshotDate = snapshots.reduce(
      (latest, item) => (item.snapshotDate > latest ? item.snapshotDate : latest),
      '',
    );
    return { hoursByPair, ambiguous, snapshotDate };
  }
  return null;
}

function scheduledPairs(reportId: number, weekStart: string): Set<string> {
  const rows = renewalDb
    .prepare(
      'SELECT student_id, subject FROM renewal_plan_course WHERE report_id = ? AND week_start = ? AND (COALESCE(plan_hours, 0) > 0 OR COALESCE(course_num, 0) > 0)',
    )
    .all(reportId, weekStart) as Array<{ student_id: string | null; subject: string | null }>;
  const pairs = new Set<string>();
  for (const row of rows) {
    const studentId = clean(row.student_id);
    if (!studentId) continue;
    for (const token of subjectTokens(row.subject)) pairs.add(pairKeyOf(studentId, token));
  }
  return pairs;
}

function lastChargedDates(ownerId: number): Map<string, string> {
  const rows = renewalDb
    .prepare(
      'SELECT student_id, subject, MAX(course_date) AS last_date FROM renewal_personal_attendance WHERE owner_id = ? AND charged = 1 GROUP BY student_id, subject',
    )
    .all(ownerId) as Array<{ student_id: string | null; subject: string | null; last_date: string | null }>;
  const dates = new Map<string, string>();
  for (const row of rows) {
    const studentId = clean(row.student_id);
    if (!studentId || !row.last_date) continue;
    for (const token of subjectTokens(row.subject)) {
      const key = pairKeyOf(studentId, token);
      if (!dates.has(key) || row.last_date > dates.get(key)!) dates.set(key, row.last_date);
    }
  }
  return dates;
}

function emptyStats(): ChurnRadarStats {
  return {
    activePairs: 0,
    activeStudents: 0,
    silentPairs: 0,
    silentStudents: 0,
    silentHours: 0,
    highBalancePairs: 0,
    lowEfficiencyPairs: 0,
    confirmedRiskPairs: 0,
    confirmedRiskStudents: 0,
    pendingPairs: 0,
  };
}

export function evaluateChurnRadar(reportId: number, dateInput?: string): ChurnEvaluation {
  const date = validDate(dateInput) ?? isoToday();
  const report = renewalDb.prepare('SELECT uploaded_by FROM renewal_report WHERE id = ?').get(reportId) as
    { uploaded_by: number | null } | undefined;
  const ownerId = report?.uploaded_by ?? 1;
  const windows = planWindows(date);
  const previous = { start: addDays(windows[0].start, -7), end: addDays(windows[0].start, -1) };
  const last = windows[0];
  const current = windows[1];
  const next = windows[2];
  const recovery = new Map<string, ChurnRecoveryReason>();
  const activePairKeys = new Set<string>();
  const snapshotRow = renewalDb
    .prepare('SELECT MAX(snapshot_dt) AS snapshot_date FROM renewal_plan_balance WHERE report_id = ?')
    .get(reportId) as { snapshot_date: string | null } | undefined;
  const balanceSnapshotDate = snapshotRow?.snapshot_date ?? null;
  const base = {
    reportId,
    date,
    weeks: { previous, last, current, next },
    thresholds: { lowHours: CHURN_LOW_HOURS, highBalanceHours: CHURN_HIGH_BALANCE_HOURS },
    generatedAt: new Date().toISOString(),
  };
  if (!balanceSnapshotDate) {
    return {
      radar: {
        ...base,
        status: 'no_balance',
        reason: '这个批次还没有科目余额快照，先同步学生科目状态明细。',
        balanceSnapshotDate: null,
        attendanceSnapshots: [],
        rows: [],
        stats: emptyStats(),
      },
      recovery,
      activePairKeys,
    };
  }

  const balances = renewalDb
    .prepare(
      "SELECT student_id, student_name, grade, manager, subject, remaining_hours FROM renewal_plan_balance WHERE report_id = ? AND snapshot_dt = ? AND TRIM(subject_status) = '在读' AND remaining_hours > 0",
    )
    .all(reportId, balanceSnapshotDate) as Array<{
    student_id: string | null;
    student_name: string | null;
    grade: string | null;
    manager: string | null;
    subject: string | null;
    remaining_hours: number | null;
  }>;
  const pairs = new Map<string, BalancePair>();
  for (const row of balances) {
    const studentId = clean(row.student_id);
    const subject = clean(row.subject);
    const subjectKey = normalizeSubject(subject);
    const remaining = Number(row.remaining_hours);
    if (
      !studentId ||
      !subjectKey ||
      ['其他', '未知', '无'].includes(subjectKey) ||
      !Number.isFinite(remaining) ||
      remaining <= 0
    )
      continue;
    const pairKey = pairKeyOf(studentId, subjectKey);
    const existing = pairs.get(pairKey);
    if (existing) {
      existing.remainingHours += remaining;
      if (!existing.studentName && clean(row.student_name)) existing.studentName = clean(row.student_name);
      if (!existing.owner && clean(row.manager)) existing.owner = clean(row.manager);
      if (!existing.grade && clean(row.grade)) existing.grade = clean(row.grade);
    } else {
      pairs.set(pairKey, {
        pairKey,
        studentId,
        studentName: clean(row.student_name) || '未填学生',
        owner: clean(row.manager) || '未分配',
        grade: clean(row.grade) || null,
        subject,
        remainingHours: remaining,
      });
    }
  }
  for (const pair of pairs.values()) {
    pair.remainingHours = round2(pair.remainingHours);
    activePairKeys.add(pair.pairKey);
  }

  const previousFacts = attendanceWeekFacts(ownerId, previous.start, previous.end);
  const lastFacts = attendanceWeekFacts(ownerId, last.start, last.end);
  const attendanceSnapshots: Array<{ weekStart: string; snapshotDate: string }> = [];
  if (previousFacts) attendanceSnapshots.push({ weekStart: previous.start, snapshotDate: previousFacts.snapshotDate });
  if (lastFacts) attendanceSnapshots.push({ weekStart: last.start, snapshotDate: lastFacts.snapshotDate });
  const previousPlanReady = hasPlanRows(reportId, current.start);
  const nextPlanReady = hasPlanRows(reportId, next.start);
  const thisScheduled = previousPlanReady ? scheduledPairs(reportId, current.start) : new Set<string>();
  const nextScheduled = nextPlanReady ? scheduledPairs(reportId, next.start) : new Set<string>();
  const chargedDates = lastChargedDates(ownerId);
  const rows: ChurnRadarRow[] = [];

  for (const pair of pairs.values()) {
    const baseRow = {
      pairKey: pair.pairKey,
      studentKey: 'id:' + pair.studentId,
      studentId: pair.studentId,
      studentName: pair.studentName,
      owner: pair.owner,
      grade: pair.grade,
      subject: pair.subject,
      remainingHours: pair.remainingHours,
      lastChargedDate: chargedDates.get(pair.pairKey) ?? null,
    };
    const pendingReasons: string[] = [];
    if (!previousFacts)
      pendingReasons.push('缺上上周（' + previous.start + ' ~ ' + previous.end + '）完整逐节考勤快照');
    if (!lastFacts) pendingReasons.push('缺上周（' + last.start + ' ~ ' + last.end + '）完整逐节考勤快照');
    const prevAmbiguous = Boolean(previousFacts?.ambiguous.has(pair.pairKey));
    const lastAmbiguous = Boolean(lastFacts?.ambiguous.has(pair.pairKey));
    if (prevAmbiguous) pendingReasons.push('上上周考勤为多科合并记录，无法准确归属单科课时');
    if (lastAmbiguous) pendingReasons.push('上周考勤为多科合并记录，无法准确归属单科课时');
    if (!previousPlanReady) pendingReasons.push('缺本周（' + current.start + ' ~ ' + current.end + '）排课快照');
    if (!nextPlanReady) pendingReasons.push('缺下周（' + next.start + ' ~ ' + next.end + '）排课快照');
    const thisWeek = previousPlanReady ? thisScheduled.has(pair.pairKey) : null;
    const nextWeek = nextPlanReady ? nextScheduled.has(pair.pairKey) : null;
    const scheduled = thisWeek === true || nextWeek === true;
    const attendanceReady = Boolean(previousFacts && lastFacts) && !prevAmbiguous && !lastAmbiguous;
    if (!attendanceReady || !previousFacts || !lastFacts) {
      rows.push({
        ...baseRow,
        key: '',
        previousWeekHours: null,
        lastWeekHours: null,
        twoWeekAverageHours: null,
        zeroChargeWeeks: null,
        scheduledThisWeek: thisWeek,
        scheduledNextWeek: nextWeek,
        riskLevel: 'pending',
        riskTags: ['pending_coverage'],
        pendingReasons,
        riskReason: pendingReasons.join('；'),
        advice: '先补齐完整快照再判断；未确认前不要按零课消催办。',
      });
      continue;
    }
    const previousHours = round2(previousFacts.hoursByPair.get(pair.pairKey) ?? 0);
    const lastHours = round2(lastFacts.hoursByPair.get(pair.pairKey) ?? 0);
    const average = round2((previousHours + lastHours) / 2);
    const low = previousHours < CHURN_LOW_HOURS && lastHours < CHURN_LOW_HOURS;
    const zeroChargeWeeks = lastHours === 0 ? (previousHours === 0 ? 2 : 1) : 0;
    const common = {
      ...baseRow,
      previousWeekHours: previousHours,
      lastWeekHours: lastHours,
      twoWeekAverageHours: average,
      zeroChargeWeeks,
      scheduledThisWeek: thisWeek,
      scheduledNextWeek: nextWeek,
      pendingReasons,
    };
    if (!low) {
      recovery.set(actionKeyOf('silent', pair.pairKey), 'actual_consumption_recovered');
      recovery.set(actionKeyOf('low', pair.pairKey), 'actual_consumption_recovered');
      continue;
    }
    const silent = previousHours === 0 && lastHours === 0 && thisWeek === false && nextWeek === false;
    if (silent) {
      rows.push({
        ...common,
        key: actionKeyOf('silent', pair.pairKey),
        riskLevel: 'silent',
        riskTags: ['silent', 'low_efficiency'],
        riskReason: '连续两个完整周已扣费 0h，且本周、下周均无有效排课',
        advice: '本周联系家长确认停课原因，优先补排正式课，并核对续科意向与余额。',
      });
    } else {
      const planKnown = thisWeek !== null && nextWeek !== null;
      const scheduledNote = scheduled
        ? '已排课，但仍连续两周低于2h'
        : planKnown
          ? '本周、下周均未排课'
          : '排课快照未齐，本周、下周是否未排待确认';
      const lowAdvice = scheduled
        ? '已排课也需和老师复盘出勤与课消，确认下周继续有效排课。'
        : planKnown
          ? '连续两周课消不足2h，今天联系家长确认排课与学习计划。'
          : '连续两周课消不足2h，先联系家长核实排课；同时补齐排课快照以确认是否升级为沉默风险。';
      rows.push({
        ...common,
        key: actionKeyOf('low', pair.pairKey),
        riskLevel: 'low_efficiency',
        riskTags: ['low_efficiency'],
        riskReason: '上上周 ' + fmt(previousHours) + 'h、上周 ' + fmt(lastHours) + 'h，均低于2h；' + scheduledNote,
        advice: lowAdvice,
      });
      if (previousHours > 0 || lastHours > 0)
        recovery.set(actionKeyOf('silent', pair.pairKey), 'actual_consumption_resumed');
      else if (thisWeek === true || nextWeek === true)
        recovery.set(actionKeyOf('silent', pair.pairKey), 'scheduled_recovery');
    }
  }

  const severity: Record<ChurnRiskLevel, number> = { silent: 0, low_efficiency: 1, pending: 2 };
  rows.sort(
    (a, b) =>
      severity[a.riskLevel] - severity[b.riskLevel] ||
      b.remainingHours - a.remainingHours ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.subject.localeCompare(b.subject, 'zh-CN'),
  );
  const silentRows = rows.filter((row) => row.riskLevel === 'silent');
  const lowRows = rows.filter((row) => row.riskLevel === 'low_efficiency');
  const pendingRows = rows.filter((row) => row.riskLevel === 'pending');
  const confirmed = [...silentRows, ...lowRows];
  const stats: ChurnRadarStats = {
    activePairs: pairs.size,
    activeStudents: new Set([...pairs.values()].map((pair) => pair.studentId)).size,
    silentPairs: silentRows.length,
    silentStudents: new Set(silentRows.map((row) => row.studentId)).size,
    silentHours: round2(silentRows.reduce((sum, row) => sum + row.remainingHours, 0)),
    highBalancePairs: silentRows.filter((row) => row.remainingHours >= CHURN_HIGH_BALANCE_HOURS).length,
    lowEfficiencyPairs: lowRows.length,
    confirmedRiskPairs: confirmed.length,
    confirmedRiskStudents: new Set(confirmed.map((row) => row.studentId)).size,
    pendingPairs: pendingRows.length,
  };
  return {
    radar: { ...base, status: 'ready', reason: null, balanceSnapshotDate, attendanceSnapshots, rows, stats },
    recovery,
    activePairKeys,
  };
}

export function getChurnRadar(reportId: number, dateInput?: string): ChurnRadarPayload {
  return evaluateChurnRadar(reportId, dateInput).radar;
}
