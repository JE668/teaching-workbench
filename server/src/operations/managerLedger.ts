/**
 * 学管综合管理台账（只读本地快照）：
 *   以在册学生快照为底座，拼上排课余额的科次余额和当月实际课消，输出
 *   学管汇总 → 学生 → 学生×科目 三层。
 *
 * 口径：
 *   - 学生剩余课时取在册快照的 rest_quantity；不能用科目余额相加代替。
 *   - 科目余额来自排课余额快照，按 student_id + 科目 聚合（同一科目可能同时有 1对1 / 1对多）。
 *   - 未分配差额 = max(0, 在册学生余额 − 各科余额合计)，只说明两表差额，不等同于财务确认。
 *   - 课消取本批次当前统计月的实际课消；只有课消、没有余额/在册的学生也保留，状态标为未知。
 */
import { renewalDb } from '../renewal/db.js';

const UNASSIGNED_KEY = 'unassigned';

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

type RegisterRow = {
  student_id: string;
  student_name: string | null;
  grade: string | null;
  manager: string | null;
  manager_no: string | null;
  student_status: string | null;
  rest_quantity: number | null;
  snapshot_dt: string | null;
};
type BalanceRow = {
  student_id: string;
  student_name: string | null;
  grade: string | null;
  manager: string | null;
  manager_no: string | null;
  subject: string | null;
  subject_status: string | null;
  course_product: string | null;
  remaining_hours: number | null;
  change_date: string | null;
  snapshot_dt: string | null;
};
type ConsumeRow = {
  student_id: string;
  student_name: string | null;
  grade: string | null;
  manager: string | null;
  manager_no: string | null;
  subject: string | null;
  consume_hours: number | null;
  stat_month: string | null;
  snapshot_dt: string | null;
};

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/[\u3000\s]+/g, ' ').trim();
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
function managerKeyOf(no: string | null | undefined, name: string | null | undefined): string {
  const cleanNo = clean(no);
  if (cleanNo) return 'no:' + cleanNo;
  const cleanName = clean(name);
  if (cleanName) return 'name:' + cleanName;
  return UNASSIGNED_KEY;
}

export function getManagerLedger(userId: number, requestedReportId?: number | null): ManagerLedger | null {
  const covered = `EXISTS (SELECT 1 FROM renewal_student_register r WHERE r.report_id = rt.id) OR EXISTS (SELECT 1 FROM renewal_plan_balance b WHERE b.report_id = rt.id)`;
  const report = (
    requestedReportId
      ? renewalDb
          .prepare(
            `SELECT rt.id, rt.stat_month FROM renewal_report rt WHERE rt.id = ? AND rt.uploaded_by = ? AND (${covered})`,
          )
          .get(requestedReportId, userId)
      : renewalDb
          .prepare(
            `SELECT rt.id, rt.stat_month FROM renewal_report rt WHERE rt.uploaded_by = ? AND (${covered}) ORDER BY rt.uploaded_at DESC, rt.id DESC LIMIT 1`,
          )
          .get(userId)
  ) as { id: number; stat_month: string | null } | undefined;
  if (!report) return null;
  const reportId = report.id;
  const register = renewalDb
    .prepare(
      `SELECT student_id, student_name, grade, manager, manager_no, student_status, rest_quantity, snapshot_dt FROM renewal_student_register WHERE report_id = ? ORDER BY id DESC`,
    )
    .all(reportId) as RegisterRow[];
  const balance = renewalDb
    .prepare(
      `SELECT student_id, student_name, grade, manager, manager_no, subject, subject_status, course_product, remaining_hours, change_date, snapshot_dt FROM renewal_plan_balance WHERE report_id = ? ORDER BY id DESC`,
    )
    .all(reportId) as BalanceRow[];
  const consumeMonth =
    (
      renewalDb
        .prepare(`SELECT MAX(stat_month) AS month FROM renewal_month_consume WHERE report_id = ?`)
        .get(reportId) as { month: string | null } | undefined
    )?.month ?? null;
  const consume = (
    consumeMonth
      ? renewalDb
          .prepare(
            `SELECT student_id, student_name, grade, manager, manager_no, subject, consume_hours, stat_month, snapshot_dt FROM renewal_month_consume WHERE report_id = ? AND stat_month = ? ORDER BY id DESC`,
          )
          .all(reportId, consumeMonth)
      : []
  ) as ConsumeRow[];

  type StudentDraft = {
    register: RegisterRow | null;
    balance: BalanceRow[];
    consume: ConsumeRow[];
    managerNo: string;
    managerName: string;
    name: string;
    grade: string;
  };
  const drafts = new Map<string, StudentDraft>();
  const draftOf = (studentId: string) => {
    let draft = drafts.get(studentId);
    if (!draft) {
      draft = { register: null, balance: [], consume: [], managerNo: '', managerName: '', name: '', grade: '' };
      drafts.set(studentId, draft);
    }
    return draft;
  };
  // 在册优先，所以先放 register 再遍历余额与课消；冲突时保留先拿到的非空值。
  for (const row of register) {
    const d = draftOf(row.student_id);
    if (!d.register) d.register = row;
  }
  for (const row of balance) {
    const d = draftOf(row.student_id);
    d.balance.push(row);
  }
  for (const row of consume) {
    const d = draftOf(row.student_id);
    d.consume.push(row);
  }

  const students: ManagerLedgerStudent[] = [];
  let balanceRows = 0;
  let registerStudents = 0;
  let balanceStudents = 0;
  let consumeRows = 0;
  let totalRest = 0;
  let totalSubjectRest = 0;
  let totalUnallocated = 0;
  let totalConsume = 0;
  let totalPendingSubjects = 0;
  let totalConsumeStudents = 0;
  const fetchedTimes: string[] = [];
  for (const row of register) if (row.snapshot_dt) fetchedTimes.push(row.snapshot_dt);
  for (const row of balance) if (row.snapshot_dt) fetchedTimes.push(row.snapshot_dt);
  for (const row of consume) if (row.snapshot_dt) fetchedTimes.push(row.snapshot_dt);

  for (const [studentId, draft] of drafts) {
    const reg = draft.register;
    const managerNo =
      clean(reg?.manager_no) ||
      clean(draft.balance.find((r) => clean(r.manager_no))?.manager_no) ||
      clean(draft.consume.find((r) => clean(r.manager_no))?.manager_no) ||
      null;
    const managerName =
      clean(reg?.manager) ||
      clean(draft.balance.find((r) => clean(r.manager))?.manager) ||
      clean(draft.consume.find((r) => clean(r.manager))?.manager) ||
      null;
    const studentName =
      clean(reg?.student_name) ||
      clean(draft.balance.find((r) => clean(r.student_name))?.student_name) ||
      clean(draft.consume.find((r) => clean(r.student_name))?.student_name) ||
      studentId;
    const grade =
      clean(reg?.grade) ||
      clean(draft.balance.find((r) => clean(r.grade))?.grade) ||
      clean(draft.consume.find((r) => clean(r.grade))?.grade) ||
      null;
    const status = clean(reg?.student_status) || '未知';
    const managerKey = managerKeyOf(managerNo, managerName);
    const subjects = new Map<string, ManagerLedgerSubject>();
    const subjectOf = (raw: string | null) => {
      const subject = clean(raw) || '（未填科目）';
      let item = subjects.get(subject);
      if (!item) {
        item = { subject, remainingHours: null, statuses: [], productTypes: [], lastChangeDate: null, consumeHours: 0 };
        subjects.set(subject, item);
      }
      return item;
    };
    for (const row of draft.balance) {
      balanceRows += 1;
      const item = subjectOf(row.subject);
      item.remainingHours = round2((item.remainingHours ?? 0) + (row.remaining_hours ?? 0));
      const subjectStatus = clean(row.subject_status);
      if (subjectStatus && !item.statuses.includes(subjectStatus)) item.statuses.push(subjectStatus);
      const product = clean(row.course_product);
      if (product && !item.productTypes.includes(product)) item.productTypes.push(product);
      const changed = clean(row.change_date);
      if (changed && (!item.lastChangeDate || changed > item.lastChangeDate)) item.lastChangeDate = changed;
    }
    for (const row of draft.consume) {
      consumeRows += 1;
      subjectOf(row.subject).consumeHours += row.consume_hours ?? 0;
    }
    const subjectList = [...subjects.values()]
      .map((item) => ({
        ...item,
        statuses: item.statuses.sort((a, b) => a.localeCompare(b, 'zh-CN')),
        productTypes: item.productTypes.sort((a, b) => a.localeCompare(b, 'zh-CN')),
        consumeHours: round2(item.consumeHours),
      }))
      .sort(
        (a, b) => (b.remainingHours ?? -1) - (a.remainingHours ?? -1) || a.subject.localeCompare(b.subject, 'zh-CN'),
      );
    const subjectRestHours = round2(subjectList.reduce((sum, item) => sum + (item.remainingHours ?? 0), 0));
    const balanceSubjectCount = subjectList.filter((item) => item.remainingHours !== null).length;
    const consumeHours = round2(subjectList.reduce((sum, item) => sum + item.consumeHours, 0));
    const consumeSubjectCount = subjectList.filter((item) => item.consumeHours > 0).length;
    const hasRegister = reg !== null;
    const restHours = hasRegister ? round2(reg.rest_quantity ?? 0) : draft.balance.length > 0 ? subjectRestHours : null;
    const restHoursSource: ManagerLedgerStudent['restHoursSource'] = hasRegister
      ? 'register'
      : draft.balance.length > 0
        ? 'subject-sum'
        : 'none';
    const unallocatedHours = hasRegister ? round2(Math.max(0, (restHours ?? 0) - subjectRestHours)) : 0;
    const pendingSubject = subjectList.filter((item) => item.statuses.includes('待开课')).length;
    if (hasRegister) {
      registerStudents += 1;
    }
    totalRest += restHours ?? 0;
    if (draft.balance.length > 0) balanceStudents += 1;
    if (consumeHours > 0) {
      totalConsumeStudents += 1;
    }
    totalSubjectRest += subjectRestHours;
    totalUnallocated += unallocatedHours;
    totalConsume += consumeHours;
    totalPendingSubjects += pendingSubject;
    students.push({
      key: studentId,
      studentId,
      studentName,
      grade,
      managerKey,
      managerNo,
      managerName,
      status,
      restHours,
      restHoursSource,
      subjectRestHours,
      unallocatedHours,
      subjectCount: balanceSubjectCount,
      consumeHours,
      consumeSubjectCount,
      subjects: subjectList,
    });
  }

  const managerMap = new Map<string, ManagerLedgerManager>();
  for (const student of students) {
    let manager = managerMap.get(student.managerKey);
    if (!manager) {
      manager = {
        managerKey: student.managerKey,
        managerNo: student.managerNo,
        managerName: student.managerName,
        students: 0,
        inClassStudents: 0,
        stopStudents: 0,
        pendingStudents: 0,
        unknownStatusStudents: 0,
        subjectCount: 0,
        pendingSubjects: 0,
        restHours: 0,
        subjectRestHours: 0,
        unallocatedHours: 0,
        consumeHours: 0,
        consumeStudents: 0,
        consumeSubjectCount: 0,
        avgConsumeHours: null,
      };
      managerMap.set(student.managerKey, manager);
    }
    manager.students += 1;
    if (student.status === '在读') manager.inClassStudents += 1;
    else if (student.status === '停课') manager.stopStudents += 1;
    else if (student.status === '待开课') manager.pendingStudents += 1;
    else manager.unknownStatusStudents += 1;
    manager.subjectCount += student.subjectCount;
    manager.pendingSubjects += student.subjects.filter(
      (item) => item.remainingHours !== null && item.statuses.includes('待开课'),
    ).length;
    manager.restHours += student.restHours ?? 0;
    manager.subjectRestHours += student.subjectRestHours;
    manager.unallocatedHours += student.unallocatedHours;
    manager.consumeHours += student.consumeHours;
    if (student.consumeHours > 0) manager.consumeStudents += 1;
    manager.consumeSubjectCount += student.consumeSubjectCount;
  }
  const managers = [...managerMap.values()]
    .map((manager) => ({
      ...manager,
      restHours: round2(manager.restHours),
      subjectRestHours: round2(manager.subjectRestHours),
      unallocatedHours: round2(manager.unallocatedHours),
      consumeHours: round2(manager.consumeHours),
      avgConsumeHours: manager.consumeStudents > 0 ? round2(manager.consumeHours / manager.consumeStudents) : null,
    }))
    .sort((a, b) => b.restHours - a.restHours || b.students - a.students);

  students.sort(
    (a, b) =>
      (a.managerName ?? '\uffff').localeCompare(b.managerName ?? '\uffff', 'zh-CN') ||
      a.studentName.localeCompare(b.studentName, 'zh-CN') ||
      a.studentId.localeCompare(b.studentId),
  );
  const snapshotAt = fetchedTimes.sort().at(-1) ?? null;
  return {
    reportId,
    month: consumeMonth ?? report.stat_month,
    snapshotAt,
    fetchedAt: snapshotAt,
    managers,
    students,
    totals: {
      students: students.length,
      registerStudents,
      balanceStudents,
      consumeStudents: totalConsumeStudents,
      subjectCount: students.reduce((sum, student) => sum + student.subjectCount, 0),
      balanceRows,
      consumeRows,
      pendingSubjects: totalPendingSubjects,
      restHours: round2(totalRest),
      subjectRestHours: round2(totalSubjectRest),
      unallocatedHours: round2(totalUnallocated),
      consumeHours: round2(totalConsume),
    },
    note: '学生剩余课时取自在册学生快照；科目余额取排课余额快照并按学生×科目聚合（同一科目不同产品合并展示）；课消取当月实际课消。未分配差额只表示在册余额高于各科余额合计，不等同于财务确认；只有课消、没有快照的学生保留并标为未知状态。',
  };
}
