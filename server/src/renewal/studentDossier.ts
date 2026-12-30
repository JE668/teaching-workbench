import { renewalDb } from './db.js';
import { RenewalActionError } from './actionService.js';
import { assertOwnedReport, type ActionLedgerRecord } from './actionLedger.js';
import { getActionList, type ActionListItem } from './actionList.js';
import { isoToday } from './biPlan.js';

/** 学生续费档案：所有分块都标明来源、快照时间和缺失状态；没有记录的块不补零。 */
export type DossierBlockStatus = 'ok' | 'missing' | 'no_record' | 'unlinked';
export interface DossierBlockMeta {
  status: DossierBlockStatus;
  source: string;
  cutoff: string | null;
  reason: string | null;
}
export interface DossierSubjectRate {
  subject: string;
  subjectGroup: string | null;
  teacher: string | null;
  remainingHours: number | null;
  lastMonthStatus: string | null;
  courseProduct: string | null;
  renewed: boolean | null;
  renewProduct: string | null;
  renewHours: number | null;
}
export interface DossierRates extends DossierBlockMeta {
  subjectRows: DossierSubjectRate[];
  student: {
    renewed: boolean | null;
    renewTime: string | null;
    firstEnrollDate: string | null;
    courseProduct: string | null;
    type: string | null;
    classLast1: string | null;
    classLast2: string | null;
  } | null;
}
export interface DossierCoupon {
  id: number;
  employee: string | null;
  amount: number;
  createdAt: string | null;
  useStatus: string | null;
  useRefundAt: string | null;
  contractNo: string | null;
  payStatus: string | null;
  grade: string | null;
  intendedGrade: string | null;
  remark: string | null;
}
export interface DossierDeposit extends DossierBlockMeta {
  rows: DossierCoupon[];
  fallbackFromReportId: number | null;
  reportCouponCount: number;
}
export interface DossierPerformance extends DossierBlockMeta {
  idLinked: false;
  rows: Array<{
    person: string | null;
    statMonth: string | null;
    contractType: string | null;
    productType: string | null;
    student: string | null;
    grade: string | null;
    newAmount: number;
    renewAmount: number;
    totalAmount: number;
    fetchedAt: string | null;
  }>;
}
export interface DossierBalance extends DossierBlockMeta {
  snapshotDate: string | null;
  registerSnapshotDate: string | null;
  register: {
    school: string | null;
    studentStatus: string | null;
    oooStatus: string | null;
    otmStatus: string | null;
    restQuantity: number | null;
  } | null;
  subjectRows: Array<{
    subject: string;
    subjectStatus: string | null;
    courseProduct: string | null;
    remainingHours: number;
    changeDate: string | null;
  }>;
  totals: {
    subjectHours: number;
    registerHours: number | null;
    studentHours: number | null;
    studentSource: 'register' | 'subject-sum' | 'none';
    unallocatedHours: number | null;
    pendingContractHours: number;
    hasUnallocatedContract: boolean;
  };
}
export interface DossierPlanSubject {
  subject: string;
  teacher: string | null;
  productType: string | null;
  studentStatus: string | null;
  chargeStatus: string | null;
  courseNum: number;
  planHours: number;
}
export interface DossierPlanWeek {
  weekStart: string;
  weekEnd: string | null;
  plannedHours: number;
  courseNum: number;
  fetchedAt: string | null;
  rows: DossierPlanSubject[];
}
export interface DossierPlans extends DossierBlockMeta {
  weeks: DossierPlanWeek[];
  idLinked: true;
}
export interface DossierAttendanceRow {
  courseId: string | null;
  courseDate: string | null;
  courseTime: string | null;
  durationHours: number | null;
  subject: string | null;
  teacherName: string | null;
  managerName: string | null;
  attendStatus: string | null;
  exceptionName: string | null;
  attended: boolean | null;
  charged: boolean | null;
  paidAt: string | null;
  campus: string | null;
}
export interface DossierAttendance extends DossierBlockMeta {
  snapshotDate: string | null;
  statMonth: string | null;
  rows: DossierAttendanceRow[];
  chargedHours: number;
}
export interface DossierActions extends DossierBlockMeta {
  items: ActionListItem[];
  records: ActionLedgerRecord[];
}
export interface StudentDossier {
  reportId: number;
  studentId: string;
  date: string;
  generatedAt: string;
  report: { statMonth: string | null; centerName: string | null; uploadedAt: string | null };
  identity: { name: string; grade: string | null; manager: string | null; sources: string[] };
  blocks: {
    rates: DossierRates;
    deposit: DossierDeposit;
    performance: DossierPerformance;
    balance: DossierBalance;
    plans: DossierPlans;
    attendance: DossierAttendance;
    actions: DossierActions;
  };
}

function clean(value: unknown): string {
  return value === null || value === undefined
    ? ''
    : String(value)
        .replace(/\u3000/g, ' ')
        .trim();
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
function numeric(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}
function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function boolOrNull(value: unknown): boolean | null {
  return value === null || value === undefined ? null : Number(value) === 1;
}
function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return parsed.getFullYear() + '-' + pad(parsed.getMonth() + 1) + '-' + pad(parsed.getDate()) === value ? value : null;
}
function tokensOf(raw: unknown): string[] {
  return clean(raw)
    .split(/[,，、;；/]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function getStudentDossier(
  reportId: number,
  userId: number,
  rawStudentId: unknown,
  dateInput?: unknown,
): StudentDossier {
  assertOwnedReport(reportId, userId);
  const studentId = typeof rawStudentId === 'string' ? rawStudentId.trim() : '';
  const hasControl = Array.from(studentId).some((ch) => ch.charCodeAt(0) < 0x20);
  if (!studentId || studentId.length > 128 || hasControl)
    throw new RenewalActionError('studentId 不能为空且长度不超过 128');
  const date = validDate(dateInput) ?? isoToday();
  const report = renewalDb
    .prepare('SELECT stat_month, center_name, uploaded_at FROM renewal_report WHERE id = ? AND uploaded_by = ?')
    .get(reportId, userId) as { stat_month: string | null; center_name: string | null; uploaded_at: string | null };
  const nameParts: Array<string | null> = [];
  const gradeParts: Array<string | null> = [];
  const managerParts: Array<string | null> = [];
  const sources: string[] = [];
  function remember(source: string, name: unknown, grade: unknown, manager: unknown): void {
    if (!sources.includes(source)) sources.push(source);
    nameParts.push(clean(name) || null);
    gradeParts.push(clean(grade) || null);
    managerParts.push(clean(manager) || null);
  }

  // 1. 续科与续生：当前批次直接按学生 ID 对齐。
  const subjectRaw = renewalDb
    .prepare(
      `SELECT student_id, student_name, manager, grade, subject, subject_group, teacher, remaining_hours, last_month_subject_status, course_product, subject_renewed, renew_product, renew_hours FROM renewal_subject_detail WHERE report_id = ? AND TRIM(student_id) = ? ORDER BY COALESCE(subject, ''), source_row`,
    )
    .all(reportId, studentId) as Array<Record<string, unknown>>;
  const subjectRows: DossierSubjectRate[] = subjectRaw.map((row) => ({
    subject: clean(row.subject) || '（未填科目）',
    subjectGroup: clean(row.subject_group) || null,
    teacher: clean(row.teacher) || null,
    remainingHours: nullableNumber(row.remaining_hours),
    lastMonthStatus: clean(row.last_month_subject_status) || null,
    courseProduct: clean(row.course_product) || null,
    renewed: boolOrNull(row.subject_renewed),
    renewProduct: clean(row.renew_product) || null,
    renewHours: nullableNumber(row.renew_hours),
  }));
  for (const row of subjectRaw) remember('renewal_subject_detail', row.student_name, row.grade, row.manager);
  const studentRaw = renewalDb
    .prepare(
      'SELECT student_id, student_name, manager, grade, first_enroll_date, type, course_product, class_last1, class_last2, renewed, renew_time FROM renewal_student_detail WHERE report_id = ? AND TRIM(student_id) = ? ORDER BY source_row LIMIT 1',
    )
    .get(reportId, studentId) as Record<string, unknown> | undefined;
  const student = studentRaw
    ? {
        renewed: boolOrNull(studentRaw.renewed),
        renewTime: clean(studentRaw.renew_time) || null,
        firstEnrollDate: clean(studentRaw.first_enroll_date) || null,
        courseProduct: clean(studentRaw.course_product) || null,
        type: clean(studentRaw.type) || null,
        classLast1: clean(studentRaw.class_last1) || null,
        classLast2: clean(studentRaw.class_last2) || null,
      }
    : null;
  if (studentRaw) remember('renewal_student_detail', studentRaw.student_name, studentRaw.grade, studentRaw.manager);
  const rateLoaded = subjectRaw.length > 0 || studentRaw !== undefined;
  const rateSourceHasRows = Boolean(
    renewalDb
      .prepare(
        'SELECT 1 AS ok FROM renewal_subject_detail WHERE report_id = ? UNION SELECT 1 AS ok FROM renewal_student_detail WHERE report_id = ? LIMIT 1',
      )
      .get(reportId, reportId),
  );
  const rates: DossierRates = {
    status: rateLoaded ? 'ok' : rateSourceHasRows ? 'no_record' : 'missing',
    source: 'renewal_subject_detail / renewal_student_detail',
    cutoff: report.uploaded_at,
    reason: null,
    subjectRows,
    student,
  };
  if (!rateLoaded)
    rates.reason =
      rates.status === 'missing'
        ? '这个批次还没有上传续科率或续生率明细'
        : '本批次有续费明细，但按学生 ID 没有找到该生';

  // 2. 余额：只读最新快照，避免把不同日期的余额相加。
  const balanceHead = renewalDb
    .prepare('SELECT MAX(snapshot_dt) AS dt FROM renewal_plan_balance WHERE report_id = ?')
    .get(reportId) as { dt: string | null };
  const balanceSnapshotDate = balanceHead.dt ?? null;
  const balanceRaw = balanceSnapshotDate
    ? (renewalDb
        .prepare(
          "SELECT student_name, grade, manager, subject, subject_status, course_product, remaining_hours, change_date FROM renewal_plan_balance WHERE report_id = ? AND snapshot_dt = ? AND TRIM(student_id) = ? ORDER BY COALESCE(subject, '')",
        )
        .all(reportId, balanceSnapshotDate, studentId) as Array<Record<string, unknown>>)
    : [];
  for (const row of balanceRaw) remember('renewal_plan_balance', row.student_name, row.grade, row.manager);
  const registerHead = renewalDb
    .prepare('SELECT MAX(snapshot_dt) AS dt FROM renewal_student_register WHERE report_id = ?')
    .get(reportId) as { dt: string | null };
  const registerSnapshotDate = registerHead.dt ?? null;
  const registerRaw = registerSnapshotDate
    ? (renewalDb
        .prepare(
          'SELECT student_name, grade, manager, school, student_status, ooo_status, otm_status, rest_quantity FROM renewal_student_register WHERE report_id = ? AND snapshot_dt = ? AND TRIM(student_id) = ? LIMIT 1',
        )
        .get(reportId, registerSnapshotDate, studentId) as Record<string, unknown> | undefined)
    : undefined;
  if (registerRaw)
    remember('renewal_student_register', registerRaw.student_name, registerRaw.grade, registerRaw.manager);
  const subjectBalanceRows = balanceRaw.map((row) => ({
    subject: clean(row.subject) || '（未填科目）',
    subjectStatus: clean(row.subject_status) || null,
    courseProduct: clean(row.course_product) || null,
    remainingHours: round2(numeric(row.remaining_hours)),
    changeDate: clean(row.change_date) || null,
  }));
  const subjectHours = round2(subjectBalanceRows.reduce((sum, row) => sum + row.remainingHours, 0));
  const pendingContractHours = round2(
    subjectBalanceRows
      .filter((row) => row.subjectStatus === '待开课')
      .reduce((sum, row) => sum + row.remainingHours, 0),
  );
  const registerHours = registerRaw ? nullableNumber(registerRaw.rest_quantity) : null;
  const unallocatedHours = registerHours !== null ? round2(Math.max(0, registerHours - subjectHours)) : null;
  const register = registerRaw
    ? {
        school: clean(registerRaw.school) || null,
        studentStatus: clean(registerRaw.student_status) || null,
        oooStatus: clean(registerRaw.ooo_status) || null,
        otmStatus: clean(registerRaw.otm_status) || null,
        restQuantity: registerHours,
      }
    : null;
  const hasBalanceSource = Boolean(balanceSnapshotDate || registerSnapshotDate);
  const foundBalance = balanceRaw.length > 0 || Boolean(registerRaw);
  const balance: DossierBalance = {
    status: foundBalance ? 'ok' : hasBalanceSource ? 'no_record' : 'missing',
    source: 'renewal_plan_balance / renewal_student_register',
    cutoff: registerSnapshotDate ?? balanceSnapshotDate,
    reason: foundBalance
      ? null
      : hasBalanceSource
        ? '本批次有余额快照，但最新快照按学生 ID 没有找到该生；不等于余额为零'
        : '这个批次还没有学生余额或科目余额快照',
    snapshotDate: balanceSnapshotDate,
    registerSnapshotDate,
    register,
    subjectRows: subjectBalanceRows,
    totals: {
      subjectHours,
      registerHours,
      studentHours: registerHours ?? (balanceRaw.length > 0 ? subjectHours : null),
      studentSource: registerHours !== null ? 'register' : balanceRaw.length > 0 ? 'subject-sum' : 'none',
      unallocatedHours,
      pendingContractHours,
      hasUnallocatedContract: (unallocatedHours ?? 0) > 0.01 || pendingContractHours > 0.01,
    },
  };

  // 3. 排课：当前批次的周快照，按周分组。
  const planRaw = renewalDb
    .prepare(
      "SELECT week_start, week_end, student_name, grade, manager, subject, teacher, product_type, student_status, charge_status, course_num, plan_hours, fetched_at FROM renewal_plan_course WHERE report_id = ? AND TRIM(student_id) = ? ORDER BY week_start DESC, COALESCE(subject, '')",
    )
    .all(reportId, studentId) as Array<Record<string, unknown>>;
  for (const row of planRaw) remember('renewal_plan_course', row.student_name, row.grade, row.manager);
  const planWeekMap = new Map<string, DossierPlanWeek>();
  for (const row of planRaw) {
    const weekStart = clean(row.week_start);
    if (!weekStart) continue;
    let week = planWeekMap.get(weekStart);
    if (!week) {
      week = {
        weekStart,
        weekEnd: clean(row.week_end) || null,
        plannedHours: 0,
        courseNum: 0,
        fetchedAt: null,
        rows: [],
      };
      planWeekMap.set(weekStart, week);
    }
    const hours = round2(numeric(row.plan_hours));
    const courses = numeric(row.course_num);
    week.rows.push({
      subject: clean(row.subject) || '（未填科目）',
      teacher: clean(row.teacher) || null,
      productType: clean(row.product_type) || null,
      studentStatus: clean(row.student_status) || null,
      chargeStatus: clean(row.charge_status) || null,
      courseNum: courses,
      planHours: hours,
    });
    week.plannedHours = round2(week.plannedHours + hours);
    week.courseNum += courses;
    const at = clean(row.fetched_at);
    if (at && (!week.fetchedAt || at > week.fetchedAt)) week.fetchedAt = at;
  }
  const weeks = [...planWeekMap.values()].sort((a, b) => b.weekStart.localeCompare(a.weekStart)).slice(0, 8);
  const planSourceHasRows = Boolean(
    renewalDb.prepare('SELECT 1 AS ok FROM renewal_plan_course WHERE report_id = ? LIMIT 1').get(reportId),
  );
  const planCutoff =
    planRaw.reduce((latest, row) => {
      const at = clean(row.fetched_at);
      return at > latest ? at : latest;
    }, '') || null;
  const plans: DossierPlans = {
    status: planRaw.length > 0 ? 'ok' : planSourceHasRows ? 'no_record' : 'missing',
    source: 'renewal_plan_course',
    cutoff: planCutoff,
    reason:
      planRaw.length > 0
        ? null
        : planSourceHasRows
          ? '本批次有排课快照，但按学生 ID 没有计划记录；可能未纳入快照，不能直接当未排课'
          : '这个批次还没有同步周排课快照',
    weeks,
    idLinked: true,
  };

  // 4. 定金券：一行可能关联多个学生 ID，按完整 ID token 匹配，不按姓名模糊关联。
  let fallbackFromReportId: number | null = null;
  let couponRaw = renewalDb
    .prepare(
      "SELECT id, employee, amount, created_at, use_status, use_refund_at, contract_no, pay_status, student_id, student_name, grade, intended_grade, remark FROM renewal_deposit_coupon WHERE report_id = ? ORDER BY COALESCE(created_at, '') DESC, source_row",
    )
    .all(reportId) as Array<Record<string, unknown>>;
  if (couponRaw.length === 0 && report.stat_month) {
    const donor = renewalDb
      .prepare(
        "SELECT d.report_id AS report_id FROM renewal_report r JOIN renewal_deposit_coupon d ON d.report_id = r.id WHERE r.id <> ? AND r.uploaded_by = ? AND r.stat_month = ? AND COALESCE(r.center_name, '') = ? AND r.status IN ('committed', 'committed_with_warnings') GROUP BY r.id ORDER BY r.id DESC LIMIT 1",
      )
      .get(reportId, userId, report.stat_month, clean(report.center_name)) as { report_id: number } | undefined;
    if (donor) {
      fallbackFromReportId = Number(donor.report_id);
      couponRaw = renewalDb
        .prepare(
          "SELECT id, employee, amount, created_at, use_status, use_refund_at, contract_no, pay_status, student_id, student_name, grade, intended_grade, remark FROM renewal_deposit_coupon WHERE report_id = ? ORDER BY COALESCE(created_at, '') DESC, source_row",
        )
        .all(fallbackFromReportId) as Array<Record<string, unknown>>;
    }
  }
  const linkedCoupons = couponRaw.filter((row) => tokensOf(row.student_id).includes(studentId));
  const depositRows: DossierCoupon[] = linkedCoupons.map((row) => ({
    id: numeric(row.id),
    employee: clean(row.employee) || null,
    amount: round2(numeric(row.amount)),
    createdAt: clean(row.created_at) || null,
    useStatus: clean(row.use_status) || null,
    useRefundAt: clean(row.use_refund_at) || null,
    contractNo: clean(row.contract_no) || null,
    payStatus: clean(row.pay_status) || null,
    grade: clean(row.grade) || null,
    intendedGrade: clean(row.intended_grade) || null,
    remark: clean(row.remark) || null,
  }));
  const deposit: DossierDeposit = {
    status: depositRows.length > 0 ? 'ok' : couponRaw.length > 0 ? 'unlinked' : 'missing',
    source: fallbackFromReportId ? 'renewal_deposit_coupon（同月同中心补券批次）' : 'renewal_deposit_coupon',
    cutoff: report.uploaded_at,
    reason:
      depositRows.length > 0
        ? null
        : couponRaw.length > 0
          ? '本批次有定金券，但没有以该学生 ID 关联的券；同名不计入'
          : '这个批次还没有预付定金券记录',
    rows: depositRows,
    fallbackFromReportId,
    reportCouponCount: couponRaw.length,
  };

  // 5. 姓名/年级/学管：从已有分块选择第一份非空值；仅用于展示，不用姓名串库。
  const name = nameParts.find((item) => item) ?? '';
  const grade = gradeParts.find((item) => item) ?? null;
  const manager = managerParts.find((item) => item) ?? null;
  if (!name) throw new RenewalActionError('本批次没有找到该学生的档案记录', 404);

  // 6. 业绩：BOSS 只有姓名+年级，无学生 ID，只能列为线索，绝不当作已确认归属。
  const perfRaw = renewalDb
    .prepare(
      "SELECT person, stat_month, contract_type, product_type, student, grade, new_amount, renew_amount, total_amount, fetched_at FROM renewal_live_perf WHERE report_id = ? AND TRIM(student) = ? AND TRIM(grade) = ? ORDER BY COALESCE(fetched_at, '') DESC, id DESC LIMIT 50",
    )
    .all(reportId, name, grade ?? '') as Array<Record<string, unknown>>;
  const perfHasRows = Boolean(
    renewalDb.prepare('SELECT 1 AS ok FROM renewal_live_perf WHERE report_id = ? LIMIT 1').get(reportId),
  );
  const perfRows = perfRaw.map((row) => ({
    person: clean(row.person) || null,
    statMonth: clean(row.stat_month) || null,
    contractType: clean(row.contract_type) || null,
    productType: clean(row.product_type) || null,
    student: clean(row.student) || null,
    grade: clean(row.grade) || null,
    newAmount: round2(numeric(row.new_amount)),
    renewAmount: round2(numeric(row.renew_amount)),
    totalAmount: round2(numeric(row.total_amount)),
    fetchedAt: clean(row.fetched_at) || null,
  }));
  const performance: DossierPerformance = {
    status: perfRows.length > 0 ? 'unlinked' : perfHasRows ? 'no_record' : 'missing',
    source: 'renewal_live_perf',
    cutoff:
      perfRows.reduce((latest, row) => (row.fetchedAt && row.fetchedAt > latest ? row.fetchedAt : latest), '') || null,
    reason:
      perfRows.length > 0
        ? '业绩表没有学生 ID；这里是姓名和年级相同的线索，可能混入同名同年级学生，不能直接确认为该生合同'
        : perfHasRows
          ? grade
            ? '本批次有业绩记录，但没有姓名和年级都相同的线索'
            : '该生缺少年级，无法生成业绩线索'
          : '这个批次还没有同步或上传个人业绩记录',
    idLinked: false,
    rows: perfRows,
  };

  // 7. 逐节考勤：只读取当前账号同步的最近一个月、最新快照，不混合不同账号或不同快照。
  const attendanceHead = renewalDb
    .prepare(
      'SELECT stat_month, snapshot_dt, fetched_at FROM renewal_personal_attendance WHERE owner_id = ? ORDER BY snapshot_dt DESC, fetched_at DESC LIMIT 1',
    )
    .get(userId) as { stat_month: string; snapshot_dt: string; fetched_at: string | null } | undefined;
  const attendanceRaw = attendanceHead
    ? (renewalDb
        .prepare(
          'SELECT course_id, course_date, course_time, duration_hours, subject, teacher_name, manager_name, attend_status, exception_name, attended, charged, paid_at, campus FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ? AND TRIM(student_id) = ? ORDER BY course_date DESC, course_time DESC, course_id DESC LIMIT 60',
        )
        .all(userId, attendanceHead.stat_month, attendanceHead.snapshot_dt, studentId) as Array<
        Record<string, unknown>
      >)
    : [];
  const attendanceRows: DossierAttendanceRow[] = attendanceRaw.map((row) => ({
    courseId: clean(row.course_id) || null,
    courseDate: clean(row.course_date) || null,
    courseTime: clean(row.course_time) || null,
    durationHours: nullableNumber(row.duration_hours),
    subject: clean(row.subject) || null,
    teacherName: clean(row.teacher_name) || null,
    managerName: clean(row.manager_name) || null,
    attendStatus: clean(row.attend_status) || null,
    exceptionName: clean(row.exception_name) || null,
    attended: boolOrNull(row.attended),
    charged: boolOrNull(row.charged),
    paidAt: clean(row.paid_at) || null,
    campus: clean(row.campus) || null,
  }));
  const attendance: DossierAttendance = {
    status: attendanceHead ? (attendanceRows.length > 0 ? 'ok' : 'no_record') : 'missing',
    source: 'renewal_personal_attendance（本账号）',
    cutoff: attendanceHead?.snapshot_dt ?? null,
    reason: attendanceHead
      ? attendanceRows.length > 0
        ? null
        : '当前账号最新考勤快照中未找到该生逐节记录；这可能不代表没有上课或扣费'
      : '当前账号还没有同步逐节考勤快照',
    snapshotDate: attendanceHead?.snapshot_dt ?? null,
    statMonth: attendanceHead?.stat_month ?? null,
    rows: attendanceRows,
    chargedHours: round2(attendanceRows.reduce((sum, row) => sum + (row.charged ? (row.durationHours ?? 0) : 0), 0)),
  };

  // 8. 今日行动 + 本账号台账记录，直接复用统一行动口径并只保留该学生。
  const actionList = getActionList(reportId, date);
  const items = actionList.items.filter((item) => item.studentId === studentId);
  const ledgerRaw = renewalDb
    .prepare(
      'SELECT * FROM renewal_action_followup WHERE user_id = ? AND student_id = ? ORDER BY updated_at DESC, action_key ASC LIMIT 60',
    )
    .all(userId, studentId) as Array<Record<string, unknown>>;
  const records: ActionLedgerRecord[] = ledgerRaw.map((row) => ({
    actionKey: clean(row.action_key),
    sourceReportId: numeric(row.source_report_id),
    actionDate: clean(row.action_date),
    studentId: clean(row.student_id) || null,
    studentName: clean(row.student_name) || null,
    kind: clean(row.kind) || null,
    owner: clean(row.owner) || null,
    assignee: clean(row.assignee) || null,
    status: clean(row.status) as ActionLedgerRecord['status'],
    channel: clean(row.channel) || null,
    note: clean(row.note) || null,
    nextFollowDate: clean(row.next_follow_date) || null,
    lastVerifiedDate: clean(row.last_verified_date) || null,
    lastVerifiedReportId: row.last_verified_report_id === null ? null : numeric(row.last_verified_report_id),
    autoClosed: Number(row.auto_closed) === 1,
    closeReason: clean(row.close_reason) || null,
    closedAt: clean(row.closed_at) || null,
    openedAt: clean(row.opened_at),
    updatedBy: row.updated_by === null ? null : numeric(row.updated_by),
    updatedAt: clean(row.updated_at),
  }));
  const actions: DossierActions = {
    status: 'ok',
    source: '今日行动 / renewal_action_followup（本账号）',
    cutoff: date,
    reason: null,
    items,
    records,
  };

  return {
    reportId,
    studentId,
    date,
    generatedAt: new Date().toISOString(),
    report: { statMonth: report.stat_month, centerName: report.center_name, uploadedAt: report.uploaded_at },
    identity: { name, grade, manager, sources },
    blocks: { rates, deposit, performance, balance, plans, attendance, actions },
  };
}
