import { log } from '../utils/logger.js';
import { renewalDb } from './db.js';
import {
  BiAuthError,
  biDt,
  currentSumMonth,
  fetchMonthConsume,
  fetchPlanWindow,
  fetchRegisterStudents,
  fetchSubjectStatusLive,
  readSession,
  sumMonthToStatMonth,
  type BiConsumeRow,
  type BiRegisterStudentRow,
  type BiPlanRow,
  type BiSubjectStatusRow,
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

export function writeWindow(reportId: number, win: PlanWindow, rows: BiPlanRow[]): number {
  const fetchedAt = new Date().toISOString();
  renewalDb.prepare('DELETE FROM renewal_plan_course WHERE report_id = ? AND week_start = ?').run(reportId, win.start);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_plan_course
      (report_id, week_start, week_end, plan_date, student_id, student_name, grade, manager, teacher,
       subject, product_type, student_status, charge_status, period_name, course_num, plan_hours,
       fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  rows.forEach((r) => {
    // BI 的 dt 是具体排课日；周窗口查询偶有越界/空值，只保留落在这个窗口内的，避免把别周日期当「上次预排」。
    const planDate = r.planDate && r.planDate >= win.start && r.planDate <= win.end ? r.planDate : null;
    ins.run(
      reportId,
      win.start,
      win.end,
      planDate,
      r.studentId,
      r.studentName,
      r.grade,
      r.manager,
      r.teacher,
      r.subject,
      r.productType,
      r.studentStatus,
      r.chargeStatus,
      r.periodName,
      r.courseNum,
      r.planHours,
      fetchedAt,
      r.sourceRow,
    );
  });
  return rows.length;
}

export type PlanSyncStatus = 'succeeded' | 'auth_expired' | 'failed';

/** 整日快照：替换明细并写入同步头；零行是真实的「当天没排课」，与「尚未同步」区分。 */
export function writePlanDay(reportId: number, planDate: string, rows: BiPlanRow[]): number {
  const fetchedAt = new Date().toISOString();
  const invalid = rows.find((r) => r.planDate !== planDate);
  if (invalid) {
    throw new Error('排课日快照日期不符：期望 ' + planDate + '，BI 返回 ' + (invalid.planDate ?? '空'));
  }
  const replace = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_plan_day WHERE report_id = ? AND plan_date = ?').run(reportId, planDate);
    const ins = renewalDb.prepare(`
      INSERT INTO renewal_plan_day
        (report_id, plan_date, student_id, student_name, grade, manager, teacher, subject,
         product_type, student_status, charge_status, period_name, course_num, plan_hours, fetched_at, source_row)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of rows) {
      ins.run(
        reportId,
        planDate,
        r.studentId,
        r.studentName,
        r.grade,
        r.manager,
        r.teacher,
        r.subject,
        r.productType,
        r.studentStatus,
        r.chargeStatus,
        r.periodName,
        r.courseNum,
        r.planHours,
        fetchedAt,
        r.sourceRow,
      );
    }
    renewalDb
      .prepare(
        `
      INSERT INTO renewal_plan_day_sync (report_id, plan_date, row_count, fetched_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(report_id, plan_date) DO UPDATE SET row_count = excluded.row_count, fetched_at = excluded.fetched_at
    `,
      )
      .run(reportId, planDate, rows.length, fetchedAt);
  });
  replace();
  return rows.length;
}

export interface PlanDaySnapshot {
  date: string;
  fetchedAt: string;
  rows: Array<{
    studentId: string;
    studentName: string;
    grade: string | null;
    manager: string | null;
    subject: string | null;
    studentStatus: string | null;
    courseNum: number | null;
    planHours: number | null;
  }>;
}

/** 某天的完整排课快照；没有同步头返回 null，不能用周表或空数组替代。 */
export function getPlanDaySnapshot(reportId: number, date: string): PlanDaySnapshot | null {
  const head = renewalDb
    .prepare('SELECT fetched_at FROM renewal_plan_day_sync WHERE report_id = ? AND plan_date = ?')
    .get(reportId, date) as { fetched_at: string } | undefined;
  if (!head) return null;
  const rows = renewalDb
    .prepare(
      `
    SELECT student_id AS studentId, student_name AS studentName, grade, manager, subject,
           student_status AS studentStatus, course_num AS courseNum, plan_hours AS planHours
    FROM renewal_plan_day WHERE report_id = ? AND plan_date = ?
    ORDER BY manager, student_id, id
  `,
    )
    .all(reportId, date) as PlanDaySnapshot['rows'];
  return { date, fetchedAt: head.fetched_at, rows };
}

export interface PlanSyncResult {
  status: PlanSyncStatus;
  reportId: number;
  anchor: string;
  windows: Array<PlanWindow & { rows: number }>;
  /** 科目余额快照日 YYYY-MM-DD */
  snapshot: string;
  /** 同步回来的科目余额行数（0 = 这次没拿到，保留上一版） */
  balanceRows: number;
  /** 同步回来的在册学生行数（学校信息 + 学生级总余额） */
  registerRows: number;
  /** 同步回来的本月辅导科次行数 */
  consumeRows: number;
  /** 今天的按日排课快照行数（零行也会写入快照头） */
  dayRows: number;
  /** 本月辅导对应的统计月，形如 2026-12 */
  consumeMonth: string;
  fetchedAt: string | null;
  message: string;
}

/**
 * 三周排课 + 科目余额 + 在册学生 + 本月辅导，一次同步。
 *
 * 为什么四件事一起做：导出表里的剩余课时、课次都停在数据截止日，而断档 / 结课预警 /
 * 「哪个学校的」问的都是「现在」。四份数据同属一个 BI 会话，一次拉齐，免得页面几个
 * 块各用各的日期，看着像数据打架。
 *
 * 失败不破坏上一版：三周排课先全部拉齐才落库；余额 / 在册 / 本月辅导拿到 0 行时只
 * 保留旧值，不清洗（0 行更可能是 BI 那个「HTTP 200 + 空 data」的坑，不是真的没有）。
 */
/** '20261208' → '2026-12-08'；已经是 ISO 就原样返回 */
export function isoFromDt(dt: string): string {
  const digits = dt.replace(/\D/g, '');
  if (digits.length !== 8) return dt;
  return digits.slice(0, 4) + '-' + digits.slice(4, 6) + '-' + digits.slice(6);
}

export async function runPlanSync(
  reportId: number,
  options: { anchor?: string; sumMonth?: number; dt?: string; userId: number },
): Promise<PlanSyncResult> {
  const anchor = options.anchor ?? isoToday();
  const sumMonth = options.sumMonth ?? currentSumMonth();
  const dt = options.dt ?? biDt();
  // BI 要的 dt 是 YYYYMMDD，库里存 YYYY-MM-DD：两个都留着，免得前端把 20261208 当日期显示
  const snapshotIso = isoFromDt(dt);
  const consumeMonth = sumMonthToStatMonth(sumMonth) ?? '';
  const wins = planWindows(anchor);
  // 会话属于发起同步的账号。userId 必填：少传一次就会拿管理员（1 号）的 BI 会话跨账号取数。
  const session = readSession(options.userId);
  if (!session) {
    return {
      status: 'auth_expired',
      reportId,
      anchor,
      windows: wins.map((w) => ({ ...w, rows: 0 })),
      snapshot: dt,
      balanceRows: 0,
      registerRows: 0,
      consumeRows: 0,
      dayRows: 0,
      consumeMonth,
      fetchedAt: null,
      message: '还没有保存 BI 会话，请先在 BI 登录后把 Cookie 粘进设置里',
    };
  }
  try {
    const [fetched, todayPlan, balance, register, consume] = await Promise.all([
      Promise.all(wins.map((w) => fetchPlanWindow(session, w.start, w.end))),
      fetchPlanWindow(session, anchor, anchor),
      fetchSubjectStatusLive(session, dt),
      fetchRegisterStudents(session, dt),
      fetchMonthConsume(session, sumMonth),
    ]);
    const counts = wins.map((w, i) => ({ ...w, rows: writeWindow(reportId, w, fetched[i]) }));
    const total = counts.reduce((sum, w) => sum + w.rows, 0);
    if (total === 0) {
      throw new Error('BI 排课明细返回 0 行（' + anchor + ' 起三周），请确认该中心是否已排课');
    }
    const dayRows = writePlanDay(reportId, anchor, todayPlan);
    const balanceRows = balance.length > 0 ? writeBalance(reportId, snapshotIso, balance) : 0;
    const registerRows = register.length > 0 ? writeRegister(reportId, snapshotIso, register) : 0;
    const consumeRows = consume.length > 0 ? writeConsume(reportId, consumeMonth, snapshotIso, consume) : 0;
    const notes: string[] = [];
    if (balanceRows === 0) notes.push('科目余额 0 行，沿用上次同步的值');
    if (registerRows === 0) notes.push('在册学生 0 行，学校信息沿用上次');
    if (consumeRows === 0) notes.push('本月辅导 0 行，沿用上次');
    return {
      status: 'succeeded',
      reportId,
      anchor,
      windows: counts,
      snapshot: dt,
      balanceRows,
      registerRows,
      consumeRows,
      dayRows,
      consumeMonth,
      fetchedAt: new Date().toISOString(),
      message:
        '已同步排课：本周 ' +
        (counts.find((w) => w.key === 'this')?.rows ?? 0) +
        ' 行 / 下周 ' +
        (counts.find((w) => w.key === 'next')?.rows ?? 0) +
        ' 行；' +
        dt +
        ' 科目余额 ' +
        (balanceRows > 0 ? balanceRows + ' 行' : '沿用旧值') +
        '；在册 ' +
        (registerRows > 0 ? registerRows + ' 人' : '沿用旧值') +
        '；' +
        consumeMonth +
        ' 辅导 ' +
        (consumeRows > 0 ? consumeRows + ' 行' : '沿用旧值') +
        '；今日排课 ' +
        dayRows +
        ' 行' +
        (notes.length > 0 ? '（' + notes.join('；') + '）' : ''),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status: PlanSyncStatus = error instanceof BiAuthError ? 'auth_expired' : 'failed';
    log.warn({ err: message, reportId, anchor, status }, 'BI 排课同步失败');
    return {
      status,
      reportId,
      anchor,
      windows: wins.map((w) => ({ ...w, rows: 0 })),
      snapshot: dt,
      balanceRows: 0,
      registerRows: 0,
      consumeRows: 0,
      dayRows: 0,
      consumeMonth,
      fetchedAt: null,
      message,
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
  /** 在读学校，来自 BI 在册学生；Excel 没有这一列，查不到 null */
  school: string | null;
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
    /**
     * 按学管师分组的本周排课。
     * 为什么不是「按产品」：BI 排课报表按 product_type=ALL_ID 查回来，product_type_name 是
     * 汇总值「汇总」（和 charge_status_name 一样），拆不出 1对1/1对多；学管师是逐行真值。
     */
    byManager: Array<{ key: string; label: string; students: number; hours: number }>;
    bySubject: Array<{ subject: string; students: number; hours: number }>;
    nextWeekStudents: number;
    nextWeekHours: number;
  };
  counts: { exhausted: number; low: number; idle: number; unknown: number; total: number };
  gap: PlanGapRow[];
  finish: PlanFinishRow[];
  /** 剩余课时这次是从 BI 实时取的，还是退回 Excel 导出那版 */
  remaining: PlanRemainingInfo;
  /** 本月实际辅导（BI 按月实时），没有数据时 null */
  consume: PlanConsumeInfo | null;
  note: string;
}

const IN_STUDY = "TRIM(COALESCE(last_month_subject_status, '')) IN ('在读', '')";
const IN_STUDY_LIVE = "TRIM(COALESCE(subject_status, '')) IN ('在读', '')";

/** 剩余课时到底从哪来：BI 科目状态快照 / Excel 导出那版 / 两边都没有 */
export type PlanRemainingSource = 'bi' | 'excel' | 'none';

export interface PlanRemainingInfo {
  source: PlanRemainingSource;
  /** BI 快照日 YYYY-MM-DD（「学生科目状态统计」按日给，取最新那天）；excel 时为 null */
  snapshot: string | null;
  fetchedAt: string | null;
  /** 有余额记录的科次数（不是去重人数），0 说明这一侧没数 */
  subjects: number;
}

/** 本月实际辅导（BI 个性化辅导科次，按月实时；Excel 的课次只到导出日） */
export interface PlanConsumeInfo {
  /** 统计月 YYYY-MM */
  month: string;
  /** 取数快照日 */
  snapshot: string | null;
  /** 这个月有辅导记录的学生数 */
  students: number;
  /** 科次 = 明细行数（学生×科目×老师） */
  courseNum: number;
  /** 学生课时合计：一行一个学生，1对2 的一节课记 2 小时 */
  hours: number;
  /**
   * 教师课时合计（**只含 1对1**）。
   *
   * BI 这张明细既没有班额也没有教师课时列（2026-12-09 核过 25 列），1对多 折不出依据。
   * 1对1 一节课只有一个学生，学生课时就是老师站教室里的时间，这部分是精确值；
   * 1对多 那部分单独挂在 teacherHoursPending，页面标「未折算」，不混进这个数。
   */
  teacherHours: number;
  /** 1对多 那种折不了的科次：值给的是这部分的学生课时 */
  teacherHoursPending: number;
  /** 1对多 科次数（用来说明这个未知量有多大） */
  teacherHoursPendingCourses: number;
  /** 实际课消金额（元） */
  amount: number;
  /** 按科目 / 学管 / 老师拆（这张报表的原始粒度就是「学生×科目×老师」） */
  bySubject: ConsumeBucket[];
  byManager: ConsumeBucket[];
  byTeacher: ConsumeBucket[];
  fetchedAt: string | null;
}

/**
 * 本月辅导的一个分组小计：科次是明细行数，和排课那张表的「科次」口径一致。
 *
 * hours 是**学生课时**：一行一个学生，1对2 的一节课在这里记 2 小时；
 * teacherHours 是**教师课时（只含 1对1）**：一节课一个学生，这部分与学生课时相等。
 * 1对多 的科次折不出来（没有班额），单独给 multiCourses / multiHours，页面标「未折算」。
 */
export interface ConsumeBucket {
  key: string;
  label: string;
  courseNum: number;
  students: number;
  hours: number;
  /** 教师课时，只含 1对1 科次 */
  teacherHours: number;
  /** 1对多 科次数（教师课时未折算的那部分） */
  multiCourses: number;
  /** 1对多 科次的学生课时（教师课时未折算的那部分） */
  multiHours: number;
  amount: number;
}

/** 本月辅导明细的一行（下钻 / CSV 用） */
export interface ConsumeRow {
  studentId: string;
  studentName: string;
  school: string | null;
  subject: string | null;
  teacher: string | null;
  teacherNo: string | null;
  manager: string | null;
  /** 学生课时 */
  hours: number;
  /** 教师课时；只有 1对1 的明细算得出来，1对多的行给 null */
  teacherHours: number | null;
  amount: number;
}

const CONSUME_GROUPS = {
  subject: { column: 'subject', empty: '未填科目' },
  manager: { column: 'manager', empty: '未分配学管' },
  teacher: { column: 'teacher', empty: '未填老师' },
} as const;

export type ConsumeGroup = keyof typeof CONSUME_GROUPS;

/** 学生级余额：一个学生多科次要加起来；subjects 记的是科次行数，不是人数 */
function sumByStudent(rows: Array<{ id: string | null; hours: number | null }>): {
  map: Map<string, number>;
  subjects: number;
} {
  const map = new Map<string, number>();
  let subjects = 0;
  for (const row of rows) {
    if (!row.id) continue;
    const id = String(row.id);
    map.set(id, (map.get(id) ?? 0) + Number(row.hours ?? 0));
    subjects += 1;
  }
  return { map, subjects };
}

/** Excel 那版（续科率科次明细，跟着上传那份导出走） */
function excelRemaining(reportId: number): { map: Map<string, number>; subjects: number } {
  const rows = renewalDb
    .prepare(
      `
    SELECT student_id AS id, COALESCE(remaining_hours, 0) AS hours
    FROM renewal_subject_detail
    WHERE report_id = ? AND ${IN_STUDY}
  `,
    )
    .all(reportId) as Array<{ id: string | null; hours: number | null }>;
  return sumByStudent(rows);
}

/** BI 科目余额：取最新快照日，避免跨日残留两天的数被加在一起 */
function biRemaining(reportId: number): {
  map: Map<string, number>;
  snapshot: string | null;
  fetchedAt: string | null;
  subjects: number;
} | null {
  const head = renewalDb
    .prepare(
      `
    SELECT MAX(snapshot_dt) AS dt, MAX(fetched_at) AS at
    FROM renewal_plan_balance WHERE report_id = ?
  `,
    )
    .get(reportId) as { dt: string | null; at: string | null } | undefined;
  const snapshot = head?.dt ?? null;
  if (!snapshot) return null;
  const rows = renewalDb
    .prepare(
      `
    SELECT student_id AS id, COALESCE(remaining_hours, 0) AS hours
    FROM renewal_plan_balance
    WHERE report_id = ? AND snapshot_dt = ? AND ${IN_STUDY_LIVE}
  `,
    )
    .all(reportId, snapshot) as Array<{ id: string | null; hours: number | null }>;
  const { map, subjects } = sumByStudent(rows);
  return { map, snapshot, fetchedAt: head?.at ?? null, subjects };
}

/**
 * 排课 / 断档要用的「现在还剩多少」。
 *
 * 优先 BI 科目状态快照（科目级真余额）：Excel 那份导出停在数据截止日，隔一周就整月
 * 不动；BI 拉不到（没会话 / 还没同步过）才退回 Excel，并在页面上标出来源。
 */
export function liveRemaining(reportId: number): { map: Map<string, number>; info: PlanRemainingInfo } | null {
  const live = biRemaining(reportId);
  if (!live || live.subjects === 0) return null;
  return {
    map: live.map,
    info: {
      source: 'bi',
      snapshot: live.snapshot,
      fetchedAt: live.fetchedAt,
      subjects: live.subjects,
    },
  };
}

export function remainingOf(reportId: number): { map: Map<string, number>; info: PlanRemainingInfo } {
  const live = liveRemaining(reportId);
  if (live) return live;
  const excel = excelRemaining(reportId);
  return {
    map: excel.map,
    info: {
      source: excel.subjects > 0 ? 'excel' : 'none',
      snapshot: null,
      fetchedAt: null,
      subjects: excel.subjects,
    },
  };
}

/** BI 在册学生快照：在读学校 + 学生级总余额（比科目明细求和更大，两个数不能互替） */
export interface RegisterSnapshot {
  school: Map<string, string>;
  rest: Map<string, number>;
  snapshot: string | null;
  fetchedAt: string | null;
  students: number;
}

function registerOf(reportId: number): RegisterSnapshot {
  const head = renewalDb
    .prepare(
      `
    SELECT MAX(snapshot_dt) AS dt, MAX(fetched_at) AS at
    FROM renewal_student_register WHERE report_id = ?
  `,
    )
    .get(reportId) as { dt: string | null; at: string | null } | undefined;
  const snapshot = head?.dt ?? null;
  const empty: RegisterSnapshot = {
    school: new Map(),
    rest: new Map(),
    snapshot: null,
    fetchedAt: null,
    students: 0,
  };
  if (!snapshot) return empty;
  const rows = renewalDb
    .prepare(
      `
    SELECT student_id AS id, school, rest_quantity
    FROM renewal_student_register WHERE report_id = ? AND snapshot_dt = ?
  `,
    )
    .all(reportId, snapshot) as Array<{ id: string | null; school: string | null; rest_quantity: number | null }>;
  const school = new Map<string, string>();
  const rest = new Map<string, number>();
  for (const row of rows) {
    const id = String(row.id ?? '').trim();
    if (!id) continue;
    const name = (row.school ?? '').trim();
    if (name) school.set(id, name);
    rest.set(id, Number(row.rest_quantity ?? 0));
  }
  return { school, rest, snapshot, fetchedAt: head?.at ?? null, students: rows.length };
}

/** 学生 → 在读学校（页面跟进名单要显示「哪个学校的」） */
export function schoolOf(reportId: number): Map<string, string> {
  return registerOf(reportId).school;
}

/** 本月实际辅导汇总（取最新统计月） */
export function consumeSummary(reportId: number): PlanConsumeInfo | null {
  const head = renewalDb
    .prepare(
      `
    SELECT MAX(stat_month) AS month, MAX(snapshot_dt) AS dt, MAX(fetched_at) AS at
    FROM renewal_month_consume WHERE report_id = ?
  `,
    )
    .get(reportId) as { month: string | null; dt: string | null; at: string | null } | undefined;
  const month = head?.month ?? null;
  if (!month) return null;
  const agg = renewalDb
    .prepare(
      `
    SELECT COUNT(*) AS rows, COUNT(DISTINCT student_id) AS students,
           SUM(COALESCE(consume_hours, 0)) AS hours,
           SUM(COALESCE(real_amount, 0)) AS amount,
           ${TEACHER_HOURS_SQL} AS teacherHours,
           ${MULTI_HOURS_SQL} AS multiHours,
           ${MULTI_COUNT_SQL} AS multiCourses
    FROM renewal_month_consume WHERE report_id = ? AND stat_month = ?
  `,
    )
    .get(reportId, month) as
    | {
        rows: number;
        students: number;
        hours: number | null;
        amount: number | null;
        teacherHours: number | null;
        multiHours: number | null;
        multiCourses: number | null;
      }
    | undefined;
  const totalRows = Number(agg?.rows ?? 0);
  return {
    month,
    snapshot: head?.dt ?? null,
    students: Number(agg?.students ?? 0),
    courseNum: totalRows,
    hours: Number(agg?.hours ?? 0),
    teacherHours: round2(agg?.teacherHours),
    teacherHoursPending: round2(agg?.multiHours),
    teacherHoursPendingCourses: Number(agg?.multiCourses ?? 0),
    amount: Number(agg?.amount ?? 0),
    bySubject: consumeGroup(reportId, month, 'subject'),
    byManager: consumeGroup(reportId, month, 'manager'),
    byTeacher: consumeGroup(reportId, month, 'teacher'),
    fetchedAt: head?.at ?? null,
  };
}

/**
 * 教师课时 = 1对1 科次的学生课时。
 *
 * 1对1 一节课只对一个学生，学生上了 2 小时老师就站了 2 小时，这部分不用折算。
 * 1对2 / 1对多 一节课 N 个学生各记 2 小时，老师只上了 2 小时，要除以 N——
 * 而 BI 这张报表没有班额列（2026-12-09 核过 25 列），除不了，所以这几段单独拎出去
 * 标「未折算」，而不是拿学生课时冒充教师课时。
 */
const TEACHER_HOURS_SQL =
  "SUM(CASE WHEN TRIM(COALESCE(product_type, '')) = '1对1' THEN COALESCE(consume_hours, 0) ELSE 0 END)";

/** 折不动的那部分：1对多 科次的学生课时 */
const MULTI_HOURS_SQL =
  "SUM(CASE WHEN TRIM(COALESCE(product_type, '')) <> '1对1' THEN COALESCE(consume_hours, 0) ELSE 0 END)";

/** 折不动的那部分：1对多 科次数 */
const MULTI_COUNT_SQL = "SUM(CASE WHEN TRIM(COALESCE(product_type, '')) <> '1对1' THEN 1 ELSE 0 END)";

function round2(value: number | null | undefined): number {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

/**
 * 本月辅导按某一维分组小计；同一学生在多科目出现，人数取 DISTINCT。
 *
 * 排序按课时降序，不按科次：科次在老师这一层几乎没有区分度（实测前五名都是 11–14 科次），
 * 学管要判断「谁的课重」看的是课时；1对多学生课时会因班额被放大，所以老师、科组、
 * 科目都优先按教师课时（可折算的 1对1 部分）降序，再按学生课时、科次兜底，顺序稳定。
 */
function consumeGroup(reportId: number, month: string, group: ConsumeGroup): ConsumeBucket[] {
  const spec = CONSUME_GROUPS[group];
  const rows = renewalDb
    .prepare(
      `
    SELECT COALESCE(NULLIF(TRIM(${spec.column}), ''), ?) AS label,
           COUNT(*) AS courseNum,
           COUNT(DISTINCT student_id) AS students,
           SUM(COALESCE(consume_hours, 0)) AS hours,
           SUM(COALESCE(real_amount, 0)) AS amount,
           ${TEACHER_HOURS_SQL} AS teacherHours,
           ${MULTI_HOURS_SQL} AS multiHours,
           ${MULTI_COUNT_SQL} AS multiCourses
    FROM renewal_month_consume WHERE report_id = ? AND stat_month = ?
    GROUP BY label ORDER BY teacherHours DESC, hours DESC, courseNum DESC, label ASC
  `,
    )
    .all(spec.empty, reportId, month) as Array<{
    label: string;
    courseNum: number;
    students: number;
    hours: number | null;
    amount: number | null;
    teacherHours: number | null;
    multiHours: number | null;
    multiCourses: number | null;
  }>;
  return rows.map((row) => ({
    key: row.label,
    label: row.label,
    courseNum: Number(row.courseNum ?? 0),
    students: Number(row.students ?? 0),
    hours: Number(row.hours ?? 0),
    teacherHours: round2(row.teacherHours),
    multiCourses: Number(row.multiCourses ?? 0),
    multiHours: round2(row.multiHours),
    amount: Number(row.amount ?? 0),
  }));
}

/**
 * 本月辅导明细（下钻 / CSV）。
 *
 * 粒度是 BI 报表的原始行：学生 × 科目 × 老师，所以同一学生在同一科目上换过老师会出两行，
 * 这不是重复，是两段课。学校从在册学生快照补，只在展示用。
 */
export function getConsumeRows(
  reportId: number,
  opts: { group?: ConsumeGroup | 'all'; key?: string; limit?: number } = {},
): { rows: ConsumeRow[]; truncated: boolean } {
  const month =
    (
      renewalDb
        .prepare('SELECT MAX(stat_month) AS month FROM renewal_month_consume WHERE report_id = ?')
        .get(reportId) as { month: string | null } | undefined
    )?.month ?? null;
  if (!month) return { rows: [], truncated: false };

  const limit = Math.min(Math.max(opts.limit ?? 3000, 1), 5000);
  const where: string[] = ['report_id = ?', 'stat_month = ?'];
  const params: Array<string | number> = [reportId, month];
  const group = opts.group ?? 'all';
  if (group !== 'all') {
    const spec = CONSUME_GROUPS[group];
    where.push(`COALESCE(NULLIF(TRIM(${spec.column}), ''), ?) = ?`);
    params.push(spec.empty, opts.key ?? '');
  }

  const school = schoolOf(reportId);
  const fetched = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, subject, teacher, teacher_no, manager,
           COALESCE(consume_hours, 0) AS hours, COALESCE(real_amount, 0) AS amount,
           CASE WHEN TRIM(COALESCE(product_type, '')) = '1对1'
                THEN COALESCE(consume_hours, 0) END AS teacherHours
    FROM renewal_month_consume WHERE ${where.join(' AND ')}
    ORDER BY COALESCE(consume_hours, 0) DESC LIMIT ?
  `,
    )
    .all(...params, limit + 1) as Array<{
    student_id: string;
    student_name: string | null;
    subject: string | null;
    teacher: string | null;
    teacher_no: string | null;
    manager: string | null;
    hours: number;
    amount: number;
    teacherHours: number | null;
  }>;

  const truncated = fetched.length > limit;
  return {
    truncated,
    rows: fetched.slice(0, limit).map((row) => ({
      studentId: String(row.student_id),
      studentName: row.student_name ?? String(row.student_id),
      school: school.get(String(row.student_id)) ?? null,
      subject: row.subject,
      teacher: row.teacher,
      teacherNo: row.teacher_no,
      manager: row.manager,
      hours: Number(row.hours ?? 0),
      teacherHours: row.teacherHours === null ? null : Math.round(Number(row.teacherHours) * 100) / 100,
      amount: Number(row.amount ?? 0),
    })),
  };
}

/**
 * 只有这几种状态的科次还有「余额」可谈：在读能上、停课冻结着、待开课还没开始。
 * 结课 / 毕业的余额是历史残留（实测全量 8030 行里 7400 多行是这两种，余额合计不到 50h），
 * 存进来只会把库撑大、把 SUM 弄脏。
 */
const BALANCE_STATUSES = new Set(['在读', '停课', '待开课', '']);

/** 科目余额整份换掉（只留最新快照日，不按日堆积） */
function writeBalance(reportId: number, snapshotDt: string, rows: BiSubjectStatusRow[]): number {
  const kept = rows.filter((row) => BALANCE_STATUSES.has((row.subjectStatus ?? '').trim()));
  const fetchedAt = new Date().toISOString();
  renewalDb.prepare('DELETE FROM renewal_plan_balance WHERE report_id = ?').run(reportId);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_plan_balance
      (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject,
       subject_status, course_product, remaining_hours, change_date, fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of kept) {
    ins.run(
      reportId,
      snapshotDt,
      row.studentId,
      row.studentName,
      row.grade,
      row.manager,
      row.managerNo,
      row.subject,
      row.subjectStatus,
      row.courseProduct,
      row.remainingHours,
      row.changeDate,
      fetchedAt,
      row.sourceRow,
    );
  }
  return kept.length;
}

/** 在册学生整份换掉（学校 + 学生级总余额） */
function writeRegister(reportId: number, snapshotDt: string, rows: BiRegisterStudentRow[]): number {
  const fetchedAt = new Date().toISOString();
  renewalDb.prepare('DELETE FROM renewal_student_register WHERE report_id = ?').run(reportId);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_student_register
      (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, school,
       student_status, ooo_status, otm_status, rest_quantity, ooo_rest, otm_rest, ott_rest,
       fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of rows) {
    ins.run(
      reportId,
      snapshotDt,
      row.studentId,
      row.studentName,
      row.grade,
      row.manager,
      row.managerNo,
      row.school,
      row.studentStatus,
      row.oooStatus,
      row.otmStatus,
      row.restQuantity,
      row.oooRest,
      row.otmRest,
      row.ottRest,
      fetchedAt,
      row.sourceRow,
    );
  }
  return rows.length;
}

/** 本月辅导科次整份换掉（只留最新统计月） */
function writeConsume(reportId: number, statMonth: string, snapshotDt: string, rows: BiConsumeRow[]): number {
  const fetchedAt = new Date().toISOString();
  renewalDb.prepare('DELETE FROM renewal_month_consume WHERE report_id = ?').run(reportId);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_month_consume
      (report_id, stat_month, snapshot_dt, student_id, student_name, grade, manager, manager_no,
       subject, teacher, teacher_no, product_character, product_type, consume_hours,
       real_amount, total_amount, promotion_amount, fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of rows) {
    ins.run(
      reportId,
      statMonth,
      snapshotDt,
      row.studentId,
      row.studentName,
      row.grade,
      row.manager,
      row.managerNo,
      row.subject,
      row.teacher,
      row.teacherNo,
      row.productCharacter,
      row.productType,
      row.consumeHours,
      row.realAmount,
      row.totalAmount,
      row.promotionAmount,
      fetchedAt,
      row.sourceRow,
    );
  }
  return rows.length;
}

interface PlanRawRow {
  student_id: string;
  student_name: string;
  grade: string | null;
  manager: string | null;
  subject: string | null;
  product_type: string | null;
  student_status: string | null;
  course_num: number | null;
  plan_hours: number | null;
}

function rowsOf(reportId: number, start: string): PlanRawRow[] {
  return renewalDb
    .prepare(
      `
    SELECT student_id, student_name, grade, manager, subject, product_type, student_status,
           course_num, plan_hours
    FROM renewal_plan_course WHERE report_id = ? AND week_start = ?
  `,
    )
    .all(reportId, start) as PlanRawRow[];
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
      school: null,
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

export function getPlanBoard(reportId: number, anchor = isoToday()): PlanBoard {
  const wins = planWindows(anchor);
  const thisWin = wins.find((w) => w.key === 'this')!;
  const lastWin = wins.find((w) => w.key === 'last')!;
  const nextWin = wins.find((w) => w.key === 'next')!;

  const thisRows = rowsOf(reportId, thisWin.start);
  const lastRows = rowsOf(reportId, lastWin.start);
  const nextRows = rowsOf(reportId, nextWin.start);

  const { map: remaining, info: remainingInfo } = remainingOf(reportId);
  const register = registerOf(reportId);
  const thisStudents = foldStudents(thisRows);
  const lastStudents = foldStudents(lastRows);
  const nextStudents = foldStudents(nextRows);
  const thisIds = new Set(thisStudents.map((s) => s.studentId));

  // 断档：上周排了、本周一行都没有
  const gap: PlanGapRow[] = lastStudents
    .filter((s) => !thisIds.has(s.studentId))
    .map((s) => {
      const rem = remaining.has(s.studentId) ? remaining.get(s.studentId)! : null;
      return {
        ...s,
        school: register.school.get(s.studentId) ?? null,
        remainingHours: rem,
        bucket: bucketOf(rem, s.hours),
      };
    })
    .sort((a, b) => (a.remainingHours ?? 1e9) - (b.remainingHours ?? 1e9));

  // 结课预警：本周还在上课，但这周上完就没了 / 两周内没了
  const finish: PlanFinishRow[] = thisStudents
    .map((s) => {
      const rem = remaining.has(s.studentId) ? remaining.get(s.studentId)! : null;
      const after = rem === null ? null : Math.max(0, rem - s.hours);
      const bucket: PlanFinishBucket = rem !== null && rem <= s.hours + 0.5 ? 'runout' : 'soon';
      return {
        ...s,
        school: register.school.get(s.studentId) ?? null,
        remainingHours: rem,
        afterHours: after,
        bucket,
      };
    })
    .filter((s) => s.remainingHours !== null && s.remainingHours <= s.hours * 2 + 0.5)
    .sort((a, b) => (a.remainingHours ?? 1e9) - (b.remainingHours ?? 1e9));

  const byManager = new Map<string, { key: string; students: Set<string>; hours: number }>();
  for (const row of thisRows) {
    const key = (row.manager ?? '').trim() || '未分配';
    const item = byManager.get(key) ?? { key, students: new Set<string>(), hours: 0 };
    item.students.add(String(row.student_id));
    item.hours += Number(row.plan_hours ?? 0);
    byManager.set(key, item);
  }
  const bySubject = new Map<string, { subject: string; students: Set<string>; hours: number }>();
  for (const row of thisRows) {
    const key = (row.subject ?? '未知').trim() || '未知';
    const item = bySubject.get(key) ?? { subject: key, students: new Set<string>(), hours: 0 };
    item.students.add(String(row.student_id));
    item.hours += Number(row.plan_hours ?? 0);
    bySubject.set(key, item);
  }

  const fetchedAt =
    (
      renewalDb.prepare('SELECT MAX(fetched_at) AS at FROM renewal_plan_course WHERE report_id = ?').get(reportId) as
        { at: string | null } | undefined
    )?.at ?? null;

  const consume = consumeSummary(reportId);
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
      byManager: Array.from(byManager.values())
        .map((p) => ({ key: p.key, label: p.key, students: p.students.size, hours: p.hours }))
        .sort((a, b) => b.hours - a.hours),
      bySubject: Array.from(bySubject.values())
        .map((p) => ({ subject: p.subject, students: p.students.size, hours: p.hours }))
        .sort((a, b) => b.hours - a.hours),
      nextWeekStudents: nextStudents.length,
      nextWeekHours: nextRows.reduce((sum, r) => sum + Number(r.plan_hours ?? 0), 0),
    },
    counts,
    gap,
    finish,
    remaining: remainingInfo,
    consume,
    note:
      '排课口径：自然周（周一起，含已上完和还没上的课）。上周排了课、本周一行都没有的学生单独列出；' +
      '剩余课时取 ' +
      (remainingInfo.source === 'bi'
        ? 'BI「学生科目状态统计」' + (remainingInfo.snapshot ?? '') + ' 当日的科目余额（在读科次，不含停课/结课）'
        : remainingInfo.source === 'excel'
          ? 'Excel 导出的月初剩余（BI 未取到，数字跟着数据截止日）'
          : '在册科次（这批还没有课时数据）') +
      '；学校取 BI 在册学生 ' +
      (register.snapshot ?? '（还没同步）') +
      ' 那天的在读学校。',
  };
}

/** 该批次是否已有排课快照（决定页面走 BI 还是回退到 Excel 课次） */
export function hasPlanSnapshot(reportId: number): boolean {
  const row = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_plan_course WHERE report_id = ?').get(reportId) as
    { n: number } | undefined;
  return Number(row?.n ?? 0) > 0;
}
