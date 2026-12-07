import { renewalDb } from '../renewal/db.js';
import { listReports } from '../renewal/renewalService.js';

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
  sessions: number;
  scheduledHours: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  avgSessionHours: number | null;
  /** 当月刚开几天，节数远少于其他月，趋势图要标「进行中」，不能当完整月比较 */
  partial: boolean;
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
  contracts: number;
  students?: number;
}

export interface OpsRevenuePerson {
  person: string;
  amount: number;
  contracts: number;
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

/** 月 × 老师 → 月度趋势 */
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
  return rows.map(row => {
    const sessions = num(row.sessions);
    const scheduled = num(row.scheduled_hours);
    const actual = num(row.actual_hours);
    return {
      month: (row.month ?? '').trim() || '未知',
      sessions,
      scheduledHours: round1(scheduled),
      actualHours: round1(actual),
      unsettledHours: round1(num(row.unsettled_hours)),
      // 执行率分母补上「排了但没结算」的课时，否则漏掉这一截会虚高
      execution: rate(actual, scheduled + num(row.unsettled_hours)),
      avgSessionHours: sessions > 0 ? round1(actual / sessions) : null,
      partial: sessions > 0 && sessions < PARTIAL_SESSIONS,
    };
  });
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

function byTeacher(reportId: number, totalActual: number): OpsTeacher[] {
  const students = teacherStudentsMap(reportId);
  const rows = renewalDb.prepare(`
    SELECT TRIM(teacher) AS teacher,
           SUM(sessions) AS sessions,
           SUM(scheduled_hours) AS scheduled_hours,
           SUM(actual_hours) AS actual_hours,
           SUM(unsettled_hours) AS unsettled_hours
    FROM renewal_consumption_monthly
    WHERE report_id = ? AND TRIM(COALESCE(teacher, '')) <> ''
    GROUP BY TRIM(teacher) ORDER BY SUM(actual_hours) DESC
  `).all(reportId) as TeacherRow[];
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

export function getConsumption(reportId: number): OpsConsumption {
  const months = monthlyTrend(reportId);
  const totalSessions = months.reduce((sum, item) => sum + item.sessions, 0);
  const totalScheduled = months.reduce((sum, item) => sum + item.scheduledHours, 0);
  const totalActual = months.reduce((sum, item) => sum + item.actualHours, 0);
  const totalUnsettled = months.reduce((sum, item) => sum + item.unsettledHours, 0);
  const stock = inventory(reportId);

  // 完整的月份才计入「月均课时」，避免当月刚开几天把可支撑月数拉长
  const fullMonths = months.filter(item => item.sessions >= PARTIAL_SESSIONS);
  const avgMonthly = fullMonths.length > 0
    ? fullMonths.reduce((sum, item) => sum + item.actualHours, 0) / fullMonths.length
    : null;
  stock.monthsCover = avgMonthly && avgMonthly > 0 ? round1(stock.remainingHours / avgMonthly) : null;

  const students = stock.students;
  // 环比只比完整月：当月刚开几天就上传时，跟上月比会掉到 -99%，纯属噪音
  const sorted = months.filter(item => !item.partial).sort((a, b) => a.month.localeCompare(b.month));
  const last = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const prev = sorted.length > 1 ? sorted[sorted.length - 2] : null;
  const momReliable = Boolean(prev && (prev.sessions ?? 0) >= PARTIAL_SESSIONS);

  return {
    months,
    total: {
      sessions: totalSessions,
      scheduledHours: round1(totalScheduled),
      actualHours: round1(totalActual),
      unsettledHours: round1(totalUnsettled),
      settledHours: round1(totalActual),
      execution: rate(totalActual, totalScheduled + totalUnsettled),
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
    byTeacher: byTeacher(reportId, totalActual),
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

function bucket(rows: PerfRow[], key: (row: PerfRow) => string, withStudents = false): OpsRevenueBucket[] {
  const map = new Map<string, { amount: number; contracts: number; students: Set<string> }>();
  for (const row of rows) {
    const label = key(row);
    const entry = map.get(label) ?? { amount: 0, contracts: 0, students: new Set<string>() };
    entry.amount += num(row.total_amount);
    entry.contracts += 1;
    if (row.student) entry.students.add(row.student.trim());
    map.set(label, entry);
  }
  return Array.from(map.entries())
    .map(([label, entry]) => ({
      label,
      amount: Math.round(entry.amount * 100) / 100,
      contracts: entry.contracts,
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

  const total = rows.reduce((sum, row) => sum + num(row.total_amount), 0);
  const newAmount = rows.reduce((sum, row) => sum + num(row.new_amount), 0);
  const renewAmount = rows.reduce((sum, row) => sum + num(row.renew_amount), 0);
  const refundAmount = rows.reduce((sum, row) => sum + num(row.refund_amount), 0);
  const students = new Set(rows.map(row => (row.student ?? '').trim()).filter(Boolean));

  const personMap = new Map<string, { amount: number; contracts: number; refund: number }>();
  for (const row of rows) {
    const person = (row.person ?? '').trim() || '未知';
    const entry = personMap.get(person) ?? { amount: 0, contracts: 0, refund: 0 };
    entry.amount += num(row.total_amount);
    entry.refund += num(row.refund_amount);
    entry.contracts += 1;
    personMap.set(person, entry);
  }
  const byPerson: OpsRevenuePerson[] = Array.from(personMap.entries())
    .map(([person, entry]) => ({
      person,
      amount: Math.round(entry.amount * 100) / 100,
      contracts: entry.contracts,
      refund: Math.round(entry.refund * 100) / 100,
      isManager: managers.has(person),
    }))
    .sort((a, b) => b.amount - a.amount);

  const byManager = bucket(rows.filter(row => managers.has((row.person ?? '').trim())),
    row => (row.person ?? '').trim() || '未知', true);

  const topStudents: OpsRevenueStudent[] = rows
    .filter(row => num(row.total_amount) > 0)
    .slice()
    .sort((a, b) => num(b.total_amount) - num(a.total_amount))
    .slice(0, 12)
    .map(row => ({
      student: (row.student ?? '').trim() || '未知',
      grade: (row.grade ?? '').trim() || '未知年级',
      product: (row.product_type ?? '').trim() || '未知产品',
      manager: (row.person ?? '').trim() || '未知',
      amount: Math.round(num(row.total_amount) * 100) / 100,
    }));

  return {
    source,
    syncedAt,
    total: Math.round(total * 100) / 100,
    newAmount: Math.round(newAmount * 100) / 100,
    renewAmount: Math.round(renewAmount * 100) / 100,
    refundAmount: Math.round(refundAmount * 100) / 100,
    contracts: rows.length,
    students: students.size,
    avgOrder: rows.length > 0 ? Math.round(total / rows.length * 100) / 100 : null,
    refundRate: total > 0 ? Math.abs(refundAmount) / (renewAmount + newAmount || 1) * 100 : null,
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
