import { renewalDb } from '../renewal/db.js';
import { liveRemaining } from '../renewal/biPlan.js';
import { listReports } from '../renewal/renewalService.js';
import { perfContractKey } from '../renewal/perfContract.js';
import { biMonthReport, opsMonths, type OpsBasis, type OpsMonthOption } from './sources.js';
import { getOpsLive, type OpsLive } from './opsLive.js';
import { getOpsTeach, type OpsTeachLive } from './opsTeach.js';
import { getOpsCapacity, type OpsCapacityLive } from './opsCapacity.js';
import { getOpsTeacherConsume, type OpsTeacherConsumeLive } from './teacherConsume.js';

/**
 * 经营看板取数：课时消耗 + 营业收入。
 *
 * 数据都来自续费统计批次（同一学习中心、同一统计月）：
 * - 课时消耗：renewal_consumption_monthly（月 × 老师：节数 / 排课小时 / 实上课时 / 未结算）
 * - 剩余课时：renewal_subject_detail（在册科次明细，按学生×科目摊开，可汇总成「课时库存」）
 * - 营业收入：renewal_live_perf（Boss 实时业绩快照），没有快照时回落到 renewal_actual_perf
 *
 * 口径提醒（前端文案同源）：
 * - 课时消耗只到「老师」这一层，没有科目 / 年级维度，因为源表就是这么导出的；
 * - 营业收入是「合同确认金额」（新签 + 续费 − 退费），与现金流看板的「收款」不是一回事。
 */

export interface OpsMonthly {
  month: string;
  /** 「科次」：BI = 学生×科目行，Excel = 课程 ID 去重 / 月×老师汇总的节数 */
  sessions: number;
  scheduledHours: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  avgSessionHours: number | null;
  /** 当月刚开几天，节数远少于其他月，趋势图要标「进行中」，不能当完整月比较 */
  partial: boolean;
  /** 这个月的课时从哪来：BI 已辅导 / Excel 课次流水 / Excel 月×老师汇总 */
  basis: OpsBasis;
  snapshotAt: string | null;
}

export interface OpsTeacher {
  teacher: string;
  sessions: number;
  scheduledHours: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  students: number;
  hoursPerStudent: number | null;
  share: number | null;
}

export interface OpsSegment {
  segment: string;
  hours: number;
  students: number;
}

export interface OpsSubjectHours {
  subject: string;
  hours: number;
  students: number;
}

export interface OpsConsumption {
  months: OpsMonthly[];
  /** 本学年起点（YYYY-MM）：每年 9 月 1 日起累计，1-8 月属于上一学年 */
  schoolYearStart: string | null;
  total: {
    sessions: number;
    scheduledHours: number;
    actualHours: number;
    unsettledHours: number;
    settledHours: number;
    execution: number | null;
    avgSessionHours: number | null;
    students: number;
    hoursPerStudent: number | null;
    lastMonthActual: number | null;
    /** 上一个完整月的实上课时与节数，环比的分母 */
    prevMonthActual: number | null;
    prevMonthSessions: number | null;
    mom: number | null;
    /** 上月节数太少时环比是噪音（几节课的波动能造出 −99%），前端据此不显示具体数字 */
    momReliable: boolean;
  };
  byTeacher: OpsTeacher[];
  /** 老师榜口径：schoolYear=BI 月报按月落库累计；month=当月辅导明细回退（BI 月报缺老师列时） */
  byTeacherScope?: 'schoolYear' | 'month';
  /** byTeacherScope=month 时是哪个月 */
  byTeacherMonth?: string | null;
  inventory: {
    remainingHours: number;
    students: number;
    avgPerStudent: number | null;
    monthsCover: number | null;
    segments: OpsSegment[];
  };
  bySubjectHours: OpsSubjectHours[];
}

export interface OpsRevenueBucket {
  label: string;
  amount: number;
  /** 合同数：同生同年级同一类型的多产品拆行并成一份，与续费看板现金流同口径 */
  contracts: number;
  /** 明细行数：业绩表里的原始行，产品结构 / 退费追责要看到它 */
  detailRows: number;
  students?: number;
}

export interface OpsRevenuePerson {
  person: string;
  amount: number;
  contracts: number;
  detailRows: number;
  refund: number;
  isManager: boolean;
}

export interface OpsRevenueStudent {
  student: string;
  grade: string;
  product: string;
  manager: string;
  amount: number;
}

export interface OpsRevenue {
  source: 'live' | 'excel';
  syncedAt: string | null;
  total: number;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  contracts: number;
  /** 业绩表原始行数；合同数 ≤ 明细行数，差额是多产品拆行 */
  detailRows: number;
  /** 合同金额为 0 的份数（赠送 / 未确认），单均合同额的分母里含这些 */
  zeroContracts: number;
  students: number;
  avgOrder: number | null;
  refundRate: number | null;
  byProduct: OpsRevenueBucket[];
  byGrade: OpsRevenueBucket[];
  byManager: OpsRevenueBucket[];
  byContractType: OpsRevenueBucket[];
  byPerson: OpsRevenuePerson[];
  topStudents: OpsRevenueStudent[];
}

export interface OperationsOverview {
  meta: {
    centerName: string | null;
    statMonth: string | null;
  };
  consumption: OpsConsumption;
  revenue: OpsRevenue;
  /** BI 经营实时快照：月度目标达成、逐日老师授课合计、分科计划执行与同月基期、未来排课产能、教师课消明细；未同步时数组为空 */
  live: OpsLive & { teaching: OpsTeachLive; schedule: OpsCapacityLive; teacherConsume: OpsTeacherConsumeLive };
}

function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** 一个月少于这么多节就当作「刚开几天」或「样本不足」，既标进行中，也不参与环比 */
const PARTIAL_SESSIONS = 20;

function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator * 100 : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 学年起点：每年 9 月 1 日。传入最新数据月，返回该月所属学年的 9 月。
 * 例：2026-12 → 2026-09，2026-03 → 2025-09。月份不合法时返回 null。
 */
export function schoolYearStartOf(month: string | null | undefined): string | null {
  const clean = (month ?? '').trim();
  const match = /^(\d{4})-(\d{2})$/.exec(clean);
  if (!match) return null;
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (!Number.isFinite(year) || mon < 1 || mon > 12) return null;
  return (mon >= 9 ? year : year - 1) + '-09';
}

interface MonthRow {
  month: string | null;
  sessions: number | null;
  scheduled_hours: number | null;
  actual_hours: number | null;
  unsettled: number | null;
  unsettled_hours: number | null;
}

interface TeacherRow {
  teacher: string | null;
  sessions: number | null;
  scheduled_hours: number | null;
  actual_hours: number | null;
  unsettled_hours: number | null;
}

/**
 * 月 × 老师 → 月度趋势。
 *
 * 月份不只来自 renewal_consumption_monthly：Excel 的课次流水（lesson_month）与
 * BI 已辅导快照（stat_month）各有各的月份。以 opsMonths 的并集为轴，
 * 每个月标清口径——否则「12 月批次」里看不到 12 月，一页同时出现「合计 0」和「累计 7,688h」。
 */
function monthlyTrend(reportId: number): OpsMonthly[] {
  const rows = renewalDb.prepare(`
    SELECT month,
           SUM(sessions) AS sessions,
           SUM(scheduled_hours) AS scheduled_hours,
           SUM(actual_hours) AS actual_hours,
           SUM(unsettled) AS unsettled,
           SUM(unsettled_hours) AS unsettled_hours
    FROM renewal_consumption_monthly WHERE report_id = ? GROUP BY month ORDER BY month
  `).all(reportId) as MonthRow[];
  const monthly = new Map<string, MonthRow>();
  for (const row of rows) {
    const month = (row.month ?? '').trim();
    if (month) monthly.set(month, row);
  }
  const out: OpsMonthly[] = [];
  for (const option of opsMonths(reportId)) {
    if (option.basis === 'bi') {
      // BI 只回已经上了多少课时，没有「排课」这一维，执行率算不出来，宁可不给
      out.push({
        month: option.month,
        sessions: option.sessions,
        scheduledHours: 0,
        actualHours: round1(option.actualHours),
        unsettledHours: 0,
        execution: null,
        avgSessionHours: option.sessions > 0 ? round1(option.actualHours / option.sessions) : null,
        partial: option.sessions > 0 && option.sessions < PARTIAL_SESSIONS,
        basis: 'bi',
        snapshotAt: option.snapshotAt,
      });
      continue;
    }
    const row = monthly.get(option.month);
    if (option.basis === 'lesson' || !row) {
      out.push({
        month: option.month,
        sessions: option.sessions,
        scheduledHours: 0,
        actualHours: round1(option.actualHours),
        unsettledHours: 0,
        execution: null,
        avgSessionHours: option.sessions > 0 ? round1(option.actualHours / option.sessions) : null,
        partial: option.sessions > 0 && option.sessions < PARTIAL_SESSIONS,
        basis: option.basis,
        snapshotAt: null,
      });
      continue;
    }
    const sessions = num(row.sessions);
    const scheduled = num(row.scheduled_hours);
    const actual = num(row.actual_hours);
    out.push({
      month: option.month,
      sessions,
      scheduledHours: round1(scheduled),
      actualHours: round1(actual),
      unsettledHours: round1(num(row.unsettled_hours)),
      // 执行率分母补上「排了但没结算」的课时，否则漏掉这一截会虚高
      execution: rate(actual, scheduled + num(row.unsettled_hours)),
      avgSessionHours: sessions > 0 ? round1(actual / sessions) : null,
      partial: sessions > 0 && sessions < PARTIAL_SESSIONS,
      basis: 'monthly',
      snapshotAt: null,
    });
  }
  return out.sort((a, b) => a.month.localeCompare(b.month));
}

/** 课时库存：在册科次剩余课时，用来判断还能撑几个月 */
function inventory(reportId: number): OpsConsumption['inventory'] {
  const head = renewalDb.prepare(`
    SELECT SUM(remaining_hours) AS hours, COUNT(DISTINCT student_id) AS students
    FROM renewal_subject_detail WHERE report_id = ?
  `).get(reportId) as { hours: number | null; students: number | null } | undefined;
  const segments = renewalDb.prepare(`
    SELECT COALESCE(NULLIF(TRIM(remaining_segment), ''), '未知') AS segment,
           SUM(remaining_hours) AS hours,
           COUNT(DISTINCT student_id) AS students
    FROM renewal_subject_detail WHERE report_id = ?
    GROUP BY segment ORDER BY SUM(remaining_hours) DESC
  `).all(reportId) as Array<{ segment: string; hours: number | null; students: number | null }>;
  const remainingHours = round1(num(head?.hours));
  const students = num(head?.students);
  return {
    remainingHours,
    students,
    avgPerStudent: students > 0 ? round1(remainingHours / students) : null,
    monthsCover: null,
    segments: segments.map(row => ({
      segment: row.segment,
      hours: round1(num(row.hours)),
      students: num(row.students),
    })),
  };
}

function subjectHours(reportId: number): OpsSubjectHours[] {
  const rows = renewalDb.prepare(`
    SELECT COALESCE(NULLIF(TRIM(subject), ''), '未知科目') AS subject,
           SUM(remaining_hours) AS hours,
           COUNT(DISTINCT student_id) AS students
    FROM renewal_subject_detail WHERE report_id = ?
    GROUP BY subject ORDER BY SUM(remaining_hours) DESC
  `).all(reportId) as Array<{ subject: string; hours: number | null; students: number | null }>;
  return rows.map(row => ({ subject: row.subject, hours: round1(num(row.hours)), students: num(row.students) }));
}

function teacherStudentsMap(reportId: number): Map<string, number> {
  const rows = renewalDb.prepare(`
    SELECT TRIM(teacher) AS teacher, COUNT(DISTINCT student_id) AS students
    FROM renewal_subject_detail WHERE report_id = ? AND TRIM(COALESCE(teacher, '')) <> ''
    GROUP BY TRIM(teacher)
  `).all(reportId) as Array<{ teacher: string; students: number | null }>;
  return new Map(rows.map(row => [row.teacher, num(row.students)]));
}

function byTeacher(reportId: number, totalActual: number, fromMonth: string | null = null): OpsTeacher[] {
  const students = teacherStudentsMap(reportId);
  const monthFilter = fromMonth === null ? '' : ' AND month >= ?';
  const rows = renewalDb.prepare(`
    SELECT TRIM(teacher) AS teacher,
           SUM(sessions) AS sessions,
           SUM(scheduled_hours) AS scheduled_hours,
           SUM(actual_hours) AS actual_hours,
           SUM(unsettled_hours) AS unsettled_hours
    FROM renewal_consumption_monthly
    WHERE report_id = ? AND TRIM(COALESCE(teacher, '')) <> ''${monthFilter}
    GROUP BY TRIM(teacher) ORDER BY SUM(actual_hours) DESC
  `).all(...(fromMonth === null ? [reportId] : [reportId, fromMonth])) as TeacherRow[];
  return rows.map(row => {
    const sessions = num(row.sessions);
    const actual = num(row.actual_hours);
    const scheduled = num(row.scheduled_hours);
    const held = students.get(row.teacher ?? '') ?? 0;
    return {
      teacher: row.teacher ?? '未知',
      sessions,
      scheduledHours: round1(scheduled),
      actualHours: round1(actual),
      unsettledHours: round1(num(row.unsettled_hours)),
      execution: rate(actual, scheduled + num(row.unsettled_hours)),
      students: held,
      hoursPerStudent: held > 0 ? round1(actual / held) : null,
      share: totalActual > 0 ? actual / totalActual * 100 : null,
    };
  });
}

/**
 * 当月辅导明细（学生×科目×老师）里的老师课时。
 * BI 月报的课时消耗如果没带老师列，renewal_consumption_monthly 会是空的，
 * 老师榜就整块消失；这张表按天抓、一定带老师，用它兜住当月。
 */
function byTeacherFromMonth(reportId: number, month: string | null): OpsTeacher[] {
  if (!month) return [];
  const rows = renewalDb.prepare(`
    SELECT TRIM(teacher) AS teacher,
           COUNT(*) AS sessions,
           SUM(COALESCE(consume_hours, 0)) AS hours,
           COUNT(DISTINCT student_id) AS students
    FROM renewal_month_consume
    WHERE report_id = ? AND stat_month = ? AND TRIM(COALESCE(teacher, '')) <> ''
    GROUP BY TRIM(teacher) ORDER BY SUM(COALESCE(consume_hours, 0)) DESC
  `).all(reportId, month) as Array<{ teacher: string; sessions: number; hours: number | null; students: number }>;
  const total = rows.reduce((sum, row) => sum + num(row.hours), 0);
  return rows.map(row => {
    const actual = num(row.hours);
    const students = num(row.students);
    return {
      teacher: row.teacher,
      sessions: num(row.sessions),
      scheduledHours: 0,
      actualHours: round1(actual),
      unsettledHours: 0,
      execution: null,
      students,
      hoursPerStudent: students > 0 ? round1(actual / students) : null,
      share: total > 0 ? Math.round((actual / total) * 1000) / 10 : null,
    };
  });
}

export function getConsumption(reportId: number): OpsConsumption {
  const months = monthlyTrend(reportId);
  // 累计口径从每年 9 月 1 日起算：不把上一学年的课时混进本学年。
  // 月份轴仍保留全部月份（趋势图要看跨学年走势），但 total / 老师榜 / 月均只算本学年。
  const latestMonth = months.length > 0 ? months[months.length - 1].month : null;
  const schoolYearStart = schoolYearStartOf(latestMonth);
  const cumulativeMonths = schoolYearStart === null
    ? months
    : months.filter(item => item.month >= schoolYearStart);
  const totalSessions = cumulativeMonths.reduce((sum, item) => sum + item.sessions, 0);
  const totalScheduled = cumulativeMonths.reduce((sum, item) => sum + item.scheduledHours, 0);
  const totalActual = cumulativeMonths.reduce((sum, item) => sum + item.actualHours, 0);
  const totalUnsettled = cumulativeMonths.reduce((sum, item) => sum + item.unsettledHours, 0);
  // 执行率只在有排课小时的月份上算：BI 已辅导月份只有实上课时、没有排课分母，
  // 把它算进分子会把执行率抬到 100% 以上，也和这些月份的分子分母对不上。
  const executionMonths = cumulativeMonths.filter(item => item.scheduledHours + item.unsettledHours > 0);
  const executionActual = executionMonths.reduce((sum, item) => sum + item.actualHours, 0);
  const executionDenom = executionMonths.reduce((sum, item) => sum + item.scheduledHours + item.unsettledHours, 0);
  const stock = inventory(reportId);

  // 完整的月份才计入「月均课时」，避免当月刚开几天把可支撑月数拉长
  const fullMonths = cumulativeMonths.filter(item => item.sessions >= PARTIAL_SESSIONS);
  const avgMonthly = fullMonths.length > 0
    ? fullMonths.reduce((sum, item) => sum + item.actualHours, 0) / fullMonths.length
    : null;
  stock.monthsCover = avgMonthly && avgMonthly > 0 ? round1(stock.remainingHours / avgMonthly) : null;

  const students = stock.students;
  // 环比只比完整月：当月刚开几天就上传时，跟上月比会掉到 -99%，纯属噪音
  const sorted = cumulativeMonths.filter(item => !item.partial).sort((a, b) => a.month.localeCompare(b.month));
  const last = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const prev = sorted.length > 1 ? sorted[sorted.length - 2] : null;
  const momReliable = Boolean(prev && (prev.sessions ?? 0) >= PARTIAL_SESSIONS);
  const schoolYearTeachers = byTeacher(reportId, totalActual, schoolYearStart);
  const monthTeachers = schoolYearTeachers.length === 0 ? byTeacherFromMonth(reportId, latestMonth) : [];

  return {
    months,
    schoolYearStart,
    total: {
      sessions: totalSessions,
      scheduledHours: round1(totalScheduled),
      actualHours: round1(totalActual),
      unsettledHours: round1(totalUnsettled),
      settledHours: round1(totalActual),
      execution: rate(executionActual, executionDenom),
      avgSessionHours: totalSessions > 0 ? round1(totalActual / totalSessions) : null,
      students,
      hoursPerStudent: students > 0 ? round1(totalActual / students) : null,
      lastMonthActual: last ? last.actualHours : null,
      prevMonthActual: prev ? prev.actualHours : null,
      prevMonthSessions: prev ? prev.sessions : null,
      mom: last && prev && momReliable && prev.actualHours > 0
        ? (last.actualHours - prev.actualHours) / prev.actualHours * 100
        : null,
      momReliable,
    },
    byTeacher: schoolYearTeachers.length > 0 ? schoolYearTeachers : monthTeachers,
    byTeacherScope: schoolYearTeachers.length > 0 ? 'schoolYear' : monthTeachers.length > 0 ? 'month' : undefined,
    byTeacherMonth: schoolYearTeachers.length === 0 && monthTeachers.length > 0 ? latestMonth : null,
    inventory: stock,
    bySubjectHours: subjectHours(reportId),
  };
}

interface PerfRow {
  person: string | null;
  person_no: string | null;
  student: string | null;
  grade: string | null;
  contract_type: string | null;
  product_type: string | null;
  new_amount: number | null;
  renew_amount: number | null;
  refund_amount: number | null;
  total_amount: number | null;
  fetched_at?: string | null;
}

function liveRows(reportId: number): PerfRow[] {
  return renewalDb.prepare(`
    SELECT person, person_no, student, grade, contract_type, product_type,
           new_amount, renew_amount, refund_amount, total_amount, fetched_at
    FROM renewal_live_perf WHERE report_id = ? ORDER BY source_row, id
  `).all(reportId) as PerfRow[];
}

function excelRows(reportId: number): PerfRow[] {
  return renewalDb.prepare(`
    SELECT person, person_no, student, contract_grade AS grade, contract_type, product_type,
           new_amount, renew_amount,
           -- 个人业绩表没有独立的退费列，退费由「新签 + 续费 − 合同额」反推
           (COALESCE(new_amount, 0) + COALESCE(renew_amount, 0) - COALESCE(total_amount, 0)) AS refund_amount,
           total_amount, NULL AS fetched_at
    FROM renewal_actual_perf WHERE report_id = ? ORDER BY id
  `).all(reportId) as PerfRow[];
}

/** 合同身份走 perfContract.ts 那把共用的尺，经营看板只做字段映射，不自留一份规则 */
const contractKeyOf = (row: PerfRow): string =>
  perfContractKey(row.person, row.student, row.grade, row.contract_type);

function bucket(rows: PerfRow[], key: (row: PerfRow) => string, withStudents = false): OpsRevenueBucket[] {
  const map = new Map<string, { amount: number; keys: Set<string>; rows: number; students: Set<string> }>();
  for (const row of rows) {
    const label = key(row);
    const entry = map.get(label) ?? { amount: 0, keys: new Set<string>(), rows: 0, students: new Set<string>() };
    // 营业收入 = 新签 + 续费；退费单独列，不从收入里扣（总业绩 total_amount 已扣过退费）
    entry.amount += num(row.new_amount) + num(row.renew_amount);
    entry.keys.add(contractKeyOf(row));
    entry.rows += 1;
    if (row.student) entry.students.add(row.student.trim());
    map.set(label, entry);
  }
  return Array.from(map.entries())
    .map(([label, entry]) => ({
      label,
      amount: Math.round(entry.amount * 100) / 100,
      contracts: entry.keys.size,
      detailRows: entry.rows,
      ...(withStudents ? { students: entry.students.size } : {}),
    }))
    .sort((a, b) => b.amount - a.amount);
}

export function getRevenue(reportId: number): OpsRevenue {
  const live = liveRows(reportId);
  const source: 'live' | 'excel' = live.length > 0 ? 'live' : 'excel';
  const rows = live.length > 0 ? live : excelRows(reportId);
  const syncedAt = source === 'live' && rows.length > 0 ? (rows[0].fetched_at ?? null) : null;

  // 学管名单取自在册科次明细，用来把「签单人」拆成「学管」和「其他签单人」
  const managers = new Set(
    (renewalDb.prepare(`
      SELECT DISTINCT TRIM(manager) AS manager FROM renewal_subject_detail
      WHERE report_id = ? AND TRIM(COALESCE(manager, '')) <> ''
    `).all(reportId) as Array<{ manager: string }>).map(row => row.manager),
  );

  const newAmount = rows.reduce((sum, row) => sum + num(row.new_amount), 0);
  const renewAmount = rows.reduce((sum, row) => sum + num(row.renew_amount), 0);
  const refundAmount = rows.reduce((sum, row) => sum + num(row.refund_amount), 0);
  // 合同确认收入不扣退费；退费在页面单列，避免和「现金流/总业绩」混成一个数
  const total = newAmount + renewAmount;
  const students = new Set(rows.map(row => (row.student ?? '').trim()).filter(Boolean));

  const personMap = new Map<string, { amount: number; keys: Set<string>; rows: number; refund: number }>();
  for (const row of rows) {
    const person = (row.person ?? '').trim() || '未知';
    const entry = personMap.get(person) ?? { amount: 0, keys: new Set<string>(), rows: 0, refund: 0 };
    entry.amount += num(row.new_amount) + num(row.renew_amount);
    entry.refund += num(row.refund_amount);
    entry.keys.add(contractKeyOf(row));
    entry.rows += 1;
    personMap.set(person, entry);
  }
  const byPerson: OpsRevenuePerson[] = Array.from(personMap.entries())
    .map(([person, entry]) => ({
      person,
      amount: Math.round(entry.amount * 100) / 100,
      contracts: entry.keys.size,
      detailRows: entry.rows,
      refund: Math.round(entry.refund * 100) / 100,
      isManager: managers.has(person),
    }))
    .sort((a, b) => b.amount - a.amount);

  const contractKeys = new Set(rows.map(contractKeyOf));
  // 金额为 0 的合同（赠送 / 班课未确认）也占一份合同，单均合同额会被它们拉低，
  // 所以单独数出来，KPI 上写清分母里有多少份是这种
  const amountByKey = new Map<string, number>();
  for (const row of rows) {
    const key = contractKeyOf(row);
    amountByKey.set(key, (amountByKey.get(key) ?? 0) + num(row.new_amount) + num(row.renew_amount));
  }
  const zeroContracts = Array.from(amountByKey.values()).filter(value => Math.round(value * 100) === 0).length;

  const byManager = bucket(rows.filter(row => managers.has((row.person ?? '').trim())),
    row => (row.person ?? '').trim() || '未知', true);

  const topStudents: OpsRevenueStudent[] = rows
    .filter(row => num(row.new_amount) + num(row.renew_amount) > 0)
    .slice()
    .sort((a, b) => (num(b.new_amount) + num(b.renew_amount)) - (num(a.new_amount) + num(a.renew_amount)))
    .slice(0, 12)
    .map(row => ({
      student: (row.student ?? '').trim() || '未知',
      grade: (row.grade ?? '').trim() || '未知年级',
      product: (row.product_type ?? '').trim() || '未知产品',
      manager: (row.person ?? '').trim() || '未知',
      amount: Math.round((num(row.new_amount) + num(row.renew_amount)) * 100) / 100,
    }));

  return {
    source,
    syncedAt,
    total: Math.round(total * 100) / 100,
    newAmount: Math.round(newAmount * 100) / 100,
    renewAmount: Math.round(renewAmount * 100) / 100,
    refundAmount: Math.round(refundAmount * 100) / 100,
    contracts: contractKeys.size,
    detailRows: rows.length,
    zeroContracts,
    students: students.size,
    avgOrder: contractKeys.size > 0 ? Math.round(total / contractKeys.size * 100) / 100 : null,
    refundRate: total > 0 ? Math.abs(refundAmount) / total * 100 : null,
    byProduct: bucket(rows, row => (row.product_type ?? '').trim() || '未知产品'),
    byGrade: bucket(rows, row => (row.grade ?? '').trim() || '未知年级'),
    byManager,
    byContractType: bucket(rows, row => (row.contract_type ?? '').trim() || '未知类型'),
    byPerson,
    topStudents,
  };
}

export function getOperationsOverview(reportId: number): OperationsOverview {
  const report = renewalDb.prepare(
    'SELECT center_name AS centerName, stat_month AS statMonth FROM renewal_report WHERE id = ?',
  ).get(reportId) as { centerName: string | null; statMonth: string | null } | undefined;
  return {
    meta: {
      centerName: report?.centerName ?? null,
      statMonth: report?.statMonth ?? null,
    },
    consumption: getConsumption(reportId),
    revenue: getRevenue(reportId),
    live: { ...getOpsLive(), teaching: getOpsTeach(), schedule: getOpsCapacity(), teacherConsume: getOpsTeacherConsume() },
  };
}

export interface OpsTrendPoint {
  reportId: number;
  /** 统计月（YYYY-MM），源表没识别出月份时给「未识别」 */
  month: string;
  centerName: string | null;
  sessions: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  remainingHours: number;
  revenue: number;
  contracts: number;
  students: number;
  revenueSource: 'live' | 'excel';
}

export interface OperationsTrend {
  points: OpsTrendPoint[];
  /** 口径说明：同一统计月有多份批次时只取最新一份 */
  note: string;
}

/**
 * 多期趋势：把当前账号下所有已提交批次按月摆开。
 *
 * 同一统计月常常传过好几遍（改了公式重传），这里只留 reportId 最大的那份，
 * 否则同一根柱子会被重复计算、月度走势失真。
 */
export function getOperationsTrend(userId: number): OperationsTrend {
  const reports = listReports(userId)
    .filter(report => report.status === 'committed' || report.status === 'committed_with_warnings')
    .slice()
    .sort((a, b) => b.reportId - a.reportId);

  const byMonth = new Map<string, number>();
  for (const report of reports) {
    const month = (report.statMonth ?? '').trim() || '未识别';
    if (!byMonth.has(month)) byMonth.set(month, report.reportId);
  }

  const points: OpsTrendPoint[] = [];
  for (const [month, reportId] of byMonth.entries()) {
    const consumption = getConsumption(reportId);
    const revenue = getRevenue(reportId);
    points.push({
      reportId,
      month,
      centerName: reports.find(report => report.reportId === reportId)?.centerName ?? null,
      sessions: consumption.total.sessions,
      actualHours: consumption.total.actualHours,
      unsettledHours: consumption.total.unsettledHours,
      execution: consumption.total.execution,
      remainingHours: consumption.inventory.remainingHours,
      revenue: revenue.total,
      contracts: revenue.contracts,
      students: revenue.students,
      revenueSource: revenue.source,
    });
  }

  // 「未识别」的批次没有可比月份，排在最后
  points.sort((a, b) => {
    if (a.month === '未识别') return 1;
    if (b.month === '未识别') return -1;
    return a.month.localeCompare(b.month);
  });

  return {
    points,
    note: '同一统计月有多份批次时只取最新一份；课时按月、业绩按批次导出，跨月对比看趋势不看绝对值差。',
  };
}

/* ==================== 经营总览：产品拆分 / 科次 / 流失 / 排课断档 ==================== */
/*
 * 这一块回答的是「本月靠什么产品做了多少、掉了多少」，所以必须逐节取数（renewal_lesson_session）：
 * 「月 × 老师」的聚合表既没有产品维度，也看不出谁这周没排课。
 *
 * 口径：
 *  - 课时与科次只算「已结算」课次；预排小时照实统计，但未结算的课时不算课耗（与课时消耗视图同源）。
 *  - 科次 = 课程 ID 去重（1对多一节课会摊成多行学生，不去重会翻倍）。
 *  - 金额来自业绩快照（renewal_live_perf，回落到个人业绩表），快照只有「统计月」一个月，
 *    不能按月拆；所以产品行里的金额标注来源月份，绝不拿别的月的钱顶替这个月的。
 *  - 流失分两路：结课取「续结比」的新增结课事件；停课取在册科次明细里科目状态=停课 + 停结课日期。
 */

export type OpsProductKey = '1v1' | '1vM' | 'other';

export interface OpsProductLine {
  key: OpsProductKey;
  label: string;
  /** 本月已结算节数（课程 ID 去重） */
  sessions: number;
  students: number;
  scheduledHours: number;
  actualHours: number;
  /** 业绩快照里的金额（统计月口径，不是本月课次月） */
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  totalAmount: number;
}

export interface OpsChurnItem {
  studentName: string;
  studentId: string | null;
  grade: string | null;
  subject: string | null;
  manager: string | null;
  teacher: string | null;
  kind: 'finish' | 'stop';
  kindLabel: string;
  date: string | null;
  /** 停课时被冻结的剩余课时；结课事件没有小时数 */
  hours: number | null;
}

export interface OpsChurn {
  month: string;
  finish: number;
  stop: number;
  total: number;
  finishStudents: number;
  stopStudents: number;
  stopHours: number;
  /** 这份批次里最近一个真有结课/停课事件的月份；本月还是 0 时用它说明「不是没流失，是还没到」 */
  latestMonth: string | null;
  items: OpsChurnItem[];
}

export type OpsWarningBucket = 'exhausted' | 'low' | 'idle' | 'unknown';

export interface OpsLessonWarningItem {
  studentId: string | null;
  studentName: string;
  grade: string | null;
  manager: string | null;
  /** 在册剩余课时（不含停课科次）；查不到时 null */
  remainingHours: number | null;
  lastWeekHours: number;
  lastLessonDate: string | null;
  bucket: OpsWarningBucket;
}

export interface OpsLessonWarning {
  thisWeek: { start: string; end: string };
  lastWeek: { start: string; end: string };
  dataThrough: string | null;
  /** 本周是否为数据里的完整自然周；false 表示已回退到上一个完整周 */
  thisWeekComplete: boolean;
  counts: Record<OpsWarningBucket, number> & { total: number };
  items: OpsLessonWarningItem[];
  note: string;
}

export interface OpsLessonRow {
  date: string | null;
  studentName: string;
  studentId: string | null;
  grade: string | null;
  teacher: string | null;
  manager: string | null;
  subject: string | null;
  productType: string | null;
  scheduledHours: number | null;
  actualHours: number | null;
  status: string | null;
}

export interface OpsBusiness {
  meta: { centerName: string | null; statMonth: string | null };
  /** 当前展示的课次月份 */
  month: string;
  /** 有数据的月份（倒序），sessions 用来标「刚开几天」的月份，basis 说明这个月的数出自哪 */
  months: OpsMonthOption[];
  dataThrough: string | null;
  lessons: {
    sessions: number;
    students: number;
    scheduledHours: number;
    actualHours: number;
    execution: number | null;
    /** lesson = Excel 逐节结算；bi = BI 已辅导；monthly = 只有月×老师汇总 */
    basis: OpsBasis;
    byProduct: OpsProductLine[];
  };
  revenue: {
    month: string | null;
    source: 'live' | 'excel';
    syncedAt: string | null;
    newAmount: number;
    renewAmount: number;
    refundAmount: number;
    totalAmount: number;
    /** 新签个性化现金流 = 1对1 + 1对多 的新签金额 */
    newPersonal: number;
    /** 续费个性化现金流 = 1对1 + 1对多 的续费金额 */
    renewPersonal: number;
    byProduct: OpsProductLine[];
  };
  churn: OpsChurn;
  warning: OpsLessonWarning;
}

const PRODUCT_LABEL: Record<OpsProductKey, string> = { '1v1': '1对1', '1vM': '1对多', other: '其他' };
const PRODUCT_ORDER: OpsProductKey[] = ['1v1', '1vM', 'other'];
const SETTLED_SQL = "status IS NOT NULL AND TRIM(status) IN ('已结算','已扣费','结算完成')";

/** 产品类型在导出表里有「1对1 / 一对一 / 1对多」多种写法，统一到三个桶 */
function productKeyOf(raw: string | null | undefined): OpsProductKey {
  const text = (raw ?? '').replace(/\s/g, '');
  if (!text) return 'other';
  if (text.includes('1对1') || text.includes('一对一') || /^1v1$/i.test(text)) return '1v1';
  if (text.includes('1对多') || text.includes('一对多') || /^1vm/i.test(text)) return '1vM';
  return 'other';
}

function productLine(key: OpsProductKey): OpsProductLine {
  return {
    key, label: PRODUCT_LABEL[key], sessions: 0, students: 0, scheduledHours: 0, actualHours: 0,
    newAmount: 0, renewAmount: 0, refundAmount: 0, totalAmount: 0,
  };
}

/**
 * 月份轴（倒序）+ 该月口径。
 *
 * 以前只认 lesson_month：Excel 的扣费时间一缺（公式没缓存、导出停在 11-30），
 * 整批就退化成「月×老师汇总」，于是 12 月既没有选项、合计又是 0。
 * 现在由 sources.ts 把 Excel 课次流水 / 月×老师汇总 / BI 已辅导三处并起来，
 * 并给每个月标出口径，前端才敢把「BI 已辅导」和「Excel 已结算」摆在同一行。
 */
function businessMonths(reportId: number): OpsMonthOption[] {
  return opsMonths(reportId);
}

/** BI 已辅导：学生×科目行，产品维度直接按 product_type 分 */
function biSplit(reportId: number, month: string): {
  products: OpsProductLine[]; sessions: number; students: number; scheduledHours: number; actualHours: number;
} {
  const rows = renewalDb.prepare(`
    SELECT product_type AS product,
           COUNT(*) AS sessions,
           COUNT(DISTINCT student_id) AS students,
           COALESCE(SUM(consume_hours), 0) AS actual_hours
    FROM renewal_month_consume
    WHERE report_id = ? AND stat_month = ?
    GROUP BY product_type
  `).all(reportId, month) as Array<{
    product: string | null; sessions: number | null; students: number | null; actual_hours: number | null;
  }>;
  const products = new Map<OpsProductKey, OpsProductLine>();
  for (const key of PRODUCT_ORDER) products.set(key, productLine(key));
  for (const row of rows) {
    const line = products.get(productKeyOf(row.product))!;
    line.sessions += num(row.sessions);
    line.students += num(row.students);
    line.actualHours += num(row.actual_hours);
  }
  const list = PRODUCT_ORDER.map(key => products.get(key)!);
  for (const line of list) line.actualHours = round1(line.actualHours);
  const head = renewalDb.prepare(
    'SELECT COUNT(DISTINCT student_id) AS students FROM renewal_month_consume WHERE report_id = ? AND stat_month = ?',
  ).get(reportId, month) as { students: number | null } | undefined;
  return {
    products: list,
    sessions: list.reduce((sum, line) => sum + line.sessions, 0),
    students: num(head?.students),
    scheduledHours: 0,
    actualHours: round1(list.reduce((sum, line) => sum + line.actualHours, 0)),
  };
}

function lessonSplit(reportId: number, month: string): {
  products: OpsProductLine[]; sessions: number; students: number; scheduledHours: number; actualHours: number;
} {
  const rows = renewalDb.prepare(`
    SELECT product_type AS product,
           COUNT(DISTINCT CASE WHEN ${SETTLED_SQL} THEN COALESCE(NULLIF(TRIM(course_id), ''), 'r' || id) END) AS sessions,
           COUNT(DISTINCT CASE WHEN ${SETTLED_SQL}
             THEN COALESCE(NULLIF(TRIM(student_id), ''), TRIM(student_name)) END) AS students,
           SUM(COALESCE(scheduled_hours, 0)) AS scheduled_hours,
           SUM(CASE WHEN ${SETTLED_SQL} THEN COALESCE(actual_hours, 0) ELSE 0 END) AS actual_hours
    FROM renewal_lesson_session
    WHERE report_id = ? AND lesson_month = ?
    GROUP BY product_type
  `).all(reportId, month) as Array<{
    product: string | null; sessions: number | null; students: number | null;
    scheduled_hours: number | null; actual_hours: number | null;
  }>;
  const products = new Map<OpsProductKey, OpsProductLine>();
  for (const key of PRODUCT_ORDER) products.set(key, productLine(key));
  for (const row of rows) {
    const key = productKeyOf(row.product);
    const line = products.get(key)!;
    line.sessions += num(row.sessions);
    line.students += num(row.students);
    line.scheduledHours += num(row.scheduled_hours);
    line.actualHours += num(row.actual_hours);
  }
  const list = PRODUCT_ORDER.map(key => products.get(key)!);
  for (const line of list) {
    line.scheduledHours = round1(line.scheduledHours);
    line.actualHours = round1(line.actualHours);
  }
  const sessions = list.reduce((sum, line) => sum + line.sessions, 0);
  const scheduledHours = round1(list.reduce((sum, line) => sum + line.scheduledHours, 0));
  const actualHours = round1(list.reduce((sum, line) => sum + line.actualHours, 0));
  // 学生去重必须走原表（同一学生在两个产品里会重复计），这里单独查一次
  const head = renewalDb.prepare(`
    SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(student_id), ''), TRIM(student_name))) AS students
    FROM renewal_lesson_session
    WHERE report_id = ? AND lesson_month = ? AND ${SETTLED_SQL}
  `).get(reportId, month) as { students: number | null } | undefined;
  return { products: list, sessions, students: num(head?.students), scheduledHours, actualHours };
}

function revenueSplit(reportId: number): {
  source: 'live' | 'excel';
  syncedAt: string | null;
  month: string | null;
  products: OpsProductLine[];
  newAmount: number; renewAmount: number; refundAmount: number; totalAmount: number;
  newPersonal: number; renewPersonal: number;
} {
  const live = liveRows(reportId);
  const source: 'live' | 'excel' = live.length > 0 ? 'live' : 'excel';
  const rows = live.length > 0 ? live : excelRows(reportId);
  const products = new Map<OpsProductKey, OpsProductLine>();
  for (const key of PRODUCT_ORDER) products.set(key, productLine(key));
  let newAmount = 0;
  let renewAmount = 0;
  let refundAmount = 0;
  let totalAmount = 0;
  for (const row of rows) {
    const line = products.get(productKeyOf(row.product_type))!;
    const created = num(row.new_amount);
    const renewed = num(row.renew_amount);
    const refunded = num(row.refund_amount);
    // 营业收入只认新签 + 续费；退费单列，不冲减这里
    const total = created + renewed;
    line.newAmount += created;
    line.renewAmount += renewed;
    line.refundAmount += refunded;
    line.totalAmount += total;
    newAmount += created;
    renewAmount += renewed;
    refundAmount += refunded;
    totalAmount += total;
  }
  const list = PRODUCT_ORDER.map(key => products.get(key)!);
  for (const line of list) {
    line.newAmount = round2(line.newAmount);
    line.renewAmount = round2(line.renewAmount);
    line.refundAmount = round2(line.refundAmount);
    line.totalAmount = round2(line.totalAmount);
  }
  const month = renewalDb.prepare(
    `SELECT MAX(stat_month) AS month FROM renewal_live_perf WHERE report_id = ?`,
  ).get(reportId) as { month: string | null } | undefined;
  return {
    source,
    syncedAt: source === 'live' && rows.length > 0 ? (rows[0].fetched_at ?? null) : null,
    month: (month?.month ?? '').trim() || null,
    products: list,
    newAmount: round2(newAmount),
    renewAmount: round2(renewAmount),
    refundAmount: round2(refundAmount),
    totalAmount: round2(totalAmount),
    newPersonal: round2(list[0].newAmount + list[1].newAmount),
    renewPersonal: round2(list[0].renewAmount + list[1].renewAmount),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 续结比里的年月存成「2026-11月」，统一成 YYYY-MM 再做月份过滤 */
function churnOf(reportId: number, month: string): OpsChurn {
  const finishRows = renewalDb.prepare(`
    SELECT student_name AS name, student_id AS sid, grade, subject, manager, teacher, month
    FROM renewal_close_event
    WHERE report_id = ? AND status LIKE '%结课%'
      AND SUBSTR(REPLACE(TRIM(month), '年', '-'), 1, 7) = ?
    ORDER BY student_name
  `).all(reportId, month) as Array<{
    name: string; sid: string | null; grade: string | null; subject: string | null;
    manager: string | null; teacher: string | null; month: string | null;
  }>;
  // 停课事件源表里没有，只能取「科目状态=停课 + 停结课日期落在本月」的在册科次
  const stopRows = renewalDb.prepare(`
    -- 在册科次明细没有学管列，manager 给 null（前端空着比瞎猜归属好）
    SELECT student_name AS name, student_id AS sid, grade, subject, NULL AS manager, NULL AS teacher,
           remaining_hours AS hours, stop_date
    FROM renewal_remaining_hours
    WHERE report_id = ? AND TRIM(COALESCE(subject_status, '')) = '停课'
      AND REPLACE(SUBSTR(TRIM(COALESCE(stop_date, '')), 1, 7), '/', '-') = ?
    ORDER BY stop_date DESC
  `).all(reportId, month) as Array<{
    name: string; sid: string | null; grade: string | null; subject: string | null;
    manager: string | null; teacher: string | null; hours: number | null; stop_date: string | null;
  }>;
  const items: OpsChurnItem[] = [
    ...finishRows.map(row => ({
      studentName: row.name,
      studentId: row.sid,
      grade: row.grade,
      subject: row.subject,
      manager: row.manager,
      teacher: row.teacher,
      kind: 'finish' as const,
      kindLabel: '结课',
      date: month,
      hours: null,
    })),
    ...stopRows.map(row => ({
      studentName: row.name,
      studentId: row.sid,
      grade: row.grade,
      subject: row.subject,
      manager: row.manager,
      teacher: row.teacher,
      kind: 'stop' as const,
      kindLabel: '停课',
      date: row.stop_date ? row.stop_date.replace(/\//g, '-') : null,
      hours: row.hours === null ? null : round1(num(row.hours)),
    })),
  ];
  const finishStudents = new Set(finishRows.map(row => (row.sid ?? '').trim() || row.name.trim())).size;
  const stopStudents = new Set(stopRows.map(row => (row.sid ?? '').trim() || row.name.trim())).size;
  // 结课比那两张表通常滞后一个月甚至更久：本月 0 事件时，要能说出最近有数的是哪个月
  const latestFinish = renewalDb.prepare(`
    SELECT MAX(SUBSTR(REPLACE(TRIM(month), '年', '-'), 1, 7)) AS month
    FROM renewal_close_event WHERE report_id = ? AND status LIKE '%结课%'
  `).get(reportId) as { month: string | null } | undefined;
  const latestStop = renewalDb.prepare(`
    SELECT MAX(REPLACE(SUBSTR(TRIM(COALESCE(stop_date, '')), 1, 7), '/', '-')) AS month
    FROM renewal_remaining_hours WHERE report_id = ? AND TRIM(COALESCE(subject_status, '')) = '停课'
  `).get(reportId) as { month: string | null } | undefined;
  const latestMonth = [latestFinish?.month ?? '', latestStop?.month ?? '']
    .map(value => (value ?? '').trim())
    .filter(value => /^\d{4}-\d{2}$/.test(value))
    .sort()
    .pop() ?? null;
  return {
    month,
    finish: finishRows.length,
    stop: stopRows.length,
    total: finishRows.length + stopRows.length,
    finishStudents,
    stopStudents,
    stopHours: round1(stopRows.reduce((sum, row) => sum + num(row.hours), 0)),
    latestMonth,
    items,
  };
}

function dayOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function parseDay(text: string): Date {
  const [y, m, d] = text.split('-').map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
}

/** ISO 周一 */
function weekStartOf(text: string): Date {
  const day = parseDay(text);
  const dow = day.getUTCDay(); // 0=周日
  const back = dow === 0 ? 6 : dow - 1;
  return new Date(day.getTime() - back * 86400000);
}

function shiftDay(day: Date, days: number): Date {
  return new Date(day.getTime() + days * 86400000);
}

/**
 * 排课断档：上周有已结算课、本周一节课都没排的学生。
 *
 * 数据末尾不一定是完整周（导出停在周一很常见），这时「本周」只剩一天，
 * 直接比对会把整周当成断档。所以本周取最后一个**完整**自然周，并在 note 里写明口径。
 */
function lessonWarning(reportId: number): OpsLessonWarning {
  const head = renewalDb.prepare(
    `SELECT MAX(lesson_date) AS data_through FROM renewal_lesson_session
     WHERE report_id = ? AND lesson_date IS NOT NULL`,
  ).get(reportId) as { data_through: string | null } | undefined;
  const dataThrough = head?.data_through ?? null;
  if (!dataThrough) {
    return {
      thisWeek: { start: '', end: '' },
      lastWeek: { start: '', end: '' },
      dataThrough: null,
      thisWeekComplete: false,
      counts: { exhausted: 0, low: 0, idle: 0, unknown: 0, total: 0 },
      items: [],
      note: '这批数据没有课次流水（升级前导入的批次），无法按周判断排课断档；重新上传原表即可。',
    };
  }
  const through = parseDay(dataThrough);
  const thisMonday = through.getUTCDay() === 0 ? weekStartOf(dataThrough) : shiftDay(weekStartOf(dataThrough), -7);
  const thisStart = dayOf(thisMonday);
  const thisEnd = dayOf(shiftDay(thisMonday, 6));
  const lastStart = dayOf(shiftDay(thisMonday, -7));
  const lastEnd = dayOf(shiftDay(thisMonday, -1));

  // 剩余课时优先取 BI 科目状态快照：Excel 那列是导出那一刻的余额，隔一周就整月不动，
  // 而这一块问的是「现在还剩多少」。BI 取不到才退回本地在册科次明细 ——
  // 停课科次的小时已被冻结，两边都不算作「还有课可上」。
  const live = liveRemaining(reportId);
  const stockMap = live
    ? new Map(Array.from(live.map.entries()).map(([sid, hours]) => [sid, round1(hours)]))
    : new Map((renewalDb.prepare(`
        SELECT COALESCE(NULLIF(TRIM(student_id), ''), TRIM(student_name)) AS sid,
               SUM(COALESCE(remaining_hours, 0)) AS hours
        FROM renewal_remaining_hours
        WHERE report_id = ? AND TRIM(COALESCE(subject_status, '')) <> '停课'
        GROUP BY sid
      `).all(reportId) as Array<{ sid: string; hours: number | null }>)
      .map(row => [row.sid, round1(num(row.hours))]));

  const rows = renewalDb.prepare(`
    SELECT COALESCE(NULLIF(TRIM(student_id), ''), TRIM(student_name)) AS sid,
           MAX(student_name) AS name, MAX(grade) AS grade, MAX(manager) AS manager,
           SUM(CASE WHEN ${SETTLED_SQL} AND lesson_date BETWEEN ? AND ?
                    THEN COALESCE(actual_hours, 0) ELSE 0 END) AS last_hours,
           MAX(CASE WHEN ${SETTLED_SQL} AND lesson_date BETWEEN ? AND ?
                    THEN lesson_date END) AS last_date,
           SUM(CASE WHEN lesson_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS this_sessions
    FROM renewal_lesson_session
    WHERE report_id = ?
    GROUP BY sid
    HAVING last_hours > 0 AND this_sessions = 0
  `).all(lastStart, lastEnd, lastStart, lastEnd, thisStart, thisEnd, reportId) as Array<{
    sid: string; name: string; grade: string | null; manager: string | null;
    last_hours: number | null; last_date: string | null; this_sessions: number | null;
  }>;

  const items: OpsLessonWarningItem[] = rows.map(row => {
    const remaining = stockMap.has(row.sid) ? stockMap.get(row.sid)! : null;
    const bucket: OpsWarningBucket = remaining === null
      ? 'unknown'
      : remaining <= 0.5 ? 'exhausted' : remaining <= 8 ? 'low' : 'idle';
    return {
      studentId: row.sid === row.name ? null : row.sid,
      studentName: row.name,
      grade: row.grade,
      manager: row.manager,
      remainingHours: remaining,
      lastWeekHours: round1(num(row.last_hours)),
      lastLessonDate: row.last_date,
      bucket,
    };
  });
  const rank: Record<OpsWarningBucket, number> = { exhausted: 0, low: 1, unknown: 2, idle: 3 };
  items.sort((a, b) => rank[a.bucket] - rank[b.bucket] || (a.remainingHours ?? 1e9) - (b.remainingHours ?? 1e9));

  const counts: OpsLessonWarning['counts'] = { exhausted: 0, low: 0, idle: 0, unknown: 0, total: items.length };
  for (const item of items) counts[item.bucket] += 1;

  return {
    thisWeek: { start: thisStart, end: thisEnd },
    lastWeek: { start: lastStart, end: lastEnd },
    dataThrough,
    thisWeekComplete: through.getUTCDay() === 0,
    counts,
    items,
    note: `数据截至 ${dataThrough}；本周取 ${thisStart} ~ ${thisEnd}，上周取 ${lastStart} ~ ${lastEnd}。`
      + '名单 = 上周有已结算课、本周一节课都没排的学生；剩余课时'
      + (live
        ? `取 BI「学生科目状态统计」${live.info.snapshot ?? ''} 当日的科目余额（在读）`
          + '—— 名单按 Excel 那两周、余额是当前数，时点不同'
        : '按本地在册科次明细汇总（不含停课），跟着 Excel 的导出日')
      + '。',
  };
}

export function getBusiness(reportId: number, month?: string | null): OpsBusiness {
  const report = renewalDb.prepare(
    'SELECT center_name AS centerName, stat_month AS statMonth FROM renewal_report WHERE id = ?',
  ).get(reportId) as { centerName: string | null; statMonth: string | null } | undefined;
  const months = businessMonths(reportId);
  const requested = month && months.some(item => item.month === month) ? month : null;
  // 默认月份跟批次走：这份批次是 2026-12，就先看 12 月；
  // 该月没数据才退回「节数够多」的最新月份，全都不够再退回最新月。
  const preferred = (report?.statMonth ? months.find(item => item.month === report.statMonth) : undefined)
    ?? months.find(item => item.sessions >= PARTIAL_SESSIONS)
    ?? months[0];
  const selected = requested ?? preferred?.month ?? '';
  const option = months.find(item => item.month === selected) ?? null;

  /**
   * 课时口径按来源挑：
   *  - 这个月有 BI 已辅导 → 用它（当月真值，Excel 往往还没结算到）；
   *  - 否则用 Excel 逐节流水；
   *  - 流水是空的但「月×老师汇总」有数 → 退回汇总，并在 basis 里说明（不假装有产品维度）。
   */
  let basis: OpsBasis = option?.basis ?? 'lesson';
  let split = basis === 'bi'
    ? biSplit(option?.reportId ?? reportId, selected)
    : lessonSplit(reportId, selected);
  let settled = basis === 'bi' ? (option?.snapshotAt ?? null) : null;
  if (basis !== 'bi' && split.sessions === 0) {
    const biReport = biMonthReport(reportId, selected);
    if (biReport !== null) {
      const fallback = biSplit(biReport.reportId, selected);
      if (fallback.sessions > 0) {
        split = fallback;
        basis = 'bi';
        settled = biReport.snapshotAt;
      }
    }
  }
  const revenue = revenueSplit(reportId);
  const byKey = new Map(split.products.map(line => [line.key, line]));
  for (const line of revenue.products) {
    const target = byKey.get(line.key);
    if (!target) continue;
    target.newAmount = line.newAmount;
    target.renewAmount = line.renewAmount;
    target.refundAmount = line.refundAmount;
    target.totalAmount = line.totalAmount;
  }
  return {
    meta: { centerName: report?.centerName ?? null, statMonth: report?.statMonth ?? null },
    month: selected,
    months,
    // BI 已辅导的「截至」是快照日；Excel 流水看最后一节课
    dataThrough: settled ?? (renewalDb.prepare(
      'SELECT MAX(lesson_date) AS d FROM renewal_lesson_session WHERE report_id = ?',
    ).get(reportId) as { d: string | null } | undefined)?.d ?? null,
    lessons: {
      sessions: split.sessions,
      students: split.students,
      scheduledHours: split.scheduledHours,
      actualHours: split.actualHours,
      // BI 不回收排课小时，执行率没有分母，给 null 比给 100% 诚实
      execution: split.scheduledHours > 0 ? rate(split.actualHours, split.scheduledHours) : null,
      basis,
      byProduct: split.products,
    },
    revenue: {
      month: revenue.month ?? report?.statMonth ?? null,
      source: revenue.source,
      syncedAt: revenue.syncedAt,
      newAmount: revenue.newAmount,
      renewAmount: revenue.renewAmount,
      refundAmount: revenue.refundAmount,
      totalAmount: revenue.totalAmount,
      newPersonal: revenue.newPersonal,
      renewPersonal: revenue.renewPersonal,
      byProduct: revenue.products,
    },
    churn: churnOf(reportId, selected),
    warning: lessonWarning(reportId),
  };
}

/** 明细下钻：某月某产品的逐节课次（导出与表格共用同一份行） */
export function getBusinessLessons(
  reportId: number, month: string, product?: string | null, limit = 3000,
): OpsLessonRow[] {
  const rows = renewalDb.prepare(`
    SELECT lesson_date AS date, student_name AS studentName, student_id AS studentId, grade,
           teacher, manager, subject, product_type AS productType,
           scheduled_hours AS scheduledHours, actual_hours AS actualHours, status
    FROM renewal_lesson_session
    WHERE report_id = ? AND lesson_month = ?
    ORDER BY lesson_date, student_name, id
    LIMIT ?
  `).all(reportId, month, limit) as Array<{
    date: string | null; studentName: string; studentId: string | null; grade: string | null;
    teacher: string | null; manager: string | null; subject: string | null; productType: string | null;
    scheduledHours: number | null; actualHours: number | null; status: string | null;
  }>;
  const wanted = product ? productKeyOf(product) : null;
  return rows
    .filter(row => !wanted || productKeyOf(row.productType) === wanted)
    .map(row => ({
      date: row.date,
      studentName: row.studentName,
      studentId: row.studentId,
      grade: row.grade,
      teacher: row.teacher,
      manager: row.manager,
      subject: row.subject,
      productType: row.productType,
      scheduledHours: row.scheduledHours === null ? null : round1(num(row.scheduledHours)),
      actualHours: row.actualHours === null ? null : round1(num(row.actualHours)),
      status: row.status,
    }));
}
