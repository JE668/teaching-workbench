import fs from 'fs';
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
  stage?: string;
}

export interface WinterStageConfig {
  stage: string;
  name: string;
  fileId: string;
  sheetId: number;
  docUrl?: string;
  enabled: boolean;
}

/** 默认阶段配置（env 回退，未建 config 时使用）。 */
const DEFAULT_STAGE = 'winter';
const DEFAULT_CONFIGS: WinterStageConfig[] = [
  {
    stage: DEFAULT_STAGE,
    name: '寒假课表',
    fileId: (process.env.WINTER_FILE_ID || '').trim(),
    sheetId: Number(process.env.WINTER_SHEET_ID || 1),
    docUrl: (process.env.WINTER_DOC_URL || '').trim(),
    enabled: true,
  },
];

const DEFAULT_KDOCS_CLI = '/Users/je/.local/bin/kdocs-cli';

/** 候选路径：显式 > 容器内置 > .local > 小浣熊 wrapper；每次调用时读取 env，便于测试与运行时覆盖。 */
function kdocsCliCandidates(): string[] {
  return [
    process.env.KDOCS_CLI_PATH || '',
    '/usr/local/bin/kdocs-cli',
    DEFAULT_KDOCS_CLI,
    '/Users/je/Library/Application Support/office-raccoon/connectors/cli-bin/kdocs-cli',
  ].filter(Boolean);
}

/**
 * 解析可用的 kdocs-cli 路径。
 *
 * candidates 仅供测试注入；不传时按候选列表找本机可执行文件。
 * 都不在时抛清晰错误，而不是让 execFile 抛裸 ENOENT。
 */
export function resolveKdocsCli(candidates: string[] = kdocsCliCandidates()): string {
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {
      // 候选不可执行则试下一个
    }
  }
  const display = process.env.KDOCS_CLI_PATH || DEFAULT_KDOCS_CLI;
  throw new Error(
    'kdocs-cli 不存在：' +
      display +
      '（可用 KDOCS_CLI_PATH 指定，或重新安装；Docker 镜像内置 /usr/local/bin/kdocs-cli；已尝试：' +
      candidates.join(', ') +
      '）',
  );
}
// 课表来源 fileId 不再硬编码：取自当前生效的阶段配置（config.fileId），写入 source_file_id 便于追溯。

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

/**
 * 把 kdocs-cli 的失败翻译成能直接照着做的中文提示。
 * 无 token 时 CLI 以 exit 1 结束并在 stderr 打印 JSON（如
 * {"code":401,"message":"Unauthorized","http_status":401,"tool":"sheet.get_range_data"}）；
 * 容器里没有系统钥匙串，必须配 KINGSOFT_DOCS_TOKEN。
 */
export function explainKdocsCliFailure(err: unknown): string {
  const e = err as { stderr?: unknown; stdout?: unknown; message?: unknown };
  const raw = [e?.stderr, e?.stdout]
    .map((v) => (typeof v === 'string' ? v : ''))
    .join(' ')
    .trim();
  let detail = '';
  let code = 0;
  let message = '';
  for (const chunk of [raw, typeof e?.message === 'string' ? e.message : '']) {
    const start = chunk.indexOf('{');
    const end = chunk.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      const parsed = JSON.parse(chunk.slice(start, end + 1)) as {
        code?: unknown;
        message?: unknown;
        http_status?: unknown;
      };
      code = Number(parsed.code ?? parsed.http_status ?? 0) || code;
      message = typeof parsed.message === 'string' ? parsed.message : message;
      detail = JSON.stringify(parsed);
      break;
    } catch {
      // 不是 JSON，继续尝试下一段
    }
  }
  if (code === 401 || /unauthorized/i.test(message) || /unauthorized/i.test(raw)) {
    return (
      '金山文档未授权：kdocs-cli 返回 401 Unauthorized。' +
      'NAS/Docker 部署请在 .env 设置 KINGSOFT_DOCS_TOKEN（浏览器登录 kdocs.cn/latest → ' +
      '头像旁「金山文档Skill」→ 复制 Token）后重启容器；本地可执行 kdocs-cli auth set-token。' +
      (detail ? '详情：' + detail : '')
    );
  }
  const tail = detail || raw.slice(0, 300) || (typeof e?.message === 'string' ? e.message : String(err));
  return 'kdocs-cli 调用失败：' + tail;
}

/** 调 kdocs-cli 读全表。 */
async function fetchGrid(fileId: string, sheetId: number): Promise<RangeCell[]> {
  const params = JSON.stringify({
    file_id: fileId,
    worksheet_id: sheetId,
    range: { rowFrom: 0, rowTo: 322, colFrom: 0, colTo: 63 },
    response_mode: 'display',
  });
  const cli = resolveKdocsCli();
  let stdout: string;
  try {
    const result = await execFileAsync(cli, ['sheet', 'get-range-data', params], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    stdout = result.stdout;
  } catch (err) {
    throw new Error(explainKdocsCliFailure(err));
  }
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
function writeWinterSchedule(
  userId: number,
  stage: string,
  rows: WinterScheduleRow[],
  fetchedAt: string,
  sourceFileId: string,
): void {
  const ins = renewalDb.prepare(`
    INSERT INTO winter_schedule
      (owner_id, stage, subject, teacher, student, class_type, time_slot, source_file_id, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const run = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM winter_schedule WHERE owner_id = ? AND stage = ?').run(userId, stage);
    for (const r of rows) {
      ins.run(
        userId,
        stage,
        r.subject,
        r.teacher,
        r.student,
        r.classType ?? null,
        r.timeSlot ?? null,
        sourceFileId,
        fetchedAt,
      );
    }
  });
  run();
}

function emptyResult(status: WinterSyncStatus, message: string, durationMs: number): WinterSyncResult {
  return { status, rows: 0, teachers: 0, students: 0, fetchedAt: null, durationMs, message };
}

interface StageConfigRow {
  stage: string;
  name: string;
  file_id: string;
  sheet_id: number;
  doc_url: string | null;
  enabled: number;
}

/** 读当前用户全部阶段配置；无记录时返回默认配置。 */
export function getWinterConfigs(userId: number): WinterStageConfig[] {
  const rows = renewalDb
    .prepare(
      'SELECT stage, name, file_id, sheet_id, doc_url, enabled FROM winter_schedule_config WHERE owner_id = ? ORDER BY stage',
    )
    .all(userId) as StageConfigRow[];
  if (rows.length === 0) return DEFAULT_CONFIGS.map((c) => ({ ...c }));
  return rows.map((r) => ({
    stage: r.stage,
    name: r.name,
    fileId: r.file_id,
    sheetId: Number(r.sheet_id),
    docUrl: r.doc_url ?? undefined,
    enabled: r.enabled === 1,
  }));
}

/**
 * 对阶段配置脱敏：非管理员拿不到金山文档 fileId 与原始文档链接，
 * 避免课表 URL / 文档 ID 随接口返回给普通用户。
 */
export function redactWinterConfigs(configs: WinterStageConfig[], isAdmin: boolean): WinterStageConfig[] {
  if (isAdmin) return configs;
  return configs.map((c) => ({
    stage: c.stage,
    name: c.name,
    fileId: '',
    sheetId: c.sheetId,
    docUrl: undefined,
    enabled: c.enabled,
  }));
}

/** 保存（整表替换）阶段配置。校验 stage/fileId/sheetId 合法性。 */
export function saveWinterConfigs(userId: number, configs: WinterStageConfig[]): WinterStageConfig[] {
  if (!Array.isArray(configs) || configs.length === 0) throw new Error('至少配置一个阶段');
  const seen = new Set<string>();
  for (const c of configs) {
    if (!c.stage || !/^[a-z0-9_-]+$/.test(c.stage)) throw new Error('阶段标识只允许小写字母/数字/下划线/中划线');
    if (seen.has(c.stage)) throw new Error('阶段标识重复：' + c.stage);
    seen.add(c.stage);
    if (!c.name) throw new Error('阶段名称不能为空');
    if (!c.fileId) throw new Error(c.stage + ' 的 file_id 不能为空');
    if (!Number.isInteger(c.sheetId) || c.sheetId < 1) throw new Error(c.stage + ' 的 sheet_id 必须为正整数');
  }
  const upsert = renewalDb.prepare(`
    INSERT INTO winter_schedule_config (owner_id, stage, name, file_id, sheet_id, doc_url, enabled, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '+8 hours'))
    ON CONFLICT(owner_id, stage) DO UPDATE SET
      name = excluded.name,
      file_id = excluded.file_id,
      sheet_id = excluded.sheet_id,
      doc_url = excluded.doc_url,
      enabled = excluded.enabled,
      updated_at = excluded.updated_at
  `);
  const run = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM winter_schedule_config WHERE owner_id = ?').run(userId);
    for (const c of configs) {
      upsert.run(userId, c.stage, c.name, c.fileId, c.sheetId, c.docUrl ?? null, c.enabled ? 1 : 0);
    }
  });
  run();
  return getWinterConfigs(userId);
}

/** 找某阶段配置；无则回退默认。 */
function configFor(stage: string, configs: WinterStageConfig[]): WinterStageConfig {
  const hit = configs.find((c) => c.stage === stage && c.enabled);
  if (hit) return hit;
  const def = DEFAULT_CONFIGS.find((c) => c.stage === stage);
  if (def) return def;
  throw new Error('未找到启用的阶段配置：' + stage);
}

export async function runWinterScheduleSync(userId: number, stage?: string): Promise<WinterSyncResult> {
  const cfg = stage ?? DEFAULT_STAGE;
  const flightKey = userId + ':winter:' + cfg;
  const existing = inFlight.get(flightKey);
  if (existing) return existing;
  const pending = (async (): Promise<WinterSyncResult> => {
    const startedAt = Date.now();
    try {
      const configs = getWinterConfigs(userId);
      const config = configFor(cfg, configs);
      if (!config.fileId) {
        throw new Error(
          '阶段「' + config.name + '」未配置金山文档 fileId，请在 .env 设置 WINTER_FILE_ID 或保存课表配置',
        );
      }
      const rangeData = await fetchGrid(config.fileId, config.sheetId);
      const grid = buildGrid(rangeData);
      const rows = parseWinterSchedule(grid);
      if (rows.length === 0) {
        const durationMs = Date.now() - startedAt;
        const message = config.name + '解析出 0 条排课记录，请检查文档结构与列位置';
        log.warn({ userId, message }, config.name + '同步失败');
        return emptyResult('empty', message, durationMs);
      }
      const fetchedAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
      writeWinterSchedule(userId, cfg, rows, fetchedAt, config.fileId);
      const durationMs = Date.now() - startedAt;
      const teachers = new Set(rows.map((r) => r.teacher)).size;
      const students = new Set(rows.map((r) => r.student)).size;
      const message =
        '已同步' + config.name + '：' + rows.length + ' 条（' + teachers + ' 位老师 / ' + students + ' 名学生）';
      log.info({ userId, stage: cfg, rows: rows.length, teachers, students }, config.name + '同步完成');
      return { status: 'succeeded', rows: rows.length, teachers, students, fetchedAt, durationMs, message };
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const message = (error as Error).message || '同步失败';
      log.warn({ userId, stage: cfg, err: message }, config_name_or(cfg) + '同步失败');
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

function config_name_or(stage: string): string {
  try {
    return configFor(stage, getWinterConfigs(1)).name;
  } catch {
    return stage + '课表';
  }
}

/** 读当前用户课表（最新一版）；stage 缺省返回全部阶段，stage 指定则只返回该阶段。 */
export function getWinterSchedule(
  userId: number,
  stage?: string,
): { rows: WinterScheduleRow[]; fetchedAt: string | null } {
  const where = stage ? 'WHERE owner_id = ? AND stage = ?' : 'WHERE owner_id = ?';
  const params: (string | number)[] = stage ? [userId, stage] : [userId];
  const rows = renewalDb
    .prepare(
      'SELECT subject, teacher, student, class_type AS classType, time_slot AS timeSlot, stage, fetched_at AS fetchedAt FROM winter_schedule ' +
        where +
        ' ORDER BY stage, teacher, subject, student',
    )
    .all(...params) as Array<{
    subject: string;
    teacher: string;
    student: string;
    classType: string | null;
    timeSlot: string | null;
    stage: string;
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
      stage: r.stage,
    })),
    fetchedAt,
  };
}

/** 返回全部已配置阶段（含 default 兜底）。 */
export function getWinterStages(userId: number): { stage: string; name: string; enabled: boolean }[] {
  return getWinterConfigs(userId).map((c) => ({ stage: c.stage, name: c.name, enabled: c.enabled }));
}
