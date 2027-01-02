import { renewalDb } from '../renewal/db.js';
import { log } from '../utils/logger.js';
import { BOSS_BASE, readBossSession, type BossSession } from '../renewal/bossClient.js';
import { BiAuthError, BiQueryError } from '../renewal/biClient.js';

/**
 * BOSS 小班（班课）在读学生名单。
 *
 * BI 的在册学生明细（rptXhOneRegisterStudent）只含个性化学生（1对1/1对多），
 * 班课学生不在其中；BOSS 的「小班学生列表」接口能给出班课在读学生名单，
 * 所以班课口径单独从 BOSS 拉取、按学生 ID 与 BI 学生合并去重。
 *
 * 接口事实（2027-01 实测）：
 *  - GET /eduboss/StudentController/getMiniClassStudents.do
 *  - studentStatus=1 表示在读；getTotal=false 返回真实学生行（getTotal=true 只回统计行）
 *  - 必须带 X-Requested-With / Referer / Cookie，否则回空壳 HTML
 *  - 一行 = 一个学生×小班×产品，同一学生可能多行，需按 studentId 去重
 */

const REQUEST_TIMEOUT_MS = 30_000;
const PAGE_SIZE = 999;
const MAX_PAGES = 60;
const DEFAULT_RANGE_START = '2020-01-01';

export interface BossMiniClassRow {
  studentId: string;
  studentName: string;
  schoolName: string | null;
  gradeName: string | null;
  studentGradeName: string | null;
  manager: string | null;
  campus: string | null;
  productName: string | null;
  className: string | null;
  subjectName: string | null;
  teacherName: string | null;
  studentStatus: string | null;
  miniClassStatus: string | null;
  miniClassStudentStatus: string | null;
  remainingHour: number | null;
  startDate: string | null;
}

export interface BossMiniClassSnapshot {
  fetchedAt: string;
  orgId: string;
  rows: BossMiniClassRow[];
  total: number;
}

export function isMiniClassActive(row: BossMiniClassRow): boolean {
  const status = row.studentStatus?.trim();
  return status === '上课中' || status === '在读' || status === '新签';
}

function cookieHeaderOf(session: BossSession): string {
  return session.cookies.map((c) => c.name + '=' + c.value).join('; ');
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildQuery(page: number, startDate: string, endDate: string): string {
  const params = new URLSearchParams({
    startDate,
    endDate,
    name: '',
    schoolId: '',
    schoolName: '',
    gradeId: '',
    brenchId: '',
    blCampusId: '',
    productName: '',
    productVersionId: '',
    productQuarterId: '',
    modelName1: '',
    subjectId: '',
    miniClassGradeId: '',
    studyManegerId: '',
    homeroomTeacherId: '',
    relationUserId: '',
    teacherId: '',
    stuStatus: '',
    smallClassStatus: '',
    modelName2: '-1',
    studentStatus: '1',
    minCourseHours: '',
    maxCourseHours: '',
    _search: 'false',
    rows: String(PAGE_SIZE),
    page: String(page),
    sidx: 'id',
    sord: 'desc',
    getTotal: 'false',
  });
  return params.toString();
}

async function bossJson(
  session: BossSession,
  url: string,
): Promise<{ rows?: Array<Record<string, unknown>>; total?: number; records?: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: BOSS_BASE + '/iframeTemplate.html',
        Cookie: cookieHeaderOf(session),
      },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) throw new BiAuthError('Boss 会话已过期，需要重新授权');
    const text = await res.text();
    if (/^\s*</.test(text)) throw new BiAuthError('Boss 会话已过期，需要重新授权');
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new BiQueryError('Boss 返回了非 JSON 内容：' + text.slice(0, 120));
    }
    if (payload.resultCode !== undefined && payload.resultCode !== 0) {
      throw new BiQueryError('Boss 接口报错：' + String(payload.resultMessage ?? '未知错误'));
    }
    return payload as { rows?: Array<Record<string, unknown>>; total?: number; records?: number };
  } finally {
    clearTimeout(timer);
  }
}

function cleanText(value: unknown): string | null {
  const text = value === null || value === undefined ? '' : String(value).trim();
  return text || null;
}

export function normalizeMiniClassRow(raw: Record<string, unknown>): BossMiniClassRow | null {
  const studentId = cleanText(raw.studentId);
  const studentName = cleanText(raw.studentName);
  if (!studentId || !studentName) return null;
  return {
    studentId,
    studentName,
    schoolName: cleanText(raw.schoolName),
    gradeName: cleanText(raw.gradeName),
    studentGradeName: cleanText(raw.studentGradeName),
    manager: cleanText(raw.studyManagerName),
    campus: cleanText(raw.blCampusName),
    productName: cleanText(raw.productName),
    className: cleanText(raw.miniClassName),
    subjectName: cleanText(raw.subjectName),
    teacherName: cleanText(raw.teacherName),
    studentStatus: cleanText(raw.studentStatus),
    miniClassStatus: cleanText(raw.miniClassStatus),
    miniClassStudentStatus: cleanText(raw.miniClassStudentStatus),
    remainingHour: typeof raw.miniRemainingHour === 'number' ? raw.miniRemainingHour : null,
    startDate: cleanText(raw.startDate),
  };
}

export async function fetchBossMiniClassStudents(session: BossSession): Promise<BossMiniClassSnapshot> {
  const endDate = todayIso();
  const seen = new Set<string>();
  const rows: BossMiniClassRow[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url =
      BOSS_BASE + '/StudentController/getMiniClassStudents.do?' + buildQuery(page, DEFAULT_RANGE_START, endDate);
    const payload = await bossJson(session, url);
    const pageRows = payload.rows ?? [];
    if (pageRows.length === 0) break;
    for (const raw of pageRows) {
      const row = normalizeMiniClassRow(raw);
      if (!row) continue;
      const key = row.studentId + '|' + row.className + '|' + row.productName + '|' + row.subjectName;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    if (pageRows.length < PAGE_SIZE) break;
  }
  return { fetchedAt: new Date().toISOString(), orgId: session.orgId, rows, total: rows.length };
}

export function readBossMiniClassSnapshot(userId: number): BossMiniClassSnapshot | null {
  try {
    const rows = renewalDb
      .prepare(
        'SELECT student_id, student_name, school_name, grade_name, student_grade_name, manager, campus, product_name, class_name, subject_name, teacher_name, student_status, mini_class_status, mini_class_student_status, remaining_hour, start_date, fetched_at FROM renewal_boss_mini_class_student WHERE owner_id = ? ORDER BY id',
      )
      .all(userId) as Array<Record<string, unknown>>;
    if (rows.length === 0) return null;
    const mapped = rows.map((r) => ({
      studentId: String(r.student_id ?? ''),
      studentName: String(r.student_name ?? ''),
      schoolName: (r.school_name as string | null) ?? null,
      gradeName: (r.grade_name as string | null) ?? null,
      studentGradeName: (r.student_grade_name as string | null) ?? null,
      manager: (r.manager as string | null) ?? null,
      campus: (r.campus as string | null) ?? null,
      productName: (r.product_name as string | null) ?? null,
      className: (r.class_name as string | null) ?? null,
      subjectName: (r.subject_name as string | null) ?? null,
      teacherName: (r.teacher_name as string | null) ?? null,
      studentStatus: (r.student_status as string | null) ?? null,
      miniClassStatus: (r.mini_class_status as string | null) ?? null,
      miniClassStudentStatus: (r.mini_class_student_status as string | null) ?? null,
      remainingHour: r.remaining_hour === null || r.remaining_hour === undefined ? null : Number(r.remaining_hour),
      startDate: (r.start_date as string | null) ?? null,
    }));
    const fetchedAt = String(rows[0].fetched_at ?? '');
    return { fetchedAt, orgId: '', rows: mapped, total: mapped.length };
  } catch (error) {
    log.warn({ err: (error as Error).message }, '读取 BOSS 小班学生快照失败');
    return null;
  }
}

export function saveBossMiniClassSnapshot(userId: number, snapshot: BossMiniClassSnapshot): number {
  renewalDb.prepare('DELETE FROM renewal_boss_mini_class_student WHERE owner_id = ?').run(userId);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_boss_mini_class_student
      (owner_id, student_id, student_name, school_name, grade_name, student_grade_name, manager, campus,
       product_name, class_name, subject_name, teacher_name, student_status, mini_class_status,
       mini_class_student_status, remaining_hour, start_date, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of snapshot.rows) {
    ins.run(
      userId,
      row.studentId,
      row.studentName,
      row.schoolName,
      row.gradeName,
      row.studentGradeName,
      row.manager,
      row.campus,
      row.productName,
      row.className,
      row.subjectName,
      row.teacherName,
      row.studentStatus,
      row.miniClassStatus,
      row.miniClassStudentStatus,
      row.remainingHour,
      row.startDate,
      snapshot.fetchedAt,
    );
  }
  return snapshot.rows.length;
}

/** 从 BOSS 拉取小班在读学生并落库；没有 BOSS 会话时返回 skipped。 */
export async function syncBossMiniClassStudents(
  userId: number,
): Promise<{ status: 'succeeded' | 'skipped' | 'failed'; rows: number; message: string }> {
  const session = readBossSession(userId);
  if (!session) return { status: 'skipped', rows: 0, message: 'BOSS 还没登录，登录后会自动补' };
  try {
    const snapshot = await fetchBossMiniClassStudents(session);
    if (snapshot.rows.length === 0) {
      return { status: 'skipped', rows: 0, message: 'BOSS 小班学生返回 0 行' };
    }
    const saved = saveBossMiniClassSnapshot(userId, snapshot);
    const students = new Set(snapshot.rows.filter(isMiniClassActive).map((r) => r.studentId)).size;
    return { status: 'succeeded', rows: saved, message: saved + ' 条小班记录 · ' + students + ' 名在读学生' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.warn({ err: message }, 'BOSS 小班学生同步失败');
    return { status: 'failed', rows: 0, message: 'BOSS 小班学生同步失败：' + message };
  }
}
