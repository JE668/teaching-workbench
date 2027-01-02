import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';

/** BI「教师营收(实时)」；按日/月查询，与财务学习中心小计是两个口径。 */
export const TEACHER_INCOME_REPORT = 'rptXhIncomeTeacherDay';
const ORDER = [
  { key: 'teacher_id', asc: true },
  { key: 'period_name', asc: false },
  { key: 'org_order', asc: true },
];

export type TeacherGroup = string;
export type BusinessDepartment = '个性化教学部' | '班课教学部' | '其他';
export const BUSINESS_DEPARTMENTS: BusinessDepartment[] = ['个性化教学部', '班课教学部', '其他'];
export interface TeacherAttrAssignment {
  teacherId: string;
  department: BusinessDepartment | null;
  subjectGroup: string | null;
  updatedAt: string;
}
export interface TeacherIncomeRow {
  teacherId: string;
  teacherNo: string;
  teacherName: string;
  group: TeacherGroup;
  groupSource: 'manual' | 'subject_detail' | 'department' | 'ambiguous' | 'unclassified';
  /** 老师业务部门：手动属性优先，否则按 BI line_name（个性化/精品课堂）推断。 */
  businessDepartment: BusinessDepartment;
  businessDepartmentSource: 'manual' | 'line' | 'missing';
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
  /** 教师营收按产品拆：个性化 = 1对1 + 1对多，班课 = 小班/精品课堂，差额保留在其他。 */
  personalizedRevenue: number;
  classRevenue: number;
  otherRevenue: number;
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
  teacher_id: string;
  teacher_no: string;
  teacher_name: string;
  work_type: string | null;
  line_name: string | null;
  station_name: string | null;
  department_name: string | null;
  campus_name: string | null;
  one_on_one: number;
  otm_exam: number;
  otm_quality: number;
  small_exam: number;
  small_quality: number;
  elite: number;
  total: number;
}
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v).trim());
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

/** 老师业务属性是本系统的展示归类，不改 BI 原始教师营收。 */
export function ensureTeacherAttrTable(): void {
  const ddl =
    'CREATE TABLE IF NOT EXISTS teacher_attr_assignment (owner_id INTEGER NOT NULL DEFAULT 1, teacher_id TEXT NOT NULL, department TEXT, subject_group TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (owner_id, teacher_id))';
  renewalDb.exec(ddl);
  const columns = renewalDb.prepare('PRAGMA table_info(teacher_attr_assignment)').all() as Array<{ name: string }>;
  if (columns.some((c) => c.name === 'owner_id')) return;
  // 旧版单账号表：teacher_id 单独做主键，需重建为 (owner_id, teacher_id)；历史数据归管理员。
  const hadFk =
    Number(
      (renewalDb.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number } | undefined)?.foreign_keys ?? 0,
    ) === 1;
  if (hadFk) renewalDb.exec('PRAGMA foreign_keys = OFF');
  try {
    renewalDb.exec('BEGIN');
    renewalDb.exec('ALTER TABLE teacher_attr_assignment RENAME TO _legacy_teacher_attr_assignment');
    renewalDb.exec(ddl);
    renewalDb.exec(
      'INSERT INTO teacher_attr_assignment (owner_id, teacher_id, department, subject_group, updated_at) SELECT 1, teacher_id, department, subject_group, updated_at FROM _legacy_teacher_attr_assignment',
    );
    renewalDb.exec('DROP TABLE _legacy_teacher_attr_assignment');
    renewalDb.exec('COMMIT');
  } catch (error) {
    renewalDb.exec('ROLLBACK');
    throw error;
  } finally {
    if (hadFk) renewalDb.exec('PRAGMA foreign_keys = ON');
  }
}

export function listTeacherAttrAssignments(ownerId = 1): Map<string, TeacherAttrAssignment> {
  ensureTeacherAttrTable();
  const rows = renewalDb
    .prepare('SELECT teacher_id, department, subject_group, updated_at FROM teacher_attr_assignment WHERE owner_id = ?')
    .all(ownerId) as Array<{
    teacher_id: string;
    department: string | null;
    subject_group: string | null;
    updated_at: string;
  }>;
  return new Map(
    rows.map((row) => [
      row.teacher_id,
      {
        teacherId: row.teacher_id,
        department: (row.department as BusinessDepartment | null) || null,
        subjectGroup: row.subject_group || null,
        updatedAt: String(row.updated_at),
      },
    ]),
  );
}

export function saveTeacherAttrAssignment(
  teacherId: string,
  input: { department?: string | null; subjectGroup?: string | null },
  ownerId = 1,
): TeacherAttrAssignment {
  const id = text(teacherId);
  if (!id) throw new Error('缺少教师编号');
  const department = text(input.department);
  const subjectGroup = text(input.subjectGroup);
  if (department && !(BUSINESS_DEPARTMENTS as string[]).includes(department))
    throw new Error('老师属性部门需为：个性化教学部 / 班课教学部 / 其他');
  if (department.length > 30 || subjectGroup.length > 30) throw new Error('部门或科组名称不能超过 30 字');
  ensureTeacherAttrTable();
  if (!department && !subjectGroup) {
    renewalDb.prepare('DELETE FROM teacher_attr_assignment WHERE owner_id = ? AND teacher_id = ?').run(ownerId, id);
    return { teacherId: id, department: null, subjectGroup: null, updatedAt: new Date().toISOString() };
  }
  const updatedAt = new Date().toISOString();
  renewalDb
    .prepare(
      `INSERT INTO teacher_attr_assignment (owner_id, teacher_id, department, subject_group, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(owner_id, teacher_id) DO UPDATE SET department = excluded.department, subject_group = excluded.subject_group, updated_at = excluded.updated_at`,
    )
    .run(ownerId, id, department || null, subjectGroup || null, updatedAt);
  return {
    teacherId: id,
    department: (department as BusinessDepartment) || null,
    subjectGroup: subjectGroup || null,
    updatedAt,
  };
}

/**
 * 同步一张月份的教师营收：同时取月汇总与逐日明细，月/日两个口径各自保存。
 * 只在 BI 取数成功后替换该月数据；上游报错保留原有快照，避免网络失败把看板清空。
 */
export async function syncTeacherIncome(
  month: string,
  session: BiSession,
  ownerId = session.ownerId ?? 1,
): Promise<{ status: 'succeeded' | 'empty'; monthRows: number; dayRows: number; fetchedAt: string }> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月份格式应为 YYYY-MM');
  const compact = month.replace('-', '');
  const filter = {
    dt: [compact + '01$$' + compact + '31'],
    org_id: [session.orgId],
    branch_tag_id: ['ALL_ID'],
    grade_id: ['ALL_ID'],
  };
  // 串行请求，避免同一 BI 会话并发查询。
  const monthRows = await fetchReportRows(session, TEACHER_INCOME_REPORT, { ...filter, date_type: ['M'] }, ORDER);
  const dayRows = await fetchReportRows(session, TEACHER_INCOME_REPORT, { ...filter, date_type: ['D'] }, ORDER);
  const fetchedAt = new Date().toISOString();
  const insert = renewalDb.prepare(`INSERT OR REPLACE INTO renewal_teacher_income
    (owner_id, period_kind, period_key, stat_month, teacher_id, teacher_no, teacher_name, work_type, line_name,
     station_name, department_name, campus_name, one_on_one, otm_exam, otm_quality, small_exam, small_quality, elite, total, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const decorate = (raw: Record<string, unknown>) => ({
    teacherId: text(raw.teacher_id) || text(raw.employee_no),
    teacherNo: text(raw.employee_no),
    teacherName: text(raw.staff_name),
    workType: text(raw.work_type),
    lineName: text(raw.line_name),
    stationName: text(raw.station_name),
    department:
      [text(raw.name5), text(raw.name5_2)]
        .filter((name, i, all) => name && name !== 'ALL_ID' && all.indexOf(name) === i)
        .join(' / ') || (text(raw.name4) && text(raw.name4) !== 'ALL_ID' ? text(raw.name4) : ''),
    campus: text(raw.campus_name),
    oneOnOne: amount(raw.ooo_total_income),
    otmExam: amount(raw.otm_exam_total_income),
    otmQuality: amount(raw.otm_quality_total_income),
    smallExam: amount(raw.small_exam_total_income),
    smallQuality: amount(raw.small_quality_total_income),
    elite: amount(raw.ecs_total_income),
    total: amount(raw.total_income),
  });
  const monthsToSave = monthRows
    .map((raw) => ({ raw, row: decorate(raw) }))
    .filter(
      ({ raw, row }) => row.teacherId && (!periodMonth(raw.period_name) || periodMonth(raw.period_name) === month),
    );
  const daysToSave = dayRows
    .map((raw) => ({ raw, row: decorate(raw), day: periodDay(raw.period_name) }))
    .filter(({ row, day }) => row.teacherId && day && day.slice(0, 7) === month);
  if (monthsToSave.length === 0 && daysToSave.length === 0) {
    return { status: 'empty', monthRows: 0, dayRows: 0, fetchedAt };
  }
  let mCount = 0;
  let dCount = 0;
  const tx = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_teacher_income WHERE owner_id = ? AND stat_month = ?').run(ownerId, month);
    for (const { row: r } of monthsToSave) {
      insert.run(
        ownerId,
        'month',
        month,
        month,
        r.teacherId,
        r.teacherNo,
        r.teacherName,
        r.workType,
        r.lineName,
        r.stationName,
        r.department,
        r.campus,
        r.oneOnOne,
        r.otmExam,
        r.otmQuality,
        r.smallExam,
        r.smallQuality,
        r.elite,
        r.total,
        fetchedAt,
      );
      mCount++;
    }
    for (const { row: r, day } of daysToSave) {
      insert.run(
        ownerId,
        'day',
        day,
        month,
        r.teacherId,
        r.teacherNo,
        r.teacherName,
        r.workType,
        r.lineName,
        r.stationName,
        r.department,
        r.campus,
        r.oneOnOne,
        r.otmExam,
        r.otmQuality,
        r.smallExam,
        r.smallQuality,
        r.elite,
        r.total,
        fetchedAt,
      );
      dCount++;
    }
  });
  tx();
  return { status: 'succeeded', monthRows: mCount, dayRows: dCount, fetchedAt };
}

/** 已有批次的所有教师归属；多个组并存不强行选一个，交页面标待确认。 */
function subjectGroups(ownerId: number): { byName: Map<string, Set<string>>; byNo: Map<string, Set<string>> } {
  const byName = new Map<string, Set<string>>();
  const byNo = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, group: string) => {
    if (!key || !group) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(group);
  };
  const rows = renewalDb
    .prepare(
      'SELECT DISTINCT d.teacher, d.teacher_no, d.subject_group FROM renewal_subject_detail d JOIN renewal_report r ON r.id = d.report_id WHERE r.uploaded_by = ?',
    )
    .all(ownerId) as Array<{ teacher: string | null; teacher_no: string | null; subject_group: string | null }>;
  for (const item of rows) {
    const group = text(item.subject_group);
    add(byName, text(item.teacher), group);
    add(byNo, text(item.teacher_no), group);
  }
  return { byName, byNo };
}
function groupOf(
  row: Pick<StoredRow, 'teacher_name' | 'teacher_no' | 'department_name'>,
  map: { byName: Map<string, Set<string>>; byNo: Map<string, Set<string>> },
  manualGroup?: string | null,
): Pick<TeacherIncomeRow, 'group' | 'groupSource'> {
  if (manualGroup) return { group: manualGroup, groupSource: 'manual' };
  // 工号命中优先；工号未收录时退回同名的唯一归属。组、部门名称包含即归类，不猜个性化缺档老师。
  const no = text(row.teacher_no);
  const name = text(row.teacher_name);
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

function businessDepartmentOf(
  lineName: string,
  manualDepartment?: BusinessDepartment | null,
): Pick<TeacherIncomeRow, 'businessDepartment' | 'businessDepartmentSource'> {
  if (manualDepartment) return { businessDepartment: manualDepartment, businessDepartmentSource: 'manual' };
  if (/个性化/.test(lineName)) return { businessDepartment: '个性化教学部', businessDepartmentSource: 'line' };
  if (/精品课堂|班课|小班/.test(lineName))
    return { businessDepartment: '班课教学部', businessDepartmentSource: 'line' };
  return { businessDepartment: '其他', businessDepartmentSource: 'missing' };
}

export function listTeacherIncomeMonths(ownerId = 1): string[] {
  return (
    renewalDb
      .prepare(
        'SELECT DISTINCT stat_month AS month FROM renewal_teacher_income WHERE owner_id = ? ORDER BY stat_month DESC',
      )
      .all(ownerId) as Array<{ month: string }>
  ).map((r) => r.month);
}

export function getTeacherIncomeOverview(
  requestedMonth?: string | null,
  requestedDate?: string | null,
  ownerId = 1,
): TeacherIncomeOverview | null {
  const months = listTeacherIncomeMonths(ownerId);
  const month = requestedMonth?.trim() || months[0];
  if (!month || !months.includes(month)) return null;
  const dates = (
    renewalDb
      .prepare(
        "SELECT DISTINCT period_key AS day FROM renewal_teacher_income WHERE owner_id = ? AND stat_month = ? AND period_kind = 'day' AND total != 0 ORDER BY day DESC",
      )
      .all(ownerId, month) as Array<{ day: string }>
  ).map((r) => r.day);
  const date = requestedDate?.trim() || null;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (date && date.slice(0, 7) !== month) return null;
  const stored = renewalDb
    .prepare(
      `SELECT teacher_id, teacher_no, teacher_name, work_type, line_name, station_name, department_name, campus_name,
      SUM(one_on_one) AS one_on_one, SUM(otm_exam) AS otm_exam, SUM(otm_quality) AS otm_quality, SUM(small_exam) AS small_exam, SUM(small_quality) AS small_quality,
      SUM(elite) AS elite, SUM(total) AS total, MAX(fetched_at) AS fetched_at
    FROM renewal_teacher_income WHERE owner_id = ? AND stat_month = ? AND period_kind = ? AND (? IS NULL OR period_key = ?)
    GROUP BY teacher_id`,
    )
    .all(ownerId, month, date ? 'day' : 'month', date, date) as Array<StoredRow & { fetched_at: string }>;
  if (stored.length === 0) return null;
  const map = subjectGroups(ownerId);
  const assignments = listTeacherAttrAssignments(ownerId);
  const rows: TeacherIncomeRow[] = stored
    .map((row) => {
      const manual = assignments.get(text(row.teacher_id));
      const { group, groupSource } = groupOf(row, map, manual?.subjectGroup);
      const personalizedRevenue = round2((row.one_on_one || 0) + (row.otm_exam || 0) + (row.otm_quality || 0));
      const classRevenue = round2((row.small_exam || 0) + (row.small_quality || 0) + (row.elite || 0));
      return {
        teacherId: text(row.teacher_id),
        teacherNo: text(row.teacher_no),
        teacherName: text(row.teacher_name) || '未标注老师',
        group,
        groupSource,
        workType: text(row.work_type),
        lineName: text(row.line_name),
        stationName: text(row.station_name),
        department: text(row.department_name),
        campus: text(row.campus_name),
        ...businessDepartmentOf(text(row.line_name), manual?.department),
        oneOnOne: round2(row.one_on_one || 0),
        oneToManyExam: round2(row.otm_exam || 0),
        oneToManyQuality: round2(row.otm_quality || 0),
        smallClassExam: round2(row.small_exam || 0),
        smallClassQuality: round2(row.small_quality || 0),
        eliteClass: round2(row.elite || 0),
        total: round2(row.total || 0),
        personalizedRevenue,
        classRevenue,
        otherRevenue: round2((row.total || 0) - personalizedRevenue - classRevenue),
      };
    })
    .sort((a, b) => b.total - a.total || a.teacherName.localeCompare(b.teacherName, 'zh-Hans-CN'));
  const total = round2(rows.reduce((s, r) => s + r.total, 0));
  const order: TeacherGroup[] = [
    '数学组',
    '理综组',
    '文科组',
    '归属待确认',
    '未归类',
    ...new Set(
      rows
        .map((row) => row.group)
        .filter((group) => !['数学组', '理综组', '文科组', '归属待确认', '未归类'].includes(group)),
    ),
  ];
  const byGroup: TeacherGroupSummary[] = [];
  for (const group of order) {
    const items = rows.filter((r) => r.group === group);
    if (items.length === 0) continue;
    const sum = (pick: (r: TeacherIncomeRow) => number) => round2(items.reduce((s, r) => s + pick(r), 0));
    const sub = sum((r) => r.total);
    byGroup.push({
      group,
      total: sub,
      share: total === 0 ? null : Math.round((sub / total) * 10000) / 100,
      teachers: items.length,
      oneOnOne: sum((r) => r.oneOnOne),
      oneToMany: sum((r) => r.oneToManyExam + r.oneToManyQuality),
      smallClass: sum((r) => r.smallClassExam + r.smallClassQuality),
      other: sum((r) => r.eliteClass),
    });
  }
  return {
    month,
    months,
    date,
    dates,
    total,
    teacherCount: rows.length,
    rows,
    byGroup,
    scopeNote:
      '教师营收按老师所上课程的学生扣费统计，属于机构营收的教师归属，不是教师个人薪资；这份实时报表覆盖当前授权组织下的学习中心与产品部教师，统计范围不等于财务小计。科组优先取教师归属明细，缺档的按产品部门名称归类，未硬猜。',
    fetchedAt: stored.reduce<string | null>((m, r) => (m === null || r.fetched_at > m ? r.fetched_at : m), null),
  };
}
