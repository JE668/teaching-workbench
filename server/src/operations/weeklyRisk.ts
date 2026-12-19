/**
 * 周均无排课名单（只读本地快照）：
 *   BI 单科周平均 / 单位周平均的上周明细（分母） × 本周排课计划（renewal_plan_course）。
 * 两张周均明细按学生 ID 合并为上周分母，再与本周有排课的学生 ID 差集。
 * 不用姓名匹配；不用归档表做遍历（归档按 fetch 批次，按周查询要扫描 payload，专门快照便于索引）。
 */
import { renewalDb } from '../renewal/db.js';
import { fetchReportRows, type BiSession } from '../renewal/biClient.js';
import { isoToday, weekStartOf, addDays } from '../renewal/biPlan.js';

export const WEEKLY_STUDENT_SUMMARY = 'rptXhPersonSubjectGroupStudentAvgWeek';
export const WEEKLY_STUDENT_DETAIL = 'rptXhPersonSubjectGroupStudentAvgDetailWeek';
export const WEEKLY_SUBJECT_SUMMARY = 'rptXhPersonSubjectGroupSubjectAvgWeek';
export const WEEKLY_SUBJECT_DETAIL = 'rptXhPersonSubjectGroupSubjectAvgDetailWeek';

export type WeeklyAvgSource = 'student' | 'subject';

export interface WeeklyRiskStudent {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  statusFlag: string | null;
  /** 同一学生可能同时出现在多个产品类型（如 1对1 + 1对多），保留全部。 */
  productTypes: string[];
  /** 来自单科周平均明细：上周在分母里的科目与任课老师。 */
  subjects: string[];
  teachers: string[];
  /** 出现在哪张分母明细：student=单位周平均学生级；subject=单科周平均学生×科目级。 */
  sources: WeeklyAvgSource[];
}

export interface WeeklyRiskManagerRow {
  manager: string;
  denominatorStudents: number;
  riskCount: number;
}

export interface WeeklyRiskWeek {
  weekId: number;
  weekName: string;
  weekStart: string;
  weekEnd: string;
  studentRows: number;
  subjectRows: number;
  fetchedAt: string;
}

export interface WeeklyRiskBoard {
  status: 'ready' | 'waiting';
  reason: string | null;
  anchor: string;
  week: WeeklyRiskWeek | null;
  nextWeek: { start: string; end: string };
  denominatorStudents: number;
  /** 本周排课快照里的全部学生数（不限于上周分母）。 */
  plannedStudents: number;
  /** 上周分母中本周有排课的学生数；分母 = 此数 + 无排课风险数。 */
  scheduledStudents: number;
  riskStudents: WeeklyRiskStudent[];
  byManager: WeeklyRiskManagerRow[];
  planSnapshotAt: string | null;
  note: string;
}

export interface WeeklyRiskSyncResult {
  status: 'succeeded' | 'empty' | 'failed';
  weekId: number;
  weekName: string | null;
  weekStart: string | null;
  weekEnd: string | null;
  studentRows: number;
  subjectRows: number;
  fetchedAt: string | null;
  message: string;
}

export const WEEKLY_RISK_NOTE = '上周在周均明细里的学生，本周排课快照里没有记录；按学生 ID 取差集。先看这张名单，本周内确认结课或排课。';

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function nullable(value: unknown): string | null {
  const s = str(value);
  return s ? s : null;
}

function compactDate(value: string): string | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
}

/** 本周一 → 上周日；BI week_id = 周日所在年 + 月 + 该月第几个周日（1 起）。 */
export function previousSettledWeek(anchor = isoToday()): { weekId: number; weekStart: string; weekEnd: string } {
  const weekStart = addDays(weekStartOf(anchor), -7);
  const weekEnd = addDays(weekStart, 6);
  const d = new Date(weekEnd + 'T00:00:00Z');
  return {
    weekId: Number(weekEnd.slice(0, 7).replace('-', '')) * 10 + Math.ceil(d.getUTCDate() / 7),
    weekStart,
    weekEnd,
  };
}

type RawRow = Record<string, unknown>;
type Fetcher = typeof fetchReportRows;

function pickWeekMeta(rows: RawRow[], expectStart: string, expectEnd: string): { weekName: string; weekStart: string; weekEnd: string } | null {
  const names = rows.map(r => str(r.week_name)).filter(Boolean);
  const durations = rows.map(r => {
    const m = str(r.week_duration).match(/^(\d{8})\s*[~～-]\s*(\d{8})$/);
    return m ? { start: compactDate(m[1]), end: compactDate(m[2]) } : null;
  }).filter(Boolean) as Array<{ start: string | null; end: string | null }>;
  const start = durations.map(d => d.start).find(Boolean);
  const end = durations.map(d => d.end).find(Boolean);
  if (!start || !end || start !== expectStart || end !== expectEnd) return null;
  return { weekName: names[0] || start + ' ~ ' + end, weekStart: start, weekEnd: end };
}

/** 取上周（周一 0 点更新后）的两张周汇总与两张周明细，全部成功后事务替换该周快照。 */
export async function syncWeeklyRisk(session: BiSession, options: { now?: Date; fetcher?: Fetcher } = {}): Promise<WeeklyRiskSyncResult> {
  const target = previousSettledWeek(isoToday(options.now ?? new Date()));
  const fetcher = options.fetcher ?? fetchReportRows;
  const orgId = session.orgId;
  const baseSelect = (kind: WeeklyAvgSource) => ({
    // BI 的周字段是范围控件：单周也必须写成 start$$end，传裸周号会报找不到 week_id_f。
    week_id: [target.weekId + '$$' + target.weekId],
    org_id: [orgId],
    branch_tag_id: ['ALL_ID'],
    product_type: ['ALL_ID'],
    grade_id: ['GRADE_ALL_ID'],
    subject_group_id: ['ALL_ID'],
    subject_id: ['ALL_ID'],
    ...(kind === 'subject' ? { teacher_id: ['ALL_ID'] } : {}),
  });
  const failed = (error: unknown): WeeklyRiskSyncResult => ({
    status: 'failed', weekId: target.weekId, weekName: null, weekStart: target.weekStart, weekEnd: target.weekEnd,
    studentRows: 0, subjectRows: 0, fetchedAt: null,
    message: error instanceof Error ? error.message : String(error),
  });
  try {
    const [studentSummary, subjectSummary] = await Promise.all([
      fetcher(session, WEEKLY_STUDENT_SUMMARY, baseSelect('student'), []),
      fetcher(session, WEEKLY_SUBJECT_SUMMARY, baseSelect('subject'), []),
    ]);
    const meta = pickWeekMeta(studentSummary, target.weekStart, target.weekEnd) ?? pickWeekMeta(subjectSummary, target.weekStart, target.weekEnd);
    if (!meta || studentSummary.length === 0 || subjectSummary.length === 0) {
      return {
        status: 'empty', weekId: target.weekId, weekName: meta?.weekName ?? null, weekStart: target.weekStart, weekEnd: target.weekEnd,
        studentRows: 0, subjectRows: 0, fetchedAt: null,
        message: '上一结算周 ' + target.weekStart + ' ~ ' + target.weekEnd + ' 尚无完整周均汇总（BI 周一 0 点更新），已有周快照保留',
      };
    }
    const [studentRows, subjectRows] = await Promise.all([
      fetcher(session, WEEKLY_STUDENT_DETAIL, baseSelect('student'), []),
      fetcher(session, WEEKLY_SUBJECT_DETAIL, baseSelect('subject'), []),
    ]);
    if (studentRows.length === 0 || subjectRows.length === 0) {
      throw new Error('周均明细为空（单位 ' + studentRows.length + ' 行 / 单科 ' + subjectRows.length + ' 行），汇总不为空时视作取数失败，保留旧快照');
    }
    const fetchedAt = new Date().toISOString();
    const insert = renewalDb.prepare(`INSERT INTO renewal_weekly_avg_row
      (week_id, source, row_index, student_id, student_name, grade_name, subject_name, teacher_name, last_teacher_name, manager_name, manager_no, product_type_name, status_flag, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const save = renewalDb.transaction(() => {
      renewalDb.prepare(`INSERT INTO renewal_weekly_avg_week
        (week_id, week_name, week_start, week_end, student_rows, subject_rows, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(week_id) DO UPDATE SET week_name=excluded.week_name, week_start=excluded.week_start, week_end=excluded.week_end,
        student_rows=excluded.student_rows, subject_rows=excluded.subject_rows, fetched_at=excluded.fetched_at`)
        .run(target.weekId, meta.weekName, meta.weekStart, meta.weekEnd, studentRows.length, subjectRows.length, fetchedAt);
      renewalDb.prepare('DELETE FROM renewal_weekly_avg_row WHERE week_id = ?').run(target.weekId);
      for (const [source, rows] of [['student', studentRows], ['subject', subjectRows]] as const) {
        rows.forEach((row, index) => {
          const payload = JSON.stringify(row);
          insert.run(target.weekId, source, index, str(row.student_id), str(row.student_name), str(row.grade_name),
            str(row.subject_name), str(row.teacher_name), str(row.last_teacher_name), str(row.study_manager_name),
            str(row.study_manager_no), str(row.product_type_name), str(row.status_flag), payload);
        });
      }
    });
    save();
    return {
      status: 'succeeded', weekId: target.weekId, weekName: meta.weekName, weekStart: meta.weekStart, weekEnd: meta.weekEnd,
      studentRows: studentRows.length, subjectRows: subjectRows.length, fetchedAt,
      message: '周均分母 ' + meta.weekName + '：单位周平均 ' + studentRows.length + ' 行 / 单科周平均 ' + subjectRows.length + ' 行',
    };
  } catch (error) {
    return failed(error);
  }
}

interface StoredWeekRow { week_id: number; week_name: string; week_start: string; week_end: string; student_rows: number; subject_rows: number; fetched_at: string }
interface StoredAvgRow { source: WeeklyAvgSource; student_id: string; student_name: string | null; grade_name: string | null; subject_name: string | null; teacher_name: string | null; manager_name: string | null; manager_no: string | null; product_type_name: string | null; status_flag: string | null }

/** 读当前周的行动名单；周报未更新或本周排课没快照时返回 waiting，绝不把旧周的名单当成今天要催的人。 */
export function getWeeklyRisk(anchor = isoToday()): WeeklyRiskBoard {
  const thisStart = weekStartOf(anchor);
  const nextEnd = addDays(thisStart, 6);
  const nextWeek = { start: thisStart, end: nextEnd };
  const empty: WeeklyRiskBoard = { status: 'waiting', reason: null, anchor, week: null, nextWeek, denominatorStudents: 0, plannedStudents: 0, scheduledStudents: 0, riskStudents: [], byManager: [], planSnapshotAt: null, note: WEEKLY_RISK_NOTE };
  const prevEnd = addDays(thisStart, -1);
  const week = renewalDb.prepare('SELECT * FROM renewal_weekly_avg_week WHERE week_end = ? ORDER BY fetched_at DESC LIMIT 1').get(prevEnd) as StoredWeekRow | undefined;
  if (!week) return { ...empty, reason: '还没有上周（截至 ' + prevEnd + '）的单科/单位周平均明细。BI 周一 0 点更新后，刷新数据再看。' };
  const boardWeek: WeeklyRiskWeek = { weekId: week.week_id, weekName: week.week_name, weekStart: week.week_start, weekEnd: week.week_end, studentRows: week.student_rows, subjectRows: week.subject_rows, fetchedAt: week.fetched_at };
  const rows = renewalDb.prepare("SELECT source, student_id, student_name, grade_name, subject_name, teacher_name, manager_name, manager_no, product_type_name, status_flag FROM renewal_weekly_avg_row WHERE week_id = ? ORDER BY CASE source WHEN 'student' THEN 0 ELSE 1 END, row_index").all(week.week_id) as StoredAvgRow[];
  const students = new Map<string, WeeklyRiskStudent>();
  for (const row of rows) {
    const id = row.student_id.trim();
    if (!id) continue;
    let item = students.get(id);
    if (!item) {
      item = { studentId: id, studentName: row.student_name || '（未命名学生）', grade: row.grade_name, manager: row.manager_name, managerNo: row.manager_no, statusFlag: row.status_flag, productTypes: [], subjects: [], teachers: [], sources: [] };
      students.set(id, item);
    }
    if (!item.sources.includes(row.source)) item.sources.push(row.source);
    if (!item.grade && row.grade_name) item.grade = row.grade_name;
    if (!item.manager && row.manager_name) item.manager = row.manager_name;
    if (!item.managerNo && row.manager_no) item.managerNo = row.manager_no;
    if (!item.statusFlag && row.status_flag) item.statusFlag = row.status_flag;
    const productType = (row.product_type_name || '').trim();
    if (productType && productType !== '汇总' && !item.productTypes.includes(productType)) item.productTypes.push(productType);
    if (row.source === 'subject') {
      const subject = (row.subject_name || '').trim();
      if (subject && subject !== '汇总' && !item.subjects.includes(subject)) item.subjects.push(subject);
      const teacher = (row.teacher_name || '').trim();
      if (teacher && !['汇总', '未知', '-'].includes(teacher) && !item.teachers.includes(teacher)) item.teachers.push(teacher);
    }
  }
  const snapshot = renewalDb.prepare(`SELECT report_id, MAX(fetched_at) AS fetched_at FROM renewal_plan_course
    WHERE week_start IN (?, ?, ?) GROUP BY report_id ORDER BY fetched_at DESC, report_id DESC LIMIT 1`).get(addDays(thisStart, -7), thisStart, addDays(thisStart, 7)) as { report_id: number; fetched_at: string } | undefined;
  if (!snapshot) return { ...empty, week: boardWeek, denominatorStudents: students.size, reason: '本周（' + thisStart + ' ~ ' + nextEnd + '）的排课快照还没有同步，补同步后再判断哪些学生没排课。' };
  const planned = renewalDb.prepare("SELECT DISTINCT student_id FROM renewal_plan_course WHERE report_id = ? AND week_start = ? AND TRIM(COALESCE(student_id, '')) <> '' AND (COALESCE(plan_hours, 0) > 0 OR COALESCE(course_num, 0) > 0)").all(snapshot.report_id, thisStart) as Array<{ student_id: string }>;
  const scheduled = new Set(planned.map(row => row.student_id.trim()));
  const riskStudents = [...students.values()].filter(item => !scheduled.has(item.studentId));
  const byManagerMap = new Map<string, WeeklyRiskManagerRow>();
  for (const item of students.values()) {
    const manager = item.manager || '未匹配学管';
    let row = byManagerMap.get(manager);
    if (!row) { row = { manager, denominatorStudents: 0, riskCount: 0 }; byManagerMap.set(manager, row); }
    row.denominatorStudents += 1;
  }
  for (const item of riskStudents) {
    const row = byManagerMap.get(item.manager || '未匹配学管');
    if (row) row.riskCount += 1;
  }
  const byManager = [...byManagerMap.values()].sort((a, b) => b.riskCount - a.riskCount || (a.manager < b.manager ? -1 : a.manager > b.manager ? 1 : 0));
  return { status: 'ready', reason: null, anchor, week: boardWeek, nextWeek, denominatorStudents: students.size, plannedStudents: scheduled.size, scheduledStudents: students.size - riskStudents.length, riskStudents, byManager, planSnapshotAt: snapshot.fetched_at, note: WEEKLY_RISK_NOTE };
}
