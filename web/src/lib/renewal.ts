/**
 * 续费看板前端领域层。
 *
 * 设计原则与后端一致：**不重算业务指标**。
 * 用户在 Excel 里算好的数（预存率/续科率/激励差额/现金流…）直接展示，
 * 这里只做三件事：类型声明、展示格式化、颜色状态映射。
 *
 * 唯一需要前端复刻的业务细节是学生网格颜色 —— 那本来是 Excel 条件格式，
 * 后端解析时已按优先级算好 status 存库，这里只负责把 status 变回颜色。
 */

import { wan2 } from './money';

/** 学生网格颜色状态（与后端 parser.ts 的 GridStatus 对应） */
export type GridStatus = 'renewed' | 'prepaid' | 'stopped' | 'closed' | 'grade3' | 'normal';

/** 教师 × 学管 矩阵单元格 */
export interface MentorMatrixCell {
  teacherName: string;
  managerName: string;
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
  students: { name: string; status: string }[];
}

/** 教师 × 学管 矩阵 */
export interface MentorMatrix {
  teachers: string[];
  managers: string[];
  cells: MentorMatrixCell[];
  totalPrepaid: number;
  totalRenewed: number;
  totalStudents: number;
}

/**
 * 颜色取自用户在 Excel 里配的条件格式，保证「系统显示的色 = 表里看到的色」。
 * renewed=绿 00B050 / prepaid=紫 7030A0 / stopped=橙 FFC000 / closed=红 FF0000。
 * grade3 与 normal 原表未上色，这里用低对比度灰蓝/浅灰以示区分。
 */
export const GRID_STATUS_META: Record<GridStatus, { label: string; hex: string }> = {
  renewed: { label: '已续费', hex: '#00B050' },
  prepaid: { label: '已预存', hex: '#7030A0' },
  stopped: { label: '停课', hex: '#FFC000' },
  closed: { label: '结课', hex: '#FF0000' },
  grade3: { label: '高三', hex: '#8C9BB5' },
  normal: { label: '未标记', hex: '#EEF2F7' },
};

/** 汇总卡片的遍历顺序（normal 是底色，不进图例） */
export const GRID_STATUS_ORDER: GridStatus[] = ['renewed', 'prepaid', 'stopped', 'closed', 'grade3', 'normal'];

/** 颜色状态 → 图例项（含色块） */
export function gridLegend(): { status: GridStatus; label: string; hex: string }[] {
  return GRID_STATUS_ORDER.filter((s) => s !== 'normal').map((s) => ({
    status: s,
    label: GRID_STATUS_META[s].label,
    hex: GRID_STATUS_META[s].hex,
  }));
}

/** 4 个教师统计表 tab 的展示名（顺序即下拉顺序） */
export const TAB_LABELS: Record<string, string> = {
  incentive: '激励',
  stage: '学段',
  mentor: '学管',
  hours: '课时',
};

export const TAB_ORDER = ['incentive', 'stage', 'mentor', 'hours'] as const;

/** 后端批次列表行 */
export interface ReportSummary {
  reportId: number;
  fileName: string;
  fileSize: number;
  statMonth: string | null;
  centerName: string | null;
  rowCount: number | null;
  errorCount: number;
  status: string;
  uploadedAt: string;
  /** 该批次最近一次成功的 BI 实时同步时刻（UTC+8）；有它说明续科/续生明细比上传更新 */
  biSyncedAt?: string | null;
}

/** 教师统计行（4 个 tab 共用形状，extra 装 tab 特有拆分列） */
export interface TeacherStatRow {
  tab: string;
  /** 后端稳定行 ID；旧缓存/测试夹具可缺省并按行回退。 */
  teacherStatId?: number;
  teacherName: string | null;
  teacherNo: string | null;
  subjectGroup: string | null;
  baseCount: number | null;
  prepaidCount: number | null;
  prepaidRate: number | null;
  renewedCount: number | null;
  renewRate: number | null;
  incentiveGap: number | null;
  extra: Record<string, number | null>;
  studentCount: number;
  students: { name: string; status: string; slot: number }[];
}

/** 科组汇总 */
export interface GroupSummaryRow {
  subjectGroup: string;
  teacherCount: number;
  baseCount: number | null;
  prepaidCount: number | null;
  renewedCount: number | null;
  prepaidRate: number | null;
  renewRate: number | null;
  incentiveGap: number | null;
}

/** 看板唯一总览模型：所有分子、分母均来自同一份教师明细。 */
export interface RenewalOverview {
  sourceRows: number;
  baseCount: number | null;
  prepaidCount: number | null;
  nonGradPrepaidCount: number | null;
  renewedCount: number | null;
  incentiveGap: number | null;
  prepaidRate: number | null;
  renewRate: number | null;
}

function sumKnown<T>(rows: T[], pick: (row: T) => number | null | undefined): number | null {
  let total = 0;
  let found = false;
  for (const row of rows) {
    const value = pick(row);
    if (typeof value === 'number' && Number.isFinite(value)) {
      total += value;
      found = true;
    }
  }
  return found ? total : null;
}

function ratioPercent(numerator: number | null, denominator: number | null): number | null {
  return numerator !== null && denominator !== null && denominator > 0 ? (numerator / denominator) * 100 : null;
}

export function buildRenewalOverview(rows: TeacherStatRow[]): RenewalOverview {
  const baseCount = sumKnown(rows, (row) => row.baseCount);
  const prepaidCount = sumKnown(rows, (row) => row.prepaidCount);
  const renewedCount = sumKnown(rows, (row) => row.renewedCount);
  return {
    sourceRows: rows.length,
    baseCount,
    prepaidCount,
    nonGradPrepaidCount: sumKnown(rows, (row) => row.extra?.prepaid_nongrad),
    renewedCount,
    incentiveGap: sumKnown(rows, (row) => row.incentiveGap),
    prepaidRate: ratioPercent(prepaidCount, baseCount),
    renewRate: ratioPercent(renewedCount, baseCount),
  };
}

export type CashflowProductKey = 'one2one' | 'one2many' | 'small' | 'other';
export type ProductAmounts = Record<CashflowProductKey, number | null>;

/** 学管业绩行 */
export interface ManagerPerfRow {
  managerName: string;
  renew: {
    one2one: number | null;
    one2many: number | null;
    small: number | null;
    other: number | null;
    total: number | null;
  };
  newsign: {
    one2one: number | null;
    one2many: number | null;
    small: number | null;
    other: number | null;
    total: number | null;
  };
  renewedCount: number | null;
  tutoredCount: number | null;
  renewRate: number | null;
  taskAmount: number | null;
  importedTaskAmount?: number | null;
  productTargets?: ProductAmounts;
  productCashflow?: ProductAmounts & { total: number | null };
  cashflowTotal: number | null;
  completionRate: number | null;
  actualStudents: number | null;
  perStudent: number | null;
  avgOrder: number | null;
  gap80: number | null;
}

/** 续生漏斗行（按学管） */
export interface FunnelRow {
  managerName: string;
  students: number;
  classedLast1: number;
  classedLast2: number;
  renewed: number;
  renewRate: number | null;
}

/** 续生率名单行（每生一行，不聚合） */
export interface RateStudentRow {
  studentId: string | null;
  studentName: string;
  managerName: string;
  grade: string | null;
  courseProduct: string | null;
  enrollDays: number | null;
  classLast1: number;
  classLast2: number;
  renewed: boolean;
  /** 续费时间（源表文本，北京时间）；没填或旧批次没有该列为 null */
  renewTime?: string | null;
  sourceRow: number;
}

/** 风险学生行 */
export interface RiskStudentRow {
  studentKey: string;
  sourceRow: number;
  managerName: string | null;
  studentId: string | null;
  studentName: string;
  grade: string | null;
  enrollDays: number | null;
  coef: number | null;
  type: string | null;
  courseProduct: string | null;
  classLast1: number | null;
  classLast2: number | null;
}

/* ---------- 展示格式化 ---------- */

/**
 * 把后端读出来的率值格式化成百分比字符串。
 * 容错策略：Excel 公式 #DIV/0! 会被解析层当成空值传上来，
 * 此时显示 '—' 而不是 NaN%（后者会让表格读起来像坏数据）。
 */
export function pct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toFixed(digits) + '%';
}

/**
 * 钱数：单位「万」，两位小数（精确到百元）。
 * 学管业绩里的 taskAmount/cashflowTotal 是大数（百万级），直接列出来会把表格撑爆。
 * 两位小数不是装饰：目标和已收各抹一次，缺口能差出好几千；
 * 同一笔钱在续费看板与经营看板还得印成同一个样子。
 */
export function money(value: number | null | undefined): string {
  return wan2(value);
}

/** 兼容旧调用名：与 money() 同一实现，别在这里另写一份格式 */
export const money2 = money;

/** 整数人数：缺失显示 '—'，浮点残留四舍五入 */
export function count(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return String(Math.round(value));
}

/** 文件体积（字节 → 人类可读） */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

/** 汇总卡的「达成度」：0-100 用于进度条，钳到 [0,100] 避免渲染出溢出条 */
export function clampRatio(numerator: number | null, denominator: number | null): number {
  if (!denominator || denominator <= 0) return 0;
  if (!numerator || numerator < 0) return 0;
  return Math.min(100, Math.round((numerator / denominator) * 100));
}

/** 排名样式：前三名给底色（榜单场景），其余无底色 */
export function rankStyle(index: number): string {
  if (index === 0) return 'bg-amber-50 dark:bg-amber-900/30';
  if (index === 1) return 'bg-slate-50 dark:bg-slate-900/50';
  if (index === 2) return 'bg-sky-50/60';
  return '';
}

/** 空数据占位：本期缺失、下月开启 */
export const NOT_AVAILABLE_YET = '下月开启'; // "下月开启"

/** 统一矩阵单元格接口（续费看板的年级 × 剩余课时热力图在用） */
export interface MatrixCellData {
  rowKey: string;
  rowLabel: string;
  colKey: string;
  colLabel: string;
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
  students: { name: string; status: string }[];
}

/** 教师 × 年级 矩阵单元格 */
export interface TeacherGradeMatrixCell {
  teacherName: string;
  grade: string;
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
  students: { name: string; status: string }[];
}

/** 教师 × 年级 矩阵 */
export interface TeacherGradeMatrix {
  teachers: string[];
  grades: string[];
  cells: TeacherGradeMatrixCell[];
  totalPrepaid: number;
  totalRenewed: number;
  totalStudents: number;
}

/** 科组 × 年级 矩阵单元格 */
export interface GroupGradeMatrixCell {
  subjectGroup: string;
  grade: string;
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
  students: { name: string; status: string }[];
}

/** 科组 × 年级 矩阵 */
export interface GroupGradeMatrix {
  subjectGroups: string[];
  grades: string[];
  cells: GroupGradeMatrixCell[];
  totalPrepaid: number;
  totalRenewed: number;
  totalStudents: number;
}

/** 矩阵单元格学生明细 */
export interface CellDetailStudent {
  studentId: string | null;
  studentName: string;
  status: string;
  grade: string | null;
  enrollDays: number | null;
  courseProduct: string | null;
  classLast1: number | null;
  classLast2: number | null;
  coef: number | null;
  type: string | null;
  managerName: string | null;
  subjectGroup: string | null;
}

export interface CellDetailSummary {
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  stoppedCount: number;
  closedCount: number;
  grade3Count: number;
  normalCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
}

export interface CellDetailPage {
  rows: CellDetailStudent[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
  summary: CellDetailSummary;
}

/** 整体续费概览 */
export interface RateOverview {
  total: number;
  prepaidCount: number;
  expiredCount: number;
  renewedCount: number;
  lostCount: number;
  prepaidRate: number;
  expiredRate: number;
  renewedRate: number;
  lostRate: number;
  overall: {
    baseCount: number;
    prepaidCount: number;
    renewedCount: number;
    prepaidRate: number;
    renewRate: number;
  };
  /** 教师明细表自身合计（教师×科次口径，同一学生多科会重复计），与上面的学生口径分开命名 */
  teacherBaseCount: number;
  teacherPrepaidCount: number;
  teacherRenewedCount: number;
  byManager: Array<{
    managerName: string;
    baseCount: number;
    prepaidCount: number;
    renewedCount: number;
    prepaidRate: number;
    renewRate: number;
  }>;
  byGroup: Array<{
    subjectGroup: string;
    baseCount: number;
    prepaidCount: number;
    renewedCount: number;
    prepaidRate: number;
    renewRate: number;
  }>;
}

/** 定金券明细行（接口 DTO，与 server getDepositOverview 对应） */
export interface DepositCouponRow {
  id: number;
  employee: string | null;
  amount: number;
  createdAt: string | null;
  useStatus: string | null;
  useRefundAt: string | null;
  contractNo: string | null;
  payStatus: string | null;
  studentId: string | null;
  studentName: string | null;
  grade: string | null;
  intendedGrade: string | null;
  remark: string | null;
}

/** 定金券总览 */
/** 学管综合管理台账：一位学管一行，开会直接看这张表（学管只做续生率，不含续科率） */
export interface ManagerLedgerRow {
  manager: string;
  managerNo: string | null;
  /** 在册学生数（最新余额快照去重） */
  students: number;
  /** 剩余课时合计 */
  hours: number;
  renewStudents: number;
  renewed: number;
  notRenewed: number;
  /** 续生率，两位小数；没有续生率明细时为 null */
  renewRate: number | null;
  /** 未支付定金券待收金额（按学生当前学管均摊） */
  depositUnpaid: number;
  depositCoupons: number;
  perf: number | null;
  todos: number;
  picked: number;
  /** 未续学生（姓名·年级，最多 30 个） */
  notRenewedStudents: string[];
  /** 停课学生数与他们的剩余课时 */
  pausedStudents: number;
  pausedHours: number;
  /** 停课学生（姓名·年级 剩余课时，最多 30 个） */
  pausedStudentList: string[];
  /** 本月课消小时与有课消的学生数 */
  consumeHours: number;
  consumeStudents: number;
  /** 课时周转 = 本月课消 ÷ 剩余课时（%）；剩余为 0 或没有课消数据时 null */
  turnoverRate: number | null;
  /** 本月退费（个人业绩统计里的退费合同金额，取绝对值）；没有业绩表时 null */
  refund: number | null;
  refundContracts: number;
}

export interface ManagerLedgerTotals {
  students: number;
  hours: number;
  renewStudents: number;
  renewed: number;
  notRenewed: number;
  renewRate: number | null;
  depositUnpaid: number;
  depositCoupons: number;
  perf: number | null;
  todos: number;
  picked: number;
  pausedStudents: number;
  pausedHours: number;
  consumeHours: number;
  consumeStudents: number;
  turnoverRate: number | null;
  refund: number | null;
  refundContracts: number;
}

export interface ManagerLedgerMeta {
  snapshotDate: string | null;
  couponCount: number;
  couponAmount: number;
  perfSource: 'actual_perf' | 'manager_perf' | 'none';
  /** 本月课消取自哪个统计月份；没有课消数据时 null */
  consumeMonth: string | null;
  /** 本月退费取自哪个统计月份；没有业绩表时 null */
  refundMonth: string | null;
  /** 当前按哪个部门过滤（服务端按业绩人员部门归属筛选；全部 = 不过滤） */
  department?: string;
  notes: string[];
}

export interface ManagerLedger {
  rows: ManagerLedgerRow[];
  totals: ManagerLedgerTotals;
  meta: ManagerLedgerMeta;
}

/** 停课复课清单：一个停课科目一行 */
export interface PausedUnitRow {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  subject: string;
  group: string;
  productType: string | null;
  remainingHours: number;
  studentRemainingHours: number;
  studentStatus: string | null;
  pausedSource: 'subject' | 'student';
  stopStartDate: string | null;
  pausedDays: number | null;
  lastChargedDate: string | null;
  idleDays: number | null;
  lastPlanWeekStart: string | null;
  lastPlanHours: number | null;
  tier: 'high' | 'watch' | 'unknown';
  conflict: boolean;
}

export interface PausedStudents {
  rows: PausedUnitRow[];
  totals: {
    units: number;
    students: number;
    hours: number;
    withStopDate: number;
    over30Days: number;
    over30Hours: number;
  };
  meta: {
    snapshotDate: string | null;
    balanceSnapshot: string | null;
    stopEvents: number;
    lastChargedRows: number;
    registerPausedStudents: number;
    registerPausedHours: number;
    note: string;
  };
}

export interface DepositOverview {
  totalCoupons: number;
  totalAmount: number;
  paid: { count: number; amount: number };
  unpaid: { count: number; amount: number };
  cancelled: { count: number; amount: number };
  unused: { count: number; amount: number };
  used: { count: number; amount: number };
  linkedStudents: number;
  byIntendedGrade: Array<{ grade: string; count: number; amount: number }>;
  byPayStatus: Array<{ payStatus: string; count: number; amount: number }>;
  rows: DepositCouponRow[];
}

/** 续费全景总览（接口 DTO，与 server getPanoramaOverview 对应） */
export interface PanoramaOverview {
  plan: {
    amount: number;
    students: number;
    keci: number;
    keshi: number;
    byProduct: { oneToOne: number; oneToMany: number; classCourse: number };
    byManager: { manager: string; amount: number; students: number }[];
  };
  actual: {
    amount: number;
    contracts: number;
    byPerson: { person: string; amount: number; contracts: number }[];
  };
  /** 实际/计划；计划为 0 时 null */
  achievement: number | null;
  closeEvents: {
    total: number;
    closes: number;
    renewals: number;
    rate: number | null;
    byMonth: { month: string; closes: number; renewals: number }[];
    byManager: { manager: string; closes: number; renewals: number }[];
  };
  window: {
    activeStudents: number;
    subjectRows: number;
    buckets: { label: string; count: number }[];
  };
  consumption: {
    /** 已结算课次（真正发生并扣费） */
    totalSessions: number;
    /** 已结算课次的预排小时 */
    totalScheduled: number;
    /** 已结算课次的实扣小时 = 课耗 */
    totalActual: number;
    /** 未结算课次：只是排课，不算课耗 */
    totalUnsettled: number;
    /** 未结算课次的预排小时：只是排课，不算课耗 */
    totalUnsettledHours: number;
    /** 结算率 = 已结算课次 / 全部排课课次 */
    executionRate: number | null;
    /** 课耗率 = 实扣小时 / 已结算课次的预排小时 */
    hoursRate: number | null;
    byMonth: {
      month: string;
      sessions: number;
      scheduledHours: number;
      actualHours: number;
      unsettled: number;
      unsettledHours: number;
    }[];
    topTeachers: { teacher: string; sessions: number; actualHours: number }[];
  };
}

/** 续费窗口明细行（接口 DTO，与 server WindowRowDto 对应） */
export interface RenewalWindowRow {
  studentName: string;
  studentId: string | null;
  grade: string | null;
  school: string | null;
  subject: string | null;
  studentStatus: string | null;
  subjectStatus: string | null;
  /** 学管师；老批次（未补列前导入的）为 null */
  manager: string | null;
  managerNo: string | null;
  remainingHours: number;
  /** 学生总课时：在册快照的全科余额（含未分配合同）；老接口缺省 null */
  studentRemainingHours?: number | null;
  studentRemainingSource?: 'register' | 'subject-sum' | 'none';
  /** 学生总课时 − 最新科目余额快照各科合计；仅总课时有值时给出 */
  unallocatedHours?: number | null;
  pendingContractHours?: number | null;
  hasUnallocatedContract?: boolean;
  stopDate: string | null;
  /** 首次报读个性化日期（同月续生率明细按学生 ID 对齐）；老接口/夹具可能缺省 */
  firstEnrollDate?: string | null;
}

/** 续费窗口的数据来源：唯一的 BI 科目余额快照，或该批次尚无可用快照。Excel 在册科次已退役。 */
export interface RenewalWindowSource {
  kind: 'bi' | 'none';
  /** BI 余额快照日 YYYY-MM-DD；空数据为 null */
  snapshotDate: string | null;
  /** BI 快照落库时间；空数据为 null */
  fetchedAt: string | null;
}

/** 续科率表格（学生×科目）染色结论 */
export type SubjectColor = 'purple' | 'green' | 'none';

/**
 * 紫绿口径（用户 2026-12 定的唯一口径，与后端 resolveSubjectColor 同义）：
 *   紫 = 该学生该科目本月已续科（科目级事实，永远压过绿）
 *   绿 = 该科目未续，但该学生本月整体已续费
 *   无色 = 其余（含「未知」，未知不是「否」，不能染色）
 */
export const SUBJECT_COLOR_META: Record<SubjectColor, { label: string; hex: string }> = {
  purple: { label: '该科已续', hex: '#8b5cf6' },
  green: { label: '本科未续·整生已续', hex: '#16a34a' },
  none: { label: '未续', hex: '#CBD5E1' },
};

/**
 * 取染色元数据，缺字段时按「未续」处理。
 *
 * 接口正常总带 color / nameColor，但旧缓存或字段漂移时不值得整页白屏：比如早一版
 * SubjectRenewalRow 没有 nameColor，直接 `SUBJECT_COLOR_META[row.nameColor].hex`
 * 会抛 TypeError，React 整棵树卸载，用户看到的是空白看板而不是「这行没染色」。
 */
export function subjectColorMeta(color: SubjectColor | string | null | undefined): { label: string; hex: string } {
  return SUBJECT_COLOR_META[color as SubjectColor] ?? SUBJECT_COLOR_META.none;
}

/** 续科率表格行（接口 DTO，与 server SubjectRenewalDto 对应） */
export interface SubjectRenewalRow {
  studentId: string;
  studentName: string;
  teacher: string;
  teacherNo: string | null;
  manager: string | null;
  grade: string | null;
  subjectGroup: string | null;
  /** 校区：来自该账号当月已同步的逐节考勤；匹配不到时为空（显示成「未识别校区」） */
  campus?: string | null;
  subject: string | null;
  remainingHours: number | null;
  remainingSegment: string | null;
  lastMonthSubjectStatus: string | null;
  courseProduct: string | null;
  subjectRenewed: number | null;
  studentRenewed: number | null;
  renewProduct: string | null;
  renewHours: number | null;
  color: SubjectColor;
  /** 学生名用的颜色：紫压绿，跟人走 */
  nameColor: SubjectColor;
  matchedStudent: boolean;
  sourceRow: number;
}

/** 续科率总览（接口 DTO，与 server SubjectRenewalOverview 对应） */
export interface SubjectRenewalOverview {
  reportId: number;
  rows: SubjectRenewalRow[];
  summary: {
    /** 科次数：按 (学生 ID, 科目) 去重 */
    rows: number;
    /** 明细原始行数；比 rows 多出来的就是同科被 1对1 / 1对多 拆开的行 */
    rawRows?: number;
    students: number;
    multiSubjectStudents: number;
    purpleRows: number;
    purpleStudents: number;
    greenRows: number;
    greenStudents: number;
    noneRows: number;
    unknownRows: number;
    renewedStudents: number;
    matchedStudents: number;
  };
  bySubject: { subject: string; rows: number; purple: number; green: number; none: number }[];
  byCampus?: {
    campus: string;
    rows: number;
    purple: number;
    green: number;
    none: number;
    unknown: number;
    students: number;
    rate: number | null;
  }[];
  campusNote?: string;
}

/** 对账三档（与 server ReconTier 一致） */
export type ReconTier = 'strict' | 'explained' | 'pending';

export interface ReconLineDto {
  tier: ReconTier;
  label: string;
  amount: number;
  evidence: string[];
}

/** 待确认差额向下拆到学生级的一条原因（与 server ReconGapLine 一致） */
export interface ReconGapLine {
  /** extra_product 计划内学生多签了计划外产品；unplanned_student 计划表里没有这名学生；prepaid_transfer 预存转续费 */
  kind: 'extra_product' | 'unplanned_student' | 'prepaid_transfer';
  student: string;
  person: string;
  productType: string;
  amount: number;
  reason: string;
  /** 稳定行标识（成因|学生|产品|金额），核销状态按它持久化；旧接口夹具可缺省 */
  key?: string;
  /** open=待确认；explained=已人工核对。只作核销进度，不改金额口径 */
  noteStatus?: 'open' | 'explained';
  note?: string;
}

/** 预存转化面额规则：缺省 500 元，可按「账号 + 统计月」配置（与 server PrepaidRuleDto 一致） */
export interface PrepaidRuleDto {
  statMonth: string;
  faceAmount: number;
  defaultAmount: number;
  /** true = 本月还没单独配置，用的是缺省面额 */
  isDefault: boolean;
}

/** 业绩 ↔ 续课对账（接口 DTO，与 server RenewalReconDto 对应） */
export interface RenewalRecon {
  reportId: number;
  perfTotal: number;
  subjectRenewedHours: number;
  lines: ReconLineDto[];
  pending: number;
  /** 待确认差额的学生级拆解；核清后逐条销账，不整块摊 */
  gapBreakdown: ReconGapLine[];
  /** 仅由业绩表内部推出的差额（业绩 - 续费分配计划额），与 pending 同口径时互相校验 */
  pendingFromPerf: number;
  /** 已人工标为「已解释」的差额合计，只是核销进度，不回写 pending */
  gapExplainedAmount?: number;
  /** 尚未核销的差额合计 = pending - gapExplainedAmount */
  gapOpenAmount?: number;
  gapExplainedCount?: number;
  /** 本月生效的预存转化面额规则；旧接口夹具可缺省（缺省时不渲染规则配置） */
  prepaidRule?: PrepaidRuleDto;
  byProduct: { productType: string; amount: number; contracts: number }[];
  byPerson: { person: string; personNo: string | null; amount: number; contracts: number }[];
}

/**
 * 三档口径元信息。待确认档用暖灰而非红色：
 * 它是「还没有解释的差额」，不是「出错了」，红色会让学管以为业绩被扣。
 */
export const RECON_TIER_META: Record<ReconTier, { label: string; hint: string; className: string }> = {
  strict: { label: '业绩合计', hint: '网页导出的续费合同业绩，全额计入 KPI', className: 'bg-brand-500' },
  explained: { label: '可解释', hint: '上月预存转续费，不进续生率表属正常', className: 'bg-sky-500' },
  pending: { label: '待确认', hint: '尚无解释的差额，不进任何 KPI，等人工核对', className: 'bg-amber-500' },
};

/** 拆解原因档位元信息：三种成因分别给不同色，便于学管一眼看出该找谁 */
export const RECON_GAP_KIND_META: Record<ReconGapLine['kind'], { label: string; hint: string; className: string }> = {
  extra_product: {
    label: '计划外产品',
    hint: '学生有本次续费计划，但多签了小班/其他产品',
    className: 'bg-violet-500',
  },
  unplanned_student: {
    label: '无计划签约',
    hint: '续费分配表里没有这名学生，整笔都在计划外',
    className: 'bg-sky-500',
  },
  prepaid_transfer: {
    label: '预存转续费',
    hint: '上月预存本月转续费，不进续生率表属正常',
    className: 'bg-emerald-500',
  },
};

/** 计划 vs 实际一行（续费分配 sheet ↔ 个人业绩统计 sheet，按学管姓名聚合） */
export interface PlanVsActualRow {
  manager: string;
  planAmount: number;
  planStudents: number;
  planKeci: number;
  planHours: number;
  actualAmount: number;
  actualContracts: number;
  /** 实际 - 计划，正为超额、负为缺口 */
  gap: number;
  /** 达成率 0–100；计划为 0 时为 null，不编造数值 */
  rate: number | null;
}

export interface PlanVsActualOverview {
  reportId: number;
  rows: PlanVsActualRow[];
  totals: {
    planAmount: number;
    planStudents: number;
    planKeci: number;
    planHours: number;
    actualAmount: number;
    actualContracts: number;
    gap: number;
    rate: number | null;
  };
  /** 分配了但业绩里没签到的金额 */
  unclaimedPlanAmount: number;
  /** 业绩里有但计划没分配的金额 */
  unplannedActualAmount: number;
}

/** 退费时间趋势：一个学管 / 产品在近几个月的走势（接口 DTO） */
export interface RenewalRefundTrendPoint {
  month: string;
  gross: number;
  refund: number;
  refundRate: number | null;
  contracts: number;
}

export interface RenewalRefundTrendSeries {
  key: string;
  totalRefund: number;
  points: RenewalRefundTrendPoint[];
}

export interface RenewalRefundTrend {
  months: string[];
  totals: RenewalRefundTrendPoint[];
  byManager: RenewalRefundTrendSeries[];
  byProduct: RenewalRefundTrendSeries[];
  centerName: string | null;
}

/** 退费趋势按月下钻的一行：refundAmount 已取绝对值（正数）；totalAmount 是扣退费后的合同净额 */
export interface RenewalRefundContractRow {
  person: string;
  personNo: string | null;
  student: string;
  grade: string | null;
  contractType: string | null;
  productType: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  totalAmount: number;
  signStaff: string | null;
}

/** 某个月的退费合同明细（接口 DTO）：summary 与趋势图那个月的点同一个算法 */
export interface RenewalRefundMonthDetail {
  month: string;
  centerName: string | null;
  rows: RenewalRefundContractRow[];
  summary: {
    /** 列表里的退费合同份数 */
    refundContracts: number;
    /** 当月全部业绩合同份数（含没退费的），对应趋势点的 contracts */
    monthContracts: number;
    refundTotal: number;
    grossTotal: number;
    refundRate: number | null;
  };
}

/** 科目周转：本月课消 ÷ 该科剩余课时 */
export interface SubjectTurnoverRow {
  subject: string;
  group: string;
  students: number;
  remainingHours: number;
  pausedHours: number;
  consumeHours: number;
  consumeStudents: number;
  turnoverRate: number | null;
}

export interface SubjectTurnover {
  rows: SubjectTurnoverRow[];
  totals: {
    students: number;
    remainingHours: number;
    pausedHours: number;
    consumeHours: number;
    consumeStudents: number;
    turnoverRate: number | null;
  };
  meta: { snapshotDate: string | null; consumeMonth: string | null; note: string };
}
