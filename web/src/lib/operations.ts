import { api } from '../api/client';
/* ==================== 财务确认营业收入 ==================== */
/** 对应 server/src/operations/income.ts；BI「财务类 / 营业收入」月度报表。 */
export interface OpsIncomePart {
  key: string;
  label: string;
  total: number;
  actual: number | null;
  promotion: number | null;
  share: number | null;
}

/** BI 财务类/营业收入日表快照；与月度财务确认口径分开取数，不是银行到账或现金流净额。 */
export interface OpsDailyIncomePoint {
  date: string;
  cashReceived: number;
  cashReversal: number;
  actualIncome: number;
  discountReceived: number;
  discountReversal: number;
  promotionIncome: number;
  totalIncome: number;
}
export interface OpsDailyIncomeLive {
  month: string | null;
  rows: OpsDailyIncomePoint[];
  fetchedAt: string | null;
}
/** BI 现金流/组织现金流月报：月级新签/续费资金与目标，不是银行流水或逐日净额。 */
export interface OpsCashflowMonth {
  month: string;
  newAmount: number;
  renewalAmount: number;
  totalAmount: number;
  targetAmount: number;
}
export interface OpsCashflowLive {
  rows: OpsCashflowMonth[];
  fetchedAt: string | null;
}

export interface OpsCashflowForecastPoint {
  month: string;
  totalAmount: number;
  low: number;
  high: number;
}

export interface OpsCashflowForecast {
  method: 'insufficient' | 'linear';
  basisMonths: string[];
  slope: number;
  points: OpsCashflowForecastPoint[];
  note: string;
}

export interface OpsCashflowTrend extends OpsCashflowLive {
  forecast: OpsCashflowForecast;
}

export async function fetchCashflowTrend(): Promise<OpsCashflowTrend> {
  return api.get<OpsCashflowTrend>('/operations/cashflow');
}

export interface OpsOperatingIncome {
  month: string;
  months: string[];
  title: string;
  total: number;
  actualTotal: number | null;
  promotionTotal: number | null;
  byProduct: OpsIncomePart[];
  /** 财务实际营收按校区的拆分；历史快照或旧夹具可为空。 */
  byCampus?: OpsIncomePart[];
  /** 个性化（1对1+1对多）/ 班课（小班）/ 其他。 */
  byBusiness?: OpsIncomePart[];
  actualAdjustments?: Array<{ key: string; label: string; value: number }>;
  otherAdjustments: Array<{ key: string; label: string; value: number }>;
  yoy: { month: string; value: number; growth: number | null } | null;
  fetchedAt: string | null;
  /** 可选：老接口或旧测试夹具没有日表快照时，页面不渲染日收入卡。 */
  daily?: OpsDailyIncomeLive;
  /** 可选：老接口或旧测试夹具没有现金流月表快照时，不渲染现金流卡。 */
  cashflow?: OpsCashflowLive;
}

export async function fetchOperatingIncome(month?: string | null): Promise<OpsOperatingIncome> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  const res = await api.get<{ income: OpsOperatingIncome; daily?: OpsDailyIncomeLive; cashflow?: OpsCashflowLive }>(
    '/operations/income' + query,
  );
  return {
    ...res.income,
    ...(res.daily ? { daily: res.daily } : {}),
    ...(res.cashflow ? { cashflow: res.cashflow } : {}),
  };
}

/** 教师营收：BI 实时教师报表。科组是教师归属匹配后的展示分组。 */
export interface OpsTeacherIncomeRow {
  teacherId: string;
  teacherNo: string;
  teacherName: string;
  group: string;
  groupSource: 'manual' | 'subject_detail' | 'department' | 'ambiguous' | 'unclassified';
  businessDepartment?: '个性化教学部' | '班课教学部' | '其他';
  businessDepartmentSource?: 'manual' | 'line' | 'missing';
  workType: string;
  lineName: string;
  stationName: string;
  department: string;
  campus: string;
  oneOnOne: number;
  oneToManyExam: number;
  oneToManyQuality: number;
  smallClassExam: number;
  smallClassQuality: number;
  eliteClass: number;
  total: number;
  personalizedRevenue?: number;
  classRevenue?: number;
  otherRevenue?: number;
}
export interface OpsTeacherGroup {
  group: OpsTeacherIncomeRow['group'];
  total: number;
  share: number | null;
  teachers: number;
  oneOnOne: number;
  oneToMany: number;
  smallClass: number;
  other: number;
}
export interface OpsTeacherIncomeOverview {
  month: string;
  months: string[];
  date: string | null;
  dates: string[];
  total: number;
  teacherCount: number;
  rows: OpsTeacherIncomeRow[];
  byGroup: OpsTeacherGroup[];
  scopeNote: string;
  fetchedAt: string | null;
}
export async function fetchTeacherIncome(month: string, date?: string | null): Promise<OpsTeacherIncomeOverview> {
  const query = new URLSearchParams({ month });
  if (date) query.set('date', date);
  const res = await api.get<{ overview: OpsTeacherIncomeOverview }>('/operations/teacher-income?' + query.toString());
  return res.overview;
}

export interface TeacherAttrInput {
  department: '' | '个性化教学部' | '班课教学部' | '其他';
  subjectGroup: string;
}
/** 保存人工老师属性（部门、科组）；两个都留空即清除，恢复自动归类。 */
export async function saveTeacherAttribute(
  teacherId: string,
  input: TeacherAttrInput,
): Promise<{
  assignment: { teacherId: string; department: string | null; subjectGroup: string | null; updatedAt: string };
}> {
  return api.put('/operations/teacher-income/attributes/' + encodeURIComponent(teacherId), input);
}
export async function clearTeacherAttribute(teacherId: string): Promise<void> {
  await api.delete('/operations/teacher-income/attributes/' + encodeURIComponent(teacherId));
}

import type { RenewalSources } from './renewalBi';

/**
 * 经营看板（课时消耗 / 营业收入）的前端类型，与 server/src/operations/analytics.ts 一一对应。
 * 改字段时两边一起改，接口没有版本号可依赖。
 */

/** 课时来源口径：BI 已辅导 / Excel 逐节流水 / Excel 月×老师汇总 */
export type OpsBasis = 'bi' | 'lesson' | 'monthly';

export const OPS_BASIS_LABEL: Record<OpsBasis, string> = {
  bi: 'BI 已辅导',
  lesson: 'Excel 课次流水',
  monthly: 'Excel 月×老师汇总',
};

/** 学年从每年 9 月 1 日起算；1-8 月属于上一学年。与服务端 schoolYearStartOf 同一把尺。 */
export function schoolYearStartOf(month: string | null | undefined): string | null {
  const clean = (month ?? '').trim();
  const match = /^(\d{4})-(\d{2})$/.exec(clean);
  if (!match) return null;
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (!Number.isFinite(year) || mon < 1 || mon > 12) return null;
  return (mon >= 9 ? year : year - 1) + '-09';
}

/** 月份轴的一项：这个月有多少科次、数出自哪、BI 快照是哪天 */
export interface OpsMonthOption {
  month: string;
  sessions: number;
  actualHours: number;
  basis: OpsBasis;
  sources: OpsBasis[];
  snapshotAt: string | null;
  reportId: number | null;
}

export interface OpsMonthly {
  month: string;
  sessions: number;
  scheduledHours: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  avgSessionHours: number | null;
  partial: boolean;
  basis: OpsBasis;
  snapshotAt: string | null;
}

export interface OpsTeacherRow {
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
  /** 本学年起点（YYYY-MM）：每年 9 月 1 日起累计 */
  schoolYearStart?: string | null;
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
    prevMonthActual: number | null;
    prevMonthSessions: number | null;
    mom: number | null;
    /** 上月节数 < 20 时环比不可比，后端不再给数字 */
    momReliable: boolean;
  };
  byTeacher: OpsTeacherRow[];
  /** 老师榜口径：schoolYear=月报累计；month=当月辅导明细回退 */
  byTeacherScope?: 'schoolYear' | 'month';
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
  /** 合同数：同生同年级同一类型的多产品拆行并成一份 */
  contracts: number;
  /** 业绩表原始行数，≥ contracts */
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
  source: 'live' | 'none';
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

export interface OpsTrendPoint {
  reportId: number;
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
  revenueSource: 'live' | 'none';
}

export interface OperationsTrend {
  points: OpsTrendPoint[];
  note: string;
}

export interface OpsTargetMonth {
  month: string;
  /** 计入目标的 1对1 实际课消小时 */
  actualHours: number;
  targetHours: number;
  /** 源表原值：0.508 = 50.8%，展示时再乘 100 */
  finishPercent: number | null;
  /** 1对多实际课消；源表未设目标，不计入达成率 */
  oneOnManyHours?: number;
}

export interface OpsDailyConsume {
  date: string;
  hours: number;
  amount: number;
  students: number;
  teachers: number;
}

/** BI 经营总览教学月报：按科目给出实际与计划课时，summary 行是汇总不能再和分科行相加。 */
export interface OpsTeachRow {
  subjectId: string;
  subjectName: string;
  summary: boolean;
  actualHours: number;
  planHours: number;
}
export interface OpsTeachMonth {
  month: string;
  summary: OpsTeachRow | null;
  subjects: OpsTeachRow[];
}
export interface OpsTeachLive {
  months: OpsTeachMonth[];
  latestMonth: string | null;
  fetchedAt: string | null;
}

/** BI 排课产能监控：未来 30 天已排课计划，不是实际课消；区间总计来自源表 total_*。 */
export interface OpsCapacityDay {
  date: string;
  scheduledHours: number;
  scheduledTeachers: number;
  avgTeacherHours: number;
}
export interface OpsCapacityLive {
  rangeFrom: string | null;
  rangeTo: string | null;
  rows: OpsCapacityDay[];
  totalHours: number;
  totalTeachers: number;
  avgTeacherHours: number;
  fetchedAt: string | null;
}

/** 月度课消明细按教师读数：学生课时不等于所有产品形态的教师实际授课时长。 */
export type OpsTeacherConsumeGroup = '数学组' | '理综组' | '文科组' | '其他/未归类';
export interface OpsTeacherConsumeRow {
  teacher: string;
  teacherNo: string;
  groups: OpsTeacherConsumeGroup[];
  subjects: string[];
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
  students: number;
}
export interface OpsTeacherConsumeGroupRow {
  group: OpsTeacherConsumeGroup;
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
  share: number;
  teachers: number;
}
export interface OpsTeacherConsumeMonth {
  month: string;
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
  teachers: number;
  students: number;
  records: number;
  fetchedAt: string | null;
  rows: OpsTeacherConsumeRow[];
  byGroup: OpsTeacherConsumeGroupRow[];
}
export interface OpsTeacherConsumeLive {
  months: OpsTeacherConsumeMonth[];
  latestMonth: string | null;
  note: string;
}

export interface OpsLive {
  targets: OpsTargetMonth[];
  /** 源表返回的所选月逐日合计，缺失日期不按 0 补 */
  daily: OpsDailyConsume[];
  dailyMonth: string | null;
  dailyFetchedAt: string | null;
  targetFetchedAt: string | null;
  /** 可选：旧接口或旧测试夹具没有分科月报快照时，不渲染分科卡。 */
  teaching?: OpsTeachLive;
  /** 可选：旧接口或旧测试夹具没有排课产能快照时，不渲染排课产能卡。 */
  schedule?: OpsCapacityLive;
  /** 可选：旧接口或旧测试夹具没有教师课消明细时，不渲染教师课消卡。 */
  teacherConsume?: OpsTeacherConsumeLive;
}

export interface OperationsOverview {
  meta: { centerName: string | null; statMonth: string | null };
  consumption: OpsConsumption;
  revenue: OpsRevenue;
  /** 旧接口/夹具可缺省；同步过 BI 经营快照后才有 */
  live?: OpsLive;
}

export async function fetchOperationsOverview(reportId: number): Promise<OperationsOverview> {
  const res = await api.get<{ overview: OperationsOverview }>('/operations/overview?reportId=' + reportId);
  return res.overview;
}

export async function fetchOperationsTrend(): Promise<OperationsTrend> {
  return api.get<OperationsTrend>('/operations/trend');
}

/** 合同级明细的字段（与 /renewal/analytics/perf-detail 一致），下钻抽屉直接吃这个结构 */
export interface PerfDealRow {
  person: string;
  personNo?: string | null;
  student: string;
  grade: string | null;
  contractType: string | null;
  productType: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  totalAmount: number;
  signStaff?: string | null;
}

/**
 * 拉合同级明细。经营看板的下钻只关心「这笔钱是谁交的」，
 * 所以复用续费看板的 perf-detail，不再另开一套接口。
 */
export async function fetchPerfDeals(
  reportId: number,
  opts: { person?: string; keyword?: string } = {},
): Promise<PerfDealRow[]> {
  const query = new URLSearchParams({ reportId: String(reportId) });
  if (opts.person) query.set('person', opts.person);
  if (opts.keyword) query.set('keyword', opts.keyword);
  const res = await api.get<{ rows?: PerfDealRow[] }>('/renewal/analytics/perf-detail?' + query.toString());
  return Array.isArray(res.rows) ? res.rows : [];
}

/* ==================== 经营总览（第三块） ==================== */
/* 与 server/src/operations/analytics.ts 的 OpsBusiness 一一对应，改字段两边一起改。 */

export type OpsProductKey = '1v1' | '1vM' | 'other';

export interface OpsProductLine {
  key: OpsProductKey;
  label: string;
  sessions: number;
  students: number;
  scheduledHours: number;
  actualHours: number;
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
  /** 最近一个真有结课/停课事件的月份；本月 0 事件时用它解释，不是「没有流失」 */
  latestMonth: string | null;
  items: OpsChurnItem[];
}

export type OpsWarningBucket = 'exhausted' | 'low' | 'idle' | 'unknown';

export interface OpsLessonWarningItem {
  studentId: string | null;
  studentName: string;
  grade: string | null;
  manager: string | null;
  remainingHours: number | null;
  lastWeekHours: number;
  lastLessonDate: string | null;
  bucket: OpsWarningBucket;
}

export interface OpsLessonWarning {
  thisWeek: { start: string; end: string };
  lastWeek: { start: string; end: string };
  dataThrough: string | null;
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
  month: string;
  months: OpsMonthOption[];
  dataThrough: string | null;
  lessons: {
    sessions: number;
    students: number;
    scheduledHours: number;
    actualHours: number;
    execution: number | null;
    basis: OpsBasis;
    byProduct: OpsProductLine[];
  };
  revenue: {
    month: string | null;
    source: 'live' | 'none';
    syncedAt: string | null;
    newAmount: number;
    renewAmount: number;
    refundAmount: number;
    totalAmount: number;
    newPersonal: number;
    renewPersonal: number;
    byProduct: OpsProductLine[];
  };
  churn: OpsChurn;
  warning: OpsLessonWarning;
}

export async function fetchBusiness(reportId: number, month?: string | null): Promise<OpsBusiness> {
  const query = new URLSearchParams({ reportId: String(reportId) });
  if (month) query.set('month', month);
  const res = await api.get<{ business: OpsBusiness }>('/operations/business?' + query.toString());
  return res.business;
}

/** 明细下钻：某月某产品的逐节课次（product 传产品标签或 key 都行，后端统一归一） */
export async function fetchBusinessLessons(
  reportId: number,
  month: string,
  product?: string | null,
): Promise<OpsLessonRow[]> {
  const query = new URLSearchParams({ reportId: String(reportId), month });
  if (product) query.set('product', product);
  const res = await api.get<{ rows?: OpsLessonRow[] }>('/operations/business/lessons?' + query.toString());
  return Array.isArray(res.rows) ? res.rows : [];
}

export type OpsPlanStudentBucket = 'exhausted' | 'low' | 'idle' | 'unknown';

export interface OpsPlanStudentRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  /** 在读学校（BI 在册学生），Excel 没有这一列 */
  school: string | null;
  hours: number;
  courseNum: number;
  subjects: string[];
  studentStatus: string | null;
}

export interface OpsPlanGapRow extends OpsPlanStudentRow {
  remainingHours: number | null;
  bucket: OpsPlanStudentBucket;
}

export interface OpsPlanFinishRow extends OpsPlanStudentRow {
  remainingHours: number | null;
  afterHours: number | null;
  bucket: 'runout' | 'soon';
}

export interface OpsPlanRemaining {
  source: 'bi' | 'excel' | 'none';
  /** BI 科目状态快照日 YYYY-MM-DD */
  snapshot: string | null;
  fetchedAt: string | null;
  subjects: number;
}

/**
 * 本月辅导按一个维度的小计（科次 = 明细行数，与排课表口径一致）。
 *
 * hours 是学生课时：一行一个学生，1对2 的一节课两行、各 2 小时；
 * teacherHours 是教师课时，但**只含 1对1 科次**——一节课一个学生，两边天然相等。
 * 1对多 的科次折不出来（BI 明细没有班额），单独给 multiCourses / multiHours，
 * 页面标「未折算」，不拿学生课时冒充教师课时。
 */
export interface OpsPlanConsumeBucket {
  key: string;
  label: string;
  courseNum: number;
  students: number;
  hours: number;
  /** 教师课时，只含 1对1 科次 */
  teacherHours: number;
  /** 教师课时未折算的 1对多 科次数 */
  multiCourses: number;
  /** 教师课时未折算的 1对多 学生课时 */
  multiHours: number;
  amount: number;
}

/** 本月实际辅导（BI 按月实时，只算已发生的课） */
export interface OpsPlanConsume {
  month: string;
  snapshot: string | null;
  students: number;
  /** 科次 = 学生×科目×老师明细行数 */
  courseNum: number;
  /** 学生课时合计 */
  hours: number;
  /** 教师课时合计，只含 1对1（BI 明细没有班额，1对多 折不出来） */
  teacherHours: number;
  /** 未折算的 1对多 学生课时 */
  teacherHoursPending: number;
  /** 未折算的 1对多 科次数 */
  teacherHoursPendingCourses: number;
  amount: number;
  /** 这张报表的原始粒度就是「学生×科目×老师」，三个维度都是真值 */
  bySubject: OpsPlanConsumeBucket[];
  byManager: OpsPlanConsumeBucket[];
  byTeacher: OpsPlanConsumeBucket[];
  fetchedAt: string | null;
}

/** 本月辅导明细一行（下钻 / CSV） */
export interface OpsPlanConsumeRow {
  studentId: string;
  studentName: string;
  school: string | null;
  subject: string | null;
  teacher: string | null;
  teacherNo: string | null;
  manager: string | null;
  /** 学生课时 */
  hours: number;
  /** 教师课时；这一行算不出来时为 null */
  teacherHours: number | null;
  amount: number;
}

export type OpsPlanConsumeGroup = 'teacher' | 'manager' | 'subject' | 'all';

export interface OpsPlanBoard {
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
    byManager: Array<{ key: string; label: string; students: number; hours: number }>;
    bySubject: Array<{ subject: string; students: number; hours: number }>;
    nextWeekStudents: number;
    nextWeekHours: number;
  };
  counts: { exhausted: number; low: number; idle: number; unknown: number; total: number };
  gap: OpsPlanGapRow[];
  finish: OpsPlanFinishRow[];
  /** 剩余课时来自 BI 实时还是退回 Excel 导出那版 */
  remaining: OpsPlanRemaining;
  /** 本月实际辅导，没同步到就是 null */
  consume: OpsPlanConsume | null;
  note: string;
}

export interface OpsPlanPayload {
  reportId: number;
  hasSnapshot: boolean;
  plan: OpsPlanBoard;
}

export async function fetchPlanBoard(reportId: number, anchor?: string | null): Promise<OpsPlanPayload> {
  const query = new URLSearchParams({ reportId: String(reportId) });
  if (anchor) query.set('anchor', anchor);
  return api.get<OpsPlanPayload>('/operations/plan?' + query.toString());
}

/** 本月已辅导明细：group=all 给整月，否则按该组 key 过滤 */
export async function fetchPlanConsumeRows(
  reportId: number,
  group: OpsPlanConsumeGroup = 'all',
  key?: string | null,
): Promise<{ rows: OpsPlanConsumeRow[]; truncated: boolean }> {
  const query = new URLSearchParams({ reportId: String(reportId), group });
  if (group !== 'all' && key) query.set('key', key);
  return api.get<{ rows: OpsPlanConsumeRow[]; truncated: boolean }>('/operations/plan/consume?' + query.toString());
}

/** 手动拉 BI 排课。BI 会话过期时后端回 409，这里原样抛出由调用方提示重新登录。 */
export async function syncPlanBoard(reportId: number, anchor?: string | null): Promise<{ message: string }> {
  return api.post<{ message: string }>('/operations/plan/sync', { reportId, anchor: anchor ?? undefined });
}

/** 一张表在这份批次里的体检结果 */
export interface OpsTableHealth {
  table: string;
  label: string;
  rows: number;
  months: string[];
  /** 这一行能怎么用、缺什么（永远有话说，不是可选） */
  note: string;
}

export interface OpsSourcesHealth {
  reportId: number;
  months: OpsMonthOption[];
  report: { reportId: number; statMonth: string | null; centerName: string | null };
  tables: OpsTableHealth[];
}

/** 数据来源体检：哪些表有数、覆盖哪几个月、缺什么 */
export async function fetchOpsSources(reportId: number): Promise<OpsSourcesHealth> {
  return api.get<OpsSourcesHealth>(
    '/operations/sources?' + new URLSearchParams({ reportId: String(reportId) }).toString(),
  );
}

/** 月度矩阵：与 server/src/operations/monthly.ts 一一对应 */
export type OpsMatrixColumn = '数学组' | '文科组' | '理综组' | '校区';

export interface OpsMatrixCell {
  value: number | null;
  /** 一格要讲多件事时优先显示它（3S 四块完成率） */
  text?: string;
  unit: 'pct' | 'count' | 'hours' | 'ratio';
  detail: string | null;
  /** 依赖的报表还没同步：显示「待同步」，不当成 0 */
  stale: boolean;
  /** 这个维度不适用（如 3S 只到校区级）：画「—」 */
  na?: boolean;
}

export interface OpsMatrixRow {
  key: string;
  label: string;
  hint: string;
  cells: Record<OpsMatrixColumn, OpsMatrixCell>;
}

export interface OpsStructureSlice {
  label: string;
  value: number;
  share: number;
}

/** 教学平台 3S 的一块：课堂反馈 / 个辅方案 / 阶段评估 / 课前备课 */
export interface OpsServiceBlock {
  code: string;
  label: string;
  rate: number | null;
  uploaded: number | null;
  must: number | null;
  rows: number;
  rateLabel: string;
  status: 'succeeded' | 'empty' | 'auth_expired' | 'failed' | string | null;
  message: string | null;
}

/** 3S 科组视图：一组四块的分子分母，缺明细时 groups 为空 */
export interface OpsTeachingBlock {
  code: string;
  label: string;
  must: number;
  done: number;
  missing?: number;
  rate: number | null;
}

export interface OpsTeachingGroup {
  key: string;
  label: string;
  rows: number;
  must: number;
  done: number;
  rate: number | null;
  blocks: OpsTeachingBlock[];
}

export interface OpsTeachingUnfinishedItem {
  model: string;
  label: string;
  group: string;
  /** 校区；阶段评估/个辅方案由服务端按同一学生其他模块补齐，补不到是「未标注校区」 */
  campus?: string;
  teacher: string;
  student: string;
  subject: string;
  date: string;
  state: string;
  must: number;
  done: number;
  missing: number;
  raw?: Record<string, unknown>;
}

export interface OpsTeachingServiceBoard {
  month: string | null;
  hasRows: boolean;
  groups: OpsTeachingGroup[];
  blocks: OpsTeachingBlock[];
  byTeacher: Array<{ teacher: string; missing: number; count: number }>;
  unfinished: {
    total: number;
    byModel: Array<{ code: string; label: string; count: number; missing: number }>;
    items: OpsTeachingUnfinishedItem[];
    truncated: boolean;
  };
  note: string;
}

export async function fetchTeachingService(month?: string | null): Promise<OpsTeachingServiceBoard> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  const res = await api.get<{ board: OpsTeachingServiceBoard }>('/operations/teaching-service' + query);
  return res.board;
}

export interface OpsMonthlyBoard {
  month: string;
  months: string[];
  dataThrough: string | null;
  columns: OpsMatrixColumn[];
  rows: OpsMatrixRow[];
  churn: {
    rate: number | null;
    finish: number;
    stop: number;
    reactivated: number;
    subjects: number;
    byColumn: Record<
      OpsMatrixColumn,
      { rate: number | null; finish: number; stop: number; reactivated: number; subjects: number }
    >;
  };
  /** 3S 四块：率 + 上次同步结果；从没同步过时 rate 为 null */
  service: {
    done: number;
    total: number;
    missing: string[];
    syncedAt: string | null;
    blocks: OpsServiceBlock[];
  };
  revenue: { month: string; total: number; byProduct: OpsStructureSlice[] };
  cashflow: {
    month: string;
    total: number;
    byProduct: OpsStructureSlice[];
    byContract: OpsStructureSlice[];
    byOrg: OpsStructureSlice[];
    byDepartment?: OpsStructureSlice[];
  };
  consumption: { months: string[]; hours: number[]; subjects: number[]; students: number[] };
  stale: string[];
}

export interface OpsChurnDetail {
  key: 'finish' | 'stop' | 'active' | 'all';
  column?: '数学组' | '文科组' | '理综组' | '校区';
  title: string;
  rows: Array<{
    student: string;
    subject: string;
    group?: string;
    event?: string;
    eventKey?: 'finish' | 'stop' | 'active';
    date: string;
    note: string;
  }>;
}

export async function fetchMonthlyBoard(month?: string | null): Promise<OpsMonthlyBoard> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  const res = await api.get<{ board: OpsMonthlyBoard }>('/operations/monthly' + query);
  return res.board;
}

export interface OpsMetricDetail {
  available: boolean;
  title: string;
  note: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  filename: string;
}

/** 经营总览下钻：3S / 流失率返回逐条记录，BI 仅汇总的返回对应事实并说明粒度。 */
export async function fetchMetricDetail(month: string, row: string, column: OpsMatrixColumn): Promise<OpsMetricDetail> {
  const res = await api.get<{ detail: OpsMetricDetail }>(
    '/operations/monthly/detail?month=' +
      encodeURIComponent(month) +
      '&row=' +
      encodeURIComponent(row) +
      '&column=' +
      encodeURIComponent(column),
  );
  return res.detail;
}

export async function fetchChurnDetail(
  month: string,
  key: 'finish' | 'stop' | 'active' | 'all',
  group?: string,
): Promise<OpsChurnDetail> {
  const groupQuery = group ? '&group=' + encodeURIComponent(group) : '';
  return api.get<OpsChurnDetail>(
    '/operations/monthly/churn?month=' + encodeURIComponent(month) + '&key=' + key + groupQuery,
  );
}

export interface OpsMonthlySyncResult {
  months: string[];
  snapshotRows: number;
  consume?: Array<{ month: string; rows: number; skipped: boolean }>;
}

/** 让后端按 monthCount 个月去 BI 拉一遍（含课时消耗回填） */
export async function syncMonthlyBoard(monthCount = 3): Promise<OpsMonthlySyncResult> {
  // 6 个月要打十几张 BI 报表（含每月状态快照、停课事件、课时消耗回填），
  // 默认 15 秒的请求超时到不了终点：前端先断，后端还在跑，用户只看到「网络连接失败」。
  return api.request<OpsMonthlySyncResult>('/operations/monthly/sync', {
    method: 'POST',
    body: JSON.stringify({ monthCount }),
    timeoutMs: 8 * 60_000,
  });
}

export interface OpsTeachingSyncResult {
  month: string;
  models: OpsServiceBlock[];
  syncedAt: string;
}

/** 让后端去教学平台抓这个月的四块 3S（token 可顺手一起交上去） */
export async function syncTeachingService(month: string, token?: string): Promise<OpsTeachingSyncResult> {
  // 四块报表逐页翻，实测十几秒到一分钟；给足 3 分钟，别让前端先放弃。
  return api.request<OpsTeachingSyncResult>('/operations/teaching/sync', {
    method: 'POST',
    body: JSON.stringify({ month, token: token ?? '' }),
    timeoutMs: 3 * 60_000,
  });
}

export async function fetchTeachingSession(): Promise<{ saved: boolean; savedAt: string | null }> {
  return api.get<{ saved: boolean; savedAt: string | null }>('/operations/teaching/session');
}

export type DataSyncStepKey = 'bi' | 'boss' | 'metrics' | 'teaching' | 'monthly' | 'plan';
export type DataSyncStepStatus = 'pending' | 'running' | 'succeeded' | 'skipped' | 'failed';

export interface DataSyncStep {
  key: DataSyncStepKey;
  label: string;
  status: DataSyncStepStatus;
  message: string;
  rows: number;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface DataSyncJob {
  id: string;
  status: 'running' | 'done';
  reason: string;
  month: string;
  months: number;
  startedAt: string;
  finishedAt: string | null;
  steps: DataSyncStep[];
}

/** 数据资产目录的业务域；与 server/src/operations/dataInventory.ts 的 INVENTORY_DOMAINS 一一对应。 */
export type InventoryDomain =
  'renewal' | 'performance' | 'schedule' | 'weekly' | 'metrics' | 'teaching' | 'finance' | 'archive' | 'manual';

export type InventoryCadence = 'month' | 'week' | 'day' | 'snapshot' | 'batch' | 'manual';
export type InventoryState = 'ok' | 'stale' | 'empty' | 'unknown';

export interface DataInventoryItem {
  key: string;
  label: string;
  source: 'BI' | 'BOSS' | '教学平台' | 'Excel' | '手工录入' | 'BI / Excel' | 'BOSS / Excel';
  domain: InventoryDomain;
  table: string;
  rows: number;
  months: number;
  range: string;
  latest: string | null;
  note: string;
  /** 覆盖单位的显示后缀：月 / 周 / 日 / 批 */
  unit?: '月' | '周' | '日' | '批';
  cadence: InventoryCadence;
  state: InventoryState;
  stateLabel: string;
  /** Excel 退役后只留历史归档的旧表：不参与缺口/过期统计，界面上单列 */
  retired: boolean;
}

export interface DataInventoryDomainSummary {
  key: InventoryDomain;
  label: string;
  hint: string;
  items: number;
  rows: number;
  empty: number;
  stale: number;
  /** 该业务域里已退役的历史归档表数量 */
  archived: number;
  latest: string | null;
}

export interface DataInventory {
  items: DataInventoryItem[];
  domains: DataInventoryDomainSummary[];
  totalRows: number;
  generatedAt: string;
}

export interface MetricDataStatus {
  code: string;
  title: string;
  source: 'bi' | 'teaching';
  syncStatus: 'succeeded' | 'empty' | 'failed' | 'auth_expired' | 'never';
  lastSyncRows: number;
  factRows: number;
  metricCount: number;
  coveredMonths: string[];
  missing: string[];
  message: string | null;
  fetchedAt: string | null;
}
export interface ReadinessAsset {
  key: string;
  label: string;
  source: string;
  status: 'ok' | 'missing' | 'failed';
  rows: number;
  message: string | null;
  snapshotDate?: string | null;
  chargedRows?: number;
}
export interface BoardReadiness {
  id: string;
  label: string;
  state: 'ready' | 'partial' | 'missing' | 'failed';
  required: ReadinessAsset[];
  missing: string[];
}
export interface DataReadiness {
  month: string;
  metrics: MetricDataStatus[];
  boards: BoardReadiness[];
  generatedAt: string;
}
export interface DataHubStatus {
  job: DataSyncJob | null;
  inventory: DataInventory;
  sources: RenewalSources | null;
  readiness?: DataReadiness;
  syncCenter?: SyncCenterStatus;
  generatedAt: string;
}

export type SyncRunMode = 'incremental' | 'backfill' | 'refresh' | 'overwrite';
export type SyncBackupStatus = 'none' | 'ready' | 'restored' | 'failed' | 'expired';
export type SyncTaskStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type SyncRunStatus = 'running' | 'interrupted' | 'succeeded' | 'partial' | 'failed' | 'empty';
export type SyncSource = 'BI' | 'BOSS' | '教学平台';
export type SyncCadence = '月度' | '周度' | '实时快照';
export interface SyncCategoryDef {
  key: string;
  label: string;
  source: SyncSource;
  cadence: SyncCadence;
  description: string;
}
export interface SyncTaskDto {
  id: number;
  seq: number;
  category: string;
  categoryLabel: string;
  source: SyncSource;
  cadence: SyncCadence;
  period: string;
  status: SyncTaskStatus;
  attempts: number;
  rows: number;
  message: string;
  checkpoint: unknown;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}
export interface SyncRunDto {
  id: number;
  mode: SyncRunMode;
  status: SyncRunStatus;
  params: Record<string, unknown>;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  backupStatus?: SyncBackupStatus;
  backedUpAt?: string | null;
  rolledBackAt?: string | null;
  backupRows?: number;
  backupTables?: Array<{ table: string; rows: number }>;
  counts: { total: number; succeeded: number; failed: number; skipped: number; pending: number; running: number };
  tasks: SyncTaskDto[];
}
export interface SyncFreshnessItem {
  category: string;
  categoryLabel: string;
  source: string;
  cadence: string;
  period: string;
  state: 'ok' | 'missing' | 'failed' | 'running';
  lastRunId: number | null;
  lastStatus: SyncTaskStatus | null;
  lastAttemptAt: string | null;
  lastSucceededAt: string | null;
  rows: number;
  message: string;
  /** 本周期没有同步记录时，本地目录里已有的历史数据行数与最近写入时间。 */
  localRows?: number;
  localLatest?: string | null;
}
export interface SyncFreshness {
  items: SyncFreshnessItem[];
  counts: { ok: number; missing: number; failed: number; running: number };
  missingCategories: string[];
  generatedAt: string;
}
export interface SyncCenterStatus {
  activeRunId: number | null;
  categories: SyncCategoryDef[];
  runs: SyncRunDto[];
  freshness?: SyncFreshness;
  generatedAt: string;
}
export interface SyncRunInput {
  mode?: SyncRunMode;
  categories?: string[];
  months?: string[];
  monthsBack?: number;
  weekStarts?: string[];
  weekCount?: number;
  /** overwrite 模式必须显式确认为 true */
  confirmOverwrite?: boolean;
}
export async function fetchSyncCenterStatus(limit = 5): Promise<SyncCenterStatus> {
  return api.get<SyncCenterStatus>('/operations/sync-center/status?limit=' + limit);
}
export async function startSyncCenterRun(input: SyncRunInput): Promise<{ run: SyncRunDto }> {
  return api.request<{ run: SyncRunDto }>('/operations/sync-center/runs', {
    method: 'POST',
    body: JSON.stringify(input),
    timeoutMs: 20_000,
  });
}
export async function retrySyncCenterRun(runId: number, includeSkipped = false): Promise<{ run: SyncRunDto }> {
  return api.request<{ run: SyncRunDto }>('/operations/sync-center/runs/' + runId + '/retry', {
    method: 'POST',
    body: JSON.stringify({ includeSkipped }),
    timeoutMs: 20_000,
  });
}

export async function rollbackSyncCenterRun(runId: number): Promise<{ run: SyncRunDto }> {
  return api.request<{ run: SyncRunDto }>('/operations/sync-center/runs/' + runId + '/rollback', {
    method: 'POST',
    body: JSON.stringify({}),
    timeoutMs: 30_000,
  });
}

export interface StartDataSyncOptions {
  month?: string;
  months?: number;
  steps?: DataSyncStepKey[];
  reason?: string;
}

export async function startFullDataSync(
  options: StartDataSyncOptions = {},
): Promise<{ started: boolean; job: DataSyncJob }> {
  // 这个接口只负责「开始」：五步跑完要几分钟，结果由 /data/status 轮询，不在请求里等
  return api.request<{ started: boolean; job: DataSyncJob }>('/operations/data/sync', {
    method: 'POST',
    body: JSON.stringify(options),
    timeoutMs: 20_000,
  });
}

export async function fetchDataHubStatus(month?: string | null): Promise<DataHubStatus> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  return api.get<DataHubStatus>('/operations/data/status' + query);
}

/** 经营窗口提醒：由服务端按今天和当前月算，只读本地快照。 */
export type OpportunityTone = 'urgent' | 'soon' | 'normal' | 'calm' | 'muted';
export interface OpportunityHint {
  key: 'weeklyPlan' | 'renewTwelveHour' | 'service3s' | 'monthEnd';
  title: string;
  eyebrow: string;
  value: number | null;
  unit: string;
  summary: string;
  detail: string;
  tone: OpportunityTone;
  view: 'weekly' | 'service3s' | null;
  to: string | null;
  actionLabel: string | null;
}
export interface OpsOpportunityBoard {
  today: string;
  month: string;
  hints: OpportunityHint[];
}

export async function fetchOpportunityWindows(): Promise<OpsOpportunityBoard> {
  const res = await api.get<{ board: OpsOpportunityBoard }>('/operations/opportunity-windows');
  return res.board;
}

/** 学管综合台账：学管汇总 → 学生 → 学生×科目，均来自本地快照。 */
export interface ManagerLedgerSubject {
  subject: string;
  remainingHours: number | null;
  statuses: string[];
  productTypes: string[];
  lastChangeDate: string | null;
  consumeHours: number;
}
export interface ManagerLedgerStudent {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  managerKey: string;
  managerNo: string | null;
  managerName: string | null;
  status: string;
  restHours: number | null;
  restHoursSource: 'register' | 'subject-sum' | 'none';
  subjectRestHours: number;
  unallocatedHours: number;
  subjectCount: number;
  consumeHours: number;
  consumeSubjectCount: number;
  subjects: ManagerLedgerSubject[];
}
export interface ManagerLedgerManager {
  managerKey: string;
  managerNo: string | null;
  managerName: string | null;
  students: number;
  inClassStudents: number;
  stopStudents: number;
  pendingStudents: number;
  unknownStatusStudents: number;
  subjectCount: number;
  pendingSubjects: number;
  restHours: number;
  subjectRestHours: number;
  unallocatedHours: number;
  consumeHours: number;
  consumeStudents: number;
  consumeSubjectCount: number;
  avgConsumeHours: number | null;
}
export interface ManagerLedgerTotals {
  students: number;
  registerStudents: number;
  balanceStudents: number;
  consumeStudents: number;
  subjectCount: number;
  balanceRows: number;
  consumeRows: number;
  pendingSubjects: number;
  restHours: number;
  subjectRestHours: number;
  unallocatedHours: number;
  consumeHours: number;
}
export interface ManagerLedger {
  reportId: number;
  month: string | null;
  snapshotAt: string | null;
  fetchedAt: string | null;
  managers: ManagerLedgerManager[];
  students: ManagerLedgerStudent[];
  totals: ManagerLedgerTotals;
  note: string;
}
export async function fetchManagerLedger(reportId?: number | null): Promise<ManagerLedger | null> {
  const query = reportId ? '?reportId=' + encodeURIComponent(String(reportId)) : '';
  const res = await api.get<{ ledger: ManagerLedger | null }>('/operations/manager-ledger' + query);
  return res.ledger;
}

/** 余额排课缺口：学管台账同一批次余额对照本周、下周排课；缺周时 status=waiting。 */
export interface BalanceGapSubject {
  subject: string;
  remainingHours: number;
  statuses: string[];
  productTypes: string[];
  lastSettledDate?: string | null;
  lastBalanceChangeDate?: string | null;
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
export async function fetchBalanceGapBoard(reportId?: number | null): Promise<BalanceGapBoard | null> {
  const query = reportId ? '?reportId=' + encodeURIComponent(String(reportId)) : '';
  const res = await api.get<{ board: BalanceGapBoard | null }>('/operations/balance-plan' + query);
  return res.board;
}
/** 月度产能预测：任务达成、部门现金流、科组/校区营收与课时同比。 */
export interface ForecastLine {
  key: string;
  label: string;
  amount: number;
  sharePct: number | null;
  lastYearAmount: number | null;
  yoyPct: number | null;
}
export interface DepartmentForecastLine extends ForecastLine {
  refundAmount: number;
  netAmount: number;
  classification: string;
}
export interface GroupForecastLine extends ForecastLine {
  hours: number | null;
  lastYearHours: number | null;
  hoursYoyPct: number | null;
}
export interface CampusForecastLine extends GroupForecastLine {
  hoursAsOf: string | null;
  lastYearHoursAsOf: string | null;
}
export interface AttendanceDaily {
  date: string;
  weekday: string;
  scheduledRows: number;
  scheduledHours: number;
  attendedRows: number;
  attendedHours: number;
  chargedRows: number;
  chargedHours: number;
}
export interface AttendanceWeek {
  weekStart: string;
  weekEnd: string;
  scheduledHours: number;
  scheduledToDateHours: number;
  attendedHours: number;
  chargedHours: number;
  chargedRows: number;
  attendanceConfirmPct: number | null;
  chargedOverScheduledPct: number | null;
  priorWeekChargedHours: number | null;
  days: AttendanceDaily[];
}
export interface AttendanceForecast {
  status: 'ok' | 'insufficient_window' | 'incomplete_duration';
  windowFrom: string;
  windowTo: string;
  observedDays: number;
  windowChargedHours: number;
  dailyAverageHours: number | null;
  cumulativeChargedHours: number;
  remainingDays: number;
  projectedMonthHours: number | null;
  targetHours: number | null;
  projectedCompletionPct: number | null;
  projectedGapHours: number | null;
  upcomingScheduledHours: number;
}
export type AttendancePendingState = 'pending_charge' | 'pending_manager_confirm' | 'pending_attendance';
export interface AttendancePendingRow {
  id: number;
  courseId: string | null;
  courseDate: string;
  courseTime: string | null;
  durationHours: number | null;
  studentId: string | null;
  studentName: string;
  subject: string;
  teacherName: string | null;
  managerName: string | null;
  attendStatus: string | null;
  teacherAttendAt: string | null;
  managerAuditAt: string | null;
  paidAt: string | null;
  state: AttendancePendingState;
}
export interface PersonalAttendanceBoard {
  month: string;
  snapshotDate: string;
  fetchedAt: string;
  asOf: string;
  rows: number;
  scheduledRows: number;
  scheduledHours: number;
  attendedRows: number;
  attendedHours: number;
  unchargedAttendedRows: number;
  unchargedAttendedHours: number;
  chargedRows: number;
  chargedHours: number;
  missingDurationRows: number;
  datesWithChargedHours: number;
  week: AttendanceWeek;
  forecast: AttendanceForecast;
  pending: AttendancePendingRow[];
  notes: string[];
}
export interface CapacityForecast {
  month: string;
  previousYearMonth: string;
  asOf: string;
  reportId: number | null;
  taskAchievement: {
    newAmount: number;
    renewAmount: number;
    achievement: number;
    refundAmount: number;
    netAmount: number;
    targetAmount: number | null;
    completionPct: number | null;
    targetSource: string;
    refundExcluded: true;
  };
  byDepartment: DepartmentForecastLine[];
  byGroup: GroupForecastLine[];
  byCampus: CampusForecastLine[];
  hoursForecast: {
    actualHours: number;
    targetHours: number | null;
    elapsedWorkingDays: number;
    totalWorkingDays: number;
    workingProgressPct: number | null;
    projectedHours: number | null;
    completionPct: number | null;
    projectedCompletionPct: number | null;
    gapHours: number | null;
    projectedGapHours: number | null;
    dataAsOf: string | null;
    progressAsOf: string;
    thisWeekStart: string;
    thisWeekPlanHours: number | null;
    nextWeekPlanHours: number | null;
    activePlanPairs: number | null;
    newPlanPairs: number | null;
  };
  /** 当前周逐日个性化考勤；未同步时为空，月报累计仍只用 hoursForecast。 */
  attendance?: PersonalAttendanceBoard | null;
  notes: string[];
}
export async function fetchPersonalAttendance(
  month?: string | null,
  asOf?: string | null,
): Promise<PersonalAttendanceBoard | null> {
  const params = new URLSearchParams();
  if (month) params.set('month', month);
  if (asOf) params.set('asOf', asOf);
  const query = params.toString();
  const res = await api.get<{ attendance: PersonalAttendanceBoard | null }>(
    '/operations/personal-attendance' + (query ? '?' + query : ''),
  );
  return res.attendance;
}
export async function fetchCapacityForecast(month?: string | null): Promise<CapacityForecast | null> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  const res = await api.get<{ forecast: CapacityForecast | null }>('/operations/capacity-forecast' + query);
  return res.forecast;
}
