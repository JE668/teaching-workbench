/**
 * 科次级停课 / 结课预警（只读本地快照）。
 *
 * 口径：
 *   - 停课：最新科目余额快照里「在读」且剩余课时 > 0 的学生×科目科次，
 *     距上次「已结算且实际课消 > 0」的授课日严格超过 7 天（UTC 自然日差），
 *     且同一批次排课快照中不存在 week_end >= asOf 的活跃排课行
 *     （plan_hours > 0 或 course_num > 0）。没有已结算记录的科次不推断，只计数。
 *   - 结课：同一批次排课快照中，本周（周一..周日）或下周状态为「结课」的计划行，
 *     仅作为计划/状态提示，考勤后是否结课需复核，不称已确认。
 *   - 排课行的 subject 可能是「数学,语文」合并值：停课排除时拆成科目标签逐一匹配；
 *     结课明细保留原科目组合标签为一行，不把整行计划小时摊到单科。
 *   - 批次与归属：只读 renewal_report.uploaded_by = ownerId 且含 plan_balance 的批次；
 *     不传 reportId 取该账号最新有余额快照的批次；指定 reportId 时同样校验归属。
 */
import { renewalDb } from '../renewal/db.js';
import { normalizedPair, readLastSettledDates } from './settlementDates.js';
import { readAttendanceSettledDates } from './personalAttendance.js';

export const STOP_DAYS = 7;
export const SUBJECT_SPLIT = /[,，、;；/]+/;

export interface SubjectChurnOptions {
  /** 截止自然日 YYYY-MM-DD；缺省或非法时取北京时间今天。 */
  asOf?: string;
  /** 指定批次；必须属于 ownerId 且有 plan_balance。 */
  reportId?: number | null;
}

export interface WeekRange {
  weekStart: string;
  weekEnd: string;
}

export interface SubjectStopWarning {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  subject: string;
  /** 科次余额状态（多产品行合并后的展示值，如「在读」或「在读 / 停课」）。 */
  status: string;
  statuses: string[];
  productType: string | null;
  productTypes: string[];
  remainingHours: number;
  /** 最近一次已结算且实际课消 > 0 的授课日。 */
  lastSettledDate: string;
  /** 最近有效课消证据：逐节考勤已扣费优先，缺失时回退旧已结算课次。 */
  settlementSource: 'attendance' | 'lesson_session';
  /** asOf 与该结算日的 UTC 自然日差（> 7 才入名单）。 */
  daysSinceSettled: number;
  /** 余额最近变更日（YYYYMMDD，原样展示，仅辅助参考）。 */
  lastBalanceChangeDate: string | null;
  /** 余额快照日。 */
  snapshotAt: string | null;
}

export interface SubjectFinishWarning {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  subject: string;
  teacher: string | null;
  productType: string | null;
  planHours: number;
  courseNum: number;
  /** 排课快照里的学生状态，固定为「结课」。 */
  status: string;
  /** this = 本周，next = 下周。 */
  finishWeek: 'this' | 'next';
  weekStart: string;
  weekEnd: string;
}

export interface SubjectChurnStats {
  stopPairs: number;
  finishPairs: number;
  stopHours: number;
  finishHours: number;
  /** 在读、有余额、当前无活跃排课，但缺已结算课次无法判断的科次数。 */
  missingSettlement: number;
}

export interface SubjectChurnCoverage {
  balanceSnapshotAt: string | null;
  planRows: number;
  planWeekStarts: string[];
  planWeekEnd: string | null;
}

export interface SubjectChurnWarnings {
  reportId: number;
  asOf: string;
  stopDays: 7;
  thisWeek: WeekRange;
  nextWeek: WeekRange;
  coverage: SubjectChurnCoverage;
  stop: SubjectStopWarning[];
  finish: SubjectFinishWarning[];
  stats: SubjectChurnStats;
  notes: string[];
}

type ReportRow = { id: number; stat_month: string | null };
type BalanceRow = {
  student_id: string | null;
  student_name: string | null;
  grade: string | null;
  manager: string | null;
  manager_no: string | null;
  subject: string | null;
  subject_status: string | null;
  course_product: string | null;
  remaining_hours: number | null;
  change_date: string | null;
  snapshot_dt: string | null;
};
type PlanRow = {
  week_start: string;
  week_end: string;
  student_id: string | null;
  student_name: string | null;
  grade: string | null;
  manager: string | null;
  teacher: string | null;
  subject: string | null;
  product_type: string | null;
  student_status: string | null;
  plan_hours: number | null;
  course_num: number | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
function clean(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 北京时间（UTC+8）今天的 YYYY-MM-DD；纯函数，便于测试。 */
export function beijingToday(nowMs: number = Date.now()): string {
  return new Date(nowMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function normalizeAsOf(asOf?: string): string {
  const value = (asOf ?? '').trim();
  return isValidIsoDate(value) ? value : beijingToday();
}

function utcMsOf(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function isoOfUtcMs(ms: number): string {
  const date = new Date(ms);
  return date.getUTCFullYear() + '-' + pad2(date.getUTCMonth() + 1) + '-' + pad2(date.getUTCDate());
}

/** 两个 YYYY-MM-DD 的 UTC 自然日差（to - from），不受运行环境时区/夏令时影响。 */
export function daysBetweenIso(from: string, to: string): number {
  return Math.round((utcMsOf(to) - utcMsOf(from)) / DAY_MS);
}

/** 以周一为一周起点，返回本周、下周的起止日。 */
export function subjectChurnWeeks(asOf: string): { thisWeek: WeekRange; nextWeek: WeekRange } {
  const ms = utcMsOf(asOf);
  const weekday = new Date(ms).getUTCDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  const thisStart = ms + offset * DAY_MS;
  const nextStart = thisStart + 7 * DAY_MS;
  return {
    thisWeek: { weekStart: isoOfUtcMs(thisStart), weekEnd: isoOfUtcMs(thisStart + 6 * DAY_MS) },
    nextWeek: { weekStart: isoOfUtcMs(nextStart), weekEnd: isoOfUtcMs(nextStart + 6 * DAY_MS) },
  };
}

function splitSubjects(value: unknown): string[] {
  return clean(value)
    .split(SUBJECT_SPLIT)
    .map((item) => item.trim())
    .filter(Boolean);
}

function sortStatuses(statuses: string[]): string[] {
  const order = ['在读', '停课', '待开课'];
  return [...statuses].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? 9 : ia) - (ib < 0 ? 9 : ib) || a.localeCompare(b, 'zh-CN');
  });
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function findReport(ownerId: number, requestedReportId?: number | null): ReportRow | undefined {
  if (!Number.isInteger(ownerId) || ownerId <= 0) return undefined;
  const covered = 'EXISTS (SELECT 1 FROM renewal_plan_balance b WHERE b.report_id = rt.id)';
  if (requestedReportId !== undefined && requestedReportId !== null) {
    if (!Number.isInteger(requestedReportId) || requestedReportId <= 0) return undefined;
    return renewalDb
      .prepare(
        `SELECT rt.id, rt.stat_month FROM renewal_report rt WHERE rt.id = ? AND rt.uploaded_by = ? AND ${covered}`,
      )
      .get(requestedReportId, ownerId) as ReportRow | undefined;
  }
  return renewalDb
    .prepare(
      `SELECT rt.id, rt.stat_month FROM renewal_report rt WHERE rt.uploaded_by = ? AND ${covered} ORDER BY rt.uploaded_at DESC, rt.id DESC LIMIT 1`,
    )
    .get(ownerId) as ReportRow | undefined;
}

type BalanceDraft = {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  subject: string;
  remainingHours: number;
  statuses: string[];
  productTypes: string[];
  lastChangeDate: string | null;
  snapshotAt: string | null;
};

function firstNonEmpty<T extends string | null | undefined>(current: T, next: T): T {
  return current !== null && current !== undefined && String(current).trim() !== '' ? current : next;
}

export function getSubjectChurnWarnings(
  ownerId: number,
  options: SubjectChurnOptions = {},
): SubjectChurnWarnings | null {
  const report = findReport(ownerId, options.reportId);
  if (!report) return null;
  const reportId = report.id;
  const asOf = normalizeAsOf(options.asOf);
  const { thisWeek, nextWeek } = subjectChurnWeeks(asOf);

  // 1) 最新科目余额快照（同一批次只保留最新 snapshot_dt，避免跨日残留被重复相加）。
  const balanceRows = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, grade, manager, manager_no, subject, subject_status,
           course_product, remaining_hours, change_date, snapshot_dt
    FROM renewal_plan_balance
    WHERE report_id = ? AND snapshot_dt = (SELECT MAX(snapshot_dt) FROM renewal_plan_balance WHERE report_id = ?)
    ORDER BY id
  `,
    )
    .all(reportId, reportId) as BalanceRow[];

  // 2) 同批次全部排课快照行（用于活跃排课排除、覆盖范围与本周/下周结课计划）。
  const planRows = renewalDb
    .prepare(
      `
    SELECT week_start, week_end, student_id, student_name, grade, manager, teacher, subject,
           product_type, student_status, plan_hours, course_num
    FROM renewal_plan_course WHERE report_id = ? ORDER BY week_start, id
  `,
    )
    .all(reportId) as PlanRow[];

  const activeFuturePairs = new Set<string>();
  const planWeekStarts = new Set<string>();
  let planWeekEnd: string | null = null;
  for (const row of planRows) {
    const weekStart = clean(row.week_start);
    const weekEnd = clean(row.week_end);
    if (weekStart) planWeekStarts.add(weekStart);
    if (weekEnd && (!planWeekEnd || weekEnd > planWeekEnd)) planWeekEnd = weekEnd;
    const active = Number(row.plan_hours ?? 0) > 0 || Number(row.course_num ?? 0) > 0;
    if (!active || !weekEnd || weekEnd < asOf) continue;
    for (const subject of splitSubjects(row.subject)) {
      activeFuturePairs.add(normalizedPair(row.student_id, subject));
    }
  }

  // 3) 余额按学生×科目合并（多产品行合并余额与状态）。
  const drafts = new Map<string, BalanceDraft>();
  let balanceSnapshotAt: string | null = null;
  for (const row of balanceRows) {
    const studentId = clean(row.student_id);
    const subject = clean(row.subject);
    if (!studentId || !subject) continue;
    const key = normalizedPair(studentId, subject);
    let draft = drafts.get(key);
    if (!draft) {
      draft = {
        studentId,
        studentName: '',
        grade: null,
        manager: null,
        managerNo: null,
        subject,
        remainingHours: 0,
        statuses: [],
        productTypes: [],
        lastChangeDate: null,
        snapshotAt: null,
      };
      drafts.set(key, draft);
    }
    draft.studentName = clean(firstNonEmpty(draft.studentName, clean(row.student_name))) || studentId;
    draft.grade = firstNonEmpty(draft.grade, clean(row.grade) || null);
    draft.manager = firstNonEmpty(draft.manager, clean(row.manager) || null);
    draft.managerNo = firstNonEmpty(draft.managerNo, clean(row.manager_no) || null);
    draft.remainingHours += Number(row.remaining_hours ?? 0);
    const status = clean(row.subject_status);
    if (status && !draft.statuses.includes(status)) draft.statuses.push(status);
    const product = clean(row.course_product);
    if (product && !draft.productTypes.includes(product)) draft.productTypes.push(product);
    const changed = clean(row.change_date);
    if (changed && (!draft.lastChangeDate || changed > draft.lastChangeDate)) draft.lastChangeDate = changed;
    const snapshot = clean(row.snapshot_dt);
    if (snapshot) {
      draft.snapshotAt = draft.snapshotAt && draft.snapshotAt > snapshot ? draft.snapshotAt : snapshot;
      if (!balanceSnapshotAt || snapshot > balanceSnapshotAt) balanceSnapshotAt = snapshot;
    }
  }

  // 4) 停课：在读 + 余额 > 0 + 无活跃排课 + 距上次已结算 > 7 天。
  const lastSettled = readLastSettledDates(ownerId);
  const attendanceSettled = readAttendanceSettledDates(ownerId, asOf);
  for (const [key, date] of attendanceSettled)
    if (!lastSettled.has(key) || date > lastSettled.get(key)!) lastSettled.set(key, date);
  const stop: SubjectStopWarning[] = [];
  let missingSettlement = 0;
  for (const [key, draft] of drafts) {
    const remainingHours = round2(draft.remainingHours);
    if (!draft.statuses.includes('在读') || remainingHours <= 0) continue;
    if (activeFuturePairs.has(key)) continue;
    const settled = lastSettled.get(key);
    const days = settled ? daysBetweenIso(settled, asOf) : NaN;
    if (!settled || !Number.isFinite(days)) {
      missingSettlement += 1;
      continue;
    }
    if (days <= STOP_DAYS) continue;
    const statuses = sortStatuses(draft.statuses);
    const productTypes = uniqueSorted(draft.productTypes);
    stop.push({
      key: draft.studentId + '\u0001' + draft.subject,
      studentId: draft.studentId,
      studentName: draft.studentName || draft.studentId,
      grade: draft.grade,
      manager: draft.manager,
      managerNo: draft.managerNo,
      subject: draft.subject,
      status: statuses.join(' / '),
      statuses,
      productType: productTypes.join(' / ') || null,
      productTypes,
      remainingHours,
      lastSettledDate: settled,
      settlementSource: attendanceSettled.get(key) === settled ? 'attendance' : 'lesson_session',
      daysSinceSettled: days,
      lastBalanceChangeDate: draft.lastChangeDate,
      snapshotAt: draft.snapshotAt,
    });
  }
  stop.sort(
    (a, b) =>
      b.daysSinceSettled - a.daysSinceSettled ||
      b.remainingHours - a.remainingHours ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.subject.localeCompare(b.subject, 'zh-CN'),
  );

  // 5) 结课：本周 / 下周排课快照中 student_status = 结课 的计划行；按学生×科目（周内）合并。
  type FinishDraft = {
    studentId: string;
    studentName: string;
    grade: string | null;
    manager: string | null;
    subject: string;
    teachers: string[];
    productTypes: string[];
    planHours: number;
    courseNum: number;
    finishWeek: 'this' | 'next';
    weekStart: string;
    weekEnd: string;
  };
  const finishDrafts = new Map<string, FinishDraft>();
  for (const row of planRows) {
    if (clean(row.student_status) !== '结课') continue;
    const weekStart = clean(row.week_start);
    const finishWeek: 'this' | 'next' | null =
      weekStart === thisWeek.weekStart ? 'this' : weekStart === nextWeek.weekStart ? 'next' : null;
    if (!finishWeek) continue;
    const studentId = clean(row.student_id);
    if (!studentId) continue;
    const subject = clean(row.subject) || '（未填科目）';
    const key = finishWeek + '|' + normalizedPair(studentId, subject);
    let draft = finishDrafts.get(key);
    if (!draft) {
      draft = {
        studentId,
        studentName: '',
        grade: null,
        manager: null,
        subject,
        teachers: [],
        productTypes: [],
        planHours: 0,
        courseNum: 0,
        finishWeek,
        weekStart,
        weekEnd: clean(row.week_end) || (finishWeek === 'this' ? thisWeek.weekEnd : nextWeek.weekEnd),
      };
      finishDrafts.set(key, draft);
    }
    draft.studentName = clean(firstNonEmpty(draft.studentName, clean(row.student_name))) || studentId;
    draft.grade = firstNonEmpty(draft.grade, clean(row.grade) || null);
    draft.manager = firstNonEmpty(draft.manager, clean(row.manager) || null);
    const teacher = clean(row.teacher);
    if (teacher && !draft.teachers.includes(teacher)) draft.teachers.push(teacher);
    const product = clean(row.product_type);
    if (product && !draft.productTypes.includes(product)) draft.productTypes.push(product);
    draft.planHours += Number(row.plan_hours ?? 0);
    draft.courseNum += Number(row.course_num ?? 0);
  }
  const finish: SubjectFinishWarning[] = [...finishDrafts.values()].map((draft) => {
    const teachers = uniqueSorted(draft.teachers);
    const productTypes = uniqueSorted(draft.productTypes);
    return {
      key: draft.finishWeek + '|' + draft.studentId + '\u0001' + draft.subject,
      studentId: draft.studentId,
      studentName: draft.studentName || draft.studentId,
      grade: draft.grade,
      manager: draft.manager,
      subject: draft.subject,
      teacher: teachers.join(' / ') || null,
      productType: productTypes.join(' / ') || null,
      planHours: round2(draft.planHours),
      courseNum: round2(draft.courseNum),
      status: '结课',
      finishWeek: draft.finishWeek,
      weekStart: draft.weekStart,
      weekEnd: draft.weekEnd,
    };
  });
  finish.sort(
    (a, b) =>
      (a.finishWeek === b.finishWeek ? 0 : a.finishWeek === 'this' ? -1 : 1) ||
      a.weekStart.localeCompare(b.weekStart) ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.subject.localeCompare(b.subject, 'zh-CN'),
  );

  const stats: SubjectChurnStats = {
    stopPairs: stop.length,
    finishPairs: finish.length,
    stopHours: round2(stop.reduce((sum, row) => sum + row.remainingHours, 0)),
    finishHours: round2(finish.reduce((sum, row) => sum + row.planHours, 0)),
    missingSettlement,
  };

  const planWeekList = [...planWeekStarts].sort();
  const notes = [
    '停课预警口径：取该批次最新科目余额快照（' +
      (balanceSnapshotAt ?? '无') +
      '），仅看科目状态包含「在读」且剩余课时大于 0 的学生×科目科次；同一学生×科目有多个产品行时合并余额与状态，任一行为在读即纳入候选。学生或科目为空的余额行不参与判定。',
    '距上次有效课消的授课日按 UTC 自然日差严格大于 ' +
      STOP_DAYS +
      ' 天才入名单（第 ' +
      STOP_DAYS +
      ' 天不算）。优先取已同步的逐节考勤中已确认考勤且有扣费时间、学时大于 0 的最新课消日（settlementSource=attendance）；缺失时回退旧的已结算课次流水（lesson_session）。两类证据都没有的候选科次不推断停课，不入名单，单独计数 missingSettlement=' +
      missingSettlement +
      '。',
    '无活跃排课的判定：同一批次 renewal_plan_course 中不存在 week_end ≥ ' +
      asOf +
      ' 且（plan_hours > 0 或 course_num > 0）的排课行；排课行科目为「数学,语文」等合并值时拆成科目标签逐一匹配，命中任一即视为仍有排课。排课快照覆盖周：' +
      (planWeekList.join('、') || '无') +
      '；若 ' +
      asOf +
      ' 已超出该范围，请先同步排课快照再解读停课名单。',
    '结课预警口径：取同一批次排课快照中 week_start 等于本周（' +
      thisWeek.weekStart +
      '）或下周（' +
      nextWeek.weekStart +
      '）且 student_status=「结课」的计划行；本周为 ' +
      thisWeek.weekStart +
      '..' +
      thisWeek.weekEnd +
      '，下周为 ' +
      nextWeek.weekStart +
      '..' +
      nextWeek.weekEnd +
      '。这是计划/状态提示，不是考勤后的结课确认；当周或下周课程实际考勤后是否结课仍需复核。',
    '结课明细按学生×科目组合标签在周内合并多行（教师、产品去重合并，计划小时、课次求和）；排课快照的科目字段可能是「数学,语文」等合并值，本看板保留原组合标签为一行，不把整行计划小时摊到单科，避免重复计数。',
    '未使用 renewal_close_event 判定：该表为月度事件、没有具体授课周；结课提示仅依据排课快照的周状态。余额快照日：' +
      (balanceSnapshotAt ?? '—') +
      '；排课快照最晚周结束日：' +
      (planWeekEnd ?? '—') +
      '。',
  ];

  return {
    reportId,
    asOf,
    stopDays: STOP_DAYS,
    thisWeek,
    nextWeek,
    coverage: {
      balanceSnapshotAt,
      planRows: planRows.length,
      planWeekStarts: planWeekList,
      planWeekEnd,
    },
    stop,
    finish,
    stats,
    notes,
  };
}
