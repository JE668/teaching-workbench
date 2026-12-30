import { renewalDb } from '../../renewal/db.js';
import { log } from '../../utils/logger.js';
import { COLUMN_LABELS, COLUMN_ORDER } from './constants.js';
import { writeFacts, type MetricFactDraft } from '../../operations/metricSync.js';

/**
 * 教学数据提取落库。
 *
 * 为什么在 node 侧落库而不是让 Flask 自己写 sqlite：
 *  - renewal.db 由 node 独占（better-sqlite3 + 迁移都在 db.ts 里），两个进程同时写会撞锁；
 *  - 提取结果要参与「教学服务 3S」的月指标，与 BI 指标同表同口径才好在页面上并排显示。
 *
 * 抓的是什么：/fetch 只回 7 列预览（前端表格用），全量行留在 Flask 进程的内存里 30 分钟。
 * 所以这里先用 fetch_id 走一次 /download?format=json 把全量行取回来再落库 —— 一次网络往返，
 * 数据在内存里，不重新爬。
 */

/** 一次提取的元信息（/fetch 的入参与返回头） */
export interface TeachingBatchInput {
  ownerId: number;
  fetchId: string;
  modelType: string;
  dept: string;
  startDate: string;
  endDate: string;
  schoolYear: string;
  term: string;
  examType: string;
  rows: Array<Record<string, unknown>>;
  warnings: string[];
}

export interface TeachingBatchResult {
  batchId: number;
  rows: number;
  months: string[];
  facts: number;
}

/** 计数量列：求和。率列单独算（见下面 derivedRates），直接求平均会得出荒唐数。 */
const COUNT_KEYS = [
  'studentCount',
  'courseNum',
  'newStuCourseNum',
  'mustUploadNum',
  'uploadNum',
  'notOnTimeUploadNum',
  'notUploadNum',
  'totalMustUploadNum',
  'totalUploadNum',
  'totalNotOnTimeUploadNum',
  'totalNotUploadNum',
  'planNum',
  'finishNum',
];

/** 率列怎么来的：分子 / 分母，分母为 0 就不出这个指标 */
const DERIVED_RATES: Record<string, { key: string; label: string; num: string; den: string }[]> = {
  feedback: [{ key: 'uploadRate', label: '完成率', num: 'uploadNum', den: 'mustUploadNum' }],
  prepare: [{ key: 'uploadRate', label: '完成率', num: 'uploadNum', den: 'mustUploadNum' }],
  tutorplan: [{ key: 'tutorRate', label: '完成率', num: 'finishNum', den: 'planNum' }],
  evaluate_analysis: [{ key: 'assessRate', label: '考核率', num: 'uploadNum', den: 'mustUploadNum' }],
};

function numberish(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Number.NaN;
  if (typeof raw !== 'string') return Number.NaN;
  const text = raw.replace(/[,%\s]/g, '');
  if (text === '') return Number.NaN;
  const value = Number(text);
  return Number.isFinite(value) ? value : Number.NaN;
}

/** 行里的上课日期 → YYYY-MM。认不出返回 null。 */
function monthOfRow(row: Record<string, unknown>): string | null {
  for (const key of ['courseDate', '上课日期', 'statDate', 'month']) {
    const raw = row[key];
    if (typeof raw !== 'string') continue;
    const hit = /^(\d{4})[-/.年](\d{1,2})/.exec(raw.trim());
    if (hit) return hit[1] + '-' + hit[2].padStart(2, '0');
  }
  return null;
}

/** 没有上课日期的（阶段评估按学期发）落到提取当月，页面会带一句口径说明 */
function fallbackMonth(input: TeachingBatchInput, today: string): string {
  if (/^\d{4}-\d{2}/.test(input.endDate)) return input.endDate.slice(0, 7);
  if (/^\d{4}-\d{2}/.test(input.startDate)) return input.startDate.slice(0, 7);
  return today.slice(0, 7);
}

function labelOf(key: string): string {
  return COLUMN_LABELS[key] ?? key;
}

/**
 * 一个月的行聚合出一组指标：
 *  - rows 行数 / students 学生数 / teachers 教师数 / courses 课次量
 *  - 各计数量列求和（应上传、已上传、计划数……）
 *  - 率列用「分子合计 / 分母合计」，不用行平均
 */
export function teachingFacts(rows: Array<Record<string, unknown>>, modelType: string): MetricFactDraft[] {
  if (rows.length === 0) return [];
  const facts: MetricFactDraft[] = [];
  const counts = new Map<string, number>();
  const students = new Set<string>();
  const teachers = new Set<string>();
  let courses = 0;
  let courseRows = 0;

  for (const row of rows) {
    for (const key of COUNT_KEYS) {
      const value = numberish(row[key]);
      if (Number.isFinite(value)) counts.set(key, (counts.get(key) ?? 0) + value);
    }
    const student = String(row.studentNo ?? row.studentName ?? '').trim();
    if (student) students.add(student);
    const teacher = String(row.teacherNo ?? row.teacherName ?? '').trim();
    if (teacher) teachers.add(teacher);
    const courseNum = numberish(row.courseNum);
    if (Number.isFinite(courseNum)) {
      courses += courseNum;
      courseRows += 1;
    }
  }

  facts.push({ key: 'rows', label: '明细行数', unit: 'count', value: rows.length, rows: rows.length });
  if (students.size > 0)
    facts.push({ key: 'students', label: '学生数', unit: 'count', value: students.size, rows: rows.length });
  if (teachers.size > 0)
    facts.push({ key: 'teachers', label: '教师数', unit: 'count', value: teachers.size, rows: rows.length });
  if (courseRows > 0)
    facts.push({
      key: 'courses',
      label: '课次量',
      unit: 'count',
      value: Math.round(courses * 100) / 100,
      rows: courseRows,
    });

  for (const [key, value] of counts) {
    if (key === 'courseNum') continue;
    const label =
      modelType === 'evaluate_analysis'
        ? ((
            { mustUploadNum: '应考核科次', uploadNum: '按时完成科次', notUploadNum: '待考核科次' } as Record<
              string,
              string
            >
          )[key] ?? labelOf(key))
        : labelOf(key);
    facts.push({ key, label, unit: 'count', value: Math.round(value * 100) / 100, rows: rows.length });
  }

  for (const rate of DERIVED_RATES[modelType] ?? []) {
    const num = counts.get(rate.num);
    const den = counts.get(rate.den);
    if (!Number.isFinite(num) || !Number.isFinite(den) || !den) continue;
    facts.push({
      key: rate.key,
      label: rate.label,
      unit: 'pct',
      value: Math.round((num! / den!) * 1000000) / 10000,
      rows: rows.length,
    });
  }
  return facts;
}

/** 落一次提取：批次 + 全量行 + 按月的指标事实。整批在一个事务里。 */
export function recordTeachingBatch(
  input: TeachingBatchInput,
  today = new Date().toISOString().slice(0, 10),
  options: { skipFacts?: boolean } = {},
): TeachingBatchResult {
  const insertBatch = renewalDb.prepare(`
    INSERT INTO teaching_fetch_batch
      (owner_id, fetch_id, model_type, dept, start_date, end_date, school_year, term, exam_type, rows, warnings)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertRow = renewalDb.prepare('INSERT INTO teaching_fetch_row (batch_id, row_index, payload) VALUES (?, ?, ?)');

  const batchId = renewalDb.transaction(() => {
    const info = insertBatch.run(
      input.ownerId,
      input.fetchId,
      input.modelType,
      input.dept,
      input.startDate,
      input.endDate,
      input.schoolYear,
      input.term,
      input.examType,
      input.rows.length,
      JSON.stringify(input.warnings.slice(0, 50)),
    );
    const id = Number(info.lastInsertRowid);
    input.rows.forEach((row, index) => {
      insertRow.run(id, index, JSON.stringify(row));
    });
    return id;
  })();

  if (options.skipFacts) {
    log.info(
      { batchId, modelType: input.modelType, rows: input.rows.length },
      '教学原始明细已归档（指标由同步器按既有口径写入）',
    );
    return { batchId, rows: input.rows.length, months: [], facts: 0 };
  }
  const byMonth = new Map<string, Array<Record<string, unknown>>>();
  for (const row of input.rows) {
    const month = monthOfRow(row) ?? fallbackMonth(input, today);
    const list = byMonth.get(month) ?? [];
    list.push(row);
    byMonth.set(month, list);
  }

  let factCount = 0;
  const months = [...byMonth.keys()].sort();
  for (const month of months) {
    const facts = teachingFacts(byMonth.get(month) ?? [], input.modelType);
    writeFacts(null, 'teaching.' + input.modelType, month, facts);
    factCount += facts.length;
  }

  log.info(
    { batchId, modelType: input.modelType, rows: input.rows.length, months, facts: factCount },
    '教学数据已入库',
  );
  return { batchId, rows: input.rows.length, months, facts: factCount };
}

export interface TeachingBatchSummary {
  batchId: number;
  modelType: string;
  dept: string;
  startDate: string;
  endDate: string;
  rows: number;
  createdAt: string;
}

export interface TeachingColumn {
  key: string;
  label: string;
}

export interface TeachingRowsResult {
  batch: TeachingBatchSummary;
  rows: Array<Record<string, unknown>>;
  total: number;
  /** 列顺序按 COLUMN_ORDER 排，中文表头直接用 label（前端不再维护一份映射） */
  columns: TeachingColumn[];
}

/**
 * 某次提取落库的明细行（3S 页点卡片看「这些数是多少行算出来的」）。
 *
 * 行是原样 JSON：平台字段名不翻译，前端用 COLUMN_LABELS 翻中文列头。
 * limit 只是保护页面，total 给的是这一批真正的行数。
 */
export function listTeachingRows(ownerId: number, batchId: number, limit = 500): TeachingRowsResult | null {
  const head = renewalDb
    .prepare(
      'SELECT id, model_type, dept, start_date, end_date, rows, created_at FROM teaching_fetch_batch' +
        ' WHERE id = ? AND owner_id = ?',
    )
    .get(batchId, ownerId) as Record<string, unknown> | undefined;
  if (!head) return null;
  const capped = Math.max(1, Math.min(5000, Math.floor(limit)));
  const rows = renewalDb
    .prepare('SELECT payload FROM teaching_fetch_row WHERE batch_id = ? ORDER BY row_index LIMIT ?')
    .all(batchId, capped) as Array<{ payload: string }>;
  const parsed = rows.map((row) => {
    try {
      const value = JSON.parse(row.payload) as unknown;
      return (value && typeof value === 'object' ? value : { raw: row.payload }) as Record<string, unknown>;
    } catch {
      return { raw: row.payload } as Record<string, unknown>;
    }
  });
  return {
    batch: {
      batchId: Number(head.id),
      modelType: String(head.model_type ?? ''),
      dept: String(head.dept ?? ''),
      startDate: String(head.start_date ?? ''),
      endDate: String(head.end_date ?? ''),
      rows: Number(head.rows ?? 0),
      createdAt: String(head.created_at ?? ''),
    },
    rows: parsed,
    total: Number(head.rows ?? 0),
    columns: columnsOf(parsed),
  };
}

/** 行里的字段 → 列（按 COLUMN_ORDER 的中文顺序排，认不出的排最后） */
function columnsOf(rows: Array<Record<string, unknown>>): TeachingColumn[] {
  const keys: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!keys.includes(key)) keys.push(key);
    }
  }
  const rank = (key: string): number => {
    const index = COLUMN_ORDER.indexOf(COLUMN_LABELS[key] ?? key);
    return index === -1 ? COLUMN_ORDER.length : index;
  };
  return keys.sort((a, b) => rank(a) - rank(b)).map((key) => ({ key, label: COLUMN_LABELS[key] ?? key }));
}

/** 最近的提取批次（3S 页底部「入库记录」用，回答「这些数到底存下来了没有」） */
export function listTeachingBatches(ownerId: number, limit = 8): TeachingBatchSummary[] {
  const rows = renewalDb
    .prepare(
      'SELECT id, model_type, dept, start_date, end_date, rows, created_at FROM teaching_fetch_batch' +
        ' WHERE owner_id = ? ORDER BY id DESC LIMIT ?',
    )
    .all(ownerId, Math.max(1, Math.min(50, Math.floor(limit)))) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    batchId: Number(row.id),
    modelType: String(row.model_type ?? ''),
    dept: String(row.dept ?? ''),
    startDate: String(row.start_date ?? ''),
    endDate: String(row.end_date ?? ''),
    rows: Number(row.rows ?? 0),
    createdAt: String(row.created_at ?? ''),
  }));
}
