import { renewalDb } from '../renewal/db.js';

/**
 * 教师月度课消明细读数（直接读 monthly 步骤回填的 renewal_month_consume）。
 *
 * 口径：BI 个性化辅导科次明细 rptXhPersonConsumeSubjectDetailMon，一行 = 学生×科目×教师×月。
 * consume_hours 是学生实际课消课时；按教师汇总后仍是「学生课消课时」：
 * 1对1 中学生课时等于教师实际授课课时；1对多没有班额字段，不能折算教师实际上课时间。
 * 同一月份若存在多份 report_id（历史重复导入），只取最新 fetched_at 的那份，避免重复累计。
 */
export const TEACHER_CONSUME_NOTE =
  'BI 个性化辅导科次明细 · 仅统计 1对1 与 1对多，其他产品（含班课）不计入课时、教师、科目或学生人数。学生实际课消课时；1对1 的学生课时等于教师实际授课时长，1对多未提供班额，不能折算教师课时。科目组按科目归并，不是教师组织架构。';

export type TeacherConsumeGroup = '数学组' | '理综组' | '文科组' | '其他/未归类';
const GROUP_ORDER: TeacherConsumeGroup[] = ['数学组', '理综组', '文科组', '其他/未归类'];

export function teacherConsumeGroupOf(subject: string | null | undefined): TeacherConsumeGroup {
  const text = (subject ?? '').trim();
  if (!text) return '其他/未归类';
  if (text.includes('数学')) return '数学组';
  if (['物理', '化学', '生物'].some((name) => text.includes(name))) return '理综组';
  if (['语文', '英语', '历史', '政治', '地理'].some((name) => text.includes(name))) return '文科组';
  return '其他/未归类';
}

export interface TeacherConsumeRow {
  teacher: string;
  teacherNo: string;
  groups: TeacherConsumeGroup[];
  subjects: string[];
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
  students: number;
}

export interface TeacherConsumeGroupRow {
  group: TeacherConsumeGroup;
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
  share: number;
  teachers: number;
}

export interface TeacherConsumeMonth {
  month: string;
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
  teachers: number;
  students: number;
  /** 学生×科目×教师 原始聚合明细行数，不是节数。 */
  records: number;
  fetchedAt: string | null;
  rows: TeacherConsumeRow[];
  byGroup: TeacherConsumeGroupRow[];
}

export interface OpsTeacherConsumeLive {
  months: TeacherConsumeMonth[];
  latestMonth: string | null;
  note: string;
}

interface RawConsumeRow {
  stat_month: string;
  teacher: string | null;
  teacher_no: string | null;
  subject: string | null;
  product_type: string | null;
  student_id: string | null;
  consume_hours: number | null;
  fetched_at: string | null;
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const round1 = (value: number) => Math.round((value + Number.EPSILON) * 10) / 10;
const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : String(value).trim();
const num = (value: unknown) => {
  const n = typeof value === 'number' ? value : Number(text(value));
  return Number.isFinite(n) ? n : 0;
};

function productBucket(productType: string): 'oneOnOne' | 'oneToMany' | 'other' {
  const text = productType.replace(/\s+/g, '');
  if (text === '1对1' || text === '一对一') return 'oneOnOne';
  if (text.includes('1对多') || text.includes('一对多')) return 'oneToMany';
  return 'other';
}

export function isPersonalizedProduct(productType: string | null | undefined): boolean {
  return productBucket(text(productType)) !== 'other';
}

interface RowAcc {
  teacherNo: string;
  subjects: Map<string, number>;
  students: Set<string>;
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
}
interface GroupAcc {
  hours: number;
  oneOnOneHours: number;
  oneToManyHours: number;
  otherHours: number;
  teachers: Set<string>;
}

/** 聚合单个月份的原始行；独立导出便于精确测试。 */
export function aggregateTeacherConsumeMonth(month: string, rawRows: RawConsumeRow[]): TeacherConsumeMonth | null {
  const byTeacher = new Map<string, RowAcc>();
  const groupAcc = new Map<TeacherConsumeGroup, GroupAcc>();
  const allStudents = new Set<string>();
  let records = 0;
  let fetchedAt: string | null = null;
  for (const raw of rawRows) {
    const teacher = text(raw.teacher);
    if (!teacher) continue;
    const teacherNo = text(raw.teacher_no);
    const stamp = text(raw.fetched_at);
    if (stamp && (!fetchedAt || stamp > fetchedAt)) fetchedAt = stamp;
    const subject = text(raw.subject) || '未标注科目';
    const studentId = text(raw.student_id);
    const hours = num(raw.consume_hours);
    const bucket = productBucket(text(raw.product_type));
    // 班课与其他产品不属于个性化课时：整行排除，不能只把金额留在 total 里。
    if (bucket === 'other' || hours <= 0) continue;
    const key = teacher + '\u0000' + teacherNo;
    let entry = byTeacher.get(key);
    if (!entry) {
      entry = {
        teacherNo,
        subjects: new Map<string, number>(),
        students: new Set<string>(),
        hours: 0,
        oneOnOneHours: 0,
        oneToManyHours: 0,
        otherHours: 0,
      };
      byTeacher.set(key, entry);
    }
    entry.subjects.set(subject, (entry.subjects.get(subject) ?? 0) + hours);
    if (studentId) {
      entry.students.add(studentId);
      allStudents.add(studentId);
    }
    entry.hours += hours;
    if (bucket === 'oneOnOne') entry.oneOnOneHours += hours;
    else if (bucket === 'oneToMany') entry.oneToManyHours += hours;
    else entry.otherHours += hours;
    const group = teacherConsumeGroupOf(subject);
    const groupEntry = groupAcc.get(group) ?? {
      hours: 0,
      oneOnOneHours: 0,
      oneToManyHours: 0,
      otherHours: 0,
      teachers: new Set<string>(),
    };
    groupEntry.hours += hours;
    groupEntry.teachers.add(key);
    if (bucket === 'oneOnOne') groupEntry.oneOnOneHours += hours;
    else if (bucket === 'oneToMany') groupEntry.oneToManyHours += hours;
    else groupEntry.otherHours += hours;
    groupAcc.set(group, groupEntry);
    records += 1;
  }
  if (byTeacher.size === 0) return null;
  const rows: TeacherConsumeRow[] = [];
  for (const [key, entry] of byTeacher) {
    const teacher = key.split('\u0000')[0];
    const subjects = [...entry.subjects.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
    const groups = [...new Set(subjects.map(([subject]) => teacherConsumeGroupOf(subject)))].sort(
      (a, b) => GROUP_ORDER.indexOf(a) - GROUP_ORDER.indexOf(b),
    );
    rows.push({
      teacher,
      teacherNo: entry.teacherNo,
      groups,
      subjects: subjects.map(([subject]) => subject),
      hours: round2(entry.hours),
      oneOnOneHours: round2(entry.oneOnOneHours),
      oneToManyHours: round2(entry.oneToManyHours),
      otherHours: round2(entry.otherHours),
      students: entry.students.size,
    });
  }
  rows.sort((a, b) => b.hours - a.hours || a.teacher.localeCompare(b.teacher, 'zh-CN'));
  const totalHours = rows.reduce((sum, row) => sum + row.hours, 0);
  const oneOnOneHours = rows.reduce((sum, row) => sum + row.oneOnOneHours, 0);
  const oneToManyHours = rows.reduce((sum, row) => sum + row.oneToManyHours, 0);
  const otherHours = rows.reduce((sum, row) => sum + row.otherHours, 0);
  const byGroup: TeacherConsumeGroupRow[] = GROUP_ORDER.filter((group) => groupAcc.has(group)).map((group) => {
    const acc = groupAcc.get(group)!;
    return {
      group,
      hours: round2(acc.hours),
      oneOnOneHours: round2(acc.oneOnOneHours),
      oneToManyHours: round2(acc.oneToManyHours),
      otherHours: round2(acc.otherHours),
      share: totalHours > 0 ? round1((acc.hours / totalHours) * 100) : 0,
      teachers: acc.teachers.size,
    };
  });
  return {
    month,
    hours: round2(totalHours),
    oneOnOneHours: round2(oneOnOneHours),
    oneToManyHours: round2(oneToManyHours),
    otherHours: round2(otherHours),
    teachers: rows.length,
    students: allStudents.size,
    records,
    fetchedAt,
    rows,
    byGroup,
  };
}

export function getOpsTeacherConsume(ownerId = 1): OpsTeacherConsumeLive {
  const sources = renewalDb
    .prepare(
      `
    SELECT c.stat_month AS month, c.report_id AS report_id, MAX(c.fetched_at) AS fetched_at, MAX(c.id) AS last_id
    FROM renewal_month_consume c JOIN renewal_report r ON r.id = c.report_id AND r.uploaded_by = ?
    GROUP BY c.stat_month, c.report_id
    ORDER BY month DESC, fetched_at DESC, last_id DESC
  `,
    )
    .all(ownerId) as Array<{ month: string; report_id: number; fetched_at: string | null; last_id: number }>;
  const chosen = new Map<string, number>();
  for (const source of sources) if (!chosen.has(source.month)) chosen.set(source.month, source.report_id);
  const rowsStmt = renewalDb.prepare(`
    SELECT stat_month, teacher, teacher_no, subject, product_type, student_id, consume_hours, fetched_at
    FROM renewal_month_consume WHERE report_id = ? AND stat_month = ? ORDER BY id
  `);
  const months: TeacherConsumeMonth[] = [];
  for (const [month, reportId] of chosen) {
    const raw = rowsStmt.all(reportId, month) as RawConsumeRow[];
    const aggregated = aggregateTeacherConsumeMonth(month, raw);
    if (aggregated) months.push(aggregated);
  }
  months.sort((a, b) => b.month.localeCompare(a.month));
  return { months, latestMonth: months[0]?.month ?? null, note: TEACHER_CONSUME_NOTE };
}
