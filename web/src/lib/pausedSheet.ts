import type { PausedStudents, PausedUnitRow } from './renewal';
import type { PendingSheet, PendingSheetSection } from './pendingSheet';

/**
 * 停课复课清单的图片版：按学管分块，一块一位学管，图上直接能看出谁手上压着的停课课时最多。
 * 排版数据在这里算好，画图交给 exportImage.ts（jsdom 没有 canvas，纯数据才能进单测）。
 */

export const PAUSED_SHEET_HEADERS = [
  '学生',
  '年级',
  '科目',
  '科组',
  '剩余课时',
  '停课天数',
  '最近课消',
  '最近排课',
  '需先核对',
];
export const PAUSED_NUMERIC = [4, 5];
/** 停着的课时是这张表的主角：琥珀加粗 */
export const PAUSED_EMPHASIS = 4;
/** 一位学管一块，块内最多列多少行 */
export const PAUSED_ROW_LIMIT = 8;
/** 整张图最多列多少行：235 个停课科次全画进去会变成一张 5000px 的长图，例会没人看 */
export const PAUSED_TOTAL_LIMIT = 40;

export function pausedHours(value: number): string {
  return value > 0 ? value.toFixed(1) + 'h' : '—';
}

export function pausedRowCells(row: PausedUnitRow): string[] {
  return [
    row.studentName,
    row.grade ?? '—',
    row.subject,
    row.group,
    pausedHours(row.remainingHours),
    row.pausedDays == null ? '—' : row.pausedDays + ' 天',
    row.lastChargedDate ?? '—',
    row.lastPlanWeekStart ? row.lastPlanWeekStart + ' ' + pausedHours(row.lastPlanHours ?? 0) : '—',
    row.conflict ? '近两周有课' : '',
  ];
}

export function buildPausedSheet(input: {
  data: PausedStudents;
  /** 页面上已经筛过的行；不传就用全部 */
  rows?: PausedUnitRow[];
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? PAUSED_ROW_LIMIT;
  const rows = input.rows ?? input.data.rows;
  const groups = new Map<string, PausedUnitRow[]>();
  for (const row of rows) {
    const key = row.manager && row.manager.trim() ? row.manager : '未分配';
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const ordered = [...groups.entries()]
    .map(([manager, list]) => ({
      manager,
      list: [...list].sort(
        (a, b) => b.remainingHours - a.remainingHours || a.studentName.localeCompare(b.studentName, 'zh-CN'),
      ),
    }))
    .sort((a, b) => sumHours(b.list) - sumHours(a.list) || a.manager.localeCompare(b.manager, 'zh-CN'));

  // 先按学管分块、再卡总行数：谁压的课时多谁先上图，剩下的交给 CSV
  const sections: PendingSheetSection[] = [];
  let drawn = 0;
  let dropped = 0;
  for (const group of ordered) {
    const room = PAUSED_TOTAL_LIMIT - drawn;
    if (room <= 0) {
      dropped += group.list.length;
      continue;
    }
    const take = Math.min(limit, room);
    drawn += Math.min(take, group.list.length);
    dropped += Math.max(0, group.list.length - take);
    sections.push({
      heading: group.manager,
      subheading:
        group.list.length +
        ' 个科次 · ' +
        sumHours(group.list).toFixed(1) +
        'h' +
        (group.list.some((row) => row.conflict) ? ' · 含需先核对' : ''),
      rows: group.list.slice(0, take).map(pausedRowCells),
      overflow: Math.max(0, group.list.length - take),
      headers: PAUSED_SHEET_HEADERS,
      numericColumns: PAUSED_NUMERIC,
      emphasisColumn: PAUSED_EMPHASIS,
    });
  }

  const meta = input.data.meta;
  const scope = [meta.snapshotDate ? '余额快照 ' + meta.snapshotDate : '无余额快照', input.filterText]
    .filter(Boolean)
    .join(' · ');
  return {
    title: '停课复课清单',
    subtitle:
      scope +
      ' · ' +
      rows.length +
      ' 个停课科次 / ' +
      distinctStudents(rows) +
      ' 名学生 · 压着 ' +
      sumHours(rows).toFixed(1) +
      'h · 超 30 天 ' +
      rows.filter((row) => (row.pausedDays ?? 0) >= 30).length +
      ' 个',
    headers: PAUSED_SHEET_HEADERS,
    numericColumns: PAUSED_NUMERIC,
    emphasisColumn: PAUSED_EMPHASIS,
    sections,
    footer:
      (dropped > 0
        ? '另有 ' +
          dropped +
          ' 个科次没画进来（按剩余课时从多到少排，整张图最多 ' +
          PAUSED_TOTAL_LIMIT +
          ' 行），完整清单用「导出 CSV」。'
        : '') +
      '生成于 ' +
      (input.generatedAt ?? '') +
      ' · 停课天数来自停课事件，查不到写「—」而不是按快照日期倒推；「近两周有课」= 最近 14 天有课消或排课，说明状态可能没更新，先核对再催。' +
      ' 本页按科目状态算停课，比台账的整生停课多：学生在别的科目还在上、只有这一科停了，也算。',
  };
}

function sumHours(list: PausedUnitRow[]): number {
  return list.reduce((sum, row) => sum + row.remainingHours, 0);
}

function distinctStudents(list: PausedUnitRow[]): number {
  return new Set(list.map((row) => row.studentId || row.studentName)).size;
}

export function pausedSheetFilename(snapshotDate: string | null, extra?: string): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');
  return (
    ['停课复课清单', snapshotDate ?? '最新', extra]
      .filter(Boolean)
      .map((value) => safe(String(value)))
      .join('-') + '.png'
  );
}
