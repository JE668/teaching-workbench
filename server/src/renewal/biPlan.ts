import { log } from '../utils/logger.js';
import { renewalDb } from './db.js';
import {
  BiAuthError,
  currentSumMonth,
  fetchMonthRemaining,
  fetchPlanWindow,
  readSession,
  sumMonthToStatMonth,
  type BiPlanRow,
  type BiRemainingRow,
} from './biClient.js';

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
  /** 同步回来的当月在册课时行数（0 = 这次没拿到，保留上一版） */
  remainingRows: number;
  remainingMonth: string | null;
  fetchedAt: string | null;
  message: string;
}

/**
 * 三周排课 + 当月在册课时，一次同步。
 *
 * 为什么带上课时：Excel 那列剩余课时停在导出日，一周就旧一个月；而排课断档和结课
 * 预警都要「现在还剩多少」。两者同一个 BI 会话，就一起取，免得一个块用 12 月的剩余、
 * 另一个块还在用 11-30 的。
 *
 * 失败不破坏上一版：三周排课先全部拉齐才落库；课时拿不到（空表）时只保留旧值，不删。
 */
export async function runPlanSync(
  reportId: number,
  options: { anchor?: string; sumMonth?: number } = {},
): Promise<PlanSyncResult> {
  const anchor = options.anchor ?? isoToday();
  const sumMonth = options.sumMonth ?? currentSumMonth();
  const wins = planWindows(anchor);
  const session = readSession();
  if (!session) {
    return {
      status: 'auth_expired', reportId, anchor,
      windows: wins.map(w => ({ ...w, rows: 0 })), remainingRows: 0,
      remainingMonth: sumMonthToStatMonth(sumMonth), fetchedAt: null,
      message: '还没有保存 BI 会话，请先在 BI 登录后把 Cookie 粘进设置里',
    };
  }
  try {
    const [fetched, remainingRows] = await Promise.all([
      Promise.all(wins.map(w => fetchPlanWindow(session, w.start, w.end))),
      fetchMonthRemaining(session, sumMonth),
    ]);
    const counts = wins.map((w, i) => ({ ...w, rows: writeWindow(reportId, w, fetched[i]) }));
    const total = counts.reduce((sum, w) => sum + w.rows, 0);
    if (total === 0) {
      throw new Error('BI 排课明细返回 0 行（' + anchor + ' 起三周），请确认该中心是否已排课');
    }
    // 空表很可能又是 BI 那个「200 + 空 data」的坑，这种情况保留上一版课时，不洗干净
    const written = remainingRows.length > 0 ? writeRemaining(reportId, sumMonth, remainingRows) : 0;
    return {
      status: 'succeeded', reportId, anchor, windows: counts,
      remainingRows: written,
      remainingMonth: sumMonthToStatMonth(sumMonth),
      fetchedAt: new Date().toISOString(),
      message: '已同步排课：本周 ' + (counts.find(w => w.key === 'this')?.rows ?? 0) + ' 行 / 下周 ' +
        (counts.find(w => w.key === 'next')?.rows ?? 0) + ' 行' +
        (written > 0
          ? '；' + sumMonthToStatMonth(sumMonth) + ' 在册课时 ' + written + ' 行'
          : '；本月在册课时返回 0 行，沿用上次同步的值'),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status: PlanSyncStatus = error instanceof BiAuthError ? 'auth_expired' : 'failed';
    log.warn({ err: message, reportId, anchor, status }, 'BI 排课同步失败');
    return {
      status, reportId, anchor,
      windows: wins.map(w => ({ ...w, rows: 0 })), remainingRows: 0,
      remainingMonth: sumMonthToStatMonth(sumMonth), fetchedAt: null, message,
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
  /** 剩余课时这次是从 BI 实时取的，还是退回 Excel 导出那版 */
  remaining: PlanRemainingInfo;
  note: string;
}

const IN_STUDY = "TRIM(COALESCE(last_month_subject_status, '')) IN ('在读', '')";
const IN_STUDY_LIVE = "TRIM(COALESCE(subject_status, '')) IN ('在读', '')";

/** 剩余课时到底从哪来：BI 本月实时 / Excel 导出那版 / 两边都没有 */
export type PlanRemainingSource = 'bi' | 'excel' | 'none';

export interface PlanRemainingInfo {
  source: PlanRemainingSource;
  /** BI 那次取的统计月，形如 2026-12；excel 时为 null */
  month: string | null;
  fetchedAt: string | null;
  /** 有剩余课时记录的科次数（不是去重人数），0 说明这一侧没数 */
  subjects: number;
  /**
   * 估算值：BI 只给了月初剩余，已按「本月已过去那几周的排课」扣过。
   * 页面上要标出来，别让估算值看着像实测值。
   */
  estimated: boolean;
}

function mapOfRows(rows: Array<{ id: string | null; hours: number | null }>): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    if (!row.id) continue;
    map.set(String(row.id), Number(row.hours ?? 0));
  }
  return map;
}

/** Excel 那版（续科率科次明细，跟着上传那份导出走） */
function excelRemaining(reportId: number): { map: Map<string, number>; subjects: number } {
  const rows = renewalDb.prepare(`
    SELECT student_id AS id, SUM(COALESCE(remaining_hours, 0)) AS hours
    FROM renewal_subject_detail
    WHERE report_id = ? AND ${IN_STUDY}
    GROUP BY student_id
  `).all(reportId) as Array<{ id: string | null; hours: number | null }>;
  return { map: mapOfRows(rows), subjects: rows.length };
}

/**
 * 本月已过去那几周、每名学生排掉多少课时（用来把「月初剩余」折成「现在剩余」）。
 *
 * 周是学生×科目的聚合，没有到课日期，所以跨月的周按落在本月的天数比例折算；
 * 本周不算，因为结课预警要拿它单独减。
 */
function elapsedPlanHours(reportId: number, thisWeekStart: string): Map<string, number> {
  const monthStart = thisWeekStart.slice(0, 8) + '01';
  const rows = renewalDb.prepare(`
    SELECT student_id AS id, week_start AS start, week_end AS end,
           SUM(COALESCE(plan_hours, 0)) AS hours
    FROM renewal_plan_course
    WHERE report_id = ? AND week_end >= ? AND week_start < ?
    GROUP BY student_id, week_start, week_end
  `).all(reportId, monthStart, thisWeekStart) as Array<{ id: string | null; start: string; end: string; hours: number | null }>;
  const day = (text: string): number => {
    const [y, m, d] = text.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, (m ?? 1) - 1, d ?? 1) / 86400000;
  };
  const map = new Map<string, number>();
  const thisDay = day(thisWeekStart);
  const monthDay = day(monthStart);
  for (const row of rows) {
    if (!row.id) continue;
    const from = Math.max(day(row.start), monthDay);
    const to = Math.min(day(row.end), thisDay - 1);
    if (to < from) continue;
    const factor = Math.min(1, (to - from + 1) / (day(row.end) - day(row.start) + 1));
    map.set(String(row.id), (map.get(String(row.id)) ?? 0) + Number(row.hours ?? 0) * factor);
  }
  return map;
}

/** BI 本月实时版。取最新一个 sum_month，避免跨月残留两个月的数被加在一起 */
function biRemaining(reportId: number, thisWeekStart: string): {
  map: Map<string, number>; month: number; fetchedAt: string | null; subjects: number; estimated: boolean;
} | null {
  const head = renewalDb.prepare(
    `SELECT MAX(sum_month) AS month, MAX(fetched_at) AS at,
            MAX(COALESCE(balance_kind, 'begin')) AS kind
     FROM renewal_plan_remaining WHERE report_id = ?`,
  ).get(reportId) as { month: number | null; at: string | null; kind: string | null } | undefined;
  const month = head?.month === null || head?.month === undefined ? null : Number(head.month);
  if (month === null) return null;
  const rows = renewalDb.prepare(`
    SELECT student_id AS id, SUM(COALESCE(remaining_hours, 0)) AS hours
    FROM renewal_plan_remaining
    WHERE report_id = ? AND sum_month = ? AND ${IN_STUDY_LIVE}
    GROUP BY student_id
  `).all(reportId, month) as Array<{ id: string | null; hours: number | null }>;
  const map = mapOfRows(rows);
  // 只有月初剩余时，减掉本月已过去那几周的排课才是今天的余额（负数按 0 收）
  const estimated = head?.kind !== 'current';
  if (estimated && map.size > 0) {
    const elapsed = elapsedPlanHours(reportId, thisWeekStart);
    for (const [id, hours] of elapsed) {
      if (!map.has(id)) continue;
      map.set(id, Math.max(0, (map.get(id) ?? 0) - hours));
    }
  }
  return { map, month, fetchedAt: head?.at ?? null, subjects: rows.length, estimated };
}

/**
 * 排课 / 断档要用的「现在还剩多少」。
 *
 * 优先 BI 本月实时：Excel 那份导出停在数据截止日，隔一周就整月不动；
 * BI 拉不到（没会话 / 还没同步过）才退回 Excel，并在页面上标出来源，
 * 免得两个数字长得一样却差一个月。
 */
export function liveRemaining(
  reportId: number,
  thisWeekStart: string,
): { map: Map<string, number>; info: PlanRemainingInfo } | null {
  const live = biRemaining(reportId, thisWeekStart);
  if (!live || live.subjects === 0) return null;
  return {
    map: live.map,
    info: {
      source: 'bi',
      month: sumMonthToStatMonth(live.month),
      fetchedAt: live.fetchedAt,
      subjects: live.subjects,
      estimated: live.estimated,
    },
  };
}

export function remainingOf(
  reportId: number,
  thisWeekStart: string,
): { map: Map<string, number>; info: PlanRemainingInfo } {
  const live = liveRemaining(reportId, thisWeekStart);
  if (live) return live;
  const excel = excelRemaining(reportId);
  return {
    map: excel.map,
    info: {
      source: excel.subjects > 0 ? 'excel' : 'none',
      month: null,
      fetchedAt: null,
      subjects: excel.subjects,
      estimated: false,
    },
  };
}

/** 把一次 BI 取回的当月在册课时整份换掉（只留最新月份，不按月堆积） */
function writeRemaining(reportId: number, sumMonth: number, rows: BiRemainingRow[]): number {
  const fetchedAt = new Date().toISOString();
  renewalDb.prepare('DELETE FROM renewal_plan_remaining WHERE report_id = ?').run(reportId);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_plan_remaining
      (report_id, sum_month, student_id, student_name, subject, subject_status, course_product,
       remaining_hours, balance_kind, fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of rows) {
    ins.run(
      reportId, sumMonth, row.studentId, row.studentName, row.subject, row.subjectStatus,
      row.courseProduct, row.remainingHours, row.balanceKind, fetchedAt, row.sourceRow,
    );
  }
  return rows.length;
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

  const { map: remaining, info: remainingInfo } = remainingOf(reportId, thisWin.start);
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
    remaining: remainingInfo,
    note: '排课口径：自然周（周一起，含已上完和还没上的课）。上周排了课、本周一行都没有的学生单独列出；' +
      '剩余课时取 ' + (remainingInfo.source === 'bi'
        ? 'BI ' + remainingInfo.month + ' 在册科次的剩余（在读，不含停课/结课）'
          + (remainingInfo.estimated ? '，月初余额已按本月已过去几周的排课折算' : '')
        : remainingInfo.source === 'excel'
          ? 'Excel 导出的月初剩余（BI 未取到，数字跟着数据截止日）'
          : '在册科次（这批还没有课时数据）') + '。',
  };
}

/** 该批次是否已有排课快照（决定页面走 BI 还是回退到 Excel 课次） */
export function hasPlanSnapshot(reportId: number): boolean {
  const row = renewalDb.prepare(
    'SELECT COUNT(*) AS n FROM renewal_plan_course WHERE report_id = ?',
  ).get(reportId) as { n: number } | undefined;
  return Number(row?.n ?? 0) > 0;
}
