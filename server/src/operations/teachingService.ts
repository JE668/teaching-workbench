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
  { key: 'tutorplan', label: '个辅方案', mustKey: 'planNum', doneKey: 'finishNum', pendingKey: null },
  { key: 'evaluate_analysis', label: '阶段评估', mustKey: 'totalMustUploadNum', doneKey: 'totalUploadNum', pendingKey: 'totalNotUploadNum' },
  { key: 'prepare', label: '课前备课', mustKey: 'mustUploadNum', doneKey: 'uploadNum', pendingKey: 'notUploadNum' },
] as const;

export type TeachingModelKey = (typeof TEACHING_MODELS)[number]['key'];

export interface TeachingBlock {
  code: TeachingModelKey;
  label: string;
  must: number;
  done: number;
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
  teacher: string;
  student: string;
  subject: string;
  date: string;
  state: string;
  must: number;
  done: number;
  missing: number;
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
  const raw = text(row['科组']) || text(row.departmentName);
  if (raw.includes('数学')) return '数学组';
  if (raw.includes('理综') || raw.includes('物理') || raw.includes('化学') || raw.includes('生物')) return '理综组';
  if (raw.includes('文科') || raw.includes('语文') || raw.includes('英语') || raw.includes('历史')) return '文科组';
  return raw || '未分组';
}

function monthOfRow(row: Record<string, unknown>): string | null {
  for (const key of ['courseDate', '上课日期', 'statDate']) {
    const raw = text(row[key]);
    const hit = /^(\d{4})[-/.年](\d{1,2})/.exec(raw);
    if (hit) return hit[1] + '-' + hit[2].padStart(2, '0');
  }
  return null;
}

function labelOf(code: string): string {
  return TEACHING_MODELS.find(model => model.key === code)?.label ?? code;
}

function latestMonth(): string | null {
  const row = renewalDb.prepare(
    "SELECT MAX(stat_month) AS month FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'",
  ).get() as { month: string | null } | undefined;
  return row?.month ?? null;
}

function batchFor(model: TeachingModelKey, month: string, ownerId: number): { id: number; rows: number } | null {
  const start = month + '-01';
  const end = month + '-31';
  const exact = renewalDb.prepare(
    'SELECT id, rows FROM teaching_fetch_batch WHERE owner_id = ? AND model_type = ?' +
    " AND (COALESCE(start_date, '') <> '' OR COALESCE(end_date, '') <> '')" +
    " AND (COALESCE(start_date, '') = '' OR start_date <= ?)" +
    " AND (COALESCE(end_date, '') = '' OR end_date >= ?)" +
    ' ORDER BY id DESC LIMIT 1',
  ).get(ownerId, model, end, start) as { id: number; rows: number } | undefined;
  if (exact) return exact;
  // 阶段评估这类没有日期区间的批次：只在创建月份对得上时兜底。
  return (renewalDb.prepare(
    "SELECT id, rows FROM teaching_fetch_batch WHERE owner_id = ? AND model_type = ?" +
    " AND (COALESCE(start_date, '') = '' AND COALESCE(end_date, '') = '')" +
    " AND substr(created_at, 1, 7) = ? ORDER BY id DESC LIMIT 1",
  ).get(ownerId, model, month) as { id: number; rows: number } | undefined) ?? null;
}

function rowsOf(batchId: number, month: string): Array<Record<string, unknown>> {
  const rows = renewalDb.prepare(
    'SELECT payload FROM teaching_fetch_row WHERE batch_id = ? ORDER BY row_index',
  ).all(batchId) as Array<{ payload: string }>;
  const parsed: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    try {
      const value = JSON.parse(row.payload) as unknown;
      if (value && typeof value === 'object') parsed.push(value as Record<string, unknown>);
    } catch {
      // 坏行跳过，不让一条 JSON 把整页打空
    }
  }
  return parsed.filter(row => {
    const rowMonth = monthOfRow(row);
    return rowMonth === null || rowMonth === month;
  });
}

interface RowMetric { must: number; done: number; missing: number }

function metricOf(row: Record<string, unknown>, model: (typeof TEACHING_MODELS)[number]): RowMetric {
  const must = numberish(row[model.mustKey]);
  const done = numberish(row[model.doneKey]);
  const pending = model.pendingKey ? numberish(row[model.pendingKey]) : 0;
  return { must, done, missing: Math.max(must - done, pending, 0) };
}

function rateOf(done: number, must: number): number | null {
  return must > 0 ? Math.round((done / must) * 1000) / 10 : null;
}

/** 生成一页所需的科组拆分 + 未完成清单。没有明细时 groups 为空，页面据此提示重新提取。 */
export function getTeachingServiceBoard(monthInput: string | null, ownerId: number): TeachingServiceBoard {
  const month = monthInput && /^\d{4}-\d{2}$/.test(monthInput) ? monthInput : latestMonth();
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

  for (const model of TEACHING_MODELS) {
    const batch = batchFor(model.key, month, ownerId);
    if (!batch) continue;
    const rows = rowsOf(batch.id, month);
    rowCount += rows.length;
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
          teacher: text(row.teacherName) || text(row['教师姓名']) || '—',
          student: text(row.studentName) || text(row['学生姓名']) || '—',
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

  const groups: TeachingGroup[] = [...groupMap.entries()].map(([group, entry]) => {
    const blocks = TEACHING_MODELS.map(model => {
      const metric = entry.metrics.get(model.key);
      return {
        code: model.key,
        label: model.label,
        must: metric?.must ?? 0,
        done: metric?.done ?? 0,
        rate: metric ? rateOf(metric.done, metric.must) : null,
      };
    });
    const must = blocks.reduce((sum, block) => sum + block.must, 0);
    const done = blocks.reduce((sum, block) => sum + block.done, 0);
    return { key: group, label: group, rows: entry.rows, must, done, rate: rateOf(done, must), blocks };
  }).sort((a, b) => {
    const ai = GROUP_ORDER.indexOf(a.label);
    const bi = GROUP_ORDER.indexOf(b.label);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });

  const blocks = TEACHING_MODELS.map(model => {
    const must = groups.reduce((sum, group) => sum + (group.blocks.find(block => block.code === model.key)?.must ?? 0), 0);
    const done = groups.reduce((sum, group) => sum + (group.blocks.find(block => block.code === model.key)?.done ?? 0), 0);
    return { code: model.key, label: model.label, must, done, rate: rateOf(done, must) };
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

  const byModel = TEACHING_MODELS.map(model => {
    const own = items.filter(item => item.model === model.key);
    return {
      code: model.key,
      label: model.label,
      count: own.length,
      missing: own.reduce((sum, item) => sum + item.missing, 0),
    };
  });

  const LIMIT = 200;
  return {
    month,
    hasRows: rowCount > 0,
    groups,
    blocks,
    byTeacher,
    unfinished: {
      total: items.length,
      byModel,
      items: items.slice(0, LIMIT),
      truncated: items.length > LIMIT,
    },
    note: rowCount === 0
      ? '这个月只有汇总指标，没有明细行；去「教学数据提取」重跑一次才能拆科组和列出未完成。'
      : '按教学平台明细行统计：一条明细里应完成 − 已完成 > 0 就算一条未完成；同一学生多节课会分行。',
  };
}
