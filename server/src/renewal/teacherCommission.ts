import { renewalDb } from './db.js';

/** 教师续费提成：BOSS 非电子个人续费业绩 x2%，按实际授课教师分摊。 */
export const COMMISSION_RATE = 0.02;
export type CommissionSince = 'mar' | 'sep';
const TABLE = 'teacher_commission_split';

export interface CommissionAllocation {
  teacherKey: string;
  teacherName: string;
  teacherNo: string;
  subjects: string[];
  currentMonthHours: number;
  cumulativeHours: number;
  share: number;
  allocatedAmount: number;
  commission: number;
}
export interface CommissionUnassigned {
  reason: 'student_not_found' | 'ambiguous_student' | 'no_current_teachers';
  message: string;
}
export interface CommissionStudentRow {
  studentKey: string;
  studentName: string;
  grade: string;
  manager: string;
  eligibleRenewAmount: number;
  allocations: CommissionAllocation[];
  unassigned: CommissionUnassigned | null;
  splitSource: 'default' | 'ratio';
}
export interface CommissionTeacherRow {
  teacherKey: string;
  teacherName: string;
  teacherNo: string;
  students: number;
  allocatedAmount: number;
  commission: number;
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
function productAllowed(raw: unknown): boolean {
  const p = norm(raw);
  return p === '1对1' || p === '一对一' || p === '1对多' || p === '一对多';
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
interface TeacherAcc {
  key: string;
  name: string;
  no: string;
  subjects: Set<string>;
  current: number;
  cumulative: number;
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
}
function readPerformance(reportId: number, month: string): PerfAcc[] {
  const raw = renewalDb
    .prepare(
      'SELECT student, grade, person, renew_amount FROM renewal_live_perf ' +
        "WHERE report_id = ? AND stat_month = ? AND TRIM(COALESCE(bonus_type, '')) = 'USER_USER' " +
        "AND TRIM(COALESCE(contract_type, '')) = '续费合同' AND COALESCE(renew_amount, 0) > 0 ORDER BY id",
    )
    .all(reportId, month) as Array<{
    student: string | null;
    grade: string | null;
    person: string | null;
    renew_amount: number;
  }>;
  const groups = new Map<string, PerfAcc>();
  for (const row of raw) {
    const name = norm(row.student);
    const grade = norm(row.grade);
    const key = grade + '\u001f' + name;
    const acc = groups.get(key) ?? { name, grade, managers: new Set<string>(), amount: 0 };
    const person = norm(row.person);
    if (person) acc.managers.add(person);
    acc.amount = round2(acc.amount + Number(row.renew_amount || 0));
    groups.set(key, acc);
  }
  return [...groups.values()].sort(
    (a, b) => b.amount - a.amount || a.grade.localeCompare(b.grade, 'zh') || a.name.localeCompare(b.name, 'zh'),
  );
}

interface StudentIndex {
  grades: Set<string>;
  byMonth: Map<string, ConsumeRow[]>;
}
function indexStudents(byMonth: Map<string, ConsumeRow[]>): Map<string, Map<string, StudentIndex>> {
  const index = new Map<string, Map<string, StudentIndex>>();
  for (const [month, rows] of byMonth)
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
        item = { grades: new Set<string>(), byMonth: new Map<string, ConsumeRow[]>() };
        ids.set(id, item);
      }
      const grade = norm(row.grade);
      if (grade) item.grades.add(grade);
      const list = item.byMonth.get(month) ?? [];
      list.push(row);
      item.byMonth.set(month, list);
    }
  return index;
}

function aggregateTeachers(item: StudentIndex, targetMonth: string): TeacherAcc[] {
  const teachers = new Map<string, TeacherAcc>();
  for (const [month, rows] of item.byMonth)
    for (const row of rows) {
      if (!productAllowed(row.product_type)) continue;
      const hours = Number(row.consume_hours || 0);
      if (!(hours > 0)) continue;
      const name = norm(row.teacher);
      if (!name) continue;
      const no = norm(row.teacher_no);
      const key = teacherKeyOf(name, no);
      const acc = teachers.get(key) ?? { key, name, no, subjects: new Set<string>(), current: 0, cumulative: 0 };
      const subject = norm(row.subject);
      if (subject) acc.subjects.add(subject);
      acc.cumulative += hours;
      if (month === targetMonth) acc.current += hours;
      teachers.set(key, acc);
    }
  return [...teachers.values()]
    .filter((t) => t.current > 0 && t.cumulative > 0)
    .sort((a, b) => b.cumulative - a.cumulative || a.name.localeCompare(b.name, 'zh'));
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
  const rows: CommissionStudentRow[] = [];
  for (const perf of performance) {
    const studentKey = perf.grade + '\u001f' + perf.name;
    const candidates = perf.name ? index.get(perf.name) : undefined;
    let unassigned: CommissionUnassigned | null = null;
    let item: StudentIndex | null = null;
    if (!candidates || candidates.size === 0)
      unassigned = { reason: 'student_not_found', message: '授课明细中找不到同名学生，无法确认上课老师' };
    else {
      const entries = [...candidates.entries()];
      const matchedGrade = perf.grade
        ? entries.filter(([, v]) => v.grades.size === 0 || v.grades.has(perf.grade))
        : entries;
      const picked = matchedGrade.length === 1 ? matchedGrade[0] : entries.length === 1 ? entries[0] : null;
      if (!picked)
        unassigned = { reason: 'ambiguous_student', message: '同名同年级存在多个学生编号，请先在授课明细核对身份' };
      else item = picked[1];
    }
    const teachers = item ? aggregateTeachers(item, month) : [];
    if (!unassigned && teachers.length === 0)
      unassigned = { reason: 'no_current_teachers', message: '当月没有带正课时的个性化授课老师' };
    const saved = overrides.get(studentKey);
    let weights: number[] | null = null;
    let source: 'default' | 'ratio' = 'default';
    if (saved && teachers.length > 0 && saved.size === teachers.length) {
      const candidate = teachers.map((t) => saved.get(t.key) ?? NaN);
      if (candidate.every((v) => Number.isFinite(v) && v >= 0) && candidate.reduce((a, b) => a + b, 0) > 0) {
        weights = candidate;
        source = 'ratio';
      }
    }
    const totalWeight = weights ? weights.reduce((a, b) => a + b, 0) : teachers.length;
    if (!weights) weights = teachers.map(() => 1);
    let assignedCents = 0;
    let commissionCentsUsed = 0;
    const amountCents = Math.round(perf.amount * 100);
    const totalCommissionCents = Math.round(amountCents * COMMISSION_RATE);
    const allocations = teachers.map((t, i): CommissionAllocation => {
      const cents =
        i === teachers.length - 1 ? amountCents - assignedCents : Math.round((amountCents * weights![i]) / totalWeight);
      assignedCents += cents;
      const allocatedAmount = cents / 100;
      const commissionCents =
        i === teachers.length - 1 ? totalCommissionCents - commissionCentsUsed : Math.round(cents * COMMISSION_RATE);
      commissionCentsUsed += commissionCents;
      return {
        teacherKey: t.key,
        teacherName: t.name,
        teacherNo: t.no,
        subjects: [...t.subjects],
        currentMonthHours: round2(t.current),
        cumulativeHours: round2(t.cumulative),
        share: weights![i] / totalWeight,
        allocatedAmount,
        commission: commissionCents / 100,
      };
    });
    rows.push({
      studentKey,
      studentName: perf.name || '（学生姓名缺失）',
      grade: perf.grade,
      manager: [...perf.managers].join('、'),
      eligibleRenewAmount: perf.amount,
      allocations,
      unassigned,
      splitSource: source,
    });
  }
  const teacherMap = new Map<string, CommissionTeacherRow>();
  const studentSets = new Map<string, Set<string>>();
  for (const row of rows)
    for (const a of row.allocations) {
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
  const assignedStudents = rows.filter((r) => r.allocations.length > 0).length;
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
    },
    note: '分配基数：BOSS 本月个人业绩（USER_USER）中续费合同的正向续费额，+ 机构/校区行不参与；已同步字段没有电子账户专项标识，暂以个人业绩行作为非机构业绩基数。退费单独成行且没有合同/学生键，不按学生冲减，因此这里是分配参考额，不作为薪酬结算依据。教师按本月实际有个性化课时的授课老师确认，累计课时取各月最新批次快照、从3月或9月至本月；明细没有代课标记，无法自动剔除代课老师。跨表只有学生姓名与年级，同名同年级多个学号会留在未分配。比例由本系统保存，不改 BOSS 原业绩。',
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
  if (!row) throw new Error('该学生不在本月可分配业绩中');
  if (row.allocations.length === 0) throw new Error('该学生没有可分配的上课老师');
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
