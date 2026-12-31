import { renewalDb } from './db.js';
import { getWinterSchedule } from './winterSchedule.js';

/** 教师续费提成：BOSS 个人续费业绩 ×2%，按实际授课教师、学生×科目、秋季/寒假阶段均分分配。 */
export const COMMISSION_RATE = 0.02;
export type CommissionSince = 'mar' | 'sep';
const TABLE = 'teacher_commission_split';

export interface CommissionAllocation {
  teacherKey: string;
  teacherName: string;
  teacherNo: string;
  /** 单科目 */
  subjects: string[];
  /** 兼容旧字段：本月（统计月）课时 */
  currentMonthHours: number;
  /** 兼容旧字段：累计课时 */
  cumulativeHours: number;
  /** 秋季阶段课时 */
  autumnHours: number;
  /** 寒假阶段课时 */
  winterHours: number;
  /** 秋季阶段权重 */
  autumnShare: number;
  /** 寒假阶段权重 */
  winterShare: number;
  share: number;
  allocatedAmount: number;
  commission: number;
  /** 代课（>6h 且单月少课）单列，默认不进自动均分 */
  isSubstitute: boolean;
  /** 规则③：同科 9 月课时占比 <30% → 不参与（保留显示 0%） */
  excludedByThreshold: boolean;
}
export interface CommissionUnassigned {
  reason:
    'student_not_found' | 'ambiguous_student' | 'no_personal_subject' | 'no_eligible_teacher' | 'non_personal_contract';
  message: string;
}
export interface CommissionStudentRow {
  studentKey: string;
  studentName: string;
  grade: string;
  manager: string;
  /** 续费合同的产品类型 */
  product: string;
  /** 单一科目 */
  subject: string;
  /** 该合同对应的剩余课时参考 */
  hours: number;
  /** 兼容：科目数组（单元素） */
  subjects: string[];
  eligibleRenewAmount: number;
  allocations: CommissionAllocation[];
  unassigned: CommissionUnassigned | null;
  splitSource: 'default' | 'ratio';
  /** 非个性化合同（小班/其他）不参与分配 */
  nonPersonal: boolean;
  /** 秋季阶段该科目总课时 */
  autumnTotalHours: number;
  /** 寒假阶段该科目总课时 */
  winterTotalHours: number;
}
export interface CommissionTeacherRow {
  teacherKey: string;
  teacherName: string;
  teacherNo: string;
  students: number;
  allocatedAmount: number;
  commission: number;
}
export interface CommissionStageSummary {
  label: string;
  share: number;
  amount: number;
  hours: number;
}
export interface TeacherCommissionBoard {
  reportId: number;
  month: string;
  since: CommissionSince;
  sinceMonth: string;
  rate: number;
  rows: CommissionStudentRow[];
  teachers: CommissionTeacherRow[];
  totals: {
    eligibleRenewAmount: number;
    allocatedAmount: number;
    unassignedAmount: number;
    commission: number;
    students: number;
    assignedStudents: number;
    unassignedStudents: number;
    /** 非个性化合同金额（小班/其他，不参与分配） */
    nonPersonalAmount: number;
  };
  stages: {
    autumn: CommissionStageSummary;
    winter: CommissionStageSummary;
  };
  note: string;
}

function ensureTable(): void {
  renewalDb.exec(
    'CREATE TABLE IF NOT EXISTS ' +
      TABLE +
      ' (' +
      'report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE, ' +
      'student_key TEXT NOT NULL, teacher_key TEXT NOT NULL, weight REAL NOT NULL, ' +
      "updated_by INTEGER NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now','+8 hours')), " +
      'PRIMARY KEY(report_id, student_key, teacher_key))',
  );
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
function norm(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}
function addMonth(month: string, delta: number): string {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + delta;
  return String(year + Math.floor(m / 12)).padStart(4, '0') + '-' + String((((m % 12) + 12) % 12) + 1).padStart(2, '0');
}
function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let cur = start;
  let guard = 0;
  while (cur <= end && guard < 120) {
    out.push(cur);
    cur = addMonth(cur, 1);
    guard += 1;
  }
  return out;
}
function sinceMonthOf(month: string, since: CommissionSince): string {
  const boundary = since === 'sep' ? '09' : '03';
  const year = month.slice(5, 7) >= boundary ? month.slice(0, 4) : String(Number(month.slice(0, 4)) - 1);
  return year + '-' + boundary;
}
function teacherKeyOf(name: string, no: string): string {
  return name + '\u0001' + no;
}
/** 产品标签归一化：一对一/1对1 → 1对1；一对多/1对多 → 1对多。 */
function normalizeProduct(p: string): string {
  if (p === '1对1' || p === '一对一') return '1对1';
  if (p === '1对多' || p === '一对多') return '1对多';
  return p;
}
function productAllowed(raw: unknown): boolean {
  const p = normalizeProduct(norm(raw));
  return p === '1对1' || p === '1对多';
}
/** 是否个性化合同（一对一/一对多）；小班/其他不参与。 */
function isPersonalProduct(product: string): boolean {
  return normalizeProduct(product) === '1对1' || normalizeProduct(product) === '1对多';
}
function productToBalanceLabel(product: string): string {
  return normalizeProduct(product) === '1对1' ? '1对1' : normalizeProduct(product) === '1对多' ? '1对多' : '';
}

interface ConsumeRow {
  stat_month: string;
  student_id: string;
  student_name: string | null;
  grade: string | null;
  subject: string | null;
  teacher: string | null;
  teacher_no: string | null;
  product_type: string | null;
  consume_hours: number | null;
}

/** 每个月只认一份最新快照，避免多个 report 批次重复累计。 */
function canonicalConsumption(months: string[], ownerId: number): Map<string, ConsumeRow[]> {
  const sources = renewalDb
    .prepare(
      'SELECT c.stat_month AS month, c.report_id, MAX(c.fetched_at) AS fetched_at, MAX(c.id) AS last_id ' +
        'FROM renewal_month_consume c JOIN renewal_report r ON r.id = c.report_id ' +
        'WHERE r.uploaded_by = ? GROUP BY c.stat_month, c.report_id ORDER BY month DESC, fetched_at DESC, last_id DESC',
    )
    .all(ownerId) as Array<{ month: string; report_id: number }>;
  const chosen = new Map<string, number>();
  for (const source of sources) if (!chosen.has(source.month)) chosen.set(source.month, source.report_id);
  const byId = renewalDb.prepare(
    'SELECT stat_month, student_id, student_name, grade, subject, teacher, teacher_no, product_type, consume_hours ' +
      'FROM renewal_month_consume WHERE report_id = ? AND stat_month = ? ORDER BY id',
  );
  const result = new Map<string, ConsumeRow[]>();
  for (const month of months) {
    const reportId = chosen.get(month);
    if (reportId == null) continue;
    result.set(month, byId.all(reportId, month) as ConsumeRow[]);
  }
  return result;
}

interface PerfAcc {
  name: string;
  grade: string;
  managers: Set<string>;
  amount: number;
  product: string;
  hours: number;
  subjects: Set<string>;
}

/** 按「续费合同」拆解：一个 (学生, 产品) 组合即一个合同条目；同产品多行合并金额。 */
function readPerformance(reportId: number, month: string): PerfAcc[] {
  const raw = renewalDb
    .prepare(
      'SELECT student, grade, person, product_type, renew_amount FROM renewal_live_perf ' +
        "WHERE report_id = ? AND stat_month = ? AND TRIM(COALESCE(bonus_type, '')) = 'USER_USER' " +
        "AND TRIM(COALESCE(contract_type, '')) = '续费合同' AND COALESCE(renew_amount, 0) > 0 ORDER BY id",
    )
    .all(reportId, month) as Array<{
    student: string | null;
    grade: string | null;
    person: string | null;
    product_type: string | null;
    renew_amount: number;
  }>;
  const balance = renewalDb
    .prepare(
      'SELECT student_name, grade, subject, course_product, remaining_hours FROM renewal_plan_balance ' +
        'WHERE report_id = ? ORDER BY id',
    )
    .all(reportId) as Array<{
    student_name: string | null;
    grade: string | null;
    subject: string | null;
    course_product: string | null;
    remaining_hours: number | null;
  }>;
  const hoursByKey = new Map<string, { hours: number; subjects: Set<string> }>();
  for (const b of balance) {
    const name = norm(b.student_name);
    if (!name) continue;
    const product = norm(b.course_product);
    if (!product) continue;
    const key = name + '\u001f' + product;
    const acc = hoursByKey.get(key) ?? { hours: 0, subjects: new Set<string>() };
    acc.hours = round2(acc.hours + Number(b.remaining_hours || 0));
    const subject = norm(b.subject);
    if (subject) acc.subjects.add(subject);
    hoursByKey.set(key, acc);
  }
  const groups = new Map<string, PerfAcc>();
  for (const row of raw) {
    const name = norm(row.student);
    const grade = norm(row.grade);
    const product = norm(row.product_type) || '其他';
    const key = grade + '\u001f' + name + '\u001f' + product;
    const acc = groups.get(key) ?? {
      name,
      grade,
      managers: new Set<string>(),
      amount: 0,
      product,
      hours: 0,
      subjects: new Set<string>(),
    };
    const person = norm(row.person);
    if (person) acc.managers.add(person);
    acc.amount = round2(acc.amount + Number(row.renew_amount || 0));
    const balanceLabel = productToBalanceLabel(product);
    if (balanceLabel) {
      const ref = hoursByKey.get(name + '\u001f' + balanceLabel);
      if (ref) {
        acc.hours = ref.hours;
        for (const s of ref.subjects) acc.subjects.add(s);
      }
    }
    groups.set(key, acc);
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.amount - a.amount ||
      a.grade.localeCompare(b.grade, 'zh') ||
      a.name.localeCompare(b.name, 'zh') ||
      a.product.localeCompare(b.product, 'zh'),
  );
}

interface StudentIndex {
  grades: Set<string>;
  rows: ConsumeRow[];
}
function indexStudents(byMonth: Map<string, ConsumeRow[]>): Map<string, Map<string, StudentIndex>> {
  const index = new Map<string, Map<string, StudentIndex>>();
  for (const rows of byMonth.values())
    for (const row of rows) {
      const name = norm(row.student_name);
      if (!name) continue;
      const id = norm(row.student_id);
      if (!id) continue;
      let ids = index.get(name);
      if (!ids) {
        ids = new Map<string, StudentIndex>();
        index.set(name, ids);
      }
      let item = ids.get(id);
      if (!item) {
        item = { grades: new Set<string>(), rows: [] };
        ids.set(id, item);
      }
      const grade = norm(row.grade);
      if (grade) item.grades.add(grade);
      item.rows.push(row);
    }
  return index;
}

/** 匹配学生：按学生名，唯一 ID 或按年级过滤到唯一。 */
function resolveStudent(
  name: string,
  grade: string,
  index: Map<string, Map<string, StudentIndex>>,
): { student: StudentIndex | null; unassigned: CommissionUnassigned | null } {
  const candidates = name ? index.get(name) : undefined;
  if (!candidates || candidates.size === 0)
    return {
      student: null,
      unassigned: { reason: 'student_not_found', message: '授课明细中找不到同名学生，无法确认上课老师' },
    };
  const entries = [...candidates.entries()];
  const matchedGrade = grade ? entries.filter(([, v]) => v.grades.size === 0 || v.grades.has(grade)) : entries;
  const picked = matchedGrade.length === 1 ? matchedGrade[0] : entries.length === 1 ? entries[0] : null;
  if (!picked)
    return {
      student: null,
      unassigned: {
        reason: 'ambiguous_student',
        message: '同名同年级存在多个学生编号，请先在授课明细核对身份',
      },
    };
  return { student: picked[1], unassigned: null };
}

interface TeacherAcc {
  key: string;
  name: string;
  no: string;
  autumnHours: number;
  winterHours: number;
  hoursByMonth: Map<string, number>;
  months: Set<string>;
  firstMonth: string;
  totalHours: number;
}

function isSubstituteTeacher(t: TeacherAcc, main: TeacherAcc | null): boolean {
  if (!main || t === main) return false;
  const months = [...t.months];
  if (months.length !== 1) return false;
  const mainMonths = [...main.months].length || 1;
  const mainAvg = main.totalHours / mainMonths;
  // 单月课时 < 主带月均 → 代课（且 >6h，资格已由调用方过滤）
  return t.hoursByMonth.get(months[0])! < mainAvg;
}

/** 规范化课表老师名：去「数学/理综/文综」前缀 + (科组长)/(职能) 后缀。 */
function normWinterTeacher(name: string): string {
  let t = name.replace(/\s+/g, ' ').trim();
  t = t.replace(/^(数学|物理|化学|英语|语文|地理|生物|理综|文综)\s+/, '');
  t = t.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return t;
}

/** 单个合同 × 科目 的分配核心。 */
function allocateSubject(
  contract: PerfAcc,
  subject: string,
  student: StudentIndex,
  autumnSet: Set<string>,
  winterSet: Set<string>,
  winterRows: { student: string; subject: string; teacher: string }[],
): CommissionStudentRow {
  const label = productToBalanceLabel(contract.product);
  // 该合同产品 + 该科目的消费行；产品匹配失败则回退该科目全部个性化行
  let matched = label
    ? student.rows.filter((r) => normalizeProduct(norm(r.product_type)) === label && norm(r.subject) === subject)
    : [];
  if (matched.length === 0) matched = student.rows.filter((r) => norm(r.subject) === subject);

  const teachers = new Map<string, TeacherAcc>();
  for (const r of matched) {
    const hours = Number(r.consume_hours || 0);
    if (!(hours > 0)) continue;
    const name = norm(r.teacher);
    if (!name) continue;
    const no = norm(r.teacher_no);
    const key = teacherKeyOf(name, no);
    const acc = teachers.get(key) ?? {
      key,
      name,
      no,
      autumnHours: 0,
      winterHours: 0,
      hoursByMonth: new Map<string, number>(),
      months: new Set<string>(),
      firstMonth: '',
      totalHours: 0,
    };
    acc.hoursByMonth.set(r.stat_month, (acc.hoursByMonth.get(r.stat_month) || 0) + hours);
    acc.months.add(r.stat_month);
    if (autumnSet.has(r.stat_month)) acc.autumnHours += hours;
    if (winterSet.has(r.stat_month)) acc.winterHours += hours;
    if (!acc.firstMonth || r.stat_month < acc.firstMonth) acc.firstMonth = r.stat_month;
    teachers.set(key, acc);
  }

  const firstAllowedMonth = '2026-11'; // 12 月前 = ≤ 11 月
  // 规则①：累计 >6h 且首次课程在 12 月前
  const eligible = [...teachers.values()].filter((t) => {
    const total = t.autumnHours + t.winterHours;
    t.totalHours = total;
    return total > 6 && t.firstMonth <= firstAllowedMonth;
  });
  // 规则③：同科老师秋季（9-11月）累计课时占比 <30% → 不参与（用户本意：占比低者出局），保留显示 0%
  const thresholdExcluded = new Set<string>();
  if (eligible.length >= 2) {
    const autumnTotalAll = eligible.reduce((s, t) => s + t.autumnHours, 0);
    if (autumnTotalAll > 0) {
      for (const t of eligible) {
        if (t.autumnHours > 0 && t.autumnHours / autumnTotalAll < 0.3) thresholdExcluded.add(t.key);
      }
    }
  }
  if (eligible.length === 0) {
    const noTeacher = teachers.size === 0;
    return {
      studentKey: contract.grade + '\u001f' + contract.name + '\u001f' + contract.product + '\u001f' + subject,
      studentName: contract.name || '（学生姓名缺失）',
      grade: contract.grade,
      manager: [...contract.managers].join('、'),
      product: contract.product,
      subject,
      hours: round2(contract.hours),
      subjects: [subject],
      eligibleRenewAmount: contract.amount,
      allocations: [],
      unassigned: {
        reason: noTeacher ? 'no_personal_subject' : 'no_eligible_teacher',
        message: noTeacher
          ? '授课明细中找不到该科目的上课老师'
          : '没有老师满足累计课时 >6h 且首次课程在 12 月前（或 9 月占比 <30% 且后续未再上课被剔除）',
      },
      splitSource: 'default',
      nonPersonal: false,
      autumnTotalHours: round2(eligibleAutumnTotal(teachers, autumnSet)),
      winterTotalHours: round2(eligibleWinterTotal(teachers, winterSet)),
    };
  }

  // 规则③：占比 <30% 的老师不参与（用户本意），保留显示 0%
  const participating = eligible.filter((t) => !thresholdExcluded.has(t.key));
  // 主带 = 参与老师中累计课时最多
  const main = participating.length > 0 ? [...participating].sort((a, b) => b.totalHours - a.totalHours)[0] : null;
  const auto: TeacherAcc[] = [];
  const substitutes: TeacherAcc[] = [];
  const excluded: TeacherAcc[] = [];
  for (const t of eligible) {
    if (main && isSubstituteTeacher(t, main)) {
      substitutes.push(t);
    } else if (thresholdExcluded.has(t.key)) {
      excluded.push(t);
    } else {
      auto.push(t);
    }
  }
  if (auto.length === 0 && main) auto.push(main);

  // 寒假排课表归属
  const winterTeachers = winterRows
    .filter((w) => w.student === contract.name && w.subject === subject)
    .map((w) => normWinterTeacher(w.teacher));
  const winterSetNames = new Set(winterTeachers);

  // 阶段占比（默认 50/50，某阶段空则转给另一阶段）
  const autumnTotal = auto.reduce((s, t) => s + t.autumnHours, 0);
  const winterTotal = auto.reduce((s, t) => s + t.winterHours, 0);
  const hasAutumn = autumnTotal > 0 || (winterTotal === 0 && winterTeachers.length === 0);
  const hasWinter = winterTeachers.length > 0 || winterTotal > 0;
  let autumnStage = 0.5;
  let winterStage = 0.5;
  if (!hasAutumn && hasWinter) autumnStage = 0;
  if (!hasWinter && hasAutumn) winterStage = 0;

  const shares = auto.map((t) => {
    // 科目均分：该科目通过的老师均分（设计 Step 6），非按课时占比
    const autumnShare = autumnTotal > 0 ? 1 / auto.length : hasWinter && !hasAutumn ? 0 : 1;
    let winterShare: number;
    if (winterTeachers.length > 0) {
      winterShare = winterSetNames.has(t.name) ? 1 / winterTeachers.length : 0;
    } else if (winterTotal > 0) {
      winterShare = t.winterHours / winterTotal;
    } else {
      // 回退：无排课无 12 月课时 → 用秋季主带（该生该科目秋季占比）
      winterShare = autumnTotal > 0 ? t.autumnHours / autumnTotal : 1;
    }
    return { t, autumnShare, winterShare, final: autumnStage * autumnShare + winterStage * winterShare };
  });
  const sumFinal = shares.reduce((s, x) => s + x.final, 0);
  if (sumFinal > 0) for (const x of shares) x.final /= sumFinal;

  // 分配金额（auto 按 finalShare；substitute 默认 0，单列待人工）
  const amountCents = Math.round(contract.amount * 100);
  const totalCommissionCents = Math.round(amountCents * COMMISSION_RATE);
  let assignedCents = 0;
  let commissionUsed = 0;
  const allocations: CommissionAllocation[] = [];
  const autoCount = shares.length;
  shares.forEach((x, i) => {
    const cents = i === autoCount - 1 ? amountCents - assignedCents : Math.round(amountCents * x.final);
    assignedCents += cents;
    const commissionCents =
      i === autoCount - 1 ? totalCommissionCents - commissionUsed : Math.round(cents * COMMISSION_RATE);
    commissionUsed += commissionCents;
    allocations.push({
      teacherKey: x.t.key,
      teacherName: x.t.name,
      teacherNo: x.t.no,
      subjects: [subject],
      currentMonthHours: round2(x.t.hoursByMonth.get('2026-12') || 0),
      cumulativeHours: round2(x.t.totalHours),
      autumnHours: round2(x.t.autumnHours),
      winterHours: round2(x.t.winterHours),
      autumnShare: x.autumnShare,
      winterShare: x.winterShare,
      share: x.final,
      allocatedAmount: cents / 100,
      commission: commissionCents / 100,
      isSubstitute: false,
      excludedByThreshold: false,
    });
  });
  for (const st of substitutes) {
    allocations.push({
      teacherKey: st.key,
      teacherName: st.name,
      teacherNo: st.no,
      subjects: [subject],
      currentMonthHours: round2(st.hoursByMonth.get('2026-12') || 0),
      cumulativeHours: round2(st.totalHours),
      autumnHours: round2(st.autumnHours),
      winterHours: round2(st.winterHours),
      autumnShare: 0,
      winterShare: 0,
      share: 0,
      allocatedAmount: 0,
      commission: 0,
      isSubstitute: true,
      excludedByThreshold: false,
    });
  }
  for (const ex of excluded) {
    allocations.push({
      teacherKey: ex.key,
      teacherName: ex.name,
      teacherNo: ex.no,
      subjects: [subject],
      currentMonthHours: round2(ex.hoursByMonth.get('2026-12') || 0),
      cumulativeHours: round2(ex.totalHours),
      autumnHours: round2(ex.autumnHours),
      winterHours: round2(ex.winterHours),
      autumnShare: 0,
      winterShare: 0,
      share: 0,
      allocatedAmount: 0,
      commission: 0,
      isSubstitute: false,
      excludedByThreshold: true,
    });
  }

  return {
    studentKey: contract.grade + '\u001f' + contract.name + '\u001f' + contract.product + '\u001f' + subject,
    studentName: contract.name || '（学生姓名缺失）',
    grade: contract.grade,
    manager: [...contract.managers].join('、'),
    product: contract.product,
    subject,
    hours: round2(contract.hours),
    subjects: [subject],
    eligibleRenewAmount: contract.amount,
    allocations,
    unassigned: null,
    splitSource: 'default',
    nonPersonal: false,
    autumnTotalHours: round2(autumnTotal),
    winterTotalHours: round2(winterTotal),
  };
}

function eligibleAutumnTotal(teachers: Map<string, TeacherAcc>, autumnSet: Set<string>): number {
  let s = 0;
  for (const t of teachers.values()) s += t.autumnHours;
  return s;
}
function eligibleWinterTotal(teachers: Map<string, TeacherAcc>, winterSet: Set<string>): number {
  let s = 0;
  for (const t of teachers.values()) s += t.winterHours;
  return s;
}

function storedWeights(reportId: number): Map<string, Map<string, number>> {
  ensureTable();
  const rows = renewalDb
    .prepare('SELECT student_key, teacher_key, weight FROM ' + TABLE + ' WHERE report_id = ?')
    .all(reportId) as Array<{ student_key: string; teacher_key: string; weight: number }>;
  const out = new Map<string, Map<string, number>>();
  for (const row of rows) {
    let weights = out.get(row.student_key);
    if (!weights) {
      weights = new Map<string, number>();
      out.set(row.student_key, weights);
    }
    weights.set(row.teacher_key, Number(row.weight));
  }
  return out;
}

export function getTeacherCommission(reportId: number, sinceInput: unknown = 'sep'): TeacherCommissionBoard {
  const since: CommissionSince = sinceInput === 'mar' ? 'mar' : 'sep';
  const report = renewalDb.prepare('SELECT stat_month, uploaded_by FROM renewal_report WHERE id = ?').get(reportId) as
    { stat_month: string; uploaded_by: number | null } | undefined;
  if (!report) throw new Error('续费批次不存在');
  const month = report.stat_month;
  const sinceMonth = sinceMonthOf(month, since);
  const byMonth = canonicalConsumption(monthsBetween(sinceMonth, month), report.uploaded_by ?? 1);
  const index = indexStudents(byMonth);
  const performance = readPerformance(reportId, month);
  const overrides = storedWeights(reportId);
  const winter = getWinterSchedule(report.uploaded_by ?? 1, 'winter');
  const winterRows = winter.rows.map((r) => ({
    student: norm(r.student),
    subject: norm(r.subject),
    teacher: norm(r.teacher),
  }));

  // 阶段月份
  const year = month.slice(0, 4);
  const m = Number(month.slice(5, 7));
  const autumnMonths: string[] = [];
  const winterMonths: string[] = [];
  if (m >= 12) {
    for (const mo of monthsBetween(sinceMonth, year + '-11')) autumnMonths.push(mo);
    winterMonths.push(year + '-12');
  } else {
    for (const mo of monthsBetween(sinceMonth, month)) autumnMonths.push(mo);
  }
  const autumnSet = new Set(autumnMonths);
  const winterSet = new Set(winterMonths);

  const rows: CommissionStudentRow[] = [];
  let nonPersonalAmount = 0;
  for (const perf of performance) {
    // 非个性化合同（小班/其他）不参与分配
    if (!isPersonalProduct(perf.product)) {
      nonPersonalAmount = round2(nonPersonalAmount + perf.amount);
      rows.push({
        studentKey: perf.grade + '\u001f' + perf.name + '\u001f' + perf.product,
        studentName: perf.name || '（学生姓名缺失）',
        grade: perf.grade,
        manager: [...perf.managers].join('、'),
        product: perf.product,
        subject: '',
        hours: round2(perf.hours),
        subjects: [],
        eligibleRenewAmount: perf.amount,
        allocations: [],
        unassigned: {
          reason: 'non_personal_contract',
          message: '非个性化合同（小班/其他）不参与奖金分配：无单科上课老师归属',
        },
        splitSource: 'default',
        nonPersonal: true,
        autumnTotalHours: 0,
        winterTotalHours: 0,
      });
      continue;
    }
    const { student, unassigned } = resolveStudent(perf.name, perf.grade, index);
    if (!student || unassigned) {
      rows.push({
        studentKey: perf.grade + '\u001f' + perf.name + '\u001f' + perf.product,
        studentName: perf.name || '（学生姓名缺失）',
        grade: perf.grade,
        manager: [...perf.managers].join('、'),
        product: perf.product,
        subject: '',
        hours: round2(perf.hours),
        subjects: [],
        eligibleRenewAmount: perf.amount,
        allocations: [],
        unassigned: unassigned ?? {
          reason: 'student_not_found',
          message: '授课明细中找不到同名学生',
        },
        splitSource: 'default',
        nonPersonal: false,
        autumnTotalHours: 0,
        winterTotalHours: 0,
      });
      continue;
    }
    // 科目拆分：该生该产品在消费记录中的科目，按课时权重拆分金额
    const label = productToBalanceLabel(perf.product);
    const personalRows = student.rows.filter((r) => productAllowed(r.product_type));
    let matched = label ? personalRows.filter((r) => normalizeProduct(norm(r.product_type)) === label) : [];
    if (matched.length === 0) matched = personalRows;
    const subjectHours = new Map<string, number>();
    for (const r of matched) {
      const subj = norm(r.subject);
      if (!subj) continue;
      subjectHours.set(subj, (subjectHours.get(subj) || 0) + Number(r.consume_hours || 0));
    }
    if (subjectHours.size === 0) {
      rows.push({
        studentKey: perf.grade + '\u001f' + perf.name + '\u001f' + perf.product,
        studentName: perf.name || '（学生姓名缺失）',
        grade: perf.grade,
        manager: [...perf.managers].join('、'),
        product: perf.product,
        subject: '',
        hours: round2(perf.hours),
        subjects: [],
        eligibleRenewAmount: perf.amount,
        allocations: [],
        unassigned: {
          reason: 'no_personal_subject',
          message: '无个性化授课科目（消费记录中无该产品对应科目），无法确定上课老师',
        },
        splitSource: 'default',
        nonPersonal: false,
        autumnTotalHours: 0,
        winterTotalHours: 0,
      });
      continue;
    }
    const totalSubjectHours = [...subjectHours.values()].reduce((s, h) => s + h, 0);
    for (const [subject, sHours] of subjectHours) {
      const subjectAmount = totalSubjectHours > 0 ? round2(perf.amount * (sHours / totalSubjectHours)) : perf.amount;
      const row = allocateSubject(
        { ...perf, amount: subjectAmount },
        subject,
        student,
        autumnSet,
        winterSet,
        winterRows,
      );
      // 应用手动比例
      const saved = overrides.get(row.studentKey);
      if (saved && row.allocations.length > 0 && saved.size === row.allocations.length) {
        const candidate = row.allocations.map((a) => saved.get(a.teacherKey) ?? NaN);
        if (candidate.every((v) => Number.isFinite(v) && v >= 0) && candidate.reduce((a, b) => a + b, 0) > 0) {
          const total = candidate.reduce((a, b) => a + b, 0);
          const amountCents = Math.round(row.eligibleRenewAmount * 100);
          const totalCommissionCents = Math.round(amountCents * COMMISSION_RATE);
          let assignedCents = 0;
          let commissionUsed = 0;
          row.allocations.forEach((a, i) => {
            const weight = candidate[i];
            const cents =
              i === row.allocations.length - 1
                ? amountCents - assignedCents
                : Math.round((amountCents * weight) / total);
            assignedCents += cents;
            const commissionCents =
              i === row.allocations.length - 1
                ? totalCommissionCents - commissionUsed
                : Math.round(cents * COMMISSION_RATE);
            commissionUsed += commissionCents;
            a.share = weight / total;
            a.allocatedAmount = cents / 100;
            a.commission = commissionCents / 100;
          });
          row.splitSource = 'ratio';
        }
      }
      rows.push(row);
    }
  }

  const teacherMap = new Map<string, CommissionTeacherRow>();
  const studentSets = new Map<string, Set<string>>();
  for (const row of rows)
    for (const a of row.allocations) {
      if (a.isSubstitute && a.allocatedAmount === 0) continue; // 代课单列不进老师汇总
      const t = teacherMap.get(a.teacherKey) ?? {
        teacherKey: a.teacherKey,
        teacherName: a.teacherName,
        teacherNo: a.teacherNo,
        students: 0,
        allocatedAmount: 0,
        commission: 0,
      };
      t.allocatedAmount = round2(t.allocatedAmount + a.allocatedAmount);
      t.commission = round2(t.commission + a.commission);
      const set = studentSets.get(a.teacherKey) ?? new Set<string>();
      set.add(row.studentKey);
      studentSets.set(a.teacherKey, set);
      t.students = set.size;
      teacherMap.set(a.teacherKey, t);
    }
  const teachers = [...teacherMap.values()].sort(
    (a, b) => b.commission - a.commission || a.teacherName.localeCompare(b.teacherName, 'zh'),
  );
  const eligible = round2(rows.reduce((s, r) => s + r.eligibleRenewAmount, 0));
  const allocated = round2(rows.reduce((s, r) => s + r.allocations.reduce((x, a) => x + a.allocatedAmount, 0), 0));
  const assignedStudents = rows.filter((r) =>
    r.allocations.some((a) => !a.isSubstitute || a.allocatedAmount > 0),
  ).length;
  // 阶段汇总
  const autumnAmount = round2(
    rows.reduce((s, r) => s + r.allocations.reduce((x, a) => x + a.allocatedAmount * a.autumnShare, 0), 0),
  );
  const winterAmount = round2(
    rows.reduce((s, r) => s + r.allocations.reduce((x, a) => x + a.allocatedAmount * a.winterShare, 0), 0),
  );
  const autumnHours = round2(rows.reduce((s, r) => s + r.autumnTotalHours, 0));
  const winterHours = round2(rows.reduce((s, r) => s + r.winterTotalHours, 0));

  return {
    reportId,
    month,
    since,
    sinceMonth,
    rate: COMMISSION_RATE * 100,
    rows,
    teachers,
    totals: {
      eligibleRenewAmount: eligible,
      allocatedAmount: allocated,
      unassignedAmount: round2(eligible - allocated),
      commission: round2(teachers.reduce((s, t) => s + t.commission, 0)),
      students: rows.length,
      assignedStudents,
      unassignedStudents: rows.length - assignedStudents,
      nonPersonalAmount,
    },
    stages: {
      autumn: {
        label: '秋季（' + sinceMonth + ' 至 ' + year + '-11）',
        share: 0.5,
        amount: autumnAmount,
        hours: autumnHours,
      },
      winter: { label: '寒假（' + year + '-12 + 排课表）', share: 0.5, amount: winterAmount, hours: winterHours },
    },
    note: '分配规则：BOSS 本月个人业绩（USER_USER）续费合同。按「学生 × 科目」拆解（同一学生续不同产品 = 不同合同，合同金额按科目课时占比拆分）。小班/其他 = 非个性化合同，不参与分配（界面单独标注）。老师需满足：累计课时 >6h 且首次课程在 12 月前；同科多老师且 9 月占比 <30% 且后续未再上课 → 剔除；代课（>6h 且单月课时 < 主带月均一半）单列待人工，默认 0。最终权重 = 秋季 50% × 该老师秋季课时占比 + 寒假 50% × 排课表归属（无排课回退 12 月课时比例，再无回退秋季主带）。BOSS 明细未提供实收/尾款，需线下核对。比例由本系统保存，不改 BOSS 原业绩。',
  };
}

export function saveCommissionSplit(
  reportId: number,
  userId: number,
  studentKey: string,
  rawWeights: unknown,
  sinceInput: unknown = 'sep',
): TeacherCommissionBoard {
  const since: CommissionSince = sinceInput === 'mar' ? 'mar' : 'sep';
  const board = getTeacherCommission(reportId, since);
  const row = board.rows.find((item) => item.studentKey === studentKey);
  if (!row) throw new Error('该学生科目不在本月可分配业绩中');
  if (row.allocations.length === 0) throw new Error('该学生科目没有可分配的上课老师');
  if (!Array.isArray(rawWeights)) throw new Error('weights 需要是数组');
  const expected = new Set(row.allocations.map((a) => a.teacherKey));
  const weights = new Map<string, number>();
  for (const raw of rawWeights) {
    const item = raw as { teacherKey?: unknown; weight?: unknown };
    const key = typeof item.teacherKey === 'string' ? item.teacherKey : '';
    const weight = Number(item.weight);
    if (!expected.has(key) || !Number.isFinite(weight) || weight < 0) throw new Error('比例列表包含无效老师或负数');
    if (weights.has(key)) throw new Error('同一个老师不能重复提交比例');
    weights.set(key, weight);
  }
  if (weights.size !== expected.size) throw new Error('请为每位上课老师填写比例');
  const sum = [...weights.values()].reduce((a, b) => a + b, 0);
  if (!(sum > 0)) throw new Error('比例合计必须大于 0');
  ensureTable();
  const save = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM ' + TABLE + ' WHERE report_id = ? AND student_key = ?').run(reportId, studentKey);
    const stmt = renewalDb.prepare(
      'INSERT INTO ' +
        TABLE +
        ' (report_id, student_key, teacher_key, weight, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const now = new Date().toISOString();
    for (const [key, weight] of weights) stmt.run(reportId, studentKey, key, weight / sum, userId, now);
  });
  save();
  return getTeacherCommission(reportId, since);
}

export function clearCommissionSplit(reportId: number, studentKey: string): void {
  ensureTable();
  renewalDb.prepare('DELETE FROM ' + TABLE + ' WHERE report_id = ? AND student_key = ?').run(reportId, studentKey);
}
