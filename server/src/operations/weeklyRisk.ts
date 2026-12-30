/**
 * 单科周均调控（只读本地快照）：
 *   BI「单科周平均（周）」最近两周明细 × 排课实时快照（本周/下周）× 科目余额/在册学生。
 *   1) 上周科次在本周、下周都没有正课时排课 → 两周均未排；
 *   2) 本周已排、但不在上周单科周均明细里的学生×科目 → 未入分母；
 *   3) 连续两周都在单科周均明细、且两周排课计划小时都 < 2h → 周均偏低。
 * 关联统一用学生 ID；科次维度再加科目名，不用姓名匹配。
 */
import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';
import { isoToday, weekStartOf, addDays } from '../renewal/biPlan.js';
import { readLastSettledDates } from './settlementDates.js';
import { readAttendanceSettledDates } from './personalAttendance.js';
import { groupOfSubject } from './monthlyFacts.js';

export const WEEKLY_STUDENT_SUMMARY = 'rptXhPersonSubjectGroupStudentAvgWeek';
export const WEEKLY_STUDENT_DETAIL = 'rptXhPersonSubjectGroupStudentAvgDetailWeek';
export const WEEKLY_SUBJECT_SUMMARY = 'rptXhPersonSubjectGroupSubjectAvgWeek';
export const WEEKLY_SUBJECT_DETAIL = 'rptXhPersonSubjectGroupSubjectAvgDetailWeek';
export const WEEKLY_SUBJECT_LOW_THRESHOLD = 2;
/** 科组名认不出科目时统一归到这里，前端按它筛选不会漏行。 */
export const SUBJECT_GROUP_UNKNOWN = '未归类科组';

export type WeeklyAvgSource = 'student' | 'subject';

export interface WeeklyRiskStudent {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  statusFlag: string | null;
  productTypes: string[];
  subjects: string[];
  teachers: string[];
  sources: WeeklyAvgSource[];
}

export interface WeeklyRiskManagerRow {
  manager: string;
  denominatorStudents: number;
  riskCount: number;
}

export interface WeeklyRiskWeek {
  weekId: number;
  weekName: string;
  weekStart: string;
  weekEnd: string;
  studentRows: number;
  subjectRows: number;
  fetchedAt: string;
  /** BI 周汇总的单科周平均（中心口径：学生课消小时 ÷ 总科次） */
  subjectAvgCount: number | null;
  totalSubjectCount: number | null;
  consumeHours: number | null;
}

export interface WeeklyUnplannedRow {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  statusFlag: string | null;
  productTypes: string[];
  subject: string;
  /** 科组：数学组 / 文科组 / 理综组 / 未归类科组，前端按科组筛选与排序 */
  group: string;
  teachers: string[];
  /** 该学生×该科目的 BI 实时余额合计；没有余额行时 null（未知，不是 0） */
  remainingHours: number | null;
  /** 学生总剩余小时：优先在册学生 rest_quantity，缺失时退回科目余额合计 */
  studentRemainingHours: number | null;
  studentRemainingSource: 'register' | 'subject-sum' | 'none';
  /** 未分配到科目的剩余小时 = 学生总余额 - 科目余额合计（无法核对时 null） */
  unallocatedHours: number | null;
  /** 余额状态为「待开课」的小时合计 */
  pendingContractHours: number | null;
  /** 是否有未分配课时或待开课的合同 */
  hasUnallocatedContract: boolean;
  /** 余额快照的当前科目状态（可能同时有多产品）；未匹配余额时回退上周周报状态。 */
  balanceStatuses: string[];
  /** 上次已结算且有实际课消的日期，未同步课次时为 null。 */
  lastSettledDate: string | null;
  /** 已同步排课快照里该科次最晚的排课日（具体到日）；排课快照不带日（旧数据）时为 null。 */
  lastPlanDate: string | null;
  /** 预排课程明细里最近一次有排课的周起始日：结算日期缺失时的替代参考，不是结算日。 */
  lastPlanWeekStart: string | null;
  lastPlanWeekEnd: string | null;
  /** 那一周该科次的排课计划小时合计（多科合计行不计入单科小时，只作有无排课的参考） */
  lastPlanHours: number | null;
  lastPlanCourseNum: number | null;
  /** 那一周只有「数学,英语」这类多科合计排课行时的小时合计（不能归到单科，单列出来） */
  lastPlanMultiHours: number | null;
  /** 余额最近变更日，仅辅助参考。 */
  lastBalanceChangeDate: string | null;
}

export interface WeeklyUnlistedRow {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  subject: string;
  /** 科组：数学组 / 文科组 / 理综组 / 未归类科组 */
  group: string;
  teachers: string[];
  productTypes: string[];
  /** 仅单科排课行的合计；多科合计行的小时/课次不摊到单科 */
  courseNum: number;
  planHours: number;
  /** subject 为「数学,物理」这类多科合计行：所列科目都算已排，但小时/课次不能归到某一科 */
  hasMultiSubjectPlan: boolean;
  multiSubjectPlanHours: number;
  multiSubjectCourseNum: number;
  /** student = 上周单科明细里没有这个学生；subject = 学生在上周明细，但新增了这个科目 */
  reason: 'student' | 'subject';
  /** 当前科目状态（余额快照优先，排课快照的 student_status 兜底）。 */
  statusFlag: string | null;
  balanceStatuses: string[];
  lastSettledDate: string | null;
  lastPlanDate: string | null;
}

export type WeeklyLowHoursSource = 'actual_charged' | 'plan';

export interface WeeklyTwoWeekRow {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  statusFlag: string | null;
  productTypes: string[];
  subject: string;
  /** 科组：数学组 / 文科组 / 理综组 / 未归类科组 */
  group: string;
  teachers: string[];
  beforeWeekHours: number;
  lastWeekHours: number;
  twoWeekAvg: number;
  /** actual_charged = 两周逐节考勤已扣费小时；plan = 排课计划小时（考勤快照未覆盖两周时的回退） */
  hoursSource: WeeklyLowHoursSource;
  remainingHours: number | null;
  balanceStatuses: string[];
  lastSettledDate: string | null;
  lastPlanDate: string | null;
  lastBalanceChangeDate: string | null;
}

/** C 低周均与 D 良性名单同一行结构：只是两周均值落在阈值两侧。 */
export type WeeklyLowAverageRow = WeeklyTwoWeekRow;
export type WeeklyHealthyRow = WeeklyTwoWeekRow;

export interface WeeklySubjectPlanBoard {
  thisWeek: { start: string; end: string };
  nextWeek: { start: string; end: string };
  unplanned: {
    rows: WeeklyUnplannedRow[];
    pairCount: number;
    studentCount: number;
    denominatorPairs: number;
    denominatorStudents: number;
  };
  unlisted: {
    rows: WeeklyUnlistedRow[];
    pairCount: number;
    scheduledPairs: number;
  };
  lowAverage: {
    status: 'ready' | 'waiting';
    reason: string | null;
    threshold: number;
    rows: WeeklyLowAverageRow[];
    /** 两周都是 0 的科次：已在 A 名单（两周都没排）里，C 不重复列 */
    zeroBothWeeks: number;
    hoursSource: WeeklyLowHoursSource;
    attendanceSnapshots: Array<{ weekStart: string; snapshotDate: string }>;
    /** 两周内有科目只出现在多科合计排课行里的科次数；无法归属单科小时，因此不纳入低周均名单 */
    multiSubjectUnknown: number;
    previousWeek: WeeklyRiskWeek | null;
    lastWeek: WeeklyRiskWeek | null;
    snapshots: Array<{ weekStart: string; fetchedAt: string }>;
  };
  /** D：同样两周都在单科明细、但两周平均 >= 阈值（默认 2h）的良性科次，用来对照「正常节奏长什么样」 */
  healthy: {
    status: 'ready' | 'waiting';
    reason: string | null;
    threshold: number;
    rows: WeeklyHealthyRow[];
    hoursSource: WeeklyLowHoursSource;
    multiSubjectUnknown: number;
    previousWeek: WeeklyRiskWeek | null;
    lastWeek: WeeklyRiskWeek | null;
  };
}

export interface WeeklyArchiveOption extends WeeklyRiskWeek {
  /** 回看这一期名单时传给 /weekly-risk?anchor= 的日期（即那一期本周的周一） */
  viewAnchor: string;
}

export interface WeeklyRiskBoard {
  status: 'ready' | 'waiting';
  reason: string | null;
  anchor: string;
  week: WeeklyRiskWeek | null;
  beforeWeek: WeeklyRiskWeek | null;
  thisWeek: { start: string; end: string };
  nextWeek: { start: string; end: string };
  denominatorStudents: number;
  /** 兼容字段：上周单科/单位分母按学生合并后的本周无排课名单 */
  plannedStudents: number;
  scheduledStudents: number;
  riskStudents: WeeklyRiskStudent[];
  byManager: WeeklyRiskManagerRow[];
  planSnapshotAt: string | null;
  subjectPlan: WeeklySubjectPlanBoard;
  note: string;
  /** 已同步、且本期已经结束的周次，按周倒序；缺最新周时可回看上一期名单（历史，不当成本周清单）。 */
  archiveWeeks: WeeklyArchiveOption[];
}

export interface WeeklyRiskSyncResult {
  status: 'succeeded' | 'empty' | 'failed';
  weekId: number;
  weekName: string | null;
  weekStart: string | null;
  weekEnd: string | null;
  studentRows: number;
  subjectRows: number;
  fetchedAt: string | null;
  message: string;
  priorWeek?: {
    status: 'succeeded' | 'empty' | 'failed';
    weekId: number;
    weekName: string | null;
    weekStart: string;
    weekEnd: string;
    studentRows: number;
    subjectRows: number;
    fetchedAt: string | null;
    message: string;
  } | null;
}

export const WEEKLY_RISK_NOTE =
  '单科周均调控按学生 ID + 科目对齐：先看两周均未排的科次与未分配课时合同，再核对本周新排但不在上周单科分母里的科次；连续两周 <2h 的名单在两周逐节考勤快照均完整时按已扣费实际小时判定，否则回退为排课计划小时并明确标注。';

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function compactDate(value: string): string | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
}

function normKey(value: unknown): string {
  return str(value).replace(/\s+/g, '');
}

function pairKey(studentId: unknown, subject: unknown): string {
  return normKey(studentId) + '\u0001' + normKey(subject);
}

function displaySubject(value: unknown): string {
  return str(value) || '（未填科目）';
}

/** 排课快照的 subject 可能是「数学,物理」多科合计行：拆开用于科次命中，但小时/课次不能摊到各科。 */
function splitSubjectList(value: unknown): string[] {
  const parts = str(value)
    .split(/[,，、;；/]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? [...new Set(parts)] : [displaySubject(value)];
}

/** 本周一 → 上周日；BI week_id = 周日所在年 + 月 + 该月第几个周日（1 起）。 */
export function previousSettledWeek(anchor = isoToday()): { weekId: number; weekStart: string; weekEnd: string } {
  const weekStart = addDays(weekStartOf(anchor), -7);
  const weekEnd = addDays(weekStart, 6);
  const d = new Date(weekEnd + 'T00:00:00Z');
  return {
    weekId: Number(weekEnd.slice(0, 7).replace('-', '')) * 10 + Math.ceil(d.getUTCDate() / 7),
    weekStart,
    weekEnd,
  };
}

/** 给定周一返回那一周的 BI weekId 与周日结束日（周一不是合法日期时抛错）。 */
export function settledWeekOf(weekStart: string): { weekId: number; weekStart: string; weekEnd: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || weekStartOf(weekStart) !== weekStart) {
    throw new Error('周起始日必须是周一（YYYY-MM-DD）：' + weekStart);
  }
  const weekEnd = addDays(weekStart, 6);
  const d = new Date(weekEnd + 'T00:00:00Z');
  return {
    weekId: Number(weekEnd.slice(0, 7).replace('-', '')) * 10 + Math.ceil(d.getUTCDate() / 7),
    weekStart,
    weekEnd,
  };
}

/** 从最近一个已结算周起往前数 count 周，新的在前；用于同步中心逐周建任务。 */
export function recentSettledWeeks(
  count: number,
  now: Date = new Date(),
): Array<{ weekId: number; weekStart: string; weekEnd: string }> {
  const n = Math.max(1, Math.min(1040, Math.floor(count)));
  const latest = previousSettledWeek(isoToday(now));
  return Array.from({ length: n }, (_, index) => settledWeekOf(addDays(latest.weekStart, -7 * index)));
}

type RawRow = Record<string, unknown>;
type Fetcher = typeof fetchReportRows;
type SyncOneResult = Omit<WeeklyRiskSyncResult, 'priorWeek'>;

function pickWeekMeta(
  rows: RawRow[],
  expectStart: string,
  expectEnd: string,
): { weekName: string; weekStart: string; weekEnd: string } | null {
  const names = rows.map((r) => str(r.week_name)).filter(Boolean);
  const durations = rows
    .map((r) => {
      const m = str(r.week_duration).match(/^(\d{8})\s*[~～-]\s*(\d{8})$/);
      return m ? { start: compactDate(m[1]), end: compactDate(m[2]) } : null;
    })
    .filter(Boolean) as Array<{ start: string | null; end: string | null }>;
  const start = durations.map((d) => d.start).find(Boolean);
  const end = durations.map((d) => d.end).find(Boolean);
  if (!start || !end || start !== expectStart || end !== expectEnd) return null;
  return { weekName: names[0] || start + ' ~ ' + end, weekStart: start, weekEnd: end };
}

async function syncOneWeek(
  session: BiSession,
  target: { weekId: number; weekStart: string; weekEnd: string },
  fetcher: Fetcher,
  ownerId: number,
): Promise<SyncOneResult> {
  const orgId = session.orgId;
  const baseSelect = (kind: WeeklyAvgSource) => ({
    // BI 的周字段是范围控件：单周也必须写成 start$$end，传裸周号会报找不到 week_id_f。
    week_id: [target.weekId + '$$' + target.weekId],
    org_id: [orgId],
    branch_tag_id: ['ALL_ID'],
    product_type: ['ALL_ID'],
    grade_id: ['GRADE_ALL_ID'],
    subject_group_id: ['ALL_ID'],
    subject_id: ['ALL_ID'],
    ...(kind === 'subject' ? { teacher_id: ['ALL_ID'] } : {}),
  });
  const failed = (error: unknown): SyncOneResult => ({
    status: 'failed',
    weekId: target.weekId,
    weekName: null,
    weekStart: target.weekStart,
    weekEnd: target.weekEnd,
    studentRows: 0,
    subjectRows: 0,
    fetchedAt: null,
    message: error instanceof Error ? error.message : String(error),
  });
  try {
    const [studentSummary, subjectSummary] = await Promise.all([
      fetcher(session, WEEKLY_STUDENT_SUMMARY, baseSelect('student'), []),
      fetcher(session, WEEKLY_SUBJECT_SUMMARY, baseSelect('subject'), []),
    ]);
    const meta =
      pickWeekMeta(studentSummary, target.weekStart, target.weekEnd) ??
      pickWeekMeta(subjectSummary, target.weekStart, target.weekEnd);
    if (!meta || studentSummary.length === 0 || subjectSummary.length === 0) {
      return {
        status: 'empty',
        weekId: target.weekId,
        weekName: meta?.weekName ?? null,
        weekStart: target.weekStart,
        weekEnd: target.weekEnd,
        studentRows: 0,
        subjectRows: 0,
        fetchedAt: null,
        message:
          '周 ' + target.weekStart + ' ~ ' + target.weekEnd + ' 尚无完整周均汇总（BI 周一 0 点更新），已有周快照保留',
      };
    }
    const [studentRows, subjectRows] = await Promise.all([
      fetcher(session, WEEKLY_STUDENT_DETAIL, baseSelect('student'), []),
      fetcher(session, WEEKLY_SUBJECT_DETAIL, baseSelect('subject'), []),
    ]);
    if (studentRows.length === 0 || subjectRows.length === 0) {
      throw new Error(
        '周均明细为空（单位 ' +
          studentRows.length +
          ' 行 / 单科 ' +
          subjectRows.length +
          ' 行），汇总不为空时视作取数失败，保留旧快照',
      );
    }
    const summaryRow = subjectSummary.find((row) => str(row.week_id) === String(target.weekId)) ?? subjectSummary[0];
    const subjectAvgCount = num(summaryRow?.subject_avg_count);
    const totalSubjectCount = num(summaryRow?.total_subject_count);
    const consumeHours = num(summaryRow?.consume_hours);
    const fetchedAt = new Date().toISOString();
    const insert = renewalDb.prepare(`INSERT INTO renewal_weekly_avg_row
      (owner_id, week_id, source, row_index, student_id, student_name, grade_name, subject_name, teacher_name, last_teacher_name, manager_name, manager_no, product_type_name, status_flag, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const save = renewalDb.transaction(() => {
      renewalDb
        .prepare(
          `INSERT INTO renewal_weekly_avg_week
        (owner_id, week_id, week_name, week_start, week_end, student_rows, subject_rows, fetched_at, subject_avg_count, total_subject_count, consume_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, week_id) DO UPDATE SET week_name=excluded.week_name, week_start=excluded.week_start, week_end=excluded.week_end,
        student_rows=excluded.student_rows, subject_rows=excluded.subject_rows, fetched_at=excluded.fetched_at,
        subject_avg_count=excluded.subject_avg_count, total_subject_count=excluded.total_subject_count, consume_hours=excluded.consume_hours`,
        )
        .run(
          ownerId,
          target.weekId,
          meta.weekName,
          meta.weekStart,
          meta.weekEnd,
          studentRows.length,
          subjectRows.length,
          fetchedAt,
          subjectAvgCount,
          totalSubjectCount,
          consumeHours,
        );
      renewalDb
        .prepare('DELETE FROM renewal_weekly_avg_row WHERE owner_id = ? AND week_id = ?')
        .run(ownerId, target.weekId);
      for (const [source, rows] of [
        ['student', studentRows],
        ['subject', subjectRows],
      ] as const) {
        rows.forEach((row, index) => {
          const payload = JSON.stringify(row);
          insert.run(
            ownerId,
            target.weekId,
            source,
            index,
            str(row.student_id),
            str(row.student_name),
            str(row.grade_name),
            str(row.subject_name),
            str(row.teacher_name),
            str(row.last_teacher_name),
            str(row.study_manager_name),
            str(row.study_manager_no),
            str(row.product_type_name),
            str(row.status_flag),
            payload,
          );
        });
      }
    });
    save();
    return {
      status: 'succeeded',
      weekId: target.weekId,
      weekName: meta.weekName,
      weekStart: meta.weekStart,
      weekEnd: meta.weekEnd,
      studentRows: studentRows.length,
      subjectRows: subjectRows.length,
      fetchedAt,
      message:
        '周均分母 ' + meta.weekName + '：单位 ' + studentRows.length + ' 行 / 单科 ' + subjectRows.length + ' 行',
    };
  } catch (error) {
    return failed(error);
  }
}

/** 同步最近两个已结算周：连续两周周均偏低名单需要两周快照。最近一周失败不写；上上周失败不影响最近一周。 */
export async function syncWeeklyRisk(
  session: BiSession,
  options: { now?: Date; fetcher?: Fetcher; ownerId?: number } = {},
): Promise<WeeklyRiskSyncResult> {
  const fetcher = options.fetcher ?? fetchReportRows;
  const ownerId = options.ownerId ?? session.ownerId ?? 1;
  const target = previousSettledWeek(isoToday(options.now ?? new Date()));
  const latest = await syncOneWeek(session, target, fetcher, ownerId);
  if (latest.status !== 'succeeded') return { ...latest, priorWeek: null };
  const priorTarget = previousSettledWeek(target.weekStart);
  const prior = await syncOneWeek(session, priorTarget, fetcher, ownerId);
  const priorWeek = { ...prior, weekStart: priorTarget.weekStart, weekEnd: priorTarget.weekEnd };
  const prefix =
    '周均分母 ' +
    (latest.weekName ?? latest.weekStart) +
    '：单位 ' +
    latest.studentRows +
    ' 行 / 单科 ' +
    latest.subjectRows +
    ' 行';
  const message =
    prior.status === 'succeeded'
      ? prefix + '；连续周 ' + (prior.weekName ?? prior.weekStart) + '：单科 ' + prior.subjectRows + ' 行'
      : prefix + '；上上周（' + priorTarget.weekStart + ' ~ ' + priorTarget.weekEnd + '）未同步：' + prior.message;
  return { ...latest, message, priorWeek };
}

/** 同步指定周（weekStart 为周一，且必须已结算）；整周替换，失败保留旧快照，不抛异常。 */
export async function syncWeeklyRiskWeek(
  session: BiSession,
  weekStart: string,
  options: { now?: Date; fetcher?: Fetcher; ownerId?: number } = {},
): Promise<WeeklyRiskSyncResult> {
  const ownerId = options.ownerId ?? session.ownerId ?? 1;
  const target = settledWeekOf(weekStart);
  const currentWeekStart = weekStartOf(isoToday(options.now ?? new Date()));
  if (target.weekEnd >= currentWeekStart) {
    return {
      status: 'failed',
      weekId: target.weekId,
      weekName: null,
      weekStart: target.weekStart,
      weekEnd: target.weekEnd,
      studentRows: 0,
      subjectRows: 0,
      fetchedAt: null,
      message: '该周还没结算完（' + target.weekEnd + '），不能按已结算周同步',
    };
  }
  const result = await syncOneWeek(session, target, options.fetcher ?? fetchReportRows, ownerId);
  return { ...result, priorWeek: null };
}

interface StoredWeekRow {
  week_id: number;
  week_name: string;
  week_start: string;
  week_end: string;
  student_rows: number;
  subject_rows: number;
  fetched_at: string;
  subject_avg_count: number | null;
  total_subject_count: number | null;
  consume_hours: number | null;
}
interface StoredAvgRow {
  source: WeeklyAvgSource;
  student_id: string;
  student_name: string | null;
  grade_name: string | null;
  subject_name: string | null;
  teacher_name: string | null;
  manager_name: string | null;
  manager_no: string | null;
  product_type_name: string | null;
  status_flag: string | null;
}

function readWeekByEnd(weekEnd: string, ownerId: number): StoredWeekRow | null {
  return (
    (renewalDb
      .prepare(
        'SELECT * FROM renewal_weekly_avg_week WHERE owner_id = ? AND week_end = ? ORDER BY fetched_at DESC LIMIT 1',
      )
      .get(ownerId, weekEnd) as StoredWeekRow | undefined) ?? null
  );
}

function weekDto(row: StoredWeekRow): WeeklyRiskWeek {
  return {
    weekId: row.week_id,
    weekName: row.week_name,
    weekStart: row.week_start,
    weekEnd: row.week_end,
    studentRows: row.student_rows,
    subjectRows: row.subject_rows,
    fetchedAt: row.fetched_at,
    subjectAvgCount:
      row.subject_avg_count === null || row.subject_avg_count === undefined ? null : Number(row.subject_avg_count),
    totalSubjectCount:
      row.total_subject_count === null || row.total_subject_count === undefined
        ? null
        : Number(row.total_subject_count),
    consumeHours: row.consume_hours === null || row.consume_hours === undefined ? null : Number(row.consume_hours),
  };
}

interface DetailPair {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  statusFlag: string | null;
  productTypes: string[];
  subject: string;
  teachers: string[];
}

function foldDetails(rows: StoredAvgRow[]): Map<string, DetailPair> {
  const map = new Map<string, DetailPair>();
  for (const row of rows) {
    const id = str(row.student_id);
    if (!id) continue;
    const subject = displaySubject(row.subject_name);
    const key = pairKey(id, subject);
    let item = map.get(key);
    if (!item) {
      item = {
        key,
        studentId: id,
        studentName: row.student_name || '（未命名学生）',
        grade: row.grade_name || null,
        manager: row.manager_name || null,
        managerNo: row.manager_no || null,
        statusFlag: row.status_flag || null,
        productTypes: [],
        subject,
        teachers: [],
      };
      map.set(key, item);
    }
    if (!item.statusFlag && row.status_flag) item.statusFlag = row.status_flag;
    if (item.statusFlag === '结课' && row.status_flag === '在读') item.statusFlag = '在读';
    const product = str(row.product_type_name);
    if (product && product !== '汇总' && !item.productTypes.includes(product)) item.productTypes.push(product);
    const teacher = str(row.teacher_name);
    if (teacher && !['汇总', '未知', '-'].includes(teacher) && !item.teachers.includes(teacher))
      item.teachers.push(teacher);
  }
  return map;
}

interface PlanLite {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  teacher: string | null;
  subject: string;
  subjects: string[];
  productTypes: string[];
  courseNum: number;
  planHours: number;
  statusFlag: string | null;
}

function activePlanRows(reportId: number, weekStart: string): PlanLite[] {
  const rows = renewalDb
    .prepare(
      `SELECT student_id, student_name, grade, manager, teacher, subject, product_type, student_status, course_num, plan_hours
    FROM renewal_plan_course WHERE report_id = ? AND week_start = ?`,
    )
    .all(reportId, weekStart) as Array<{
    student_id: string | null;
    student_name: string | null;
    grade: string | null;
    manager: string | null;
    teacher: string | null;
    subject: string | null;
    product_type: string | null;
    student_status: string | null;
    course_num: number | null;
    plan_hours: number | null;
  }>;
  return rows
    .map((row) => ({
      studentId: str(row.student_id),
      studentName: str(row.student_name),
      grade: row.grade ?? null,
      manager: row.manager ?? null,
      teacher: row.teacher ?? null,
      subject: displaySubject(row.subject),
      subjects: splitSubjectList(row.subject),
      productTypes: str(row.product_type) && str(row.product_type) !== '汇总' ? [str(row.product_type)] : [],
      courseNum: Number(row.course_num ?? 0),
      planHours: Number(row.plan_hours ?? 0),
      statusFlag: str(row.student_status) || null,
    }))
    .filter((row) => row.studentId && (row.planHours > 0 || row.courseNum > 0));
}

interface PlanPair {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  subject: string;
  teachers: string[];
  productTypes: string[];
  courseNum: number;
  planHours: number;
  hasMultiSubjectPlan: boolean;
  multiSubjectPlanHours: number;
  multiSubjectCourseNum: number;
  statusFlag: string | null;
}

function foldPlan(rows: PlanLite[]): Map<string, PlanPair> {
  const map = new Map<string, PlanPair>();
  for (const row of rows) {
    const multi = row.subjects.length > 1;
    for (const subject of row.subjects) {
      const key = pairKey(row.studentId, subject);
      let item = map.get(key);
      if (!item) {
        item = {
          key,
          studentId: row.studentId,
          studentName: row.studentName || '（未命名学生）',
          grade: row.grade,
          manager: row.manager,
          subject,
          teachers: [],
          productTypes: [],
          courseNum: 0,
          planHours: 0,
          hasMultiSubjectPlan: false,
          multiSubjectPlanHours: 0,
          multiSubjectCourseNum: 0,
          statusFlag: row.statusFlag,
        };
        map.set(key, item);
      }
      if (!item.statusFlag && row.statusFlag) item.statusFlag = row.statusFlag;
      if (item.statusFlag === '结课' && row.statusFlag === '在读') item.statusFlag = '在读';
      if (row.teacher && !['汇总', '未知', '-'].includes(row.teacher) && !item.teachers.includes(row.teacher))
        item.teachers.push(row.teacher);
      for (const product of row.productTypes) if (!item.productTypes.includes(product)) item.productTypes.push(product);
      // 多科合计行让每个所列科目都算「已排」，但小时/课次只记在 multi 字段，不伪造成某一科的单科课时。
      if (multi) {
        item.hasMultiSubjectPlan = true;
        item.multiSubjectPlanHours += row.planHours;
        item.multiSubjectCourseNum += row.courseNum;
      } else {
        item.courseNum += row.courseNum;
        item.planHours += row.planHours;
      }
    }
  }
  for (const item of map.values()) {
    item.courseNum = round2(item.courseNum);
    item.planHours = round2(item.planHours);
    item.multiSubjectPlanHours = round2(item.multiSubjectPlanHours);
    item.multiSubjectCourseNum = round2(item.multiSubjectCourseNum);
  }
  return map;
}

interface StudentBalanceSummary {
  subjectHours: Map<string, number>;
  statuses: Map<string, Set<string>>;
  changes: Map<string, string>;
  totalSubjectHours: number;
  pendingHours: number;
}

function readBalances(reportId: number): Map<string, StudentBalanceSummary> {
  const map = new Map<string, StudentBalanceSummary>();
  const rows = renewalDb
    .prepare(
      'SELECT student_id, subject, subject_status, remaining_hours, change_date FROM renewal_plan_balance WHERE report_id = ?',
    )
    .all(reportId) as Array<{
    student_id: string;
    subject: string | null;
    subject_status: string | null;
    remaining_hours: number | null;
    change_date: string | null;
  }>;
  for (const row of rows) {
    const id = str(row.student_id);
    if (!id) continue;
    let item = map.get(id);
    if (!item) {
      item = {
        subjectHours: new Map(),
        statuses: new Map(),
        changes: new Map(),
        totalSubjectHours: 0,
        pendingHours: 0,
      };
      map.set(id, item);
    }
    const hours = Number(row.remaining_hours ?? 0);
    const subject = normKey(row.subject);
    const status = str(row.subject_status);
    if (status) {
      const set = item.statuses.get(subject) ?? new Set<string>();
      set.add(status);
      item.statuses.set(subject, set);
    }
    const changed = str(row.change_date);
    if (changed && (!item.changes.has(subject) || changed > item.changes.get(subject)!))
      item.changes.set(subject, changed);
    item.subjectHours.set(subject, round2((item.subjectHours.get(subject) ?? 0) + hours));
    item.totalSubjectHours = round2(item.totalSubjectHours + hours);
    if (str(row.subject_status) === '待开课') item.pendingHours = round2(item.pendingHours + hours);
  }
  return map;
}

function readRegisterTotals(reportId: number): Map<string, number> {
  const map = new Map<string, number>();
  const rows = renewalDb
    .prepare('SELECT student_id, rest_quantity FROM renewal_student_register WHERE report_id = ?')
    .all(reportId) as Array<{ student_id: string; rest_quantity: number | null }>;
  for (const row of rows) {
    const id = str(row.student_id);
    if (id) map.set(id, Number(row.rest_quantity ?? 0));
  }
  return map;
}

function balanceInfo(
  studentId: string,
  subject: string,
  balances: Map<string, StudentBalanceSummary>,
  registers: Map<string, number>,
) {
  const sb = balances.get(studentId);
  const subjectKey = normKey(subject);
  const remainingHours = sb?.subjectHours.has(subjectKey) ? round2(sb.subjectHours.get(subjectKey)!) : null;
  const registerHours = registers.has(studentId) ? round2(registers.get(studentId)!) : null;
  const studentRemainingHours = registerHours ?? (sb ? round2(sb.totalSubjectHours) : null);
  const studentRemainingSource: 'register' | 'subject-sum' | 'none' =
    registerHours !== null ? 'register' : sb ? 'subject-sum' : 'none';
  const unallocatedHours =
    registerHours !== null ? round2(Math.max(0, registerHours - (sb?.totalSubjectHours ?? 0))) : null;
  const pendingContractHours = sb ? round2(sb.pendingHours) : null;
  return {
    remainingHours,
    studentRemainingHours,
    studentRemainingSource,
    unallocatedHours,
    pendingContractHours,
    hasUnallocatedContract: (unallocatedHours ?? 0) > 0.01 || (pendingContractHours ?? 0) > 0.01,
    balanceStatuses: [...(sb?.statuses.get(subjectKey) ?? [])].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    lastBalanceChangeDate: sb?.changes.get(subjectKey) ?? null,
  };
}

interface LastPlanInfo {
  weekStart: string;
  weekEnd: string;
  planHours: number;
  courseNum: number;
  multiHours: number;
}

/**
 * A 名单的「上次已结算」经常是空（课次还没结算入库），这时退一步给出「预排课程明细里最近一次有排课的周」。
 * 只认 plan_hours>0 或 course_num>0 的行；多科合计行的小时单列，不摊到单科。
 */
function readLastPlanByPair(reportId: number, beforeStart: string): Map<string, LastPlanInfo> {
  const weeks = renewalDb
    .prepare(
      'SELECT DISTINCT week_start, week_end FROM renewal_plan_course WHERE report_id = ? AND week_start < ? ORDER BY week_start DESC',
    )
    .all(reportId, beforeStart) as Array<{ week_start: string; week_end: string }>;
  const out = new Map<string, LastPlanInfo>();
  for (const week of weeks) {
    const pairs = foldPlan(activePlanRows(reportId, week.week_start));
    for (const pair of pairs.values()) {
      if (out.has(pair.key)) continue;
      out.set(pair.key, {
        weekStart: week.week_start,
        weekEnd: week.week_end,
        planHours: pair.planHours,
        courseNum: pair.courseNum,
        multiHours: pair.multiSubjectPlanHours,
      });
    }
  }
  return out;
}

/**
 * 已同步排课里每个「学生 + 科目」最晚的排课日（具体到日）：周窗口快照（BI 的 dt 落在 plan_date）为主，
 * 按日快照（plan_day）补旧数据。只认 plan_hours>0 或 course_num>0 的行；多科合计行列出哪几科就算哪几科有排。
 * 与 lastPlanWeekStart 的区别是这里有具体日期；旧数据的 plan_date 是 NULL 时由页面回退到周范围。
 */
function readLastPlanDates(reportId: number, ownerId: number): Map<string, string> {
  const out = new Map<string, string>();
  const add = (row: { plan_date: string | null; student_id: string | null; subject: string | null }) => {
    const studentId = str(row.student_id);
    const date = str(row.plan_date);
    if (!studentId || !date) return;
    for (const subject of splitSubjectList(row.subject)) {
      const key = pairKey(studentId, subject);
      const prev = out.get(key);
      if (!prev || date > prev) out.set(key, date);
    }
  };
  const courseRows = renewalDb
    .prepare(
      `SELECT plan_date, student_id, subject FROM renewal_plan_course
    WHERE report_id = ? AND plan_date IS NOT NULL AND plan_date <> ''
      AND (COALESCE(plan_hours, 0) > 0 OR COALESCE(course_num, 0) > 0)`,
    )
    .all(reportId) as Array<{
    plan_date: string | null;
    student_id: string | null;
    subject: string | null;
  }>;
  for (const row of courseRows) add(row);
  const dayRows = renewalDb
    .prepare(
      `SELECT d.plan_date, d.student_id, d.subject FROM renewal_plan_day d
    JOIN renewal_report r ON r.id = d.report_id AND r.uploaded_by = ?
    WHERE d.plan_date IS NOT NULL AND d.plan_date <> ''
      AND (COALESCE(d.plan_hours, 0) > 0 OR COALESCE(d.course_num, 0) > 0)`,
    )
    .all(ownerId) as Array<{
    plan_date: string | null;
    student_id: string | null;
    subject: string | null;
  }>;
  for (const row of dayRows) add(row);
  return out;
}

function latestPlanForWeek(weekStart: string, ownerId: number): { reportId: number; fetchedAt: string } | null {
  return (
    (renewalDb
      .prepare(
        'SELECT p.report_id AS reportId, MAX(p.fetched_at) AS fetchedAt FROM renewal_plan_course p JOIN renewal_report r ON r.id = p.report_id WHERE p.week_start = ? AND r.uploaded_by = ? GROUP BY p.report_id ORDER BY fetchedAt DESC, p.report_id DESC LIMIT 1',
      )
      .get(weekStart, ownerId) as { reportId: number; fetchedAt: string } | undefined) ?? null
  );
}

interface AttendanceWeekAggregate {
  hoursByPair: Map<string, number>;
  snapshotDate: string;
}

function monthLastDay(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * 用逐节考勤算一周内每个「学生 ID + 科目」的已扣费实际小时。
 * 只有该周覆盖到的每个自然月都有晚于覆盖末日的快照、该周存在已扣费行、且已扣费行都有时长时才返回；
 * 否则返回 null，由调用方回退到排课计划口径，不用不完整快照把科次误判成 0。
 */
function attendanceWeekHours(weekStart: string, weekEnd: string, ownerId: number): AttendanceWeekAggregate | null {
  const months: string[] = [];
  for (let cursor = weekStart; cursor <= weekEnd;) {
    const month = cursor.slice(0, 7);
    if (!months.includes(month)) months.push(month);
    cursor = addDays(monthLastDay(month), 1);
  }
  const placeholders = months.map(() => '?').join(',');
  const owners = renewalDb
    .prepare(
      'SELECT owner_id, MAX(fetched_at) AS fetched_at FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month IN (' +
        placeholders +
        ') GROUP BY owner_id ORDER BY fetched_at DESC, owner_id ASC',
    )
    .all(ownerId, ...months) as Array<{ owner_id: number; fetched_at: string }>;
  for (const owner of owners) {
    const snapshots: Array<{ month: string; snapshotDate: string }> = [];
    let complete = true;
    for (const month of months) {
      const coverageEnd = weekEnd < monthLastDay(month) ? weekEnd : monthLastDay(month);
      const head = renewalDb
        .prepare(
          'SELECT snapshot_dt FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt > ? ORDER BY snapshot_dt DESC, fetched_at DESC LIMIT 1',
        )
        .get(owner.owner_id, month, coverageEnd) as { snapshot_dt: string } | undefined;
      if (!head) {
        complete = false;
        break;
      }
      snapshots.push({ month, snapshotDate: head.snapshot_dt });
    }
    if (!complete) continue;
    const hoursByPair = new Map<string, number>();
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
        const studentId = normKey(row.student_id);
        if (!studentId || row.duration_hours === null || !Number.isFinite(row.duration_hours)) {
          invalid = true;
          break;
        }
        chargedRows += 1;
        const key = pairKey(studentId, displaySubject(row.subject));
        hoursByPair.set(key, (hoursByPair.get(key) ?? 0) + row.duration_hours);
      }
      if (invalid) break;
    }
    if (invalid || chargedRows === 0) continue;
    const snapshotDate = snapshots.reduce((max, item) => (item.snapshotDate > max ? item.snapshotDate : max), '');
    return { hoursByPair, snapshotDate };
  }
  return null;
}
function emptySubjectPlan(anchor: string): WeeklySubjectPlanBoard {
  const thisStart = weekStartOf(anchor);
  return {
    thisWeek: { start: thisStart, end: addDays(thisStart, 6) },
    nextWeek: { start: addDays(thisStart, 7), end: addDays(thisStart, 13) },
    unplanned: { rows: [], pairCount: 0, studentCount: 0, denominatorPairs: 0, denominatorStudents: 0 },
    unlisted: { rows: [], pairCount: 0, scheduledPairs: 0 },
    lowAverage: {
      status: 'waiting',
      reason: null,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      zeroBothWeeks: 0,
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      attendanceSnapshots: [],
      previousWeek: null,
      lastWeek: null,
      snapshots: [],
    },
    healthy: {
      status: 'waiting',
      reason: null,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      previousWeek: null,
      lastWeek: null,
    },
  };
}

/** 已同步且本期（周均周次的后一周）已经结束的周次，用于缺周时回看上一期名单。 */
function readArchiveWeeks(currentThisStart: string, ownerId: number): WeeklyArchiveOption[] {
  const rows = renewalDb
    .prepare('SELECT * FROM renewal_weekly_avg_week WHERE owner_id = ? ORDER BY week_start DESC LIMIT 12')
    .all(ownerId) as StoredWeekRow[];
  return rows
    .map((row) => ({ ...weekDto(row), viewAnchor: addDays(row.week_start, 7) }))
    .filter((item) => item.viewAnchor < currentThisStart)
    .slice(0, 6);
}

/** 读当前周的单科周均调控板；周报/排课未就绪返回 waiting，不拿旧周名单充当本周清单。 */
export function getWeeklyRisk(anchor = isoToday(), ownerId = 1): WeeklyRiskBoard {
  const thisStart = weekStartOf(anchor);
  const thisEnd = addDays(thisStart, 6);
  const nextStart = addDays(thisStart, 7);
  const nextEnd = addDays(thisStart, 13);
  const thisWeek = { start: thisStart, end: thisEnd };
  const nextWeek = { start: nextStart, end: nextEnd };
  const archiveWeeks = readArchiveWeeks(thisStart, ownerId);
  const empty: WeeklyRiskBoard = {
    status: 'waiting',
    reason: null,
    anchor,
    week: null,
    beforeWeek: null,
    thisWeek,
    nextWeek,
    denominatorStudents: 0,
    plannedStudents: 0,
    scheduledStudents: 0,
    riskStudents: [],
    byManager: [],
    planSnapshotAt: null,
    subjectPlan: emptySubjectPlan(anchor),
    note: WEEKLY_RISK_NOTE,
    archiveWeeks,
  };
  const prevEnd = addDays(thisStart, -1);
  const weekRow = readWeekByEnd(prevEnd, ownerId);
  if (!weekRow)
    return {
      ...empty,
      reason: '还没有上周（截至 ' + prevEnd + '）的单科周平均明细。BI 周一 0 点更新后，刷新数据再看。',
    };
  const boardWeek = weekDto(weekRow);
  const beforeRow = readWeekByEnd(addDays(thisStart, -8), ownerId);
  const beforeWeek = beforeRow ? weekDto(beforeRow) : null;
  const allRows = renewalDb
    .prepare(
      "SELECT source, student_id, student_name, grade_name, subject_name, teacher_name, manager_name, manager_no, product_type_name, status_flag FROM renewal_weekly_avg_row WHERE owner_id = ? AND week_id = ? ORDER BY CASE source WHEN 'student' THEN 0 ELSE 1 END, row_index",
    )
    .all(ownerId, weekRow.week_id) as StoredAvgRow[];
  const studentMap = new Map<string, WeeklyRiskStudent>();
  for (const row of allRows) {
    const id = str(row.student_id);
    if (!id) continue;
    let item = studentMap.get(id);
    if (!item) {
      item = {
        studentId: id,
        studentName: row.student_name || '（未命名学生）',
        grade: row.grade_name,
        manager: row.manager_name,
        managerNo: row.manager_no,
        statusFlag: row.status_flag,
        productTypes: [],
        subjects: [],
        teachers: [],
        sources: [],
      };
      studentMap.set(id, item);
    }
    if (!item.sources.includes(row.source)) item.sources.push(row.source);
    if (!item.grade && row.grade_name) item.grade = row.grade_name;
    if (!item.manager && row.manager_name) item.manager = row.manager_name;
    if (!item.managerNo && row.manager_no) item.managerNo = row.manager_no;
    if (!item.statusFlag && row.status_flag) item.statusFlag = row.status_flag;
    const productType = str(row.product_type_name);
    if (productType && productType !== '汇总' && !item.productTypes.includes(productType))
      item.productTypes.push(productType);
    if (row.source === 'subject') {
      const subject = str(row.subject_name);
      if (subject && subject !== '汇总' && !item.subjects.includes(subject)) item.subjects.push(subject);
      const teacher = str(row.teacher_name);
      if (teacher && !['汇总', '未知', '-'].includes(teacher) && !item.teachers.includes(teacher))
        item.teachers.push(teacher);
    }
  }
  const snapshot = renewalDb
    .prepare(
      `SELECT p.report_id, MAX(p.fetched_at) AS fetched_at, COUNT(DISTINCT p.week_start) AS weeks
    FROM renewal_plan_course p JOIN renewal_report r ON r.id = p.report_id AND r.uploaded_by = ? WHERE p.week_start IN (?, ?) GROUP BY p.report_id HAVING weeks = 2
    ORDER BY fetched_at DESC, p.report_id DESC LIMIT 1`,
    )
    .get(ownerId, thisStart, nextStart) as { report_id: number; fetched_at: string } | undefined;
  if (!snapshot) {
    const onlyLast = renewalDb
      .prepare(`SELECT week_id FROM renewal_weekly_avg_week WHERE owner_id = ? AND week_end = ?`)
      .get(ownerId, addDays(thisStart, -8));
    const reason =
      '本周（' +
      thisStart +
      ' ~ ' +
      thisEnd +
      '）与下周（' +
      nextStart +
      ' ~ ' +
      nextEnd +
      '）的排课快照未齐，无法判断两周均未排。';
    const lowAverage: WeeklySubjectPlanBoard['lowAverage'] = {
      status: 'waiting',
      reason,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      zeroBothWeeks: 0,
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      attendanceSnapshots: [],
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
      snapshots: [],
    };
    const healthy: WeeklySubjectPlanBoard['healthy'] = {
      status: 'waiting',
      reason,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
    };
    void onlyLast;
    return {
      ...empty,
      week: boardWeek,
      beforeWeek,
      denominatorStudents: studentMap.size,
      subjectPlan: { ...emptySubjectPlan(anchor), lowAverage, healthy },
      reason:
        '本周（' +
        thisStart +
        ' ~ ' +
        thisEnd +
        '）或下周（' +
        nextStart +
        ' ~ ' +
        nextEnd +
        '）的排课快照还没有同步，补同步后再判断。',
    };
  }
  const currentRows = activePlanRows(snapshot.report_id, thisStart);
  const nextRows = activePlanRows(snapshot.report_id, nextStart);
  const currentPairs = foldPlan(currentRows);
  const nextPairs = foldPlan(nextRows);
  const lastDetails = foldDetails(allRows.filter((row) => row.source === 'subject'));
  const balances = readBalances(snapshot.report_id);
  // 「上次已结算」以逐节考勤最新快照的已扣费记录为准，并兼容旧的已结算课次表；取两者中较晚的日期。
  const lastSettled = readLastSettledDates(ownerId);
  for (const [key, date] of readAttendanceSettledDates(ownerId, anchor)) {
    if (!lastSettled.has(key) || date > lastSettled.get(key)!) lastSettled.set(key, date);
  }
  const lastPlanDates = readLastPlanDates(snapshot.report_id, ownerId);
  const registers = readRegisterTotals(snapshot.report_id);

  // 兼容旧的学管分工（学生级口径），新版页面用 subjectPlan 三张表。
  const currentStudentIds = new Set(currentRows.map((row) => row.studentId));
  const riskStudents = [...studentMap.values()].filter((item) => !currentStudentIds.has(item.studentId));
  const byManagerMap = new Map<string, WeeklyRiskManagerRow>();
  for (const item of studentMap.values()) {
    const manager = item.manager || '未匹配学管';
    let row = byManagerMap.get(manager);
    if (!row) {
      row = { manager, denominatorStudents: 0, riskCount: 0 };
      byManagerMap.set(manager, row);
    }
    row.denominatorStudents += 1;
  }
  for (const item of riskStudents) {
    const row = byManagerMap.get(item.manager || '未匹配学管');
    if (row) row.riskCount += 1;
  }
  const byManager = [...byManagerMap.values()].sort(
    (a, b) => b.riskCount - a.riskCount || a.manager.localeCompare(b.manager, 'zh-CN'),
  );

  // A: 上周单科明细里，本周、下周都没有正课时排课的科次。
  const unplannedRows: WeeklyUnplannedRow[] = [];
  const lastPlanByPair = readLastPlanByPair(snapshot.report_id, thisStart);
  for (const detail of lastDetails.values()) {
    if (currentPairs.has(detail.key) || nextPairs.has(detail.key)) continue;
    const bi = balanceInfo(detail.studentId, detail.subject, balances, registers);
    const lastPlan = lastPlanByPair.get(detail.key);
    unplannedRows.push({
      key: detail.key,
      studentId: detail.studentId,
      studentName: detail.studentName,
      grade: detail.grade,
      manager: detail.manager,
      managerNo: detail.managerNo,
      statusFlag: detail.statusFlag,
      productTypes: detail.productTypes,
      subject: detail.subject,
      group: groupOfSubject(detail.subject) ?? SUBJECT_GROUP_UNKNOWN,
      teachers: detail.teachers,
      ...bi,
      lastSettledDate: lastSettled.get(detail.key) ?? null,
      lastPlanDate: lastPlanDates.get(detail.key) ?? null,
      lastPlanWeekStart: lastPlan?.weekStart ?? null,
      lastPlanWeekEnd: lastPlan?.weekEnd ?? null,
      lastPlanHours: lastPlan ? round2(lastPlan.planHours) : null,
      lastPlanCourseNum: lastPlan ? round2(lastPlan.courseNum) : null,
      lastPlanMultiHours: lastPlan && lastPlan.multiHours > 0 ? round2(lastPlan.multiHours) : null,
    });
  }
  unplannedRows.sort(
    (a, b) =>
      (a.manager || '').localeCompare(b.manager || '', 'zh-CN') ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.subject.localeCompare(b.subject, 'zh-CN'),
  );

  // B: 本周有排课、但不在上周单科明细里的科次。
  const detailStudents = new Set([...lastDetails.values()].map((row) => row.studentId));
  const unlistedRows: WeeklyUnlistedRow[] = [];
  for (const pair of currentPairs.values()) {
    if (lastDetails.has(pair.key)) continue;
    const bi = balanceInfo(pair.studentId, pair.subject, balances, registers);
    unlistedRows.push({
      key: pair.key,
      studentId: pair.studentId,
      studentName: pair.studentName,
      grade: pair.grade,
      manager: pair.manager,
      subject: pair.subject,
      group: groupOfSubject(pair.subject) ?? SUBJECT_GROUP_UNKNOWN,
      teachers: pair.teachers,
      productTypes: pair.productTypes,
      courseNum: pair.courseNum,
      planHours: pair.planHours,
      hasMultiSubjectPlan: pair.hasMultiSubjectPlan,
      multiSubjectPlanHours: pair.multiSubjectPlanHours,
      multiSubjectCourseNum: pair.multiSubjectCourseNum,
      reason: detailStudents.has(pair.studentId) ? 'subject' : 'student',
      statusFlag: pair.statusFlag,
      balanceStatuses: bi.balanceStatuses,
      lastSettledDate: lastSettled.get(pair.key) ?? null,
      lastPlanDate: lastPlanDates.get(pair.key) ?? null,
    });
  }
  unlistedRows.sort(
    (a, b) =>
      (a.manager || '').localeCompare(b.manager || '', 'zh-CN') ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.subject.localeCompare(b.subject, 'zh-CN'),
  );

  // C: 连续两周（上上周、上周）都在单科明细且两周都 < 2h。两周逐节考勤快照完整覆盖时按已扣费实际小时，否则回退排课计划小时。
  const beforeStart = addDays(thisStart, -14);
  const lastStart = addDays(thisStart, -7);
  const beforeDetails = beforeRow
    ? foldDetails(
        renewalDb
          .prepare(
            "SELECT source, student_id, student_name, grade_name, subject_name, teacher_name, manager_name, manager_no, product_type_name, status_flag FROM renewal_weekly_avg_row WHERE owner_id = ? AND week_id = ? AND source = 'subject' ORDER BY row_index",
          )
          .all(ownerId, beforeRow.week_id) as StoredAvgRow[],
      )
    : new Map<string, DetailPair>();
  const beforeActual = attendanceWeekHours(beforeStart, addDays(beforeStart, 6), ownerId);
  const lastActual = attendanceWeekHours(lastStart, addDays(lastStart, 6), ownerId);
  const useActual = beforeActual !== null && lastActual !== null;
  const beforePlan = latestPlanForWeek(beforeStart, ownerId);
  const lastPlan = latestPlanForWeek(lastStart, ownerId);
  let lowAverage: WeeklySubjectPlanBoard['lowAverage'];
  let healthy: WeeklySubjectPlanBoard['healthy'];
  if (!beforeWeek || !beforeRow || beforeDetails.size === 0) {
    const reason =
      '还缺上上周（' +
      beforeStart +
      ' ~ ' +
      addDays(beforeStart, 6) +
      '）的单科周平均明细，连续两周名单暂不能算。同步最近两周数据后再看。';
    lowAverage = {
      status: 'waiting',
      reason,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      zeroBothWeeks: 0,
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      attendanceSnapshots: [],
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
      snapshots: [],
    };
    healthy = {
      status: 'waiting',
      reason,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
    };
  } else if (!useActual && (!beforePlan || !lastPlan)) {
    const reason =
      '连续两周名单需要 ' +
      beforeStart +
      ' 与 ' +
      lastStart +
      ' 两周的排课快照（或完整覆盖两周的逐节考勤快照）；目前缺' +
      (!beforePlan ? ' ' + beforeStart : '') +
      (!lastPlan ? ' ' + lastStart : '') +
      '。';
    lowAverage = {
      status: 'waiting',
      reason,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      zeroBothWeeks: 0,
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      attendanceSnapshots: [],
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
      snapshots: [],
    };
    healthy = {
      status: 'waiting',
      reason,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: [],
      multiSubjectUnknown: 0,
      hoursSource: 'plan',
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
    };
  } else {
    const beforeAgg = useActual ? null : foldPlan(activePlanRows(beforePlan!.reportId, beforeStart));
    const lastAgg = useActual ? null : foldPlan(activePlanRows(lastPlan!.reportId, lastStart));
    const lowRows: WeeklyLowAverageRow[] = [];
    const healthyRows: WeeklyHealthyRow[] = [];
    let multiSubjectUnknown = 0;
    let zeroBothWeeks = 0;
    for (const detail of lastDetails.values()) {
      if (!beforeDetails.has(detail.key)) continue;
      let h1: number;
      let h2: number;
      if (useActual) {
        h1 = beforeActual!.hoursByPair.get(detail.key) ?? 0;
        h2 = lastActual!.hoursByPair.get(detail.key) ?? 0;
      } else {
        const beforePair = beforeAgg!.get(detail.key);
        const lastPair = lastAgg!.get(detail.key);
        // 多科合计行只说明「排过」，不能说明这一科排了几小时；不把整行小时塞给单科去判定 <2h。
        if (beforePair?.hasMultiSubjectPlan || lastPair?.hasMultiSubjectPlan) {
          multiSubjectUnknown += 1;
          continue;
        }
        h1 = beforePair?.planHours ?? 0;
        h2 = lastPair?.planHours ?? 0;
      }
      const prevDetail = beforeDetails.get(detail.key)!;
      const bi = balanceInfo(detail.studentId, detail.subject, balances, registers);
      const row: WeeklyTwoWeekRow = {
        key: detail.key,
        studentId: detail.studentId,
        studentName: detail.studentName,
        grade: detail.grade || prevDetail.grade,
        manager: detail.manager || prevDetail.manager,
        managerNo: detail.managerNo || prevDetail.managerNo,
        statusFlag: detail.statusFlag || prevDetail.statusFlag,
        productTypes: detail.productTypes,
        subject: detail.subject,
        group: groupOfSubject(detail.subject) ?? SUBJECT_GROUP_UNKNOWN,
        teachers: detail.teachers.length > 0 ? detail.teachers : prevDetail.teachers,
        beforeWeekHours: round2(h1),
        lastWeekHours: round2(h2),
        twoWeekAvg: round2((h1 + h2) / 2),
        hoursSource: useActual ? 'actual_charged' : 'plan',
        remainingHours: bi.remainingHours,
        balanceStatuses: bi.balanceStatuses,
        lastSettledDate: lastSettled.get(detail.key) ?? null,
        lastPlanDate: lastPlanDates.get(detail.key) ?? null,
        lastBalanceChangeDate: bi.lastBalanceChangeDate,
      };
      // 两周都是 0 的科次已经在 A 名单（两周都没排）里，C 再列一次只是重复噪音；单独计数供页面说明。
      if (h1 === 0 && h2 === 0) {
        zeroBothWeeks += 1;
        continue;
      }
      if (h1 < WEEKLY_SUBJECT_LOW_THRESHOLD && h2 < WEEKLY_SUBJECT_LOW_THRESHOLD) lowRows.push(row);
      else if (row.twoWeekAvg >= WEEKLY_SUBJECT_LOW_THRESHOLD) healthyRows.push(row);
    }
    const byPair = (a: WeeklyTwoWeekRow, b: WeeklyTwoWeekRow) =>
      (a.manager || '').localeCompare(b.manager || '', 'zh-CN') ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.subject.localeCompare(b.subject, 'zh-CN');
    lowRows.sort(byPair);
    healthyRows.sort(byPair);
    lowAverage = {
      status: 'ready',
      reason: null,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: lowRows,
      zeroBothWeeks,
      multiSubjectUnknown,
      hoursSource: useActual ? 'actual_charged' : 'plan',
      attendanceSnapshots: useActual
        ? [
            { weekStart: beforeStart, snapshotDate: beforeActual!.snapshotDate },
            { weekStart: lastStart, snapshotDate: lastActual!.snapshotDate },
          ]
        : [],
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
      snapshots: useActual
        ? []
        : [
            { weekStart: beforeStart, fetchedAt: beforePlan!.fetchedAt },
            { weekStart: lastStart, fetchedAt: lastPlan!.fetchedAt },
          ],
    };
    healthy = {
      status: 'ready',
      reason: null,
      threshold: WEEKLY_SUBJECT_LOW_THRESHOLD,
      rows: healthyRows,
      multiSubjectUnknown,
      hoursSource: useActual ? 'actual_charged' : 'plan',
      previousWeek: beforeWeek,
      lastWeek: boardWeek,
    };
  }

  return {
    status: 'ready',
    reason: null,
    anchor,
    week: boardWeek,
    beforeWeek,
    thisWeek,
    nextWeek,
    denominatorStudents: studentMap.size,
    plannedStudents: currentStudentIds.size,
    scheduledStudents: studentMap.size - riskStudents.length,
    riskStudents,
    byManager,
    planSnapshotAt: snapshot.fetched_at,
    subjectPlan: {
      thisWeek,
      nextWeek,
      unplanned: {
        rows: unplannedRows,
        pairCount: unplannedRows.length,
        studentCount: new Set(unplannedRows.map((row) => row.studentId)).size,
        denominatorPairs: lastDetails.size,
        denominatorStudents: new Set([...lastDetails.values()].map((row) => row.studentId)).size,
      },
      unlisted: { rows: unlistedRows, pairCount: unlistedRows.length, scheduledPairs: currentPairs.size },
      lowAverage,
      healthy,
    },
    note: WEEKLY_RISK_NOTE,
    archiveWeeks,
  };
}
