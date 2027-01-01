import { renewalDb } from './db.js';
import { getActionList } from './actionList.js';
import { getBiDepartmentContext } from './analytics.js';
import { departmentOf } from './personDepartment.js';

/**
 * 学管综合管理台账：一位学管一行，把开会要用的数放一起。
 *
 * 口径（全部按当前批次，不跨批次借数）：
 *   在册学生 / 剩余课时：BI 在册余额最新快照（renewal_student_register）；没有该快照时退回科目余额表去重学生。
 *   续生率：只认续生率学生明细（renewal_student_detail），学管归属以明细自己的 manager 为准；学管台账不做续科率。
 *   未支付待收：定金券按学生当前学管归，一张券挂多个学生时金额按人数平分、张数每个学管各记一次。
 *   续费业绩：个人业绩统计按「姓名(工号)」拆姓名汇总；没有业绩表时退回学管业绩表，两者都没有就留空而不是填 0。
 *   今日待办：今日行动的聚焦结果（每位学管推出几条、还压着几条）。
 */

export interface ManagerLedgerRow {
  manager: string;
  managerNo: string | null;
  /** 在册学生数（最新余额快照去重） */
  students: number;
  /** 剩余课时合计 */
  hours: number;
  /** 续生率覆盖的学生数 */
  renewStudents: number;
  renewed: number;
  notRenewed: number;
  /** 续生率，两位小数；没有续生率明细时为 null */
  renewRate: number | null;
  /** 未支付定金券待收金额（按学生当前学管均摊） */
  depositUnpaid: number;
  /** 这位学管名下涉及的未支付券张数 */
  depositCoupons: number;
  /** 续费业绩；该批次没有业绩表时为 null */
  perf: number | null;
  /** 今日行动里属于这位学管的条数 */
  todos: number;
  /** 其中今天已排进名单的条数 */
  picked: number;
  /** 未续学生（最多 30 个，姓名+年级），点开就能照着打电话 */
  notRenewedStudents: string[];
  /** 停课学生数与他们的剩余课时：课时最多的那批人往往最该先打电话 */
  pausedStudents: number;
  pausedHours: number;
  /** 停课学生（姓名·年级·剩余课时，最多 30 个） */
  pausedStudentList: string[];
  /** 本月课消小时与有课消的学生数 */
  consumeHours: number;
  consumeStudents: number;
  /** 课时周转：本月课消 ÷ 剩余课时；剩余为 0 时 null */
  turnoverRate: number | null;
  /** 本月退费（个人业绩统计里该学管名下退费合同金额，取绝对值）；没有业绩表时为 null */
  refund: number | null;
  /** 退费合同数 */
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
  /** 余额快照日期，没有则为 null */
  snapshotDate: string | null;
  /** 未支付券总张数与总金额（跨学管去重后的口径） */
  couponCount: number;
  couponAmount: number;
  perfSource: 'actual_perf' | 'manager_perf' | 'none';
  /** 本月课消取自哪个统计月份；没有课消数据时 null */
  consumeMonth: string | null;
  /** 本月退费取自哪个统计月份；没有业绩表时 null */
  refundMonth: string | null;
  /** 口径说明，页面直接展示，避免同一张表被读成两种意思 */
  notes: string[];
  /** 当前台账按哪个部门筛选；「全部」/未传表示不筛 */
  department?: string;
}

export interface ManagerLedger {
  rows: ManagerLedgerRow[];
  totals: ManagerLedgerTotals;
  meta: ManagerLedgerMeta;
}

const UNASSIGNED = '未分配';
const NOT_RENEWED_LIMIT = 30;

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function managerOf(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || UNASSIGNED;
}

function splitIds(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** 「学管乙(X49763)」→「学管乙」：业绩表只有这个写法，和学管名对齐只能取括号前 */
function personName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[（(].*$/, '').trim();
}

type Draft = ManagerLedgerRow & { notRenewedList: string[]; pausedList: string[] };

export function getManagerLedger(reportId: number, opts?: { userId?: number; department?: string }): ManagerLedger {
  const rows = new Map<string, Draft>();
  const ensure = (manager: string, managerNo: string | null = null): Draft => {
    const key = manager || UNASSIGNED;
    let row = rows.get(key);
    if (!row) {
      row = {
        manager: key,
        managerNo: managerNo && managerNo.trim() ? managerNo.trim() : null,
        students: 0,
        hours: 0,
        renewStudents: 0,
        renewed: 0,
        notRenewed: 0,
        renewRate: null,
        depositUnpaid: 0,
        depositCoupons: 0,
        perf: null,
        todos: 0,
        picked: 0,
        notRenewedStudents: [],
        notRenewedList: [],
        pausedList: [],
        pausedStudents: 0,
        pausedHours: 0,
        pausedStudentList: [],
        consumeHours: 0,
        consumeStudents: 0,
        turnoverRate: null,
        refund: null,
        refundContracts: 0,
      };
      rows.set(key, row);
    } else if (!row.managerNo && managerNo && managerNo.trim()) {
      row.managerNo = managerNo.trim();
    }
    return row;
  };

  const notes: string[] = [];

  // ① 在册学生与剩余课时：只认余额最新快照；快照缺失时退回科目余额去重
  const snapshot = renewalDb
    .prepare('SELECT MAX(snapshot_dt) AS d FROM renewal_student_register WHERE report_id = ?')
    .get(reportId) as { d: string | null } | undefined;
  const snapshotDate = snapshot?.d ?? null;
  const registerByStudent = new Map<string, string>();

  if (snapshotDate) {
    const register = renewalDb
      .prepare(
        'SELECT student_id, student_name, grade, manager, manager_no, student_status, rest_quantity FROM renewal_student_register WHERE report_id = ? AND snapshot_dt = ?',
      )
      .all(reportId, snapshotDate) as Array<{
      student_id: string;
      student_name: string | null;
      grade: string | null;
      manager: string | null;
      manager_no: string | null;
      student_status: string | null;
      rest_quantity: number | null;
    }>;
    for (const row of register) {
      const manager = managerOf(row.manager);
      const draft = ensure(manager, row.manager_no);
      const rest = Number(row.rest_quantity ?? 0);
      draft.students += 1;
      draft.hours += rest;
      if (row.student_id) registerByStudent.set(row.student_id, manager);
      // 停课学生单独记账：这些人课时最多、课消为 0，是每周例会第一个要看的口子
      if ((row.student_status ?? '').trim() === '停课') {
        draft.pausedStudents += 1;
        draft.pausedHours += rest;
        const name = (row.student_name ?? '').trim();
        if (name) {
          const grade = (row.grade ?? '').trim();
          const hoursText = rest > 0 ? ' ' + rest.toFixed(1) + 'h' : '';
          draft.pausedList.push((grade ? name + '·' + grade : name) + hoursText);
        }
      }
    }
  } else {
    notes.push('这个批次没有在册学生快照，在册学生与剩余课时退回科目余额表去重统计');
  }

  const balanceSnapshot = renewalDb
    .prepare('SELECT MAX(snapshot_dt) AS d FROM renewal_plan_balance WHERE report_id = ?')
    .get(reportId) as { d: string | null } | undefined;
  if (!snapshotDate && balanceSnapshot?.d) {
    const balances = renewalDb
      .prepare(
        'SELECT student_id, manager, manager_no, remaining_hours FROM renewal_plan_balance WHERE report_id = ? AND snapshot_dt = ?',
      )
      .all(reportId, balanceSnapshot.d) as Array<{
      student_id: string;
      manager: string | null;
      manager_no: string | null;
      remaining_hours: number | null;
    }>;
    const seen = new Set<string>();
    for (const row of balances) {
      const manager = managerOf(row.manager);
      const draft = ensure(manager, row.manager_no);
      draft.hours += Number(row.remaining_hours ?? 0);
      if (!seen.has(row.student_id)) {
        seen.add(row.student_id);
        draft.students += 1;
      }
      if (row.student_id) registerByStudent.set(row.student_id, manager);
    }
  }

  // ② 续生率：学管只做续生率，续科率不在这张表里
  const details = renewalDb
    .prepare('SELECT student_id, student_name, manager, grade, renewed FROM renewal_student_detail WHERE report_id = ?')
    .all(reportId) as Array<{
    student_id: string;
    student_name: string | null;
    manager: string | null;
    grade: string | null;
    renewed: number | null;
  }>;
  const detailByStudent = new Map<string, string>();
  for (const row of details) {
    const manager = managerOf(row.manager);
    const draft = ensure(manager);
    draft.renewStudents += 1;
    if (Number(row.renewed ?? 0) > 0) {
      draft.renewed += 1;
    } else {
      draft.notRenewed += 1;
      const name = (row.student_name ?? '').trim();
      const grade = (row.grade ?? '').trim();
      if (name) draft.notRenewedList.push(grade ? name + '·' + grade : name);
    }
    if (row.student_id) detailByStudent.set(row.student_id, manager);
  }

  // ③ 未支付定金券：按学生当前学管归，一张券跨多个学生时按人数平分
  const coupons = renewalDb
    .prepare("SELECT student_id, amount FROM renewal_deposit_coupon WHERE report_id = ? AND pay_status = '未支付'")
    .all(reportId) as Array<{ student_id: string | null; amount: number | null }>;
  let couponCount = 0;
  let couponAmount = 0;
  for (const coupon of coupons) {
    const amount = Number(coupon.amount ?? 0);
    couponCount += 1;
    couponAmount += amount;
    const ids = splitIds(coupon.student_id);
    const owners = ids.length
      ? ids.map((id) => registerByStudent.get(id) ?? detailByStudent.get(id) ?? UNASSIGNED)
      : [UNASSIGNED];
    const share = amount / owners.length;
    const touched = new Set<string>();
    for (const owner of owners) {
      const draft = ensure(owner);
      draft.depositUnpaid += share;
      touched.add(owner);
    }
    for (const owner of touched) ensure(owner).depositCoupons += 1;
  }
  if (coupons.length) {
    notes.push('未支付定金券按学生当前学管归：一张券挂多个学生时金额按人数平分，张数每位相关学管各记一次');
  }

  // ④ 续费业绩：个人业绩统计优先，退回学管业绩表；都没有就留空
  let perfSource: ManagerLedgerMeta['perfSource'] = 'none';
  const actualPerf = renewalDb
    .prepare('SELECT person, renew_amount FROM renewal_actual_perf WHERE report_id = ?')
    .all(reportId) as Array<{ person: string | null; renew_amount: number | null }>;
  if (actualPerf.length) {
    perfSource = 'actual_perf';
    for (const row of actualPerf) {
      const name = personName(row.person);
      if (!name) continue;
      const draft = ensure(name);
      draft.perf = (draft.perf ?? 0) + Number(row.renew_amount ?? 0);
    }
  } else {
    const managerPerf = renewalDb
      .prepare('SELECT manager_name, renew_total FROM manager_perf WHERE report_id = ?')
      .all(reportId) as Array<{ manager_name: string | null; renew_total: number | null }>;
    if (managerPerf.length) {
      perfSource = 'manager_perf';
      for (const row of managerPerf) {
        const draft = ensure(managerOf(row.manager_name));
        draft.perf = (draft.perf ?? 0) + Number(row.renew_total ?? 0);
      }
    }
  }
  if (perfSource === 'none') {
    notes.push('这个批次没有个人业绩统计，续费业绩列留空而不是填 0');
  }

  // ④b 本月退费：退费也挂在业绩人员名下（个人业绩统计里一行一张退费合同），
  //     取绝对值按人汇总；没有业绩表时留空，和续费业绩同一套口径
  let refundMonth: string | null = null;
  if (perfSource === 'actual_perf') {
    const refundRows = renewalDb
      .prepare(
        "SELECT COALESCE(stat_month, '') AS month, person, SUM(ABS(COALESCE(refund_amount, 0))) AS refund, COUNT(*) AS contracts" +
          ' FROM renewal_live_perf WHERE report_id = ? AND ABS(COALESCE(refund_amount, 0)) > 0' +
          ' GROUP BY stat_month, person',
      )
      .all(reportId) as Array<{ month: string; person: string | null; refund: number | null; contracts: number }>;
    if (refundRows.length) {
      // 只看最新一个统计月份，跟「本月课消」一样按最新批次走，不把历史退费累进来
      refundMonth = refundRows.reduce((max, row) => (row.month > max ? row.month : max), '');
      for (const row of refundRows) {
        if (row.month !== refundMonth) continue;
        const name = personName(row.person);
        if (!name) continue;
        const draft = ensure(name);
        draft.refund = (draft.refund ?? 0) + Number(row.refund ?? 0);
        draft.refundContracts += Number(row.contracts ?? 0);
      }
      notes.push(
        '本月退费按个人业绩统计里的退费合同金额（取绝对值）归到业绩人员名下，和续费业绩同一批数据；' +
          (refundMonth || '未知月份') +
          ' 之外的历史退费不计',
      );
    } else {
      notes.push('这个批次没有退费合同，本月退费列留空而不是填 0');
    }
  }

  // ⑤ 本月课消：课时周转的分母，只看本月这一批；没有课消数据时留空并说明
  const consume = renewalDb
    .prepare(
      'SELECT manager, manager_no, COUNT(DISTINCT student_id) AS students, SUM(consume_hours) AS hours FROM renewal_month_consume WHERE report_id = ? AND stat_month = (SELECT MAX(stat_month) FROM renewal_month_consume WHERE report_id = ?) GROUP BY manager, manager_no',
    )
    .all(reportId, reportId) as Array<{
    manager: string | null;
    manager_no: string | null;
    students: number;
    hours: number | null;
  }>;
  const consumeMonthRow = renewalDb
    .prepare('SELECT MAX(stat_month) AS m FROM renewal_month_consume WHERE report_id = ?')
    .get(reportId) as { m: string | null } | undefined;
  const consumeMonth = consumeMonthRow?.m ?? null;
  if (consume.length) {
    for (const row of consume) {
      const draft = ensure(managerOf(row.manager), row.manager_no);
      draft.consumeHours += Number(row.hours ?? 0);
      draft.consumeStudents += Number(row.students ?? 0);
    }
  } else {
    notes.push('这个批次没有本月课消数据，课时周转列留空而不是填 0');
  }

  // ⑥ 今日待办：沿用今日行动的聚焦结果，页面上的数和行动页一致
  const actionList = getActionList(reportId);
  const byOwner = actionList.focus?.byOwner;
  if (byOwner && byOwner.length) {
    for (const owner of byOwner) {
      const draft = ensure(managerOf(owner.owner));
      draft.todos += owner.total;
      draft.picked += owner.picked;
    }
  } else {
    for (const item of actionList.items) {
      ensure(managerOf(item.owner)).todos += 1;
    }
  }

  let list = [...rows.values()].sort((a, b) => b.hours - a.hours || a.manager.localeCompare(b.manager, 'zh-Hans-CN'));
  /**
   * 业绩人员部门归属同样管学管台账：这里原本把业绩表里的非学管（退费/新签/班主任…）也 ensure 进 rows，
   * 于是人工把他们设成别的部门后，学管台账仍然一排非学管。归属按业绩人员部门归属同一份上下文判断；
   * 不传 department/userId 时保持老调用方的全量口径（单测 / 导出脚本）。
   */
  const requestedDepartment = (opts?.department ?? '').trim();
  const departmentFilter =
    requestedDepartment && requestedDepartment !== '全部' && opts?.userId ? requestedDepartment : '';
  if (departmentFilter && opts?.userId) {
    const ctx = getBiDepartmentContext(reportId, opts.userId);
    list = list.filter(
      (row) => row.manager !== UNASSIGNED && departmentOf(row.manager, ctx).department === departmentFilter,
    );
    notes.push(
      '按「业绩人员部门归属」筛选：' + departmentFilter + '；其余部门人员不进入本台账，合计随之只统计当前部门。',
    );
  }
  const totals: ManagerLedgerTotals = {
    students: 0,
    hours: 0,
    renewStudents: 0,
    renewed: 0,
    notRenewed: 0,
    renewRate: null,
    depositUnpaid: 0,
    depositCoupons: 0,
    perf: null,
    todos: 0,
    picked: 0,
    pausedStudents: 0,
    pausedHours: 0,
    consumeHours: 0,
    consumeStudents: 0,
    turnoverRate: null,
    refund: null,
    refundContracts: 0,
  };
  for (const row of list) {
    // 合计用未四舍五入的值累加，再统一取整：否则逐行取整会让合计和券总额差几分钱
    totals.students += row.students;
    totals.hours += row.hours;
    totals.renewStudents += row.renewStudents;
    totals.renewed += row.renewed;
    totals.notRenewed += row.notRenewed;
    totals.depositUnpaid += row.depositUnpaid;
    totals.depositCoupons += row.depositCoupons;
    totals.todos += row.todos;
    totals.picked += row.picked;
    totals.pausedStudents += row.pausedStudents;
    totals.pausedHours += row.pausedHours;
    totals.consumeHours += row.consumeHours;
    totals.consumeStudents += row.consumeStudents;
    if (row.perf !== null) totals.perf = (totals.perf ?? 0) + row.perf;
    // 退费数据在的时候，没退过的学管就是 0（不是「缺数据」）；整批没有业绩表时才是 null
    if (refundMonth !== null) row.refund = row.refund ?? 0;
    if (row.refund !== null) {
      totals.refund = (totals.refund ?? 0) + row.refund;
      totals.refundContracts += row.refundContracts;
      row.refund = round(row.refund, 2);
    }
    row.hours = round(row.hours, 1);
    row.depositUnpaid = round(row.depositUnpaid, 2);
    row.renewRate = row.renewStudents > 0 ? round((row.renewed / row.renewStudents) * 100, 2) : null;
    // 周转率 = 本月课消 ÷ 剩余课时：剩余为 0 或没有课消数据时留空，不拿 0 冒充「周转极慢」
    row.turnoverRate = row.hours > 0 && consume.length ? round((row.consumeHours / row.hours) * 100, 1) : null;
    row.notRenewedStudents = row.notRenewedList.slice(0, NOT_RENEWED_LIMIT);
    row.pausedStudentList = row.pausedList.slice(0, NOT_RENEWED_LIMIT);
    delete (row as Partial<Draft>).notRenewedList;
    delete (row as Partial<Draft>).pausedList;
  }
  totals.hours = round(totals.hours, 1);
  totals.pausedHours = round(totals.pausedHours, 1);
  totals.consumeHours = round(totals.consumeHours, 1);
  totals.depositUnpaid = round(totals.depositUnpaid, 2);
  if (totals.refund !== null) totals.refund = round(totals.refund, 2);
  totals.renewRate = totals.renewStudents > 0 ? round((totals.renewed / totals.renewStudents) * 100, 2) : null;
  totals.turnoverRate =
    totals.hours > 0 && consume.length ? round((totals.consumeHours / totals.hours) * 100, 1) : null;

  if (!snapshotDate && !balanceSnapshot?.d) {
    notes.push('这个批次既没有在册学生快照也没有科目余额快照，在册学生与剩余课时为空');
  }

  return {
    rows: list,
    totals,
    meta: {
      snapshotDate: snapshotDate ?? balanceSnapshot?.d ?? null,
      couponCount,
      couponAmount: round(couponAmount, 2),
      perfSource,
      consumeMonth,
      refundMonth,
      notes,
      department: departmentFilter || '全部',
    },
  };
}
