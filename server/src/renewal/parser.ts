import ExcelJS from 'exceljs';

/**
 * 续费统计表解析器。
 *
 * 数据源：用户 Excel 里已做好的「小榄龙山学习中心 2026年秋寒个性化学生续费统计.xlsx」，
 * 16 个 sheet 合一个 workbook，既含原始数据也含用户做好的汇总表。
 *
 * 核心设计决策：**不重算业务指标**（用户 Excel 里已用公式/判定调通），
 * 而是直接读用户做好的汇总 sheet（教师统计表系列 / 学管业绩统计表 / 续生率明细）。
 *
 * 唯一需要"复刻"的是 Excel 条件格式算出的**学生网格颜色**：
 * openpyxl/exceljs 都读不到条件格式的计算结果，必须在 TS 里按同样的判定链重算，
 * 把每个学生的状态存库（见 resolveStudentStatus）。
 */

/** 学生网格颜色状态（对应 Excel 条件格式） */
export type GridStatus = 'renewed' | 'prepaid' | 'stopped' | 'closed' | 'grade3' | 'normal';

/** 教师统计表一个 tab 的解析配置 */
interface TabConfig {
  tab: 'incentive' | 'stage' | 'mentor' | 'hours';
  sheet: string;
  headerRow: number;
  dataStartRow: number;
  gridStartCol: number; // 学生网格「学生1」所在列
  /** 输出字段 → 表头关键词（表头可能含换行，归一化后 includes 匹配） */
  fields: Record<string, string[]>;
  /** tab 特有的拆分列（存进 extra_json） */
  extra: Record<string, string[]>;
}

/** 4 个教师统计表 tab 的列映射配置 */
export const TAB_CONFIGS: TabConfig[] = [
  {
    tab: 'incentive',
    sheet: '教师统计表(激励)',
    headerRow: 3,
    dataStartRow: 5,
    gridStartCol: 15, // O 列
    fields: {
      teacher_name: ['教师'],
      teacher_no: ['工号'],
      subject_group: ['科组'],
      base_count: ['学生基数'],
      prepaid_count: ['预存人数'],
      prepaid_rate: ['整体预存率'],
      renewed_count: ['续科人数'],
      renew_rate: ['系统续科率'],
      incentive_gap: ['激励差额'],
    },
    extra: {},
  },
  {
    tab: 'stage',
    sheet: '教师统计表 (学段)',
    headerRow: 3,
    dataStartRow: 5,
    gridStartCol: 28, // AB 列
    fields: {
      teacher_name: ['教师'],
      teacher_no: ['工号'],
      subject_group: ['科组'],
      base_count: ['学生总数'],
      prepaid_count: ['预存人数'],
      prepaid_rate: ['预存率'],
      renewed_count: ['续生数'],
      renew_rate: ['续生率'],
      incentive_gap: ['80%人数差值'],
    },
    extra: {
      enroll_nongrad: ['在读人数', '非毕业班'],
      enroll_g9: ['在读人数', '初三'],
      enroll_g12: ['在读人数', '高三'],
      prepaid_nongrad: ['预存人数', '非毕业班'],
      prepaid_g9: ['预存人数', '初三'],
      prepaid_g12: ['预存人数', '高三'],
    },
  },
  {
    tab: 'mentor',
    sheet: '教师统计表 (学管) ',
    headerRow: 3,
    dataStartRow: 5,
    gridStartCol: 28,
    fields: {
      teacher_name: ['教师'],
      teacher_no: ['工号'],
      subject_group: ['科组'],
      base_count: ['学生总数'],
      prepaid_count: ['预存人数'],
      prepaid_rate: ['预存率'],
      renewed_count: ['续生数'],
      renew_rate: ['续生率'],
      incentive_gap: ['80%人数差值'],
    },
    extra: {},
  },
  {
    tab: 'hours',
    sheet: '教师统计表(课时)',
    headerRow: 3,
    dataStartRow: 5,
    gridStartCol: 23, // W 列
    fields: {
      teacher_name: ['教师'],
      teacher_no: ['工号'],
      subject_group: ['科组'],
      base_count: ['学生', '总数'],
      prepaid_count: ['预存数'],
      prepaid_rate: ['预存率'],
      renewed_count: ['续生数'],
      renew_rate: ['续生率'],
      incentive_gap: ['80%人数差值'],
    },
    extra: {
      enroll_0_80: ['在读人数', '0-80'],
      enroll_80p: ['在读人数', '80+'],
      prepaid_0_80: ['预存人数', '0-80'],
      prepaid_80p: ['预存人数', '80+'],
    },
  },
];

/** 续生率明细 sheet 的列位置（第 1 行表头） */
const FUNNEL_COLS: Record<string, number> = {
  manager_name: 5, // E 学管师
  student_id: 8, // H 学生编号
  student_name: 9, // I 学生
  grade: 10, // J 年级
  first_enroll_date: 11, // K 首次报读个性化日期
  enroll_days: 12, // L 报读时长
  coef: 13, // M 系数
  type: 14, // N 类型
  course_product: 15, // O 课消产品
  class_last1: 16, // P 上1个月是否有课消
  class_last2: 17, // Q 上2个月是否有课消
  renewed: 18, // R 本月是否续费
};

/** 学管业绩统计表列位置（第 3-4 行两层表头） */
const PERF_COLS: Record<string, number> = {
  manager_name: 1, // A
  renew_1v1: 2,
  renew_1vN: 3,
  renew_small: 4,
  renew_other: 5,
  renew_total: 6,
  newsign_1v1: 7,
  newsign_1vN: 8,
  newsign_small: 9,
  newsign_other: 10,
  newsign_total: 11,
  renewed_count: 12, // L 续生数
  tutored_count: 13, // M 前2月辅导学生数
  renew_rate: 14, // N 续生率
  task_amount: 15, // O 任务（现金流）
  cashflow_total: 16, // P 现金流合计
  completion_rate: 17, // Q 完成率
  actual_students: 18, // R 实际带生数
  per_student: 19, // S 带生单产
  avg_order: 20, // T 均单
  gap_80: 22, // V 80%差额
};

/** 续科率 sheet 列位置（第 1 行表头） */
const XUKE_COLS = { teacher: 6, student: 8, studentId: 9, renewed: 22, prepaid: 27 }; // F/H/I/V/AA

/** 老师学生 sheet 列位置（第 1 行表头） */
const TEACHER_STUDENT_COLS = {
  teacher: 2, // B 老师姓名
  student: 3, // C 学生姓名
  status: 12, // L 学生状态
  prepaid: 15, // O 预存状态
  studentId: 24, // X ID（部分模板的主续费表编号为空，可在此补充）
};

/** 在读学生明细 sheet 列位置（第 1 行表头） */
const STUDENT_DETAIL_COLS = { student: 10, studentId: 11, grade: 12 }; // J/K/L

/** 工作表某行的表头文本，用于指纹识别 */
function headerTexts(ws: ExcelJS.Worksheet, row: number): string[] {
  const texts: string[] = [];
  const last = Math.min(ws.columnCount, 40);
  for (let col = 1; col <= last; col++) {
    const text = normHeader(readCell(ws, row, col));
    if (text) texts.push(text);
  }
  return texts;
}

/**
 * 按「别名 + 表头指纹」定位 sheet。
 *
 * 系统导出与用户手工总表的 sheet 名不同：导出是「续科率(5分钟)-科次明细」，
 * 总表叫「续科率」；个人业绩统计导出后只剩一个「Sheet1」。只按总表名硬匹配，
 * 拿到导出文件就是静默全空 —— rowCount 0、status 照样 committed，台账上看不出异常。
 *
 * 顺序：别名精确 → 别名包含 → 表头指纹（前 6 行逐行试，指纹须同行全部命中）。
 * 认不出返回 null，交给调用方报 missing_sheet：宁可显式报错，不静默交空表。
 */
export function findSheet(
  workbook: ExcelJS.Workbook,
  aliases: readonly string[],
  fingerprints: readonly string[] = [],
): ExcelJS.Worksheet | null {
  const wanted = aliases.map((alias) => normHeader(alias)).filter(Boolean);
  for (const alias of wanted) {
    const exact = workbook.getWorksheet(alias);
    if (exact) return exact;
  }
  const sheets: ExcelJS.Worksheet[] = [];
  workbook.eachSheet((ws) => {
    sheets.push(ws);
  });
  for (const alias of wanted) {
    for (const ws of sheets) {
      if (normHeader(ws.name).includes(alias)) return ws;
    }
  }
  if (fingerprints.length === 0) return null;
  const marks = fingerprints.map((f) => normHeader(f)).filter(Boolean);
  if (marks.length === 0) return null;
  for (const ws of sheets) {
    for (let headerRow = 1; headerRow <= 6; headerRow++) {
      const texts = headerTexts(ws, headerRow);
      if (texts.length === 0) continue;
      // 指纹必须同一行全部命中：半命中多半是数据行或另一张表，不能拿来认人
      if (marks.every((mark) => texts.some((text) => text.includes(mark)))) return ws;
    }
  }
  return null;
}
/** 系统导出与总表里同一张表的 sheet 名可能不同，这里统一登记别名与表头指纹 */
export const SHEET_ALIASES = {
  teacherStudent: { aliases: ['老师学生', '教师学生'], fingerprints: ['学生', '学生状态'] },
  xuke: { aliases: ['续科率', '续科率(5分钟)-科次明细'], fingerprints: ['老师', '学生', '科目', '本月是否续科'] },
  studentDetail: { aliases: ['在读学生明细', '学生明细'], fingerprints: ['学生', '年级'] },
  funnel: { aliases: ['续生率', '续生率-学生明细(实时)'], fingerprints: ['学生', '本月是否续费'] },
  managerStudents: { aliases: ['学管学生'], fingerprints: ['学生姓名', '学管师'] },
  managerPerf: { aliases: ['学管业绩统计表', '学管业绩'], fingerprints: ['学管', '续生数'] },
  depositCoupon: { aliases: ['定金券'], fingerprints: ['建券员工', '金额'] },
  planAllocation: { aliases: ['续费分配'], fingerprints: ['学生', '续个性化金额'] },
  actualPerf: { aliases: ['个人业绩统计', 'Sheet1'], fingerprints: ['业绩人员', '合同类型', '续费合同业绩'] },
  closeEvent: { aliases: ['续结比'], fingerprints: ['学生', '状态'] },
  remainingHours: { aliases: ['在册科次明细'], fingerprints: ['科目', '学生状态'] },
  consumption: { aliases: ['预排课程'], fingerprints: ['上课日期', '老师姓名'] },
} as const;

/** 归一化表头文本：去换行/空格，便于关键词匹配 */
function normHeader(v: unknown): string {
  return v === null || v === undefined ? '' : String(v).replace(/[\s\u3000\n]/g, '');
}

/**
 * 导出表里的占位符：不是数据，是「这一格没填」的另一种写法。
 * 原样入库会让「未知」变成一个学管、「-」变成一次续费时间。
 */
const PLACEHOLDER_TEXTS = new Set(['-', '—', '－', '/', '未知', '空', '无', 'N/A', 'NA', 'n/a']);

function isPlaceholder(value: unknown): boolean {
  return typeof value === 'string' && PLACEHOLDER_TEXTS.has(value.trim());
}

/**
 * 公式整列下拉留下的空壳行：单元格是数字 0（或被当字符串读出的 "0"），不是 ID / 姓名。
 * 导出模板在最后一条数据之后继续向下填充公式，结果会变成一串 0，
 * 原样入库就变成「226 个学生 0」，在染色表里渲染成一屏空方块。
 */
function isZeroToken(value: string | null): boolean {
  if (value === null) return false;
  return /^0+(?:[.．]0+)?$/.test(value.trim());
}

/** 占位符 → null，其余 trim 后原样返回。用于学管/时间/产品这类自由文本列。 */
function textOrNull(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (text === '' || isPlaceholder(text)) return null;
  return text;
}

/**
 * 「一行多学生」的单元格：按逗号拆开、丢占位符、去重后拼回。
 * 定金券的「关联学生/关联学生ID/学生年级」是逗号拼接的多值（唐思彤,唐梓淳,家长(线索),未知(线索)），
 * 原样入库会让前端把整串显示成一个学生名、把「空」当成一个人。
 */
function cleanListText(value: string | null, dropLeadHint = false): string | null {
  if (!value) return null;
  const tokens = String(value)
    .split(/[,，、;；]/)
    .map((t) => t.trim())
    .filter((t) => t !== '' && !isPlaceholder(t) && !(dropLeadHint && t.includes('线索')));
  const unique = Array.from(new Set(tokens));
  return unique.length > 0 ? unique.join(',') : null;
}

/** 公式无缓存结果的标记（对外导出，供质检与排查使用） */
export const FORMULA_NO_CACHE = '\u0000formula_no_cache';

/** 读单元格为 string | number | null（公式取 result，日期格式化） */
export function readCell(ws: ExcelJS.Worksheet, row: number, col: number): string | number | null {
  const cell = ws.getRow(row).getCell(col);
  const val = cell.value;
  if (val === null || val === undefined) return null;
  // Date 必须先于 object 分支判断：否则日期单元格会被当成普通对象，
  // 匹配不到 richText/result/text 后落到 return null，导致所有日期列被读成空。
  if (val instanceof Date) return formatDate(val);
  if (typeof val === 'object') {
    if ('richText' in val) {
      return (val as { richText: { text: string }[] }).richText.map((r) => r.text).join('');
    }
    // ExcelJS 4.4.0 的 FormulaValue.value 用真值判断复制 result，导致数值 0
    // 和空字符串从公开 value 中消失；底层 model 仍保留 Excel 的原始缓存。
    // 优先读公开 value，缺失时回退 model，避免把有效的 0 当成无数据。
    // hasFormula 这里必须一起判：ExcelJS 读 <f> 无 <v> 的单元格时，公开 value 里只剩
    // formula 键，model.result 是 undefined —— 只判 result 会整支跳过，落到末尾 return null，
    // 哨兵根本发不出来。带公式但拿不到 result，才算「无缓存」。
    const hasFormula = Boolean(
      cell.model.formula || (cell.model as { sharedFormula?: string }).sharedFormula || 'formula' in val,
    );
    if ('result' in val || cell.model.result !== undefined || hasFormula) {
      const r = 'result' in val ? (val as { result: unknown }).result : cell.model.result;
      // 公式单元格没有缓存结果（WPS 存盘、程序生成、或从网页粘贴的 xlsx 都不会写 <v>）
      // 不能当成「空值」：空值是一条好的业务事实，无缓存是我们没资格解读这条公式。
      // 返回带标记的哨兵串，导入层据此把该列判为「不可用」而不是「全为否」。
      if (r === null || r === undefined) return FORMULA_NO_CACHE;
      if (r instanceof Date) return formatDate(r);
      if (typeof r === 'object' && 'error' in r) return null;
      if (typeof r === 'string' && r.trim().startsWith('#')) return null;
      return typeof r === 'number' ? r : String(r);
    }
    if ('text' in val && 'hyperlink' in val) return String((val as { text: string }).text);
    return null;
  }
  if (typeof val === 'string') {
    const t = val.trim();
    if (t === '' || t.startsWith('#')) return null; // #DIV/0! #VALUE! 等公式错误当空
    return t;
  }
  if (typeof val === 'number') return val;
  if (typeof val === 'boolean') return val ? 1 : 0;
  return String(val);
}

function toIdentifier(value: string | number | null): string | null {
  // '-' / '未知' / '空' 是导出表的空值写法：当成 ID 会让「未知」成为一个真实学生
  return textOrNull(value);
}

function formatDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 转数字；字符串里的百分号（如 '85.71%'）先剥掉 */
function toNum(v: string | number | null): number | null {
  if (v === null || v === undefined) return null;
  // 公式无缓存哨兵：语义是「不可解读」，绝不是 0。别落到下面 Number('\u0000...') = NaN 的巧合上
  if (v === FORMULA_NO_CACHE) return null;
  if (typeof v === 'number') return v;
  const s = v.trim().replace(/%/g, '').replace(/,/g, '');
  if (s === '' || s === '-' || s === '/') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Excel 比率可能存为 0–1 数值、0–100 数值或带百分号字符串；接口统一输出 0–100。 */
function toRate(v: string | number | null): number | null {
  if (v === null || v === undefined) return null;
  const hasPercent = typeof v === 'string' && v.includes('%');
  const n = toNum(v);
  if (n === null || hasPercent || n === 0) return n;
  return n > 0 && n <= 1 ? n * 100 : n;
}

/** 读取合并单元格的表头文本；从属单元格统一取 master，避免空表头或重复覆盖。 */
function readHeader(ws: ExcelJS.Worksheet, row: number, col: number): string {
  const cell = ws.getRow(row).getCell(col);
  if (!cell.isMerged || cell.master === cell) return normHeader(readCell(ws, row, col));
  const master = cell.master;
  return normHeader(readCell(ws, Number(master.row), Number(master.col)));
}

/** 合并两行表头，例如「在读人数」+「非毕业班」→「在读人数非毕业班」。 */
function buildHeaderMap(ws: ExcelJS.Worksheet, headerRow: number, mergeSubRow = true): Map<string, number> {
  const map = new Map<string, number>();
  for (let col = 1; col <= ws.columnCount; col++) {
    const top = readHeader(ws, headerRow, col);
    // mergeSubRow=false 用于「单行表头 + 第 2 行即数据」的扁平 sheet：
    // 若把第 2 行（数据）并入表头，会把键名污染成「学生学生W1」这类串，
    // 令 findCol('学生') 误中「学生科目」等更短的同含「学生」列。
    const sub = mergeSubRow ? readHeader(ws, headerRow + 1, col) : '';
    const text = top === sub ? top : [top, sub].filter(Boolean).join('');
    // 相同文本保留最左列；精确/包含匹配在 findCol 中再排序。
    if (text && !map.has(text)) map.set(text, col);
  }
  return map;
}

/** 精确匹配优先，其次是总计列，最后取剩余候选中表头最短者，避免误中首个拆分列。 */
function findCol(headerMap: Map<string, number>, keywords: string[]): number | null {
  const words = keywords.map(normHeader).filter(Boolean);
  if (words.length === 0) return null;
  const joined = words.join('');
  const candidates = Array.from(headerMap.entries())
    .filter(([text]) => words.every((word) => text.includes(word)))
    .sort(([aText, aCol], [bText, bCol]) => {
      const aExact = aText === joined ? 0 : 1;
      const bExact = bText === joined ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aTotal = words.length === 1 && /^(总|合计)/.test(aText) ? 0 : 1;
      const bTotal = words.length === 1 && /^(总|合计)/.test(bText) ? 0 : 1;
      if (aTotal !== bTotal) return aTotal - bTotal;
      return aText.length - bText.length || aCol - bCol;
    });
  return candidates[0]?.[1] ?? null;
}

/** 续科率 sheet 的五个关键列 */
export interface XukeColumns {
  teacher: number;
  student: number;
  studentId: number;
  renewed: number;
  prepaid: number;
  /**
   * 同一块内的其余字段列（科目/年级/学管/剩余小时/续费产品…），键是 INDEX_COLS 的 field。
   * 必须和 renewed 同块：左块取科目、右块取续科标记，会把 A 块的学生配到 B 块的续科结果上。
   */
  block: Map<string, number>;
}

/**
 * 续科率 sheet 可能并排摆着两整套 27 列块（左块从 A 起、右块从 AG 起），两块表头同名。
 * 教师统计表的 COUNTIFS 公式读的是右块（AL / BB），而哪个块是本期快照没有固定答案，
 * 所以按数据选：取「本月是否续科」列有效取值（是/否）最多的块，平局取最靠右的那块 ——
 * 否则某次导出只回填了一侧时，会静默读到另一侧的全「否」，紫色直接归零。
 * 嗅不到表头（旧工作簿/测试夹具从第 2 行就写数据）返回 null，调用方回退 XUKE_COLS。
 */
export function resolveXukeColumns(ws: ExcelJS.Worksheet): XukeColumns | null {
  const headerRow = sniffHeaderRow(ws, ['学生', '科目']);
  if (headerRow === 0) return null;
  const renewedCols: number[] = [];
  for (let col = 1; col <= ws.columnCount; col++) {
    if (readHeader(ws, headerRow, col) === '本月是否续科') renewedCols.push(col);
  }
  if (renewedCols.length === 0) return null;

  /** 表头是否属于这个字段（精确名 或 关键词全含） */
  const matchesField = (col: number, name: string, keywords: string[]): boolean => {
    const text = readHeader(ws, headerRow, col);
    if (text === '') return false;
    if (text === normHeader(name)) return true;
    const words = keywords.map(normHeader).filter(Boolean);
    return words.length > 0 && words.every((word) => text.includes(word));
  };

  // 一个块是 27 列宽；超出这个距离说明是另一块的同名列
  const BLOCK_SPAN = 32;
  const nearestField = (target: number, name: string, keywords: string[]): number | null => {
    // 精确同名优先：关键词「剩余小时」同时命中「月初科目剩余小时」(48) 与「剩余小时分段」(49)，
    // 只按距离取最近会把时长读成档位（49 离续科列更近）。
    const exactName = normHeader(name);
    const exact: number[] = [];
    const loose: number[] = [];
    for (let col = 1; col <= ws.columnCount; col++) {
      const text = readHeader(ws, headerRow, col);
      if (text === '') continue;
      if (text === exactName) exact.push(col);
      else if (matchesField(col, name, keywords)) loose.push(col);
    }
    const pool = exact.length > 0 ? exact : loose;
    let best: number | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const col of pool) {
      const dist = Math.abs(col - target);
      if (dist > BLOCK_SPAN || dist >= bestDist) continue;
      best = col;
      bestDist = dist;
    }
    return best;
  };

  let chosen: XukeColumns | null = null;
  let chosenScore = -1;
  for (const renewed of renewedCols) {
    let score = 0;
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const v = readCell(ws, r, renewed);
      if (v === '是' || v === '否') score += 1;
    }
    if (score < chosenScore) continue;
    const block = new Map<string, number>();
    for (const [field, name, keywords] of INDEX_COLS) {
      const col = nearestField(renewed, name, keywords);
      if (col !== null) block.set(field, col);
    }
    const student = block.get('studentName');
    const studentId = block.get('studentId');
    const teacher = block.get('teacher');
    // 「预存」不是 INDEX_COLS 的字段（续科率明细不落这一列），单独就近取，仍属于同一块
    const prepaid = nearestField(renewed, '预存', ['预存']);
    if (student && studentId && teacher && prepaid) {
      block.set('prepaid', prepaid);
      chosen = { teacher, student, studentId, renewed, prepaid, block };
      chosenScore = score;
    }
  }
  return chosen;
}

/** 老师姓名 → 年级（用于高三标记） */
type GradeMap = Map<string, string>;
/** (老师&学生) → 学生状态（在读/结课/停课） */
type StatusMap = Map<string, string>;
/** (学生&老师) → 是否预存（续科率 AA 列） */
type PrepaidPairMap = Map<string, boolean>;
/** 学生姓名 → 是否已续费（续科率 V 列） */
type RenewedMap = Map<string, boolean>;
/** 学生姓名 → 是否预存（老师学生 O 列） */
type PrepaidNameMap = Map<string, boolean>;
/** 学生姓名 → 唯一学生编号；多来源冲突时删除映射，保留身份不明确。 */
type StudentIdMap = Map<string, string>;

/**
 * 判定某个「学生×科目」行该标什么色（用户口径 C，紫优先于绿）：
 *   紫 —— 这一科本月续了（本月是否续科 = 是）；
 *   绿 —— 这一科没续，但这个人整体续了（续生率里本月是否续费 = 是）；
 *   无色 —— 两者都不是，或身份对不上（宁可不标，不猜）。
 *
 * 紫是「科目级事实」，绿是「学生级事实」：一名学生完全可能数学续了、英语没续，
 * 而整单续费是成立的 —— 那时数学格紫、英语格绿着色，逻辑才自洽。
 */
export type SubjectColor = 'purple' | 'green' | 'none';

export function resolveSubjectColor(subjectRenewed: number | null, studentRenewed: number | null): SubjectColor {
  if (subjectRenewed === 1) return 'purple';
  if (subjectRenewed === 0 && studentRenewed === 1) return 'green';
  return 'none';
}

/**
 * 把「学生×科目」行与「学生」行按学生ID对齐，算出每行的颜色。
 * 返回逐行的对账结果：命中/未命中、以及未命中原因（用于页面上那张回填角标）。
 * 只按学生ID关联，不按姓名：同名不同人不会串色，同人不同字段名也能连上。
 */
export interface SubjectColorJoin {
  row: SubjectRenewalRow;
  color: SubjectColor;
  /** 这张表的学生ID 在续生率里找到了没有 */
  matchedStudent: boolean;
  /** 续生率里该生的「本月是否续费」，未命中为 null */
  studentRenewed: number | null;
}

export function joinSubjectColors(subjects: SubjectRenewalRow[], students: StudentRenewalRow[]): SubjectColorJoin[] {
  const renewedByStudentId = new Map<string, number | null>();
  for (const s of students) {
    if (!s.studentId) continue;
    // 同一学生出现多行时不能后行覆盖前行：只要有一行是「是」，这个人就是已续费
    const prev = renewedByStudentId.get(s.studentId);
    if (prev === 1) continue;
    renewedByStudentId.set(s.studentId, s.renewed === 1 ? 1 : (prev ?? s.renewed));
  }
  return subjects.map((row) => {
    const matched = renewedByStudentId.has(row.studentId);
    const studentRenewed = matched ? (renewedByStudentId.get(row.studentId) ?? null) : null;
    return {
      row,
      color: resolveSubjectColor(row.subjectRenewed, studentRenewed),
      matchedStudent: matched,
      studentRenewed,
    };
  });
}

/**
 * 复刻 Excel 条件格式的学生网格颜色判定链。
 *
 * 优先级（先匹配先定）：
 *   1. 结课/停课（老师学生!L 列状态）→ closed / stopped
 *   2. 已续费（续科率!V 本月是否续科 = 是）→ renewed
 *   3. 已预存（续科率!AA 预存 = 是 或 老师学生!O 预存状态 = 是）→ prepaid
 *   4. 高三（在读学生明细!L 年级 = 高三）→ grade3
 *   5. 其余 → normal
 */
export function resolveStudentStatus(
  teacherName: string,
  studentName: string,
  ctx: {
    statusMap: StatusMap;
    renewedMap: RenewedMap;
    prepaidPairMap: PrepaidPairMap;
    prepaidNameMap: PrepaidNameMap;
    gradeMap: GradeMap;
  },
): GridStatus {
  const pairKey = teacherName + studentName;
  const st = ctx.statusMap?.get(pairKey);
  if (st === '结课') return 'closed';
  if (st === '停课') return 'stopped';
  if (ctx.renewedMap?.get(studentName)) return 'renewed';
  if (ctx.prepaidPairMap?.get(teacherName + studentName) || ctx.prepaidNameMap?.get(studentName)) {
    return 'prepaid';
  }
  if (ctx.gradeMap?.get(studentName) === '高三') return 'grade3';
  return 'normal';
}

/** 构建颜色判定上下文（从 3 个源 sheet 读） */
export function buildColorContext(workbook: ExcelJS.Workbook): {
  statusMap: StatusMap;
  renewedMap: RenewedMap;
  prepaidPairMap: PrepaidPairMap;
  prepaidNameMap: PrepaidNameMap;
  gradeMap: GradeMap;
  studentIdMap: StudentIdMap;
} {
  const statusMap: StatusMap = new Map();
  const studentIdMap: StudentIdMap = new Map();
  const ambiguousStudentNames = new Set<string>();
  const collectStudentId = (student: unknown, studentId: string | null) => {
    if (typeof student !== 'string' || student === '' || !studentId || ambiguousStudentNames.has(student)) return;
    const existing = studentIdMap.get(student);
    if (existing && existing !== studentId) {
      studentIdMap.delete(student);
      ambiguousStudentNames.add(student);
      return;
    }
    studentIdMap.set(student, studentId);
  };
  const prepaidNameMap: PrepaidNameMap = new Map();
  const wsTS = findSheet(workbook, SHEET_ALIASES.teacherStudent.aliases);
  if (wsTS) {
    for (let r = 2; r <= wsTS.rowCount; r++) {
      const teacher = readCell(wsTS, r, TEACHER_STUDENT_COLS.teacher);
      const student = readCell(wsTS, r, TEACHER_STUDENT_COLS.student);
      const status = readCell(wsTS, r, TEACHER_STUDENT_COLS.status);
      const prepaid = readCell(wsTS, r, TEACHER_STUDENT_COLS.prepaid);
      const studentId = toIdentifier(readCell(wsTS, r, TEACHER_STUDENT_COLS.studentId));
      if (typeof teacher !== 'string' || typeof student !== 'string') continue;
      collectStudentId(student, studentId);
      if (typeof status === 'string' && (status === '结课' || status === '停课')) {
        statusMap.set(teacher + student, status);
      }
      if (prepaid === '是') prepaidNameMap.set(student, true);
    }
  }

  const renewedMap: RenewedMap = new Map();
  const prepaidPairMap: PrepaidPairMap = new Map();
  const wsXK = findSheet(workbook, SHEET_ALIASES.xuke.aliases);
  if (wsXK) {
    // 左右两个 27 列块并存时按数据挑块；挑不到才回退固定列号
    const xkCols = resolveXukeColumns(wsXK) ?? XUKE_COLS;
    for (let r = 2; r <= wsXK.rowCount; r++) {
      const teacher = readCell(wsXK, r, xkCols.teacher);
      const student = readCell(wsXK, r, xkCols.student);
      const studentId = toIdentifier(readCell(wsXK, r, xkCols.studentId));
      const renewed = readCell(wsXK, r, xkCols.renewed);
      const prepaid = readCell(wsXK, r, xkCols.prepaid);
      if (typeof student !== 'string' || student === '') continue;
      collectStudentId(student, studentId);
      if (renewed === '是') renewedMap.set(student, true);
      if (prepaid === '是' && typeof teacher === 'string' && teacher !== '') {
        prepaidPairMap.set(teacher + student, true);
      }
    }
  }

  const gradeMap: GradeMap = new Map();
  const wsSD = findSheet(workbook, SHEET_ALIASES.studentDetail.aliases);
  if (wsSD) {
    for (let r = 2; r <= wsSD.rowCount; r++) {
      const student = readCell(wsSD, r, STUDENT_DETAIL_COLS.student);
      const studentId = toIdentifier(readCell(wsSD, r, STUDENT_DETAIL_COLS.studentId));
      const grade = readCell(wsSD, r, STUDENT_DETAIL_COLS.grade);
      collectStudentId(student, studentId);
      if (typeof student === 'string' && typeof grade === 'string' && grade !== '') {
        gradeMap.set(student, grade);
      }
    }
  }

  // 续生率是学管漏斗的主来源；同一学生在两个来源都有编号时以主来源为准。
  const wsFunnel = findSheet(workbook, SHEET_ALIASES.funnel.aliases);
  if (wsFunnel) {
    for (let r = 2; r <= wsFunnel.rowCount; r++) {
      const student = readCell(wsFunnel, r, FUNNEL_COLS.student_name);
      const studentId = toIdentifier(readCell(wsFunnel, r, FUNNEL_COLS.student_id));
      collectStudentId(student, studentId);
    }
  }

  return { statusMap, renewedMap, prepaidPairMap, prepaidNameMap, gradeMap, studentIdMap };
}

/** 单行教师统计 + 学生网格结果 */
export interface TeacherStatsRow {
  tab: string;
  teacherName: string;
  teacherNo: string | null;
  subjectGroup: string | null;
  baseCount: number | null;
  prepaidCount: number | null;
  prepaidRate: number | null;
  renewedCount: number | null;
  renewRate: number | null;
  incentiveGap: number | null;
  extra: Record<string, number | null>;
  students: { name: string; status: GridStatus; slot: number; studentId: string | null }[];
  sourceRow: number;
}

/**
 * 解析 4 个教师统计表 tab：汇总表指标 + 学生网格（含颜色状态）。
 */
export function parseTeacherStats(
  workbook: ExcelJS.Workbook,
  colorCtx: ReturnType<typeof buildColorContext>,
): TeacherStatsRow[] {
  const rows: TeacherStatsRow[] = [];

  for (const cfg of TAB_CONFIGS) {
    const ws = workbook.getWorksheet(cfg.sheet) || workbook.getWorksheet(cfg.sheet.trim());
    if (!ws) continue;

    const headerMap = buildHeaderMap(ws, cfg.headerRow);
    const colOf: Record<string, number | null> = {};
    for (const [field, keywords] of Object.entries(cfg.fields)) {
      colOf[field] = keywords.length ? findCol(headerMap, keywords) : null;
    }
    const extraColOf: Record<string, number | null> = {};
    for (const [field, keywords] of Object.entries(cfg.extra)) {
      extraColOf[field] = findCol(headerMap, keywords);
    }

    for (let r = cfg.dataStartRow; r <= ws.rowCount; r++) {
      const teacherName = colOf.teacher_name ? readCell(ws, r, colOf.teacher_name!) : null;
      if (typeof teacherName !== 'string' || teacherName === '') continue;
      // 跳过汇总行：数学组/文科组/理综组/学习中心 等
      if (['数学组', '文科组', '理综组', '学习中心'].includes(teacherName)) break;

      const pick = (f: string): string | number | null => (colOf[f] ? readCell(ws, r, colOf[f]!) : null);

      const extra: Record<string, number | null> = {};
      for (const [field, col] of Object.entries(extraColOf)) {
        extra[field] = col ? toNum(readCell(ws, r, col)) : null;
      }

      // 学生网格按状态分成多个区块，区块之间常有十几列空白；不能在连续 3 空列后停止。
      // 扫描完整 80 列配置范围，保留原列位置作为 slot，避免漏掉后续状态区块的学生。
      const students: { name: string; status: GridStatus; slot: number; studentId: string | null }[] = [];
      for (let col = cfg.gridStartCol; col < cfg.gridStartCol + 80; col++) {
        const name = readCell(ws, r, col);
        if (typeof name !== 'string' || name === '') continue;
        // 模板里的数组公式、0 占位、空串和非字符串均按空单元格处理。
        // 但「公式在、缓存空」不是空槽，是 readCell 明确标出的不可解读值（FORMULA_NO_CACHE，带 NUL 前缀）。
        // 旧注释把两者混为一谈，正是 158 个公式占位格被静默吞掉、汇总与明细对不上的根因。
        // 这里只挡真空槽，哨兵原样往下走，最终落到质检里显式可见，而不是悄悄变成一名学生。
        if (typeof name !== 'string' || name === '' || name === FORMULA_NO_CACHE || name.trim() === '') continue;
        students.push({
          name,
          status: resolveStudentStatus(teacherName, name, colorCtx),
          slot: col - cfg.gridStartCol + 1,
          studentId: colorCtx.studentIdMap?.get(name) ?? null,
        });
      }

      rows.push({
        tab: cfg.tab,
        teacherName,
        teacherNo: toIdentifier(pick('teacher_no')),
        subjectGroup: pick('subject_group') as string | null,
        baseCount: toNum(pick('base_count')),
        prepaidCount: toNum(pick('prepaid_count')),
        prepaidRate: toRate(pick('prepaid_rate')),
        renewedCount: toNum(pick('renewed_count')),
        renewRate: toRate(pick('renew_rate')),
        incentiveGap: toNum(pick('incentive_gap')),
        extra,
        students,
        sourceRow: r,
      });
    }
  }

  return rows;
}

/** 学管业绩统计行 */
export interface ManagerPerfRow {
  managerName: string;
  renew: {
    one2one: number | null;
    one2many: number | null;
    small: number | null;
    other: number | null;
    total: number | null;
  };
  newsign: {
    one2one: number | null;
    one2many: number | null;
    small: number | null;
    other: number | null;
    total: number | null;
  };
  renewedCount: number | null;
  tutoredCount: number | null;
  renewRate: number | null;
  taskAmount: number | null;
  cashflowTotal: number | null;
  completionRate: number | null;
  actualStudents: number | null;
  perStudent: number | null;
  avgOrder: number | null;
  gap80: number | null;
  sourceRow: number;
}

/** 解析学管业绩统计表 */
export function parseManagerPerf(workbook: ExcelJS.Workbook): ManagerPerfRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.managerPerf.aliases);
  if (!ws) return [];
  const rows: ManagerPerfRow[] = [];

  for (let r = 5; r <= ws.rowCount; r++) {
    const name = readCell(ws, r, PERF_COLS.manager_name);
    if (typeof name !== 'string' || name === '') continue;
    // 主表在汇总行结束；其后是同 Sheet 的年级、均单等附属统计块。
    if (name === '合计' || name === '学习中心') break;
    const g = (field: string) => toNum(readCell(ws, r, PERF_COLS[field]!));

    rows.push({
      managerName: name,
      renew: {
        one2one: g('renew_1v1'),
        one2many: g('renew_1vN'),
        small: g('renew_small'),
        other: g('renew_other'),
        total: g('renew_total'),
      },
      newsign: {
        one2one: g('newsign_1v1'),
        one2many: g('newsign_1vN'),
        small: g('newsign_small'),
        other: g('newsign_other'),
        total: g('newsign_total'),
      },
      renewedCount: g('renewed_count'),
      tutoredCount: g('tutored_count'),
      renewRate: toRate(g('renew_rate')),
      taskAmount: g('task_amount'),
      cashflowTotal: g('cashflow_total'),
      completionRate: toRate(g('completion_rate')),
      actualStudents: g('actual_students'),
      perStudent: g('per_student'),
      avgOrder: g('avg_order'),
      gap80: g('gap_80'),
      sourceRow: r,
    });
  }

  return rows;
}

/** 续生率明细行（漏斗 + 风险清单数据源） */
export interface FunnelRow {
  managerName: string | null;
  studentId: string | null;
  studentName: string;
  grade: string | null;
  firstEnrollDate: string | null;
  enrollDays: number | null;
  coef: number | null;
  type: string | null;
  courseProduct: string | null;
  classLast1: number | null;
  classLast2: number | null;
  renewed: number | null;
  sourceRow: number;
}

/**
 * 解析续生率明细（A:R 主表）。
 * 该 sheet 第 2 行起在 AG/AH/AI 等列有辅助计算块（#DIV/0!），只读 A:R，
 * 并要求学生姓名非空 —— 自然跳过辅助块行。
 */
export function parseFunnel(workbook: ExcelJS.Workbook): FunnelRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.funnel.aliases, SHEET_ALIASES.funnel.fingerprints);
  if (!ws) return [];
  const rows: FunnelRow[] = [];

  const yesNo = (v: string | number | null): number | null => {
    if (v === '是') return 1;
    if (v === '否') return 0;
    return null;
  };

  // 全部列都按表头定位。系统导出的「续生率-学生明细(实时)」在
  // 「上2个月是否有课消」与「本月是否续费」之间插了「续生来源」，只给 renewed 兜底
  // 会让 student_id/类型/课消这几列整体错位一列，读到的全是邻近列的值。
  // 表头嗅不出来（旧工作簿/测试夹具从第 2 行就写数据）时才回退 FUNNEL_COLS 固定列号。
  // 用「学生编号 / 学生ID」这种不可能是学生姓名的表头判定表头行：
  // 用 ['学生'] 嗅探会把第一行数据「学生A」当成表头，整行被跳过。
  let headerRow = 0;
  for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
    const texts = headerTexts(ws, r);
    if (texts.some((t) => t === '学生编号' || t === '学生ID')) {
      headerRow = r;
      break;
    }
  }
  const headerMap = headerRow > 0 ? buildHeaderMap(ws, headerRow, false) : new Map<string, number>();
  const pick = (name: string, keywords: string[], fallback: number): number =>
    colByPreferred(headerMap, name, keywords) ?? fallback;
  const cManager = pick('学管师', ['学管师'], FUNNEL_COLS.manager_name);
  const cStudentId = pick('学生编号', ['学生ID', '学号'], FUNNEL_COLS.student_id);
  const cStudent = pick('学生', ['学生姓名'], FUNNEL_COLS.student_name);
  const cGrade = pick('年级', ['年级'], FUNNEL_COLS.grade);
  const cFirst = pick('首次报读个性化日期', ['首次报读'], FUNNEL_COLS.first_enroll_date);
  const cDays = pick('报读时长', ['报读时长'], FUNNEL_COLS.enroll_days);
  const cCoef = pick('系数', ['系数'], FUNNEL_COLS.coef);
  const cType = pick('类型', ['类型'], FUNNEL_COLS.type);
  const cProduct = pick('课消产品', ['课消产品'], FUNNEL_COLS.course_product);
  const cLast1 = pick('上1个月是否有课消', ['上1个月'], FUNNEL_COLS.class_last1);
  const cLast2 = pick('上2个月是否有课消', ['上2个月'], FUNNEL_COLS.class_last2);
  const cRenewed = pick('本月是否续费', ['本月是否续费'], FUNNEL_COLS.renewed);

  for (let r = (headerRow > 0 ? headerRow : 1) + 1; r <= ws.rowCount; r++) {
    const studentName = textOrNull(readCell(ws, r, cStudent));
    if (!studentName || studentName === '学生') continue;

    rows.push({
      managerName: textOrNull(readCell(ws, r, cManager)),
      studentId: toIdentifier(readCell(ws, r, cStudentId)),
      studentName,
      grade: textOrNull(readCell(ws, r, cGrade)),
      firstEnrollDate: textOrNull(readCell(ws, r, cFirst)),
      enrollDays: toNum(readCell(ws, r, cDays)),
      coef: toNum(readCell(ws, r, cCoef)),
      type: textOrNull(readCell(ws, r, cType)),
      courseProduct: textOrNull(readCell(ws, r, cProduct)),
      classLast1: yesNo(readCell(ws, r, cLast1)),
      classLast2: yesNo(readCell(ws, r, cLast2)),
      renewed: yesNo(readCell(ws, r, cRenewed)),
      sourceRow: r,
    });
  }

  if (rows.length > 0) return rows;

  // 部分工作簿的「续生率」只有表头，学管关系保存在「学管学生」A:L。
  // 仅在主来源没有任何学生行时回退，避免两个来源混合后重复或口径漂移。
  const wsManager = findSheet(workbook, SHEET_ALIASES.managerStudents.aliases);
  if (!wsManager) return rows;
  for (let r = 2; r <= wsManager.rowCount; r++) {
    const studentName = readCell(wsManager, r, 1);
    if (typeof studentName !== 'string' || studentName === '' || studentName === '学生姓名') continue;
    const mgr = readCell(wsManager, r, 3);
    const grade = readCell(wsManager, r, 2);
    const product = readCell(wsManager, r, 4);
    rows.push({
      managerName: typeof mgr === 'string' && mgr !== '' ? mgr : null,
      studentId: null,
      studentName,
      grade: typeof grade === 'string' ? grade : null,
      firstEnrollDate: null,
      enrollDays: null,
      coef: toNum(readCell(wsManager, r, 7)),
      type: null,
      courseProduct: typeof product === 'string' ? product : null,
      classLast1: null,
      classLast2: null,
      renewed: yesNo(readCell(wsManager, r, 9)),
      sourceRow: r,
    });
  }

  return rows;
}

/** 定金券明细行（定金漏斗 / 回款机会数据源） */
export interface DepositCouponRow {
  employee: string | null;
  amount: number;
  createdAt: string | null;
  useStatus: string | null;
  useRefundAt: string | null;
  contractNo: string | null;
  payStatus: string | null;
  studentId: string | null;
  studentName: string | null;
  grade: string | null;
  intendedGrade: string | null;
  remark: string | null;
  sourceRow: number;
}

/**
 * 解析定金券明细（第 1 行扁平表头，buildHeaderMap 按表头文本定位列，不依赖列序）。
 * 实际工作簿的数据区中间可能夹一行重复表头（金额列值为「金额」），
 * 以「金额为正数」作为有效行判定，自然跳过杂行与空行。
 * 未关联学生的券（customer-only）照常入库，studentName 为 null。
 */
export function parseDepositCoupon(workbook: ExcelJS.Workbook): DepositCouponRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.depositCoupon.aliases);
  if (!ws) return [];
  // 该 sheet 可能有两段表头：第一段后面跟着几条只有金额/状态的空壳行，
  // 真正的明细从第二段表头之后开始。列映射统一用第一段（列序一致），
  // 但「最后一段表头之前、且没有建券员工也没有建券时间」的行判为空壳跳过。
  const headerRows: number[] = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const texts = headerTexts(ws, r);
    if (texts.includes('金额') && texts.some((t) => t.includes('建券员工') || t.includes('关联学生'))) {
      headerRows.push(r);
    }
  }
  const headerRow = headerRows[0] ?? 1;
  const lastHeaderRow = headerRows.length > 0 ? headerRows[headerRows.length - 1] : 0;
  const headerMap = buildHeaderMap(ws, headerRow, false);
  const col = {
    employee: findCol(headerMap, ['建券员工']),
    amount: findCol(headerMap, ['金额']),
    createdAt: findCol(headerMap, ['建券时间']),
    useStatus: findCol(headerMap, ['使用状态']),
    useRefundAt: findCol(headerMap, ['使用', '退款', '时间']),
    contractNo: findCol(headerMap, ['关联合同编号']),
    payStatus: findCol(headerMap, ['支付状态']),
    studentId: findCol(headerMap, ['关联学生ID']),
    studentName: findCol(headerMap, ['关联学生']),
    grade: findCol(headerMap, ['学生年级']),
    intendedGrade: findCol(headerMap, ['意向使用年级']),
    remark: findCol(headerMap, ['备注']),
  };
  if (col.amount === null) return [];
  // 占位符（'-'/'未知'/'空'）是「没填」，不是「填了这么个值」
  const text = (row: number, c: number | null): string | null => (c === null ? null : textOrNull(readCell(ws, row, c)));
  const rows: DepositCouponRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    if (headerRows.includes(r)) continue;
    const amount = toNum(readCell(ws, r, col.amount));
    if (amount === null || amount <= 0) continue;
    const employee = text(r, col.employee);
    const createdAt = text(r, col.createdAt);
    // 表头块之间的空壳行：有金额，但没有建券人也没有建券时间 —— 不是一张券
    if (lastHeaderRow > 0 && r < lastHeaderRow && !employee && !createdAt) continue;
    rows.push({
      employee,
      amount,
      createdAt,
      useStatus: text(r, col.useStatus),
      useRefundAt: text(r, col.useRefundAt),
      contractNo: text(r, col.contractNo),
      payStatus: text(r, col.payStatus),
      studentId: cleanListText(text(r, col.studentId)),
      studentName: cleanListText(text(r, col.studentName), true),
      grade: cleanListText(text(r, col.grade)),
      intendedGrade: text(r, col.intendedGrade),
      remark: text(r, col.remark),
      sourceRow: r,
    });
  }
  return rows;
}

/** 续费计划行（「续费分配」sheet：学生×老师的续费目标） */
export interface PlanAllocationRow {
  studentName: string;
  grade: string | null;
  manager: string | null;
  subject: string | null;
  teacher: string | null;
  keciCount: number;
  keshi: number;
  /** 科均课时：原表自带，等于 keshi / keciCount，保留原值便于和学管对账 */
  keshiPerKeci: number;
  /** 科均产能：单个科次对应的续费金额，是学管做分配时的产能口径 */
  capacityPerKeci: number;
  amount: number;
  amount1v1: number;
  amount1vMany: number;
  amountClass: number;
  sourceRow: number;
}

/**
 * 解析续费分配（第 1 行扁平表头）。学科列（语文..历史）里是老师姓名，
 * 取非空学科列合成 subject/teacher。金额列本周期多为空（0），保留全部有学生名的行，
 * 聚合时按 amount>0 计算目标池。
 */
export function parsePlanAllocation(workbook: ExcelJS.Workbook): PlanAllocationRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.planAllocation.aliases);
  if (!ws) return [];
  const headerMap = buildHeaderMap(ws, 1, false);
  const col = {
    student: findCol(headerMap, ['学生']),
    grade: findCol(headerMap, ['年级']),
    manager: findCol(headerMap, ['学管']),
    keci: findCol(headerMap, ['科次']),
    keshi: findCol(headerMap, ['续费课时']),
    keshiPerKeci: findCol(headerMap, ['科均课时']),
    capacityPerKeci: findCol(headerMap, ['科均产能']),
    amount: findCol(headerMap, ['续个性化金额']),
    amount1v1: findCol(headerMap, ['续1对1金额']),
    amount1vMany: findCol(headerMap, ['续1对多金额']),
    amountClass: findCol(headerMap, ['续班课金额']),
  };
  if (col.student === null || col.amount === null) return [];
  const SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '政治', '历史'];
  const subjectCols = SUBJECTS.map((s) => findCol(headerMap, [s])).filter((c): c is number => c !== null);
  const text = (row: number, c: number | null): string | null => {
    if (c === null) return null;
    const v = readCell(ws, row, c);
    return typeof v === 'string' && v !== '' ? v : null;
  };
  const rows: PlanAllocationRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const student = text(r, col.student);
    if (!student || student === '学生') continue;
    const subjects: string[] = [];
    const teachers: string[] = [];
    for (const c of subjectCols) {
      const t = text(r, c);
      if (t) {
        const subjectName = SUBJECTS.find((s) => findCol(headerMap, [s]) === c);
        subjects.push(subjectName || t);
        teachers.push(t);
      }
    }
    const num = (c: number | null): number => {
      if (c === null) return 0;
      const n = toNum(readCell(ws, r, c));
      return n === null || n < 0 ? 0 : n;
    };
    rows.push({
      studentName: student,
      grade: text(r, col.grade),
      manager: text(r, col.manager),
      subject: subjects.length ? subjects.join('/') : null,
      teacher: teachers.length ? [...new Set(teachers)].join('/') : null,
      keciCount: num(col.keci),
      keshi: num(col.keshi),
      keshiPerKeci: num(col.keshiPerKeci),
      capacityPerKeci: num(col.capacityPerKeci),
      amount: num(col.amount),
      amount1v1: num(col.amount1v1),
      amount1vMany: num(col.amount1vMany),
      amountClass: num(col.amountClass),
      sourceRow: r,
    });
  }
  return rows;
}

/** 续费实际行（「个人业绩统计」sheet：业绩人员的合同级续费签约） */
export interface ActualPerfRow {
  person: string;
  /** 工号：原文本写作「姓名(X49763)」，拆出来才能和续科率/续生率的「学管师工号」对上。 */
  personNo: string | null;
  contractType: string | null;
  student: string | null;
  contractGrade: string | null;
  productType: string | null;
  newAmount: number;
  renewAmount: number;
  totalAmount: number;
  sourceRow: number;
}

/**
 * 解析个人业绩统计（双层表头：第 4 行基础列 + 第 5 行金额列，buildHeaderMap 合并）。
 * 数据从第 5 行起扫描，跳过空行与杂行（业绩人员缺失）。「总业绩」存在重名（个人业绩组 vs 总业绩组），
 * buildHeaderMap 保留最左列 = 个人业绩组合计，即该人员的新签+续费个人总额，正是我们要的口径。
 */
/** 个人业绩统计的表头行固定在第 4 行（第 1 行标题、第 3 行分组、第 ilyn5 行金额） */
export const ACTUAL_PERF_HEADER_ROW = 4;

export function parseActualPerf(workbook: ExcelJS.Workbook): ActualPerfRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.actualPerf.aliases, SHEET_ALIASES.actualPerf.fingerprints);
  if (!ws) return [];
  const headerMap = buildHeaderMap(ws, ACTUAL_PERF_HEADER_ROW);
  const col = {
    person: findCol(headerMap, ['业绩人员']),
    contractType: findCol(headerMap, ['合同类型']),
    student: findCol(headerMap, ['学生']),
    contractGrade: findCol(headerMap, ['合同年级']),
    productType: findCol(headerMap, ['产品类型']),
    newAmount: findCol(headerMap, ['新签合同业绩']),
    renewAmount: findCol(headerMap, ['续费合同业绩']),
    totalAmount: findCol(headerMap, ['总业绩']),
  };
  if (col.person === null || col.totalAmount === null) return [];
  const text = (row: number, c: number | null): string | null => {
    if (c === null) return null;
    const v = readCell(ws, row, c);
    return typeof v === 'string' && v !== '' ? v : null;
  };
  const num = (row: number, c: number | null): number => {
    if (c === null) return 0;
    const n = toNum(readCell(ws, row, c));
    return n === null || n < 0 ? 0 : n;
  };
  const rows: ActualPerfRow[] = [];
  for (let r = 5; r <= ws.rowCount; r++) {
    const rawPerson = text(r, col.person);
    if (!rawPerson || rawPerson === '业绩人员') continue;
    const { person, personNo } = splitPerfPerson(rawPerson);
    if (!person) continue;
    rows.push({
      person,
      personNo,
      contractType: text(r, col.contractType),
      student: text(r, col.student),
      contractGrade: text(r, col.contractGrade),
      productType: text(r, col.productType),
      newAmount: num(r, col.newAmount),
      renewAmount: num(r, col.renewAmount),
      totalAmount: num(r, col.totalAmount),
      sourceRow: r,
    });
  }
  return rows;
}

/** 「姓名(X49763)」→ 姓名 + 工号；网页复制与 Excel 里都是这个写法，全角括号也算 */
function splitPerfPerson(raw: string): { person: string; personNo: string | null } {
  const person = raw.split(/[(（]/)[0].trim();
  const noMatch = raw.match(/[(（]\s*([A-Za-z]{0,3}\d{3,})\s*[)）]/);
  return { person, personNo: noMatch ? noMatch[1] : null };
}

/** 网页复制来的行里会混着小计、合计与分页脚注，这些不是业绩行 */
const PERF_GRID_SKIP = /^(业绩人员|小计|合计|总计|汇总|个人业绩|直播合作业绩|总业绩)$/;
const PERF_GRID_PAGING = /^(共\s*\d+\s*条|第\s*\d+\s*页(\s*\/\s*\d+\s*页)?|上一页|下一页|首页|末页)$/;

/** 网页表格里的金额：可能带 ¥ / ￥ / 逗号 / 「元」，空值当 0，负数按 0 处理（与 Excel 解析一致） */
function parseGridAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[¥￥,，\s]/g, '').replace(/元$/, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '/' || cleaned === '--') return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

/**
 * 个人业绩统计从网页直接复制粘贴：表格已经不是 xlsx，合并单元格早就被摊平，
 * 所以按「表头行 = 含『业绩人员』的那一行」重新找列，并在它下面两行里补金额表头。
 * 为什么不按固定第 4 行：网页复制会把标题行与分组行一起带进来，行号不可信。
 *
 * 表头合并规则与 buildHeaderMap 一致：同一个名字出现多次（个人业绩组的「总业绩」
 * 与总业绩组的总计）保留最左列 —— 那是该人员的新签+续费个人总额，正是看板要的口径。
 */
export function parseActualPerfGrid(grid: string[][]): ActualPerfRow[] {
  const rows = grid.map((line) =>
    (Array.isArray(line) ? line : []).map((cell) => (cell ?? '').replace(/[\u00a0\u3000]/g, ' ').trim()),
  );
  const headerRow = rows.findIndex((line) => line.some((cell) => cell === '业绩人员'));
  if (headerRow === -1) return [];
  const headerMap = new Map<string, number>();
  const lastHeaderRow = Math.min(rows.length - 1, headerRow + 2);
  for (let r = headerRow; r <= lastHeaderRow; r += 1) {
    const line = rows[r];
    for (let c = 0; c < line.length; c += 1) {
      const label = normHeader(line[c]);
      if (!label || headerMap.has(label)) continue;
      headerMap.set(label, c);
    }
  }
  const colOf = (...names: string[]): number | null => {
    for (const name of names) {
      const hit = headerMap.get(normHeader(name));
      if (hit !== undefined) return hit;
    }
    return null;
  };
  const col = {
    person: colOf('业绩人员'),
    contractType: colOf('合同类型'),
    student: colOf('学生'),
    contractGrade: colOf('合同年级'),
    productType: colOf('产品类型'),
    newAmount: colOf('新签合同业绩'),
    renewAmount: colOf('续费合同业绩'),
    totalAmount: colOf('总业绩'),
  };
  if (col.person === null || col.totalAmount === null) return [];
  const cell = (row: number, c: number | null): string => (c === null ? '' : (rows[row][c] ?? ''));
  const result: ActualPerfRow[] = [];
  for (let r = headerRow + 1; r < rows.length; r += 1) {
    const rawPerson = cell(r, col.person);
    if (!rawPerson) continue;
    if (PERF_GRID_SKIP.test(rawPerson) || PERF_GRID_PAGING.test(rawPerson)) continue;
    if (/^\d+$/.test(rawPerson)) continue;
    const { person, personNo } = splitPerfPerson(rawPerson);
    if (!person || PERF_GRID_SKIP.test(person)) continue;
    const student = cell(r, col.student) || null;
    const contractType = cell(r, col.contractType) || null;
    // 表头行（金额列）有时也会把「业绩人员」这一格重复一次，靠这两列把它筛掉
    if (!student && !contractType) continue;
    result.push({
      person,
      personNo,
      contractType,
      student,
      contractGrade: cell(r, col.contractGrade) || null,
      productType: cell(r, col.productType) || null,
      newAmount: parseGridAmount(cell(r, col.newAmount)),
      renewAmount: parseGridAmount(cell(r, col.renewAmount)),
      totalAmount: parseGridAmount(cell(r, col.totalAmount)),
      sourceRow: r + 1,
    });
  }
  return result;
}

/** 续结比事件行（「续结比」sheet：学生×科目的新增结课/新增续费） */
export interface CloseEventRow {
  studentName: string;
  studentId: string | null;
  subject: string | null;
  manager: string | null;
  teacher: string | null;
  month: string | null;
  status: string;
  grade: string | null;
  sourceRow: number;
}

export function parseCloseEvents(workbook: ExcelJS.Workbook): CloseEventRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.closeEvent.aliases);
  if (!ws) return [];
  const headerMap = buildHeaderMap(ws, 1, false);
  const col = {
    student: findCol(headerMap, ['学生']),
    studentId: findCol(headerMap, ['学生编号']),
    subject: findCol(headerMap, ['科目']),
    manager: findCol(headerMap, ['学管师']),
    teacher: findCol(headerMap, ['老师']),
    month: findCol(headerMap, ['年月']),
    status: findCol(headerMap, ['状态']),
    grade: findCol(headerMap, ['年级']),
  };
  if (col.student === null || col.status === null) return [];
  const text = (row: number, c: number | null): string | null => {
    if (c === null) return null;
    const v = readCell(ws, row, c);
    return typeof v === 'string' && v !== '' ? v : null;
  };
  const rows: CloseEventRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const student = text(r, col.student);
    const status = text(r, col.status);
    if (!student || student === '学生' || !status || status === '状态') continue;
    rows.push({
      studentName: student,
      studentId: text(r, col.studentId),
      subject: text(r, col.subject),
      manager: text(r, col.manager),
      teacher: text(r, col.teacher),
      month: text(r, col.month),
      status,
      grade: text(r, col.grade),
      sourceRow: r,
    });
  }
  return rows;
}

/** 在册科次行（「在册科次明细」sheet：学生×科目 剩余课时与状态） */
export interface RemainingHoursRow {
  studentName: string;
  studentId: string | null;
  grade: string | null;
  school: string | null;
  subject: string | null;
  studentStatus: string | null;
  subjectStatus: string | null;
  /** 学管师（与续科率同源自带，窗口视图按它分派催续） */
  manager: string | null;
  managerNo: string | null;
  remainingHours: number;
  stopDate: string | null;
  sourceRow: number;
}

export function parseRemainingHours(workbook: ExcelJS.Workbook): RemainingHoursRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.remainingHours.aliases);
  if (!ws) return [];
  const headerMap = buildHeaderMap(ws, 1, false);
  const col = {
    student: findCol(headerMap, ['学生']),
    studentId: findCol(headerMap, ['学生ID']),
    grade: findCol(headerMap, ['年级']),
    school: findCol(headerMap, ['在读学校']),
    subject: findCol(headerMap, ['科目']),
    studentStatus: findCol(headerMap, ['学生状态']),
    subjectStatus: findCol(headerMap, ['科目状态']),
    manager: findCol(headerMap, ['学管师']),
    managerNo: findCol(headerMap, ['学管师工号']),
    hours: findCol(headerMap, ['科目剩余小时']),
    stopDate: findCol(headerMap, ['科目停结课日期']),
  };
  if (col.student === null || col.hours === null) return [];
  const text = (row: number, c: number | null): string | null => {
    if (c === null) return null;
    const v = readCell(ws, row, c);
    return typeof v === 'string' && v !== '' ? v : null;
  };
  const rows: RemainingHoursRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const student = text(r, col.student);
    if (!student || student === '学生') continue;
    const h = toNum(readCell(ws, r, col.hours));
    rows.push({
      studentName: student,
      studentId: text(r, col.studentId),
      grade: text(r, col.grade),
      school: text(r, col.school),
      subject: text(r, col.subject),
      studentStatus: text(r, col.studentStatus),
      subjectStatus: text(r, col.subjectStatus),
      manager: text(r, col.manager),
      managerNo: text(r, col.managerNo),
      remainingHours: h === null ? 0 : h,
      stopDate: text(r, col.stopDate),
      sourceRow: r,
    });
  }
  return rows;
}

/**
 * 课消月度聚合行（「预排课程」sheet 按 结算月 × 老师 聚合）。
 *
 * 口径（这里改过，之前的算法是错的）：
 *  - 「预排课程」是**排课导出**，不是扣费流水。整表 6687 行里 2801 行是空占位，
 *    还有 333 行「未上课」。以前这里不分状态直接相加，等于把「排了但没上」的课时算成课耗，
 *    所以 2026-11 会显示 2054h，而真正扣掉的只有 2042h。
 *  - 现在只把 课程状态=已结算 的行计入课耗（sessions / scheduledHours / actualHours），
 *    未结算的行单独进 unsettled / unsettledHours，只用来算排课执行率，不进课耗。
 *  - 归月用**扣费时间**（财务认账的口径），没有扣费时间才退回上课日期。
 */
export interface ConsumptionMonthlyRow {
  /** 结算月（扣费时间优先，缺失时用上课日期） */
  month: string;
  teacher: string;
  /** 已结算课次 */
  sessions: number;
  /** 已结算课次的预排小时（计划） */
  scheduledHours: number;
  /** 已结算课次的实扣小时 = 课耗 */
  actualHours: number;
  /** 未结算课次（未上课 / 待核对 / 空状态），不计入课耗 */
  unsettled: number;
  /** 未结算课次的预排小时，不计入课耗 */
  unsettledHours: number;
}

/** 课程状态里算「已结算」的写法；其余一律视为未结算，宁可少算不虚增 */
const SETTLED_STATUSES = new Set(['已结算', '已扣费', '结算完成']);

export function parseConsumptionMonthly(workbook: ExcelJS.Workbook): ConsumptionMonthlyRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.consumption.aliases);
  if (!ws) return [];
  const headerMap = buildHeaderMap(ws, 1, false);
  const col = {
    date: findCol(headerMap, ['上课日期']),
    feeTime: findCol(headerMap, ['扣费时间']),
    teacher: findCol(headerMap, ['老师姓名']),
    scheduled: findCol(headerMap, ['预排小时']),
    actual: findCol(headerMap, ['实际小时']),
    status: findCol(headerMap, ['课程状态']),
  };
  if (col.date === null || col.teacher === null) return [];
  interface Bucket {
    teacher: string;
    sessions: number;
    scheduled: number;
    actual: number;
    unsettled: number;
    unsettledHours: number;
  }
  const agg = new Map<string, Bucket>();
  for (let r = 2; r <= ws.rowCount; r++) {
    const date = readCell(ws, r, col.date);
    const teacher = readCell(ws, r, col.teacher);
    if (date === null || teacher === null) continue;
    const feeTime = col.feeTime !== null ? readCell(ws, r, col.feeTime) : null;
    const month = String(feeTime ?? date).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const key = month + '|' + String(teacher);
    let bucket = agg.get(key);
    if (!bucket) {
      bucket = { teacher: String(teacher), sessions: 0, scheduled: 0, actual: 0, unsettled: 0, unsettledHours: 0 };
      agg.set(key, bucket);
    }
    const s = col.scheduled !== null ? toNum(readCell(ws, r, col.scheduled)) : null;
    const a = col.actual !== null ? toNum(readCell(ws, r, col.actual)) : null;
    const status = col.status !== null ? String(readCell(ws, r, col.status) ?? '').trim() : '';
    if (SETTLED_STATUSES.has(status)) {
      bucket.sessions += 1;
      if (s !== null) bucket.scheduled += s;
      if (a !== null) bucket.actual += a;
    } else {
      bucket.unsettled += 1;
      if (s !== null) bucket.unsettledHours += s;
    }
  }
  const rows: ConsumptionMonthlyRow[] = [];
  for (const [key, b] of Array.from(agg.entries()).sort()) {
    rows.push({
      month: key.split('|')[0],
      teacher: b.teacher,
      sessions: b.sessions,
      scheduledHours: Math.round(b.scheduled * 10) / 10,
      actualHours: Math.round(b.actual * 10) / 10,
      unsettled: b.unsettled,
      unsettledHours: Math.round(b.unsettledHours * 10) / 10,
    });
  }
  return rows;
}

/**
 * 课次流水（「预排课程」sheet 逐节事实）。
 *
 * 和 parseConsumptionMonthly 的关系：那个是「月 × 老师」的聚合视图，只够看总量和老师分配，
 * 看不出「谁上周有课、这周没排课」；产品（1对1 / 1对多）维度也丢了。这里保留逐节明细，
 * 供经营看板按产品拆课时、按周比排课、按课程 ID 数科次（1对多一节课多行学生、课程 ID 相同）。
 *
 * 注意「预排课程」是排课导出：整行空白的占位行必须跳过（本导出 6687 行里 2823 行是空），
 * 状态可能是「已结算」「未上课」或空。空行与空状态不能当课耗，但保留 status 让上层分辨。
 */
export interface LessonSessionRow {
  courseId: string | null;
  /** YYYY-MM-DD；解析不出日期时为 null */
  lessonDate: string | null;
  /** YYYY-MM；扣费时间优先（财务认账口径），缺失时退回上课日期 */
  lessonMonth: string | null;
  studentId: string | null;
  studentName: string;
  grade: string | null;
  manager: string | null;
  teacher: string | null;
  subjectGroup: string | null;
  subject: string | null;
  productType: string | null;
  scheduledHours: number | null;
  actualHours: number | null;
  status: string | null;
  attendance: string | null;
  sourceRow: number;
}

/** 上课日期有多种写法：Date 已被 readCell 格式化成 YYYY-MM-DD，字符串可能是 / 或 . 分隔 */
function lessonDateOf(value: string | number | null): string | null {
  if (value === null) return null;
  if (typeof value === 'number') {
    // Excel 日期序列号：1900 基准，25569 是 1970-01-01。只在合理区间内换算，避免把课时数当日期
    if (value < 20000 || value > 80000) return null;
    const d = new Date(Math.round((value - 25569) * 86400000));
    const pad = (n: number) => String(n).padStart(2, '0');
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  const m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(value.trim());
  if (!m) return null;
  const pad = (n: string) => n.padStart(2, '0');
  return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
}

export function parseLessonSessions(workbook: ExcelJS.Workbook): LessonSessionRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.consumption.aliases);
  if (!ws) return [];
  const headerMap = buildHeaderMap(ws, 1, false);
  const col = {
    courseId: findCol(headerMap, ['课程ID']),
    date: findCol(headerMap, ['上课日期']),
    manager: findCol(headerMap, ['学管姓名']),
    teacher: findCol(headerMap, ['老师姓名']),
    student: findCol(headerMap, ['学生姓名']),
    studentId: findCol(headerMap, ['学生编号']),
    grade: findCol(headerMap, ['年级']),
    subjectGroup: findCol(headerMap, ['科组']),
    subject: findCol(headerMap, ['科目']),
    scheduled: findCol(headerMap, ['预排小时']),
    actual: findCol(headerMap, ['实际小时']),
    status: findCol(headerMap, ['课程状态']),
    attendance: findCol(headerMap, ['考勤']),
    product: findCol(headerMap, ['产品类型']),
    feeTime: findCol(headerMap, ['扣费时间']),
  };
  if (col.student === null) return [];
  const text = (row: number, c: number | null): string | null => {
    if (c === null) return null;
    const v = readCell(ws, row, c);
    if (v === null) return null;
    if (v === FORMULA_NO_CACHE) return null;
    const s = String(v).trim();
    return s === '' ? null : s;
  };
  const rows: LessonSessionRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const studentName = text(r, col.student);
    if (!studentName || studentName === '学生姓名' || studentName === '学生') continue;
    // 空占位行：既没日期也没课程状态，除了名字以外什么都没有，不算一节课
    const rawDate = col.date !== null ? readCell(ws, r, col.date) : null;
    const date = lessonDateOf(rawDate);
    const status = text(r, col.status);
    if (!date && !status) continue;
    const feeTime = col.feeTime !== null ? readCell(ws, r, col.feeTime) : null;
    const feeDate = lessonDateOf(feeTime);
    const month = (feeDate ?? date ?? '').slice(0, 7) || null;
    rows.push({
      courseId: text(r, col.courseId),
      lessonDate: date,
      lessonMonth: month && /^\d{4}-\d{2}$/.test(month) ? month : null,
      studentId: text(r, col.studentId),
      studentName,
      grade: text(r, col.grade),
      manager: text(r, col.manager),
      teacher: text(r, col.teacher),
      subjectGroup: text(r, col.subjectGroup),
      subject: text(r, col.subject),
      productType: text(r, col.product),
      scheduledHours: col.scheduled !== null ? toNum(readCell(ws, r, col.scheduled)) : null,
      actualHours: col.actual !== null ? toNum(readCell(ws, r, col.actual)) : null,
      status,
      attendance: text(r, col.attendance),
      sourceRow: r,
    });
  }
  return rows;
}

/**
 * 原始导出表解析（系统直接导出的 xlsx，不是用户加工过的总表）。
 *
 * 三张导出表与总表的差异：
 *  1. sheet 名带后缀：续科率是「续科率(5分钟)-科次明细」，总表里叫「续科率」；
 *     个人业绩统计导出后只有一个「Sheet1」。
 *  2. 列序完全不同：导出续科率 26 列（本月是否续科在第 22 列），总表续科率 61 列。
 *     所以以下解析器一律按表头文本定位列，不硬编码列号。
 *  3. 导出值是「导出那一刻系统里的真值」，不含公式。总表是用户在 Excel 里用公式裁决的结果，
 *     公式缺缓存就成空值 —— 这是看板对不上的根因。
 */
export interface SubjectRenewalRow {
  /** 学生编号，与续生率的学生编号同源，是三表唯一的硬关联键 */
  studentId: string;
  studentName: string;
  teacher: string;
  teacherNo: string | null;
  manager: string | null;
  grade: string | null;
  subjectGroup: string | null;
  /** 大科组：大数科组 / 大理科组 / 大文科组，科组的上层分组 */
  bigSubjectGroup: string | null;
  subject: string | null;
  remainingHours: number | null;
  remainingSegment: string | null;
  lastMonthSubjectStatus: string | null;
  courseProduct: string | null;
  /** 本月是否续科：是=1 否=0；导出里非「是/否」（空、未知）一律 null，不猜 */
  subjectRenewed: number | null;
  renewProduct: string | null;
  renewHours: number | null;
  sourceRow: number;
}

function toYesNo(v: string | number | null): number | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (t === '是') return 1;
  if (t === '否') return 0;
  return null;
}

/** 按表头文本取列：关键词按序命中即取，全不中返回 null */
function colByKeywords(headerMap: Map<string, number>, keywords: string[]): number | null {
  for (const keyword of keywords) {
    const hit = findCol(headerMap, [keyword]);
    if (hit !== null) return hit;
  }
  return null;
}

/** 列优先于关键词：同名列存在时直接认它，避免关键词之间互相抢（学生ID / 学生 / 学生姓名） */
function colByPreferred(headerMap: Map<string, number>, name: string, keywords: string[]): number | null {
  if (headerMap.has(name)) return headerMap.get(name)!;
  return colByKeywords(headerMap, keywords);
}

const INDEX_COLS: Array<[string, string, string[]]> = [
  ['studentId', '学生ID', ['学生编号', '学号', 'studentid']],
  ['studentName', '学生', ['学生姓名']],
  ['teacher', '老师', ['授课教师', '教师']],
  ['teacherNo', '老师工号', []],
  ['manager', '学管师', []],
  ['grade', '年级', []],
  ['subjectGroup', '科组', []],
  ['bigSubjectGroup', '大科组', []],
  ['subject', '科目', []],
  ['remainingHours', '月初科目剩余小时', ['剩余小时']],
  ['remainingSegment', '剩余小时分段', []],
  ['lastMonthSubjectStatus', '上月末科目状态', []],
  ['courseProduct', '课消产品类别', []],
  ['subjectRenewed', '本月是否续科', []],
  ['renewProduct', '续费产品类别', ['续费产品']],
  ['renewHours', '续费小时', []],
];

/** 前 5 行里找表头行：同时出现「学生」和「科目」的那一行 */
function sniffHeaderRow(ws: ExcelJS.Worksheet, required: string[], maxRow = 5): number {
  for (let r = 1; r <= Math.min(maxRow, ws.rowCount); r++) {
    const texts = headerTexts(ws, r);
    if (required.every((word) => texts.some((text) => text.includes(word)))) return r;
  }
  return 0;
}

/**
 * 解析系统导出的「续科率(5分钟)-科次明细」。粒度是 学生×科目，一名学生可有多行。
 * 表头行在前 5 行内嗅探，避免导出模板加标题行就整体失效。
 */
export function parseXukeDetail(workbook: ExcelJS.Workbook): SubjectRenewalRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.xuke.aliases, SHEET_ALIASES.xuke.fingerprints);
  if (!ws) return [];
  const headerRow = sniffHeaderRow(ws, ['学生', '科目']);
  if (headerRow === 0) return [];
  const headerMap = buildHeaderMap(ws, headerRow, false);
  const cols = new Map<string, number>();
  for (const [field, name, keywords] of INDEX_COLS) {
    const col = colByPreferred(headerMap, name, keywords);
    if (col !== null) cols.set(field, col);
  }
  // 同名表头并排两个块时，INDEX_COLS 的精确匹配会固定取最左那块；
  // 用按数据挑出来的块覆盖这五列，避免读到未回填的旧快照。
  const block = resolveXukeColumns(ws);
  if (block) {
    // 整块覆盖，不是只覆盖五列：科目/年级/学管等若还取左块列号，
    // 就会出现「右块的学生ID + 左块的科目」，一行数据横跨两张快照。
    for (const [field, col] of block.block) cols.set(field, col);
    cols.set('teacher', block.teacher);
    cols.set('studentName', block.student);
    cols.set('studentId', block.studentId);
    cols.set('subjectRenewed', block.renewed);
    cols.set('prepaid', block.prepaid);
  }
  if (!cols.has('studentId') || !cols.has('studentName')) return [];

  const text = (row: number, field: string): string | null => {
    const col = cols.get(field);
    if (col === undefined) return null;
    // 占位符（'-'/'未知'/'空'）是「没填」，不是「填了这么个值」
    return textOrNull(readCell(ws, row, col));
  };
  const num = (row: number, field: string): number | null => {
    const col = cols.get(field);
    if (col === undefined) return null;
    return toNum(readCell(ws, row, col));
  };
  const rows: SubjectRenewalRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const studentName = text(r, 'studentName');
    if (!studentName || studentName === '学生') continue;
    // 学生ID 是这张表在三表里唯一的身份锚点，缺了就丢掉：不能靠姓名补，同名会串行
    const studentId = toIdentifier(text(r, 'studentId'));
    if (!studentId) continue;
    // 公式填充残迹：ID 是 0 且姓名也是 0（或根本没有科目），不是一条学生记录
    if (isZeroToken(studentId) && (isZeroToken(studentName) || !text(r, 'subject'))) continue;
    rows.push({
      studentId,
      studentName,
      teacher: text(r, 'teacher') ?? '',
      teacherNo: text(r, 'teacherNo'),
      manager: text(r, 'manager'),
      grade: text(r, 'grade'),
      subjectGroup: text(r, 'subjectGroup'),
      bigSubjectGroup: text(r, 'bigSubjectGroup'),
      subject: text(r, 'subject'),
      remainingHours: num(r, 'remainingHours'),
      remainingSegment: text(r, 'remainingSegment'),
      lastMonthSubjectStatus: text(r, 'lastMonthSubjectStatus'),
      courseProduct: text(r, 'courseProduct'),
      subjectRenewed: toYesNo(text(r, 'subjectRenewed')),
      renewProduct: text(r, 'renewProduct'),
      renewHours: num(r, 'renewHours'),
      sourceRow: r,
    });
  }
  return rows;
}

/** 续生率导出的一行（学生粒度）：这里同时取出「本月是否续费」与续费时间，用于与学生×科目联查 */
export interface StudentRenewalRow {
  studentId: string;
  studentName: string;
  manager: string | null;
  grade: string | null;
  firstEnrollDate: string | null;
  enrollDays: number | null;
  coef: number | null;
  type: string | null;
  courseProduct: string | null;
  classLast1: number | null;
  classLast2: number | null;
  renewed: number | null;
  renewTime: string | null;
  sourceRow: number;
}

const FUNNEL_EXPORT_COLS: Array<[string, string[]]> = [
  ['studentId', ['学生编号', '学生ID']],
  ['studentName', ['学生']],
  ['manager', ['学管师']],
  ['grade', ['年级']],
  ['firstEnrollDate', ['首次报读个性化日期', '首次报读']],
  ['enrollDays', ['报读时长']],
  ['coef', ['系数']],
  ['type', ['类型']],
  ['courseProduct', ['课消产品']],
  ['classLast1', ['上1个月是否有课消', '上1个月']],
  ['classLast2', ['上2个月是否有课消', '上2个月']],
  ['renewed', ['本月是否续费']],
  ['renewTime', ['续费时间']],
];

/**
 * 解析系统导出的「续生率-学生明细(实时)」（学生粒度，学生编号唯一）。
 * 这一张是把续科率里的「学生ID」翻译成「这个人到底续没续」的唯一依据。
 */
export function parseStudentRenewalDetail(workbook: ExcelJS.Workbook): StudentRenewalRow[] {
  const ws = findSheet(workbook, SHEET_ALIASES.funnel.aliases, SHEET_ALIASES.funnel.fingerprints);
  if (!ws) return [];
  // 用「学生编号 / 学生ID」判定表头行：用 ['学生'] 会把首行数据「学生A」当表头
  let headerRow = 0;
  for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
    const texts = headerTexts(ws, r);
    if (texts.some((t) => t === '学生编号' || t === '学生ID')) {
      headerRow = r;
      break;
    }
  }
  if (headerRow === 0) return [];
  const headerMap = buildHeaderMap(ws, headerRow, false);
  const cols = new Map<string, number>();
  for (const [field, keywords] of FUNNEL_EXPORT_COLS) {
    const col = colByKeywords(headerMap, keywords);
    if (col !== null) cols.set(field, col);
  }
  if (!cols.has('studentId') || !cols.has('studentName')) return [];

  const text = (row: number, field: string, col: number): string | null => {
    void field;
    return textOrNull(readCell(ws, row, col));
  };
  // 可选列一律按「有没有定位到列」判空，绝不把缺列写成列号 0 —— getCell(0) 会抛越界而不是返回 null。
  const optText = (row: number, field: string): string | null => {
    const c = cols.get(field);
    return c === undefined ? null : textOrNull(readCell(ws, row, c));
  };
  const optNum = (row: number, field: string): number | null => {
    const c = cols.get(field);
    return c === undefined ? null : toNum(readCell(ws, row, c));
  };
  const optYesNo = (row: number, field: string): number | null => {
    const c = cols.get(field);
    return c === undefined ? null : toYesNo(text(row, field, c));
  };
  const rows: StudentRenewalRow[] = [];
  const idCol = cols.get('studentId')!;
  const nameCol = cols.get('studentName')!;
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const studentName = text(r, 'studentName', nameCol);
    if (!studentName || studentName === '学生') continue;
    const studentId = toIdentifier(readCell(ws, r, idCol)) ?? '';
    // 公式整列下拉的残迹行（ID 与姓名都是 0）不是学生
    if (isZeroToken(studentId) && isZeroToken(studentName)) continue;
    rows.push({
      studentId,
      studentName,
      manager: optText(r, 'manager'),
      grade: optText(r, 'grade'),
      firstEnrollDate: optText(r, 'firstEnrollDate'),
      enrollDays: optNum(r, 'enrollDays'),
      coef: optNum(r, 'coef'),
      type: optText(r, 'type'),
      courseProduct: optText(r, 'courseProduct'),
      classLast1: optYesNo(r, 'classLast1'),
      classLast2: optYesNo(r, 'classLast2'),
      renewed: optYesNo(r, 'renewed'),
      renewTime: optText(r, 'renewTime'),
      sourceRow: r,
    });
  }
  return rows;
}

export type RenewalIssueSeverity = 'warning' | 'error';

export interface RenewalQualityIssue {
  errorType: string;
  severity: RenewalIssueSeverity;
  sheetName: string | null;
  rowNumber: number | null;
  columnNumber: number | null;
  fieldName: string | null;
  errorMessage: string;
  details?: Record<string, string | number | boolean | null>;
}

const MAX_QUALITY_ISSUES = 500;

function pushQualityIssue(issues: RenewalQualityIssue[], issue: RenewalQualityIssue): void {
  if (issues.length < MAX_QUALITY_ISSUES) issues.push(issue);
}

function formulaProblem(
  ws: ExcelJS.Worksheet,
  row: number,
  col: number,
): 'formula_cache_missing' | 'formula_error' | null {
  const cell = ws.getRow(row).getCell(col);
  const raw = cell.value;
  const value = raw !== null && typeof raw === 'object' ? (raw as unknown as Record<string, unknown>) : null;
  const model = cell.model as typeof cell.model & { sharedFormula?: string };
  const hasFormula = Boolean(model.formula || model.sharedFormula || value?.formula || value?.sharedFormula);
  if (!hasFormula) return null;

  const result = value && 'result' in value ? value.result : model.result;
  if (typeof result === 'string' && result.trim().startsWith('#')) return 'formula_error';
  if (result !== null && typeof result === 'object' && 'error' in result) return 'formula_error';
  if (result === null || result === undefined) return 'formula_cache_missing';
  return null;
}

function collectFormulaIssue(
  issues: RenewalQualityIssue[],
  ws: ExcelJS.Worksheet,
  row: number,
  col: number | null,
  fieldName: string,
): void {
  if (!col) return;
  const problem = formulaProblem(ws, row, col);
  if (!problem) return;
  pushQualityIssue(issues, {
    errorType: problem,
    severity: 'warning',
    sheetName: ws.name,
    rowNumber: row,
    columnNumber: col,
    fieldName,
    errorMessage:
      problem === 'formula_error' ? '公式返回错误值，相关字段按空值导入' : '公式缺少缓存结果，相关字段按空值导入',
  });
}

/**
 * 对实际参与导入的区域做质量检查。只输出 Sheet/行/列/字段定位，
 * 不把教师或学生姓名写进错误消息与 details，避免错误清单泄露身份。
 */
export function inspectRenewalWorkbookQuality(
  workbook: ExcelJS.Workbook,
  teacherRows: TeacherStatsRow[],
  managerRows: ManagerPerfRow[],
  funnelRows: FunnelRow[],
): RenewalQualityIssue[] {
  const issues: RenewalQualityIssue[] = [];
  if (workbook.worksheets.length === 0) {
    pushQualityIssue(issues, {
      errorType: 'empty_workbook',
      severity: 'error',
      sheetName: null,
      rowNumber: null,
      columnNumber: null,
      fieldName: null,
      errorMessage: '工作簿为空，未找到可导入的数据',
    });
    return issues;
  }

  const teacherSheets = TAB_CONFIGS.map((cfg) => ({
    cfg,
    ws: workbook.getWorksheet(cfg.sheet) || workbook.getWorksheet(cfg.sheet.trim()),
  })).filter((item): item is { cfg: TabConfig; ws: ExcelJS.Worksheet } => Boolean(item.ws));
  const wsFunnel = findSheet(workbook, SHEET_ALIASES.funnel.aliases);
  const wsManagerStudents = findSheet(workbook, SHEET_ALIASES.managerStudents.aliases);
  const wsPerf = findSheet(workbook, SHEET_ALIASES.managerPerf.aliases);

  if (teacherSheets.length === 0) {
    pushQualityIssue(issues, {
      errorType: 'missing_sheet',
      severity: 'error',
      sheetName: null,
      rowNumber: null,
      columnNumber: null,
      fieldName: null,
      errorMessage: '缺少全部教师统计 Sheet，至少需要提供一个教师统计表',
    });
  }
  if (!wsFunnel && !wsManagerStudents) {
    pushQualityIssue(issues, {
      errorType: 'missing_sheet',
      severity: 'error',
      sheetName: '续生率',
      rowNumber: null,
      columnNumber: null,
      fieldName: null,
      errorMessage: '缺少续生率 Sheet，且没有可回退的学管学生 Sheet',
    });
  }
  if (!wsPerf) {
    pushQualityIssue(issues, {
      errorType: 'missing_sheet',
      severity: 'error',
      sheetName: '学管业绩统计表',
      rowNumber: null,
      columnNumber: null,
      fieldName: null,
      errorMessage: '缺少必需的学管业绩统计表 Sheet',
    });
  }

  // 固定列来源兼容旧模板的无表头布局；一旦出现可识别表头，就校验其关键列完整性。
  const validateFixedHeaders = (
    ws: ExcelJS.Worksheet,
    headerRow: number,
    twoRows: boolean,
    specs: Array<{ field: string; col: number; keywords: string[] }>,
  ): void => {
    const values = new Map(
      specs.map((spec) => {
        const top = readHeader(ws, headerRow, spec.col);
        const sub = twoRows ? readHeader(ws, headerRow + 1, spec.col) : '';
        return [spec.field, top === sub ? top : [top, sub].filter(Boolean).join('')];
      }),
    );
    const hasRecognizedHeader = specs.some((spec) => {
      const value = values.get(spec.field) ?? '';
      return spec.keywords.some((keyword) => value.includes(normHeader(keyword)));
    });
    if (!hasRecognizedHeader) return;
    for (const spec of specs) {
      const value = values.get(spec.field) ?? '';
      if (spec.keywords.some((keyword) => value.includes(normHeader(keyword)))) continue;
      pushQualityIssue(issues, {
        errorType: 'missing_header',
        severity: 'error',
        sheetName: ws.name,
        rowNumber: headerRow,
        columnNumber: spec.col,
        fieldName: spec.field,
        errorMessage: `固定布局 Sheet 缺少必需表头字段 ${spec.field}`,
      });
    }
  };
  if (wsFunnel) {
    validateFixedHeaders(wsFunnel, 1, false, [
      { field: 'manager_name', col: FUNNEL_COLS.manager_name, keywords: ['学管'] },
      { field: 'student_id', col: FUNNEL_COLS.student_id, keywords: ['学生编号', '学生ID', '学号'] },
      { field: 'student_name', col: FUNNEL_COLS.student_name, keywords: ['学生', '姓名'] },
    ]);
  }
  if (wsPerf) {
    validateFixedHeaders(wsPerf, 3, true, [
      { field: 'manager_name', col: PERF_COLS.manager_name, keywords: ['学管'] },
      { field: 'renewed_count', col: PERF_COLS.renewed_count, keywords: ['续生数'] },
    ]);
  }

  const teacherBySource = new Map(teacherRows.map((row) => [`${row.tab}:${row.sourceRow}`, row]));
  for (const { cfg, ws } of teacherSheets) {
    const headerMap = buildHeaderMap(ws, cfg.headerRow);
    const colOf: Record<string, number | null> = {};
    for (const [field, keywords] of Object.entries(cfg.fields)) {
      colOf[field] = findCol(headerMap, keywords);
      collectFormulaIssue(issues, ws, cfg.headerRow, colOf[field], field);
    }
    for (const field of ['teacher_name', 'base_count', 'renewed_count']) {
      if (colOf[field]) continue;
      pushQualityIssue(issues, {
        errorType: 'missing_header',
        severity: 'error',
        sheetName: ws.name,
        rowNumber: cfg.headerRow,
        columnNumber: null,
        fieldName: field,
        errorMessage: `教师统计 Sheet 缺少必需表头字段 ${field}`,
      });
    }
    const extraCols = Object.fromEntries(
      Object.entries(cfg.extra).map(([field, keywords]) => [field, findCol(headerMap, keywords)]),
    ) as Record<string, number | null>;

    for (let r = cfg.dataStartRow; r <= ws.rowCount; r++) {
      const teacherName = colOf.teacher_name ? readCell(ws, r, colOf.teacher_name) : null;
      if (typeof teacherName === 'string' && ['数学组', '文科组', '理综组', '学习中心'].includes(teacherName)) break;
      const metricColumns = Object.entries(colOf).filter(
        ([field]) => !['teacher_name', 'teacher_no', 'subject_group'].includes(field),
      );
      if (typeof teacherName !== 'string' || teacherName === '') {
        if (metricColumns.some(([, col]) => col && readCell(ws, r, col) !== null)) {
          pushQualityIssue(issues, {
            errorType: 'empty_key_data',
            severity: 'error',
            sheetName: ws.name,
            rowNumber: r,
            columnNumber: colOf.teacher_name,
            fieldName: 'teacher_name',
            errorMessage: '明细行存在指标数据，但教师关键字段为空',
          });
        }
        continue;
      }

      for (const [field, col] of [...Object.entries(colOf), ...Object.entries(extraCols)]) {
        collectFormulaIssue(issues, ws, r, col, field);
      }

      // 与网格解析使用相同的完整 80 列范围；空白分隔的状态区块不属于截断。
      const gridEnd = cfg.gridStartCol + 80;
      for (let col = cfg.gridStartCol; col < gridEnd; col++) {
        collectFormulaIssue(issues, ws, r, col, 'student_grid');
      }
      for (let col = gridEnd; col <= ws.columnCount; col++) {
        collectFormulaIssue(issues, ws, r, col, 'student_grid');
        const name = readCell(ws, r, col);
        if (typeof name !== 'string' || name === '') continue;
        pushQualityIssue(issues, {
          errorType: 'grid_truncated',
          severity: 'warning',
          sheetName: ws.name,
          rowNumber: r,
          columnNumber: col,
          fieldName: 'student_grid',
          errorMessage: '学生网格超出 80 列解析范围，后续内容未完整导入',
          details: { gridColumnLimit: 80 },
        });
        break;
      }

      const parsed = teacherBySource.get(`${cfg.tab}:${r}`);
      // 课时网格只包含课时分段内的学生关系，基数则覆盖全部在读学生，
      // 两者本就不同口径；其余 tab 的网格应与教师基数逐行对账。
      if (cfg.tab !== 'hours' && parsed && parsed.baseCount !== null && parsed.baseCount !== parsed.students.length) {
        pushQualityIssue(issues, {
          errorType: 'summary_detail_mismatch',
          severity: 'warning',
          sheetName: ws.name,
          rowNumber: r,
          columnNumber: colOf.base_count,
          fieldName: 'base_count',
          errorMessage: '教师汇总学生基数与学生网格明细数量不一致',
          details: { summaryCount: parsed.baseCount, detailCount: parsed.students.length },
        });
      }
    }
  }

  if (wsPerf) {
    const managerBySource = new Map(managerRows.map((row) => [row.sourceRow, row]));
    for (let r = 5; r <= wsPerf.rowCount; r++) {
      const managerName = readCell(wsPerf, r, PERF_COLS.manager_name);
      if (managerName === '合计' || managerName === '学习中心') break;
      const hasMetrics = Object.entries(PERF_COLS).some(
        ([field, col]) => field !== 'manager_name' && readCell(wsPerf, r, col) !== null,
      );
      if (typeof managerName !== 'string' || managerName === '') {
        if (hasMetrics) {
          pushQualityIssue(issues, {
            errorType: 'empty_key_data',
            severity: 'error',
            sheetName: wsPerf.name,
            rowNumber: r,
            columnNumber: PERF_COLS.manager_name,
            fieldName: 'manager_name',
            errorMessage: '业绩明细存在指标数据，但学管关键字段为空',
          });
        }
        continue;
      }
      // 只对明细行收集公式问题，跳过汇总/附属统计块（这些通常包含 #DIV/0! 等预期内的公式错误）
      // 汇总行已在上方 break，这里只处理正常明细行
      for (const [field, col] of Object.entries(PERF_COLS)) {
        collectFormulaIssue(issues, wsPerf, r, col, field);
      }
      const parsed = managerBySource.get(r);
      if (parsed && parsed.renewedCount !== null) {
        const detailCount = funnelRows.filter(
          (row) => row.managerName === parsed.managerName && row.renewed === 1,
        ).length;
        if (parsed.renewedCount !== detailCount) {
          pushQualityIssue(issues, {
            errorType: 'summary_detail_mismatch',
            severity: 'warning',
            sheetName: wsPerf.name,
            rowNumber: r,
            columnNumber: PERF_COLS.renewed_count,
            fieldName: 'renewed_count',
            errorMessage: '学管汇总续生数与续生率明细续费人数不一致',
            details: { summaryCount: parsed.renewedCount, detailCount },
          });
        }
      }
    }
  }

  if (wsFunnel) {
    for (let r = 2; r <= wsFunnel.rowCount; r++) {
      const studentName = readCell(wsFunnel, r, FUNNEL_COLS.student_name);
      const studentId = readCell(wsFunnel, r, FUNNEL_COLS.student_id);
      const managerName = readCell(wsFunnel, r, FUNNEL_COLS.manager_name);
      if (typeof studentName !== 'string' || studentName === '') {
        if (studentId !== null || managerName !== null) {
          pushQualityIssue(issues, {
            errorType: 'empty_key_data',
            severity: 'error',
            sheetName: wsFunnel.name,
            rowNumber: r,
            columnNumber: FUNNEL_COLS.student_name,
            fieldName: 'student_name',
            errorMessage: '续生率明细存在关联数据，但学生关键字段为空',
          });
        }
        continue;
      }
      for (const [field, col] of Object.entries(FUNNEL_COLS)) {
        collectFormulaIssue(issues, wsFunnel, r, col, field);
      }
      if (typeof managerName !== 'string' || managerName === '') {
        pushQualityIssue(issues, {
          errorType: 'empty_key_data',
          severity: 'warning',
          sheetName: wsFunnel.name,
          rowNumber: r,
          columnNumber: FUNNEL_COLS.manager_name,
          fieldName: 'manager_name',
          errorMessage: '续生率明细的学管字段为空，该记录进入未分配分组',
        });
      }
    }
  }

  if (teacherRows.length === 0) {
    pushQualityIssue(issues, {
      errorType: 'empty_key_data',
      severity: 'error',
      sheetName: teacherSheets[0]?.ws.name ?? null,
      rowNumber: null,
      columnNumber: null,
      fieldName: 'teacher_name',
      errorMessage: '教师统计 Sheet 没有可导入的教师明细',
    });
  }
  if (managerRows.length === 0) {
    pushQualityIssue(issues, {
      errorType: 'empty_key_data',
      severity: 'error',
      sheetName: wsPerf?.name ?? '学管业绩统计表',
      rowNumber: null,
      columnNumber: null,
      fieldName: 'manager_name',
      errorMessage: '学管业绩统计表没有可导入的学管明细',
    });
  }
  if (funnelRows.length === 0) {
    pushQualityIssue(issues, {
      errorType: 'empty_key_data',
      severity: 'error',
      sheetName: wsFunnel?.name ?? wsManagerStudents?.name ?? '续生率',
      rowNumber: null,
      columnNumber: null,
      fieldName: 'student_name',
      errorMessage: '续生率及回退来源均没有可导入的学生明细',
    });
  }
  return issues;
}

/**
 * 从续生率 sheet 标题区抽取统计月份与学习中心名。
 * 纯函数、无模块级状态（多次上传/测试不会串数据）。
 * 标题区在前 3 行，扫一遍找「XX学习中心」和「YYYY年MM月」。
 */
function parseMonthText(text: string): string | null {
  const m = text.match(/(\d{4})\s*[-年/.]?\s*(\d{1,2})\s*月?/);
  if (!m) return null;
  const month = Number(m[2]);
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  return m[1] + '-' + String(month).padStart(2, '0');
}

/**
 * 从数据行读「统计月份 / 月份」列。
 * 这一列是导出时逐行写入的真值（如 2026-12月）；标题区的「26-27年秋寒续生统计(26/11/27)」
 * 是导出时间戳，把 11 月读成统计月份会整体错一个月。所以数据列优先，标题只兜底。
 */
function readDataMeta(
  ws: ExcelJS.Worksheet,
  monthHeader: string,
  centerHeader: string,
): { statMonth: string | null; centerName: string | null } | null {
  for (let headerRow = 1; headerRow <= Math.min(3, ws.rowCount); headerRow++) {
    const headerMap = buildHeaderMap(ws, headerRow, false);
    if (!headerMap.has(monthHeader)) continue;
    const monthCol = headerMap.get(monthHeader)!;
    const centerCol = headerMap.get(centerHeader);
    let statMonth: string | null = null;
    let centerName: string | null = null;
    for (let r = headerRow + 1; r <= Math.min(ws.rowCount, headerRow + 20); r++) {
      if (!statMonth) {
        const v = readCell(ws, r, monthCol);
        if (typeof v === 'string' || typeof v === 'number') statMonth = parseMonthText(String(v));
      }
      if (!centerName && centerCol !== undefined) {
        const v = textOrNull(readCell(ws, r, centerCol));
        if (v && v.includes('学习中心')) centerName = v;
      }
      if (statMonth && centerName) break;
    }
    if (statMonth || centerName) return { statMonth, centerName };
  }
  return null;
}

export function extractReportMeta(workbook: ExcelJS.Workbook): { statMonth: string | null; centerName: string | null } {
  const fromXuke = (() => {
    const ws = findSheet(workbook, SHEET_ALIASES.xuke.aliases, SHEET_ALIASES.xuke.fingerprints);
    return ws ? readDataMeta(ws, '统计月份', '学习中心') : null;
  })();
  const fromFunnel = (() => {
    const ws = findSheet(workbook, SHEET_ALIASES.funnel.aliases, SHEET_ALIASES.funnel.fingerprints);
    return ws ? readDataMeta(ws, '月份', '学习中心') : null;
  })();
  const dataStatMonth = fromXuke?.statMonth ?? fromFunnel?.statMonth ?? null;
  const dataCenterName = fromXuke?.centerName ?? fromFunnel?.centerName ?? null;
  if (dataStatMonth && dataCenterName) return { statMonth: dataStatMonth, centerName: dataCenterName };
  const fallback = extractTitleMeta(workbook);
  return {
    statMonth: dataStatMonth ?? fallback.statMonth,
    centerName: dataCenterName ?? fallback.centerName,
  };
}

function extractTitleMeta(workbook: ExcelJS.Workbook): { statMonth: string | null; centerName: string | null } {
  const wsTitle = workbook.getWorksheet('教师统计表(激励)') || workbook.getWorksheet('教师统计表 (学段)');
  if (wsTitle) {
    for (let r = 1; r <= Math.min(3, wsTitle.rowCount); r++) {
      for (let col = 1; col <= Math.min(wsTitle.columnCount, 20); col++) {
        const v = readCell(wsTitle, r, col);
        if (typeof v !== 'string' || v.length < 4) continue;
        if (!v.includes('学习中心')) continue;
        const cm = v.match(/([一-龥A-Za-z0-9]{2,12}学习中心)/);
        const centerName = cm ? cm[1] : null;
        let statMonth = null;
        const mm1 = v.match(/(\d{2})-(\d{2})秋寒/);
        if (mm1) statMonth = '20' + mm1[1] + '-' + mm1[2];
        const mm2 = v.match(/(\d{4})年(\d{1,2})月/);
        if (mm2) statMonth = mm2[1] + '-' + String(mm2[2]).padStart(2, '0');
        if (!statMonth) {
          const mm3 = v.match(/\((\d{2})\/(\d{2})\/(\d{2})/);
          if (mm3) statMonth = '20' + mm3[1] + '-' + mm3[2];
        }
        if (statMonth && centerName) return { statMonth, centerName };
      }
    }
  }

  const ws = findSheet(workbook, SHEET_ALIASES.funnel.aliases);
  if (!ws) return { statMonth: null, centerName: null };

  let statMonth = null;
  let centerName = null;

  const maxCol = Math.min(ws.columnCount, 97);
  for (let r = 1; r <= Math.min(3, ws.rowCount); r++) {
    for (let col = 1; col <= maxCol; col++) {
      const v = readCell(ws, r, col);
      if (typeof v !== 'string' || v.length < 4) continue;
      if (!centerName) {
        const cm = v.match(/([一-龥A-Za-z0-9]{2,12}学习中心)/);
        if (cm) centerName = cm[1];
      }
      if (!statMonth) {
        const mm = v.match(/(\d{4})年(\d{1,2})月/);
        if (mm) statMonth = mm[1] + '-' + String(mm[2]).padStart(2, '0');
      }
      if (statMonth && centerName) break;
    }
  }

  return { statMonth, centerName };
}
