import { renewalDb, SQL_NOW } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';

/** BI「教师营业收入(实时)」；按日/月查询，与财务学习中心小计是两个口径。 */
export const TEACHER_INCOME_REPORT = 'rptXhIncomeTeacherDay';
const ORDER = [{ key: 'teacher_id', asc: true }, { key: 'period_name', asc: false }, { key: 'org_order', asc: true }];

export type TeacherGroup = '数学组' | '理综组' | '文科组' | '归属待确认' | '未归类';
export interface TeacherIncomeRow {
  teacherId: string;
  teacherNo: string;
  teacherName: string;
  group: TeacherGroup;
  groupSource: 'subject_detail' | 'department' | 'ambiguous' | 'unclassified';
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
}
export interface TeacherGroupSummary {
  group: TeacherGroup;
  total: number;
  share: number | null;
  teachers: number;
  oneOnOne: number;
  oneToMany: number;
  smallClass: number;
  other: number;
}
export interface TeacherIncomeOverview {
  month: string;
  months: string[];
  date: string | null;
  dates: string[];
  total: number;
  teacherCount: number;
  rows: TeacherIncomeRow[];
  byGroup: TeacherGroupSummary[];
  scopeNote: string;
  fetchedAt: string | null;
}
interface StoredRow {
  teacher_id: string; teacher_no: string; teacher_name: string; work_type: string | null; line_name: string | null;
  station_name: string | null; department_name: string | null; campus_name: string | null;
  one_on_one: number; otm_exam: number; otm_quality: number; small_exam: number; small_quality: number; elite: number; total: number;
}
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const text = (v: unknown) => typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v).trim();
function amount(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? round2(n) : 0;
}
function periodMonth(v: unknown): string {
  const m = text(v).match(/(\d{4})\D{1,3}(\d{1,2})/);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? m[1] + '-' + String(Number(m[2])).padStart(2, '0') : '';
}
function periodDay(v: unknown): string {
  const m = text(v).match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[3]) < 1 || Number(m[3]) > 31) return '';
  return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

/**
 * 同步一张月份的教师营业收入：同时取月汇总与逐日明细，月/日两个口径各自保存。
 * 只在 BI 取数成功后替换该月数据；上游报错保留原有快照，避免网络失败把看板清空。
 */
export async function syncTeacherIncome(month: string, session: BiSession): Promise<{ monthRows: number; dayRows: number; fetchedAt: string }> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月份格式应为 YYYY-MM');
  const compact = month.replace('-', '');
  const filter = { dt: [compact + '01$$' + compact + '31'], org_id: [session.orgId], branch_tag_id: ['ALL_ID'], grade_id: ['ALL_ID'] };
  // 串行请求，避免同一 BI 会话并发查询。
  const monthRows = await fetchReportRows(session, TEACHER_INCOME_REPORT, { ...filter, date_type: ['M'] }, ORDER);
  const dayRows = await fetchReportRows(session, TEACHER_INCOME_REPORT, { ...filter, date_type: ['D'] }, ORDER);
  const fetchedAt = new Date().toISOString();
  const insert = renewalDb.prepare(`INSERT OR REPLACE INTO renewal_teacher_income
    (period_kind, period_key, stat_month, teacher_id, teacher_no, teacher_name, work_type, line_name,
     station_name, department_name, campus_name, one_on_one, otm_exam, otm_quality, small_exam, small_quality, elite, total, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const decorate = (raw: Record<string, unknown>) => ({
    teacherId: text(raw.teacher_id) || text(raw.employee_no),
    teacherNo: text(raw.employee_no), teacherName: text(raw.staff_name),
    workType: text(raw.work_type), lineName: text(raw.line_name), stationName: text(raw.station_name),
    department: [text(raw.name5), text(raw.name5_2)].filter((name, i, all) => name && name !== 'ALL_ID' && all.indexOf(name) === i).join(' / ') || (text(raw.name4) && text(raw.name4) !== 'ALL_ID' ? text(raw.name4) : ''),
    campus: text(raw.campus_name),
    oneOnOne: amount(raw.ooo_total_income), otmExam: amount(raw.otm_exam_total_income), otmQuality: amount(raw.otm_quality_total_income),
    smallExam: amount(raw.small_exam_total_income), smallQuality: amount(raw.small_quality_total_income), elite: amount(raw.ecs_total_income),
    total: amount(raw.total_income),
  });
  let mCount = 0; let dCount = 0;
  const tx = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_teacher_income WHERE stat_month = ?').run(month);
    for (const raw of monthRows) {
      const r = decorate(raw);
      if (!r.teacherId) continue;
      if (periodMonth(raw.period_name) && periodMonth(raw.period_name) !== month) continue;
      insert.run('month', month, month, r.teacherId, r.teacherNo, r.teacherName, r.workType, r.lineName, r.stationName, r.department, r.campus, r.oneOnOne, r.otmExam, r.otmQuality, r.smallExam, r.smallQuality, r.elite, r.total, fetchedAt);
      mCount++;
    }
    for (const raw of dayRows) {
      const r = decorate(raw); const day = periodDay(raw.period_name);
      if (!r.teacherId || !day || day.slice(0, 7) !== month) continue;
      insert.run('day', day, month, r.teacherId, r.teacherNo, r.teacherName, r.workType, r.lineName, r.stationName, r.department, r.campus, r.oneOnOne, r.otmExam, r.otmQuality, r.smallExam, r.smallQuality, r.elite, r.total, fetchedAt);
      dCount++;
    }
  });
  tx();
  return { monthRows: mCount, dayRows: dCount, fetchedAt };
}

/** 已有批次的所有教师归属；多个组并存不强行选一个，交页面标待确认。 */
function subjectGroups(): { byName: Map<string, Set<string>>; byNo: Map<string, Set<string>> } {
  const byName = new Map<string, Set<string>>(); const byNo = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, group: string) => {
    if (!key || !group) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(group);
  };
  const rows = renewalDb.prepare('SELECT DISTINCT teacher, teacher_no, subject_group FROM renewal_subject_detail').all() as Array<{ teacher: string | null; teacher_no: string | null; subject_group: string | null }>;
  for (const item of rows) {
    const group = text(item.subject_group);
    add(byName, text(item.teacher), group); add(byNo, text(item.teacher_no), group);
  }
  return { byName, byNo };
}
function groupOf(row: Pick<StoredRow, 'teacher_name' | 'teacher_no' | 'department_name'>,
  map: { byName: Map<string, Set<string>>; byNo: Map<string, Set<string>> }): Pick<TeacherIncomeRow, 'group' | 'groupSource'> {
  // 工号命中优先；工号未收录时退回同名的唯一归属。组、部门名称包含即归类，不猜个性化缺档老师。
  const no = text(row.teacher_no); const name = text(row.teacher_name);
  const groups = (no && map.byNo.get(no)?.size ? map.byNo.get(no) : map.byName.get(name)) ?? new Set<string>();
  if (groups.size === 1) {
    const g = [...groups][0];
    if (g === '数学组' || g === '理综组' || g === '文科组') return { group: g, groupSource: 'subject_detail' };
  }
  if (groups.size > 1) return { group: '归属待确认', groupSource: 'ambiguous' };
  const dept = text(row.department_name);
  if (/数学/.test(dept)) return { group: '数学组', groupSource: 'department' };
  if (/物理|化学|生物|理综/.test(dept)) return { group: '理综组', groupSource: 'department' };
  if (/语文|英语|历史|政治|地理|文科/.test(dept)) return { group: '文科组', groupSource: 'department' };
  return { group: '未归类', groupSource: 'unclassified' };
}

export function listTeacherIncomeMonths(): string[] {
  return (renewalDb.prepare('SELECT DISTINCT stat_month AS month FROM renewal_teacher_income ORDER BY stat_month DESC').all() as Array<{ month: string }>).map(r => r.month);
}

export function getTeacherIncomeOverview(requestedMonth?: string | null, requestedDate?: string | null): TeacherIncomeOverview | null {
  const months = listTeacherIncomeMonths();
  const month = requestedMonth?.trim() || months[0];
  if (!month || !months.includes(month)) return null;
  const dates = (renewalDb.prepare("SELECT DISTINCT period_key AS day FROM renewal_teacher_income WHERE stat_month = ? AND period_kind = 'day' AND total != 0 ORDER BY day DESC").all(month) as Array<{ day: string }>).map(r => r.day);
  const date = requestedDate?.trim() || null;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (date && date.slice(0, 7) !== month) return null;
  const stored = renewalDb.prepare(`SELECT teacher_id, teacher_no, teacher_name, work_type, line_name, station_name, department_name, campus_name,
      SUM(one_on_one) AS one_on_one, SUM(otm_exam) AS otm_exam, SUM(otm_quality) AS otm_quality, SUM(small_exam) AS small_exam, SUM(small_quality) AS small_quality,
      SUM(elite) AS elite, SUM(total) AS total, MAX(fetched_at) AS fetched_at
    FROM renewal_teacher_income WHERE stat_month = ? AND period_kind = ? AND (? IS NULL OR period_key = ?)
    GROUP BY teacher_id`).all(month, date ? 'day' : 'month', date, date) as Array<StoredRow & { fetched_at: string }>;
  if (stored.length === 0) return null;
  const map = subjectGroups();
  const rows: TeacherIncomeRow[] = stored.map(row => {
    const { group, groupSource } = groupOf(row, map);
    return {
      teacherId: text(row.teacher_id), teacherNo: text(row.teacher_no), teacherName: text(row.teacher_name) || '未标注老师',
      group, groupSource, workType: text(row.work_type), lineName: text(row.line_name), stationName: text(row.station_name),
      department: text(row.department_name), campus: text(row.campus_name), oneOnOne: round2(row.one_on_one || 0),
      oneToManyExam: round2(row.otm_exam || 0), oneToManyQuality: round2(row.otm_quality || 0), smallClassExam: round2(row.small_exam || 0),
      smallClassQuality: round2(row.small_quality || 0), eliteClass: round2(row.elite || 0), total: round2(row.total || 0),
    };
  }).sort((a, b) => b.total - a.total || a.teacherName.localeCompare(b.teacherName, 'zh-Hans-CN'));
  const total = round2(rows.reduce((s, r) => s + r.total, 0));
  const order: TeacherGroup[] = ['数学组', '理综组', '文科组', '归属待确认', '未归类'];
  const byGroup: TeacherGroupSummary[] = [];
  for (const group of order) {
    const items = rows.filter(r => r.group === group); if (items.length === 0) continue;
    const sum = (pick: (r: TeacherIncomeRow) => number) => round2(items.reduce((s, r) => s + pick(r), 0));
    const sub = sum(r => r.total);
    byGroup.push({ group, total: sub, share: total === 0 ? null : Math.round((sub / total) * 10000) / 100, teachers: items.length,
      oneOnOne: sum(r => r.oneOnOne), oneToMany: sum(r => r.oneToManyExam + r.oneToManyQuality),
      smallClass: sum(r => r.smallClassExam + r.smallClassQuality), other: sum(r => r.eliteClass) });
  }
  return { month, months, date, dates, total, teacherCount: rows.length, rows, byGroup,
    scopeNote: '教师营业收入按老师所上课程的学生扣费统计；这份实时报表覆盖当前授权组织下的学习中心与产品部教师，统计范围不等于财务小计。科组优先取教师归属明细，缺档的按产品部门名称归类，未硬猜。',
    fetchedAt: stored.reduce<string | null>((m, r) => m === null || r.fetched_at > m ? r.fetched_at : m, null) };
}
