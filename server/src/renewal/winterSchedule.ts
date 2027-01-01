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

/** 原表结构的一个老师块：6 个时段行 × 37 个日期列。 */
export interface WinterGridTeacher {
  /** 老师显示名（原文，含换行归一）。 */
  teacher: string;
  /** 科组（老师列第一行，如 数学/理综/英语/文综/新华），来自原表。 */
  group?: string;
  /** 老师主科（用于筛选/着色）。 */
  subject: string;
  /** 时段行（按原表顺序，固定 6 行）。 */
  slots: WinterGridSlot[];
  /** 该老师负责的在读学生（左侧名单，去重）。 */
  students: WinterGridStudent[];
  /** 该老师课次总数（有课的日期-时段格数）。 */
  sessions: number;
}

export interface WinterGridSlot {
  /** 时段文案，如 08:00-10:00。 */
  time: string;
  /** 周末时段（春秋季表有周中/周末两列时段；寒假表无此列）。 */
  weekendTime?: string;
  /** 该行可教科目/班型原文（原表 col11）。 */
  courseType: string;
  /** 与 dates 等长：每列的学生（空字符串 = 无课；多人用 、 连接）。 */
  cells: string[];
  /** 与 cells 等长：每个格子的学管着色（#RRGGBB，无课/无学管为空串）。 */
  cellColors?: string[];
}

export interface WinterGridStudent {
  name: string;
  /** 小组课名（如 1-提高 / 2-基础 / 1-物理-提高），不是学生本人。 */
  isGroup?: boolean;
  /** 学校简称（来自左侧名单年级列，如 迪茵/华辰），无则空。 */
  school?: string;
  /** 年级（如 高三/初二），来自左侧名单年级列。 */
  grade: string;
  /** 原始年级文本（如 迪茵高三 6）。 */
  gradeRaw?: string;
  /** 学管师（来自学生明细表），无则空。 */
  manager?: string;
  /** 学管着色（#RRGGBB），无则空。 */
  managerColor?: string;
  /** 该学生在右侧课表格子里出现的次数（排课次数）。 */
  sessions?: number;
}

/** 原表「学管」色块：学管名 → 颜色（来自课表 row2/row3 学管图例）。 */
export interface WinterManagerLegend {
  manager: string;
  /** 原始 ARGB（#AARRGGBB），保留原表值。 */
  color: string;
  /** CSS 可用的 #RRGGBB（去掉 alpha）。 */
  css: string;
}

/** 学生明细表里的一行（学管师 / 学生 / 年级 / 在读学校）。 */
export interface WinterDetailStudent {
  name: string;
  manager?: string;
  grade?: string;
  school?: string;
}

/** 解析左侧名单年级列：学校简称 + 年级 + 班号（如 迪茵高三 6）。 */
function parseGradeText(raw: string): { school: string; grade: string } {
  const text = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || /^\d+$/.test(text)) return { school: '', grade: '' };
  const m = text.match(/^([\u4e00-\u9fa5A-Za-z]+?)(初[一二三]|高[一二三]|[一二三四五六]年级)\s*(\d*)$/);
  if (!m) return { school: '', grade: text };
  return { school: m[1], grade: m[2] };
}

/** 拆开右侧格子里的学生名：一对二 甲+乙 → [甲, 乙]；顿号分隔同理。 */
function splitCellStudents(raw: string): string[] {
  const s = String(raw || '')
    .replace(/\n/g, ' ')
    .trim();
  if (!s) return [];
  const strip = (x: string): string => x.replace(/^\s*一对二\s*/, '').trim();
  let parts: string[];
  if (/\+/.test(s)) parts = s.split('+');
  else if (/、/.test(s)) parts = s.split('、');
  else if (/\//.test(s) && !/补课|请假|刷题|自习|晚辅/.test(s)) parts = s.split('/');
  else parts = [s];
  return parts
    .map(strip)
    .map((x) => x.replace(/(家长|补课|补考勤)$/g, '').trim())
    .map((x) => x.replace(/[A-Za-z]$/g, '').trim())
    .filter((x) => x && /[\u4e00-\u9fa5]/.test(x) && !isNonStudentCell(x));
}

/** 不是学生的占位文本（班型、统计/杂项词）。 */
function isNonStudentCell(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return true;
  // 小组课名不是学生，但要在课表/名单里保留展示
  if (isGroupClassName(s)) return false;
  if (isClassPlaceholder(s)) return true;
  if (/^\d+-[\u4e00-\u9fa5]+$/.test(s)) return true;
  // 补课标记（补课-1 / 1-补课）
  if (/^(补课-\d+|\d+-补课)$/.test(s)) return true;
  if (/^(刷题营|自习|答疑|晚辅|补考勤|新签|试听|体验|结课)$/.test(s)) return true;
  return false;
}

/** 原表结构的完整课表：日期轴 + 老师块。 */
export interface WinterScheduleGrid {
  dates: string[];
  weekdays: string[];
  holidays: string[];
  stages: string[];
  /** 与 dates 等长的逐日阶段/周标签（原表阶段行；无则空串）。 */
  stageLabels?: string[];
  teachers: WinterGridTeacher[];
  /** 学管 → 颜色图例（来自原表 row2/row3 学管色块）。 */
  managers: WinterManagerLegend[];
  /** 原表独立的「小组课」子表（秋季/寒假各一张，可选）。 */
  groupClasses?: WinterGroupClass[];
  /** 常规课表（原表「周一~周日」固定模板列，如秋季表 P~V 列）；无模板列时为空。 */
  weekly?: WinterWeeklyGrid;
}

/** 常规课表：周一~周日 7 列 × 时段行，按老师组织。 */
export interface WinterWeeklyGrid {
  weekdays: string[];
  teachers: WinterGridTeacher[];
  managers: WinterManagerLegend[];
}

/** 原表「小组课」子表的一行：一个班型（如 1-数学-提高）+ 老师 + 时间 + 学生名单。 */
export interface WinterGroupClass {
  /** 年级段（高三/高二/高一/初三…），原表按年级分段。 */
  grade?: string;
  /** 班型名，如 1-数学-提高 / 3-数学基础。 */
  name: string;
  teacher: string;
  /** 上课日期（秋季是 周六/周日，寒假是 1.30-2.19 这样的区间）。 */
  date?: string;
  time?: string;
  room?: string;
  students: string[];
}

export interface WinterScheduleData {
  rows: WinterScheduleRow[];
  fetchedAt: string | null;
  grid: WinterScheduleGrid | null;
}

export interface WinterStageConfig {
  stage: string;
  name: string;
  fileId: string;
  sheetId: number;
  docUrl?: string;
  enabled: boolean;
}

/** 默认阶段配置（env 回退，未建 config 时使用）。每次调用时读取 env，便于测试与运行时覆盖。 */
const DEFAULT_STAGE = 'winter';
function defaultConfigs(): WinterStageConfig[] {
  return [
    {
      stage: DEFAULT_STAGE,
      name: '寒假课表',
      fileId: (process.env.WINTER_FILE_ID || '').trim(),
      sheetId: Number(process.env.WINTER_SHEET_ID || 1),
      docUrl: (process.env.WINTER_DOC_URL || '').trim(),
      enabled: true,
    },
  ];
}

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
  if (/政治/.test(t)) return '政治';
  if (/历史/.test(t)) return '历史';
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
  // 小组课名（1-提高 / 3-数学基础 / 1-物理-提高）不是学生，不进三元组
  if (isGroupClassName(s)) return [];
  return [s];
}

export interface RangeCell {
  cellText?: string;
  rowFrom: number;
  rowTo: number;
  colFrom: number;
  colTo: number;
  /** full 模式下返回的单元格底色（#AARRGGBB）；display 模式无。 */
  cell_background_color?: string;
  /** 是否合并单元格（合并区域由 origin 行/列承载文本）。 */
  isMerge?: boolean;
  originRow?: number;
  originCol?: number;
}

/** 把原表 ARGB 底色（#AARRGGBB）转成 CSS 可用的 #RRGGBB；白底/无底色返回空串。 */
export function toCssColor(raw: string | undefined | null): string {
  const s = String(raw || '')
    .trim()
    .toUpperCase();
  const m = s.match(/^#?(?:FF)?([0-9A-F]{6})$/);
  if (!m) return '';
  const css = '#' + m[1];
  // 纯白底视为「无学管色」，避免整表被涂白
  return css === '#FFFFFF' ? '' : css;
}

/**
 * 从原表表头行（row2/row3 的学管色块）解析「学管 → 颜色」图例。
 * 原表在 row2 col1..5、row3 col4..5 用纯色底写学管名，是学管着色的色源。
 */
export function parseManagerLegend(rangeData: RangeCell[]): WinterManagerLegend[] {
  const out: WinterManagerLegend[] = [];
  const seen = new Set<string>();
  const EXCLUDE =
    /^(学管|辅导学生|老师|时间|在读学生|学生|年级|科目|周[一二三四五六日天]|第[一二三四五六七八九十百]+周|结课|结课学生)$/;
  for (const c of rangeData) {
    if (c.rowFrom > 3 || c.rowTo > 3) continue;
    if (c.colFrom > 13 || c.colTo > 13) continue;
    const name = String(c.cellText || '')
      .replace(/\s+/g, ' ')
      .trim();
    const css = toCssColor(c.cell_background_color);
    if (!name || !css) continue;
    if (EXCLUDE.test(name)) continue;
    if (String(c.cell_background_color || '').toUpperCase() === '#FFFF0000') continue;
    const key = name + '|' + css;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ manager: name, color: String(c.cell_background_color || '').toUpperCase(), css });
  }
  return out;
}

/**
 * 解析「学生明细」表：学管师 → 学生 → 年级/学校。
 * 表里有两段结构：
 *   - 段1：col7 学管师、col9 学生、col11 年级、col12 在读学校
 *   - 段2：col42 学管师、col46 学生、col47 年级
 * 行内可能是一对二「甲+乙」或「甲/乙」，统一拆开。
 */
export function parseDetailStudents(rangeData: RangeCell[]): WinterDetailStudent[] {
  // 按表头行定位列位（兼容寒假两段 7/9/11/12 与 42/46/47/35、秋季一段 6/8/10/11）
  const rows = new Map<number, Map<number, string>>();
  for (const c of rangeData) {
    if (c.rowFrom !== c.rowTo) continue;
    const text = String(c.cellText || '').trim();
    if (!text) continue;
    const row = rows.get(c.rowFrom) ?? new Map<number, string>();
    row.set(c.colFrom, text);
    rows.set(c.rowFrom, row);
  }
  const headerRows = [...rows.keys()]
    .filter((r) => [...(rows.get(r)?.values() ?? [])].some((t) => /^(学管师|学管)$/.test(t)))
    .sort((a, b) => a - b);
  if (headerRows.length === 0) {
    // 没有表头行时回退到旧版两段固定列位（兼容历史数据/旧测试）
    const legacy = [
      { manager: 7, student: 9, grade: 11, school: 12 },
      { manager: 42, student: 46, grade: 47, school: 35 },
    ];
    const out = new Map<string, WinterDetailStudent>();
    for (const b of legacy) {
      for (const [, row] of rows) {
        const studentText = row.get(b.student);
        if (!studentText) continue;
        for (const name of splitCellStudents(studentText)) {
          if (!name || isDetailPlaceholder(name) || isNumericName(name)) continue;
          const prev = out.get(name);
          out.set(name, {
            name,
            manager: row.get(b.manager) || prev?.manager,
            grade: row.get(b.grade) || prev?.grade,
            school: row.get(b.school) || prev?.school,
          });
        }
      }
    }
    return [...out.values()];
  }
  const findCol = (row: Map<number, string>, from: number, to: number, test: (t: string) => boolean): number => {
    let hit = -1;
    for (const [col, text] of row) {
      if (col >= from && col <= to && test(text) && (hit < 0 || col < hit)) hit = col;
    }
    return hit;
  };
  const blocks: Array<{
    manager: number;
    student: number;
    grade: number;
    school: number;
    system: number;
    rowFrom: number;
    rowTo: number;
  }> = [];
  for (let i = 0; i < headerRows.length; i++) {
    const headerRow = headerRows[i];
    const nextHeaderRow = headerRows[i + 1] ?? Number.POSITIVE_INFINITY;
    const header = rows.get(headerRow)!;
    const managerCols = [...header.entries()]
      .filter(([, t]) => /^(学管师|学管)$/.test(t))
      .map(([col]) => col)
      .sort((a, b) => a - b);
    for (let k = 0; k < managerCols.length; k++) {
      const manager = managerCols[k];
      const upper = k + 1 < managerCols.length ? managerCols[k + 1] - 1 : Number.MAX_SAFE_INTEGER;
      const student = findCol(header, manager + 1, upper, (t) => t === '学生');
      if (student < 0) continue;
      const grade = findCol(header, student + 1, upper, (t) => t === '年级');
      const school = findCol(header, student + 1, upper, (t) => t === '在读学校');
      const system = findCol(header, student + 1, upper, (t) => t === '学校系统名称');
      blocks.push({ manager, student, grade, school, system, rowFrom: headerRow + 1, rowTo: nextHeaderRow - 1 });
    }
  }
  const out = new Map<string, WinterDetailStudent>();
  for (const b of blocks) {
    for (const [r, row] of rows) {
      if (r < b.rowFrom || r > b.rowTo) continue;
      const studentText = row.get(b.student);
      if (!studentText) continue;
      const managerText = row.get(b.manager) || '';
      const gradeText = b.grade >= 0 ? row.get(b.grade) || '' : '';
      const schoolText = (b.school >= 0 ? row.get(b.school) : '') || (b.system >= 0 ? row.get(b.system) : '') || '';
      const names = splitCellStudents(studentText);
      for (const name of names) {
        if (!name || isDetailPlaceholder(name) || isNumericName(name)) continue;
        const prev = out.get(name);
        out.set(name, {
          name,
          manager: managerText || prev?.manager,
          grade: gradeText || prev?.grade,
          school: schoolText || prev?.school,
        });
      }
    }
  }
  return [...out.values()];
}

/** 纯数字（如学号/班级号）不是学生名。 */
function isNumericName(text: string): boolean {
  return /^[0-9]+$/.test(text.trim());
}

/** 学生明细表里的占位/表头文本（表头词、1-基础 这类班型、刷题营）。 */
function isDetailPlaceholder(text: string): boolean {
  const s = text.trim();
  if (isClassPlaceholder(s)) return true;
  if (/^(学管师|学生|年级|在读学校|学生ID|学管师工号)$/.test(s)) return true;
  if (/^[0-9]+-[\u4e00-\u9fa5]+$/.test(s)) return true;
  if (/^(刷题营|自习|答疑|晚辅)$/.test(s)) return true;
  return false;
}

const TIME_SLOT_RE = /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/;
const DATE_HEADER_RE = /^\d{1,2}\/\d{1,2}$/;

/** 归一老师名：去掉换行与多余空白。 */
function normalizeTeacherName(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 拆分老师单元格：原表是「数学\n罗锋\n(科组长)」或「理综\n胡冠华\n(职能)」。
 * 返回科组（第一行）、纯姓名（第二行，去掉职能/科组长/工号后缀）、其余信息（职能/工号等）。
 */
export function splitTeacherCell(raw: string): { group: string; name: string; extra: string[] } {
  const lines = String(raw || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (lines.length === 0) return { group: '', name: '', extra: [] };
  // 单行：可能是「数学 罗老师」（空格分隔的科组 + 姓名），或只有姓名
  if (lines.length === 1) {
    const single = normalizeTeacherName(lines[0]);
    const parts = single.split(' ');
    if (parts.length >= 2 && /^[\u4e00-\u9fa5]{2,4}$/.test(parts[1])) {
      return { group: parts[0], name: parts[1], extra: parts.slice(2) };
    }
    return { group: '', name: single, extra: [] };
  }
  const group = normalizeTeacherName(lines[0]);
  // 姓名取第二行；括号内是职能（科组长/职能），工号形如 X12345 归入 extra
  let name = '';
  const extra: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const isRole = /^[（(].*[)）]$/.test(line);
    const isCode = /^[A-Za-z]?\d{2,}$/.test(line);
    if (isRole || isCode) {
      extra.push(line);
      continue;
    }
    if (!name) name = normalizeTeacherName(line);
    else extra.push(line);
  }
  if (!name) name = normalizeTeacherName(lines[1] || '');
  return { group, name, extra };
}

/** 课表版式：从原表表头自动识别出的行列位（寒假 / 春秋季两套结构）。 */
export interface ScheduleLayout {
  /** 日期表头所在行（含 8/31 这类 M/D 文本）。 */
  dateRow: number;
  /** 日期列（col 号，按原表顺序）。 */
  dateCols: number[];
  /** 星期/节日行（日期行上一行）。 */
  weekdayRow: number;
  /** 阶段/周标签行（星期行上一行）。 */
  stageRow: number;
  /** 老师列。 */
  teacherCol: number;
  /** 可教科目/班型列。 */
  subjectCol: number;
  /** 时段列（可多个：寒假「时间」/ 秋季「周中时间」「周末时间」）。 */
  timeCols: number[];
  /** 老师块起始行。 */
  startRow: number;
  /** 左侧学生名单列（姓名列；年级列 = 姓名列 + 1）。 */
  rosterCols: number[];
  /** 表头行（含 老师/时间 列）。 */
  headerRow: number;
  /** 常规课表模板列（原表「周一~周日」固定列，不在日期轴内；秋季表 P~V 列）。 */
  weekdayCols: number[];
}

/** 从原表网格识别课表版式；识别不出日期表头时返回 null。 */
export function detectScheduleLayout(grid: string[][]): ScheduleLayout | null {
  const norm = (v: unknown): string => normalizeTeacherName(String(v || ''));
  let headerRow = -1;
  let teacherCol = -1;
  let subjectCol = -1;
  const timeCols: number[] = [];
  for (let r = 0; r < Math.min(grid.length, 12); r++) {
    const row = grid[r] || [];
    for (let c = 0; c < row.length; c++) {
      const v = norm(row[c]).replace(/\s+/g, '');
      if (!v) continue;
      if (v === '老师' && teacherCol < 0) teacherCol = c;
      if ((v === '可教科目' || v === '可教' || v === '科目') && subjectCol < 0) subjectCol = c;
      if ((v === '时间' || v === '周中时间' || v === '周末时间') && !timeCols.includes(c)) timeCols.push(c);
    }
    if (teacherCol >= 0 && timeCols.length > 0) {
      headerRow = r;
      break;
    }
  }
  if (headerRow < 0) return null;
  // 日期表头行：表头行及其下一行里出现 M/D 文本的行（秋季表头与日期同行，寒假在下一行）
  let dateRow = -1;
  for (let r = headerRow; r <= Math.min(grid.length - 1, headerRow + 2); r++) {
    const row = grid[r] || [];
    let count = 0;
    for (const cell of row) {
      if (DATE_HEADER_RE.test(norm(cell))) count++;
    }
    if (count >= 3) {
      dateRow = r;
      break;
    }
  }
  if (dateRow < 0) return null;
  const dateCols: number[] = [];
  const dateRowCells = grid[dateRow] || [];
  for (let c = 0; c < dateRowCells.length; c++) {
    if (DATE_HEADER_RE.test(norm(dateRowCells[c]))) dateCols.push(c);
  }
  if (dateCols.length === 0) return null;
  // 左侧名单列：老师列之前、表头文本为「在读学生/学生」的列
  const rosterCols: number[] = [];
  for (let c = 0; c < teacherCol; c++) {
    const row = grid[headerRow] || [];
    const v = norm(row[c]).replace(/\s+/g, '');
    if (/^(在读学生|学生|辅导学生|春季学生|周中在读学生)$/.test(v)) {
      if (!rosterCols.includes(c)) rosterCols.push(c);
    }
  }
  if (rosterCols.length === 0) {
    for (let c = 0; c + 1 < teacherCol; c += 2) rosterCols.push(c);
  }
  // 常规课表模板列：表头行里的「周一~周日」且不属于日期轴（秋季表 P~V 列）
  const weekdayCols: number[] = [];
  const headerCells = grid[headerRow] || [];
  for (let c = 0; c < headerCells.length; c++) {
    const v = norm(headerCells[c]).replace(/\s+/g, '');
    if (/^周[一二三四五六日天]$/.test(v) && !dateCols.includes(c)) weekdayCols.push(c);
  }
  return {
    dateRow,
    dateCols,
    weekdayRow: dateRow - 1,
    stageRow: dateRow - 2,
    teacherCol,
    subjectCol: subjectCol >= 0 ? subjectCol : teacherCol + 1,
    timeCols,
    startRow: Math.max(dateRow, headerRow) + 1,
    rosterCols,
    headerRow,
    weekdayCols,
  };
}

/** 班级占位名（如 三-数学-基础 / 1-物理-提高），不是学生。 */
function isClassPlaceholder(text: string): boolean {
  return /^[一二三四五六七八九十0-9]+-[\u4e00-\u9fa5]+-/.test(text);
}

/**
 * 小组课命名：原表用 1-提高 / 2-基础 这类写法，
 * 以及带科目的 1-物理-提高 / 3-数学基础（小组课表里的写法）。
 */
export function isGroupClassName(text: string): boolean {
  const s = String(text || '').trim();
  return /^[一二三四五六七八九十0-9]+-(?:[\u4e00-\u9fa5]+-)?[\u4e00-\u9fa5]*(基础|提高)$/.test(s);
}

/**
 * 按原表结构解析课表：日期轴 + 老师块（时段 × 日期 → 学生）。
 * 结构来自实际表格：
 *   - row3 阶段标签（小初期末考 / A段 / 新年快乐 / C段 …）
 *   - row4 星期与农历节日，row5 日期（1/18 … 2/23）
 *   - row6 起每位老师占若干行，col10 老师、col11 可教科目/班型、col12 时段、col13+ 日期列
 * 解析失败（无日期表头）返回空 teachers，不影响三元组解析。
 */
export interface WinterGridExtras {
  /** 与 grid 同尺寸的底色（#RRGGBB，无则空串）。 */
  colors?: string[][];
  /** 学管 → 颜色图例。 */
  managers?: WinterManagerLegend[];
  /** 学生名 → 明细（学管/年级/学校），来自学生明细表。 */
  details?: Map<string, WinterDetailStudent>;
}

export function parseWinterScheduleGrid(grid: string[][], extras: WinterGridExtras = {}): WinterScheduleGrid {
  const layout = detectScheduleLayout(grid);
  if (!layout) {
    return { dates: [], weekdays: [], holidays: [], stages: [], teachers: [], managers: extras.managers ?? [] };
  }
  const { dateCols, dateRow, teacherCol, subjectCol, timeCols, weekdayRow, stageRow, startRow, rosterCols } = layout;
  const { weekdayCols, headerRow } = layout;
  const dates: string[] = [];
  const headerCells = grid[dateRow] || [];
  for (const c of dateCols) dates.push(String(headerCells[c] || '').trim());
  const weekdayRowCells = grid[weekdayRow] || [];
  const weekdays: string[] = [];
  const holidays: string[] = [];
  for (const c of dateCols) {
    const w = String(weekdayRowCells[c] || '').trim();
    weekdays.push(w);
    // 农历节日/节气（非 周一~周日）单独记录，供前端标注
    if (w && !/^周[一二三四五六日天]$/.test(w)) holidays.push(w);
  }
  const stageRowCells = grid[stageRow] || [];
  const stages: string[] = [];
  const stageLabels: string[] = [];
  for (const c of dateCols) {
    const s = String(stageRowCells[c] || '').trim();
    stageLabels.push(s);
    if (s && stages[stages.length - 1] !== s) stages.push(s);
  }
  const HEADER_TEXTS = new Set(['老师', '时间', '在读学生', '春季学生', '年级']);

  // 连续行按老师名分组（col10 合并单元格展开后同一老师连续出现）
  const blocks: Array<{ teacher: string; rowFrom: number; rowTo: number }> = [];
  for (let r = startRow; r < grid.length; r++) {
    const row = grid[r] || [];
    const teacher = normalizeTeacherName(String(row[teacherCol] || ''));
    if (!teacher || HEADER_TEXTS.has(teacher)) continue;
    const last = blocks[blocks.length - 1];
    if (last && last.teacher === teacher && r === last.rowTo + 1) {
      last.rowTo = r;
    } else {
      blocks.push({ teacher, rowFrom: r, rowTo: r });
    }
  }

  // 同名老师可能分多块（跨页/跨段），合并
  const byTeacher = new Map<string, { teacher: string; rows: number[] }>();
  for (const b of blocks) {
    const entry = byTeacher.get(b.teacher) ?? { teacher: b.teacher, rows: [] };
    for (let r = b.rowFrom; r <= b.rowTo; r++) entry.rows.push(r);
    byTeacher.set(b.teacher, entry);
  }

  const teachers: WinterGridTeacher[] = [];
  const weeklyTeachers: WinterGridTeacher[] = [];
  const managerColor = new Map<string, string>();
  for (const m of extras.managers ?? []) managerColor.set(m.manager, m.css);
  const details = extras.details ?? new Map<string, WinterDetailStudent>();
  // 取一组列在某一行的格子文本与学管颜色
  const buildCells = (row: string[], r: number, cols: number[]): { cells: string[]; cellColors: string[] } => {
    const cells: string[] = [];
    const cellColors: string[] = [];
    for (const c of cols) {
      const text = String(row[c] || '')
        .replace(/\n/g, ' ')
        .trim();
      cells.push(text);
      let color = '';
      if (text) {
        for (const name of splitCellStudents(text)) {
          const mgr = details.get(name)?.manager;
          const css = mgr ? managerColor.get(mgr) : '';
          if (css) {
            color = css;
            break;
          }
        }
        if (!color) color = extras.colors?.[r]?.[c] || '';
      }
      cellColors.push(color);
    }
    return { cells, cellColors };
  };
  // 汇总一批格子里的学生（去重、累计排课次数），返回有课格子数
  const accumulate = (
    cells: string[],
    map: Map<string, WinterGridStudent>,
    lookup: (name: string) => { school?: string; grade: string; gradeRaw?: string },
  ): number => {
    let count = 0;
    for (const text of cells) {
      if (!text) continue;
      count += 1;
      for (const name of splitCellStudents(text)) {
        if (!name) continue;
        if (!map.has(name)) {
          if (isNonStudentCell(name)) continue;
          const g = lookup(name);
          const detail = details.get(name);
          const manager = detail?.manager || '';
          map.set(name, {
            name,
            isGroup: isGroupClassName(name) || undefined,
            school: g.school || detail?.school || undefined,
            grade: g.grade || detail?.grade || '',
            gradeRaw: g.gradeRaw,
            manager: manager || undefined,
            managerColor: manager ? managerColor.get(manager) : undefined,
            sessions: 0,
          });
        }
        const st = map.get(name);
        if (st) st.sessions = (st.sessions ?? 0) + 1;
      }
    }
    return count;
  };
  // 全局 学生名 → 学校简称/年级 映射（来自所有老师块左侧名单，用于补全右侧格子里的学生）
  const globalGrade = new Map<string, { school: string; grade: string; gradeRaw: string }>();
  for (const entry of byTeacher.values()) {
    for (const r of entry.rows) {
      const row = grid[r] || [];
      for (const c of rosterCols) {
        const raw = String(row[c] || '').trim();
        if (!raw) continue;
        const gradeRaw = String(row[c + 1] || '').trim();
        for (const name of splitCellStudents(raw)) {
          if (!name || isClassPlaceholder(name) || HEADER_TEXTS.has(name.replace(/\n/g, ''))) continue;
          if (globalGrade.has(name)) continue;
          const parsed = parseGradeText(gradeRaw);
          globalGrade.set(name, { school: parsed.school, grade: parsed.grade, gradeRaw });
        }
      }
    }
  }
  for (const entry of byTeacher.values()) {
    const mainCounts: Record<string, number> = {};
    for (const r of entry.rows) {
      const subj = subjectOf(String((grid[r] || [])[subjectCol] || ''));
      if (subj) mainCounts[subj] = (mainCounts[subj] || 0) + 1;
    }
    const top = Object.entries(mainCounts).sort((a, b) => b[1] - a[1])[0];
    const split = splitTeacherCell(entry.teacher);
    // 科组取老师列第一行；主科取众数，缺省回退科组名/姓名首段
    const group = split.group || normalizeTeacherName(entry.teacher).split(' ')[0] || '';
    const subject = top ? top[0] : group;

    const slots: WinterGridSlot[] = [];
    // 左侧名单（本老师块）：姓名 → 学校简称/年级
    const localGrade = new Map<string, { school: string; grade: string; gradeRaw: string }>();
    for (const r of entry.rows) {
      const row = grid[r] || [];
      for (const c of rosterCols) {
        const raw = String(row[c] || '').trim();
        if (!raw) continue;
        const gradeRaw = String(row[c + 1] || '').trim();
        for (const name of splitCellStudents(raw)) {
          if (!name || isClassPlaceholder(name) || HEADER_TEXTS.has(name.replace(/\n/g, ''))) continue;
          if (localGrade.has(name)) continue;
          const parsed = parseGradeText(gradeRaw);
          localGrade.set(name, { school: parsed.school, grade: parsed.grade, gradeRaw });
        }
      }
    }
    // 右侧有课格子汇总：姓名去重（按出现顺序）
    const studentMap = new Map<string, WinterGridStudent>();
    const weeklyStudentMap = new Map<string, WinterGridStudent>();
    let sessions = 0;
    let weeklySessions = 0;
    const weeklySlots: WinterGridSlot[] = [];
    const lookup = (name: string): { school?: string; grade: string; gradeRaw?: string } =>
      localGrade.get(name) ?? globalGrade.get(name) ?? { school: '', grade: '', gradeRaw: '' };
    for (const r of entry.rows) {
      const row = grid[r] || [];
      const rawTimes = timeCols.map((c) => normalizeTeacherName(String(row[c] || '')));
      const time = rawTimes.find((t) => TIME_SLOT_RE.test(t)) || '';
      const otherTimes = rawTimes.filter((t) => TIME_SLOT_RE.test(t) && t !== time);
      const courseType = String(row[subjectCol] || '')
        .replace(/\n/g, ' ')
        .trim();
      if (!TIME_SLOT_RE.test(time)) continue;
      const { cells, cellColors } = buildCells(row, r, dateCols);
      sessions += accumulate(cells, studentMap, lookup);
      slots.push({ time, weekendTime: otherTimes[0] || undefined, courseType, cells, cellColors });
      if (weekdayCols.length > 0) {
        const w = buildCells(row, r, weekdayCols);
        weeklySessions += accumulate(w.cells, weeklyStudentMap, lookup);
        weeklySlots.push({
          time,
          weekendTime: otherTimes[0] || undefined,
          courseType,
          cells: w.cells,
          cellColors: w.cellColors,
        });
      }
    }
    if (slots.length === 0) continue;
    const teacherName = split.name || entry.teacher;
    teachers.push({
      teacher: teacherName,
      group,
      subject,
      slots,
      students: [...studentMap.values()],
      sessions,
    });
    if (weekdayCols.length > 0 && weeklySlots.length > 0) {
      weeklyTeachers.push({
        teacher: teacherName,
        group,
        subject,
        slots: weeklySlots,
        students: [...weeklyStudentMap.values()],
        sessions: weeklySessions,
      });
    }
  }
  teachers.sort(
    (a, b) => (a.group || '').localeCompare(b.group || '', 'zh') || a.teacher.localeCompare(b.teacher, 'zh'),
  );
  weeklyTeachers.sort(
    (a, b) => (a.group || '').localeCompare(b.group || '', 'zh') || a.teacher.localeCompare(b.teacher, 'zh'),
  );
  const weeklyWeekdays = weekdayCols.map((c) => normalizeTeacherName(String((grid[headerRow] || [])[c] || '')));
  return {
    dates,
    weekdays,
    holidays,
    stages,
    stageLabels,
    teachers,
    managers: extras.managers ?? [],
    weekly:
      weekdayCols.length > 0
        ? { weekdays: weeklyWeekdays, teachers: weeklyTeachers, managers: extras.managers ?? [] }
        : undefined,
  };
}

/**
 * 解析原表独立的「小组课」子表（秋季 sheetId 23 / 寒假 sheetId 20）。
 * 结构：按年级分段（高三/高二/高一/初三…），每段一个表头行（科目|老师|上课日期|上课时间|课室|学生1..6），
 * 数据行第 0 列是班型名（如 1-数学-提高 / 3-数学基础），第 1 列老师，第 2 列上课日期，第 3 列上课时间，第 4 列课室，第 5 列起学生。
 */
export function parseGroupClassGrid(grid: string[][]): WinterGroupClass[] {
  const out: WinterGroupClass[] = [];
  let grade = '';
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] || [];
    const cells = row.map((v) =>
      String(v ?? '')
        .replace(/\n/g, ' ')
        .trim(),
    );
    if (cells[0] === '科目') continue;
    const nonEmpty = cells.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    if (nonEmpty.length === 1 && /^(高[一二三]|初[一二三]|[一二三四五六]年级)$/.test(cells[0])) {
      grade = cells[0];
      continue;
    }
    if (!cells[0] || !/^[0-9一二三四五六七八九十]+-/.test(cells[0])) continue;
    if (!cells[1] && !cells[3]) continue;
    const students = cells.slice(5).filter((v) => v && !isNonStudentCell(v));
    out.push({
      grade: grade || undefined,
      name: cells[0],
      teacher: cells[1] || '',
      date: cells[2] || undefined,
      time: cells[3] || undefined,
      room: cells[4] || undefined,
      students,
    });
  }
  return out;
}

/** 从子表列表里找出「小组课」子表（名称含 小组课 且可见非空）。 */
export function pickGroupClassSheet(sheets: KdocsSheetInfo[]): number | undefined {
  const hit = sheets.find((s) => !s.isEmpty && /小组课/.test(s.sheetName) && s.isVisible);
  return hit?.sheetId;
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

/** 与 buildGrid 同尺寸的底色网格（#RRGGBB，无底色为空串）。 */
function buildColorGrid(rangeData: RangeCell[]): string[][] {
  const colors: string[][] = [];
  for (const c of rangeData) {
    const css = toCssColor(c.cell_background_color);
    if (!css) continue;
    for (let r = c.rowFrom; r <= c.rowTo; r++) {
      for (let col = c.colFrom; col <= c.colTo; col++) {
        if (!colors[r]) colors[r] = [];
        colors[r][col] = css;
      }
    }
  }
  return colors;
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
  const layout = detectScheduleLayout(grid);
  // 兜底：识别不出日期轴时（如只含老师块的历史/测试网格）沿用旧版固定列位
  const fallback = { teacherCol: 10, subjectCol: 11, timeCols: [12], rosterCols: [0, 2, 4, 6, 8], startRow: 6 };
  const { teacherCol, subjectCol, rosterCols, startRow } = layout ?? fallback;
  const teacherBlocks: Array<{ teacher: string; rowFrom: number; rowTo: number }> = [];
  const HEADER_TEXTS = new Set(['老师', '时间', '在读学生', '春季学生', '年级']);
  for (let r = startRow; r < grid.length; r++) {
    const row = grid[r] || [];
    const text = normalizeTeacherName(String(row[teacherCol] || ''));
    if (!text || HEADER_TEXTS.has(text) || isNumericName(text)) continue;
    const last = teacherBlocks[teacherBlocks.length - 1];
    if (last && last.teacher === text && r === last.rowTo + 1) {
      last.rowTo = r;
    } else if (last && !last.teacher && r === last.rowTo + 1) {
      last.teacher = text;
      last.rowTo = r;
    } else {
      teacherBlocks.push({ teacher: text, rowFrom: r, rowTo: r });
    }
  }

  // 主科众数
  const mainCounts: Record<string, Record<string, number>> = {};
  for (const b of teacherBlocks) {
    for (let r = b.rowFrom; r <= b.rowTo; r++) {
      const subj = subjectOf(String((grid[r] || [])[subjectCol] || ''));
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
      const col11 = String(row[subjectCol] || '').replace(/\n/g, ' ');
      let subj = subjectOf(col11);
      if (!subj) {
        if (/数学组/.test(col11)) subj = '数学';
        else if (/英语组/.test(col11)) subj = '英语';
        else subj = teacherMain[b.teacher] || '';
      }
      if (!subj) continue;
      for (const col of rosterCols) {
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
export async function fetchGrid(
  fileId: string,
  sheetId: number,
  responseMode: 'display' | 'full' = 'display',
  range?: { rowFrom: number; rowTo: number; colFrom: number; colTo: number },
): Promise<RangeCell[]> {
  const r = range ?? { rowFrom: 0, rowTo: 322, colFrom: 0, colTo: 63 };
  const params = JSON.stringify({
    file_id: fileId,
    worksheet_id: sheetId,
    range: r,
    response_mode: responseMode,
  });
  const cli = resolveKdocsCli();
  let stdout: string;
  try {
    const result = await execFileAsync(cli, ['sheet', 'get-range-data', params], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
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
  // 空选区（数据区之外的行）会返回 {result:'ok', detail:{rangeData:null}}，按空数组处理
  if (payload.result === 'ok' && payload.detail && payload.detail.rangeData == null) return [];
  if (payload.result !== 'ok' || !payload.detail?.rangeData) {
    throw new Error('kdocs-cli 读取失败：' + text.slice(0, 200));
  }
  return payload.detail.rangeData;
}

/** kdocs-cli 单次读取上限（格数）。 */
const KDOCS_MAX_CELLS_PER_READ = 50000;

/** 子表信息（get-sheets-info）。 */
export interface KdocsSheetInfo {
  sheetId: number;
  sheetName: string;
  isVisible: boolean;
  isEmpty: boolean;
  isSchedule?: boolean;
}

/** 读文档全部子表列表（用于配置时选择课表子表）。 */
export async function fetchSheets(fileId: string): Promise<KdocsSheetInfo[]> {
  const cli = resolveKdocsCli();
  let stdout: string;
  try {
    const result = await execFileAsync(cli, ['sheet', 'get-sheets-info', JSON.stringify({ file_id: fileId })], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
    stdout = result.stdout;
  } catch (err) {
    throw new Error(explainKdocsCliFailure(err));
  }
  const text = stdout.trim();
  if (!text) throw new Error('kdocs-cli 返回空输出');
  let payload: { detail?: { sheetsInfo?: Array<Record<string, unknown>> } };
  try {
    payload = JSON.parse(text) as { detail?: { sheetsInfo?: Array<Record<string, unknown>> } };
  } catch {
    throw new Error('kdocs-cli 输出不是合法 JSON');
  }
  const list = payload.detail?.sheetsInfo ?? [];
  if (list.length === 0) throw new Error('文档没有可用的子表');
  return list.map((s) => {
    const sheetName = String(s.sheetName ?? '');
    return {
      sheetId: Number(s.sheetId),
      sheetName,
      isVisible: s.isVisible !== false,
      isEmpty: s.isEmpty === true,
      isSchedule: /课表/.test(sheetName),
    };
  });
}

/**
 * 自动识别课表子表：优先名称含「课表」的可见非空子表，其次任何含课表名的，
 * 再其次第一个可见非空子表。识别不到返回 undefined。
 */
export function pickScheduleSheet(sheets: KdocsSheetInfo[]): number | undefined {
  const usable = sheets.filter((s) => !s.isEmpty);
  const byName = usable.find((s) => s.isSchedule && s.isVisible);
  if (byName) return byName.sheetId;
  const anyName = usable.find((s) => s.isSchedule);
  if (anyName) return anyName.sheetId;
  const visible = usable.find((s) => s.isVisible);
  return visible?.sheetId;
}

/** 读工作表实际范围（get-sheets-info）。 */
export async function fetchSheetBounds(
  fileId: string,
  sheetId: number,
): Promise<{ rowFrom: number; rowTo: number; colFrom: number; colTo: number }> {
  const cli = resolveKdocsCli();
  let stdout: string;
  try {
    const result = await execFileAsync(cli, ['sheet', 'get-sheets-info', JSON.stringify({ file_id: fileId })], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
    stdout = result.stdout;
  } catch (err) {
    throw new Error(explainKdocsCliFailure(err));
  }
  const text = stdout.trim();
  if (!text) throw new Error('kdocs-cli 返回空输出');
  let payload: { detail?: { sheetsInfo?: Array<Record<string, unknown>> } };
  try {
    payload = JSON.parse(text) as { detail?: { sheetsInfo?: Array<Record<string, unknown>> } };
  } catch {
    throw new Error('kdocs-cli 输出不是合法 JSON');
  }
  const info = (payload.detail?.sheetsInfo ?? []).find((s) => Number(s.sheetId) === sheetId);
  if (!info) throw new Error('未找到工作表：' + sheetId);
  const n = (k: string): number => {
    const v = Number(info[k]);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  };
  return { rowFrom: n('rowFrom'), rowTo: n('rowTo'), colFrom: n('colFrom'), colTo: n('colTo') };
}

/** 按格数上限分块读取整张工作表并合并（合并单元格跨块时会重复返回，由 buildGrid 展开）。 */
export async function fetchGridChunked(
  fileId: string,
  sheetId: number,
  responseMode: 'display' | 'full' = 'display',
): Promise<RangeCell[]> {
  let bounds: { rowFrom: number; rowTo: number; colFrom: number; colTo: number };
  try {
    bounds = await fetchSheetBounds(fileId, sheetId);
  } catch {
    bounds = { rowFrom: 0, rowTo: 322, colFrom: 0, colTo: 63 };
  }
  const cols = bounds.colTo - bounds.colFrom + 1;
  const rowsPerChunk = Math.max(1, Math.floor(KDOCS_MAX_CELLS_PER_READ / Math.max(1, cols)) - 1);
  const all: RangeCell[] = [];
  for (let row = bounds.rowFrom; row <= bounds.rowTo; row += rowsPerChunk) {
    const rowTo = Math.min(bounds.rowTo, row + rowsPerChunk - 1);
    const cells = await fetchGrid(fileId, sheetId, responseMode, {
      rowFrom: row,
      rowTo,
      colFrom: bounds.colFrom,
      colTo: bounds.colTo,
    });
    all.push(...cells);
  }
  return all;
}

/**
 * 用文档链接（https://www.kdocs.cn/l/xxxx）反查金山文档 file_id。
 * kdocs-cli 的 drive get-file-info 支持传 url，返回的 id 即 file_id。
 */
export async function resolveFileIdFromUrl(docUrl: string, candidates?: string[]): Promise<string> {
  const url = String(docUrl || '').trim();
  if (!url) throw new Error('文档链接为空');
  const cli = resolveKdocsCli(candidates);
  let stdout: string;
  try {
    const result = await execFileAsync(cli, ['drive', 'get-file-info', JSON.stringify({ url })], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
    stdout = result.stdout;
  } catch (err) {
    throw new Error(explainKdocsCliFailure(err));
  }
  const text = stdout.trim();
  if (!text) throw new Error('kdocs-cli 返回空输出');
  let payload: { id?: string; file_id?: string; name?: string };
  try {
    payload = JSON.parse(text) as { id?: string; file_id?: string; name?: string };
  } catch {
    throw new Error('kdocs-cli 输出不是合法 JSON');
  }
  const id = payload.id || payload.file_id;
  if (!id) throw new Error('未能从文档链接解析 file_id：' + text.slice(0, 200));
  return id;
}

/** 读「学生明细」表（worksheet 15）的学管师/学生/年级/学校列；读不到返回空数组（不阻塞课表同步）。 */
async function fetchDetailStudents(fileId: string): Promise<RangeCell[]> {
  try {
    return await fetchGridChunked(fileId, 15, 'display');
  } catch (err) {
    log.warn({ err: (err as Error).message }, '学生明细表读取失败，课表仍按原表渲染');
    return [];
  }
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

/** 写原表结构网格快照（整阶段替换）。 */
function writeWinterGrid(userId: number, stage: string, scheduleGrid: WinterScheduleGrid, fetchedAt: string): void {
  if (scheduleGrid.teachers.length === 0) return;
  renewalDb
    .prepare(
      `INSERT INTO winter_schedule_grid (owner_id, stage, payload, fetched_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, stage) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`,
    )
    .run(userId, stage, JSON.stringify(scheduleGrid), fetchedAt);
}

/** 读原表结构网格快照（无则 null）。 */
function readWinterGrid(userId: number, stage?: string): WinterScheduleGrid | null {
  const row = stage
    ? (renewalDb
        .prepare('SELECT payload FROM winter_schedule_grid WHERE owner_id = ? AND stage = ?')
        .get(userId, stage) as { payload: string } | undefined)
    : (renewalDb
        .prepare('SELECT payload FROM winter_schedule_grid WHERE owner_id = ? ORDER BY fetched_at DESC LIMIT 1')
        .get(userId) as { payload: string } | undefined);
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as WinterScheduleGrid;
  } catch {
    return null;
  }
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
  if (rows.length === 0) return defaultConfigs().map((c) => ({ ...c }));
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
    // fileId 可留空：只要填了文档链接，同步时会自动解析 file_id；两者都空才报错。
    if (!c.fileId && !c.docUrl?.trim())
      throw new Error(c.stage + ' 的 file_id 不能为空（可填文档链接，同步时自动解析）');
    // sheetId 为 0 或留空表示「自动识别课表子表」
    if (c.sheetId != null && (!Number.isInteger(c.sheetId) || c.sheetId < 0))
      throw new Error(c.stage + ' 的 sheet_id 必须为非负整数（0 表示自动识别）');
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
  const def = defaultConfigs().find((c) => c.stage === stage);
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
      let fileId = config.fileId;
      if (!fileId && config.docUrl) {
        fileId = await resolveFileIdFromUrl(config.docUrl);
      }
      if (!fileId) {
        throw new Error(
          '阶段「' +
            config.name +
            '」未配置金山文档 fileId：请在页面「管理配置」里填文档链接或 file_id（.env 的 WINTER_FILE_ID 仅用于默认寒假阶段）',
        );
      }
      // sheetId 未显式配置（或不是合法正整数）时自动识别课表子表
      let sheetId = config.sheetId;
      let allSheets: KdocsSheetInfo[] | null = null;
      if (!Number.isInteger(sheetId) || sheetId < 1) {
        const sheets = await fetchSheets(fileId);
        allSheets = sheets;
        const picked = pickScheduleSheet(sheets);
        if (picked == null) throw new Error('文档中未找到可用的课表子表，请在「管理配置」里手动选择子表');
        sheetId = picked;
        // 记住自动识别的子表 id，后续同步无需再次查询子表列表
        try {
          renewalDb
            .prepare(
              "UPDATE winter_schedule_config SET sheet_id = ?, updated_at = datetime('now', '+8 hours') WHERE owner_id = ? AND stage = ?",
            )
            .run(sheetId, userId, cfg);
        } catch {
          /* 写回失败不影响本次同步 */
        }
      }
      const rangeData = await fetchGridChunked(fileId, sheetId, 'full');
      const grid = buildGrid(rangeData);
      const rows = parseWinterSchedule(grid);
      const managers = parseManagerLegend(rangeData);
      const detailRange = await fetchDetailStudents(fileId);
      const details = new Map<string, WinterDetailStudent>();
      for (const s of parseDetailStudents(detailRange)) details.set(s.name, s);
      const scheduleGrid = parseWinterScheduleGrid(grid, {
        colors: buildColorGrid(rangeData),
        managers,
        details,
      });
      // 原表若还有独立的「小组课」子表，一并读进来（失败不影响主课表）
      try {
        const sheets = allSheets ?? (await fetchSheets(fileId));
        const groupSheetId = pickGroupClassSheet(sheets);
        if (groupSheetId != null) {
          const groupRange = await fetchGridChunked(fileId, groupSheetId, 'display');
          const groupClasses = parseGroupClassGrid(buildGrid(groupRange));
          if (groupClasses.length > 0) scheduleGrid.groupClasses = groupClasses;
        }
      } catch {
        /* 小组课子表缺失或读取失败时忽略 */
      }
      if (rows.length === 0) {
        const durationMs = Date.now() - startedAt;
        const message = config.name + '解析出 0 条排课记录，请检查文档结构与列位置';
        log.warn({ userId, message }, config.name + '同步失败');
        return emptyResult('empty', message, durationMs);
      }
      const fetchedAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
      writeWinterSchedule(userId, cfg, rows, fetchedAt, fileId);
      writeWinterGrid(userId, cfg, scheduleGrid, fetchedAt);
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
export function getWinterSchedule(userId: number, stage?: string): WinterScheduleData {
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
    grid: readWinterGrid(userId, stage),
  };
}

/** 返回全部已配置阶段（含 default 兜底）。 */
export function getWinterStages(userId: number): { stage: string; name: string; enabled: boolean }[] {
  return getWinterConfigs(userId).map((c) => ({ stage: c.stage, name: c.name, enabled: c.enabled }));
}
