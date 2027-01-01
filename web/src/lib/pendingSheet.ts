import type { OpsTeachingUnfinishedItem } from './operations';

/**
 * 未完成清单的图片版排版数据：先算「按校区 / 科组 / 老师分组后每块列哪些行」，
 * 再由 exportImage.ts 画到 canvas。分开是因为 jsdom 没有 canvas，纯数据部分才能进单测。
 */
export type PendingGrouping = 'campus' | 'group' | 'teacher';

export const CAMPUS_UNKNOWN = '未标注校区';

export const GROUPING_LABEL: Record<PendingGrouping, string> = {
  campus: '校区',
  group: '科组',
  teacher: '老师',
};

/** 每块最多列多少行；再多就交给 CSV，图片只做「发给群里催办」的摘要。 */
export const SECTION_ROW_LIMIT = 24;

export function unitOf(item: OpsTeachingUnfinishedItem, grouping: PendingGrouping): string {
  if (grouping === 'campus') return (item.campus ?? '').trim() || CAMPUS_UNKNOWN;
  if (grouping === 'group') return (item.group ?? '').trim() || '未分组';
  return (item.teacher ?? '').trim() || '—';
}

export interface PendingSheetSection {
  heading: string;
  subheading: string;
  rows: string[][];
  /** 超出 rowLimit 未画进图的条数 */
  overflow: number;
  /** 这一块自己的表头：台账与科目周转列数不同，不能共用一套 */
  headers?: string[];
  /** 这一块里右对齐的数字列 */
  numericColumns?: number[];
  /** 这一块里要用琥珀色加粗强调的那一列 */
  emphasisColumn?: number;
}

export interface PendingSheet {
  title: string;
  subtitle: string;
  headers: string[];
  sections: PendingSheetSection[];
  footer: string;
  /** 默认右对齐的数字列（未完成清单：应完成/已完成/缺口） */
  numericColumns?: number[];
  /** 默认强调列（未完成清单：缺口） */
  emphasisColumn?: number;
}

export const PENDING_HEADERS = ['模块', '学生', '科目', '日期', '状态', '应完成', '已完成', '缺口'];

export function buildPendingSheet(input: {
  items: OpsTeachingUnfinishedItem[];
  grouping: PendingGrouping;
  month: string | null;
  /** 例如「上周」「全部日期」，为空就不写 */
  scopeText?: string;
  /** 页面上已经筛过的范围说明，例如「只看 吴老师」 */
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? SECTION_ROW_LIMIT;
  const rows = [...input.items].sort((a, b) => b.missing - a.missing || a.date.localeCompare(b.date));
  const buckets = new Map<string, OpsTeachingUnfinishedItem[]>();
  for (const item of rows) {
    const unit = unitOf(item, input.grouping);
    const list = buckets.get(unit) ?? [];
    list.push(item);
    buckets.set(unit, list);
  }
  const sections: PendingSheetSection[] = [...buckets.entries()]
    .map(([unit, list]) => ({
      unit,
      list,
      missing: list.reduce((sum, item) => sum + item.missing, 0),
    }))
    .sort((a, b) => b.missing - a.missing || a.unit.localeCompare(b.unit, 'zh-CN'))
    .map((entry) => ({
      heading: entry.unit,
      subheading: entry.list.length + ' 条 · 缺口 ' + entry.missing,
      rows: entry.list
        .slice(0, limit)
        .map((item) => [
          item.label,
          item.student,
          item.subject,
          item.date,
          item.state,
          String(item.must),
          String(item.done),
          String(item.missing),
        ]),
      overflow: Math.max(0, entry.list.length - limit),
    }));
  const students = new Set(rows.map((item) => item.student).filter((name) => name && name !== '—')).size;
  const missing = rows.reduce((sum, item) => sum + item.missing, 0);
  const scope = [input.month ?? '当月', input.scopeText, input.filterText].filter(Boolean).join(' · ');
  return {
    title: '3S 未完成清单 · 按' + GROUPING_LABEL[input.grouping],
    subtitle:
      scope +
      ' · 共 ' +
      rows.length +
      ' 条 / 缺口 ' +
      missing +
      ' · ' +
      students +
      ' 名学生 · ' +
      sections.length +
      ' 个' +
      GROUPING_LABEL[input.grouping],
    headers: PENDING_HEADERS,
    sections,
    footer:
      '生成于 ' +
      (input.generatedAt ?? '') +
      ' · 数据来源 教学服务3S 明细 · 每块最多列 ' +
      limit +
      ' 条，完整清单用「导出 CSV」',
  };
}
