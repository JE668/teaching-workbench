import ExcelJS from 'exceljs';
import { renewalDb, SQL_NOW } from './db.js';
import fs from 'fs';
import { createHash } from 'crypto';
import { log } from '../utils/logger.js';
import { perfContractKey } from './perfContract.js';
import {
  buildColorContext,
  parseTeacherStats,
  parseManagerPerf,
  parseFunnel,
  parseDepositCoupon,
  parsePlanAllocation,
  parseActualPerf,
  parseActualPerfGrid,
  parseCloseEvents,
  parseRemainingHours,
  parseConsumptionMonthly,
  parseLessonSessions,
  parseXukeDetail,
  parseStudentRenewalDetail,
  findSheet,
  SHEET_ALIASES,
  extractReportMeta,
  inspectRenewalWorkbookQuality,
  type GridStatus,
  type RenewalQualityIssue,
} from './parser.js';

/**
 * 续费看板上传服务。
 *
 * 上传一份 xlsx（用户在 Excel 里已做好的续费统计表）→ 事务内解析入库 →
 * 看板页直接查库出图。整批可删，删了就是「重传一遍」。
 */

export interface ReportSummary {
  reportId: number;
  fileName: string;
  fileSize: number;
  statMonth: string | null;
  centerName: string | null;
  rowCount: number;
  errorCount: number;
  status: string;
  uploadedAt: string;
  /**
   * 该批次最近一次成功的 BI 实时同步时刻（UTC+8）。
   * 有它就意味着「续科率 / 续生率明细」不是 Excel 那一刻的快照，而是更近的实时值；
   * 页头据此把数据时刻展示成真实的新鲜度，而不是骗人地显示上传时间。
   */
  biSyncedAt?: string | null;
  /** 同内容重复上传时为 true；新增字段不影响旧调用方。 */
  deduplicated?: boolean;
}

/** 把一行教师统计 + 学生网格入库 */
function insertTeacherStats(reportId: number, rows: ReturnType<typeof parseTeacherStats>): {
  teacherRows: number;
  studentRows: number;
  errors: number;
} {
  const insTeacher = renewalDb.prepare(`
    INSERT INTO teacher_stats
      (report_id, tab, teacher_name, teacher_no, subject_group,
       base_count, prepaid_count, prepaid_rate, renewed_count, renew_rate,
       incentive_gap, extra_json, student_count, sort_order, source_row)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insStudent = renewalDb.prepare(`
    INSERT INTO grid_students
      (report_id, tab, teacher_name, subject_group, teacher_stat_id, student_id,
       student_name, status, slot_index, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let teacherRows = 0;
  let studentRows = 0;

  rows.forEach((row, idx) => {
    const teacherResult = insTeacher.run(
      reportId,
      row.tab,
      row.teacherName || null,
      row.teacherNo ?? null,
      row.subjectGroup ?? null,
      row.baseCount ?? null,
      row.prepaidCount ?? null,
      row.prepaidRate ?? null,
      row.renewedCount ?? null,
      row.renewRate ?? null,
      row.incentiveGap ?? null,
      JSON.stringify(row.extra ?? {}),
      row.students.length,
      idx,
      row.sourceRow
    );
    const teacherStatId = Number(teacherResult.lastInsertRowid);
    teacherRows++;

    for (const s of row.students) {
      insStudent.run(
        reportId, row.tab, row.teacherName || null, row.subjectGroup ?? null,
        teacherStatId, s.studentId ?? null, s.name, s.status as GridStatus, s.slot, row.sourceRow
      );
      studentRows++;
    }
  });

  return { teacherRows, studentRows, errors: 0 };
}

function insertManagerPerf(reportId: number, rows: ReturnType<typeof parseManagerPerf>): number {
  const ins = renewalDb.prepare(`
    INSERT INTO manager_perf
      (report_id, manager_name,
       renew_1v1, renew_1vN, renew_small, renew_other, renew_total,
       newsign_1v1, newsign_1vN, newsign_small, newsign_other, newsign_total,
       renewed_count, tutored_count, renew_rate, task_amount, cashflow_total,
       completion_rate, actual_students, per_student, avg_order, gap_80, source_row)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  rows.forEach(r => {
    ins.run(
      reportId, r.managerName,
      r.renew.one2one ?? null, r.renew.one2many ?? null, r.renew.small ?? null,
      r.renew.other ?? null, r.renew.total ?? null,
      r.newsign.one2one ?? null, r.newsign.one2many ?? null, r.newsign.small ?? null,
      r.newsign.other ?? null, r.newsign.total ?? null,
      r.renewedCount ?? null, r.tutoredCount ?? null, r.renewRate ?? null,
      r.taskAmount ?? null, r.cashflowTotal ?? null, r.completionRate ?? null,
      r.actualStudents ?? null, r.perStudent ?? null, r.avgOrder ?? null,
      r.gap80 ?? null, r.sourceRow
    );
  });
  return rows.length;
}

function insertFunnel(reportId: number, rows: ReturnType<typeof parseFunnel>): number {
  const ins = renewalDb.prepare(`
    INSERT INTO student_funnel
      (report_id, manager_name, student_id, student_name, grade, first_enroll_date,
       enroll_days, coef, type, course_product, class_last1, class_last2, renewed, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  rows.forEach(r => {
    ins.run(
      reportId, r.managerName ?? null, r.studentId ?? null, r.studentName,
      r.grade ?? null, r.firstEnrollDate ?? null, r.enrollDays ?? null,
      r.coef ?? null, r.type ?? null, r.courseProduct ?? null,
      r.classLast1 ?? null, r.classLast2 ?? null, r.renewed ?? null, r.sourceRow
    );
  });
  return rows.length;
}

function insertDepositCoupons(reportId: number, rows: ReturnType<typeof parseDepositCoupon>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_deposit_coupon
      (report_id, employee, amount, created_at, use_status, use_refund_at, contract_no,
       pay_status, student_id, student_name, grade, intended_grade, remark, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.employee, r.amount, r.createdAt, r.useStatus, r.useRefundAt, r.contractNo,
      r.payStatus, r.studentId, r.studentName, r.grade, r.intendedGrade, r.remark, r.sourceRow,
    );
  });
  return rows.length;
}
function insertPlanAllocations(reportId: number, rows: ReturnType<typeof parsePlanAllocation>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_plan_allocation
      (report_id, student_name, grade, manager, subject, teacher, keci_count, keshi, amount,
       amount_1v1, amount_1vmany, amount_class, keshi_per_keci, capacity_per_keci, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.studentName, r.grade, r.manager, r.subject, r.teacher, r.keciCount, r.keshi,
      r.amount, r.amount1v1, r.amount1vMany, r.amountClass, r.keshiPerKeci, r.capacityPerKeci, r.sourceRow,
    );
  });
  return rows.length;
}

function insertActualPerfs(reportId: number, rows: ReturnType<typeof parseActualPerf>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_actual_perf
      (report_id, person, person_no, contract_type, student, contract_grade, product_type,
       new_amount, renew_amount, total_amount, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.person, r.personNo, r.contractType, r.student, r.contractGrade, r.productType,
      r.newAmount, r.renewAmount, r.totalAmount, r.sourceRow,
    );
  });
  return rows.length;
}

function insertCloseEvents(reportId: number, rows: ReturnType<typeof parseCloseEvents>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_close_event
      (report_id, student_name, student_id, subject, manager, teacher, month, status, grade, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.studentName, r.studentId, r.subject, r.manager, r.teacher, r.month, r.status, r.grade, r.sourceRow,
    );
  });
  return rows.length;
}

/** 续科率科次明细入库（学生×科目，紫绿染色的唯一事实来源） */
function insertSubjectDetails(reportId: number, rows: ReturnType<typeof parseXukeDetail>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_subject_detail
      (report_id, student_id, student_name, teacher, teacher_no, manager, grade, subject_group,
       big_subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
       course_product, subject_renewed, renew_product, renew_hours, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.studentId, r.studentName, r.teacher, r.teacherNo, r.manager, r.grade,
      r.subjectGroup, r.bigSubjectGroup, r.subject, r.remainingHours, r.remainingSegment,
      r.lastMonthSubjectStatus, r.courseProduct, r.subjectRenewed, r.renewProduct,
      r.renewHours, r.sourceRow,
    );
  });
  return rows.length;
}

/** 续生率学生明细入库（系统导出的学生粒度续费事实） */
function insertStudentDetails(reportId: number, rows: ReturnType<typeof parseStudentRenewalDetail>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_student_detail
      (report_id, student_id, student_name, manager, grade, first_enroll_date, enroll_days,
       coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.studentId, r.studentName, r.manager, r.grade, r.firstEnrollDate,
      r.enrollDays, r.coef, r.type, r.courseProduct, r.classLast1, r.classLast2,
      r.renewed, r.renewTime, r.sourceRow,
    );
  });
  return rows.length;
}

function insertRemainingHours(reportId: number, rows: ReturnType<typeof parseRemainingHours>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_remaining_hours
      (report_id, student_name, student_id, grade, school, subject, student_status, subject_status,
       remaining_hours, stop_date, manager, manager_no, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.studentName, r.studentId, r.grade, r.school, r.subject, r.studentStatus, r.subjectStatus,
      r.remainingHours, r.stopDate, r.manager, r.managerNo, r.sourceRow,
    );
  });
  return rows.length;
}

function insertConsumptionMonthly(reportId: number, rows: ReturnType<typeof parseConsumptionMonthly>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_consumption_monthly
      (report_id, month, teacher, sessions, scheduled_hours, actual_hours, unsettled, unsettled_hours)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(reportId, r.month, r.teacher, r.sessions, r.scheduledHours, r.actualHours, r.unsettled, r.unsettledHours);
  });
  return rows.length;
}

function insertLessonSessions(reportId: number, rows: ReturnType<typeof parseLessonSessions>): number {
  const ins = renewalDb.prepare(
    `INSERT INTO renewal_lesson_session
      (report_id, course_id, lesson_date, lesson_month, student_id, student_name, grade, manager,
       teacher, subject_group, subject, product_type, scheduled_hours, actual_hours, status, attendance, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  rows.forEach(r => {
    ins.run(
      reportId, r.courseId, r.lessonDate, r.lessonMonth, r.studentId, r.studentName, r.grade, r.manager,
      r.teacher, r.subjectGroup, r.subject, r.productType, r.scheduledHours, r.actualHours,
      r.status, r.attendance, r.sourceRow,
    );
  });
  return rows.length;
}
/**
 * 解析并入库一份续费统计表。整个流程在一个事务里：
 * 任何一步失败就把 renewal_report 状态置 failed 并回滚明细。
 */
/**
 * 解析并入库一份续费统计表。
 *
 * 两步走：
 *   1) 先在事务**外**做异步的 xlsx 解析（exceljs load 是 async）。
 *   2) 再在同步事务里批量插入。better-sqlite3 的事务回调必须是同步函数——
 *      若把 async 回调塞进去，事务会在解析完成前就 commit，插进去的明细是空壳。
 */
function toReportSummary(row: any, deduplicated = false): ReportSummary {
  return {
    reportId: row.id,
    fileName: row.file_name,
    fileSize: row.file_size,
    statMonth: row.stat_month,
    centerName: row.center_name,
    rowCount: row.row_count ?? 0,
    errorCount: row.error_count ?? 0,
    status: row.status,
    uploadedAt: row.uploaded_at,
    deduplicated,
  };
}

function findReportByHash(fileHash: string, userId: number): ReportSummary | null {
  const row = renewalDb.prepare(`
    SELECT * FROM renewal_report
    WHERE file_hash = ? AND uploaded_by = ?
      AND status IN ('committed', 'committed_with_warnings', 'rejected', 'failed')
    ORDER BY id DESC LIMIT 1
  `).get(fileHash, userId);
  return row ? toReportSummary(row, true) : null;
}

function isFileHashConflict(err: unknown): boolean {
  return err instanceof Error && err.message.includes('renewal_report.file_hash');
}

// 同一 Node 进程内的并发上传共享首个解析 Promise；数据库唯一索引再兜底多实例竞争。
const activeImports = new Map<string, Promise<ReportSummary>>();

async function runRenewalImport(
  buffer: Buffer,
  fileName: string,
  fileSize: number,
  uploadedBy: number,
  fileHash: string,
): Promise<ReportSummary> {
  const insReport = renewalDb.prepare(`
    INSERT INTO renewal_report (file_name, file_size, file_hash, uploaded_by, uploaded_at, status)
    VALUES (?, ?, ?, ?, ${SQL_NOW}, 'processing')
  `);
  const insError = renewalDb.prepare(`
    INSERT INTO renewal_import_error
      (report_id, sheet_name, row_number, column_number, field_name,
       error_type, severity, error_message, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertIssue = (reportId: number, issue: RenewalQualityIssue): void => {
    insError.run(
      reportId, issue.sheetName, issue.rowNumber, issue.columnNumber, issue.fieldName,
      issue.errorType, issue.severity, issue.errorMessage,
      issue.details ? JSON.stringify(issue.details) : null,
    );
  };

  let reportId = 0;
  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs 与 Node 的 Buffer 类型声明不同，运行时使用同一份 Buffer 字节。
    await workbook.xlsx.load(
      buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error({ err: msg }, '续费 xlsx 工作簿解析失败');
    const publicMessage = 'xlsx 解析失败：文件不是有效的工作簿或内容已损坏';
    try {
      const recordFailure = renewalDb.transaction(() => {
        const info = insReport.run(fileName, fileSize, fileHash, uploadedBy);
        reportId = Number(info.lastInsertRowid);
        insertIssue(reportId, {
          errorType: 'xlsx_parse_error', severity: 'error', sheetName: null,
          rowNumber: null, columnNumber: null, fieldName: null,
          errorMessage: publicMessage,
        });
        renewalDb.prepare(`
          UPDATE renewal_report SET status = 'failed', error_count = 1, note = ? WHERE id = ?
        `).run(publicMessage, reportId);
      });
      recordFailure();
    } catch (recordErr) {
      if (isFileHashConflict(recordErr)) {
        const duplicate = findReportByHash(fileHash, uploadedBy);
        if (duplicate) return duplicate;
      }
      throw recordErr;
    }
    throw new Error(publicMessage);
  }

  const meta = extractReportMeta(workbook);
  const colorCtx = buildColorContext(workbook);
  const parsedTeachers = parseTeacherStats(workbook, colorCtx);
  const parsedPerf = parseManagerPerf(workbook);
  const parsedFunnel = parseFunnel(workbook);
  const parsedDeposits = parseDepositCoupon(workbook);
  const parsedPlan = parsePlanAllocation(workbook);
  const parsedActual = parseActualPerf(workbook);
  const parsedClose = parseCloseEvents(workbook);
  const parsedRemaining = parseRemainingHours(workbook);
  const parsedConsumption = parseConsumptionMonthly(workbook);
  const parsedLessons = parseLessonSessions(workbook);
  // 原始导出表：学生×科目 科次明细 + 学生粒度续生明细（导出值是真值，不含公式）
  const parsedSubjects = parseXukeDetail(workbook);
  const parsedStudentDetails = parseStudentRenewalDetail(workbook);
  const parsedSubjectsMissing = findSheet(workbook, SHEET_ALIASES.xuke.aliases, SHEET_ALIASES.xuke.fingerprints) === null;
  const parsedStudentDetailsMissing = findSheet(workbook, SHEET_ALIASES.funnel.aliases, SHEET_ALIASES.funnel.fingerprints) === null;
  const issues = inspectRenewalWorkbookQuality(
    workbook, parsedTeachers, parsedPerf, parsedFunnel,
  );
  // 原始导出必须认得出主表；认不出说明 sheet 改名或传错表型，整批为空却标 committed 会误导看板。
  // 注意只判「表在不在」，不判「有没有行」：真实导出存在有表无行的情况，不能因此拒绝。
  if (parsedSubjectsMissing || parsedStudentDetailsMissing) {
    issues.push({
      errorType: 'export_sheet_missing',
      severity: 'error',
      sheetName: parsedSubjectsMissing ? '续科率' : '续生率',
      rowNumber: null,
      columnNumber: null,
      fieldName: null,
      errorMessage: `缺少「${parsedSubjectsMissing ? '续科率' : '续生率'}」主表，本批不导入`,
    });
  }
  const hasErrors = issues.some((issue) => issue.severity === 'error');
  // formula_cache_missing 和 formula_error（如汇总行的 #DIV/0!）是预期行为，不应阻塞 committed 状态
  const nonBlockingWarningTypes = new Set(['formula_cache_missing', 'formula_error']);
  const hasBlockingWarnings = issues.some(
    (issue) => issue.severity === 'warning' && !nonBlockingWarningTypes.has(issue.errorType),
  );
  const status = hasErrors
    ? 'rejected'
    : hasBlockingWarnings ? 'committed_with_warnings' : 'committed';

  const run = renewalDb.transaction(() => {
    const info = insReport.run(fileName, fileSize, fileHash, uploadedBy);
    reportId = Number(info.lastInsertRowid);
    renewalDb.prepare('UPDATE renewal_report SET stat_month = ?, center_name = ? WHERE id = ?')
      .run(meta.statMonth, meta.centerName, reportId);

    let rowCount = 0;
    if (!hasErrors) {
      const teacherRows = insertTeacherStats(reportId, parsedTeachers);
      const perfRows = insertManagerPerf(reportId, parsedPerf);
      const funnelRows = insertFunnel(reportId, parsedFunnel);
      const depositRows = insertDepositCoupons(reportId, parsedDeposits);
      const planRows = insertPlanAllocations(reportId, parsedPlan);
      const actualRows = insertActualPerfs(reportId, parsedActual);
      const closeRows = insertCloseEvents(reportId, parsedClose);
      const remainingRows = insertRemainingHours(reportId, parsedRemaining);
      const consumptionRows = insertConsumptionMonthly(reportId, parsedConsumption);
      const lessonRows = insertLessonSessions(reportId, parsedLessons);
      const subjectRows = insertSubjectDetails(reportId, parsedSubjects);
      const studentDetailRows = insertStudentDetails(reportId, parsedStudentDetails);
      rowCount = teacherRows.teacherRows + teacherRows.studentRows + perfRows + funnelRows + depositRows
        + planRows + actualRows + closeRows + remainingRows + consumptionRows
        + subjectRows + studentDetailRows + lessonRows;
      log.info({
        reportId, rowCount, teacherRows: teacherRows.teacherRows, perfRows, funnelRows, depositRows,
        planRows, actualRows, closeRows, remainingRows, consumptionRows,
        subjectRows, studentDetailRows, lessonRows, meta, status,
      }, '续费统计表已导入');
    }
    for (const issue of issues) insertIssue(reportId, issue);
    renewalDb.prepare(`
      UPDATE renewal_report SET row_count = ?, error_count = ?, status = ? WHERE id = ?
    `).run(rowCount, issues.length, status, reportId);
    // 覆盖式上传：同一账号只保留最新一批。旧批次的明细表都挂在 renewal_report(id)
    // 的 FK CASCADE 上，删主行即可整批清空；失败的批次（rejected）也一并清掉，
    // 免得下拉里堆一串同名文件让用户不知道看哪份。
    renewalDb.prepare('DELETE FROM renewal_report WHERE uploaded_by = ? AND id <> ?')
      .run(uploadedBy, reportId);
  });
  try {
    run();
  } catch (err) {
    if (isFileHashConflict(err)) {
      const duplicate = findReportByHash(fileHash, uploadedBy);
      if (duplicate) return duplicate;
    }
    throw err;
  }

  const row = renewalDb.prepare('SELECT * FROM renewal_report WHERE id = ?').get(reportId);
  return toReportSummary(row);
}

export async function importRenewalFile(
  filePath: string,
  fileName: string,
  fileSize: number,
  uploadedBy: number
): Promise<ReportSummary> {
  const buffer = fs.readFileSync(filePath);
  const fileHash = createHash('sha256').update(buffer).digest('hex');

  const importKey = `${uploadedBy}:${fileHash}`;
  const active = activeImports.get(importKey);
  if (active) return { ...await active, deduplicated: true };
  const existing = findReportByHash(fileHash, uploadedBy);
  if (existing) return existing;

  const task = runRenewalImport(buffer, fileName, fileSize, uploadedBy, fileHash);
  activeImports.set(importKey, task);
  try {
    return await task;
  } finally {
    if (activeImports.get(importKey) === task) activeImports.delete(importKey);
  }
}
/** 所有续费读取都先经过所有者校验；历史未绑定所有者的数据默认隐藏。 */
/**
 * 网页复制的个人业绩统计写入某一批次：整块替换这批的业绩行。
 *
 * 为什么是替换而不是追加：网页上那份表就是这一批的全量业绩，粘贴两次不该翻倍。
 * 返回合同数用 perfContractKey 去重 —— 与两个看板同一把尺（一人一学生一年级一份合同）。
 */
export interface ActualPerfPasteResult {
  reportId: number;
  rows: number;
  contracts: number;
  amount: number;
  persons: number;
}

export function replaceActualPerfFromGrid(reportId: number, userId: number, grid: string[][]): ActualPerfPasteResult {
  if (!ownsReport(reportId, userId)) throw new Error('批次不存在或不属于当前用户');
  const rows = parseActualPerfGrid(grid);
  if (rows.length === 0) {
    throw new Error('没有从粘贴内容里认出业绩行：请从网页表格连表头一起复制（表头要有「业绩人员」）');
  }
  const run = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_actual_perf WHERE report_id = ?').run(reportId);
    insertActualPerfs(reportId, rows);
  });
  run();
  const keys = new Set<string>();
  let amount = 0;
  const persons = new Set<string>();
  rows.forEach(row => {
    keys.add(perfContractKey(row.person, row.student, row.contractGrade, row.contractType));
    amount += row.totalAmount;
    persons.add(row.person);
  });
  log.info({ reportId, rows: rows.length, contracts: keys.size }, '个人业绩粘贴入库');
  return {
    reportId,
    rows: rows.length,
    contracts: keys.size,
    amount: Math.round(amount * 100) / 100,
    persons: persons.size,
  };
}
export function ownsReport(reportId: number, userId: number): boolean {
  return renewalDb.prepare('SELECT 1 FROM renewal_report WHERE id = ? AND uploaded_by = ?').get(reportId, userId) !== undefined;
}

/** 取当前用户最新一份已提交的报表 id；没有则 null */
export function latestReportId(userId: number): number | null {
  const row = renewalDb.prepare(`
    SELECT id FROM renewal_report
    WHERE uploaded_by = ? AND status IN ('committed', 'committed_with_warnings')
    ORDER BY uploaded_at DESC, id DESC LIMIT 1
  `).get(userId) as { id: number } | undefined;
  return row?.id ?? null;
}

/** 列出当前用户的报表批次（最新在前） */
export function listReports(userId: number): ReportSummary[] {
  const rows = renewalDb.prepare(`
    SELECT r.id, r.file_name, r.file_size, r.stat_month, r.center_name, r.row_count,
           r.error_count, r.status, r.uploaded_at,
           (SELECT MAX(s.fetched_at) FROM renewal_bi_sync s
             WHERE s.report_id = r.id AND s.status = 'succeeded') AS bi_synced_at
    FROM renewal_report r WHERE r.uploaded_by = ?
    -- 按统计月倒序，不是按上传时间：历史月份补进来时「上传时间」全是今天，
    -- 按上传时间排会让下拉框变成 2022-08 → 2015-02 → 2026-12 这种乱序。
    ORDER BY r.stat_month DESC, r.uploaded_at DESC, r.id DESC
  `).all(userId) as any[];
  return rows.map(r => ({
    reportId: r.id,
    fileName: r.file_name,
    fileSize: r.file_size,
    statMonth: r.stat_month,
    centerName: r.center_name,
    rowCount: r.row_count,
    errorCount: r.error_count,
    status: r.status,
    uploadedAt: r.uploaded_at,
    biSyncedAt: r.bi_synced_at ?? null,
  }));
}

/** 整批删除（明细随 FK CASCADE 一起删） */
export function deleteReport(reportId: number, userId: number): boolean {
  const info = renewalDb.prepare('DELETE FROM renewal_report WHERE id = ? AND uploaded_by = ?').run(reportId, userId);
  return info.changes > 0;
}
