import { renewalDb } from '../renewal/db.js';
import { loadManualDepartments } from '../renewal/personDepartment.js';
import { getOperatingIncome, type IncomePart } from './income.js';
import { getTeacherIncomeOverview } from './teacherIncome.js';
import { readPersonalizedConsume } from './personalizedConsume.js';
import { teacherConsumeGroupOf } from './teacherConsume.js';
import { getPersonalAttendance, type PersonalAttendanceBoard } from './personalAttendance.js';

export interface ForecastLine {
  key: string;
  label: string;
  amount: number;
  sharePct: number | null;
  lastYearAmount: number | null;
  yoyPct: number | null;
}
export interface DepartmentLine extends ForecastLine {
  refundAmount: number;
  netAmount: number;
  classification: string;
}
export interface GroupLine extends ForecastLine {
  hours: number | null;
  lastYearHours: number | null;
  hoursYoyPct: number | null;
}
export interface CampusLine extends GroupLine {
  hoursAsOf: string | null;
  lastYearHoursAsOf: string | null;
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
  byDepartment: DepartmentLine[];
  byGroup: GroupLine[];
  byCampus: CampusLine[];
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
  /** 逐节考勤的独立进度与近 7 日节奏预测；未同步该月考勤时为 null，不混入月报实际课时。 */
  attendance: PersonalAttendanceBoard | null;
  notes: string[];
}

export interface ForecastOptions {
  asOf?: string;
}
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const pct = (part: number, base: number) => (base > 0 ? round2((part / base) * 100) : null);
const growth = (cur: number | null, base: number | null) =>
  cur !== null && base !== null && base !== 0 ? round2(((cur - base) / Math.abs(base)) * 100) : null;
const isDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
function addDays(date: string, days: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function beijingToday(): string {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}
function beijingDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 10) : null;
}
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
export function mondayOf(date: string): string {
  const d = new Date(date + 'T00:00:00Z');
  const wd = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (wd === 0 ? 6 : wd - 1));
  return d.toISOString().slice(0, 10);
}
function weekdays(from: string, to: string): number {
  if (to < from) return 0;
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    if (wd >= 1 && wd <= 5) n++;
  }
  return n;
}
function findReport(ownerId: number, month: string): number | null {
  const row = renewalDb
    .prepare(
      "SELECT id FROM renewal_report WHERE uploaded_by = ? AND stat_month = ? AND status IN ('committed','committed_with_warnings') ORDER BY id DESC LIMIT 1",
    )
    .get(ownerId, month) as { id: number } | undefined;
  return row?.id ?? null;
}
interface LiveRow {
  person: string | null;
  organization: string | null;
  new_amount: number | null;
  renew_amount: number | null;
  refund_amount: number | null;
}
function liveRows(reportId: number | null): LiveRow[] {
  if (!reportId) return [];
  return renewalDb
    .prepare(
      'SELECT person, organization, new_amount, renew_amount, refund_amount FROM renewal_live_perf WHERE report_id = ?',
    )
    .all(reportId) as LiveRow[];
}
function rosterFor(reportId: number | null): { managers: Set<string>; teachers: Set<string> } {
  const managers = new Set<string>();
  const teachers = new Set<string>();
  if (!reportId) return { managers, teachers };
  for (const row of renewalDb
    .prepare(
      "SELECT DISTINCT TRIM(manager) AS name FROM renewal_subject_detail WHERE report_id = ? AND manager IS NOT NULL AND TRIM(manager) <> ''",
    )
    .all(reportId) as Array<{ name: string }>)
    managers.add(row.name);
  for (const row of renewalDb
    .prepare(
      "SELECT DISTINCT TRIM(teacher) AS name FROM renewal_subject_detail WHERE report_id = ? AND teacher IS NOT NULL AND TRIM(teacher) <> ''",
    )
    .all(reportId) as Array<{ name: string }>)
    teachers.add(row.name);
  return { managers, teachers };
}
function departmentGroups(
  ownerId: number,
  reportId: number | null,
): Map<string, { amount: number; refund: number; classification: Map<string, number> }> {
  const out = new Map<string, { amount: number; refund: number; classification: Map<string, number> }>();
  if (!reportId) return out;
  const manual = loadManualDepartments(ownerId);
  const roster = rosterFor(reportId);
  for (const row of liveRows(reportId)) {
    const person = String(row.person ?? '').trim();
    const org = String(row.organization ?? '').trim();
    let department = '';
    let kind = '';
    if (person && manual.get(person)) {
      department = manual.get(person)!;
      kind = 'manual';
    } else if (person && roster.managers.has(person)) {
      department = '学习管理部';
      kind = 'roster';
    } else if (person && roster.teachers.has(person)) {
      department = '个性化教学部';
      kind = 'roster';
    } else if (org && !/(学习中心|校区|分公司|集团|事业部|部门)$/.test(org)) {
      department = org;
      kind = 'organization';
    } else {
      department = '未归属';
      kind = 'unassigned';
    }
    const current = out.get(department) ?? { amount: 0, refund: 0, classification: new Map<string, number>() };
    current.amount += Number(row.new_amount ?? 0) + Number(row.renew_amount ?? 0);
    current.refund += Number(row.refund_amount ?? 0);
    current.classification.set(kind, (current.classification.get(kind) ?? 0) + 1);
    out.set(department, current);
  }
  return out;
}
interface SaturationRow {
  campus_name?: unknown;
  subject_name?: unknown;
  subject_group_name?: unknown;
  grade_name?: unknown;
  product_type_name?: unknown;
  ooo_consume_hours?: unknown;
  otm_consume_hours?: unknown;
  consume_hours?: unknown;
  between_date?: unknown;
}
function campusHours(month: string, ownerId: number): Map<string, { hours: number; asOf: string | null }> {
  const out = new Map<string, { hours: number; asOf: string | null }>();
  const raw = renewalDb
    .prepare(
      "SELECT payload FROM renewal_metric_raw WHERE owner_id = ? AND report_code = 'subjectGroupSaturationMon' AND stat_month = ? ORDER BY fetched_at DESC, id DESC LIMIT 1",
    )
    .get(ownerId, month) as { payload: string } | undefined;
  if (!raw) return out;
  try {
    const parsed: unknown = JSON.parse(raw.payload);
    const rows = (Array.isArray(parsed) ? parsed : [parsed]) as SaturationRow[];
    const summary = (v: unknown) => {
      const s = String(v ?? '').trim();
      return s === '' || s === '汇总';
    };
    for (const row of rows) {
      const campus = String(row.campus_name ?? '').trim();
      if (
        !campus ||
        !summary(row.subject_name) ||
        !summary(row.subject_group_name) ||
        !summary(row.grade_name) ||
        !summary(row.product_type_name)
      )
        continue;
      const ooo = Number(row.ooo_consume_hours ?? 0);
      const otm = Number(row.otm_consume_hours ?? 0);
      if (!Number.isFinite(ooo) || !Number.isFinite(otm)) continue;
      const range = String(row.between_date ?? '').trim();
      const asOf =
        range.length >= 16
          ? `${range.slice(0, 4)}-${range.slice(4, 6)}-${range.slice(6, 8)}~${range.slice(9, 13)}-${range.slice(13, 15)}-${range.slice(15, 17)}`
          : null;
      const prev = out.get(campus);
      if (!prev || ooo + otm >= prev.hours) out.set(campus, { hours: round2(ooo + otm), asOf });
    }
  } catch {
    /* malformed raw data is reported as unavailable */
  }
  return out;
}
function incomePartAmount(part: IncomePart): number {
  return Number(part.actual ?? part.total ?? 0);
}

export function getCapacityForecast(
  ownerId: number,
  requestedMonth?: string | null,
  options: ForecastOptions = {},
): CapacityForecast | null {
  let month = requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : '';
  if (!month) {
    const row = renewalDb
      .prepare(
        "SELECT stat_month AS month FROM renewal_report WHERE uploaded_by = ? AND status IN ('committed','committed_with_warnings') ORDER BY stat_month DESC LIMIT 1",
      )
      .get(ownerId) as { month: string } | undefined;
    month = row?.month ?? '';
  }
  if (!month) return null;
  const asOf = options.asOf && isDate(options.asOf) ? options.asOf : beijingToday();
  const prevMonth = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
  const reportId = findReport(ownerId, month);
  const prevReportId = findReport(ownerId, prevMonth);

  const currentLive = liveRows(reportId);
  const newAmount = round2(currentLive.reduce((s, r) => s + Number(r.new_amount ?? 0), 0));
  const renewAmount = round2(currentLive.reduce((s, r) => s + Number(r.renew_amount ?? 0), 0));
  const refundAmount = round2(currentLive.reduce((s, r) => s + Number(r.refund_amount ?? 0), 0));
  const achievement = round2(newAmount + renewAmount);
  const targetRow = reportId
    ? (renewalDb
        .prepare(
          'SELECT COALESCE(SUM(target_amount), 0) AS total, COUNT(*) AS n FROM renewal_manager_target WHERE report_id = ? AND user_id = ?',
        )
        .get(reportId, ownerId) as { total: number; n: number })
    : { total: 0, n: 0 };
  const targetAmount = targetRow.n > 0 ? round2(targetRow.total) : null;

  const deptCur = departmentGroups(ownerId, reportId);
  const deptPrev = departmentGroups(ownerId, prevReportId);
  const deptKeys = [...new Set([...deptCur.keys(), ...deptPrev.keys()])];
  const byDepartment: DepartmentLine[] = deptKeys
    .map((key) => {
      const cur = deptCur.get(key);
      const amount = round2(cur?.amount ?? 0);
      const base = prevReportId ? round2(deptPrev.get(key)?.amount ?? 0) : null;
      const topKind = cur
        ? ([...cur.classification.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unassigned')
        : 'absent';
      return {
        key,
        label: key,
        amount,
        refundAmount: round2(cur?.refund ?? 0),
        netAmount: round2(amount - (cur?.refund ?? 0)),
        sharePct: pct(amount, achievement),
        lastYearAmount: base,
        yoyPct: growth(amount, base),
        classification: topKind,
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const curInc = getOperatingIncome(month, ownerId);
  const prevInc = getOperatingIncome(prevMonth, ownerId);
  const prevCampusHours = campusHours(prevMonth, ownerId);
  const curCampusHours = campusHours(month, ownerId);
  const prevCampusRev = new Map((prevInc?.byCampus ?? []).map((p) => [p.label, incomePartAmount(p)]));
  const campusNames = [...new Set([...(curInc?.byCampus ?? []).map((p) => p.label), ...curCampusHours.keys()])];
  const byCampus: CampusLine[] = campusNames
    .map((label) => {
      const part = (curInc?.byCampus ?? []).find((p) => p.label === label);
      const amount = part ? incomePartAmount(part) : 0;
      const base = prevInc ? (prevCampusRev.get(label) ?? 0) : null;
      const curH = curCampusHours.get(label);
      const prevH = prevCampusHours.get(label);
      const hours = curH?.hours ?? null;
      const lastYearHours = prevH?.hours ?? null;
      return {
        key: label,
        label,
        amount,
        sharePct: pct(amount, curInc?.actualTotal ?? curInc?.total ?? 0),
        lastYearAmount: base,
        yoyPct: growth(amount, base),
        hours,
        lastYearHours,
        hoursYoyPct: growth(hours, lastYearHours),
        hoursAsOf: curH?.asOf ?? null,
        lastYearHoursAsOf: prevH?.asOf ?? null,
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const curTeacher = getTeacherIncomeOverview(month, undefined, ownerId);
  const prevTeacher = getTeacherIncomeOverview(prevMonth, undefined, ownerId);
  const curHoursRows = readPersonalizedConsume(ownerId).filter((r) => r.month === month);
  const prevHoursRows = readPersonalizedConsume(ownerId).filter((r) => r.month === prevMonth);
  const aggregateHours = (rows: typeof curHoursRows) => {
    const map = new Map<string, number>();
    for (const row of rows) {
      const group = teacherConsumeGroupOf(row.subject);
      map.set(group, round2((map.get(group) ?? 0) + row.hours));
    }
    return map;
  };
  const curGroupHours = aggregateHours(curHoursRows);
  const prevGroupHours = aggregateHours(prevHoursRows);
  const prevGroupRev = new Map((prevTeacher?.byGroup ?? []).map((g) => [g.group, g.total]));
  const groupNames = [
    ...new Set([
      ...(curTeacher?.byGroup ?? []).map((g) => g.group),
      ...curGroupHours.keys(),
      ...(prevTeacher?.byGroup ?? []).map((g) => g.group),
      ...prevGroupHours.keys(),
    ]),
  ];
  const byGroup: GroupLine[] = groupNames
    .map((label) => {
      const cur = (curTeacher?.byGroup ?? []).find((g) => g.group === label);
      const amount = cur?.total ?? 0;
      const base = prevTeacher ? (prevGroupRev.get(label) ?? 0) : null;
      const hasCurH = curGroupHours.has(label);
      const hasPrevH = prevGroupHours.has(label);
      const hours = hasCurH ? curGroupHours.get(label)! : curHoursRows.length > 0 ? 0 : null;
      const lastYearHours = prevHoursRows.length > 0 ? (hasPrevH ? prevGroupHours.get(label)! : 0) : null;
      return {
        key: label,
        label,
        amount: round2(amount),
        sharePct: pct(amount, curTeacher?.total ?? 0),
        lastYearAmount: base,
        yoyPct: growth(amount, base),
        hours,
        lastYearHours,
        hoursYoyPct: growth(hours, lastYearHours),
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const targetHoursRow = renewalDb
    .prepare('SELECT target_value FROM renewal_ops_target WHERE owner_id = ? AND stat_month = ? LIMIT 1')
    .get(ownerId, month) as { target_value: number | null } | undefined;
  const targetHoursRaw = targetHoursRow?.target_value;
  const targetHours =
    targetHoursRaw !== null && targetHoursRaw !== undefined && Number.isFinite(Number(targetHoursRaw))
      ? round2(Number(targetHoursRaw))
      : null;
  const actualHours = round2(curHoursRows.reduce((s, r) => s + r.hours, 0));
  const fetchedDates = curHoursRows
    .map((r) => beijingDate(r.fetchedAt))
    .filter((d): d is string => !!d)
    .sort();
  const dataAsOf = fetchedDates.at(-1) ?? null;
  const end = monthEnd(month);
  const progressCandidate = dataAsOf && dataAsOf < asOf ? dataAsOf : asOf;
  const progressAsOf =
    progressCandidate < `${month}-01` ? `${month}-01` : progressCandidate > end ? end : progressCandidate;
  const totalWorkingDays = weekdays(`${month}-01`, end);
  const elapsedWorkingDays = weekdays(`${month}-01`, progressAsOf);
  const progress = totalWorkingDays > 0 ? elapsedWorkingDays / totalWorkingDays : null;
  const projectedHours = progress && progress > 0 ? round2(actualHours / progress) : null;
  const thisWeekStart = mondayOf(progressAsOf);
  const nextWeekStart = addDays(thisWeekStart, 7);
  const planStats = (weekStart: string): { hours: number | null; pairs: Set<string> } => {
    if (!reportId) return { hours: null, pairs: new Set() };
    const rows = renewalDb
      .prepare(
        'SELECT student_id, subject, product_type, plan_hours, course_num FROM renewal_plan_course WHERE report_id = ? AND week_start = ?',
      )
      .all(reportId, weekStart) as Array<{
      student_id: string | null;
      subject: string | null;
      product_type: string | null;
      plan_hours: number | null;
      course_num: number | null;
    }>;
    if (rows.length === 0) return { hours: null, pairs: new Set() };
    const pairs = new Set<string>();
    let hours = 0;
    for (const row of rows) {
      const hoursValue = Number(row.plan_hours ?? 0);
      const count = Number(row.course_num ?? 0);
      if (hoursValue > 0 || count > 0)
        pairs.add(`${String(row.student_id ?? '').trim()}\u0001${String(row.subject ?? '').trim()}`);
      if (hoursValue > 0) hours += hoursValue;
    }
    return { hours: round2(hours), pairs };
  };
  const thisWeek = planStats(thisWeekStart);
  const nextWeek = planStats(nextWeekStart);
  const prevWeek = planStats(addDays(thisWeekStart, -7));
  const activePlanPairs = thisWeek.hours === null ? null : thisWeek.pairs.size;
  const newPlanPairs =
    thisWeek.hours === null || prevWeek.hours === null
      ? null
      : [...thisWeek.pairs].filter((p) => !prevWeek.pairs.has(p)).length;

  const attendance = getPersonalAttendance(ownerId, month, { asOf });
  return {
    month,
    previousYearMonth: prevMonth,
    asOf,
    reportId,
    attendance,
    taskAchievement: {
      newAmount,
      renewAmount,
      achievement,
      refundAmount,
      netAmount: round2(achievement - refundAmount),
      targetAmount,
      completionPct: targetAmount !== null && targetAmount > 0 ? round2((achievement / targetAmount) * 100) : null,
      targetSource: 'renewal_manager_target',
      refundExcluded: true,
    },
    byDepartment,
    byGroup,
    byCampus,
    hoursForecast: {
      actualHours,
      targetHours,
      elapsedWorkingDays,
      totalWorkingDays,
      workingProgressPct: round2((elapsedWorkingDays / totalWorkingDays) * 100),
      projectedHours,
      completionPct: targetHours && targetHours > 0 ? round2((actualHours / targetHours) * 100) : null,
      projectedCompletionPct:
        projectedHours !== null && targetHours && targetHours > 0 ? round2((projectedHours / targetHours) * 100) : null,
      gapHours: targetHours !== null ? round2(targetHours - actualHours) : null,
      projectedGapHours: projectedHours !== null && targetHours !== null ? round2(projectedHours - targetHours) : null,
      dataAsOf,
      progressAsOf,
      thisWeekStart,
      thisWeekPlanHours: thisWeek.hours,
      nextWeekPlanHours: nextWeek.hours,
      activePlanPairs,
      newPlanPairs,
    },
    notes: [
      '任务达成额 = 新签业绩 + 续费业绩，退费单列，不从达成额中扣减；目标只取该批次人工设置的学管目标，缺失时显示待设置，不用机构目标替代。',
      '部门划分优先人工归属，其次按本批次续科明细中的学管/教师名册识别，再其次使用 BOSS 中非校区名称的部门字段；其余业务计入未归属。',
      '科组课时来自已提交的个性化 BI 月课消（1对1、1对多，每月最新快照）；校区课时来自 BI 科组饱和度快照中的个性化部分，截止日期以界面标注为准，不是整月最终值。',
      '同比仅在去年同月的已提交批次/财务快照存在时计算；基期缺失返回空，不按零计算。',
      attendance
        ? '月报基线按已同步的个性化月累计课时除以本月已过工作日比例估算。下方逐节考勤卡另按已扣费课次与近 7 日实际节奏外推；两套口径独立列示，不混算。本周/下周计划课时与计划科次仍只作前瞻参考。'
        : '月度预测按已同步的个性化月累计课时除以本月已过工作日比例估算。当前周真实逐日个性化考勤尚未同步，因此不伪造周完成率；本周/下周计划课时（排课计划口径）、在读计划科次与相对上周新出现的计划科次仅作前瞻参考，不并入预测值。',
    ],
  };
}

export function parseForecastMonth(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return undefined;
  return text;
}
