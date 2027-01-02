import { renewalDb } from '../renewal/db.js';
import { log } from '../utils/logger.js';
import { BOSS_BASE, readBossSession, type BossSession } from '../renewal/bossClient.js';
import { BiAuthError, BiQueryError } from '../renewal/biClient.js';
import { DEFAULT_ORG_ID } from '../config/platform.js';

/**
 * BOSS 全量学生名单（在读学校分布的唯一学生数据源）。
 *
 * 口径（2027-01 与用户确认）：
 * - 学生名单、学校、年级、学管、产品状态全部来自 BOSS `StudentController/getStudentList.do`，
 *   不再从 BI 的在册学生明细（rptXhOneRegisterStudent，仅覆盖个性化）取学生；
 * - 同步拉取「上课中 / 新签 / 停课 / 结课」四种状态（毕业是历史学员，不拉）；
 * - 在读 = 学生主状态为「上课中 / 新签」；停课 / 结课 / 毕业不进在读口径；
 * - 产品结构：个性化 = 1对1 状态在读、1对1 剩余课时 > 0 或 1对多剩余课时 > 0；
 *   班课 = BOSS 小班在读名单（getMiniClassStudents.do）或小班剩余课时 > 0。
 */

const REQUEST_TIMEOUT_MS = 90_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 80;

export type BossStudentStatus = 'CLASSING' | 'NEW' | 'STOP_CLASS' | 'FINISH_CLASS';

/** 需要拉取的学生主状态；毕业（GRADUATION）是历史学员，不进名单。 */
export const BOSS_STUDENT_STATUSES: BossStudentStatus[] = ['CLASSING', 'NEW', 'STOP_CLASS', 'FINISH_CLASS'];

const STATUS_LABEL: Record<string, string> = {
  CLASSING: '上课中',
  NEW: '新签',
  STOP_CLASS: '停课',
  FINISH_CLASS: '结课',
  GRADUATION: '毕业',
};

export interface BossStudentRow {
  studentId: string;
  studentName: string;
  schoolName: string | null;
  gradeName: string | null;
  manager: string | null;
  campus: string | null;
  status: string;
  statusLabel: string;
  oneOnOneStatus: string | null;
  oneOnOneStatusLabel: string | null;
  oneOnOneRemainingHour: number | null;
  otmRemainingHour: number | null;
  miniRemainingHour: number | null;
  /** 个性化在读：1对1 状态上课中/新签，或仍有 1对1/1对多剩余课时 */
  personalized: boolean;
  /** 班课在读：BOSS 小班在读名单里，或仍有小班剩余课时 */
  classActive: boolean;
}

export interface BossStudentSnapshot {
  fetchedAt: string;
  orgId: string;
  rows: BossStudentRow[];
}

export function isBossStudentActive(row: { status?: string | null; statusLabel?: string | null }): boolean {
  const status = (row.status ?? '').trim();
  const label = (row.statusLabel ?? '').trim();
  return status === 'CLASSING' || status === 'NEW' || label === '上课中' || label === '新签';
}

function cookieHeaderOf(session: BossSession): string {
  return session.cookies.map((c) => c.name + '=' + c.value).join('; ');
}

function cleanText(value: unknown): string | null {
  const text = value === null || value === undefined ? '' : String(value).trim();
  return text || null;
}

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function buildQuery(status: BossStudentStatus, page: number): string {
  const params = new URLSearchParams({
    page: String(page),
    rows: String(PAGE_SIZE),
    blCampusId: DEFAULT_ORG_ID,
    status,
    couponUnused: 'false',
    haveLabel: 'false',
    sidx: 'id',
    sord: 'desc',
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

export function normalizeBossStudentRow(
  raw: Record<string, unknown>,
  miniClassIds: Set<string>,
): BossStudentRow | null {
  const studentId = cleanText(raw.id);
  const studentName = cleanText(raw.name);
  if (!studentId || !studentName) return null;
  const account = (raw.studentAccount ?? {}) as Record<string, unknown>;
  const status = cleanText(raw.status) ?? '';
  const oneOnOneStatus = cleanText(raw.oneOnOneStatus);
  const oneOnOneLabel = cleanText(raw.oneOnOneStatusName);
  const oneToManyStatus = cleanText(raw.oneOnManyStatus);
  const oneToManyLabel = cleanText(raw.oneOnManyStatusName);
  const oooHour = num(raw.oneOnOneRemainingHour) ?? num(account.oneOnOneRemainingHour) ?? 0;
  const otmHour = num(account.otmRemainingHour) ?? num(raw.otmRemainingHour) ?? 0;
  const miniHour = num(raw.miniRemainingHour) ?? num(account.miniRemainingHour) ?? 0;
  const activeStatus = isBossStudentActiveStatus(status);
  const oneOnOneActive =
    (oneOnOneStatus === 'CLASSING' ||
      oneOnOneStatus === 'NEW' ||
      oneOnOneLabel === '上课中' ||
      oneOnOneLabel === '新签') &&
    activeStatus;
  const oneToManyActive =
    ((oneToManyStatus === 'CLASSING' ||
      oneToManyStatus === 'NEW' ||
      oneToManyLabel === '上课中' ||
      oneToManyLabel === '新签') &&
      activeStatus) ||
    otmHour > 0;
  const personalized = oneOnOneActive || oooHour > 0 || oneToManyActive;
  const classActive = miniClassIds.has(studentId) || miniHour > 0;
  return {
    studentId,
    studentName,
    schoolName: cleanText(raw.schoolName),
    gradeName: cleanText(raw.gradeName),
    manager: cleanText(raw.studyManegerName) ?? cleanText(raw.studyManagerName),
    campus: cleanText(raw.blCampusName),
    status,
    statusLabel: STATUS_LABEL[status] ?? cleanText(raw.statusName) ?? status,
    oneOnOneStatus,
    oneOnOneStatusLabel: oneOnOneLabel,
    oneOnOneRemainingHour: oooHour,
    otmRemainingHour: otmHour,
    miniRemainingHour: miniHour,
    personalized,
    classActive,
  };
}

function isBossStudentActiveStatus(status: string): boolean {
  return status === 'CLASSING' || status === 'NEW';
}

export async function fetchBossStudents(session: BossSession): Promise<BossStudentSnapshot> {
  // 小班在读名单（按学生去重），用于判定「班课在读」
  let miniClassIds = new Set<string>();
  try {
    const { fetchBossMiniClassStudents } = await import('./schoolMiniClass.js');
    const mini = await fetchBossMiniClassStudents(session);
    miniClassIds = new Set(
      mini.rows
        .filter((r) => r.studentStatus === '上课中' || r.studentStatus === '新签' || r.studentStatus === '在读')
        .map((r) => r.studentId),
    );
  } catch (error) {
    log.warn(
      { err: error instanceof Error ? error.message : String(error) },
      'BOSS 小班名单读取失败，班课状态仅按剩余课时判定',
    );
  }
  const seen = new Set<string>();
  const rows: BossStudentRow[] = [];
  for (const status of BOSS_STUDENT_STATUSES) {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const url = BOSS_BASE + '/StudentController/getStudentList.do?' + buildQuery(status, page);
      const payload = await bossJson(session, url);
      const pageRows = payload.rows ?? [];
      if (pageRows.length === 0) break;
      for (const raw of pageRows) {
        const row = normalizeBossStudentRow(raw, miniClassIds);
        if (!row) continue;
        if (seen.has(row.studentId)) continue;
        seen.add(row.studentId);
        rows.push(row);
      }
      if (pageRows.length < PAGE_SIZE) break;
    }
  }
  return { fetchedAt: new Date().toISOString(), orgId: session.orgId, rows };
}

export function readBossStudentSnapshot(userId: number): BossStudentSnapshot | null {
  try {
    const rows = renewalDb
      .prepare(
        'SELECT student_id, student_name, school_name, grade_name, manager, campus, status, status_label, one_on_one_status, one_on_one_status_label, one_on_one_remaining_hour, otm_remaining_hour, mini_remaining_hour, personalized, class_active, fetched_at FROM renewal_boss_student WHERE owner_id = ? ORDER BY id',
      )
      .all(userId) as Array<Record<string, unknown>>;
    if (rows.length === 0) return null;
    const mapped: BossStudentRow[] = rows.map((r) => ({
      studentId: String(r.student_id ?? ''),
      studentName: String(r.student_name ?? ''),
      schoolName: (r.school_name as string | null) ?? null,
      gradeName: (r.grade_name as string | null) ?? null,
      manager: (r.manager as string | null) ?? null,
      campus: (r.campus as string | null) ?? null,
      status: String(r.status ?? ''),
      statusLabel: String(r.status_label ?? ''),
      oneOnOneStatus: (r.one_on_one_status as string | null) ?? null,
      oneOnOneStatusLabel: (r.one_on_one_status_label as string | null) ?? null,
      oneOnOneRemainingHour: r.one_on_one_remaining_hour === null ? null : Number(r.one_on_one_remaining_hour),
      otmRemainingHour: r.otm_remaining_hour === null ? null : Number(r.otm_remaining_hour),
      miniRemainingHour: r.mini_remaining_hour === null ? null : Number(r.mini_remaining_hour),
      personalized: Number(r.personalized) === 1,
      classActive: Number(r.class_active) === 1,
    }));
    return { fetchedAt: String(rows[0].fetched_at ?? ''), orgId: '', rows: mapped };
  } catch (error) {
    log.warn({ err: error instanceof Error ? error.message : String(error) }, '读取 BOSS 学生快照失败');
    return null;
  }
}

export function saveBossStudentSnapshot(userId: number, snapshot: BossStudentSnapshot): number {
  renewalDb.prepare('DELETE FROM renewal_boss_student WHERE owner_id = ?').run(userId);
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_boss_student
      (owner_id, student_id, student_name, school_name, grade_name, manager, campus, status, status_label,
       one_on_one_status, one_on_one_status_label, one_on_one_remaining_hour, otm_remaining_hour,
       mini_remaining_hour, personalized, class_active, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tx = renewalDb.transaction(() => {
    for (const row of snapshot.rows) {
      ins.run(
        userId,
        row.studentId,
        row.studentName,
        row.schoolName,
        row.gradeName,
        row.manager,
        row.campus,
        row.status,
        row.statusLabel,
        row.oneOnOneStatus,
        row.oneOnOneStatusLabel,
        row.oneOnOneRemainingHour,
        row.otmRemainingHour,
        row.miniRemainingHour,
        row.personalized ? 1 : 0,
        row.classActive ? 1 : 0,
        snapshot.fetchedAt,
      );
    }
  });
  tx();
  return snapshot.rows.length;
}

/** 从 BOSS 拉取全量学生名单并落库；没有 BOSS 会话时返回 skipped。 */
export async function syncBossStudents(
  userId: number,
): Promise<{ status: 'succeeded' | 'skipped' | 'failed'; rows: number; message: string }> {
  const session = readBossSession(userId);
  if (!session) return { status: 'skipped', rows: 0, message: 'BOSS 还没登录，登录后会自动补' };
  try {
    const snapshot = await fetchBossStudents(session);
    if (snapshot.rows.length === 0) return { status: 'skipped', rows: 0, message: 'BOSS 学生名单返回 0 行' };
    const saved = saveBossStudentSnapshot(userId, snapshot);
    const active = snapshot.rows.filter(isBossStudentActive).length;
    return { status: 'succeeded', rows: saved, message: saved + ' 条学生记录 · ' + active + ' 名在读学生' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.warn({ err: message }, 'BOSS 学生名单同步失败');
    return { status: 'failed', rows: 0, message: 'BOSS 学生名单同步失败：' + message };
  }
}
