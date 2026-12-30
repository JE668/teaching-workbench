import { renewalDb } from '../renewal/db.js';

/**
 * 教学服务 3S 的科组拆分与未完成清单。
 *
 * 指标卡读的是 renewal_metric_fact（按月汇总），这里读的是 teaching_fetch_row
 * 的原始明细：只有明细才知道一行属于数学组还是文科组、哪个学生还没交。
 * 同一张表重跑会生成新批次，取「覆盖这个月的最新一批」，避免把旧批次算两遍。
 */

export const TEACHING_MODELS = [
  { key: 'feedback', label: '课堂反馈', mustKey: 'mustUploadNum', doneKey: 'uploadNum', pendingKey: 'notUploadNum' },
  // 教学平台原始明细实际字段是 mustUploadNum / uploadNum（与课堂反馈同名），不是汇总表里的 planNum / finishNum。
  { key: 'tutorplan', label: '个辅方案', mustKey: 'mustUploadNum', doneKey: 'uploadNum', pendingKey: 'notUploadNum' },
  {
    key: 'evaluate_analysis',
    label: '阶段评估',
    mustKey: 'mustUploadNum',
    doneKey: 'uploadNum',
    pendingKey: 'notUploadNum',
  },
  { key: 'prepare', label: '课前备课', mustKey: 'mustUploadNum', doneKey: 'uploadNum', pendingKey: 'notUploadNum' },
] as const;

export type TeachingModelKey = (typeof TEACHING_MODELS)[number]['key'];

export interface TeachingBlock {
  code: TeachingModelKey;
  label: string;
  must: number;
  done: number;
  /** 未完成缺口（应完成 − 已完成），和矩阵同一口径，可直接定位到欠得最多的格子。 */
  missing: number;
  rate: number | null;
}

export interface TeachingGroup {
  key: string;
  label: string;
  rows: number;
  must: number;
  done: number;
  rate: number | null;
  blocks: TeachingBlock[];
}

export interface TeachingUnfinishedItem {
  model: TeachingModelKey;
  label: string;
  group: string;
  /** 校区：明细自带 campusName 优先；阶段评估/个辅方案没有校区，用同一学生其他模块的校区补，补不到记「未标注校区」。 */
  campus: string;
  teacher: string;
  student: string;
  subject: string;
  date: string;
  state: string;
  must: number;
  done: number;
  missing: number;
  /** 原始明细字段，供点击一行核对来源；不丢教学平台返回但卡片未展示的信息。 */
  raw: Record<string, unknown>;
}

export interface TeachingServiceBoard {
  month: string | null;
  hasRows: boolean;
  groups: TeachingGroup[];
  blocks: TeachingBlock[];
  /** 按老师汇总的缺口，供「先找谁补」 */
  byTeacher: Array<{ teacher: string; missing: number; count: number }>;
  unfinished: {
    total: number;
    byModel: Array<{ code: TeachingModelKey; label: string; count: number; missing: number }>;
    items: TeachingUnfinishedItem[];
    truncated: boolean;
  };
  note: string;
}

const GROUP_ORDER = ['数学组', '理综组', '文科组', '未分组'];

function numberish(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw !== 'string') return 0;
  const text = raw.replace(/[,%\s]/g, '');
  if (text === '') return 0;
  const value = Number(text);
  return Number.isFinite(value) ? value : 0;
}

function text(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : raw === null || raw === undefined ? '' : String(raw);
}

function groupOf(row: Record<string, unknown>): string {
  // 原始 3S 接口通常只给 departmentId（内部编号）和 subjectName。不能把编号原样当科组名，
  // 有明确科组名先用它，否则按科目做展示归并（不属于教师组织架构）。
  for (const raw of [text(row['科组']), text(row.departmentName), text(row.subjectGroupName)]) {
    if (raw.includes('数学')) return '数学组';
    if (raw.includes('理综') || raw.includes('物理') || raw.includes('化学') || raw.includes('生物')) return '理综组';
    if (
      raw.includes('文科') ||
      raw.includes('语文') ||
      raw.includes('英语') ||
      raw.includes('历史') ||
      raw.includes('政治') ||
      raw.includes('地理')
    )
      return '文科组';
    if (raw && /组|部门/.test(raw) && !/^\d+$/.test(raw)) return raw;
  }
  for (const raw of [text(row.subjectName), text(row['科目']), text(row.bossSubject), text(row.sectionSubjectName)]) {
    if (!raw) continue;
    if (raw.includes('数学')) return '数学组';
    if (raw.includes('物理') || raw.includes('化学') || raw.includes('生物')) return '理综组';
    if (
      raw.includes('语文') ||
      raw.includes('英语') ||
      raw.includes('历史') ||
      raw.includes('政治') ||
      raw.includes('地理')
    )
      return '文科组';
  }
  return '未分组';
}

/** 明细行自带的校区名（只有课堂反馈、课前备课这类带课次的接口才有）。 */
export function campusDirect(row: Record<string, unknown>): string {
  return text(row.campusName) || text(row['校区']) || text(row.campus) || text(row.branchName);
}

/** 跨模块补校区用的学生键：优先平台学生编号，退到姓名。 */
export function studentKeyOf(row: Record<string, unknown>): string {
  return text(row.studentExtId) || text(row['学生编号']) || text(row.studentName) || text(row['学生姓名']);
}

/** 补不到校区时的占位，前端按同一个字符串分组。 */
export const CAMPUS_UNKNOWN = '未标注校区';

function monthOfRow(row: Record<string, unknown>): string | null {
  for (const key of ['courseDate', '上课日期', 'statDate']) {
    const raw = text(row[key]);
    const hit = /^(\d{4})[-/.年](\d{1,2})/.exec(raw);
    if (hit) return hit[1] + '-' + hit[2].padStart(2, '0');
  }
  return null;
}

function latestMonth(ownerId: number): string | null {
  const row = renewalDb
    .prepare(
      "SELECT MAX(stat_month) AS month FROM renewal_metric_fact WHERE owner_id = ? AND report_code LIKE 'teaching.%'",
    )
    .get(ownerId) as { month: string | null } | undefined;
  return row?.month ?? null;
}

function batchFor(model: TeachingModelKey, month: string, ownerId: number): { id: number; rows: number } | null {
  const start = month + '-01';
  const end = month + '-31';
  const exact = renewalDb
    .prepare(
      'SELECT id, rows FROM teaching_fetch_batch WHERE owner_id = ? AND model_type = ?' +
        " AND (COALESCE(start_date, '') <> '' OR COALESCE(end_date, '') <> '')" +
        " AND (COALESCE(start_date, '') = '' OR start_date <= ?)" +
        " AND (COALESCE(end_date, '') = '' OR end_date >= ?)" +
        ' ORDER BY id DESC LIMIT 1',
    )
    .get(ownerId, model, end, start) as { id: number; rows: number } | undefined;
  if (exact) return exact;
  // 阶段评估这类没有日期区间的批次：只在创建月份对得上时兜底。
  return (
    (renewalDb
      .prepare(
        'SELECT id, rows FROM teaching_fetch_batch WHERE owner_id = ? AND model_type = ?' +
          " AND (COALESCE(start_date, '') = '' AND COALESCE(end_date, '') = '')" +
          ' AND substr(created_at, 1, 7) = ? ORDER BY id DESC LIMIT 1',
      )
      .get(ownerId, model, month) as { id: number; rows: number } | undefined) ?? null
  );
}

function rowsOf(batchId: number, month: string): Array<Record<string, unknown>> {
  const rows = renewalDb
    .prepare('SELECT payload FROM teaching_fetch_row WHERE batch_id = ? ORDER BY row_index')
    .all(batchId) as Array<{ payload: string }>;
  const parsed: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    try {
      const value = JSON.parse(row.payload) as unknown;
      if (value && typeof value === 'object') parsed.push(value as Record<string, unknown>);
    } catch {
      // 坏行跳过，不让一条 JSON 把整页打空
    }
  }
  return parsed.filter((row) => {
    const rowMonth = monthOfRow(row);
    return rowMonth === null || rowMonth === month;
  });
}

interface RowMetric {
  must: number;
  done: number;
  missing: number;
}

/** 与 teachingSync.teachingMonthFacts 的 isDone 同口径：按时/已完成/已备课，排除未、逾期、待。 */
function isDoneState(text: string): boolean {
  return /按时|已完成|已上传|已备课/.test(text) && !/未|逾期|待/.test(text);
}

/** 把教学平台实际返回的行形状归一到应完成/已完成/缺口。
 *  - 反馈：原始行没有 mustUploadNum，一行一节课，应完成 = 1，完成看 uploadNum；未按时上传也算缺口。
 *  - 备课：原始行没有 mustUploadNum/uploadNum，应完成 = 1，完成按 prepareStateName 的「线上按时备课」等状态；线下/超时不算已完成（与汇总事实一致）。
 *  - 个辅、评估：直接取 mustUploadNum / uploadNum。
 *  旧测试/旧快照若显式带 mustUploadNum，优先生效。缺口一律是应完成 − 已完成，不用 notUploadNum（它不含逾期未交）。
 */
function metricOf(row: Record<string, unknown>, model: (typeof TEACHING_MODELS)[number]): RowMetric {
  const rawMust = numberish(row[model.mustKey]);
  const rawDone = numberish(row[model.doneKey]);
  const hasUpload = Object.prototype.hasOwnProperty.call(row, model.doneKey);
  if (model.key === 'prepare' && rawMust === 0 && rawDone === 0) {
    const done = isDoneState(text(row.prepareStateName)) ? 1 : 0;
    return { must: 1, done, missing: 1 - done };
  }
  if (model.key === 'feedback' && rawMust === 0) {
    const done = hasUpload ? rawDone : isDoneState(text(row.stateName)) ? 1 : 0;
    return { must: 1, done, missing: Math.max(1 - done, 0) };
  }
  const done = hasUpload ? rawDone : isDoneState(text(row.stateName)) ? 1 : 0;
  return { must: rawMust, done, missing: Math.max(rawMust - done, 0) };
}

function rateOf(done: number, must: number): number | null {
  // 两位小数：公司 3S 系统导出的完成率就保留两位，页面直接对齐，不再自己二次取舍。
  return must > 0 ? Math.round((done / must) * 10000) / 100 : null;
}

/** 生成一页所需的科组拆分 + 未完成清单。没有明细时 groups 为空，页面据此提示重新提取。 */
export function getTeachingServiceBoard(monthInput: string | null, ownerId: number): TeachingServiceBoard {
  const month = monthInput && /^\d{4}-\d{2}$/.test(monthInput) ? monthInput : latestMonth(ownerId);
  if (!month) {
    return {
      month: null,
      hasRows: false,
      groups: [],
      blocks: [],
      byTeacher: [],
      unfinished: { total: 0, byModel: [], items: [], truncated: false },
      note: '还没有教学明细，先去「教学数据提取」跑一次。',
    };
  }

  const groupMap = new Map<string, { rows: number; metrics: Map<TeachingModelKey, RowMetric> }>();
  const items: TeachingUnfinishedItem[] = [];
  let rowCount = 0;

  // 先收全月明细再统计：阶段评估、个辅方案本身不带校区，只能靠同一学生其他模块（课堂反馈/课前备课）的
  // campusName 补出来。先扫一遍建学生→校区索引，避免漏掉「后面那个模块才带校区」的情况。
  const monthRows: Array<{ model: TeachingModelKey; row: Record<string, unknown> }> = [];
  for (const model of TEACHING_MODELS) {
    const batch = batchFor(model.key, month, ownerId);
    if (!batch) continue;
    const rows = rowsOf(batch.id, month);
    rowCount += rows.length;
    for (const row of rows) monthRows.push({ model: model.key, row });
  }
  const campusByStudent = new Map<string, string>();
  for (const entry of monthRows) {
    const campus = campusDirect(entry.row);
    const key = studentKeyOf(entry.row);
    if (campus && key && !campusByStudent.has(key)) campusByStudent.set(key, campus);
  }

  for (const model of TEACHING_MODELS) {
    const rows = monthRows.filter((entry) => entry.model === model.key).map((entry) => entry.row);
    if (rows.length === 0) continue;
    for (const row of rows) {
      const group = groupOf(row);
      const entry = groupMap.get(group) ?? { rows: 0, metrics: new Map<TeachingModelKey, RowMetric>() };
      entry.rows += 1;
      const metric = metricOf(row, model);
      const old = entry.metrics.get(model.key) ?? { must: 0, done: 0, missing: 0 };
      entry.metrics.set(model.key, {
        must: old.must + metric.must,
        done: old.done + metric.done,
        missing: old.missing + metric.missing,
      });
      groupMap.set(group, entry);

      if (metric.missing > 0) {
        items.push({
          model: model.key,
          label: model.label,
          group,
          campus: campusDirect(row) || campusByStudent.get(studentKeyOf(row)) || CAMPUS_UNKNOWN,
          teacher: text(row.teacherName) || text(row['教师姓名']) || '—',
          student: text(row.studentName) || text(row['学生姓名']) || '—',
          raw: row,
          subject: text(row.subjectName) || text(row['科目']) || '—',
          date: text(row.courseDate) || text(row['上课日期']) || '—',
          state: text(row.stateName) || text(row['状态']) || '—',
          must: metric.must,
          done: metric.done,
          missing: metric.missing,
        });
      }
    }
  }

  const groups: TeachingGroup[] = [...groupMap.entries()]
    .map(([group, entry]) => {
      const blocks = TEACHING_MODELS.map((model) => {
        const metric = entry.metrics.get(model.key);
        return {
          code: model.key,
          label: model.label,
          must: metric?.must ?? 0,
          done: metric?.done ?? 0,
          missing: metric?.missing ?? 0,
          rate: metric ? rateOf(metric.done, metric.must) : null,
        };
      });
      const must = blocks.reduce((sum, block) => sum + block.must, 0);
      const done = blocks.reduce((sum, block) => sum + block.done, 0);
      return { key: group, label: group, rows: entry.rows, must, done, rate: rateOf(done, must), blocks };
    })
    .sort((a, b) => {
      const ai = GROUP_ORDER.indexOf(a.label);
      const bi = GROUP_ORDER.indexOf(b.label);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });

  const blocks = TEACHING_MODELS.map((model) => {
    const must = groups.reduce(
      (sum, group) => sum + (group.blocks.find((block) => block.code === model.key)?.must ?? 0),
      0,
    );
    const done = groups.reduce(
      (sum, group) => sum + (group.blocks.find((block) => block.code === model.key)?.done ?? 0),
      0,
    );
    const missing = groups.reduce(
      (sum, group) => sum + (group.blocks.find((block) => block.code === model.key)?.missing ?? 0),
      0,
    );
    return { code: model.key, label: model.label, must, done, missing, rate: rateOf(done, must) };
  });

  items.sort((a, b) => b.missing - a.missing || a.date.localeCompare(b.date));
  const teacherMap = new Map<string, { missing: number; count: number }>();
  for (const item of items) {
    if (item.teacher === '—') continue;
    const old = teacherMap.get(item.teacher) ?? { missing: 0, count: 0 };
    teacherMap.set(item.teacher, { missing: old.missing + item.missing, count: old.count + 1 });
  }
  const byTeacher = [...teacherMap.entries()]
    .map(([teacher, value]) => ({ teacher, ...value }))
    .sort((a, b) => b.missing - a.missing || b.count - a.count)
    .slice(0, 10);

  const byModel = TEACHING_MODELS.map((model) => {
    const own = items.filter((item) => item.model === model.key);
    return {
      code: model.key,
      label: model.label,
      count: own.length,
      missing: own.reduce((sum, item) => sum + item.missing, 0),
    };
  });

  // 全量返回当月未完成：页面分页查看，CSV 导出当前筛选的全部记录。
  return {
    month,
    hasRows: rowCount > 0,
    groups,
    blocks,
    byTeacher,
    unfinished: {
      total: items.length,
      byModel,
      items,
      truncated: false,
    },
    note:
      rowCount === 0
        ? '这个月只有汇总指标，没有明细行；去「教学数据提取」重跑一次才能拆科组和列出未完成。'
        : '按教学平台明细行统计：一条明细里应完成 − 已完成 > 0 就算一条未完成；同一学生多节课会分行。',
  };
}
/** 3S 完成率下钻：按所选月份、当前账号、模型和科组返回原始明细行（含已完成项）。 */
export interface TeachingDetail {
  model: TeachingModelKey;
  label: string;
  month: string;
  group: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  note: string;
}

export function getTeachingDetail(
  month: string,
  ownerId: number,
  modelKey: TeachingModelKey,
  group = '校区',
): TeachingDetail {
  const model = TEACHING_MODELS.find((item) => item.key === modelKey)!;
  const headers = ['上课日期', '教师', '学生', '科目', '科组', '应完成', '已完成', '未完成', '状态', '完成判定'];
  const batch = batchFor(model.key, month, ownerId);
  if (!batch) {
    return {
      model: model.key,
      label: model.label,
      month,
      group,
      headers,
      rows: [],
      note: '这个月当前账号还没有提取' + model.label + '原始明细；先到「教学数据提取」同步后即可核对逐条记录。',
    };
  }
  const all = rowsOf(batch.id, month);
  const rows: Array<Array<string | number>> = [];
  for (const row of all) {
    const rowGroup = groupOf(row);
    if (group !== '校区' && rowGroup !== group) continue;
    const metric = metricOf(row, model);
    const state = text(row.stateName) || text(row['状态']) || text(row.prepareStateName) || '—';
    rows.push([
      text(row.courseDate) || text(row['上课日期']) || '—',
      text(row.teacherName) || text(row['教师姓名']) || '—',
      text(row.studentName) || text(row['学生姓名']) || '—',
      text(row.subjectName) || text(row['科目']) || '—',
      rowGroup,
      metric.must,
      metric.done,
      metric.missing,
      state,
      metric.must === 0 ? '无需完成' : metric.missing === 0 ? '已完成' : '未完成',
    ]);
  }
  const scope = group === '校区' ? '当前账号全部科组' : group;
  return {
    model: model.key,
    label: model.label,
    month,
    group,
    headers,
    rows,
    note:
      '来源：教学平台原始明细（批 #' +
      batch.id +
      '，' +
      scope +
      '，共 ' +
      rows.length +
      ' 条）。应完成、已完成、未完成按与完成率相同的口径逐行计算；同一学生多节课会分行。',
  };
}
