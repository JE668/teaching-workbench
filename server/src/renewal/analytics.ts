import { renewalDb, SQL_NOW } from './db.js';
import { resolveSubjectColor } from './parser.js';
import type { ManagerProductTargets } from './managerTargetService.js';
import { normalizeStatus, countByStatus } from '../shared/statusDictionary.js';
import { perfContractKey } from './perfContract.js';
import { DEPARTMENT_NAMES, departmentOf, loadManualDepartments, type DepartmentContext } from './personDepartment.js';
import { getPrepaidRule, PREPAID_TRANSFER_PRODUCT, type PrepaidRuleDto } from './prepaidRule.js';
import { getOpsDailyIncome, type OpsDailyIncomePoint } from '../operations/opsDailyIncome.js';

/**
 * 续费看板指标聚合。
 *
 * 原则：**不重算业务指标**。用户在 Excel 里已经算好的数（预存率/续科率/激励差额/续生率…）
 * 直接按 teacher_stats / manager_perf 的列读出来展示。
 * 这里只做「读 + 分组 + 排序」，不做任何业务口径换算。
 * 唯二例外：
 *   - 科组对比：把教师按科组归并（这是展示需求，不是新业务口径）
 *   - 漏斗/风险清单：直接数 grid_students 的 status 分布（状态是解析时复刻条件格式算好的）
 */

/** 教师统计行（4 个 tab 共用形状，extra 装 tab 特有拆分列） */
export interface TeacherStatDto {
  tab: string;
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
}

/** 学生网格行；身份字段为可选新增字段，原有 name/status/slot 保持不变。 */
export interface AnalyticsStudentDto {
  name: string;
  status: string;
  studentId?: string | null;
  identityKey?: string;
  ambiguous?: boolean;
}

/** 教师统计明细（含每个学生及其颜色状态） */
export interface TeacherStatFull extends TeacherStatDto {
  /** 稳定行身份：同名教师的学生明细与展开状态不能共用姓名键。 */
  teacherStatId: number;
  students: (AnalyticsStudentDto & { slot: number })[];
}

/** 科组汇总（把教师按科组归并，用于科组对比柱状图） */
export interface GroupSummary {
  subjectGroup: string;
  teacherCount: number;
  baseCount: number;
  prepaidCount: number;
  renewedCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
  incentiveGap: number;
}

/** 学管业绩行 */
export interface ManagerPerfDto {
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
  /** 有效总任务：人工覆盖优先，否则沿用 Excel。 */
  taskAmount: number | null;
  /** Excel 导入的总任务原值，不随人工覆盖变化。 */
  importedTaskAmount: number | null;
  /** 与早期任务编辑契约兼容的同义字段。 */
  importedTargetAmount: number | null;
  productTargets: ManagerProductTargets;
  /** 四产品分别为续费+新签；total 始终取 Excel 的真实现金流合计。 */
  productCashflow: ManagerProductTargets & { total: number | null };
  cashflowTotal: number | null;
  completionRate: number | null;
  actualStudents: number | null;
  perStudent: number | null;
  avgOrder: number | null;
  gap80: number | null;
}

/** 续生漏斗（按学管） */
export interface FunnelDto {
  managerName: string;
  students: number;
  classedLast1: number;
  classedLast2: number;
  renewed: number;
  renewRate: number | null;
}

/** 风险学生（未续费且近期无课消） */
export interface RiskStudentPage {
  rows: RiskStudentDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
}

export interface RiskStudentDto {
  managerName: string | null;
  studentId: string | null;
  /** 跟进记录稳定键：优先学生编号，否则使用当前批次的源行号。 */
  studentKey: string;
  sourceRow: number;
  studentName: string;
  grade: string | null;
  enrollDays: number | null;
  coef: number | null;
  type: string | null;
  courseProduct: string | null;
  classLast1: number | null;
  classLast2: number | null;
}

/** 教师 × 学管 矩阵单元格 */
export interface MentorMatrixCell {
  teacherName: string;
  managerName: string;
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
  students: AnalyticsStudentDto[];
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

/** 教师 × 年级 矩阵单元格 */
export interface TeacherGradeMatrixCell {
  teacherName: string;
  grade: string;
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
  students: AnalyticsStudentDto[];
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
  students: AnalyticsStudentDto[];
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

/** 整体续费概览（预交/到期/续费/流失率） */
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
  /** 教师明细表自身的人数合计（科次口径，同一学生多科会重复计），与前四组学生口径分开命名 */
  teacherBaseCount: number;
  teacherPrepaidCount: number;
  teacherRenewedCount: number;
}

/** 多期对比：单期指标快照 */
export interface PeriodSnapshot {
  reportId: number;
  statMonth: string | null;
  centerName: string | null;
  uploadedAt: string;
  totalStudents: number;
  prepaidCount: number;
  expiredCount: number;
  renewedCount: number;
  lostCount: number;
  prepaidRate: number;
  expiredRate: number;
  renewedRate: number;
  lostRate: number;
  overallPrepaidRate: number;
  overallRenewRate: number;
  /** 教师明细行数（科次口径的教师行数，不是去重后的教师人数） */
  teacherCount: number;
  /** 教师明细的激励差额合计，缺数据为 null */
  incentiveGap: number | null;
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

/** 多期对比响应 */
export interface MultiPeriodComparison {
  periods: PeriodSnapshot[];
  trends: {
    totalStudents: number[];
    prepaidRate: number[];
    renewedRate: number[];
    lostRate: number[];
  };
}

/** 多期对比查询参数 */
export interface MultiPeriodQuery {
  userId: number;
  centerName?: string;
  limit?: number;
  months?: string[]; // 指定月份，如 ['2026-09', '2026-10', '2026-11']
  /** 统计表类型，默认 mentor。趋势必须与当前看板 tab 一致，否则各 tab 数字互相串。 */
  tab?: string;
}

export const TABS = new Set(['incentive', 'stage', 'mentor', 'hours']);

function assertTab(tab: string): string {
  if (!TABS.has(tab)) throw new Error('未知的统计表 tab: ' + tab);
  return tab;
}

/**
 * Legacy 兼容：为没有 teacher_stat_id 的旧报表按 source_row 关联学生。
 * 仅用于早期上传的数据（v2026.10 之前），新数据流以 teacher_stat_id 为准。
 * 后续可在迁移完成后移除此函数。
 */
function attachLegacyStudents(teacherRows: any[], studentRows: any[]): Map<number, TeacherStatFull['students']> {
  const legacyStudentsBySourceRow = new Map<number, TeacherStatFull['students']>();
  for (const row of studentRows) {
    if (row.teacher_stat_id !== null && row.teacher_stat_id !== undefined) continue;
    const key = row.source_row as number | null;
    if (key === null || key === undefined) continue;
    const student = {
      name: row.student_name,
      status: row.status,
      slot: row.slot_index,
      studentId: row.student_id ?? null,
      identityKey: `grid:${row.id}`,
    };
    const bucket = legacyStudentsBySourceRow.get(key) ?? [];
    bucket.push(student);
    legacyStudentsBySourceRow.set(key, bucket);
  }
  return legacyStudentsBySourceRow;
}

/** 教师统计明细（含学生网格），tab 必填 */
export function getTeacherStats(reportId: number, tab: string): TeacherStatFull[] {
  assertTab(tab);
  const rows = renewalDb
    .prepare(
      `
    SELECT ts.id, ts.source_row, ts.teacher_name, ts.teacher_no, ts.subject_group,
           ts.base_count, ts.prepaid_count, ts.prepaid_rate,
           ts.renewed_count, ts.renew_rate, ts.incentive_gap,
           ts.extra_json, ts.student_count
    FROM teacher_stats ts
    WHERE ts.report_id = ? AND ts.tab = ?
    ORDER BY ts.sort_order
  `,
    )
    .all(reportId, tab) as any[];

  // 一次读取整 tab，避免教师逐行查询；姓名只用于展示，不参与关联。
  const studentRows = renewalDb
    .prepare(
      `
    SELECT id, teacher_stat_id, source_row, student_id, student_name, status, slot_index
    FROM grid_students
    WHERE report_id = ? AND tab = ?
    ORDER BY slot_index, id
  `,
    )
    .all(reportId, tab) as any[];

  const studentsByStatId = new Map<number, TeacherStatFull['students']>();
  const legacyStudentsBySourceRow = attachLegacyStudents(rows, studentRows);

  for (const row of studentRows) {
    if (row.teacher_stat_id === null || row.teacher_stat_id === undefined) continue;
    const student = {
      name: row.student_name,
      status: row.status,
      slot: row.slot_index,
      studentId: row.student_id ?? null,
      identityKey: `grid:${row.id}`,
    };
    const key = row.teacher_stat_id as number;
    const bucket = studentsByStatId.get(key) ?? [];
    bucket.push(student);
    studentsByStatId.set(key, bucket);
  }

  return rows.map((r) => {
    // 新数据只认 teacher_stat_id；legacy 空值才回退到同一 report/tab 下的 source_row。
    const students =
      studentsByStatId.get(r.id) ??
      (r.source_row !== null && r.source_row !== undefined ? legacyStudentsBySourceRow.get(r.source_row) : undefined) ??
      [];
    return {
      tab,
      teacherStatId: r.id,
      teacherName: r.teacher_name,
      teacherNo: r.teacher_no,
      subjectGroup: r.subject_group,
      baseCount: r.base_count,
      prepaidCount: r.prepaid_count,
      prepaidRate: r.prepaid_rate,
      renewedCount: r.renewed_count,
      renewRate: r.renew_rate,
      incentiveGap: r.incentive_gap,
      extra: r.extra_json ? JSON.parse(r.extra_json) : {},
      studentCount: r.student_count ?? 0,
      students,
    };
  });
}

/** 科组对比（把教师按科组归并） */
export function getGroupComparison(reportId: number, tab: string): GroupSummary[] {
  assertTab(tab);
  const rows = renewalDb
    .prepare(
      `
    SELECT subject_group,
           COUNT(*) AS teacher_count,
           COALESCE(SUM(base_count), 0) AS base_count,
           COALESCE(SUM(prepaid_count), 0) AS prepaid_count,
           COALESCE(SUM(renewed_count), 0) AS renewed_count,
           COALESCE(SUM(prepaid_count), 0) * 100.0 / NULLIF(COALESCE(SUM(base_count), 0), 0) AS prepaid_rate,
           COALESCE(SUM(renewed_count), 0) * 100.0 / NULLIF(COALESCE(SUM(base_count), 0), 0) AS renew_rate,
           COALESCE(SUM(incentive_gap), 0) AS incentive_gap
    FROM teacher_stats
    WHERE report_id = ? AND tab = ?
    GROUP BY subject_group
    ORDER BY base_count DESC
  `,
    )
    .all(reportId, tab) as any[];

  return rows.map((r) => ({
    subjectGroup: r.subject_group ?? '未知科组',
    teacherCount: r.teacher_count,
    baseCount: r.base_count,
    prepaidCount: r.prepaid_count,
    renewedCount: r.renewed_count,
    prepaidRate: r.prepaid_rate ?? null,
    renewRate: r.renew_rate ?? null,
    incentiveGap: r.incentive_gap,
  }));
}

/** 学管业绩（含人工覆盖的任务合并视图） */
export function getManagerPerf(reportId: number, userId: number): ManagerPerfDto[] {
  const rows = renewalDb
    .prepare(
      `
    SELECT mp.*,
           COALESCE(rmt.target_amount, mp.task_amount) AS effective_task_amount,
           rmt.one2one_target, rmt.one2many_target, rmt.small_target, rmt.other_target,
           rmt.created_at AS target_created_at, rmt.updated_at AS target_updated_at
    FROM manager_perf mp
    LEFT JOIN renewal_manager_target rmt
      ON rmt.report_id = mp.report_id AND rmt.user_id = ? AND rmt.manager_name = mp.manager_name
    WHERE mp.report_id = ?
    ORDER BY COALESCE(mp.source_row, 2147483647), mp.id
  `,
    )
    .all(userId, reportId) as any[];

  return rows.map((r) => {
    const importedTaskAmount = r.task_amount ?? null;
    const effectiveTaskAmount = r.effective_task_amount ?? r.task_amount ?? null;
    const importedTargetAmount = importedTaskAmount; // 兼容旧字段
    const productTargets: ManagerProductTargets = {
      one2one: r.one2one_target ?? null,
      one2many: r.one2many_target ?? null,
      small: r.small_target ?? null,
      other: r.other_target ?? null,
    };
    const hasProductData =
      (r.renew_1v1 ?? 0) +
        (r.renew_1vN ?? 0) +
        (r.renew_small ?? 0) +
        (r.renew_other ?? 0) +
        (r.newsign_1v1 ?? 0) +
        (r.newsign_1vN ?? 0) +
        (r.newsign_small ?? 0) +
        (r.newsign_other ?? 0) >
      0;
    const productCashflow = {
      one2one: hasProductData ? (r.renew_1v1 ?? 0) + (r.newsign_1v1 ?? 0) : null,
      one2many: hasProductData ? (r.renew_1vN ?? 0) + (r.newsign_1vN ?? 0) : null,
      small: hasProductData ? (r.renew_small ?? 0) + (r.newsign_small ?? 0) : null,
      other: hasProductData ? (r.renew_other ?? 0) + (r.newsign_other ?? 0) : null,
      total: r.cashflow_total ?? 0,
    };
    return {
      managerName: r.manager_name,
      renew: {
        one2one: r.renew_1v1,
        one2many: r.renew_1vN,
        small: r.renew_small,
        other: r.renew_other,
        total: r.renew_total,
      },
      newsign: {
        one2one: r.newsign_1v1,
        one2many: r.newsign_1vN,
        small: r.newsign_small,
        other: r.newsign_other,
        total: r.newsign_total,
      },
      renewedCount: r.renewed_count,
      tutoredCount: r.tutored_count,
      renewRate: r.renew_rate,
      taskAmount: effectiveTaskAmount,
      importedTaskAmount,
      importedTargetAmount,
      productTargets,
      productCashflow,
      cashflowTotal: r.cashflow_total,
      completionRate: (() => {
        const taskAmt = r.effective_task_amount ?? r.task_amount ?? null;
        const cashAmt = r.cashflow_total ?? 0;
        // If effective task amount is 0 (explicitly cleared), return null
        if (taskAmt === 0) return null;
        return taskAmt && taskAmt > 0 && cashAmt > 0
          ? Math.round((cashAmt / taskAmt) * 10000) / 100
          : (r.completion_rate ?? null);
      })(),
      actualStudents: r.actual_students,
      perStudent: r.per_student,
      avgOrder: r.avg_order,
      gap80: (() => {
        const taskAmt = r.effective_task_amount ?? r.task_amount ?? null;
        const cashAmt = r.cashflow_total ?? 0;
        return taskAmt && taskAmt > 0 ? Math.round((taskAmt * 0.8 - cashAmt) * 100) / 100 : (r.gap_80 ?? null);
      })(),
    };
  });
}

/**
 * 学生粒度事实的来源切换。
 *
 * Excel 导入会同时写两张表：student_funnel（人工总表）与 renewal_student_detail
 * （系统导出明细）；BI 同步只写后者。两者口径冲突时以「系统导出的那一刻真值」为准，
 * 所以只要该报告有系统明细，就优先用它 —— 否则 BI 同步完成后，看板数字会因为
 * 仍在读人工总表而不动，看起来像同步没生效。
 */
function prefersStudentDetail(reportId: number): boolean {
  const hit = renewalDb
    .prepare('SELECT 1 AS ok FROM renewal_student_detail WHERE report_id = ? LIMIT 1')
    .get(reportId) as { ok?: number } | undefined;
  return !!hit;
}

function toRateStudent(r: any): RateStudentDto {
  return {
    studentId: r.student_id ?? null,
    studentName: String(r.student_name ?? ''),
    managerName: String(r.manager_name ?? '未分配'),
    grade: r.grade ?? null,
    courseProduct: r.course_product ?? null,
    enrollDays: r.enroll_days === null ? null : Number(r.enroll_days),
    classLast1: Number(r.class_last1) || 0,
    classLast2: Number(r.class_last2) || 0,
    renewed: Number(r.renewed) === 1,
    renewTime: r.renew_time === null || r.renew_time === undefined ? null : String(r.renew_time).trim() || null,
    sourceRow: Number(r.source_row) || 0,
  };
}

/** 续生漏斗（按学管聚合） */
export function getFunnel(reportId: number): FunnelDto[] {
  const rows = (
    prefersStudentDetail(reportId)
      ? renewalDb
          .prepare(
            `
        SELECT COALESCE(manager, '未分配') AS manager_name, COUNT(*) AS students,
               SUM(COALESCE(class_last1, 0)) AS classed_last1,
               SUM(COALESCE(class_last2, 0)) AS classed_last2,
               SUM(COALESCE(renewed, 0)) AS renewed
        FROM renewal_student_detail
        WHERE report_id = ?
        GROUP BY COALESCE(manager, '未分配')
        ORDER BY MIN(COALESCE(source_row, 2147483647)), MIN(id)
      `,
          )
          .all(reportId)
      : renewalDb
          .prepare(
            `
        SELECT manager_name, COUNT(*) AS students,
               SUM(COALESCE(class_last1, 0)) AS classed_last1,
               SUM(COALESCE(class_last2, 0)) AS classed_last2,
               SUM(COALESCE(renewed, 0)) AS renewed
        FROM student_funnel
        WHERE report_id = ?
        GROUP BY manager_name
        ORDER BY COALESCE(source_row, 2147483647), id
      `,
          )
          .all(reportId)
  ) as any[];

  return rows.map((r) => ({
    managerName: r.manager_name,
    students: r.students,
    classedLast1: r.classed_last1,
    classedLast2: r.classed_last2,
    renewed: r.renewed,
    renewRate: r.students > 0 ? (r.renewed / r.students) * 100 : null,
  }));
}

/**
 * 续生率名单：一名学生一行，不做聚合。
 * 聚合后的 FunnelDto 只能看学管维度，无法回答「谁没续」，所以名单单独给。
 */
export interface RateStudentDto {
  studentId: string | null;
  studentName: string;
  managerName: string;
  grade: string | null;
  courseProduct: string | null;
  enrollDays: number | null;
  classLast1: number;
  classLast2: number;
  renewed: boolean;
  /** 续费时间（北京时间，源表文本 YYYY-MM-DD HH:MM:SS）；未续费或未填为 null。逐日续生矩阵按它归日 */
  renewTime: string | null;
  sourceRow: number;
}

export function getRateStudents(reportId: number): RateStudentDto[] {
  if (prefersStudentDetail(reportId)) {
    const rows = renewalDb
      .prepare(
        `
      SELECT student_id, student_name, COALESCE(manager, '未分配') AS manager_name, grade,
             course_product, enroll_days,
             COALESCE(class_last1, 0) AS class_last1, COALESCE(class_last2, 0) AS class_last2,
             COALESCE(renewed, 0) AS renewed, renew_time, source_row
      FROM renewal_student_detail WHERE report_id = ?
      ORDER BY COALESCE(renewed, 0) DESC, COALESCE(class_last1, 0) ASC, student_name ASC
    `,
      )
      .all(reportId) as any[];
    return rows.map(toRateStudent);
  }

  const rows = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, manager_name, grade, course_product, enroll_days,
           COALESCE(class_last1, 0) AS class_last1, COALESCE(class_last2, 0) AS class_last2,
           COALESCE(renewed, 0) AS renewed, NULL AS renew_time, source_row
    FROM student_funnel WHERE report_id = ?
    ORDER BY COALESCE(renewed, 0) DESC, COALESCE(class_last1, 0) ASC, student_name ASC
  `,
    )
    .all(reportId) as any[];
  return rows.map(toRateStudent);
}

/** 风险学生分页（未续费且近期无课消） */
export function getRiskStudentsPage(reportId: number, page: number, pageSize: number): RiskStudentPage {
  // 与 getRateStudents 同源：有系统明细就用明细，BI 同步后风险名单才跟着更新
  const source = prefersStudentDetail(reportId)
    ? { table: 'renewal_student_detail', manager: "COALESCE(manager, '未分配')" }
    : { table: 'student_funnel', manager: 'manager_name' };

  const total = renewalDb
    .prepare(`SELECT COUNT(*) AS cnt FROM ${source.table} WHERE report_id = ? AND renewed = 0 AND class_last1 = 0`)
    .get(reportId) as { cnt: number };
  const totalCount = total.cnt;
  const totalPages = Math.ceil(totalCount / pageSize);
  const offset = (page - 1) * pageSize;

  const rows = renewalDb
    .prepare(
      `
    SELECT ${source.manager} AS manager_name, student_id, student_name, source_row,
           grade, enroll_days, coef, type, course_product,
           class_last1, class_last2
    FROM ${source.table}
    WHERE report_id = ? AND renewed = 0 AND class_last1 = 0
    ORDER BY COALESCE(source_row, 2147483647), id
    LIMIT ? OFFSET ?
  `,
    )
    .all(reportId, pageSize, offset) as any[];

  return {
    rows: rows.map((r) => ({
      managerName: r.manager_name,
      studentId: r.student_id,
      studentKey: r.student_id ?? `source_row:${r.source_row}`,
      sourceRow: r.source_row,
      studentName: r.student_name,
      grade: r.grade,
      enrollDays: r.enroll_days,
      coef: r.coef,
      type: r.type,
      courseProduct: r.course_product,
      classLast1: r.class_last1,
      classLast2: r.class_last2,
    })),
    total: totalCount,
    page,
    pageSize,
    totalPages,
    hasMore: page < totalPages,
  };
}
/** 获取所有风险学生（不分页，用于简单场景） */
export function getRiskStudents(reportId: number): RiskStudentPage['rows'] {
  const page = getRiskStudentsPage(reportId, 1, 10000);
  return page.rows;
}

/** 加载 mentor 网格学生（含学管、年级、科组）用于矩阵与概览 */
interface MentorStudent {
  teacherName: string;
  managerName: string;
  subjectGroup: string;
  grade: string | null;
  status: string;
  studentId: string | null;
  studentName: string | null;
  sourceRow: number;
  slotIndex: number;
  ambiguous?: boolean;
}
function loadMentorStudents(reportId: number): MentorStudent[] {
  // First, get all grid students for mentor tab
  const gridRows = renewalDb
    .prepare(
      `
    SELECT gs.teacher_name, gs.student_name, gs.status, gs.student_id, gs.source_row,
           gs.teacher_stat_id, gs.slot_index
    FROM grid_students gs
    WHERE gs.report_id = ? AND gs.tab = 'mentor'
    ORDER BY gs.slot_index, gs.id
  `,
    )
    .all(reportId) as any[];

  // Get all funnel students for this report
  const funnelRows = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, manager_name, grade, source_row
    FROM student_funnel
    WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];

  // Get teacher_stats for subject_group
  const teacherStats = new Map<number, { subject_group: string }>();
  for (const ts of renewalDb
    .prepare('SELECT id, subject_group FROM teacher_stats WHERE report_id = ?')
    .all(reportId) as any[]) {
    teacherStats.set(ts.id, { subject_group: ts.subject_group });
  }

  // Build lookup maps for funnel students - deduplicate by (student_id, manager_name, grade)
  // This handles legacy Excel import duplicates
  const funnelByStudentId = new Map<string, any[]>();
  const funnelByName = new Map<string, any[]>();
  const funnelNamesWithStudentId = new Set<string>();

  // Track unique combinations to deduplicate
  const seenFunnelKeys = new Set<string>();
  for (const f of funnelRows) {
    const key = `${f.student_id || ''}|${f.manager_name}|${f.grade}`;
    if (seenFunnelKeys.has(key)) continue;
    seenFunnelKeys.add(key);

    if (f.student_id) {
      const arr = funnelByStudentId.get(f.student_id) || [];
      arr.push(f);
      funnelByStudentId.set(f.student_id, arr);
      funnelNamesWithStudentId.add(f.student_name);
    }
    const nameArr = funnelByName.get(f.student_name) || [];
    nameArr.push(f);
    funnelByName.set(f.student_name, nameArr);
  }

  // Count grid students by (name, source_row) for ambiguity detection
  // Same name + same source_row = same student entry (legacy duplicate)
  // Same name + different source_row = different students
  const gridNameSourceCount = new Map<string, number>();
  for (const gs of gridRows) {
    const key = `${gs.student_name}|${gs.source_row}`;
    gridNameSourceCount.set(key, (gridNameSourceCount.get(key) || 0) + 1);
  }

  // Also count by name only for fallback matching
  const gridNameCount = new Map<string, number>();
  for (const gs of gridRows) {
    gridNameCount.set(gs.student_name, (gridNameCount.get(gs.student_name) || 0) + 1);
  }

  // Match grid students to funnel students
  return gridRows.map((gs) => {
    let managerName = '未分配学管';
    let grade: string | null = null;
    let ambiguous = false;
    let matchedStudentId: string | null = gs.student_id;

    // Try exact student_id match first
    if (gs.student_id) {
      const matches = funnelByStudentId.get(gs.student_id);
      if (matches && matches.length > 0) {
        // After deduplication, if still multiple matches with different managers/grades -> ambiguous
        if (matches.length > 1) {
          ambiguous = true;
          managerName = '未分配学管';
        } else {
          // Single match - check if student_name also matches
          const match = matches[0];
          if (match.student_name !== gs.student_name) {
            // student_id matches but name doesn't - ambiguous
            ambiguous = true;
            managerName = '未分配学管';
          } else {
            managerName = match.manager_name && match.manager_name.trim() ? match.manager_name : '未分配学管';
            grade = match.grade && match.grade.trim() ? match.grade : '未分配年级';
          }
        }
      } else {
        // Grid has student_id but no match in funnel by ID
        // Check if funnel has this name with null student_id (legacy data)
        // If so, and name is unique, we can match by name
        const nameMatches = funnelByName.get(gs.student_name);
        const funnelHasStudentIdForName = funnelNamesWithStudentId.has(gs.student_name);

        if (nameMatches && nameMatches.length > 0 && !funnelHasStudentIdForName) {
          // Funnel has this name but no student_id for it - can try name match
          if (nameMatches.length > 1 || (gridNameCount.get(gs.student_name) || 0) > 1) {
            ambiguous = true;
            managerName = '未分配学管';
          } else {
            const match = nameMatches[0];
            managerName = match.manager_name && match.manager_name.trim() ? match.manager_name : '未分配学管';
            grade = match.grade && match.grade.trim() ? match.grade : '未分配年级';
            matchedStudentId = match.student_id ?? gs.student_id;
          }
        } else {
          // Funnel has a different student_id for this name, or no match at all
          ambiguous = true;
          managerName = '未分配学管';
        }
      }
    }

    // Fallback: match by student_name ONLY if grid has NO student_id
    if (managerName === '未分配学管' && !ambiguous && !gs.student_id) {
      const nameMatches = funnelByName.get(gs.student_name);
      if (nameMatches && nameMatches.length > 0) {
        // Check for ambiguity: multiple funnel students with same name, or multiple grid students with same name+source_row
        if (nameMatches.length > 1 || (gridNameSourceCount.get(`${gs.student_name}|${gs.source_row}`) || 0) > 1) {
          ambiguous = true;
          managerName = '未分配学管';
        } else {
          // Single match in both grid and funnel
          const match = nameMatches[0];
          managerName = match.manager_name && match.manager_name.trim() ? match.manager_name : '未分配学管';
          grade = match.grade && match.grade.trim() ? match.grade : '未分配年级';
          matchedStudentId = match.student_id;
        }
      }
    }

    const subjectGroup = gs.teacher_stat_id ? teacherStats.get(gs.teacher_stat_id)?.subject_group : null;

    return {
      teacherName: gs.teacher_name ?? '未分配教师',
      managerName,
      subjectGroup: subjectGroup ?? '未知科组',
      grade,
      status: gs.status,
      studentId: matchedStudentId,
      studentName: gs.student_name,
      sourceRow: gs.source_row,
      slotIndex: gs.slot_index,
      ambiguous,
    };
  });
}

function toAnalyticsStudent(s: MentorStudent): AnalyticsStudentDto {
  // Include slotIndex in identityKey to distinguish same-name, same-sourceRow students
  const identityKey = s.studentId ? `sid:${s.studentId}` : `src:${s.sourceRow}:${s.slotIndex ?? 0}`;
  return {
    name: s.studentName ?? '',
    status: s.status,
    studentId: s.studentId,
    identityKey,
    ambiguous: s.ambiguous,
  };
}

/** 教师 × 学管 矩阵 */
export function getMentorMatrix(reportId: number): MentorMatrix {
  const cellMap = new Map<string, MentorMatrixCell>();
  const teachers = new Set<string>();
  const managers = new Set<string>();

  const addManager = (value: unknown) => {
    const name = String(value ?? '').trim();
    if (name && name !== '未分配学管') managers.add(name);
  };

  // 保持业绩表源行顺序；续生率中额外出现的学管随后补入，避免任何一套来源单独限制矩阵列。
  const managerRows = renewalDb
    .prepare(
      `
    SELECT manager_name FROM manager_perf
    WHERE report_id = ?
    ORDER BY COALESCE(source_row, 2147483647), id
  `,
    )
    .all(reportId) as { manager_name: string | null }[];
  managerRows.forEach((row) => addManager(row.manager_name));
  const funnelManagerRows = renewalDb
    .prepare(
      `
    SELECT manager_name FROM student_funnel
    WHERE report_id = ?
    ORDER BY COALESCE(source_row, 2147483647), id
  `,
    )
    .all(reportId) as { manager_name: string | null }[];
  funnelManagerRows.forEach((row) => addManager(row.manager_name));

  const students = loadMentorStudents(reportId);
  for (const student of students) {
    const { teacherName, managerName } = student;
    teachers.add(teacherName);
    addManager(managerName);
    const key = JSON.stringify([teacherName, managerName]);
    let cell = cellMap.get(key);
    if (!cell) {
      cell = {
        teacherName,
        managerName,
        studentCount: 0,
        prepaidCount: 0,
        renewedCount: 0,
        prepaidRate: null,
        renewRate: null,
        students: [],
      };
      cellMap.set(key, cell);
    }
    cell.studentCount++;
    const stdStatus = normalizeStatus(student.status);
    if (stdStatus === 'prepaid') cell.prepaidCount++;
    if (stdStatus === 'renewed') cell.renewedCount++;
    cell.students.push(toAnalyticsStudent(student));
  }

  let totalPrepaid = 0,
    totalRenewed = 0,
    totalStudents = 0;
  for (const cell of cellMap.values()) {
    cell.prepaidRate = cell.studentCount > 0 ? (cell.prepaidCount / cell.studentCount) * 100 : null;
    cell.renewRate = cell.studentCount > 0 ? (cell.renewedCount / cell.studentCount) * 100 : null;
    totalPrepaid += cell.prepaidCount;
    totalRenewed += cell.renewedCount;
    totalStudents += cell.studentCount;
  }

  if (students.some((student) => student.managerName === '未分配学管')) managers.add('未分配学管');

  return {
    teachers: Array.from(teachers).sort(),
    managers: Array.from(managers),
    cells: Array.from(cellMap.values()).sort(
      (a, b) => a.teacherName.localeCompare(b.teacherName) || a.managerName.localeCompare(b.managerName),
    ),
    totalPrepaid,
    totalRenewed,
    totalStudents,
  };
}

/** 教师 × 年级 矩阵（基于 mentor 网格，优先按 student_id 关联年级）。 */
export function getTeacherGradeMatrix(reportId: number): TeacherGradeMatrix {
  const cellMap = new Map<string, TeacherGradeMatrixCell>();
  const teachers = new Set<string>();
  const grades = new Set<string>();

  for (const student of loadMentorStudents(reportId)) {
    const teacher = student.teacherName;
    const grade = student.grade || '未分配年级';
    teachers.add(teacher);
    grades.add(grade);

    const key = JSON.stringify([teacher, grade]);
    let cell = cellMap.get(key);
    if (!cell) {
      cell = {
        teacherName: teacher,
        grade,
        studentCount: 0,
        prepaidCount: 0,
        renewedCount: 0,
        prepaidRate: null,
        renewRate: null,
        students: [],
      };
      cellMap.set(key, cell);
    }
    cell.studentCount++;
    const stdStatus = normalizeStatus(student.status);
    if (stdStatus === 'prepaid') cell.prepaidCount++;
    if (stdStatus === 'renewed') cell.renewedCount++;
    cell.students.push(toAnalyticsStudent(student));
  }

  for (const cell of cellMap.values()) {
    cell.prepaidRate = cell.studentCount > 0 ? (cell.prepaidCount / cell.studentCount) * 100 : null;
    cell.renewRate = cell.studentCount > 0 ? (cell.renewedCount / cell.studentCount) * 100 : null;
  }

  const gradeOrder: Record<string, number> = {
    高三: 1,
    高二: 2,
    高一: 3,
    初三: 4,
    初二: 5,
    初一: 6,
    小学: 7,
    未分配年级: 99,
  };
  let totalPrepaid = 0,
    totalRenewed = 0,
    totalStudents = 0;
  for (const cell of cellMap.values()) {
    totalPrepaid += cell.prepaidCount;
    totalRenewed += cell.renewedCount;
    totalStudents += cell.studentCount;
  }

  return {
    teachers: Array.from(teachers).sort(),
    grades: Array.from(grades).sort((a, b) => (gradeOrder[a] ?? 50) - (gradeOrder[b] ?? 50)),
    cells: Array.from(cellMap.values()),
    totalPrepaid,
    totalRenewed,
    totalStudents,
  };
}

/** 科组 × 年级 矩阵（基于 mentor 网格，按精确关联后的 subject_group 归并）。 */
export function getGroupGradeMatrix(reportId: number): GroupGradeMatrix {
  const cellMap = new Map<string, GroupGradeMatrixCell>();
  const subjectGroups = new Set<string>();
  const grades = new Set<string>();

  for (const student of loadMentorStudents(reportId)) {
    const subjectGroup = student.subjectGroup;
    const grade = student.grade || '未分配年级';
    subjectGroups.add(subjectGroup);
    grades.add(grade);

    const key = JSON.stringify([subjectGroup, grade]);
    let cell = cellMap.get(key);
    if (!cell) {
      cell = {
        subjectGroup,
        grade,
        studentCount: 0,
        prepaidCount: 0,
        renewedCount: 0,
        prepaidRate: null,
        renewRate: null,
        students: [],
      };
      cellMap.set(key, cell);
    }
    cell.studentCount++;
    const stdStatus = normalizeStatus(student.status);
    if (stdStatus === 'prepaid') cell.prepaidCount++;
    if (stdStatus === 'renewed') cell.renewedCount++;
    cell.students.push(toAnalyticsStudent(student));
  }

  for (const cell of cellMap.values()) {
    cell.prepaidRate = cell.studentCount > 0 ? (cell.prepaidCount / cell.studentCount) * 100 : null;
    cell.renewRate = cell.studentCount > 0 ? (cell.renewedCount / cell.studentCount) * 100 : null;
  }

  const gradeOrder: Record<string, number> = {
    高三: 1,
    高二: 2,
    高一: 3,
    初三: 4,
    初二: 5,
    初一: 6,
    小学: 7,
    未分配年级: 99,
  };
  let totalPrepaid = 0,
    totalRenewed = 0,
    totalStudents = 0;
  for (const cell of cellMap.values()) {
    totalPrepaid += cell.prepaidCount;
    totalRenewed += cell.renewedCount;
    totalStudents += cell.studentCount;
  }

  return {
    subjectGroups: Array.from(subjectGroups).sort(),
    grades: Array.from(grades).sort((a, b) => (gradeOrder[a] ?? 50) - (gradeOrder[b] ?? 50)),
    cells: Array.from(cellMap.values()),
    totalPrepaid,
    totalRenewed,
    totalStudents,
  };
}

/**
 * 加载指定 tab 的网格学生（含学管、年级、科组）用于概览统计
 * 与 loadMentorStudents 类似，但按 tab 筛选 grid_students
 */
function loadTabStudents(reportId: number, tab: string): MentorStudent[] {
  // Get grid students for the specified tab
  const gridRows = renewalDb
    .prepare(
      `
    SELECT gs.teacher_name, gs.student_name, gs.status, gs.student_id, gs.source_row,
           gs.teacher_stat_id, gs.slot_index
    FROM grid_students gs
    WHERE gs.report_id = ? AND gs.tab = ?
    ORDER BY gs.slot_index, gs.id
  `,
    )
    .all(reportId, tab) as any[];

  // Get all funnel students for this report
  const funnelRows = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, manager_name, grade, source_row
    FROM student_funnel
    WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];

  // Get teacher_stats for subject_group (across all tabs for this report)
  const teacherStats = new Map<number, { subject_group: string }>();
  for (const ts of renewalDb
    .prepare('SELECT id, subject_group FROM teacher_stats WHERE report_id = ?')
    .all(reportId) as any[]) {
    teacherStats.set(ts.id, { subject_group: ts.subject_group });
  }

  // Build lookup maps for funnel students - deduplicate by (student_id, manager_name, grade)
  const funnelByStudentId = new Map<string, any[]>();
  const funnelByName = new Map<string, any[]>();
  const funnelNamesWithStudentId = new Set<string>();

  // Track unique combinations to deduplicate
  const seenFunnelKeys = new Set<string>();
  for (const f of funnelRows) {
    const key = `${f.student_id || ''}|${f.manager_name}|${f.grade}`;
    if (seenFunnelKeys.has(key)) continue;
    seenFunnelKeys.add(key);

    if (f.student_id) {
      const arr = funnelByStudentId.get(f.student_id) || [];
      arr.push(f);
      funnelByStudentId.set(f.student_id, arr);
      funnelNamesWithStudentId.add(f.student_name);
    }
    const nameArr = funnelByName.get(f.student_name) || [];
    nameArr.push(f);
    funnelByName.set(f.student_name, nameArr);
  }

  // Count grid students by (name, source_row) for ambiguity detection
  const gridNameSourceCount = new Map<string, number>();
  for (const gs of gridRows) {
    const key = `${gs.student_name}|${gs.source_row}`;
    gridNameSourceCount.set(key, (gridNameSourceCount.get(key) || 0) + 1);
  }

  // Also count by name only for fallback matching
  const gridNameCount = new Map<string, number>();
  for (const gs of gridRows) {
    gridNameCount.set(gs.student_name, (gridNameCount.get(gs.student_name) || 0) + 1);
  }

  // Match grid students to funnel students (same logic as loadMentorStudents)
  return gridRows.map((gs) => {
    let managerName = '未分配学管';
    let grade: string | null = null;
    let ambiguous = false;
    let matchedStudentId: string | null = gs.student_id;

    // Try exact student_id match first
    if (gs.student_id) {
      const matches = funnelByStudentId.get(gs.student_id);
      if (matches && matches.length > 0) {
        if (matches.length > 1) {
          ambiguous = true;
          managerName = '未分配学管';
        } else {
          const match = matches[0];
          if (match.student_name !== gs.student_name) {
            ambiguous = true;
            managerName = '未分配学管';
          } else {
            managerName = match.manager_name && match.manager_name.trim() ? match.manager_name : '未分配学管';
            grade = match.grade && match.grade.trim() ? match.grade : '未分配年级';
          }
        }
      } else {
        const nameMatches = funnelByName.get(gs.student_name);
        const funnelHasStudentIdForName = funnelNamesWithStudentId.has(gs.student_name);

        if (nameMatches && nameMatches.length > 0 && !funnelHasStudentIdForName) {
          if (nameMatches.length > 1 || (gridNameCount.get(gs.student_name) || 0) > 1) {
            ambiguous = true;
            managerName = '未分配学管';
          } else {
            const match = nameMatches[0];
            managerName = match.manager_name && match.manager_name.trim() ? match.manager_name : '未分配学管';
            grade = match.grade && match.grade.trim() ? match.grade : '未分配年级';
            matchedStudentId = match.student_id ?? gs.student_id;
          }
        } else {
          ambiguous = true;
          managerName = '未分配学管';
        }
      }
    }

    // Fallback: match by student_name ONLY if grid has NO student_id
    if (managerName === '未分配学管' && !ambiguous && !gs.student_id) {
      const nameMatches = funnelByName.get(gs.student_name);
      if (nameMatches && nameMatches.length > 0) {
        if (nameMatches.length > 1 || (gridNameSourceCount.get(`${gs.student_name}|${gs.source_row}`) || 0) > 1) {
          ambiguous = true;
          managerName = '未分配学管';
        } else {
          const match = nameMatches[0];
          managerName = match.manager_name && match.manager_name.trim() ? match.manager_name : '未分配学管';
          grade = match.grade && match.grade.trim() ? match.grade : '未分配年级';
          matchedStudentId = match.student_id;
        }
      }
    }

    const subjectGroup = gs.teacher_stat_id ? teacherStats.get(gs.teacher_stat_id)?.subject_group : null;

    return {
      teacherName: gs.teacher_name ?? '未分配教师',
      managerName,
      subjectGroup: subjectGroup ?? '未知科组',
      grade,
      status: gs.status,
      studentId: matchedStudentId,
      studentName: gs.student_name,
      sourceRow: gs.source_row,
      slotIndex: gs.slot_index,
      ambiguous,
    };
  });
}

/**
 * 构建单期快照（复用 getRateOverview 逻辑，返回结构化对象供多期对比使用）
 * 使用指定 tab 的网格学生，确保与科组对比口径一致
 */
function buildPeriodSnapshot(reportId: number, tab: string = 'mentor'): PeriodSnapshot {
  const students = loadTabStudents(reportId, tab);
  const rawStatuses = students.map((s) => s.status);
  const counts = countByStatus(rawStatuses);
  const total = students.length;

  type Aggregate = { baseCount: number; prepaidCount: number; renewedCount: number };
  const aggregateBy = (keyOf: (student: MentorStudent) => string) => {
    const stats = new Map<string, Aggregate>();
    for (const student of students) {
      const key = keyOf(student);
      if (!stats.has(key)) stats.set(key, { baseCount: 0, prepaidCount: 0, renewedCount: 0 });
      const stat = stats.get(key)!;
      stat.baseCount++;
      const stdStatus = normalizeStatus(student.status);
      if (stdStatus === 'prepaid') stat.prepaidCount++;
      else if (stdStatus === 'renewed') stat.renewedCount++;
    }
    return stats;
  };

  const managerStats = aggregateBy((student) => student.managerName);
  // 科组维度必须和顶层、学管维度用同一套口径（同一个学生集合的状态计数）。
  // 这里曾改成 SUM(teacher_stats)，于是顶层 renewedCount=0（学生状态里没人标 renewed）
  // 而科组卡片显示 33 人，同屏两套分子，看起来就是"数据错误"。
  // 教师明细的科次合计另有 teacherBaseCount 等字段单独暴露，不再混进学生口径。
  const groupStats = aggregateBy((student) => student.subjectGroup);

  const withRates = (stat: Aggregate) => ({
    baseCount: stat.baseCount,
    prepaidCount: stat.prepaidCount,
    renewedCount: stat.renewedCount,
    prepaidRate: stat.baseCount > 0 ? (stat.prepaidCount / stat.baseCount) * 100 : 0,
    renewRate: stat.baseCount > 0 ? (stat.renewedCount / stat.baseCount) * 100 : 0,
  });

  const byManager = Array.from(managerStats.entries())
    .map(([managerName, stat]) => ({ managerName, ...withRates(stat) }))
    .sort((a, b) => a.managerName.localeCompare(b.managerName));
  const byGroup = Array.from(groupStats.entries())
    .map(([subjectGroup, stat]) => ({ subjectGroup, ...withRates(stat) }))
    .sort((a, b) => a.subjectGroup.localeCompare(b.subjectGroup));

  const report = renewalDb
    .prepare('SELECT stat_month, center_name, uploaded_at FROM renewal_report WHERE id = ?')
    .get(reportId) as { stat_month: string | null; center_name: string | null; uploaded_at: string } | null;
  // 教师明细口径单独取出：多期趋势的教师数与激励差额只能用这里，不能拿学生计数顶替
  const teacherAgg = renewalDb
    .prepare('SELECT COUNT(*) AS cnt, SUM(incentive_gap) AS gap FROM teacher_stats WHERE report_id = ? AND tab = ?')
    .get(reportId, tab) as { cnt: number; gap: number | null } | undefined;

  return {
    reportId,
    statMonth: report?.stat_month ?? null,
    centerName: report?.center_name ?? null,
    uploadedAt: report?.uploaded_at ?? '',
    totalStudents: total,
    prepaidCount: counts.prepaid,
    expiredCount: counts.expired,
    renewedCount: counts.renewed,
    lostCount: counts.lost,
    prepaidRate: total > 0 ? (counts.prepaid / total) * 100 : 0,
    expiredRate: total > 0 ? (counts.expired / total) * 100 : 0,
    renewedRate: total > 0 ? (counts.renewed / total) * 100 : 0,
    lostRate: total > 0 ? (counts.lost / total) * 100 : 0,
    overallPrepaidRate: total > 0 ? (counts.prepaid / total) * 100 : 0,
    overallRenewRate: total > 0 ? (counts.renewed / total) * 100 : 0,
    teacherCount: teacherAgg?.cnt ?? 0,
    incentiveGap: teacherAgg?.gap ?? null,
    byManager,
    byGroup,
  };
}

/** 多期对比：按用户、校区、月份筛选报表并生成趋势数据 */
export function getMultiPeriodComparison(query: MultiPeriodQuery): MultiPeriodComparison {
  const { userId, centerName, limit = 12, months } = query;
  const snapshotTab = query.tab ? assertTab(query.tab) : 'mentor';

  let whereClause = 'WHERE uploaded_by = ?';
  const params: any[] = [userId];

  if (centerName) {
    whereClause += ' AND center_name = ?';
    params.push(centerName);
  }

  if (months && months.length > 0) {
    const placeholders = months.map(() => '?').join(',');
    whereClause += ` AND stat_month IN (${placeholders})`;
    params.push(...months);
  }

  const reports = renewalDb
    .prepare(
      `
    SELECT id, stat_month, center_name, uploaded_at
    FROM renewal_report
    ${whereClause}
    ORDER BY uploaded_at DESC
    LIMIT ?
  `,
    )
    .all(...params, limit) as Array<{
    id: number;
    stat_month: string | null;
    center_name: string | null;
    uploaded_at: string;
  }>;

  const periods = reports.map((r) => buildPeriodSnapshot(r.id, snapshotTab)).reverse(); // 时间正序

  // 趋势数组按时间正序
  const trends = {
    totalStudents: periods.map((p) => p.totalStudents),
    prepaidRate: periods.map((p) => p.prepaidRate),
    renewedRate: periods.map((p) => p.renewedRate),
    lostRate: periods.map((p) => p.lostRate),
  };

  return { periods, trends };
}

/**
 * 矩阵单元格学生明细（分页、筛选、排序）。
 * 支持三种矩阵类型：mentor (教师×学管)、grade (教师×年级)、group (科组×年级)。
 * 用于前端单元格钻取详情页。
 */
export interface CellDetailQuery {
  reportId: number;
  type: 'mentor' | 'grade' | 'group';
  rowKey: string; // teacherName / teacherName / subjectGroup
  colKey: string; // managerName / grade / grade
  page?: number;
  pageSize?: number;
  sortBy?: 'name' | 'status' | 'grade' | 'enrollDays' | 'classLast1' | 'classLast2';
  sortDir?: 'asc' | 'desc';
  statusFilter?: string; // 按状态筛选
}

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

export interface CellDetailPage {
  rows: CellDetailStudent[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
  summary: {
    studentCount: number;
    prepaidCount: number;
    renewedCount: number;
    stoppedCount: number;
    closedCount: number;
    grade3Count: number;
    normalCount: number;
    prepaidRate: number | null;
    renewRate: number | null;
  };
}

export function getCellDetail(query: CellDetailQuery): CellDetailPage {
  const {
    reportId,
    type,
    rowKey,
    colKey,
    page = 1,
    pageSize = 50,
    sortBy = 'name',
    sortDir = 'asc',
    statusFilter,
  } = query;

  // Build WHERE clause based on matrix type
  let whereClause = '';
  const params: (string | number)[] = [reportId];

  if (type === 'mentor') {
    // grid_students 没有 manager_name 列（学管关系只存在于续生率）。
    // 之前这里按 gs.manager_name 过滤，SQLite 直接抛 no such column，三种下钻全 500。
    // 现在按 student_id 到续生率里取学管，无编号的旧行回退按姓名匹配。
    whereClause = `gs.tab = 'mentor' AND gs.teacher_name = ? AND (
      gs.student_id IN (SELECT student_id FROM student_funnel WHERE report_id = ? AND manager_name = ?)
      OR (gs.student_id IS NULL AND gs.student_name IN (SELECT student_name FROM student_funnel WHERE report_id = ? AND manager_name = ?))
    )`;
    params.push(rowKey, reportId, colKey, reportId, colKey);
  } else if (type === 'grade') {
    whereClause = `gs.teacher_name = ? AND sf.grade = ?`;
    params.push(rowKey, colKey);
  } else if (type === 'group') {
    whereClause = `gs.subject_group = ? AND sf.grade = ?`;
    params.push(rowKey, colKey);
  } else {
    throw new Error('未知的矩阵类型: ' + type);
  }

  if (statusFilter) {
    whereClause += ` AND gs.status = ?`;
    params.push(statusFilter);
  }

  // Valid sort columns
  const sortColumns: Record<string, string> = {
    name: 'gs.student_name',
    status: 'gs.status',
    grade: 'sf.grade',
    enrollDays: 'sf.enroll_days',
    classLast1: 'sf.class_last1',
    classLast2: 'sf.class_last2',
  };
  const sortColumn = sortColumns[sortBy] || 'gs.student_name';
  const sortDirection = sortDir === 'desc' ? 'DESC' : 'ASC';

  // Get total count
  const countQuery = `SELECT COUNT(*) AS cnt FROM grid_students gs
    LEFT JOIN student_funnel sf ON sf.report_id = gs.report_id AND sf.student_id = gs.student_id
    WHERE gs.report_id = ? AND ${whereClause}`;
  const totalResult = renewalDb.prepare(countQuery).get(...params) as { cnt: number };
  const total = totalResult.cnt;

  // Get paginated data
  const offset = (page - 1) * pageSize;
  const dataQuery = `SELECT
    gs.student_id, gs.student_name, gs.status,
    sf.grade, sf.enroll_days, sf.course_product,
    sf.class_last1, sf.class_last2, sf.coef, sf.type,
    (SELECT sf2.manager_name FROM student_funnel sf2
      WHERE sf2.report_id = gs.report_id AND sf2.student_id = gs.student_id
      LIMIT 1) AS manager_name,
    gs.subject_group
  FROM grid_students gs
  LEFT JOIN student_funnel sf ON sf.report_id = gs.report_id AND sf.student_id = gs.student_id
  WHERE gs.report_id = ? AND ${whereClause}
  ORDER BY ${sortColumn} ${sortDirection}, gs.id
  LIMIT ? OFFSET ?`;

  const rows = renewalDb.prepare(dataQuery).all(...params, pageSize, offset) as any[];

  const mappedRows: CellDetailStudent[] = rows.map((r) => ({
    studentId: r.student_id,
    studentName: r.student_name,
    status: r.status,
    grade: r.grade,
    enrollDays: r.enroll_days,
    courseProduct: r.course_product,
    classLast1: r.class_last1,
    classLast2: r.class_last2,
    coef: r.coef,
    type: r.type,
    managerName: r.manager_name ?? (type === 'mentor' ? colKey : null),
    subjectGroup: r.subject_group,
  }));

  // Calculate summary statistics
  const allRowsQuery = `SELECT gs.status FROM grid_students gs
    LEFT JOIN student_funnel sf ON sf.report_id = gs.report_id AND sf.student_id = gs.student_id
    WHERE gs.report_id = ? AND ${whereClause}`;
  const allRows = renewalDb.prepare(allRowsQuery).all(...params) as { status: string }[];

  const summary = {
    studentCount: total,
    prepaidCount: allRows.filter((r) => r.status === 'prepaid').length,
    renewedCount: allRows.filter((r) => r.status === 'renewed').length,
    stoppedCount: allRows.filter((r) => r.status === 'stopped').length,
    closedCount: allRows.filter((r) => r.status === 'closed').length,
    grade3Count: allRows.filter((r) => r.status === 'grade3').length,
    normalCount: allRows.filter((r) => r.status === 'normal').length,
    prepaidRate: total > 0 ? (allRows.filter((r) => r.status === 'prepaid').length / total) * 100 : null,
    renewRate: total > 0 ? (allRows.filter((r) => r.status === 'renewed').length / total) * 100 : null,
  };

  return {
    rows: mappedRows,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    hasMore: page < Math.ceil(total / pageSize),
    summary,
  };
}

/** 获取可用的统计月份列表（供前端下拉选择） */
export function getAvailableStatMonths(userId: number): string[] {
  const rows = renewalDb
    .prepare(
      `
    SELECT DISTINCT stat_month
    FROM renewal_report
    WHERE uploaded_by = ? AND stat_month IS NOT NULL
    ORDER BY stat_month DESC
  `,
    )
    .all(userId) as { stat_month: string }[];
  return rows.map((r) => r.stat_month);
}

/** 获取可用的校区列表（供前端下拉选择） */
export function getAvailableCenters(userId: number): string[] {
  const rows = renewalDb
    .prepare(
      `
    SELECT DISTINCT center_name
    FROM renewal_report
    WHERE uploaded_by = ? AND center_name IS NOT NULL
    ORDER BY center_name
  `,
    )
    .all(userId) as { center_name: string }[];
  return rows.map((r) => r.center_name);
}

/** 整体续费概览（预交/到期/续费/流失率环形图数据）。 */
export function getRateOverview(reportId: number, tab: string = 'mentor'): RateOverview {
  const snapshot = buildPeriodSnapshot(reportId, tab);
  // 教师明细是「教师 × 科次」粒度：这张表的续生/续科人数合计只做科次口径展示，
  // 不能拿去当学生人数（同一学生多科会重复计）。
  const teacherTotals = renewalDb
    .prepare(
      `
    SELECT COALESCE(SUM(base_count), 0) AS base,
           COALESCE(SUM(prepaid_count), 0) AS prepaid,
           COALESCE(SUM(renewed_count), 0) AS renewed
    FROM teacher_stats WHERE report_id = ? AND tab = ?
  `,
    )
    .get(reportId, tab) as { base: number; prepaid: number; renewed: number };
  return {
    total: snapshot.totalStudents,
    prepaidCount: snapshot.prepaidCount,
    expiredCount: snapshot.expiredCount,
    renewedCount: snapshot.renewedCount,
    lostCount: snapshot.lostCount,
    prepaidRate: snapshot.prepaidRate,
    expiredRate: snapshot.expiredRate,
    renewedRate: snapshot.renewedRate,
    lostRate: snapshot.lostRate,
    overall: {
      baseCount: snapshot.totalStudents,
      prepaidCount: snapshot.prepaidCount,
      renewedCount: snapshot.renewedCount,
      prepaidRate: snapshot.overallPrepaidRate,
      renewRate: snapshot.overallRenewRate,
    },
    byManager: snapshot.byManager,
    byGroup: snapshot.byGroup,
    teacherBaseCount: teacherTotals.base,
    teacherPrepaidCount: teacherTotals.prepaid,
    teacherRenewedCount: teacherTotals.renewed,
  };
}

/** 学生网格颜色状态分布（全部 4 个 tab 合并）
 * 返回原始网格颜色状态（renewed/prepaid/stopped/closed/grade3/normal），
 * 用于前端图例展示，不做业务归一化。 */
const STATUS_PRIORITY = ['renewed', 'prepaid', 'stopped', 'closed', 'grade3', 'normal'];

export function getStudentStatusSummary(reportId: number, tab?: string): { status: string; count: number }[] {
  // 同一份工作簿有 4 个 tab（激励/学段/学管/课时），每个 tab 都把同一批学生列一遍；
  // 直接 GROUP BY 会把 4 份加总成 1300 人。这里按学生身份去重：
  // 优先用 student_id，没有编号时用姓名；同一学生多 tab 状态不一致时按优先级取最"往前"的那个。
  const rows = (
    tab
      ? renewalDb
          .prepare(`SELECT tab, status, student_id, student_name FROM grid_students WHERE report_id = ? AND tab = ?`)
          .all(reportId, tab)
      : renewalDb
          .prepare(`SELECT tab, status, student_id, student_name FROM grid_students WHERE report_id = ?`)
          .all(reportId)
  ) as { tab: string; status: string; student_id: string | null; student_name: string }[];

  const statusByStudent = new Map<string, string>();
  for (const r of rows) {
    const key = r.student_id ? 'sid:' + r.student_id : 'nm:' + r.student_name;
    const prev = statusByStudent.get(key);
    if (!prev || STATUS_PRIORITY.indexOf(r.status) < STATUS_PRIORITY.indexOf(prev)) {
      statusByStudent.set(key, r.status);
    }
  }

  const counts = new Map<string, number>();
  for (const status of statusByStudent.values()) {
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  // 数量相同时按状态优先级排（续费→预存→停课→结课→高三→在读），
  // 否则图例顺序取决于 Map 插入顺序，同一份数据在不同进程里会换位置。
  return Array.from(counts.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count || STATUS_PRIORITY.indexOf(a.status) - STATUS_PRIORITY.indexOf(b.status));
}

/** 定金券明细行（接口 DTO） */
export interface DepositCouponDto {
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

/** 定金券总览：漏斗聚合 + 意向年级分布 + 明细列表 */
export interface DepositOverview {
  /** 本批次没有券、但同月同中心另一批次有券时，记下券来自哪个批次 */
  fallbackFromReportId: number | null;
  totalCoupons: number;
  totalAmount: number;
  paid: { count: number; amount: number };
  unpaid: { count: number; amount: number };
  cancelled: { count: number; amount: number };
  unused: { count: number; amount: number };
  used: { count: number; amount: number };
  linkedStudents: number;
  byIntendedGrade: { grade: string; count: number; amount: number }[];
  byPayStatus: { payStatus: string; count: number; amount: number }[];
  rows: DepositCouponDto[];
}

const GRADE_ORDER = [
  '学前',
  '一年级',
  '二年级',
  '三年级',
  '四年级',
  '五年级',
  '六年级',
  '初一',
  '初二',
  '初三',
  '高一',
  '高二',
  '高三',
  '其他',
];

function gradeRank(grade: string | null): number {
  if (!grade) return GRADE_ORDER.length;
  const idx = GRADE_ORDER.indexOf(grade);
  return idx === -1 ? GRADE_ORDER.length : idx;
}

/** 定金券里「一行多学生」用的分隔符与占位写法 */
const DEPOSIT_PLACEHOLDER = /^(空|未知|无|—|-|\/)$/;

function splitLinkedTokens(raw: string | null): string[] {
  if (!raw) return [];
  return String(raw)
    .split(/[,，、;；]/)
    .map((t) => t.trim())
    .filter((t) => t !== '' && !DEPOSIT_PLACEHOLDER.test(t) && !t.includes('(线索)'));
}

export function getDepositOverview(reportId: number): DepositOverview {
  let fallbackFromReportId: number | null = null;
  let rows = renewalDb
    .prepare(
      `
    SELECT id, employee, amount, created_at, use_status, use_refund_at, contract_no,
           pay_status, student_id, student_name, grade, intended_grade, remark
    FROM renewal_deposit_coupon
    WHERE report_id = ?
    ORDER BY COALESCE(created_at, '') DESC, source_row ASC
  `,
    )
    .all(reportId) as any[];

  // 兼容旧批次：12-03 之前导入的 Excel 还没有定金券解析，券表为空但同月同中心的新批次有券。
  // 只补「本批次完全没有券」的情况，有券的批次绝不混入别人的券。
  if (rows.length === 0) {
    const report = renewalDb
      .prepare('SELECT stat_month, center_name FROM renewal_report WHERE id = ?')
      .get(reportId) as { stat_month: string | null; center_name: string | null } | undefined;
    if (report?.stat_month) {
      const donor = renewalDb
        .prepare(
          `
        SELECT r.id AS report_id, COUNT(*) AS n
        FROM renewal_deposit_coupon d
        JOIN renewal_report r ON r.id = d.report_id
        WHERE d.report_id <> ? AND r.stat_month = ? AND COALESCE(r.center_name, '') = ?
          AND r.status IN ('committed', 'committed_with_warnings')
        GROUP BY r.id ORDER BY r.id DESC LIMIT 1
      `,
        )
        .get(reportId, report.stat_month, (report.center_name ?? '').trim()) as
        { report_id: number; n: number } | undefined;
      if (donor) {
        fallbackFromReportId = Number(donor.report_id);
        rows = renewalDb
          .prepare(
            `
          SELECT id, employee, amount, created_at, use_status, use_refund_at, contract_no,
                 pay_status, student_id, student_name, grade, intended_grade, remark
          FROM renewal_deposit_coupon
          WHERE report_id = ?
          ORDER BY COALESCE(created_at, '') DESC, source_row ASC
        `,
          )
          .all(fallbackFromReportId) as any[];
      }
    }
  }

  let totalAmount = 0;
  const paid = { count: 0, amount: 0 };
  const unpaid = { count: 0, amount: 0 };
  const cancelled = { count: 0, amount: 0 };
  const unused = { count: 0, amount: 0 };
  const used = { count: 0, amount: 0 };
  // 关联学生可能是「一行拼多个」：STU261106000357,空,空,空 / 唐思彤,唐梓淳,家长(线索),未知(线索)
  // 按整串去重会把 254 行当成 254 人，也会把「空」「家长(线索)」算成学生。
  const linkedSet = new Set<string>();
  const gradeAgg = new Map<string, { count: number; amount: number }>();
  const payAgg = new Map<string, { count: number; amount: number }>();
  const dtos: DepositCouponDto[] = [];

  for (const r of rows) {
    const amount = Number(r.amount) || 0;
    totalAmount += amount;
    const payStatus = typeof r.pay_status === 'string' && r.pay_status !== '' ? r.pay_status : '未知';
    const useStatus = typeof r.use_status === 'string' && r.use_status !== '' ? r.use_status : null;
    const intendedGrade = typeof r.intended_grade === 'string' && r.intended_grade !== '' ? r.intended_grade : '未填写';

    if (payStatus === '已支付') {
      paid.count += 1;
      paid.amount += amount;
    } else if (payStatus === '未支付') {
      unpaid.count += 1;
      unpaid.amount += amount;
    } else if (payStatus === '已取消') {
      cancelled.count += 1;
      cancelled.amount += amount;
    }

    if (useStatus === '已使用') {
      used.count += 1;
      used.amount += amount;
    } else {
      unused.count += 1;
      unused.amount += amount;
    }

    const linkedIds = splitLinkedTokens(r.student_id);
    if (linkedIds.length > 0) {
      for (const token of linkedIds) linkedSet.add('id:' + token);
    } else {
      for (const token of splitLinkedTokens(r.student_name)) linkedSet.add('nm:' + token);
    }

    const g = gradeAgg.get(intendedGrade) ?? { count: 0, amount: 0 };
    g.count += 1;
    g.amount += amount;
    gradeAgg.set(intendedGrade, g);
    const p = payAgg.get(payStatus) ?? { count: 0, amount: 0 };
    p.count += 1;
    p.amount += amount;
    payAgg.set(payStatus, p);

    dtos.push({
      id: Number(r.id),
      employee: r.employee ?? null,
      amount,
      createdAt: r.created_at ?? null,
      useStatus,
      useRefundAt: r.use_refund_at ?? null,
      contractNo: r.contract_no ?? null,
      payStatus: r.pay_status ?? null,
      studentId: r.student_id ?? null,
      studentName: r.student_name ?? null,
      grade: r.grade ?? null,
      intendedGrade: r.intended_grade ?? null,
      remark: r.remark ?? null,
    });
  }

  const byIntendedGrade = Array.from(gradeAgg.entries())
    .map(([grade, v]) => ({ grade, count: v.count, amount: v.amount }))
    .sort((a, b) => gradeRank(a.grade) - gradeRank(b.grade) || b.amount - a.amount);
  const byPayStatus = Array.from(payAgg.entries())
    .map(([payStatus, v]) => ({ payStatus, count: v.count, amount: v.amount }))
    .sort((a, b) => b.amount - a.amount);

  return {
    fallbackFromReportId,
    totalCoupons: dtos.length,
    totalAmount,
    paid,
    unpaid,
    cancelled,
    unused,
    used,
    linkedStudents: linkedSet.size,
    byIntendedGrade,
    byPayStatus,
    rows: dtos,
  };
}
/** 续费全景：计划 vs 实际 + 续结比 + 待续费窗口 + 课消趋势 */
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
  /** 实际/计划，计划为 0 时 null */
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

export function getPanoramaOverview(reportId: number): PanoramaOverview {
  // ---- 续费计划（续费分配：只统计 amount>0 的目标池） ----
  const planRows = renewalDb
    .prepare(
      `
    SELECT student_name, manager, amount, amount_1v1, amount_1vmany, amount_class, keci_count, keshi
    FROM renewal_plan_allocation WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  let planAmount = 0;
  let planKeci = 0;
  let planKeshi = 0;
  const byProduct = { oneToOne: 0, oneToMany: 0, classCourse: 0 };
  const planStudents = new Set<string>();
  const planMgr = new Map<string, { amount: number; students: Set<string> }>();
  for (const r of planRows) {
    const amt = Number(r.amount) || 0;
    if (amt <= 0) continue;
    planAmount += amt;
    planKeci += Number(r.keci_count) || 0;
    planKeshi += Number(r.keshi) || 0;
    byProduct.oneToOne += Number(r.amount_1v1) || 0;
    byProduct.oneToMany += Number(r.amount_1vmany) || 0;
    byProduct.classCourse += Number(r.amount_class) || 0;
    const mgr = typeof r.manager === 'string' && r.manager !== '' ? r.manager : '未知';
    const m = planMgr.get(mgr) ?? { amount: 0, students: new Set<string>() };
    m.amount += amt;
    m.students.add(String(r.student_name));
    planMgr.set(mgr, m);
    planStudents.add(String(r.student_name));
  }
  const byManager = Array.from(planMgr.entries())
    .map(([manager, v]) => ({ manager, amount: v.amount, students: v.students.size }))
    .sort((a, b) => b.amount - a.amount);

  // ---- 续费实际（个人业绩统计：总业绩 = 新签+续费个人合计） ----
  const actualRows = renewalDb
    .prepare(
      `
    SELECT person, total_amount FROM renewal_actual_perf WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  let actualAmount = 0;
  const personAgg = new Map<string, { amount: number; contracts: number }>();
  for (const r of actualRows) {
    const amt = Number(r.total_amount) || 0;
    actualAmount += amt;
    const p = personAgg.get(String(r.person)) ?? { amount: 0, contracts: 0 };
    p.amount += amt;
    p.contracts += 1;
    personAgg.set(String(r.person), p);
  }
  const byPerson = Array.from(personAgg.entries())
    .map(([person, v]) => ({ person, amount: v.amount, contracts: v.contracts }))
    .sort((a, b) => b.amount - a.amount);
  const achievement = planAmount > 0 ? actualAmount / planAmount : null;

  // ---- 续结比（新增结课 vs 新增续费） ----
  const closeRows = renewalDb
    .prepare(
      `
    SELECT month, manager, status FROM renewal_close_event WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  let closes = 0;
  let renewals = 0;
  const monthAgg = new Map<string, { closes: number; renewals: number }>();
  const closeMgrAgg = new Map<string, { closes: number; renewals: number }>();
  for (const r of closeRows) {
    const isRenew = typeof r.status === 'string' && r.status.includes('续费');
    if (isRenew) renewals += 1;
    else closes += 1;
    const month = typeof r.month === 'string' && r.month !== '' ? r.month : '未知';
    const m = monthAgg.get(month) ?? { closes: 0, renewals: 0 };
    if (isRenew) m.renewals += 1;
    else m.closes += 1;
    monthAgg.set(month, m);
    const mgr = typeof r.manager === 'string' && r.manager !== '' ? r.manager : '未知';
    const cm = closeMgrAgg.get(mgr) ?? { closes: 0, renewals: 0 };
    if (isRenew) cm.renewals += 1;
    else cm.closes += 1;
    closeMgrAgg.set(mgr, cm);
  }
  const closeEvents = {
    total: closeRows.length,
    closes,
    renewals,
    rate: closes > 0 ? renewals / closes : null,
    byMonth: Array.from(monthAgg.entries())
      .map(([month, v]) => ({ month, closes: v.closes, renewals: v.renewals }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    byManager: Array.from(closeMgrAgg.entries())
      .map(([manager, v]) => ({ manager, closes: v.closes, renewals: v.renewals }))
      .sort((a, b) => b.closes + b.renewals - (a.closes + a.renewals)),
  };

  // ---- 待续费窗口（在册科次：在读学生按学生维度汇总剩余课时） ----
  // 与「续费窗口」明细共用同一份 BI 科目余额快照；Excel 在册科次已退役，不参与读取。
  // 学员全景和窗口必须同源，避免一个视图有数、另一个仍显示 0 人。
  const windowRows = getWindowList(reportId);
  const perStudent = new Map<string, { total: number; active: boolean }>();
  for (const r of windowRows) {
    const key = r.studentId || r.studentName;
    const e = perStudent.get(key) ?? { total: 0, active: false };
    e.total += r.remainingHours;
    if (r.studentStatus === '在读') e.active = true;
    perStudent.set(key, e);
  }
  const BUCKET_LABELS = ['≤5h', '6-10h', '11-20h', '21-40h', '40h+'];
  const bucketCounts = [0, 0, 0, 0, 0];
  let activeStudents = 0;
  for (const e of perStudent.values()) {
    if (!e.active) continue;
    activeStudents += 1;
    const t = e.total;
    if (t <= 5) bucketCounts[0] += 1;
    else if (t <= 10) bucketCounts[1] += 1;
    else if (t <= 20) bucketCounts[2] += 1;
    else if (t <= 40) bucketCounts[3] += 1;
    else bucketCounts[4] += 1;
  }
  const window = {
    activeStudents,
    subjectRows: windowRows.length,
    buckets: BUCKET_LABELS.map((label, i) => ({ label, count: bucketCounts[i] })),
  };

  // ---- 课耗（预排课程里「已结算」的课次，按扣费时间归月）----
  // 未结算课次只是排课、没扣费：不进课耗，也不当执行率的分子。
  const consRows = renewalDb
    .prepare(
      `
    SELECT month, teacher, sessions, scheduled_hours, actual_hours, unsettled, unsettled_hours
    FROM renewal_consumption_monthly WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  interface ConsBucket {
    sessions: number;
    scheduledHours: number;
    actualHours: number;
    unsettled: number;
    unsettledHours: number;
  }
  const consMonth = new Map<string, ConsBucket>();
  const consTeacher = new Map<string, { sessions: number; actualHours: number }>();
  let totalSessions = 0;
  let totalScheduled = 0;
  let totalActual = 0;
  let totalUnsettled = 0;
  let totalUnsettledHours = 0;
  for (const r of consRows) {
    const sessions = Number(r.sessions) || 0;
    const sh = Number(r.scheduled_hours) || 0;
    const ah = Number(r.actual_hours) || 0;
    const un = Number(r.unsettled) || 0;
    const uh = Number(r.unsettled_hours) || 0;
    totalSessions += sessions;
    totalScheduled += sh;
    totalActual += ah;
    totalUnsettled += un;
    totalUnsettledHours += uh;
    const m = consMonth.get(String(r.month)) ?? {
      sessions: 0,
      scheduledHours: 0,
      actualHours: 0,
      unsettled: 0,
      unsettledHours: 0,
    };
    m.sessions += sessions;
    m.scheduledHours += sh;
    m.actualHours += ah;
    m.unsettled += un;
    m.unsettledHours += uh;
    consMonth.set(String(r.month), m);
    const t = consTeacher.get(String(r.teacher)) ?? { sessions: 0, actualHours: 0 };
    t.sessions += sessions;
    t.actualHours += ah;
    consTeacher.set(String(r.teacher), t);
  }
  const allSessions = totalSessions + totalUnsettled;
  const consumption = {
    totalSessions,
    totalScheduled: Math.round(totalScheduled * 10) / 10,
    totalActual: Math.round(totalActual * 10) / 10,
    totalUnsettled,
    totalUnsettledHours: Math.round(totalUnsettledHours * 10) / 10,
    // 结算率 = 已结算课次 / 全部排课课次；课时执行率 = 实扣小时 /（已结算预排 + 未结算预排）
    // 分母必须带上未结算的排课，否则「排了没上」的课时会从分母消失，执行率虚高到 99%
    executionRate: allSessions > 0 ? totalSessions / allSessions : null,
    hoursRate: totalScheduled + totalUnsettledHours > 0 ? totalActual / (totalScheduled + totalUnsettledHours) : null,
    byMonth: Array.from(consMonth.entries())
      .map(([month, v]) => ({
        month,
        sessions: v.sessions,
        scheduledHours: Math.round(v.scheduledHours * 10) / 10,
        actualHours: Math.round(v.actualHours * 10) / 10,
        unsettled: v.unsettled,
        unsettledHours: Math.round(v.unsettledHours * 10) / 10,
      }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    topTeachers: Array.from(consTeacher.entries())
      .map(([teacher, v]) => ({ teacher, sessions: v.sessions, actualHours: Math.round(v.actualHours * 10) / 10 }))
      .sort((a, b) => b.actualHours - a.actualHours)
      .slice(0, 10),
  };

  return {
    plan: {
      amount: planAmount,
      students: planStudents.size,
      keci: planKeci,
      keshi: Math.round(planKeshi * 10) / 10,
      byProduct: {
        oneToOne: byProduct.oneToOne,
        oneToMany: byProduct.oneToMany,
        classCourse: byProduct.classCourse,
      },
      byManager,
    },
    actual: { amount: actualAmount, contracts: actualRows.length, byPerson },
    achievement,
    closeEvents,
    window,
    consumption,
  };
}

/** 续费窗口明细：学生×科目 剩余课时（升序） */
export interface WindowRowDto {
  studentName: string;
  studentId: string | null;
  grade: string | null;
  school: string | null;
  subject: string | null;
  studentStatus: string | null;
  subjectStatus: string | null;
  /** 学管师：窗口视图按人分派催续；老批次没有这两列为 null */
  manager: string | null;
  managerNo: string | null;
  remainingHours: number;
  stopDate: string | null;
  /** 首次报读个性化日期（取自同月续生率明细，按学生 ID 对齐）；没有续生率批次时为 null */
  firstEnrollDate: string | null;
  /** 学生总剩余课时：最新在册快照 rest_quantity 优先，缺失时退回最新科目余额合计 */
  studentRemainingHours: number | null;
  studentRemainingSource: 'register' | 'subject-sum' | 'none';
  /** 未分配到科目的剩余课时 = 在册总余额 - 有科目的余额合计（无法核对时为 null） */
  unallocatedHours: number | null;
  /** 「待开课」科目的余额合计：含未分到具体科目的合同 */
  pendingContractHours: number | null;
  hasUnallocatedContract: boolean;
}

export type WindowDataSource = 'bi' | 'none';

/** 续费窗口实际用了哪份数据：唯一的 BI 科目余额快照，或该批次尚无可用快照。 */
export interface WindowSourceMeta {
  kind: WindowDataSource;
  /** BI 余额快照日 YYYY-MM-DD；空数据为 null */
  snapshotDate: string | null;
  /** BI 同步落库时间 ISO；空数据为 null */
  fetchedAt: string | null;
}

export interface WindowListResult {
  rows: WindowRowDto[];
  source: WindowSourceMeta;
}

function firstEnrollByStudent(reportId: number): Map<string, string> {
  const rows = renewalDb
    .prepare(
      `
    SELECT student_id, MIN(first_enroll_date) AS first_enroll_date
    FROM renewal_student_detail
    WHERE report_id = ? AND TRIM(COALESCE(student_id, '')) <> '' AND first_enroll_date IS NOT NULL
    GROUP BY student_id
  `,
    )
    .all(reportId) as Array<{ student_id: string; first_enroll_date: string }>;
  return new Map(rows.map((row) => [row.student_id.trim(), row.first_enroll_date]));
}

/**
 * 续费窗口明细 + 数据来源（学生×科目，剩余课时升序）。
 *
 * 唯一来源：该批次最近一次 BI「排课与余额快照」写入的 renewal_plan_balance，
 * 读取时只取最新 snapshot_dt 这一天，按学生 ID 左连接 renewal_student_register
 * 最新快照，取学生状态、在读学校及缺失的学管信息。
 *
 * Excel「在册科次明细」(renewal_remaining_hours) 已退役，仅作历史归档：
 * 即使旧表仍有行也不读取、不合并，更不作为 BI 缺数据时的兜底。
 * BI 余额快照不含「停课日期」，行内 stopDate 明确返回 null，不拿科目变更日期冒充。
 */
export function getWindowResult(reportId: number): WindowListResult {
  const balanceHead = renewalDb
    .prepare(
      `
    SELECT snapshot_dt, MAX(fetched_at) AS fetched_at
    FROM renewal_plan_balance
    WHERE report_id = ? AND snapshot_dt IS NOT NULL AND TRIM(snapshot_dt) <> ''
    GROUP BY snapshot_dt
    ORDER BY snapshot_dt DESC
    LIMIT 1
  `,
    )
    .get(reportId) as { snapshot_dt: string; fetched_at: string | null } | undefined;
  if (!balanceHead) {
    return { rows: [], source: { kind: 'none', snapshotDate: null, fetchedAt: null } };
  }

  const firstEnrolls = firstEnrollByStudent(reportId);
  const registerRows = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, manager, manager_no, school, student_status, rest_quantity
    FROM renewal_student_register
    WHERE report_id = ?
      AND snapshot_dt = (SELECT MAX(snapshot_dt) FROM renewal_student_register WHERE report_id = ?)
    ORDER BY id ASC
  `,
    )
    .all(reportId, reportId) as Array<{
    student_id: string | null;
    student_name: string | null;
    manager: string | null;
    manager_no: string | null;
    school: string | null;
    student_status: string | null;
    rest_quantity: number | null;
  }>;
  const registers = new Map<string, (typeof registerRows)[number]>();
  for (const register of registerRows) {
    const key = (register.student_id ?? '').trim();
    if (key && !registers.has(key)) registers.set(key, register);
  }
  /** 在册学生总剩余 = 含「未分配合同」的余额；单科行只是其中一科，不能当学生总课时 */
  const registerHoursByStudent = new Map<string, number>();
  for (const [key, register] of registers) {
    if (
      register.rest_quantity !== null &&
      register.rest_quantity !== undefined &&
      Number.isFinite(Number(register.rest_quantity))
    ) {
      registerHoursByStudent.set(key, round2(Number(register.rest_quantity)));
    }
  }

  const balanceRows = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, grade, manager, manager_no, subject, subject_status,
           remaining_hours
    FROM renewal_plan_balance
    WHERE report_id = ? AND snapshot_dt = ?
    ORDER BY remaining_hours ASC, student_name ASC, subject ASC
  `,
    )
    .all(reportId, balanceHead.snapshot_dt) as Array<{
    student_id: string | null;
    student_name: string | null;
    grade: string | null;
    manager: string | null;
    manager_no: string | null;
    subject: string | null;
    subject_status: string | null;
    remaining_hours: number | null;
  }>;

  /** 同一学生最新快照内各科余额之和 + 待开课合同（未分配合同不在科目明细里） */
  const balanceTotals = new Map<string, { total: number; pending: number }>();
  for (const r of balanceRows) {
    const key = (r.student_id ?? '').trim();
    if (!key) continue;
    const item = balanceTotals.get(key) ?? { total: 0, pending: 0 };
    const hours = Number(r.remaining_hours) || 0;
    item.total = round2(item.total + hours);
    if (r.subject_status === '待开课') item.pending = round2(item.pending + hours);
    balanceTotals.set(key, item);
  }

  return {
    rows: balanceRows.map((r) => {
      const studentKey = (r.student_id ?? '').trim();
      const register = registers.get(studentKey);
      const registerHours = registerHoursByStudent.get(studentKey) ?? null;
      const totals = balanceTotals.get(studentKey);
      const totalSubjectHours = totals?.total ?? 0;
      const studentRemainingHours = registerHours ?? (totals ? totalSubjectHours : null);
      const studentRemainingSource: 'register' | 'subject-sum' | 'none' =
        registerHours !== null ? 'register' : totals ? 'subject-sum' : 'none';
      const unallocatedHours = registerHours !== null ? round2(Math.max(0, registerHours - totalSubjectHours)) : null;
      const pendingContractHours = totals ? round2(totals.pending) : null;
      const hasUnallocatedContract = (unallocatedHours ?? 0) > 0.01 || (pendingContractHours ?? 0) > 0.01;
      return {
        studentName: String(r.student_name ?? register?.student_name ?? ''),
        studentId: r.student_id ?? null,
        grade: r.grade ?? null,
        school: register?.school ?? null,
        subject: r.subject ?? null,
        studentStatus: register?.student_status ?? null,
        subjectStatus: r.subject_status ?? null,
        manager: r.manager ?? register?.manager ?? null,
        managerNo: r.manager_no ?? register?.manager_no ?? null,
        remainingHours: Number(r.remaining_hours) || 0,
        stopDate: null,
        firstEnrollDate: studentKey ? (firstEnrolls.get(studentKey) ?? null) : null,
        studentRemainingHours,
        studentRemainingSource,
        unallocatedHours,
        pendingContractHours,
        hasUnallocatedContract,
      };
    }),
    source: { kind: 'bi', snapshotDate: balanceHead.snapshot_dt, fetchedAt: balanceHead.fetched_at ?? null },
  };
}

/** 续费窗口明细：只返回最新 BI 科目余额快照映射后的行。 */
export function getWindowList(reportId: number): WindowRowDto[] {
  return getWindowResult(reportId).rows;
}

/** 续科率表格的一行：学生×科目 + 染色结论 */
export interface SubjectRenewalDto {
  studentId: string;
  studentName: string;
  teacher: string;
  teacherNo: string | null;
  manager: string | null;
  grade: string | null;
  /** 科组（数学组 / 文科组 / 理综组）：续科率按它拆三块，科目再往下细分 */
  subjectGroup: string | null;
  /** 校区：来自该账号当月已同步的逐节考勤；匹配不到时为 null（展示成「未识别校区」） */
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
  /** purple=该科次已续；green=本科未续但整生已续；none=未续且整生未续 */
  color: 'purple' | 'green' | 'none';
  /** 学生名该用的颜色：该生任一科次已续即紫，否则整生已续为绿，紫压绿 */
  nameColor: 'purple' | 'green' | 'none';
  /** 该学生 ID 是否在续生率里出现过（false 表示两表不齐，需人工确认） */
  matchedStudent: boolean;
  sourceRow: number;
}

export interface SubjectRenewalOverview {
  reportId: number;
  rows: SubjectRenewalDto[];
  summary: {
    /** 科次数：按 (学生 ID, 科目) 去重后的行数 */
    rows: number;
    /** 明细原始行数（学生×科目×产品）；差额就是同一科次被 1对1 / 1对多 拆开的那几行 */
    rawRows: number;
    students: number;
    multiSubjectStudents: number;
    purpleRows: number;
    purpleStudents: number;
    greenRows: number;
    greenStudents: number;
    noneRows: number;
    /** 续科率里「未知」的科次数：未知不是「否」，必须与「否」分开显示 */
    unknownRows: number;
    /** 续生率里续费=是的学生数，用于核对两表是否同源 */
    renewedStudents: number;
    matchedStudents: number;
  };
  bySubject: Array<{ subject: string; rows: number; purple: number; green: number; none: number }>;
  /**
   * 老师维度：同一老师带的同一科次只算一次。
   * 合带（1对1 一位老师、1对多 另一位）两位老师各计 1 科次，
   * 所以这里加起来可能大于 summary.rows，差额就是合带科次——不是重复计数。
   */
  byTeacher: BiTeacherRow[];
  /** 科组维度：数学组 / 文科组 / 理综组的续科率（unknown 单列，不当「否」） */
  byGroup: SubjectGroupStat[];
}

/** 校区汇总：率 = 紫科次 ÷ 科次数（含未知科次）；校区来自该账号的逐节考勤 */
export interface SubjectCampusStat {
  campus: string;
  rows: number;
  purple: number;
  green: number;
  none: number;
  unknown: number;
  students: number;
  rate: number | null;
}

export interface SubjectRenewalWithCampus extends SubjectRenewalOverview {
  byCampus: SubjectCampusStat[];
  campusNote: string;
}

/** 科组口径：rate = purple / rows（含未知科次，与页面整体续科率、老师榜、校区矩阵同一分母） */
export interface SubjectGroupStat {
  group: string;
  rows: number;
  purple: number;
  green: number;
  none: number;
  unknown: number;
  students: number;
  rate: number | null;
}

function colorOf(subjectRenewed: number | null, studentRenewed: number | null): 'purple' | 'green' | 'none' {
  return resolveSubjectColor(subjectRenewed, studentRenewed);
}

/**
 * 剩余课时六档边界，与 BI 的 consume_stage_name（0-12 / 12-24 / 24-40 / 40-60 / 60-80 / 80小时以上）一致。
 * 合并多产品行之后必须重算档位：20h + 12h 合起来是 32h，还留着「0-12小时」等于骗人。
 */
const REMAINING_SEGMENTS: Array<{ max: number; label: string }> = [
  { max: 12, label: '0-12小时' },
  { max: 24, label: '12-24小时' },
  { max: 40, label: '24-40小时' },
  { max: 60, label: '40-60小时' },
  { max: 80, label: '60-80小时' },
  { max: Number.POSITIVE_INFINITY, label: '80小时以上' },
];

export function remainingSegmentOf(hours: number | null): string | null {
  if (hours === null || !Number.isFinite(hours)) return null;
  return REMAINING_SEGMENTS.find((item) => hours <= item.max)?.label ?? null;
}

/** 去重后拼「 / 」：同一科次的两位老师、两种产品都得看得见，不能只留第一行 */
function joinDistinct(values: Array<string | null | undefined>): string | null {
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const value of values) {
    const text = (value ?? '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    picked.push(text);
  }
  return picked.length > 0 ? picked.join(' / ') : null;
}

function sumMaybeHours(values: Array<number | null>): number | null {
  let total = 0;
  let known = false;
  for (const value of values) {
    if (value === null || !Number.isFinite(value)) continue;
    total += value;
    known = true;
  }
  return known ? Math.round(total * 100) / 100 : null;
}

/**
 * 续科率表格（学生×科目）+ 紫绿染色。
 * 只按学生 ID 联表：同名会串行，姓名只能当人工确认的兜底，绝不能当连接键。
 *
 * 一个科次 = 一名学生的一个科目，不是一行明细：同一科次在「1对1」和「1对多」各占一行
 * （实测一个月 352 行只对应 344 个科次），统计必须按 (学生 ID, 科目) 去重，
 * 否则 1对2 的课会被算成两个科次，续科率分母也跟着虚高。合并时：
 *   剩余课时求和（两产品各自真实余额）、续费小时取同值（同一份合同按产品行重复给出）；
 *   老师和产品去重拼接，科目状态合并后重算档位。
 */
export function getSubjectRenewal(reportId: number): SubjectRenewalOverview {
  const subjects = renewalDb
    .prepare(
      `
    SELECT * FROM renewal_subject_detail WHERE report_id = ? ORDER BY teacher ASC, student_name ASC, subject ASC
  `,
    )
    .all(reportId) as any[];
  const students = renewalDb
    .prepare(
      `
    SELECT student_id, renewed FROM renewal_student_detail WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  const renewedById = new Map<string, number | null>();
  students.forEach((s) => {
    renewedById.set(String(s.student_id), s.renewed === null ? null : Number(s.renewed));
  });

  // 名字颜色要按整生结论算，构造原始行时还不知道，先不填，最后统一映射
  const rawRows: Array<Omit<SubjectRenewalDto, 'nameColor'>> = subjects.map((r) => {
    const id = String(r.student_id);
    const matchedStudent = renewedById.has(id);
    const studentRenewed = matchedStudent ? renewedById.get(id)! : null;
    const subjectRenewed = r.subject_renewed === null ? null : Number(r.subject_renewed);
    return {
      studentId: id,
      studentName: String(r.student_name),
      teacher: String(r.teacher ?? ''),
      teacherNo: r.teacher_no ?? null,
      manager: r.manager ?? null,
      grade: r.grade ?? null,
      subjectGroup: r.subject_group ?? null,
      subject: r.subject ?? null,
      remainingHours: r.remaining_hours === null ? null : Number(r.remaining_hours),
      remainingSegment: r.remaining_segment ?? null,
      lastMonthSubjectStatus: r.last_month_subject_status ?? null,
      courseProduct: r.course_product ?? null,
      subjectRenewed,
      studentRenewed,
      renewProduct: r.renew_product ?? null,
      renewHours: r.renew_hours === null ? null : Number(r.renew_hours),
      color: colorOf(subjectRenewed, studentRenewed),
      matchedStudent,
      sourceRow: Number(r.source_row) || 0,
    };
  });

  const byCourse = new Map<string, Array<Omit<SubjectRenewalDto, 'nameColor'>>>();
  for (const row of rawRows) {
    const key = row.studentId + '\u0000' + (row.subject ?? '');
    const bucket = byCourse.get(key);
    if (bucket) bucket.push(row);
    else byCourse.set(key, [row]);
  }

  const rows: Array<Omit<SubjectRenewalDto, 'nameColor'>> = [...byCourse.values()].map((group) => {
    const first = group[0];
    if (group.length === 1) return first;
    const remainingHours = sumMaybeHours(group.map((row) => row.remainingHours));
    const renewHours = group.reduce<number | null>(
      (best, row) =>
        row.renewHours === null || !Number.isFinite(row.renewHours)
          ? best
          : best === null
            ? row.renewHours
            : Math.max(best, row.renewHours),
      null,
    );
    // 任一产品行续了这门课，这个科次就算续了；全未知才保留未知，绝不把未知折成「否」
    const subjectRenewed = group.some((row) => row.subjectRenewed === 1)
      ? 1
      : group.some((row) => row.subjectRenewed === null)
        ? null
        : 0;
    return {
      ...first,
      teacher: joinDistinct(group.map((row) => row.teacher)) ?? first.teacher,
      teacherNo: joinDistinct(group.map((row) => row.teacherNo)),
      courseProduct: joinDistinct(group.map((row) => row.courseProduct)),
      lastMonthSubjectStatus: joinDistinct(group.map((row) => row.lastMonthSubjectStatus)),
      remainingHours,
      remainingSegment: remainingSegmentOf(remainingHours),
      subjectRenewed,
      renewProduct: joinDistinct(group.map((row) => row.renewProduct)),
      renewHours,
      color: colorOf(subjectRenewed, first.studentRenewed),
      sourceRow: Math.min(...group.map((row) => row.sourceRow)),
    };
  });

  const studentColor = new Map<string, 'purple' | 'green' | 'none'>();
  rows.forEach((r) => {
    const prev = studentColor.get(r.studentId);
    // 一个学生只要有一科紫，整人就记紫：紫压绿，与用户口径一致
    if (r.color === 'purple' || prev === 'purple') studentColor.set(r.studentId, 'purple');
    else if (r.color === 'green') studentColor.set(r.studentId, 'green');
    else if (!prev) studentColor.set(r.studentId, 'none');
  });

  const subjectCount = new Map<string, number>();
  rows.forEach((r) => {
    if (r.subject) subjectCount.set(r.studentId, (subjectCount.get(r.studentId) ?? 0) + 1);
  });
  const bySubject = new Map<string, { subject: string; rows: number; purple: number; green: number; none: number }>();
  rows.forEach((r) => {
    const key = r.subject ?? '未知科目';
    const item = bySubject.get(key) ?? { subject: key, rows: 0, purple: 0, green: 0, none: 0 };
    item.rows += 1;
    item[r.color] += 1;
    bySubject.set(key, item);
  });

  const byGroup = new Map<string, SubjectGroupStat>();
  const groupStudents = new Map<string, Set<string>>();
  rows.forEach((r) => {
    const key = (r.subjectGroup ?? '').trim() || '未标注科组';
    const item = byGroup.get(key) ?? {
      group: key,
      rows: 0,
      purple: 0,
      green: 0,
      none: 0,
      unknown: 0,
      students: 0,
      rate: null,
    };
    item.rows += 1;
    if (r.subjectRenewed === null) item.unknown += 1;
    else item[r.color] += 1;
    byGroup.set(key, item);
    const set = groupStudents.get(key) ?? new Set<string>();
    set.add(r.studentId);
    groupStudents.set(key, set);
  });
  const groupOrder = ['数学组', '文科组', '理综组'];
  const groupStat: SubjectGroupStat[] = [...byGroup.values()]
    .map((item) => {
      // 与页面整体续科率、老师榜、科组交叉矩阵保持同一口径：紫科次 ÷ 科次数（未知也算科次）。
      // 以前这里把未知从分母里剔掉，同步后一旦出现未知科次，科组卡片就会比同屏其它位置偏高。
      return {
        ...item,
        students: groupStudents.get(item.group)?.size ?? 0,
        rate: item.rows > 0 ? (item.purple / item.rows) * 100 : null,
      };
    })
    .sort((a, b) => {
      const ai = groupOrder.indexOf(a.group);
      const bi = groupOrder.indexOf(b.group);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      return b.rows - a.rows;
    });

  let purpleStudents = 0;
  let greenStudents = 0;
  studentColor.forEach((c) => {
    if (c === 'purple') purpleStudents += 1;
    else if (c === 'green') greenStudents += 1;
  });

  // 名字着色跟人走：同一个学生在多科次里必须同一个颜色，否则同一个人名会在表里忽紫忽绿
  const namedRows = rows.map((row) => ({ ...row, nameColor: studentColor.get(row.studentId) ?? 'none' }));

  return {
    reportId,
    rows: namedRows,
    summary: {
      rows: rows.length,
      rawRows: rawRows.length,
      students: studentColor.size,
      multiSubjectStudents: [...subjectCount.values()].filter((n) => n > 1).length,
      purpleRows: rows.filter((r) => r.color === 'purple').length,
      purpleStudents,
      greenRows: rows.filter((r) => r.color === 'green').length,
      greenStudents,
      noneRows: rows.filter((r) => r.color === 'none').length,
      unknownRows: rows.filter((r) => r.subjectRenewed === null).length,
      renewedStudents: students.filter((s) => Number(s.renewed) === 1).length,
      matchedStudents: [...new Set(rows.map((r) => r.studentId))].filter((id) => renewedById.has(id)).length,
    },
    bySubject: [...bySubject.values()].sort((a, b) => b.rows - a.rows),
    // 老师榜用未合并的原始行：合带时两位老师都得留名，合并后 teacher 变成「甲 / 乙」就成了第四个人
    byTeacher: biTeacherStats(rawRows),
    byGroup: groupStat,
  };
}

function campusKeyPart(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, '');
}

/**
 * 给续科率科次挂上校区，并汇总成「校区 × 科组」的上车点。
 * 校区只认该账号在该报表月已同步的逐节考勤：先按学生 + 科目精确匹配，
 * 找不到再退到这名学生在该月最近出现的校区；仍找不到归「未识别校区」，
 * 绝不拿其他账号的校区来补。率沿用页面口径：紫科次 ÷ 科次数（含未知）。
 */
export function withSubjectCampus(
  overview: SubjectRenewalOverview,
  ownerId: number,
  month: string | null,
): SubjectRenewalWithCampus {
  interface AttendanceCampus {
    student_id: string | null;
    subject: string | null;
    campus: string | null;
  }
  const monthFilter = month ? ' AND stat_month = ?' : '';
  const params: Array<string | number> = month ? [ownerId, month] : [ownerId];
  const attendance = renewalDb
    .prepare(
      `
    SELECT student_id, subject, campus FROM renewal_personal_attendance
    WHERE owner_id = ?${monthFilter} AND TRIM(COALESCE(campus, '')) <> ''
    ORDER BY snapshot_dt DESC, course_date DESC, id DESC
  `,
    )
    .all(...params) as AttendanceCampus[];
  const exact = new Map<string, string>();
  const latestByStudent = new Map<string, string>();
  for (const item of attendance) {
    const student = campusKeyPart(item.student_id);
    const campus = (item.campus ?? '').trim();
    if (!student || !campus) continue;
    if (!latestByStudent.has(student)) latestByStudent.set(student, campus);
    const key = student + '\u0001' + campusKeyPart(item.subject);
    if (!exact.has(key)) exact.set(key, campus);
  }

  const rows = overview.rows.map((row) => {
    const student = campusKeyPart(row.studentId);
    const campus = exact.get(student + '\u0001' + campusKeyPart(row.subject)) ?? latestByStudent.get(student) ?? null;
    return { ...row, campus };
  });

  const buckets = new Map<string, SubjectCampusStat>();
  const studentsByCampus = new Map<string, Set<string>>();
  for (const row of rows) {
    const campus = (row.campus ?? '').trim() || '未识别校区';
    const stat = buckets.get(campus) ?? {
      campus,
      rows: 0,
      purple: 0,
      green: 0,
      none: 0,
      unknown: 0,
      students: 0,
      rate: null,
    };
    stat.rows += 1;
    if (row.subjectRenewed === null) stat.unknown += 1;
    else if (row.color === 'purple') stat.purple += 1;
    else if (row.color === 'green') stat.green += 1;
    else stat.none += 1;
    buckets.set(campus, stat);
    const studentSet = studentsByCampus.get(campus) ?? new Set<string>();
    studentSet.add(row.studentId);
    studentsByCampus.set(campus, studentSet);
  }
  const byCampus = [...buckets.values()]
    .map((stat) => {
      const students = studentsByCampus.get(stat.campus)?.size ?? 0;
      return { ...stat, students, rate: stat.rows > 0 ? (stat.purple / stat.rows) * 100 : null };
    })
    .sort((a, b) => b.rows - a.rows || a.campus.localeCompare(b.campus, 'zh-Hans-CN'));

  const matched = rows.filter((row) => !!row.campus).length;
  let campusNote = '';
  if (rows.length === 0) campusNote = '还没有续科率科次，暂无校区汇总。';
  else if (attendance.length === 0)
    campusNote = '该报表月还没有同步带校区的逐节考勤，暂时都归入「未识别校区」；同步考勤后会自动匹配。';
  else if (matched < rows.length)
    campusNote =
      matched + ' / ' + rows.length + ' 个科次已匹配校区，其余归「未识别校区」。校区来自该账号该报表月的逐节考勤。';
  else campusNote = rows.length + ' 个科次均已匹配校区。校区来自该账号该报表月的逐节考勤。';
  return { ...overview, rows, byCampus, campusNote };
}

/** 续科率接口单独取数时也带上该账号的校区汇总 */
export function getSubjectRenewalWithCampus(reportId: number, ownerId: number): SubjectRenewalWithCampus {
  const month =
    (
      renewalDb.prepare('SELECT stat_month FROM renewal_report WHERE id = ?').get(reportId) as
        { stat_month: string | null } | undefined
    )?.stat_month ?? null;
  return withSubjectCampus(getSubjectRenewal(reportId), ownerId, month);
}

/** 续生率里已续、但续科率明细还没有的「学生 × 科目」：方便按科目和剩余课时补录 / 分配课时 */
export interface MissingSubjectRenewalRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  /** 空串 = 该生已续但最新科目余额里还没有科目行，不能用别的口径瞎猜 */
  subject: string;
  teacher: string;
  teacherNo: string | null;
  remainingHours: number | null;
  subjectStatus: string | null;
  campus: string | null;
}

/**
 * 续生率表 renewed=1 的学生，逐「学生 × 科目」对照续科率明细（renewal_subject_detail）。
 * 科目来自该 Report 最新赛季的科目余额快照 renewal_plan_balance：
 *  - 已续学生的新余额科目，只要还没出现在续科率明细里，就列为待补录；
 *  - 已续但完全没有科目余额行的学生也保留一行（subject 为空），不悄悄漏掉；
 *  - 老师依次取该账号该报表月逐节考勤 → 最新月度消耗 → 排课 → 空；
 *  - 全部只读这个报表 / 这个账号的考勤，不跨账号补数。
 */
export function getRenewedWithoutSubjectRecord(reportId: number, ownerId: number): MissingSubjectRenewalRow[] {
  const report = renewalDb.prepare('SELECT stat_month FROM renewal_report WHERE id = ?').get(reportId) as
    { stat_month: string | null } | undefined;
  const month = report?.stat_month ?? null;
  const renewedRows = renewalDb
    .prepare(
      `
    SELECT student_id, student_name, grade, manager
    FROM renewal_student_detail
    WHERE report_id = ? AND COALESCE(renewed, 0) = 1
    ORDER BY id ASC
  `,
    )
    .all(reportId) as Array<{
    student_id: string | null;
    student_name: string | null;
    grade: string | null;
    manager: string | null;
  }>;
  const renewed = new Map<
    string,
    { studentId: string; studentName: string; grade: string | null; manager: string | null }
  >();
  for (const item of renewedRows) {
    const id = String(item.student_id ?? '').trim();
    const key = campusKeyPart(id);
    if (!key || renewed.has(key)) continue;
    renewed.set(key, {
      studentId: id,
      studentName: String(item.student_name ?? '').trim(),
      grade: item.grade ?? null,
      manager: item.manager ?? null,
    });
  }
  if (renewed.size === 0) return [];

  const recordedKeys = new Set<string>();
  for (const r of renewalDb
    .prepare('SELECT student_id, subject FROM renewal_subject_detail WHERE report_id = ?')
    .all(reportId) as Array<{ student_id: string | null; subject: string | null }>) {
    recordedKeys.add(campusKeyPart(r.student_id) + '\u0001' + campusKeyPart(r.subject));
  }

  const pairKey = (student: unknown, subject: unknown) => campusKeyPart(student) + '\u0001' + campusKeyPart(subject);

  interface TeacherInfo {
    teacher: string;
    teacherNo: string | null;
    campus: string | null;
  }
  const teacherFromAttendance = new Map<string, TeacherInfo>();
  const campusByStudent = new Map<string, string>();
  if (month) {
    const attendance = renewalDb
      .prepare(
        `
      SELECT student_id, subject, teacher_name, teacher_no, campus
      FROM renewal_personal_attendance
      WHERE owner_id = ? AND stat_month = ?
      ORDER BY snapshot_dt DESC, course_date DESC, id DESC
    `,
      )
      .all(ownerId, month) as Array<{
      student_id: string | null;
      subject: string | null;
      teacher_name: string | null;
      teacher_no: string | null;
      campus: string | null;
    }>;
    for (const item of attendance) {
      const pair = pairKey(item.student_id, item.subject);
      const teacher = String(item.teacher_name ?? '').trim();
      const campus = String(item.campus ?? '').trim() || null;
      if (teacher && !teacherFromAttendance.has(pair))
        teacherFromAttendance.set(pair, { teacher, teacherNo: item.teacher_no ?? null, campus });
      const studentKey = campusKeyPart(item.student_id);
      if (campus && studentKey && !campusByStudent.has(studentKey)) campusByStudent.set(studentKey, campus);
    }
  }
  const consumeHead = renewalDb
    .prepare('SELECT MAX(stat_month) AS stat_month FROM renewal_month_consume WHERE report_id = ?')
    .get(reportId) as { stat_month: string | null } | undefined;
  const teacherFromConsume = new Map<string, TeacherInfo>();
  if (consumeHead?.stat_month) {
    const consume = renewalDb
      .prepare(
        `
      SELECT student_id, subject, teacher, teacher_no
      FROM renewal_month_consume
      WHERE report_id = ? AND stat_month = ?
      ORDER BY snapshot_dt DESC, id DESC
    `,
      )
      .all(reportId, consumeHead.stat_month) as Array<{
      student_id: string | null;
      subject: string | null;
      teacher: string | null;
      teacher_no: string | null;
    }>;
    for (const item of consume) {
      const pair = pairKey(item.student_id, item.subject);
      const teacher = String(item.teacher ?? '').trim();
      if (teacher && !teacherFromConsume.has(pair))
        teacherFromConsume.set(pair, { teacher, teacherNo: item.teacher_no ?? null, campus: null });
    }
  }
  const teacherFromPlan = new Map<string, TeacherInfo>();
  const plan = renewalDb
    .prepare(
      `
    SELECT student_id, subject, teacher
    FROM renewal_plan_course
    WHERE report_id = ? AND TRIM(COALESCE(teacher, '')) <> ''
    ORDER BY week_start DESC, id DESC
  `,
    )
    .all(reportId) as Array<{ student_id: string | null; subject: string | null; teacher: string | null }>;
  for (const item of plan) {
    const pair = pairKey(item.student_id, item.subject);
    const teacher = String(item.teacher ?? '').trim();
    if (teacher && !teacherFromPlan.has(pair)) teacherFromPlan.set(pair, { teacher, teacherNo: null, campus: null });
  }
  const teacherFor = (student: unknown, subject: unknown): TeacherInfo => {
    const pair = pairKey(student, subject);
    return (
      teacherFromAttendance.get(pair) ??
      teacherFromConsume.get(pair) ??
      teacherFromPlan.get(pair) ?? { teacher: '', teacherNo: null, campus: null }
    );
  };

  const balanceHead = renewalDb
    .prepare(
      `
    SELECT MAX(snapshot_dt) AS snapshot_dt FROM renewal_plan_balance
    WHERE report_id = ? AND snapshot_dt IS NOT NULL AND TRIM(snapshot_dt) <> ''
  `,
    )
    .get(reportId) as { snapshot_dt: string | null } | undefined;
  const out: MissingSubjectRenewalRow[] = [];
  const seen = new Set<string>();
  const hasBalance = new Set<string>();
  if (balanceHead?.snapshot_dt) {
    const balances = renewalDb
      .prepare(
        `
      SELECT student_id, student_name, grade, manager, subject, subject_status, remaining_hours
      FROM renewal_plan_balance
      WHERE report_id = ? AND snapshot_dt = ?
      ORDER BY remaining_hours DESC, student_name ASC, subject ASC
    `,
      )
      .all(reportId, balanceHead.snapshot_dt) as Array<{
      student_id: string | null;
      student_name: string | null;
      grade: string | null;
      manager: string | null;
      subject: string | null;
      subject_status: string | null;
      remaining_hours: number | null;
    }>;
    for (const b of balances) {
      const studentKey = campusKeyPart(b.student_id);
      const stu = renewed.get(studentKey);
      if (!stu) continue;
      hasBalance.add(studentKey);
      const subject = String(b.subject ?? '').trim();
      const key = pairKey(b.student_id, subject);
      if (recordedKeys.has(key) || seen.has(key)) continue;
      seen.add(key);
      const info = teacherFor(b.student_id, subject);
      out.push({
        studentId: stu.studentId,
        studentName: stu.studentName || String(b.student_name ?? '').trim(),
        grade: stu.grade ?? b.grade ?? null,
        manager: stu.manager ?? b.manager ?? null,
        subject: subject || '未标注科目',
        teacher: info.teacher,
        teacherNo: info.teacherNo,
        remainingHours:
          b.remaining_hours === null || b.remaining_hours === undefined ? null : round2(Number(b.remaining_hours) || 0),
        subjectStatus: b.subject_status ?? null,
        campus: info.campus ?? campusByStudent.get(studentKey) ?? null,
      });
    }
  }
  // 续生已续但最新余额快照完全没有这个学生：也要列出来，不能因为没科目行就当作已补录
  for (const [studentKey, stu] of renewed) {
    if (hasBalance.has(studentKey)) continue;
    out.push({
      studentId: stu.studentId,
      studentName: stu.studentName,
      grade: stu.grade,
      manager: stu.manager,
      subject: '',
      teacher: '',
      teacherNo: null,
      remainingHours: null,
      subjectStatus: null,
      campus: campusByStudent.get(studentKey) ?? null,
    });
  }
  out.sort((a, b) => {
    const ah = a.remainingHours ?? -1;
    const bh = b.remainingHours ?? -1;
    return (
      bh - ah ||
      a.studentName.localeCompare(b.studentName, 'zh-Hans-CN') ||
      a.subject.localeCompare(b.subject, 'zh-Hans-CN')
    );
  });
  return out;
}

/** 对账分档：三档必须分开显示，不能把差额并进任一单侧口径 */
export type ReconTier = 'strict' | 'explained' | 'pending';

export interface ReconLineDto {
  tier: ReconTier;
  label: string;
  amount: number;
  /** 该档由哪些事实组成，给看板做说明条 */
  evidence: string[];
}

export interface RenewalReconDto {
  reportId: number;
  perfTotal: number;
  subjectRenewedHours: number;
  /**
   * 三档对账：
   *   strict    — 个人业绩统计里「续费合同业绩」合计（用户在网页上看到的数，全额进 KPI）
   *   explained — 预存转化（上月预存转续费，系统内属电子账户转化，不出现续生率表属正常；面额默认 500，可按月配置）
   *   pending   — 尚未解释的差额，归「待确认」，不进任何 KPI，等人工核
   */
  lines: ReconLineDto[];
  pending: number;
  byProduct: { productType: string; amount: number; contracts: number }[];
  byPerson: { person: string; personNo: string | null; amount: number; contracts: number }[];
  /** 待确认差额的学生级拆解；核清后逐条销账，不整块摊 */
  gapBreakdown: ReconGapLine[];
  /** 仅由业绩表内部推出的差额（业绩 - 计划），与 pending 同口径时互相校验 */
  pendingFromPerf: number;
  /** 已被人工标为「已解释」的差额合计；只是核销进度，不回写 pending 口径 */
  gapExplainedAmount: number;
  /** 还没核销的差额合计 = pending - gapExplainedAmount */
  gapOpenAmount: number;
  gapExplainedCount: number;
  /** 本月生效的预存转化面额规则（默认 500，可按账号 + 统计月配置） */
  prepaidRule: PrepaidRuleDto;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 业绩 ↔ 续生率 对账。
 * 只读已入库的两侧事实，不重算业务口径：
 *   业绩侧取 renewal_actual_perf.renew_amount（续费合同业绩）
 *   续课侧取 renewal_subject_detail.renew_hours（本月实际续出的课时）
 * 差额按「可解释 / 待确认」两档拆，可解释档来自明确的业务规则（预存转化），
 * 剩下的一律 pending，不做任何猜测性归因。
 */
export function getRenewalRecon(reportId: number): RenewalReconDto {
  const reportRow = renewalDb
    .prepare('SELECT stat_month, uploaded_by FROM renewal_report WHERE id = ?')
    .get(reportId) as { stat_month: string | null; uploaded_by: number | null } | undefined;
  // 预存转化面额按「批次所属账号 + 统计月」取规则；没配置过就沿用默认 500 元
  const prepaidRule = getPrepaidRule(reportRow?.uploaded_by, reportRow?.stat_month ?? '');
  const faceAmount = prepaidRule.faceAmount;
  const perfRows = renewalDb
    .prepare(
      `
    SELECT person, person_no, product_type, renew_amount, total_amount, student
    FROM renewal_actual_perf WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  // 续费分配（学生级计划额）是拆解待确认差额的基准：超出部分只能是「多买了别的产品」
  const planRows = renewalDb
    .prepare(
      `
    SELECT student_name, manager, amount FROM renewal_plan_allocation WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  const subjectRow = renewalDb
    .prepare(
      `
    SELECT COALESCE(SUM(renew_hours), 0) AS hours, COUNT(*) AS rows
    FROM renewal_subject_detail WHERE report_id = ?
  `,
    )
    .get(reportId) as any;

  const perfTotal = round2(perfRows.reduce((s, r) => s + (Number(r.renew_amount) || 0), 0));
  const subjectRenewedHours = round2(Number(subjectRow?.hours) || 0);
  // 注意：续科率导出在本月操作完成前「本月是否续科」全为否、续费小时全为 0。
  // 这个数只能拿来交叉核对，不能并进待确认差额，否则会把整笔业绩都算成差额。
  // （科次行数只用于日志排查，不参与任何口径计算）
  void subjectRow?.rows;

  const byProductMap = new Map<string, { productType: string; amount: number; contracts: number }>();
  const byPersonMap = new Map<string, { person: string; personNo: string | null; amount: number; contracts: number }>();
  // 计划表里出现过的学生 = 有本次续费预算，不可能是纯粹的预存转化
  const plannedStudents = new Set(planRows.map((r) => String(r.student_name ?? '').trim()).filter(Boolean));
  // 每名学生的续费笔数：用于排除「本月续了多笔」的正常续科学生
  const perfCountByStudent = new Map<string, number>();
  const prepaidOnceSet = new Set<string>();
  perfRows.forEach((r) => {
    const student = String(r.student ?? '').trim();
    if (!student) return;
    perfCountByStudent.set(student, (perfCountByStudent.get(student) ?? 0) + 1);
  });
  perfCountByStudent.forEach((count, student) => {
    if (count === 1 && !plannedStudents.has(student)) prepaidOnceSet.add(student);
  });
  let prepaidCount = 0;
  let prepaidAmount = 0;
  perfRows.forEach((r) => {
    const amount = round2(Number(r.renew_amount) || 0);
    if (amount <= 0) return;
    const productKey = r.product_type ?? '未标注产品';
    const p = byProductMap.get(productKey) ?? { productType: productKey, amount: 0, contracts: 0 };
    p.amount = round2(p.amount + amount);
    p.contracts += 1;
    byProductMap.set(productKey, p);

    const personKey = (r.person ?? '') + '|' + (r.person_no ?? '');
    const q = byPersonMap.get(personKey) ?? {
      person: String(r.person ?? ''),
      personNo: r.person_no ?? null,
      amount: 0,
      contracts: 0,
    };
    q.amount = round2(q.amount + amount);
    q.contracts += 1;
    byPersonMap.set(personKey, q);

    // 预存转化的识别不能只靠 product_type：真实导出里这一列写的是「一对一」，
    // 500 元只体现在金额上。可核验的三个条件同时成立才算：
    //   ① 该学生不在续费分配表里（没有个性化续费计划，不是本次续科）
    //   ② 该学生这一个月只有唯一一笔续费（一笔 = 一次预存转出）
    //   ③ 金额等于本月生效的预存面额（默认 500，可按月配置）
    if (
      isPrepaidTransfer(r, prepaidOnceSet, faceAmount) ||
      (productKey === PREPAID_TRANSFER_PRODUCT && amount === faceAmount)
    ) {
      prepaidCount += 1;
      prepaidAmount = round2(prepaidAmount + amount);
    }
  });

  const gapBreakdown = buildGapBreakdown(planRows, perfRows);
  // 人工核销只贴状态与备注，不参与金额计算：已解释的差额仍留在 pending 里，
  // 否则「待确认差额」会随着有人点按钮就变小，KPI 口径会被操作动作污染。
  const gapNotes = loadGapNotes(reportId);
  gapBreakdown.forEach((line) => {
    const saved = gapNotes.get(line.key);
    if (saved) {
      line.noteStatus = saved.status;
      line.note = saved.note;
    }
  });
  const pendingFromPerf = round2(gapBreakdown.reduce((s, x) => s + x.amount, 0));
  const gapExplainedAmount = round2(
    gapBreakdown.filter((x) => x.noteStatus === 'explained').reduce((s, x) => s + x.amount, 0),
  );
  const gapOpenAmount = round2(pendingFromPerf - gapExplainedAmount);
  const gapExplainedCount = gapBreakdown.filter((x) => x.noteStatus === 'explained').length;
  // 待确认差额的两种口径必须一起披露：
  //   pending         = 业绩 - 预存转化 - 续科率续出课时（跨表口径，续科率未回填时等于业绩全额）
  //   pendingFromPerf = 业绩 - 续费分配计划额（学生级，逐条可销账）
  // 前者会被「续科率尚未回填」污染，后者才是当前真正能核清的数，缺一不可。

  const lines: ReconLineDto[] = [
    {
      tier: 'strict',
      label: '业绩合计（续费合同业绩）',
      amount: perfTotal,
      evidence: [`个人业绩统计 ${perfRows.length} 行 · 全额计入 KPI`],
    },
    {
      tier: 'explained',
      label: '预存转化',
      amount: prepaidAmount,
      evidence: [
        `上月预存转续费 ${prepaidCount} 笔 × ${faceAmount} 元`,
        '系统内属电子账户转化，不进续生率表属正常',
        ...(prepaidRule.isDefault
          ? []
          : [`按 ${prepaidRule.statMonth} 自定义面额 ${faceAmount} 元认定（默认 ${prepaidRule.defaultAmount} 元）`]),
      ],
    },
    {
      tier: 'pending',
      label: '待确认差额',
      amount: pendingFromPerf,
      evidence: [`按续费分配的学生级计划额算出的超出量，${gapBreakdown.length} 条`, '逐条可销账，见下方学生级拆解'],
    },
  ];

  return {
    reportId,
    perfTotal,
    subjectRenewedHours,
    lines,
    pending: pendingFromPerf,
    pendingFromPerf,
    byProduct: [...byProductMap.values()].sort((a, b) => b.amount - a.amount),
    byPerson: [...byPersonMap.values()].sort((a, b) => b.amount - a.amount),
    gapBreakdown,
    gapExplainedAmount,
    gapOpenAmount,
    gapExplainedCount,
    prepaidRule,
  };
}

function isPrepaidTransfer(row: any, prepaidOnceSet: Set<string>, faceAmount: number): boolean {
  const amount = round2(Number(row.renew_amount) || 0);
  if (amount !== faceAmount) return false;
  const student = String(row.student ?? '').trim();
  return student !== '' && prepaidOnceSet.has(student);
}
/** 待确认差额向下拆到学生级的一条原因 */
export interface ReconGapLine {
  /** 稳定行标识：成因|学生|产品|金额（重复行追加 #n），人工核销记录按它持久化 */
  key: string;
  /** 学生的哪个产品超出了计划，或计划里根本没有他 */
  kind: 'extra_product' | 'unplanned_student' | 'prepaid_transfer';
  student: string;
  person: string;
  productType: string;
  amount: number;
  /** 人类可读原因，直接显示在页面上 */
  reason: string;
  /** open=待确认（默认）；explained=已人工核对并标明原因。只影响核销进度，不改金额口径 */
  noteStatus: ReconGapStatus;
  /** 人工备注，比如「家长确认小班另签」「预存 500 转出，已对系统流水」 */
  note: string;
}

export type ReconGapStatus = 'open' | 'explained';

/**
 * 把待确认差额拆到学生级。
 *
 * 逻辑只认一个基准：每名学生在「续费分配」里的计划额 = 该生的预算。
 * 实签超过预算的部分，按产品逐条列出来，让人一眼看到多出来的是小班/其他还是预存转化；
 * 计划里根本没有的学生，整笔单列为 unplanned_student。
 * 刻意不做负数处理：实签低于计划不属于「差额」，那是没签满，差额在上游已经体现。
 */
type ReconGapDraft = Omit<ReconGapLine, 'key' | 'noteStatus' | 'note'>;

function buildGapBreakdown(planRows: any[], perfRows: any[]): ReconGapLine[] {
  const planByStudent = new Map<string, number>();
  planRows.forEach((r) => {
    const name = String(r.student_name ?? '').trim();
    if (!name) return;
    planByStudent.set(name, round2((planByStudent.get(name) ?? 0) + (Number(r.amount) || 0)));
  });

  const lines: ReconGapDraft[] = [];
  perfRows.forEach((r) => {
    const amount = Number(r.renew_amount) || 0;
    if (amount <= 0) return;
    const student = String(r.student ?? '').trim() || '未标注学生';
    const person = String(r.person ?? '').trim();
    const productType = String(r.product_type ?? '').trim() || '未标注产品';
    const budget = planByStudent.get(student);
    if (budget === undefined) {
      lines.push({
        kind: 'unplanned_student',
        student,
        person,
        productType,
        amount,
        reason: '续费分配里没有这名学生，整笔为超出计划',
      });
    }
  });

  // 有预算的学生：算总实签，超出的部分按产品降序列出
  const actualByStudent = new Map<string, { person: string; rows: { productType: string; amount: number }[] }>();
  perfRows.forEach((r) => {
    const amount = Number(r.renew_amount) || 0;
    if (amount <= 0) return;
    const student = String(r.student ?? '').trim() || '未标注学生';
    if (!planByStudent.has(student)) return;
    const rec = actualByStudent.get(student) ?? { person: String(r.person ?? '').trim(), rows: [] };
    rec.rows.push({ productType: String(r.product_type ?? '').trim() || '未标注产品', amount });
    actualByStudent.set(student, rec);
  });

  actualByStudent.forEach((rec, student) => {
    const budget = planByStudent.get(student) ?? 0;
    const total = round2(rec.rows.reduce((s, x) => s + x.amount, 0));
    const extra = round2(total - budget);
    if (extra <= 0) return;
    rec.rows.sort((a, b) => b.amount - a.amount);
    // 用小班/其他这类非计划内产品解释超额；都解释不了就归到最大那条
    const extras = rec.rows.filter((x) => x.productType === '小班' || x.productType === '其他');
    if (extras.length > 0) {
      extras.forEach((x) => {
        lines.push({
          kind: 'extra_product',
          student,
          person: rec.person,
          productType: x.productType,
          amount: x.amount,
          reason: `${x.productType}不在个性化计划内，属额外签约`,
        });
      });
      return;
    }
    const top = rec.rows[0];
    lines.push({
      kind: 'extra_product',
      student,
      person: rec.person,
      productType: top.productType,
      amount: extra,
      reason: `计划内产品实签超出预算 ${fmtCents(budget)}`,
    });
  });

  return withGapKeys(lines).sort((a, b) => b.amount - a.amount);
}

/**
 * 给每条差额分配稳定 key。同一学生同产品同金额可能出现两行（两笔一模一样的合同），
 * 用 #n 后缀区分；不把行号放进 key，批次重导后同一行还能对上之前的核销记录。
 */
function withGapKeys(lines: ReconGapDraft[]): ReconGapLine[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const base = [line.kind, line.student, line.productType, line.amount.toFixed(2)].join('|');
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { ...line, key: count === 1 ? base : base + '#' + count, noteStatus: 'open' as const, note: '' };
  });
}

/** 读已落库的核销记录；换批次/删批次时随 report 级联清掉，不会串月。 */
function loadGapNotes(reportId: number): Map<string, { status: ReconGapStatus; note: string }> {
  const rows = renewalDb
    .prepare('SELECT gap_key, status, note FROM renewal_recon_note WHERE report_id = ?')
    .all(reportId) as any[];
  const map = new Map<string, { status: ReconGapStatus; note: string }>();
  rows.forEach((row) => {
    const status: ReconGapStatus = row.status === 'explained' ? 'explained' : 'open';
    map.set(String(row.gap_key), { status, note: String(row.note ?? '') });
  });
  return map;
}

/**
 * 人工核销一条差额：标为已解释 / 改回待确认，可附一句备注。
 * 只写 renewal_recon_note，不动 renewal_actual_perf / renewal_plan_allocation，
 * 因此不会悄悄改掉业绩或计划额；recon.pending 仍是报表现场算出的那个数。
 * 返回更新后的完整对账，前端直接用它替换本地状态。
 */
export function setReconGapNote(
  reportId: number,
  gapKey: string,
  status: ReconGapStatus,
  note: string | null | undefined,
  updatedBy: number | null,
): RenewalReconDto {
  const key = String(gapKey ?? '').trim();
  if (!key) throw new Error('缺少差额行标识');
  if (status !== 'open' && status !== 'explained') throw new Error('无效的核销状态');
  const current = getRenewalRecon(reportId);
  if (!current.gapBreakdown.some((line) => line.key === key)) {
    throw new Error('差额行不存在，可能批次已更新，请刷新后重试');
  }
  const text = String(note ?? '')
    .trim()
    .slice(0, 500);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_recon_note (report_id, gap_key, status, note, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ${SQL_NOW})
    ON CONFLICT(report_id, gap_key) DO UPDATE SET
      status = excluded.status,
      note = excluded.note,
      updated_by = excluded.updated_by,
      updated_at = ${SQL_NOW}
  `,
    )
    .run(reportId, key, status, text, updatedBy);
  return getRenewalRecon(reportId);
}

function fmtCents(n: number): string {
  return '¥' + n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

/** 学管「计划 vs 实际」一行：计划来自续费分配 sheet，实际来自个人业绩统计 */
export interface PlanVsActualDto {
  manager: string;
  planAmount: number;
  planStudents: number;
  planKeci: number;
  planHours: number;
  actualAmount: number;
  actualContracts: number;
  /** 实际 - 计划；正数为超额，负数为缺口 */
  gap: number;
  /** 达成率 = 实际 / 计划，计划为 0 时返回 null（不编造 0% 或 100%） */
  rate: number | null;
}

export interface PlanVsActualOverview {
  reportId: number;
  rows: PlanVsActualDto[];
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
  /** 计划里有、业绩里没人认领的金额（分配了但还没签的缺口） */
  unclaimedPlanAmount: number;
  /** 业绩里有、计划里没分配的金额（超出分配口径的签约） */
  unplannedActualAmount: number;
}

/**
 * 计划 vs 实际。
 * 两侧都只按「学管姓名」聚合：续费分配表没有学生 ID，个人业绩统计没有学管字段，
 * 姓名是当前唯一可用且业务上正确的连接键（学管本人就是业绩归属人）。
 * 姓名两侧都要 trim：原表里存在前后空格，直接比会漏行。
 */
export function getPlanVsActual(reportId: number): PlanVsActualOverview {
  const planRows = renewalDb
    .prepare(
      `
    SELECT manager, student_name, keci_count, keshi, amount
    FROM renewal_plan_allocation WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];
  const perfRows = renewalDb
    .prepare(
      `
    SELECT person, person_no, renew_amount FROM renewal_actual_perf WHERE report_id = ?
  `,
    )
    .all(reportId) as any[];

  const norm = (v: unknown) => String(v ?? '').trim();
  // 业绩人员原文本形如「郑淼林(X49763)」，去掉括号工号才是学管姓名
  const stripNo = (v: string) => v.replace(/[（(][^）)]*[）)]/g, '').trim();

  const map = new Map<string, PlanVsActualDto & { students: Set<string> }>();
  const ensure = (manager: string) => {
    const key = manager || '未标注学管';
    let row = map.get(key);
    if (!row) {
      row = {
        manager: key,
        planAmount: 0,
        planStudents: 0,
        planKeci: 0,
        planHours: 0,
        actualAmount: 0,
        actualContracts: 0,
        gap: 0,
        rate: null,
        students: new Set<string>(),
      };
      map.set(key, row);
    }
    return row;
  };

  planRows.forEach((r) => {
    const amount = Number(r.amount) || 0;
    const row = ensure(norm(r.manager));
    row.planAmount = round2(row.planAmount + amount);
    row.planKeci += Number(r.keci_count) || 0;
    row.planHours = round2(row.planHours + (Number(r.keshi) || 0));
    const name = norm(r.student_name);
    if (name) row.students.add(name);
  });

  perfRows.forEach((r) => {
    const amount = Number(r.renew_amount) || 0;
    if (amount <= 0) return;
    const row = ensure(stripNo(norm(r.person)));
    row.actualAmount = round2(row.actualAmount + amount);
    row.actualContracts += 1;
  });

  const rows: PlanVsActualDto[] = [...map.values()]
    .map((r) => {
      const gap = round2(r.actualAmount - r.planAmount);
      return {
        manager: r.manager,
        planAmount: r.planAmount,
        planStudents: r.students.size,
        planKeci: r.planKeci,
        planHours: r.planHours,
        actualAmount: r.actualAmount,
        actualContracts: r.actualContracts,
        gap,
        rate: r.planAmount > 0 ? round2((r.actualAmount / r.planAmount) * 100) : null,
      };
    })
    .sort((a, b) => b.planAmount - a.planAmount);

  const planAmount = round2(rows.reduce((s, r) => s + r.planAmount, 0));
  const actualAmount = round2(rows.reduce((s, r) => s + r.actualAmount, 0));
  // 名字对不上就把差额单独报出来，不摊回任何一个学管头上
  const unclaimedPlanAmount = round2(rows.filter((r) => r.actualAmount === 0).reduce((s, r) => s + r.planAmount, 0));
  const unplannedActualAmount = round2(rows.filter((r) => r.planAmount === 0).reduce((s, r) => s + r.actualAmount, 0));

  return {
    reportId,
    rows,
    totals: {
      planAmount,
      planStudents: new Set(planRows.map((r) => norm(r.student_name)).filter(Boolean)).size,
      planKeci: rows.reduce((s, r) => s + r.planKeci, 0),
      planHours: round2(rows.reduce((s, r) => s + r.planHours, 0)),
      actualAmount,
      actualContracts: rows.reduce((s, r) => s + r.actualContracts, 0),
      gap: round2(actualAmount - planAmount),
      rate: planAmount > 0 ? round2((actualAmount / planAmount) * 100) : null,
    },
    unclaimedPlanAmount,
    unplannedActualAmount,
  };
}

/* ============================ BI 大板 ============================ */

/**
 * 学管名册外的业绩：签单人不是学管（主管代签、教务代录），学管表里没有这个人，
 * 钱自然不进学管达成率。但必须显式说出来 —— 否则「KPI 的合同数比学管明细加总多」
 * 永远像算错账。
 */
export interface BiOffRosterPerf {
  contracts: number;
  amount: number;
  persons: string[];
}

/**
 * 业绩人员列里偶尔混进学习中心 / 部门这类机构行（代收、代录的汇总行），
 * 它不是签单人，说明段里不列出来 —— 否则「谁签的」会写成「小榄龙山学习中心」。
 */
function isOrgRow(person: string): boolean {
  return /(学习中心|校区|分公司|集团|部门)/.test(person);
}

/** 名册外的人按金额从大到小排：说明段只露前几个，先露出来的应该是最有钱的那位 */
function rankOffRosterPersons(byPerson: Map<string, number>): string[] {
  return [...byPerson.entries()]
    .filter(([person]) => person !== '' && !isOrgRow(person))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
    .map(([person]) => person);
}

export interface BiBucket {
  key: string;
  base: number;
  renewed: number;
  rate: number | null;
}

function biRate(base: number, renewed: number): number | null {
  return base > 0 ? (renewed / base) * 100 : null;
}

/** 老师续生率的最小样本：名下学生不到这个数就排到榜尾并标「样本薄」 */
const THIN_TEACHER_STUDENTS = 5;

function biGradeKey(grade: string | null | undefined): string {
  const g = (grade ?? '').trim();
  return g === '' ? '未知年级' : g;
}

/** 热力图格子：一个（行 / 列）组合的基数与命中数 */
export interface BiHeatCell {
  row: string;
  col: string;
  base: number;
  renewed: number;
  rate: number | null;
}

export interface BiHeatRowTotal {
  row: string;
  base: number;
  renewed: number;
  rate: number | null;
}

export interface BiHeatMatrix {
  /** 有数据的年级，按学段顺序；「其他年级」不在这里，默认不展示 */
  rows: string[];
  cols: string[];
  /** 含「其他年级」那一行的格子，前端按需取 */
  cells: BiHeatCell[];
  rowTotals: BiHeatRowTotal[];
  /** 被并进「其他年级」的年级名，方便前端写「另含三年级等 2 个年级」 */
  foldedRows: string[];
  foldedBase: number;
}

/** 年级 × 剩余课时 的双矩阵：续科率按科次，续生率按学生 */
export interface BiHeatmap {
  subject: BiHeatMatrix;
  student: BiHeatMatrix;
  note: string;
}

/**
 * 老师续生率：分母是「这位老师名下有科次的学生」，分子是其中「本月是否续费 = 是」的人。
 *
 * 与 subject.byTeacher 的 studentRate 不是一回事：那边数的是「学生名下有科续了」，
 * 这里数的是「这个学生整生续费了」——续科率看单科动作，续生率看人有没有留下来。
 * 一个学生跟两位老师上课会进两位老师的分母：师生关系本身是多对多，
 * 平摊到老师头上算不出「谁的学生续得多」。
 */
export interface BiRenewTeacherRow {
  teacher: string;
  teacherNo: string | null;
  /** 名下学生数（分母），去重 */
  students: number;
  /** 其中本月续费 = 是（分子） */
  renewed: number;
  /** 名下还没续的人 */
  pending: number;
  /** 名下科次数，用来看样本厚薄 */
  courses: number;
  rate: number | null;
  remainingHours: number;
}

export interface BiOverview {
  /** 这批学生明细的统计月（YYYY-MM）；没有月份的批次为 null */
  month: string | null;
  /** 当月逐日财务营业收入（BI 财务类 / 营业收入日表）；非学管现金流，仅作逐日经营业绩参考 */
  dailyIncome: { month: string | null; rows: OpsDailyIncomePoint[]; fetchedAt: string | null };
  funnel: {
    base: number;
    renewed: number;
    rate: number | null;
    classLast1: number;
    classLast2: number;
    byManager: BiBucket[];
    /** 真学管名册：续科率「学管师」列 + 人工设为学习管理部的人。续生榜默认只看这批人 */
    managerRoster: string[];
    byGrade: BiBucket[];
    /** 老师续生率：学生口径，与续科率的科次口径不同 */
    byTeacher: BiRenewTeacherRow[];
  };
  deposit: {
    coupons: number;
    amount: number;
    paidCount: number;
    paidAmount: number;
    usedCount: number;
    usedAmount: number;
    linkedStudents: number;
    /** 已支付券覆盖、且能在续生率里按学生 ID 找到的人 */
    matchedStudents: number;
    matchedRenewed: number;
    matchedRate: number | null;
    nonDepositBase: number;
    nonDepositRenewed: number;
    nonDepositRate: number | null;
    /** 已支付券覆盖到的学生 ID（去重），用于「已预存 / 未预存」下钻名单 */
    matchedIds: string[];
    byEmployee: { employee: string; coupons: number; amount: number; paid: number; used: number }[];
    byIntendedGrade: { grade: string; coupons: number; amount: number }[];
  };
  subject: {
    /** 科次数：按 (学生 ID, 科目) 去重，同科被 1对1 / 1对多 拆成多行的只算一次 */
    courses: number;
    /** 明细原始行数；比 courses 多出来的就是被产品拆开的行 */
    rawRows: number;
    students: number;
    purple: number;
    green: number;
    none: number;
    unknown: number;
    purpleStudents: number;
    greenStudents: number;
    depositCourses: number;
    depositRenewed: number;
    depositRate: number | null;
    otherCourses: number;
    otherRenewed: number;
    otherRate: number | null;
    bySubject: { subject: string; courses: number; purple: number; green: number; none: number }[];
    byGrade: { grade: string; courses: number; purple: number; green: number; none: number }[];
    /** 科组（数学组 / 文科组 / 理综组）续科率：三大块分开看，别让小学科拉平均 */
    byGroup: SubjectGroupStat[];
    /** 老师个人续科率：紫科次 ÷ 科次数（基数含未知）；一个老师多科组时合并成一行 */
    byTeacher: BiTeacherRow[];
    /** 校区汇总：校区来自该账号该报表月的逐节考勤，未匹配归「未识别校区」 */
    byCampus: SubjectCampusStat[];
    campusNote: string;
  };
  cashflow: {
    /** 当前筛选的归属部门；「全部」表示不筛 */
    department: string;
    /** 业绩人员的部门分布（按人数/金额排序，给筛选芯片用） */
    departments: {
      name: string;
      cashflow: number;
      contracts: number;
      persons: number;
      personalized: number;
      /** 有人员是「按岗位推断」的，芯片上加 * 提示可人工改 */
      inferred: boolean;
    }[];
    /** 每个业绩人员的部门与来源，给「设置归属」弹窗用 */
    personDepartments: { person: string; department: string; source: 'manual' | 'organization' | 'role' }[];
    /** 学管业绩：新签 + 续费 - 退费（净额） */
    total: number;
    /** 现金流入：新签 + 续费，不扣退费 */
    gross: number;
    /** 退费金额（正数） */
    refund: number;
    /** 退费率 = 退费 / 现金流入 */
    refundRate: number | null;
    task: number;
    completion: number | null;
    contracts: number;
    renewedStudents: number;
    tutored: number;
    perStudent: number | null;
    avgOrder: number | null;
    /** live = 实时业绩快照；excel = 批次里粘贴的个人业绩统计 */
    /** 业绩只取 BOSS 同步快照；none 表示尚未同步，不是 Excel 回退。 */
    perfSource: 'live' | 'none';
    /** 实时业绩最后一次同步时刻（UTC+8 文本），excel 口径为 null */
    perfSyncedAt: string | null;
    /** 个性化现金流 = 1对1 + 1对多；班课与其他不计入 */
    personalized: number;
    byProduct: { product: string; amount: number }[];
    byManager: {
      manager: string;
      /** 学管业绩：扣退费后的净额 */
      cashflow: number;
      /** 现金流入：不扣退费 */
      gross: number;
      refund: number;
      refundRate: number | null;
      task: number;
      completion: number | null;
      contracts: number;
      /** 续费学生数 = 分子 */
      renewed: number;
      /** 带生量 = 名下学生（分母），续生率与带生单产都用它 */
      tutored: number;
      /** 续费学生 / 带生量 */
      rate: number | null;
      /** 现金流 / 带生量 */
      perStudent: number | null;
      productCashflow: { one2one: number; one2many: number; small: number; other: number };
    }[];
    /** 学管名册外的签单：不进达成率，单列说明，避免「加总对不上总数」 */
    offRoster: BiOffRosterPerf;
  };
  heatmap: BiHeatmap;
}

/**
 * BI 大板取数：三块（续生 / 续科 / 现金流）共用一份预存口径。
 *
 * 续生率、续科率不走 grid_students（那张表按「学生×科目」摊开，total 342 与
 * 学生明细 232 对不上），直接取 student_funnel / renewal_subject_detail 的去重学生。
 * 预存不单独成板：它是漏斗第一段，用「已支付」券的学生 ID 与后两段联表，
 * 回答「预存的人后来续了没有」。
 */

/** 实时业绩的按人聚合（Boss 同步写入 renewal_live_perf）。没有快照返回 null。 */
interface LivePerfAgg {
  rows: number;
  /** 扣退费后的学管业绩（净额），沿用旧字段名 */
  total: number;
  /** 现金流入：新签 + 续费，不扣退费 */
  gross: number;
  /** 退费金额（正数） */
  refund: number;
  /** 当前口径内的续费合同数（学管达成口径） */
  contracts: number;
  /** 当前口径内的全部合同数（含新签）：部门现金流口径 */
  allContracts: number;
  product: { one2one: number; one2many: number; small: number; other: number };
  byPerson: Map<
    string,
    {
      cash: number;
      gross: number;
      refund: number;
      contracts: number;
      allContracts: number;
      product: { one2one: number; one2many: number; small: number; other: number };
    }
  >;
  /** 全部业绩人员按部门汇总；不受当前筛选影响，用来渲染部门芯片 */
  byDepartment: Map<
    string,
    {
      cash: number;
      gross: number;
      refund: number;
      contracts: Set<string>;
      allContracts: Set<string>;
      persons: Set<string>;
      personalized: number;
      inferred: boolean;
    }
  >;
  personDepartments: Array<{
    person: string;
    department: string;
    source: 'manual' | 'organization' | 'role';
    cashflow: number;
  }>;
  /** 名册外签单：进不了学管榜，但得让人看见 */
  offRoster: BiOffRosterPerf;
  syncedAt: string | null;
}

function liveProductKey(productType: string | null): 'one2one' | 'one2many' | 'small' | 'other' {
  const label = (productType ?? '').trim();
  if (label === '一对一') return 'one2one';
  if (label === '一对多') return 'one2many';
  if (label === '小班') return 'small';
  return 'other';
}

function livePerfAgg(
  reportId: number,
  roster: Set<string>,
  filter?: { department?: string; ctx?: DepartmentContext },
): LivePerfAgg | null {
  const rows = renewalDb
    .prepare(
      `
    SELECT person, student, grade, contract_type, product_type, organization,
           renew_amount, refund_amount, total_amount, fetched_at
    FROM renewal_live_perf WHERE report_id = ? ORDER BY source_row, id
  `,
    )
    .all(reportId) as Array<{
    person: string | null;
    student: string | null;
    grade: string | null;
    contract_type: string | null;
    product_type: string | null;
    organization: string | null;
    renew_amount: number | null;
    refund_amount: number | null;
    total_amount: number | null;
    fetched_at: string | null;
  }>;
  if (rows.length === 0) return null;
  const agg: LivePerfAgg = {
    rows: rows.length,
    total: 0,
    gross: 0,
    refund: 0,
    contracts: 0,
    allContracts: 0,
    product: { one2one: 0, one2many: 0, small: 0, other: 0 },
    byPerson: new Map(),
    byDepartment: new Map(),
    personDepartments: [],
    offRoster: { contracts: 0, amount: 0, persons: [] },
    syncedAt: null,
  };
  const deptFilter = (filter?.department ?? '').trim();
  // 「全部」= 不筛；其它值必须与推断/人工设定的部门逐字相等
  const scoped = deptFilter !== '' && deptFilter !== '全部';
  // 名册只在「学习管理部」这一档有意义：规划部/精品课堂部本来就不在学管表里，
  // 「全部」也不能拿学管名册去筛，否则这两个部门的人会被当成名册外漏掉。
  const managerScope = scoped && deptFilter === '学习管理部';
  const ctx: DepartmentContext = filter?.ctx ?? {
    manual: new Map(),
    managers: new Set(),
    teachers: new Set(),
    roles: new Map(),
    organizations: new Map(),
  };
  // 业绩行上的 signStaffOrganization 只有不是学习中心/校区时才当部门；先建映射，
  // 同一个人多行时以第一条非空为准。
  for (const r of rows) {
    const p = (r.person ?? '').trim();
    const org = (r.organization ?? '').trim();
    if (p !== '' && org !== '' && !ctx.organizations.has(p)) ctx.organizations.set(p, org);
  }
  const personCash = new Map<
    string,
    { department: string; source: 'manual' | 'organization' | 'role'; cashflow: number }
  >();
  // 合同按 (人, 学生, 年级, 类型) 去重，与 Excel 口径同一把尺，见 perfContractKey
  const contractKeys = new Map<string, Set<string>>();
  const allContractKeys = new Map<string, Set<string>>();
  const scopeAllKeys = new Set<string>();
  const offKeys = new Set<string>();
  const offByPerson = new Map<string, number>();
  let offAmount = 0;
  for (const r of rows) {
    const cash = Number(r.total_amount) || 0;
    const refund = Math.abs(Number(r.refund_amount) || 0);
    // Boss 的 total = new + renew - refund；gross 回加退费就是未扣退费的现金流入。
    const gross = Math.round((cash + refund) * 100) / 100;
    const isRenewContract = (Number(r.renew_amount) || 0) > 0;
    // 历史同步里可能有「业绩人员=校区名」的错归属行（见 bossClient.parseBonusStaff），
    // 读时再兜一层：组织名一律当未归属，不计进任何学管的达成率。
    const rawPerson = (r.person ?? '').trim();
    const person = /(学习中心|校区|分公司|事业部)$/.test(rawPerson) ? '' : rawPerson;
    const productKey = liveProductKey(r.product_type);
    // 合同类型要传进去：同样的「运营主任」，续费合同归学管、新签合同归学规。
    const { department, source } = departmentOf(person, ctx, r.contract_type ?? '');
    // BOSS 没给岗位时，未进任何名册的签单人会被保守归到规划部；
    // 学管档里这类身份未明的签单人仍进名册外说明，不静默归到规划部。
    const unknownFallback =
      source === 'role' && !ctx.managers.has(person) && !ctx.teachers.has(person) && !(ctx.roles?.has(person) ?? false);
    if (person !== '' && department !== '' && source !== 'none') {
      const dept = agg.byDepartment.get(department) ?? {
        cash: 0,
        gross: 0,
        refund: 0,
        contracts: new Set<string>(),
        allContracts: new Set<string>(),
        persons: new Set<string>(),
        personalized: 0,
        inferred: false,
      };
      dept.cash += cash;
      dept.gross += gross;
      dept.refund += refund;
      dept.persons.add(person);
      // 部门芯片上的「合同」含新签：规划部、精品课堂部几乎全是新签合同，
      // 只数续费合同会显示 0 份，和旁边的金额对不上。
      dept.allContracts.add(
        perfContractKey(person, String(r.student ?? ''), String(r.grade ?? ''), String(r.contract_type ?? '')),
      );
      if (productKey === 'one2one' || productKey === 'one2many') dept.personalized += cash;
      if (source === 'role') dept.inferred = true;
      agg.byDepartment.set(department, dept);
      const seen = personCash.get(person) ?? { department, source, cashflow: 0 };
      seen.cashflow += cash;
      personCash.set(person, seen);
    }
    // 部门筛选：先按归属部门筛，再谈名册；否则切到规划部会一个人都不剩。
    const unassignedOrgRow = managerScope && person === '';
    if (scoped && department !== deptFilter && !(managerScope && unknownFallback) && !unassignedOrgRow) continue;
    const contractKey = perfContractKey(
      person,
      String(r.student ?? ''),
      String(r.grade ?? ''),
      String(r.contract_type ?? ''),
    );
    if (person !== '' && department !== '') {
      scopeAllKeys.add(contractKey);
      const allBucket = allContractKeys.get(person) ?? new Set<string>();
      allBucket.add(contractKey);
      allContractKeys.set(person, allBucket);
    }
    if (person !== '' && department !== '' && isRenewContract) {
      agg.byDepartment.get(department)?.contracts.add(contractKey);
    }
    // 业绩人员为空的行没法归部门；学管档里名册外的人（主管代签等）单列。
    // 「全部」和规划部/精品课堂部不按学管名册筛，所有签单人都要进总数。
    if (person === '' || (managerScope && !roster.has(person))) {
      offAmount += cash;
      if (person !== '') offByPerson.set(person, (offByPerson.get(person) ?? 0) + cash);
      if (isRenewContract) offKeys.add(contractKey);
      if (r.fetched_at) agg.syncedAt = agg.syncedAt && agg.syncedAt > r.fetched_at ? agg.syncedAt : r.fetched_at;
      continue;
    }
    agg.total += cash;
    agg.gross += gross;
    agg.refund += refund;
    const key = productKey;
    agg.product[key] += cash;
    const bucket = contractKeys.get(person) ?? new Set<string>();
    if (isRenewContract) bucket.add(contractKey);
    contractKeys.set(person, bucket);
    const item = agg.byPerson.get(person) ?? {
      cash: 0,
      gross: 0,
      refund: 0,
      contracts: 0,
      allContracts: 0,
      product: { one2one: 0, one2many: 0, small: 0, other: 0 },
    };
    item.cash += cash;
    item.gross += gross;
    item.refund += refund;
    item.product[key] += cash;
    agg.byPerson.set(person, item);
    if (r.fetched_at) agg.syncedAt = agg.syncedAt && agg.syncedAt > r.fetched_at ? agg.syncedAt : r.fetched_at;
  }
  contractKeys.forEach((bucket, person) => {
    const item = agg.byPerson.get(person);
    if (item) item.contracts = bucket.size;
    agg.contracts += bucket.size;
  });
  allContractKeys.forEach((bucket, person) => {
    const item = agg.byPerson.get(person);
    if (item) item.allContracts = bucket.size;
  });
  agg.allContracts = scopeAllKeys.size;
  agg.total = Math.round(agg.total * 100) / 100;
  agg.gross = Math.round(agg.gross * 100) / 100;
  agg.refund = Math.round(agg.refund * 100) / 100;
  agg.offRoster = {
    contracts: offKeys.size,
    amount: Math.round(offAmount * 100) / 100,
    persons: rankOffRosterPersons(offByPerson),
  };
  agg.personDepartments = [...personCash.entries()]
    .map(([person, value]) => ({
      person,
      department: value.department,
      source: value.source,
      cashflow: Math.round(value.cashflow * 100) / 100,
    }))
    .sort((a, b) => b.cashflow - a.cashflow || a.person.localeCompare(b.person, 'zh-Hans-CN'));
  return agg;
}

/** 产品类型归一成看板上那四个中文标签，下钻与图表共用同一套词 */
export function perfProductLabel(productType: string | null): string {
  const key = liveProductKey(productType);
  if (key === 'one2one') return '1 对 1';
  if (key === 'one2many') return '1 对多';
  if (key === 'small') return '班课';
  return '其他';
}

export interface PerfDetailRow {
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

export interface PerfDetailOverview {
  /** live = BOSS 实时业绩快照；none = 尚未同步 */
  source: 'live' | 'none';
  syncedAt: string | null;
  rows: PerfDetailRow[];
  summary: { rows: number; students: number; total: number; renewTotal: number; refundTotal: number };
}

/**
 * 学生级续费金额明细：现金流卡片点开的「这一笔是谁交的」。
 * 聚合卡片只能告诉你某学管做了多少钱，说不清每笔合同的金额构成，这里是那层合同级证据。
 * 排序按金额降序：先看大单，退费单用颜色标出来。
 */
export function getPerfDetail(
  reportId: number,
  opts: {
    person?: string | null;
    product?: string | null;
    keyword?: string | null;
    department?: string | null;
    userId?: number;
  } = {},
): PerfDetailOverview {
  const live = renewalDb
    .prepare(
      `
    SELECT person, person_no, student, grade, contract_type, product_type,
           new_amount, renew_amount, refund_amount, total_amount, sign_staff, fetched_at
    FROM renewal_live_perf WHERE report_id = ? ORDER BY source_row, id
  `,
    )
    .all(reportId) as any[];

  // 仅展示 BOSS 实时业绩明细。旧 Excel 粘贴批次不再参与明细或合计。
  const source: 'live' | 'none' = live.length > 0 ? 'live' : 'none';
  let syncedAt: string | null = null;
  const rows: PerfDetailRow[] = live.map((r) => ({
    person: String(r.person ?? '').trim() || '未标注业绩人员',
    personNo: r.person_no ?? null,
    student: String(r.student ?? '').trim() || '未标注学生',
    grade: r.grade ?? null,
    contractType: r.contract_type ?? null,
    productType: perfProductLabel(r.product_type),
    newAmount: Number(r.new_amount) || 0,
    renewAmount: Number(r.renew_amount) || 0,
    refundAmount: Number(r.refund_amount) || 0,
    totalAmount: Number(r.total_amount) || 0,
    signStaff: r.sign_staff ?? null,
  }));
  for (const r of live) if (r.fetched_at) syncedAt = syncedAt && syncedAt > r.fetched_at ? syncedAt : r.fetched_at;

  const person = (opts.person ?? '').trim();
  const product = (opts.product ?? '').trim();
  const kw = (opts.keyword ?? '').trim().toLowerCase();
  const department = (opts.department ?? '').trim();
  // 部门归属与现金流看板共用同一份上下文：人工调岗、岗位推断、合同类型兜底规则都一致。
  const deptContext = department && opts.userId != null ? getBiDepartmentContext(reportId, opts.userId) : null;
  const filtered = rows
    .filter((r) => {
      if (person && r.person !== person) return false;
      if (product && r.productType !== product) return false;
      if (deptContext && departmentOf(r.person, deptContext, r.contractType ?? undefined).department !== department)
        return false;
      if (kw && !r.student.toLowerCase().includes(kw) && !r.person.toLowerCase().includes(kw)) return false;
      return true;
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const students = new Set(filtered.map((r) => r.person + '|' + r.student));
  const sum = (pick: (r: PerfDetailRow) => number) =>
    Math.round(filtered.reduce((acc, r) => acc + pick(r), 0) * 100) / 100;
  return {
    source,
    syncedAt,
    rows: filtered,
    summary: {
      rows: filtered.length,
      students: students.size,
      total: sum((r) => r.totalAmount),
      renewTotal: sum((r) => r.renewAmount),
      refundTotal: sum((r) => r.refundAmount),
    },
  };
}

/**
 * Excel 退役后 manager_perf 可能整月为空：用 BI 续生明细里的学管师兜底成行。
 * 否则名册为空 → 实时业绩全被判成名册外，现金流 KPI 会显示 0.00 万。
 * 兜底行只补带生量/已续人数，任务额仍读人工目标表，BI 不提供目标。
 */
function managersFromStudents(reportId: number, userId: number, students: RateStudentDto[]): ManagerPerfDto[] {
  const agg = new Map<string, { tutored: number; renewed: number }>();
  for (const s of students) {
    const name = (s.managerName ?? '').trim();
    if (name === '' || name === '未分配') continue;
    const item = agg.get(name) ?? { tutored: 0, renewed: 0 };
    item.tutored += 1;
    if (s.renewed) item.renewed += 1;
    agg.set(name, item);
  }
  if (agg.size === 0) return [];
  const targets = new Map<string, number>();
  const targetRows = renewalDb
    .prepare('SELECT manager_name, target_amount FROM renewal_manager_target WHERE report_id = ? AND user_id = ?')
    .all(reportId, userId) as Array<{ manager_name: string | null; target_amount: number | null }>;
  for (const t of targetRows) {
    const name = (t.manager_name ?? '').trim();
    if (name !== '' && t.target_amount !== null) targets.set(name, t.target_amount);
  }
  const none = { one2one: null, one2many: null, small: null, other: null };
  return [...agg.entries()].map(([name, v]) => ({
    managerName: name,
    renew: { ...none, total: null },
    newsign: { ...none, total: null },
    renewedCount: v.renewed,
    tutoredCount: v.tutored,
    renewRate: biRate(v.tutored, v.renewed),
    taskAmount: targets.get(name) ?? null,
    importedTaskAmount: null,
    importedTargetAmount: null,
    productTargets: { ...none },
    productCashflow: { ...none, total: null },
    cashflowTotal: null,
    completionRate: null,
    actualStudents: v.tutored,
    perStudent: null,
    avgOrder: null,
    gap80: null,
  }));
}

/** 与 BI 大板同源的人员→部门上下文（含人工归属）：退费趋势等旁路接口也用它，改口径只改这一处。 */
export function getBiDepartmentContext(reportId: number, userId: number): DepartmentContext {
  const students = getRateStudents(reportId);
  const subject = getSubjectRenewal(reportId);
  const managerPerf = managersFromStudents(reportId, userId, students);
  const managerNames = new Set<string>();
  for (const m of managerPerf) {
    const name = (m.managerName ?? '').trim();
    if (name) managerNames.add(name);
  }
  for (const s of students) {
    const name = (s.managerName ?? '').trim();
    if (name && name !== '未分配') managerNames.add(name);
  }
  const teacherNames = new Set<string>();
  for (const row of subject.rows) {
    for (const name of (row.teacher ?? '').trim().split(' / ')) {
      const clean = name.trim();
      if (clean) teacherNames.add(clean);
    }
  }
  const manualDepartments = loadManualDepartments(userId);
  return {
    manual: manualDepartments,
    managers: managerNames,
    teachers: teacherNames,
    roles: new Map(),
    organizations: new Map(),
  };
}

export function getBiOverview(reportId: number, userId: number, opts: { department?: string } = {}): BiOverview {
  const students = getRateStudents(reportId);
  const deposit = getDepositOverview(reportId);
  const reportMonth =
    (
      renewalDb.prepare('SELECT stat_month FROM renewal_report WHERE id = ?').get(reportId) as
        { stat_month: string | null } | undefined
    )?.stat_month ?? null;
  const subject = withSubjectCampus(getSubjectRenewal(reportId), userId, reportMonth);
  // 当月逐日财务营业收入：只读本地快照；源表只到月级的学管现金流不拿来编逐日数。
  const dailyIncome = reportMonth
    ? getOpsDailyIncome(reportMonth, userId)
    : { month: null, rows: [] as OpsDailyIncomePoint[], fetchedAt: null };
  // Excel / 手工粘贴业绩已退役：学管名册、带生量只从 BI 续生明细派生，目标从手工目标表读取。
  // 业绩金额 / 合同只从 BOSS 实时快照读取；未同步时保持空态，绝不混入旧 Excel 批次。
  const managerPerf = managersFromStudents(reportId, userId, students);

  const base = students.length;
  const renewed = students.filter((s) => s.renewed).length;
  const classLast1 = students.filter((s) => s.classLast1 > 0).length;
  const classLast2 = students.filter((s) => s.classLast2 > 0).length;

  const mgrAgg = new Map<string, { base: number; renewed: number }>();
  const gradeAgg = new Map<string, { base: number; renewed: number }>();
  for (const s of students) {
    const mgr = (s.managerName || '').trim() || '未分配';
    const ma = mgrAgg.get(mgr) ?? { base: 0, renewed: 0 };
    ma.base += 1;
    if (s.renewed) ma.renewed += 1;
    mgrAgg.set(mgr, ma);

    const grade = biGradeKey(s.grade);
    const ga = gradeAgg.get(grade) ?? { base: 0, renewed: 0 };
    ga.base += 1;
    if (s.renewed) ga.renewed += 1;
    gradeAgg.set(grade, ga);
  }
  // 学管榜按续生率降序；「未分配」是数据缺口不是学管，直接不进榜
  const byManager: BiBucket[] = [...mgrAgg.entries()]
    .filter(([key]) => key !== '未分配')
    .map(([key, v]) => ({ key, base: v.base, renewed: v.renewed, rate: biRate(v.base, v.renewed) }))
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.base - a.base);
  const byGrade: BiBucket[] = [...gradeAgg.entries()]
    .map(([key, v]) => ({ key, base: v.base, renewed: v.renewed, rate: biRate(v.base, v.renewed) }))
    .sort((a, b) => gradeRank(a.key) - gradeRank(b.key) || b.base - a.base);

  // 预存只认「已支付」；一张券可能挂多个学生，ID 拆开去重后再与续生率联表
  const depositIds = new Set<string>();
  for (const row of deposit.rows) {
    if (row.payStatus !== '已支付') continue;
    for (const token of splitLinkedTokens(row.studentId)) depositIds.add(token);
  }
  const studentById = new Map<string, RateStudentDto>();
  students.forEach((s) => {
    if (s.studentId) studentById.set(s.studentId, s);
  });

  // 老师续生率：一位老师名下的学生里，有多少人整生续费了。
  // 合带的科次在明细里写成「甲 / 乙」，拆开给每位老师各记一个人；
  // 同一个学生在这位老师名下上三科，只算一个人（数人不数科次）。
  const teacherAgg = new Map<
    string,
    {
      teacherNo: string | null;
      students: Set<string>;
      renewed: Set<string>;
      courses: number;
      hours: number;
    }
  >();
  for (const row of subject.rows) {
    const names = ((row.teacher ?? '').trim() || '未标注教师')
      .split(' / ')
      .map((name) => name.trim())
      .filter((name) => name !== '');
    for (const name of names) {
      const item = teacherAgg.get(name) ?? {
        teacherNo: row.teacherNo ?? null,
        students: new Set<string>(),
        renewed: new Set<string>(),
        courses: 0,
        hours: 0,
      };
      if (!item.teacherNo && row.teacherNo) item.teacherNo = row.teacherNo;
      if (row.studentId) {
        item.students.add(row.studentId);
        if (studentById.get(row.studentId)?.renewed) item.renewed.add(row.studentId);
      }
      item.courses += 1;
      item.hours += row.remainingHours ?? 0;
      teacherAgg.set(name, item);
    }
  }
  // 样本 < 5 人的老师排后面：1 个学生 100% 不该压在 15 个学生 87% 上面
  const byTeacher: BiRenewTeacherRow[] = [...teacherAgg.entries()]
    .map(([teacher, v]) => ({
      teacher,
      teacherNo: v.teacherNo,
      students: v.students.size,
      renewed: v.renewed.size,
      pending: v.students.size - v.renewed.size,
      courses: v.courses,
      rate: biRate(v.students.size, v.renewed.size),
      remainingHours: round2(v.hours),
    }))
    .sort((a, b) => {
      const thinA = a.students < THIN_TEACHER_STUDENTS ? 1 : 0;
      const thinB = b.students < THIN_TEACHER_STUDENTS ? 1 : 0;
      return (
        thinA - thinB ||
        (b.rate ?? -1) - (a.rate ?? -1) ||
        b.students - a.students ||
        a.teacher.localeCompare(b.teacher, 'zh-Hans-CN')
      );
    });
  let matchedRenewed = 0;
  const matchedIds: string[] = [];
  depositIds.forEach((id) => {
    const s = studentById.get(id);
    if (!s) return;
    matchedIds.push(id);
    if (s.renewed) matchedRenewed += 1;
  });
  const matchedStudents = matchedIds.length;
  const nonDepositBase = base - matchedStudents;
  const nonDepositRenewed = renewed - matchedRenewed;

  const empAgg = new Map<string, { coupons: number; amount: number; paid: number; used: number }>();
  for (const row of deposit.rows) {
    const key = (row.employee || '').trim() || '未知员工';
    const item = empAgg.get(key) ?? { coupons: 0, amount: 0, paid: 0, used: 0 };
    item.coupons += 1;
    item.amount += row.amount;
    if (row.payStatus === '已支付') item.paid += 1;
    if (row.useStatus === '已使用') item.used += 1;
    empAgg.set(key, item);
  }

  let depositCourses = 0;
  let depositRenewed = 0;
  for (const r of subject.rows) {
    if (!depositIds.has(r.studentId)) continue;
    depositCourses += 1;
    if (r.color === 'purple') depositRenewed += 1;
  }
  const otherCourses = subject.summary.rows - depositCourses;
  const otherRenewed = subject.summary.purpleRows - depositRenewed;

  const gradeSubj = new Map<string, { courses: number; purple: number; green: number; none: number }>();
  for (const r of subject.rows) {
    const key = biGradeKey(r.grade);
    const item = gradeSubj.get(key) ?? { courses: 0, purple: 0, green: 0, none: 0 };
    item.courses += 1;
    item[r.color] += 1;
    gradeSubj.set(key, item);
  }

  // 业绩口径：只取 BOSS 实时快照；任务额来自手工目标表。
  // 快照尚未同步时，金额、合同、产品结构返回明确的空值，不拿旧 Excel 批次冒充当前业绩。
  // 学管名册：现金流、合同数、达成率三者必须同一批人，否则「加总对不上总数」。
  // 名册外签单（主管代签、教务代录）不丢，单独进 offRoster 说明段。
  const roster = new Set(managerPerf.map((m) => (m.managerName || '').trim()).filter((name) => name !== ''));
  // BI 里带生但还没进名册的学管（新人、跨报）也算名册内，避免他们的续费被打成「名册外」。
  for (const s of students) {
    const name = (s.managerName ?? '').trim();
    if (name !== '' && name !== '未分配') roster.add(name);
  }
  // 部门上下文：人工设定 > BOSS 的 signStaffOrganization（仅当它不是学习中心）> 人事主岗位推断。
  // 学管集合来自续生率明细，老师集合来自续科率明细的「老师」列（合带写成「甲 / 乙」，拆开）。
  const managerNames = new Set<string>();
  for (const m of managerPerf) {
    const name = (m.managerName ?? '').trim();
    if (name) managerNames.add(name);
  }
  for (const s of students) {
    const name = (s.managerName ?? '').trim();
    if (name && name !== '未分配') managerNames.add(name);
  }
  const teacherNames = new Set<string>();
  for (const row of subject.rows) {
    for (const name of (row.teacher ?? '').trim().split(' / ')) {
      const clean = name.trim();
      if (clean) teacherNames.add(clean);
    }
  }
  const manualDepartments = loadManualDepartments(userId);
  // 人工把某人设成学习管理部，就把他补进学管名册：否则名册筛不到，设了也不生效。
  for (const [person, dept] of manualDepartments) {
    if (dept === '学习管理部') {
      roster.add(person);
      managerNames.add(person);
    }
  }
  // 学管名册单独一份：不能拿「学生明细里出现过的学管师」当名册，
  // 那正是非学管部人员混进续生榜和现金流的原因。续科率「学管师」列最可信，
  // 只在这一列整列为空时才退回 Excel/学生兜底，不和兜底取并集。
  const subjectRoster = new Set<string>();
  for (const row of subject.rows) {
    const name = (row.manager ?? '').trim();
    if (name !== '' && name !== '未分配') subjectRoster.add(name);
  }
  // 续生明细里也可能出现非学管人员；有续科名册时，以续科「学管师」为唯一学管角色来源。
  // 仅出现在续生明细、不在续科名册的人不按学管归类，避免 BOSS 里他们的其它业绩混进学管档。
  const studentManagers = new Set<string>();
  for (const s of students) {
    const name = (s.managerName ?? '').trim();
    if (name !== '' && name !== '未分配') studentManagers.add(name);
  }
  const authoritativeManagers = subjectRoster.size > 0 ? subjectRoster : studentManagers;
  managerNames.clear();
  for (const name of authoritativeManagers) managerNames.add(name);
  for (const [person, dept] of manualDepartments) {
    if (dept === '学习管理部') {
      managerNames.add(person);
    }
  }
  const managerRoster = new Set<string>(subjectRoster);
  if (managerRoster.size === 0) {
    for (const m of managerPerf) {
      const name = (m.managerName ?? '').trim();
      if (name !== '' && name !== '未分配') managerRoster.add(name);
    }
  }
  for (const [person, dept] of manualDepartments) {
    if (dept === '学习管理部') managerRoster.add(person);
    // 人工改到其它部门的人必须从两份名册里移除：只在 add 上生效会让旧名册继续把他算进学管档。
    if (dept !== '学习管理部') {
      managerRoster.delete(person);
      roster.delete(person);
    }
  }
  const ctx: DepartmentContext = {
    manual: manualDepartments,
    managers: managerNames,
    teachers: teacherNames,
    roles: new Map(),
    organizations: new Map(),
  };
  const requestedDept = (opts.department ?? '').trim();
  // 不传 = 默认学管口径（老调用方与环比都按这个默认走）；显式「全部」才是跨部门总览。
  const selectedDept = requestedDept === '全部' ? '' : requestedDept === '' ? '学习管理部' : requestedDept;
  // 目标与带生量只属于学管；「全部」是跨部门总览，不能拿学管目标当分母。
  const managerScope = selectedDept === '学习管理部';
  // 学管档按「学管名册」算钱：学生明细里的非学管人员不进现金流，去 offRoster。
  // 整月没有 Excel/续科率名册时，退回学生明细里的学管师（BI-only 月份不能归零）。
  const perfRoster = managerScope && managerRoster.size > 0 ? managerRoster : roster;
  const live = livePerfAgg(reportId, perfRoster, { department: selectedDept, ctx });
  const offRoster: BiOffRosterPerf = live ? live.offRoster : { contracts: 0, amount: 0, persons: [] };
  const managerRows = managerScope
    ? managerPerf.filter((m) => {
        const name = (m.managerName ?? '').trim();
        return perfRoster.has(name) && departmentOf(name, ctx).department === selectedDept;
      })
    : [];
  // 目标与带生量只属于学管档；「全部」是跨部门口径，不拿学管目标当分母。
  const totalTask = managerScope ? managerRows.reduce((sum, m) => sum + (m.taskAmount ?? 0), 0) : 0;
  const renewedStudents = managerScope ? managerRows.reduce((sum, m) => sum + (m.renewedCount ?? 0), 0) : 0;
  const tutored = managerScope ? managerRows.reduce((sum, m) => sum + (m.tutoredCount ?? 0), 0) : 0;
  const product = live
    ? {
        one2one: live.product.one2one,
        one2many: live.product.one2many,
        small: live.product.small,
        other: live.product.other,
      }
    : { one2one: 0, one2many: 0, small: 0, other: 0 };
  // 没有 BOSS 快照就没有业绩；目标、带生量仍照常展示，避免把未同步显示成零业绩。
  const totalCash = live ? live.total : 0;
  // 学管档只认续费合同（考核口径）；部门档算全部合同。
  const totalContracts = live ? (managerScope ? live.contracts : live.allContracts) : 0;

  const cashByManager: BiOverview['cashflow']['byManager'] = managerRows.map((m) => {
    const person = (m.managerName || '').trim();
    const hit = live?.byPerson.get(person);
    const cashflow = hit ? hit.cash : 0;
    const gross = hit ? hit.gross : 0;
    const refund = hit ? hit.refund : 0;
    const task = m.taskAmount ?? 0;
    return {
      manager: person,
      cashflow,
      gross,
      refund,
      refundRate: hit && gross > 0 ? (refund / gross) * 100 : null,
      task,
      // 现金流完成率按「未扣退费」口径算：完成率是考核指标，退费不应冲减（gross = cash + refund）。
      completion: hit && task > 0 ? Math.round((hit.gross / task) * 10000) / 100 : null,
      contracts: hit ? hit.contracts : 0,
      renewed: m.renewedCount ?? 0,
      tutored: m.tutoredCount ?? 0,
      rate: (m.tutoredCount ?? 0) > 0 ? ((m.renewedCount ?? 0) / m.tutoredCount!) * 100 : null,
      perStudent: hit && (m.tutoredCount ?? 0) > 0 ? cashflow / m.tutoredCount! : null,
      productCashflow: hit ? { ...hit.product } : { one2one: 0, one2many: 0, small: 0, other: 0 },
    };
  });
  // 人工补进学管名册、但 Excel/BI 里没有学管行的人（例如代签的顾问），
  // 也要有一行，否则明细加总对不上总数。
  if (managerScope && live) {
    const seen = new Set(cashByManager.map((row) => row.manager));
    live.byPerson.forEach((hit, person) => {
      if (seen.has(person)) return;
      cashByManager.push({
        manager: person,
        cashflow: hit.cash,
        gross: hit.gross,
        refund: hit.refund,
        refundRate: hit.gross > 0 ? (hit.refund / hit.gross) * 100 : null,
        task: 0,
        completion: null,
        contracts: hit.contracts,
        renewed: 0,
        tutored: 0,
        rate: null,
        perStudent: null,
        productCashflow: { ...hit.product },
      });
    });
  }
  // 非学管口径（全部 / 规划部 / 精品课堂部）：没有目标也没有带生量，
  // 按业绩人员直接成行，只回答「谁在做钱」，不硬凑达成率。
  if (!managerScope && live) {
    live.byPerson.forEach((hit, person) => {
      cashByManager.push({
        manager: person,
        cashflow: hit.cash,
        gross: hit.gross,
        refund: hit.refund,
        refundRate: hit.gross > 0 ? (hit.refund / hit.gross) * 100 : null,
        task: 0,
        completion: null,
        contracts: hit.allContracts,
        renewed: 0,
        tutored: 0,
        rate: null,
        perStudent: null,
        productCashflow: { ...hit.product },
      });
    });
  }
  const departments = live
    ? [...live.byDepartment.entries()]
        .filter(([, value]) => value.persons.size > 0)
        .map(([name, value]) => {
          // 学管档时，学习管理部这一格要和上面的「学管总业绩」同一把尺：
          // 名册外的签单已经单列进 offRoster，不再重复算进部门芯片，否则点进去数字会变。
          const scoped = managerScope && name === '学习管理部';
          return {
            name,
            cashflow: Math.round((scoped ? live.total : value.cash) * 100) / 100,
            contracts: scoped ? live.contracts : value.allContracts.size,
            persons: scoped ? perfRoster.size : value.persons.size,
            personalized: Math.round((scoped ? product.one2one + product.one2many : value.personalized) * 100) / 100,
            inferred: value.inferred,
          };
        })
        .sort((a, b) => {
          const rank = (name: string) => {
            const index = (DEPARTMENT_NAMES as readonly string[]).indexOf(name);
            return index < 0 ? 99 : index;
          };
          return rank(a.name) - rank(b.name) || b.cashflow - a.cashflow;
        })
    : [];
  // 不再把名册外的业绩人员补成一行：那种行没有目标、没有带生量，
  // 达成率与人均单产全是 —，只会把榜撑长。它们改成卡片下方的 offRoster 说明。
  cashByManager.sort((a, b) => b.cashflow - a.cashflow);

  return {
    funnel: {
      base,
      renewed,
      rate: biRate(base, renewed),
      classLast1,
      classLast2,
      byManager,
      managerRoster: [...managerRoster],
      byGrade,
      byTeacher,
    },
    deposit: {
      coupons: deposit.totalCoupons,
      amount: deposit.totalAmount,
      paidCount: deposit.paid.count,
      paidAmount: deposit.paid.amount,
      usedCount: deposit.used.count,
      usedAmount: deposit.used.amount,
      linkedStudents: deposit.linkedStudents,
      matchedStudents,
      matchedRenewed,
      matchedRate: biRate(matchedStudents, matchedRenewed),
      nonDepositBase,
      nonDepositRenewed,
      nonDepositRate: biRate(nonDepositBase, nonDepositRenewed),
      matchedIds,
      byEmployee: [...empAgg.entries()]
        .map(([employee, v]) => ({ employee, ...v }))
        .sort((a, b) => b.amount - a.amount),
      byIntendedGrade: deposit.byIntendedGrade.map((g) => ({ grade: g.grade, coupons: g.count, amount: g.amount })),
    },
    subject: {
      courses: subject.summary.rows,
      rawRows: subject.summary.rawRows,
      students: subject.summary.students,
      purple: subject.summary.purpleRows,
      green: subject.summary.greenRows,
      none: subject.summary.noneRows,
      unknown: subject.summary.unknownRows,
      purpleStudents: subject.summary.purpleStudents,
      greenStudents: subject.summary.greenStudents,
      depositCourses,
      depositRenewed,
      depositRate: biRate(depositCourses, depositRenewed),
      otherCourses,
      otherRenewed,
      otherRate: biRate(otherCourses, otherRenewed),
      bySubject: subject.bySubject.map((s) => ({
        subject: s.subject,
        courses: s.rows,
        purple: s.purple,
        green: s.green,
        none: s.none,
      })),
      byGrade: [...gradeSubj.entries()]
        .map(([grade, v]) => ({ grade, ...v }))
        .sort((a, b) => gradeRank(a.grade) - gradeRank(b.grade) || b.courses - a.courses),
      byGroup: subject.byGroup,
      byTeacher: subject.byTeacher,
      byCampus: subject.byCampus,
      campusNote: subject.campusNote,
    },
    cashflow: {
      department: selectedDept === '' ? '全部' : selectedDept,
      departments,
      personDepartments: live?.personDepartments ?? [],
      total: totalCash,
      gross: live ? live.gross : totalCash,
      refund: live ? live.refund : 0,
      refundRate: live && live.gross > 0 ? (live.refund / live.gross) * 100 : null,
      task: totalTask,
      // 现金流完成率按未扣退费口径（gross），退费不冲减完成率。
      completion: managerScope && live && totalTask > 0 ? (live.gross / totalTask) * 100 : null,
      contracts: totalContracts,
      renewedStudents,
      tutored,
      perStudent: managerScope && live && tutored > 0 ? totalCash / tutored : null,
      avgOrder: totalContracts > 0 ? totalCash / totalContracts : null,
      perfSource: live ? 'live' : 'none',
      perfSyncedAt: live?.syncedAt ?? null,
      personalized: product.one2one + product.one2many,
      byProduct: [
        { product: '1 对 1', amount: product.one2one },
        { product: '1 对多', amount: product.one2many },
        { product: '班课', amount: product.small },
        { product: '其他', amount: product.other },
      ].sort((a, b) => b.amount - a.amount),
      byManager: cashByManager,
      offRoster,
    },
    heatmap: biHeatmap(students, subject.rows),
    month: reportMonth,
    dailyIncome,
  };
}

/**
 * 三块 BI 视图的「环比」：拿上一批（同用户、更早的统计月份、优先同校区）跑同一套口径。
 *
 * 为什么不复用 /analytics/multi-period：那条链路读的是 legacy grid 快照，
 * 和 BI 大板算的不是同一批表；两页环比各算一套，读的人又要对不上账。
 * 这里直接对上一批调 getBiOverview，保证「环比」和屏幕上的数是同一个函数出来的。
 */
export interface BiCompareSide {
  funnel: { base: number; renewed: number; rate: number | null };
  /** 续科率的分母与三块板一致：科次数（含未知），分子是紫 */
  subject: { courses: number; purple: number; rate: number | null };
  cashflow: { total: number; task: number; completion: number | null; contracts: number; avgOrder: number | null };
}

export interface BiCompare extends BiCompareSide {
  reportId: number;
  statMonth: string | null;
  centerName: string | null;
}

export function getBiCompare(reportId: number, userId: number, opts: { department?: string } = {}): BiCompare | null {
  const current = renewalDb
    .prepare('SELECT stat_month, center_name FROM renewal_report WHERE id = ? AND uploaded_by = ?')
    .get(reportId, userId) as { stat_month: string | null; center_name: string | null } | undefined;
  // 没写统计月份的批次（手工上传、表头认不出月份）没有可比对象，不猜
  if (!current || !current.stat_month) return null;

  const center = (current.center_name ?? '').trim();
  const pickPrevious = (sameCenter: boolean) =>
    renewalDb
      .prepare(
        `SELECT id, stat_month, center_name FROM renewal_report
      WHERE uploaded_by = ? AND stat_month IS NOT NULL AND stat_month < ?
        ${sameCenter ? 'AND center_name = ?' : ''}
      ORDER BY stat_month DESC, uploaded_at DESC, id DESC
      LIMIT 1`,
      )
      .get(...(sameCenter ? [userId, current.stat_month, center] : [userId, current.stat_month])) as
      { id: number; stat_month: string | null; center_name: string | null } | undefined;

  // 先找同校区：跨校区比续生率没有意义（生源结构完全不同）
  const previous = (center ? pickPrevious(true) : undefined) ?? pickPrevious(false);
  if (!previous) return null;

  const overview = getBiOverview(previous.id, userId, { department: opts.department });
  // 空批次不画环比：否则一张没解析出数据的表会把所有指标画成 -100%
  if (overview.funnel.base === 0 && overview.subject.courses === 0 && overview.cashflow.total === 0) return null;

  return {
    reportId: previous.id,
    statMonth: previous.stat_month,
    centerName: previous.center_name,
    funnel: { base: overview.funnel.base, renewed: overview.funnel.renewed, rate: overview.funnel.rate },
    subject: {
      courses: overview.subject.courses,
      purple: overview.subject.purple,
      rate: biRate(overview.subject.courses, overview.subject.purple),
    },
    cashflow: {
      total: overview.cashflow.total,
      task: overview.cashflow.task,
      completion: overview.cashflow.completion,
      contracts: overview.cashflow.contracts,
      avgOrder: overview.cashflow.avgOrder,
    },
  };
}

// 五档，与 BI 的 consume_stage_name 同边界（0-12 / 12-24 并成 0-24）。
// 80 以上单独留一档：那批是续费谈判里最该先谈的囤课户，并进 40+ 会被稀释掉。
const BI_HEAT_COLS = ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上'];

function biHourBucketFromNumber(hours: number): string {
  if (!Number.isFinite(hours)) return '剩余未知';
  if (hours < 24) return '0-24 小时';
  if (hours < 40) return '24-40 小时';
  if (hours < 60) return '40-60 小时';
  if (hours < 80) return '60-80 小时';
  return '80 小时以上';
}

function biHourBucket(segment: string | null): string {
  const label = (segment ?? '').trim();
  if (!label || label === '未知' || label === '—' || label === '-') return '剩余未知';
  const head = /(\d+)/.exec(label);
  if (!head) return '剩余未知';
  return biHourBucketFromNumber(Number(head[1]));
}

/**
 * 科次落在哪一档：优先用剩余小时算，导出的「剩余小时分段」只做兜底。
 * 分段列是导出那一刻的标签，合并同科多产品后必须重算，否则 90h 的人还挂在「0-12」里。
 */
function biHourBucketOf(row: SubjectRenewalDto): string {
  if (row.remainingHours !== null && Number.isFinite(row.remainingHours)) {
    return biHourBucketFromNumber(row.remainingHours);
  }
  return biHourBucket(row.remainingSegment);
}

/**
 * 年级 × 剩余课时 的热力矩阵。
 * minRowBase 以下的年级并成「其他年级」：一行只有 1 个人画出来就是 100% / 0% 的假信号。
 */
function biHeatMatrix(pairs: { grade: string; col: string; renewed: boolean }[], minRowBase = 5): BiHeatMatrix {
  const totals = new Map<string, number>();
  for (const pair of pairs) totals.set(pair.grade, (totals.get(pair.grade) ?? 0) + 1);
  const fold = new Set<string>();
  totals.forEach((base, grade) => {
    if (base < minRowBase) fold.add(grade);
  });
  const rowOf = (grade: string) => (fold.has(grade) ? '其他年级' : grade);

  const agg = new Map<string, { base: number; renewed: number }>();
  const rowAgg = new Map<string, { base: number; renewed: number }>();
  for (const pair of pairs) {
    const row = rowOf(pair.grade);
    const key = row + '\u0000' + pair.col;
    const cell = agg.get(key) ?? { base: 0, renewed: 0 };
    cell.base += 1;
    if (pair.renewed) cell.renewed += 1;
    agg.set(key, cell);

    const rowCell = rowAgg.get(row) ?? { base: 0, renewed: 0 };
    rowCell.base += 1;
    if (pair.renewed) rowCell.renewed += 1;
    rowAgg.set(row, rowCell);
  }

  const allRows = [...rowAgg.keys()].sort(
    (a, b) => gradeRank(a) - gradeRank(b) || rowAgg.get(b)!.base - rowAgg.get(a)!.base,
  );
  // 「其他年级」默认不上屏：cells 仍保留它，前端点「显示」时直接取
  const rows = allRows.filter((row) => row !== '其他年级');
  const cols = BI_HEAT_COLS.filter((col) => [...agg.keys()].some((key) => key.endsWith('\u0000' + col)));
  const cells: BiHeatCell[] = [];
  for (const row of allRows) {
    for (const col of cols) {
      const cell = agg.get(row + '\u0000' + col);
      const base = cell?.base ?? 0;
      const renewed = cell?.renewed ?? 0;
      cells.push({ row, col, base, renewed, rate: base > 0 ? (renewed / base) * 100 : null });
    }
  }
  const rowTotals: BiHeatRowTotal[] = allRows.map((row) => {
    const value = rowAgg.get(row)!;
    return {
      row,
      base: value.base,
      renewed: value.renewed,
      rate: value.base > 0 ? (value.renewed / value.base) * 100 : null,
    };
  });
  const folded = [...fold].sort((a, b) => gradeRank(a) - gradeRank(b));
  return { rows, cols, cells, rowTotals, foldedRows: folded, foldedBase: rowAgg.get('其他年级')?.base ?? 0 };
}

/**
 * 年级 × 剩余课时 双热力图。
 * 续科侧是单科剩余小时；续生侧学生明细没有这列，用该生全部科次剩余小时合计代表「囤课厚度」。
 */
function biHeatmap(students: RateStudentDto[], subjectRows: SubjectRenewalDto[]): BiHeatmap {
  const subjectPairs = subjectRows.map((row) => ({
    grade: biGradeKey(row.grade),
    col: biHourBucketOf(row),
    renewed: row.color === 'purple',
  }));

  const hoursByStudent = new Map<string, number>();
  for (const row of subjectRows) {
    hoursByStudent.set(row.studentId, (hoursByStudent.get(row.studentId) ?? 0) + (row.remainingHours ?? 0));
  }
  // 没有科次明细的学生算不出课时厚度，直接不进矩阵：塞进「未知」列会被读成 100% 或 0%
  let uncoveredStudents = 0;
  const studentPairs: { grade: string; col: string; renewed: boolean }[] = [];
  for (const student of students) {
    const hours = student.studentId ? hoursByStudent.get(student.studentId) : undefined;
    if (hours === undefined) {
      uncoveredStudents += 1;
      continue;
    }
    studentPairs.push({
      grade: biGradeKey(student.grade),
      col: biHourBucketFromNumber(hours),
      renewed: !!student.renewed,
    });
  }

  const note =
    '课时五档：0-24 / 24-40 / 40-60 / 60-80 / 80 小时以上（导出原 0-12、12-24 两档已并成 0-24）；' +
    '续科侧按单科剩余小时算，续生侧按该生全部科次剩余小时合计算' +
    (uncoveredStudents > 0 ? '；' + uncoveredStudents + ' 名学生没有科次明细，不进矩阵。' : '。');

  return {
    subject: biHeatMatrix(subjectPairs),
    student: biHeatMatrix(studentPairs),
    note,
  };
}

/** 老师个人续科率：一行一个老师，口径与科目卡片一致（紫 = 该科次续科=是） */
export interface BiTeacherRow {
  teacher: string;
  teacherNo: string | null;
  /** 名下科次数 */
  courses: number;
  /** 紫：该科次续科=是 */
  purple: number;
  /** 绿：该科没续、但这个学生整体续费了 —— 算该老师的「漏科」 */
  green: number;
  none: number;
  /** 「未知」单列但不从基数里剔除：率 = purple / courses，与页面整体续科率同口径 */
  unknown: number;
  students: number;
  renewedStudents: number;
  /** 科次续科率 = purple / courses（含未知科次） */
  rate: number | null;
  /** 学生续科率 = 名下至少一科续的学生 / 名下学生 */
  studentRate: number | null;
  remainingHours: number;
  renewHours: number;
}

function biTeacherStats(rows: ReadonlyArray<Omit<SubjectRenewalDto, 'nameColor'>>): BiTeacherRow[] {
  interface Acc extends Omit<
    BiTeacherRow,
    'rate' | 'studentRate' | 'students' | 'renewedStudents' | 'remainingHours' | 'renewHours'
  > {
    studentSet: Set<string>;
    renewedSet: Set<string>;
    hours: number;
    renewHours: number;
  }
  const agg = new Map<string, Acc>();
  // 一个老师的一个科次只算一次：同科的多产品行（1对1 + 1对多）对同一位老师是同一件事
  const seenCourse = new Set<string>();
  for (const row of rows) {
    const teacher = (row.teacher ?? '').trim() || '未标注教师';
    const courseKey = teacher + '\u0000' + row.studentId + '\u0000' + (row.subject ?? '');
    if (seenCourse.has(courseKey)) continue;
    seenCourse.add(courseKey);
    const item = agg.get(teacher) ?? {
      teacher,
      teacherNo: row.teacherNo ?? null,
      courses: 0,
      purple: 0,
      green: 0,
      none: 0,
      unknown: 0,
      studentSet: new Set<string>(),
      renewedSet: new Set<string>(),
      hours: 0,
      renewHours: 0,
    };
    item.courses += 1;
    if (row.subjectRenewed === null) item.unknown += 1;
    else item[row.color] += 1;
    if (row.color === 'purple') item.renewedSet.add(row.studentId);
    item.studentSet.add(row.studentId);
    item.hours += row.remainingHours ?? 0;
    item.renewHours += row.renewHours ?? 0;
    if (!item.teacherNo && row.teacherNo) item.teacherNo = row.teacherNo;
    agg.set(teacher, item);
  }
  return (
    [...agg.values()]
      .map((item) => {
        const students = item.studentSet.size;
        return {
          teacher: item.teacher,
          teacherNo: item.teacherNo,
          courses: item.courses,
          purple: item.purple,
          green: item.green,
          none: item.none,
          unknown: item.unknown,
          students,
          renewedStudents: item.renewedSet.size,
          rate: item.courses > 0 ? (item.purple / item.courses) * 100 : null,
          studentRate: students > 0 ? (item.renewedSet.size / students) * 100 : null,
          remainingHours: round2(item.hours),
          renewHours: round2(item.renewHours),
        };
      })
      // 样本 < 5 科次的排后面：1 科次 100% 不该压在 16 科次 75% 上面
      // 学生口径：续科率 = 系统续科学生数 ÷ 去重学生数，样本数量不作为弱化依据（用户指定）
      .sort((a, b) => {
        const sa = a.studentRate ?? -1;
        const sb = b.studentRate ?? -1;
        return sb - sa || b.students - a.students || a.teacher.localeCompare(b.teacher, 'zh-Hans-CN');
      })
  );
}

/* ======================= 洞察：流失预警 / 退费 / 教师产能 / 目标预测 / 预存账龄 ======================= */

/**
 * 三块主视图回答的是「整体怎么样」，这五个小块回答的是「该谁去做什么」。
 * 所有口径都从已有的同步表里读，不重算业务指标：
 * - 流失预警：续生率里「本月未续费」的学生，按剩余课时厚度排序（大课时没续 = 最有价值的挽回对象）
 * - 退费：Boss 合同级退费责任业绩，按学管 / 产品 / 年级归并
 * - 教师产能：科次表里的带生量、续科率 + 课耗表里的实际课时
 * - 目标预测：按已过天数外推月末落点，给学管分配缺口
 * - 预存账龄：建券月份的转化 + 未用券的账龄，回答「券压了多久」
 */

/** 一个待挽回学生：课时厚、没续费、还没停课的最优先 */
export interface InsightRiskStudent {
  studentId: string | null;
  studentName: string;
  manager: string | null;
  grade: string | null;
  /** 该生所有科次剩余课时合计 */
  hours: number;
  /** 未续的科次数 */
  pendingCourses: number;
  subjects: string[];
  teachers: string[];
  /** 上 1 个月 / 上 2 个月是否上课（0/1） */
  classLast1: number;
  classLast2: number;
  /** 至少有一个科次处于停课 */
  stopped: boolean;
  /** 名下已有「已支付」预存券 */
  depositPaid: boolean;
  priority: 'high' | 'normal';
}

export interface InsightRiskOverview {
  summary: {
    pendingStudents: number;
    highHours: number;
    hours: number;
    highHoursAmount: number;
    stopped: number;
    depositCovered: number;
  };
  byManager: { manager: string; pending: number; highHours: number; hours: number }[];
  bySubject: { subject: string; pendingCourses: number; hours: number }[];
  students: InsightRiskStudent[];
}

export interface InsightRefundRow {
  person: string;
  student: string;
  grade: string | null;
  productType: string;
  renewAmount: number;
  refundAmount: number;
  totalAmount: number;
}

export interface InsightRefundOverview {
  summary: {
    contracts: number;
    refundContracts: number;
    renewAmount: number;
    refundAmount: number;
    /** 退费 / 续费金额，百分比 */
    rate: number | null;
    netAmount: number;
  };
  byManager: {
    manager: string;
    renewAmount: number;
    refundAmount: number;
    rate: number | null;
    contracts: number;
    personalizedRenewAmount: number;
    personalizedRefundAmount: number;
    personalizedRate: number | null;
  }[];
  byProduct: { product: string; renewAmount: number; refundAmount: number; rate: number | null }[];
  byGrade: { grade: string; renewAmount: number; refundAmount: number; rate: number | null }[];
  rows: InsightRefundRow[];
}

export interface InsightTeacherRow {
  teacher: string;
  teacherNo: string | null;
  students: number;
  courses: number;
  renewed: number;
  /** 续科率 = 已续科次 / 科次，百分比 */
  rate: number | null;
  remainingHours: number;
  /** 课耗表里的实际课时（按教师姓名匹配） */
  consumeHours: number;
  sessions: number;
  /** 带生量人均剩余课时，衡量「课时厚度」 */
  hoursPerStudent: number | null;
}

export interface InsightTeacherOverview {
  summary: { teachers: number; students: number; courses: number; rate: number | null; consumeHours: number };
  rows: InsightTeacherRow[];
}

export interface InsightForecastOverview {
  statMonth: string;
  total: number;
  task: number;
  completion: number | null;
  daysInMonth: number;
  /** 已过天数；跨月（已结束）记满月，未开始记 0 */
  elapsedDays: number;
  projected: number;
  projectedCompletion: number | null;
  /** 距离任务还差多少（负数表示超额） */
  gap: number;
  /** 时间进度 = 已过天数 / 月天数，百分比 */
  timeProgress: number;
  /** 业绩进度 − 时间进度：正数说明跑在时间前面 */
  paceGap: number;
  /** 剩余天里每天平均要做到多少才能达标 */
  dailyNeed: number | null;
  byManager: { manager: string; cashflow: number; task: number; completion: number | null; gap: number }[];
}

export interface InsightDepositMonth {
  month: string;
  created: number;
  paid: number;
  used: number;
  createdAmount: number;
  paidAmount: number;
  usedAmount: number;
}

export interface InsightDepositOverview {
  months: InsightDepositMonth[];
  aging: { bucket: string; count: number; amount: number }[];
  summary: { unpaid: number; unpaidAmount: number; paidUnused: number; paidUnusedAmount: number };
}

export interface InsightBundle {
  risk: InsightRiskOverview;
  refund: InsightRefundOverview;
  teacher: InsightTeacherOverview;
  forecast: InsightForecastOverview;
  deposit: InsightDepositOverview;
}

const INSIGHT_HIGH_HOURS = 24;

function insightNum(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function insightRate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? (numerator / denominator) * 100 : null;
}

function insightSplit(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '' && part !== 'null');
}

function riskOverview(reportId: number): InsightRiskOverview {
  const rows = renewalDb
    .prepare(
      `SELECT s.student_id AS studentId, s.student_name AS studentName, s.manager AS manager,
            s.grade AS grade, COALESCE(s.class_last1,0) AS classLast1, COALESCE(s.class_last2,0) AS classLast2,
            COALESCE(s.enroll_days,0) AS enrollDays,
            COALESCE(g.hours,0) AS hours, COALESCE(g.pending,0) AS pendingCourses,
            g.subjects AS subjects, g.teachers AS teachers, COALESCE(g.stopped,0) AS stopped
       FROM renewal_student_detail s
       LEFT JOIN (SELECT student_id,
                         SUM(COALESCE(remaining_hours,0)) AS hours,
                         SUM(CASE WHEN subject_renewed = 0 THEN 1 ELSE 0 END) AS pending,
                         GROUP_CONCAT(DISTINCT subject) AS subjects,
                         GROUP_CONCAT(DISTINCT teacher) AS teachers,
                         SUM(CASE WHEN last_month_subject_status = '停课' THEN 1 ELSE 0 END) AS stopped
                    FROM renewal_subject_detail WHERE report_id = ? GROUP BY student_id) g
              ON g.student_id = s.student_id
      WHERE s.report_id = ? AND COALESCE(s.renewed,0) = 0`,
    )
    .all(reportId, reportId) as {
    studentId: string | null;
    studentName: string;
    manager: string | null;
    grade: string | null;
    classLast1: number;
    classLast2: number;
    enrollDays: number;
    hours: number;
    pendingCourses: number;
    subjects: string | null;
    teachers: string | null;
    stopped: number;
  }[];

  const paidIds = new Set<string>(
    (
      renewalDb
        .prepare(
          `SELECT DISTINCT student_id AS id FROM renewal_deposit_coupon
        WHERE report_id = ? AND pay_status = '已支付' AND student_id IS NOT NULL`,
        )
        .all(reportId) as { id: string }[]
    ).map((row) => row.id.trim()),
  );

  const students: InsightRiskStudent[] = rows.map((row) => {
    const stopped = insightNum(row.stopped) > 0;
    const high = row.hours >= INSIGHT_HIGH_HOURS || stopped;
    return {
      studentId: row.studentId,
      studentName: row.studentName,
      manager: row.manager,
      grade: row.grade,
      hours: Math.round(insightNum(row.hours) * 10) / 10,
      pendingCourses: insightNum(row.pendingCourses),
      subjects: insightSplit(row.subjects),
      teachers: insightSplit(row.teachers),
      classLast1: insightNum(row.classLast1),
      classLast2: insightNum(row.classLast2),
      stopped,
      depositPaid: !!row.studentId && paidIds.has(row.studentId.trim()),
      priority: high ? 'high' : 'normal',
    };
  });

  students.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
    if (b.hours !== a.hours) return b.hours - a.hours;
    return a.studentName.localeCompare(b.studentName, 'zh-CN');
  });

  const managerMap = new Map<string, { pending: number; highHours: number; hours: number }>();
  for (const student of students) {
    const key = (student.manager ?? '').trim() || '未标注学管';
    const bucket = managerMap.get(key) ?? { pending: 0, highHours: 0, hours: 0 };
    bucket.pending += 1;
    bucket.hours += student.hours;
    if (student.priority === 'high') bucket.highHours += 1;
    managerMap.set(key, bucket);
  }

  const subjectRows = renewalDb
    .prepare(
      // 未续科次也要去重：同一学生同一科被 1对1 / 1对多 拆成两行时，是一个科次没续，不是两个
      `SELECT subject AS subject, COUNT(DISTINCT student_id) AS pendingCourses, SUM(COALESCE(remaining_hours,0)) AS hours
       FROM renewal_subject_detail
      WHERE report_id = ? AND subject_renewed = 0 AND subject IS NOT NULL
      GROUP BY subject ORDER BY pendingCourses DESC`,
    )
    .all(reportId) as { subject: string | null; pendingCourses: number; hours: number }[];

  const highStudents = students.filter((student) => student.priority === 'high');

  return {
    summary: {
      pendingStudents: students.length,
      highHours: highStudents.length,
      hours: Math.round(students.reduce((sum, student) => sum + student.hours, 0) * 10) / 10,
      highHoursAmount: Math.round(highStudents.reduce((sum, student) => sum + student.hours, 0) * 10) / 10,
      stopped: students.filter((student) => student.stopped).length,
      depositCovered: students.filter((student) => student.depositPaid).length,
    },
    byManager: [...managerMap]
      .map(([manager, value]) => ({ manager, ...value }))
      .sort((a, b) => b.highHours - a.highHours || b.pending - a.pending),
    bySubject: subjectRows.map((row) => ({
      subject: (row.subject ?? '').trim() || '未标注科目',
      pendingCourses: insightNum(row.pendingCourses),
      hours: Math.round(insightNum(row.hours) * 10) / 10,
    })),
    students,
  };
}

function refundOverview(reportId: number): InsightRefundOverview {
  const rows = renewalDb
    .prepare(
      `SELECT COALESCE(person,'') AS person, COALESCE(student,'') AS student, grade AS grade,
            COALESCE(product_type,'') AS productType,
            COALESCE(renew_amount,0) AS renewAmount, COALESCE(refund_amount,0) AS refundAmount,
            COALESCE(total_amount,0) AS totalAmount
       FROM renewal_live_perf WHERE report_id = ?`,
    )
    .all(reportId) as InsightRefundRow[];

  // 没有 BOSS 退费快照时返回空表；历史 Excel 没有退费列，不再用续费额冒充业务结果。

  const refundRows = rows
    .filter((row) => Math.abs(row.refundAmount) > 0.001)
    .sort((a, b) => Math.abs(b.refundAmount) - Math.abs(a.refundAmount));

  const group = <K extends string>(keyOf: (row: InsightRefundRow) => K) => {
    const map = new Map<K, { renewAmount: number; refundAmount: number; contracts: number }>();
    for (const row of rows) {
      const key = keyOf(row);
      const bucket = map.get(key) ?? { renewAmount: 0, refundAmount: 0, contracts: 0 };
      bucket.renewAmount += row.renewAmount;
      bucket.refundAmount += row.refundAmount;
      bucket.contracts += 1;
      map.set(key, bucket);
    }
    return [...map].sort((a, b) => Math.abs(b[1].refundAmount) - Math.abs(a[1].refundAmount));
  };

  const renewAmount = rows.reduce((sum, row) => sum + row.renewAmount, 0);
  const refundAmount = rows.reduce((sum, row) => sum + row.refundAmount, 0);
  const productLabel = (value: string) => (value.trim() === '' ? '未标注产品' : perfProductLabel(value));

  return {
    summary: {
      contracts: rows.length,
      refundContracts: refundRows.length,
      renewAmount,
      refundAmount,
      rate: insightRate(Math.abs(refundAmount), renewAmount),
      netAmount: renewAmount - Math.abs(refundAmount),
    },
    byManager: (() => {
      const map = new Map<
        string,
        { renewAmount: number; refundAmount: number; contracts: number; pRenew: number; pRefund: number }
      >();
      for (const row of rows) {
        const key = row.person || '未标注学管';
        const b = map.get(key) ?? { renewAmount: 0, refundAmount: 0, contracts: 0, pRenew: 0, pRefund: 0 };
        b.renewAmount += row.renewAmount;
        b.refundAmount += row.refundAmount;
        b.contracts += 1;
        const product = liveProductKey(row.productType);
        if (product === 'one2one' || product === 'one2many') {
          b.pRenew += row.renewAmount;
          b.pRefund += row.refundAmount;
        }
        map.set(key, b);
      }
      return [...map]
        .sort((a, b) => Math.abs(b[1].refundAmount) - Math.abs(a[1].refundAmount))
        .map(([manager, v]) => ({
          manager,
          renewAmount: v.renewAmount,
          refundAmount: v.refundAmount,
          contracts: v.contracts,
          rate: insightRate(Math.abs(v.refundAmount), v.renewAmount),
          personalizedRenewAmount: v.pRenew,
          personalizedRefundAmount: v.pRefund,
          personalizedRate: insightRate(Math.abs(v.pRefund), v.pRenew),
        }));
    })(),
    byProduct: group((row) => productLabel(row.productType)).map(([product, value]) => ({
      product,
      renewAmount: value.renewAmount,
      refundAmount: value.refundAmount,
      rate: insightRate(Math.abs(value.refundAmount), value.renewAmount),
    })),
    byGrade: group((row) => (row.grade ?? '').trim() || '未知年级').map(([grade, value]) => ({
      grade,
      renewAmount: value.renewAmount,
      refundAmount: value.refundAmount,
      rate: insightRate(Math.abs(value.refundAmount), value.renewAmount),
    })),
    rows: refundRows,
  };
}

function teacherOverview(reportId: number): InsightTeacherOverview {
  const rows = renewalDb
    .prepare(
      // 先按 (老师, 学生, 科目) 折一层：同一科次的多产品行算一个科次，续了任一行就算这科续了
      `SELECT teacher, teacherNo,
            COUNT(*) AS courses, COUNT(DISTINCT student_id) AS students,
            SUM(renewed) AS renewed, SUM(remaining_hours) AS remainingHours
       FROM (
         SELECT COALESCE(teacher,'') AS teacher, teacher_no AS teacherNo,
                student_id AS student_id, COALESCE(subject,'') AS subject,
                MAX(CASE WHEN COALESCE(subject_renewed,0) = 1 THEN 1 ELSE 0 END) AS renewed,
                SUM(COALESCE(remaining_hours,0)) AS remaining_hours
           FROM renewal_subject_detail WHERE report_id = ?
          GROUP BY COALESCE(teacher_no, teacher), student_id, COALESCE(subject,'')
       )
      GROUP BY teacher, teacherNo`,
    )
    .all(reportId) as {
    teacher: string;
    teacherNo: string | null;
    courses: number;
    students: number;
    renewed: number;
    remainingHours: number;
  }[];

  const consumeRows = renewalDb
    .prepare(
      `SELECT COALESCE(teacher,'') AS teacher, SUM(COALESCE(sessions,0)) AS sessions,
            SUM(COALESCE(actual_hours,0)) AS hours
       FROM renewal_consumption_monthly WHERE report_id = ? GROUP BY teacher`,
    )
    .all(reportId) as { teacher: string; sessions: number; hours: number }[];
  const consumeMap = new Map(consumeRows.map((row) => [row.teacher.trim(), row]));

  const list: InsightTeacherRow[] = rows.map((row) => {
    const consume = consumeMap.get(row.teacher.trim());
    const courses = insightNum(row.courses);
    const students = insightNum(row.students);
    const renewed = insightNum(row.renewed);
    return {
      teacher: row.teacher.trim() || '未标注教师',
      teacherNo: row.teacherNo,
      students,
      courses,
      renewed,
      rate: insightRate(renewed, courses),
      remainingHours: Math.round(insightNum(row.remainingHours) * 10) / 10,
      consumeHours: Math.round(insightNum(consume?.hours) * 10) / 10,
      sessions: insightNum(consume?.sessions),
      hoursPerStudent: students > 0 ? Math.round((insightNum(row.remainingHours) / students) * 10) / 10 : null,
    };
  });

  // 只按带生量排，避免 1 个学生 100% 的教师霸榜；人数太少的不进「产能」视野
  list.sort((a, b) => b.students - a.students || b.courses - a.courses);

  const totalCourses = list.reduce((sum, row) => sum + row.courses, 0);
  const totalRenewed = list.reduce((sum, row) => sum + row.renewed, 0);

  return {
    summary: {
      teachers: list.length,
      students: list.reduce((sum, row) => sum + row.students, 0),
      courses: totalCourses,
      rate: insightRate(totalRenewed, totalCourses),
      consumeHours: Math.round(list.reduce((sum, row) => sum + row.consumeHours, 0) * 10) / 10,
    },
    rows: list,
  };
}

function forecastOverview(reportId: number, userId: number): InsightForecastOverview {
  const overview = getBiOverview(reportId, userId);
  const cashflow = overview.cashflow;

  const monthRow = renewalDb
    .prepare('SELECT MAX(stat_month) AS month FROM renewal_live_perf WHERE report_id = ?')
    .get(reportId) as { month: string | null } | undefined;
  const now = new Date();
  const currentMonth = String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const statMonth = (monthRow?.month ?? '').trim() || currentMonth;

  const [year, month] = statMonth.split('-').map((part) => Number(part));
  const validMonth = Number.isFinite(year) && Number.isFinite(month) && month >= 1 && month <= 12;
  const daysInMonth = validMonth ? new Date(year, month, 0).getDate() : 30;
  let elapsedDays = daysInMonth;
  if (statMonth === currentMonth) elapsedDays = Math.min(now.getDate(), daysInMonth);
  else if (statMonth > currentMonth) elapsedDays = 0;

  const total = cashflow.total;
  const task = cashflow.task;
  const projected = elapsedDays > 0 ? (total / elapsedDays) * daysInMonth : total;

  return {
    statMonth,
    total,
    task,
    completion: cashflow.completion,
    daysInMonth,
    elapsedDays,
    projected: Math.round(projected),
    projectedCompletion: task > 0 ? (projected / task) * 100 : null,
    gap: Math.round(task - total),
    timeProgress: (elapsedDays / daysInMonth) * 100,
    paceGap: (cashflow.completion ?? 0) - (elapsedDays / daysInMonth) * 100,
    dailyNeed:
      elapsedDays < daysInMonth && task > 0
        ? Math.round(Math.max(0, task - total) / Math.max(1, daysInMonth - elapsedDays))
        : null,
    byManager: cashflow.byManager
      .map((row) => ({
        manager: row.manager,
        cashflow: row.cashflow,
        task: row.task,
        completion: row.completion,
        gap: Math.round((row.task ?? 0) - (row.cashflow ?? 0)),
      }))
      .sort((a, b) => b.gap - a.gap),
  };
}

function depositOverview(reportId: number): InsightDepositOverview {
  const rows = renewalDb
    .prepare(
      `SELECT created_at AS createdAt, pay_status AS payStatus, use_status AS useStatus,
            COALESCE(amount,0) AS amount
       FROM renewal_deposit_coupon WHERE report_id = ?`,
    )
    .all(reportId) as {
    createdAt: string | null;
    payStatus: string | null;
    useStatus: string | null;
    amount: number;
  }[];

  const monthMap = new Map<string, InsightDepositMonth>();
  const aging = new Map<string, { count: number; amount: number }>([
    ['0-7 天', { count: 0, amount: 0 }],
    ['8-30 天', { count: 0, amount: 0 }],
    ['31-60 天', { count: 0, amount: 0 }],
    ['60 天以上', { count: 0, amount: 0 }],
  ]);
  const today = Date.now();
  let unpaid = 0;
  let unpaidAmount = 0;
  let paidUnused = 0;
  let paidUnusedAmount = 0;

  for (const row of rows) {
    const created = (row.createdAt ?? '').trim();
    const month = /^\d{4}-\d{2}/.test(created) ? created.slice(0, 7) : '未知月份';
    const bucket = monthMap.get(month) ?? {
      month,
      created: 0,
      paid: 0,
      used: 0,
      createdAmount: 0,
      paidAmount: 0,
      usedAmount: 0,
    };
    const amount = insightNum(row.amount);
    const paid = row.payStatus === '已支付';
    const used = paid && row.useStatus === '已使用';
    bucket.created += 1;
    bucket.createdAmount += amount;
    if (paid) {
      bucket.paid += 1;
      bucket.paidAmount += amount;
    }
    if (used) {
      bucket.used += 1;
      bucket.usedAmount += amount;
    }
    monthMap.set(month, bucket);

    const isUnpaid = row.payStatus === '未支付';
    const isPaidUnused = paid && !used;
    if (isUnpaid) {
      unpaid += 1;
      unpaidAmount += amount;
    }
    if (isPaidUnused) {
      paidUnused += 1;
      paidUnusedAmount += amount;
    }
    if (isUnpaid || isPaidUnused) {
      const stamp = Date.parse(created.replace(' ', 'T'));
      const days = Number.isFinite(stamp) ? Math.floor((today - stamp) / 86400000) : 0;
      const key = days <= 7 ? '0-7 天' : days <= 30 ? '8-30 天' : days <= 60 ? '31-60 天' : '60 天以上';
      const slot = aging.get(key)!;
      slot.count += 1;
      slot.amount += amount;
    }
  }

  return {
    months: [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month)),
    aging: [...aging].map(([bucket, value]) => ({ bucket, ...value })),
    summary: { unpaid, unpaidAmount, paidUnused, paidUnusedAmount },
  };
}

/** 五块洞察一次取齐：前端两个新页共用一份请求，避免各自算出一套数。 */
export function getInsights(reportId: number, userId: number): InsightBundle {
  return {
    risk: riskOverview(reportId),
    refund: refundOverview(reportId),
    teacher: teacherOverview(reportId),
    forecast: forecastOverview(reportId, userId),
    deposit: depositOverview(reportId),
  };
}
