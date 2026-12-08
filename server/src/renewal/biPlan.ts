import { log } from '../utils/logger.js';
import { renewalDb } from './db.js';
import { BiAuthError, fetchPlanWindow, readSession, type BiPlanRow } from './biClient.js';

/**
 * 排课实时链路。
 *
 * 本地导出表只到「已发生」的课时，未来课和「本周该排没排」只能问 BI 的
 * 「排课数据总览(实时)」。这里把上周 / 本周 / 下周三周排进 renewal_plan_course，
 * 预警、结课预测都从这张表算，不再依赖 Excel。
 *
 * 时间口径：自然周（周一起），与续科率那边的统计月/学期账期是两套，
 * 页面必须显式标注，否则「本周 0 课时」会被误读成续科掉零。
 */

// ------------------------------------------------------------------ 周历

/** 北京时间当天 YYYY-MM-DD */
export function isoToday(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 所在自然周的周一。 */
export function weekStartOf(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  const dow = d.getUTCDay(); // 0=周日
  const back = dow === 0 ? 6 : dow - 1;
  return addDays(iso, -back);
}

export interface PlanWindow {
  key: 'last' | 'this' | 'next';
  start: string;
  end: string;
}

export function planWindows(anchorIso = isoToday()): PlanWindow[] {
  const thisStart = weekStartOf(anchorIso);
  return [
    { key: 'last', start: addDays(thisStart, -7), end: addDays(thisStart, -1) },
    { key: 'this', start: thisStart, end: addDays(thisStart, 6) },
    { key: 'next', start: addDays(thisStart, 7), end: addDays(thisStart, 13) },
  ];
}

// ------------------------------------------------------------------ 入库

function writeWindow(reportId: number, win: PlanWindow, rows: BiPlanRow[]): number {
  const fetchedAt = new Date().toISOString();
  renewalDb.prepare('DELETE FROM renewal_plan_course WHERE report_id = ? AND week_start = ?')
    .run(reportId, win.start);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_plan_course
      (report_id, week_start, week_end, student_id, student_name, grade, manager, teacher,
       subject, product_type, student_status, charge_status, period_name, course_num, plan_hours,
       fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  rows.forEach(r => {
    ins.run(
      reportId, win.start, win.end, r.studentId, r.studentName, r.grade, r.manager, r.teacher,
      r.subject, r.productType, r.studentStatus, r.chargeStatus, r.periodName, r.courseNum,
      r.planHours, fetchedAt, r.sourceRow,
    );
  });
  return rows.length;
}

export type PlanSyncStatus = 'succeeded' | 'auth_expired' | 'failed';

export interface PlanSyncResult {
  status: PlanSyncStatus;
  reportId: number;
  anchor: string;
  windows: Array<PlanWindow & { rows: number }>;
  fetchedAt: string | null;
  message: string;
}

/** 三周排课整窗覆盖写。失败不破坏上一版（先拉齐再落库）。 */
export async function runPlanSync(
  reportId: number,
  options: { anchor?: string } = {},
): Promise<PlanSyncResult> {
  const anchor = options.anchor ?? isoToday();
  const wins = planWindows(anchor);
  const session = readSession();
  if (!session) {
    return {
      status: 'auth_expired', reportId, anchor,
      windows: wins.map(w => ({ ...w, rows: 0 })), fetchedAt: null,
      message: '还没有保存 BI 会话，请先在 BI 登录后把 Cookie 粘进设置里',
    };
  }
  try {
    const fetched = await Promise.all(wins.map(w => fetchPlanWindow(session, w.start, w.end)));
    const counts = wins.map((w, i) => ({ ...w, rows: writeWindow(reportId, w, fetched[i]) }));
    const total = counts.reduce((sum, w) => sum + w.rows, 0);
    if (total === 0) {
      throw new Error('BI 排课明细返回 0 行（' + anchor + ' 起三周），请确认该中心是否已排课');
    }
    return {
      status: 'succeeded', reportId, anchor, windows: counts,
      fetchedAt: new Date().toISOString(),
      message: '已同步排课：本周 ' + (counts.find(w => w.key === 'this')?.rows ?? 0) + ' 行 / 下周 ' +
        (counts.find(w => w.key === 'next')?.rows ?? 0) + ' 行',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status: PlanSyncStatus = error instanceof BiAuthError ? 'auth_expired' : 'failed';
    log.warn({ err: message, reportId, anchor, status }, 'BI 排课同步失败');
    return {
      status, reportId, anchor,
      windows: wins.map(w => ({ ...w, rows: 0 })), fetchedAt: null, message,
    };
  }
}

// ------------------------------------------------------------------ 看板取数

export type PlanStudentBucket = 'exhausted' | 'low' | 'idle' | 'unknown';

export interface PlanStudentRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  hours: number;
  courseNum: number;
  subjects: string[];
  studentStatus: string | null;
}

export interface PlanGapRow extends PlanStudentRow {
  /** 在册剩余课时（只算在读科次）；查不到 null */
  remainingHours: number | null;
  bucket: PlanStudentBucket;
}

export type PlanFinishBucket = 'runout' | 'soon';

export interface PlanFinishRow extends PlanStudentRow {
  remainingHours: number | null;
  /** 本周排完后剩余预测（负数按 0 截断） */
  afterHours: number | null;
  bucket: PlanFinishBucket;
}

export interface PlanBoard {
  reportId: number;
  anchor: string;
  fetchedAt: string | null;
  thisWeek: { start: string; end: string };
  lastWeek: { start: string; end: string };
  nextWeek: { start: string; end: string };
  summary: {
    students: number;
    courseNum: number;
    hours: number;
    byProduct: Array<{ key: string; label: string; students: number; hours: number }>;
    bySubject: Array<{ subject: string; students: number; hours: number }>;
    nextWeekStudents: number;
    nextWeekHours: number;
  };
  counts: { exhausted: number; low: number; idle: number; unknown: number; total: number };
  gap: PlanGapRow[];
  finish: PlanFinishRow[];
  note: string;
}

const IN_STUDY = "TRIM(COALESCE(last_month_subject_status, '')) IN ('在读', '')";

function remainingByStudent(reportId: number): Map<string, number> {
  const rows = renewalDb.prepare(`
    SELECT student_id AS id, SUM(COALESCE(remaining_hours, 0)) AS hours
    FROM renewal_subject_detail
    WHERE report_id = ? AND ${IN_STUDY}
    GROUP BY student_id
  `).all(reportId) as Array<{ id: string; hours: number | null }>;
  const map = new Map<string, number>();
  for (const row of rows) {
    if (!row.id) continue;
    map.set(String(row.id), Number(row.hours ?? 0));
  }
  return map;
}

interface PlanRawRow {
  student_id: string; student_name: string; grade: string | null; manager: string | null;
  subject: string | null; product_type: string | null; student_status: string | null;
  course_num: number | null; plan_hours: number | null;
}

function rowsOf(reportId: number, start: string): PlanRawRow[] {
  return renewalDb.prepare(`
    SELECT student_id, student_name, grade, manager, subject, product_type, student_status,
           course_num, plan_hours
    FROM renewal_plan_course WHERE report_id = ? AND week_start = ?
  `).all(reportId, start) as PlanRawRow[];
}

function foldStudents(rows: PlanRawRow[]): PlanStudentRow[] {
  const map = new Map<string, PlanStudentRow>();
  for (const row of rows) {
    const id = String(row.student_id ?? '').trim();
    if (!id) continue;
    const existed = map.get(id);
    const item: PlanStudentRow = existed ?? {
      studentId: id,
      studentName: String(row.student_name ?? '').trim(),
      grade: row.grade ?? null,
      manager: row.manager ?? null,
      hours: 0,
      courseNum: 0,
      subjects: [] as string[],
      studentStatus: row.student_status ?? null,
    };
    item.hours += Number(row.plan_hours ?? 0);
    item.courseNum += Number(row.course_num ?? 0);
    const subject = (row.subject ?? '').trim();
    if (subject && !item.subjects.includes(subject)) item.subjects.push(subject);
    if (!item.studentStatus && row.student_status) item.studentStatus = row.student_status;
    map.set(id, item);
  }
  return Array.from(map.values()).sort((a, b) => b.hours - a.hours);
}

function bucketOf(remaining: number | null, hours: number): PlanStudentBucket {
  if (remaining === null) return 'unknown';
  if (remaining <= 0.5) return 'exhausted';
  if (remaining <= Math.max(4, hours)) return 'low';
  return 'idle';
}

function productKeyOf(raw: string | null): string {
  const text = (raw ?? '').replace(/\s/g, '');
  if (!text) return '其他';
  if (text.includes('1对1') || text.includes('一对一')) return '1对1';
  if (text.includes('1对多') || text.includes('一对多')) return '1对多';
  return '其他';
}

export function getPlanBoard(reportId: number, anchor = isoToday()): PlanBoard {
  const wins = planWindows(anchor);
  const thisWin = wins.find(w => w.key === 'this')!;
  const lastWin = wins.find(w => w.key === 'last')!;
  const nextWin = wins.find(w => w.key === 'next')!;

  const thisRows = rowsOf(reportId, thisWin.start);
  const lastRows = rowsOf(reportId, lastWin.start);
  const nextRows = rowsOf(reportId, nextWin.start);

  const remaining = remainingByStudent(reportId);
  const thisStudents = foldStudents(thisRows);
  const lastStudents = foldStudents(lastRows);
  const nextStudents = foldStudents(nextRows);
  const thisIds = new Set(thisStudents.map(s => s.studentId));

  // 断档：上周排了、本周一行都没有
  const gap: PlanGapRow[] = lastStudents
    .filter(s => !thisIds.has(s.studentId))
    .map(s => {
      const rem = remaining.has(s.studentId) ? remaining.get(s.studentId)! : null;
      return { ...s, remainingHours: rem, bucket: bucketOf(rem, s.hours) };
    })
    .sort((a, b) => (a.remainingHours ?? 1e9) - (b.remainingHours ?? 1e9));

  // 结课预警：本周还在上课，但这周上完就没了 / 两周内没了
  const finish: PlanFinishRow[] = thisStudents
    .map(s => {
      const rem = remaining.has(s.studentId) ? remaining.get(s.studentId)! : null;
      const after = rem === null ? null : Math.max(0, rem - s.hours);
      const bucket: PlanFinishBucket = rem !== null && rem <= s.hours + 0.5 ? 'runout' : 'soon';
      return { ...s, remainingHours: rem, afterHours: after, bucket };
    })
    .filter(s => s.remainingHours !== null && s.remainingHours <= s.hours * 2 + 0.5)
    .sort((a, b) => (a.remainingHours ?? 1e9) - (b.remainingHours ?? 1e9));

  const byProduct = new Map<string, { key: string; students: Set<string>; hours: number }>();
  for (const row of thisRows) {
    const key = productKeyOf(row.product_type);
    const item = byProduct.get(key) ?? { key, students: new Set<string>(), hours: 0 };
    item.students.add(String(row.student_id));
    item.hours += Number(row.plan_hours ?? 0);
    byProduct.set(key, item);
  }
  const bySubject = new Map<string, { subject: string; students: Set<string>; hours: number }>();
  for (const row of thisRows) {
    const key = (row.subject ?? '未知').trim() || '未知';
    const item = bySubject.get(key) ?? { subject: key, students: new Set<string>(), hours: 0 };
    item.students.add(String(row.student_id));
    item.hours += Number(row.plan_hours ?? 0);
    bySubject.set(key, item);
  }

  const fetchedAt = (renewalDb.prepare(
    'SELECT MAX(fetched_at) AS at FROM renewal_plan_course WHERE report_id = ?',
  ).get(reportId) as { at: string | null } | undefined)?.at ?? null;

  const counts = { exhausted: 0, low: 0, idle: 0, unknown: 0, total: gap.length };
  for (const item of gap) counts[item.bucket] += 1;

  return {
    reportId,
    anchor,
    fetchedAt,
    thisWeek: { start: thisWin.start, end: thisWin.end },
    lastWeek: { start: lastWin.start, end: lastWin.end },
    nextWeek: { start: nextWin.start, end: nextWin.end },
    summary: {
      students: thisStudents.length,
      courseNum: thisRows.reduce((sum, r) => sum + Number(r.course_num ?? 0), 0),
      hours: thisRows.reduce((sum, r) => sum + Number(r.plan_hours ?? 0), 0),
      byProduct: Array.from(byProduct.values())
        .map(p => ({ key: p.key, label: p.key, students: p.students.size, hours: p.hours }))
        .sort((a, b) => b.hours - a.hours),
      bySubject: Array.from(bySubject.values())
        .map(p => ({ subject: p.subject, students: p.students.size, hours: p.hours }))
        .sort((a, b) => b.hours - a.hours),
      nextWeekStudents: nextStudents.length,
      nextWeekHours: nextRows.reduce((sum, r) => sum + Number(r.plan_hours ?? 0), 0),
    },
    counts,
    gap,
    finish,
    note: '排课口径：自然周（周一起）。上周排了课、本周一行都没有的学生单独列出；' +
      '剩余课时取自续科率明细的在读科次，不含停课/结课。',
  };
}

/** 该批次是否已有排课快照（决定页面走 BI 还是回退到 Excel 课次） */
export function hasPlanSnapshot(reportId: number): boolean {
  const row = renewalDb.prepare(
    'SELECT COUNT(*) AS n FROM renewal_plan_course WHERE report_id = ?',
  ).get(reportId) as { n: number } | undefined;
  return Number(row?.n ?? 0) > 0;
}
