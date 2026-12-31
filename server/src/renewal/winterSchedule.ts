import { execFile } from 'child_process';
import { promisify } from 'util';
import { renewalDb } from './db.js';
import { log } from '../utils/logger.js';

/** 金山文档「寒假课表」同步器。
 *
 * 课表是教学部排课的一次性快照，不绑定 renewal_report：
 * 同步时整体删除当前用户旧行、插入新行，库里永远只留最新一版。
 * 行 = (老师, 科目, 学生) 三元组，供奖金分配（阶段老师归属）与看板复用。
 */

export type WinterSyncStatus = 'succeeded' | 'empty' | 'failed';

export interface WinterSyncResult {
  status: WinterSyncStatus;
  rows: number;
  teachers: number;
  students: number;
  fetchedAt: string | null;
  durationMs: number;
  message: string;
}

export interface WinterScheduleRow {
  subject: string;
  teacher: string;
  student: string;
  timeSlot?: string;
  classType?: string;
}

const KDOCS_CLI = process.env.KDOCS_CLI_PATH || '/Users/je/.local/bin/kdocs-cli';
const WINTER_FILE_ID = process.env.WINTER_FILE_ID || 'mpJPGd2AxrMSV8pnXfqArxa63NvTaGSUB';
const WINTER_SHEET_ID = Number(process.env.WINTER_SHEET_ID || 1);

const execFileAsync = promisify(execFile);

const inFlight = new Map<string, Promise<WinterSyncResult>>();

export function isWinterSyncRunning(userId?: number): boolean {
  if (userId === undefined) return inFlight.size > 0;
  return [...inFlight.keys()].some((key) => key.startsWith(userId + ':'));
}

/** 单元格文本 → 科目；明确科目优先，否则看科目组。 */
function subjectOf(text: string): string {
  const t = String(text || '');
  if (/数学/.test(t)) return '数学';
  if (/物理/.test(t)) return '物理';
  if (/化学/.test(t)) return '化学';
  if (/英语/.test(t)) return '英语';
  if (/语文/.test(t)) return '语文';
  if (/地理/.test(t)) return '地理';
  if (/生物/.test(t)) return '生物';
  return '';
}

/** 学生名展开：一对二组名按 + 拆多个；班级占位名（三-数学-基础 等）丢弃。 */
function expandStudentName(raw: string): string[] {
  const s = String(raw || '').trim();
  if (!s) return [];
  if (/\+/.test(s))
    return s
      .split('+')
      .map((x) => x.trim().replace(/^\s*一对二\s*/, ''))
      .filter((x) => x && /[一-龥]/.test(x));
  if (/^[一二三]-\d*[\u4e00-\u9fa5]*-/.test(s)) return [];
  return [s];
}

interface RangeCell {
  cellText?: string;
  rowFrom: number;
  rowTo: number;
  colFrom: number;
  colTo: number;
}

/** 重建 grid（含合并单元格展开）+ 解析老师块。 */
function buildGrid(rangeData: RangeCell[]): string[][] {
  const grid: string[][] = [];
  for (const c of rangeData) {
    for (let r = c.rowFrom; r <= c.rowTo; r++) {
      for (let col = c.colFrom; col <= c.colTo; col++) {
        if (!grid[r]) grid[r] = [];
        grid[r][col] = c.cellText ?? '';
      }
    }
  }
  return grid;
}

/**
 * 解析寒假课表 → (老师, 科目, 学生) 三元组。
 * 算法：
 *   1. 老师块 = col10 合并单元格（row6-271），块内每行一个时段。
 *   2. 老师主科 = 合并同名老师所有块内「明确科目行」众数。
 *   3. 行科目 = 明确科目 > 数学组/英语组 > 理综组/文综组或空 → 老师主科。
 *   4. 学生 = 偶数列 col0/2/4/6/8 非空非占位。
 */
export function parseWinterSchedule(grid: string[][]): WinterScheduleRow[] {
  const teacherBlocks: Array<{ teacher: string; rowFrom: number; rowTo: number }> = [];
  for (let r = 6; r <= 271; r++) {
    const cell = (grid[r] || [])[10];
    const text = String(cell || '')
      .replace(/\n/g, ' ')
      .trim();
    if (text && r === 6) {
      teacherBlocks.push({ teacher: text, rowFrom: r, rowTo: r });
      continue;
    }
    const last = teacherBlocks[teacherBlocks.length - 1];
    if (text && last && r > last.rowFrom) {
      teacherBlocks.push({ teacher: text, rowFrom: r, rowTo: r });
    } else if (last && r <= last.rowTo + 1) {
      last.rowTo = r;
    } else if (text) {
      teacherBlocks.push({ teacher: text, rowFrom: r, rowTo: r });
    }
  }

  // 主科众数
  const mainCounts: Record<string, Record<string, number>> = {};
  for (const b of teacherBlocks) {
    for (let r = b.rowFrom; r <= b.rowTo; r++) {
      const subj = subjectOf(String((grid[r] || [])[11] || ''));
      if (subj) {
        const m = (mainCounts[b.teacher] ??= {});
        m[subj] = (m[subj] || 0) + 1;
      }
    }
  }
  const teacherMain: Record<string, string> = {};
  for (const [t, counts] of Object.entries(mainCounts)) {
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (top) teacherMain[t] = top[0];
  }

  const rows: WinterScheduleRow[] = [];
  const seen = new Set<string>();
  for (const b of teacherBlocks) {
    for (let r = b.rowFrom; r <= b.rowTo; r++) {
      const row = grid[r] || [];
      const col11 = String(row[11] || '').replace(/\n/g, ' ');
      let subj = subjectOf(col11);
      if (!subj) {
        if (/数学组/.test(col11)) subj = '数学';
        else if (/英语组/.test(col11)) subj = '英语';
        else subj = teacherMain[b.teacher] || '';
      }
      if (!subj) continue;
      for (const col of [0, 2, 4, 6, 8]) {
        for (const stu of expandStudentName(String(row[col] || ''))) {
          if (!stu) continue;
          const key = b.teacher + '|' + subj + '|' + stu;
          if (!seen.has(key)) {
            seen.add(key);
            rows.push({ subject: subj, teacher: b.teacher, student: stu, classType: col11 });
          }
        }
      }
    }
  }
  return rows;
}

interface KdocsRangeData {
  result?: string;
  detail?: { rangeData?: RangeCell[] };
}

/** 调 kdocs-cli 读全表。 */
async function fetchWinterGrid(): Promise<RangeCell[]> {
  const params = JSON.stringify({
    file_id: WINTER_FILE_ID,
    worksheet_id: WINTER_SHEET_ID,
    range: { rowFrom: 0, rowTo: 322, colFrom: 0, colTo: 63 },
    response_mode: 'display',
  });
  const { stdout } = await execFileAsync(KDOCS_CLI, ['sheet', 'get-range-data', params], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const text = stdout.trim();
  if (!text) throw new Error('kdocs-cli 返回空输出');
  let payload: KdocsRangeData;
  try {
    payload = JSON.parse(text) as KdocsRangeData;
  } catch {
    throw new Error('kdocs-cli 输出不是合法 JSON');
  }
  if (payload.result !== 'ok' || !payload.detail?.rangeData) {
    throw new Error('kdocs-cli 读取失败：' + text.slice(0, 200));
  }
  return payload.detail.rangeData;
}

/** 写库：事务删旧插新（owner_id 分区）。 */
function writeWinterSchedule(userId: number, rows: WinterScheduleRow[], fetchedAt: string): void {
  const ins = renewalDb.prepare(`
    INSERT INTO winter_schedule
      (owner_id, subject, teacher, student, class_type, time_slot, source_file_id, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const run = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM winter_schedule WHERE owner_id = ?').run(userId);
    for (const r of rows) {
      ins.run(
        userId,
        r.subject,
        r.teacher,
        r.student,
        r.classType ?? null,
        r.timeSlot ?? null,
        WINTER_FILE_ID,
        fetchedAt,
      );
    }
  });
  run();
}

function emptyResult(status: WinterSyncStatus, message: string, durationMs: number): WinterSyncResult {
  return { status, rows: 0, teachers: 0, students: 0, fetchedAt: null, durationMs, message };
}

export async function runWinterScheduleSync(userId: number): Promise<WinterSyncResult> {
  const flightKey = userId + ':winter';
  const existing = inFlight.get(flightKey);
  if (existing) return existing;
  const pending = (async (): Promise<WinterSyncResult> => {
    const startedAt = Date.now();
    try {
      const rangeData = await fetchWinterGrid();
      const grid = buildGrid(rangeData);
      const rows = parseWinterSchedule(grid);
      if (rows.length === 0) {
        const durationMs = Date.now() - startedAt;
        const message = '寒假课表解析出 0 条排课记录，请检查文档结构与列位置';
        log.warn({ userId, message }, '寒假课表同步失败');
        return emptyResult('empty', message, durationMs);
      }
      const fetchedAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
      writeWinterSchedule(userId, rows, fetchedAt);
      const durationMs = Date.now() - startedAt;
      const teachers = new Set(rows.map((r) => r.teacher)).size;
      const students = new Set(rows.map((r) => r.student)).size;
      const message = '已同步寒假课表：' + rows.length + ' 条（' + teachers + ' 位老师 / ' + students + ' 名学生）';
      log.info({ userId, rows: rows.length, teachers, students }, '寒假课表同步完成');
      return { status: 'succeeded', rows: rows.length, teachers, students, fetchedAt, durationMs, message };
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const message = (error as Error).message || '同步失败';
      log.warn({ userId, err: message }, '寒假课表同步失败');
      return emptyResult('failed', message, durationMs);
    }
  })();
  inFlight.set(flightKey, pending);
  const reset = (): void => {
    if (inFlight.get(flightKey) === pending) inFlight.delete(flightKey);
  };
  pending.then(reset, reset);
  return pending;
}

/** 读当前用户课表（最新一版）。 */
export function getWinterSchedule(userId: number): { rows: WinterScheduleRow[]; fetchedAt: string | null } {
  const rows = renewalDb
    .prepare(
      'SELECT subject, teacher, student, class_type AS classType, time_slot AS timeSlot, fetched_at AS fetchedAt FROM winter_schedule WHERE owner_id = ? ORDER BY teacher, subject, student',
    )
    .all(userId) as Array<{
    subject: string;
    teacher: string;
    student: string;
    classType: string | null;
    timeSlot: string | null;
    fetchedAt: string;
  }>;
  const fetchedAt = rows.length > 0 ? rows[0].fetchedAt : null;
  return {
    rows: rows.map((r) => ({
      subject: r.subject,
      teacher: r.teacher,
      student: r.student,
      classType: r.classType ?? undefined,
      timeSlot: r.timeSlot ?? undefined,
    })),
    fetchedAt,
  };
}
