import type { PendingSheet, PendingSheetSection } from './pendingSheet';
import type { StudentRosterRow } from './dailyRenewal';
import { type RateStudentRow } from './renewal';
import { managerKeyOf } from './dailyRenewal';

export type RosterGrouping = 'manager' | 'date';

/**
 * 续生名单的图片版：默认按学管分块，块内先是本月有日期的（按日期升序、同天按姓名），
 * 再是没有日期 / 续费时间不在本月 / 无法识别的（垫底，备注里写明原因）。
 * 也可以按归属日分块（同一天的学生放一块，没有日期/不在本月的统一进「未归日」）。
 * 发到群里时每位学管只看自己那一块；整张图只做摘要，完整名单用 CSV。
 */
export const ROSTER_SHEET_HEADERS = ['学生', '学生ID', '年级', '续费状态', '续费时间', '归属日', '备注'];
/** 没有数字列：名单里都是文本与日期，不能套用未完成清单默认的 5/6/7 右对齐 */
export const ROSTER_NUMERIC: number[] = [];
/** 备注列（没有时间 / 不在本月 / 未续费）用琥珀色加粗，扫一眼就知道谁需要留意 */
export const ROSTER_EMPHASIS = 6;
export const ROSTER_ROW_LIMIT = 45;
export const ROSTER_TOTAL_LIMIT = 120;

const MANAGER_UNKNOWN = '未分配';
const UNDATED_HEADING = '未归日';

export function rosterRowCells(row: StudentRosterRow): string[] {
  return [
    row.studentName || '—',
    row.studentId || '—',
    row.grade || '—',
    row.renewed ? '已续费' : '未续费',
    row.renewTime || '—',
    row.date ? row.date + ' ' + row.weekday : '—',
    row.note,
  ];
}

/** 备注不是空也不是「未续费」= 这位已续学生没有落到某个具体日期，值得留意 */
function isFlagged(row: StudentRosterRow): boolean {
  return row.note !== '' && row.note !== '未续费';
}

interface RosterBlock {
  heading: string;
  subheading: string;
  list: StudentRosterRow[];
}

/** 按学管分块：块顺序跟着 rows 首次出现顺序（rows 已按矩阵的学管顺序排好），不重新按人数排 */
function blocksByManager(rows: StudentRosterRow[]): { blocks: RosterBlock[]; unit: string } {
  const order: string[] = [];
  const groups = new Map<string, StudentRosterRow[]>();
  for (const row of rows) {
    const manager = row.manager || MANAGER_UNKNOWN;
    const list = groups.get(manager);
    if (list) list.push(row);
    else {
      groups.set(manager, [row]);
      order.push(manager);
    }
  }
  const blocks = order.map((manager) => {
    const list = groups.get(manager) ?? [];
    const flagged = list.filter(isFlagged).length;
    const unrenewed = list.filter((row) => !row.renewed).length;
    const facts = [list.length + ' 人']
      .concat(unrenewed > 0 ? ['未续费 ' + unrenewed] : [])
      .concat(flagged > 0 ? ['有备注 ' + flagged] : []);
    return { heading: manager, subheading: facts.join(' · '), list };
  });
  return { blocks, unit: '位学管' };
}

/** 按归属日分块：有日期的按日期升序，「未归日」（没有续费时间 / 无法识别 / 不在本月 / 未续费）垫底 */
function blocksByDate(rows: StudentRosterRow[]): { blocks: RosterBlock[]; unit: string } {
  const groups = new Map<string, StudentRosterRow[]>();
  const undated: StudentRosterRow[] = [];
  for (const row of rows) {
    if (!row.date) {
      undated.push(row);
      continue;
    }
    const list = groups.get(row.date);
    if (list) list.push(row);
    else groups.set(row.date, [row]);
  }
  const dates = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  const blocks: RosterBlock[] = dates.map((date) => {
    const list = groups.get(date) ?? [];
    const first = list[0];
    const heading = first.weekday ? date + ' ' + first.weekday : date;
    return { heading, subheading: list.length + ' 人', list };
  });
  if (undated.length > 0) {
    const counts = new Map<string, number>();
    for (const row of undated) {
      const note = row.note || '未填备注';
      counts.set(note, (counts.get(note) ?? 0) + 1);
    }
    const facts = [undated.length + ' 人', ...[...counts.entries()].map(([note, n]) => note + ' ' + n)];
    blocks.push({ heading: UNDATED_HEADING, subheading: facts.join(' · '), list: undated });
  }
  return { blocks, unit: '个日期' };
}

export function buildRosterSheet(input: {
  /** 已按页面口径排好序的名单（buildStudentRoster 的结果） */
  rows: StudentRosterRow[];
  title: string;
  /** 口径说明，例如「学管 郑淼林 · 只看筛选后的」；可留空 */
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
  /** 默认按学管分块；'date' = 按归属日分块（同一日期一块，未归日垫底） */
  groupBy?: RosterGrouping;
}): PendingSheet {
  const limit = input.rowLimit ?? ROSTER_ROW_LIMIT;
  const totalLimit = input.totalLimit ?? ROSTER_TOTAL_LIMIT;
  const rows = input.rows;
  const groupBy: RosterGrouping = input.groupBy ?? 'manager';
  const { blocks, unit } = groupBy === 'date' ? blocksByDate(rows) : blocksByManager(rows);

  const sections: PendingSheetSection[] = [];
  let drawn = 0;
  let dropped = 0;
  for (const block of blocks) {
    const list = block.list;
    const room = totalLimit - drawn;
    if (room <= 0) {
      dropped += list.length;
      continue;
    }
    const take = Math.min(list.length, limit, room);
    drawn += take;
    dropped += list.length - take;
    sections.push({
      heading: block.heading,
      subheading: block.subheading,
      rows: list.slice(0, take).map(rosterRowCells),
      overflow: Math.max(0, list.length - take),
      headers: ROSTER_SHEET_HEADERS,
      numericColumns: ROSTER_NUMERIC,
      emphasisColumn: ROSTER_EMPHASIS,
    });
  }

  const flagged = rows.filter(isFlagged).length;
  const undated = rows.filter((row) => !row.date).length;
  const summary =
    groupBy === 'date'
      ? [
          rows.length + ' 人 / ' + blocks.length + ' ' + unit + (undated > 0 ? ' / 未归日 ' + undated : ''),
          flagged > 0 ? '有备注 ' + flagged : '',
        ]
      : [rows.length + ' 人 / ' + blocks.length + ' 位学管' + (flagged > 0 ? ' / 有备注 ' + flagged : '')];
  const scopeLabel = groupBy === 'date' ? '按日期分块' : '按学管分块';
  return {
    title: input.title,
    subtitle: [...summary.filter(Boolean), input.filterText].filter(Boolean).join(' · '),
    headers: ROSTER_SHEET_HEADERS,
    numericColumns: ROSTER_NUMERIC,
    emphasisColumn: ROSTER_EMPHASIS,
    sections,
    footer:
      (dropped > 0
        ? '另有 ' +
          dropped +
          ' 人没画进来（' +
          scopeLabel +
          '，整张图最多 ' +
          totalLimit +
          ' 行），完整名单用「导出 CSV」。'
        : '') +
      (groupBy === 'date' ? ' 有归属日的按日期升序成块；' : '') +
      ' 归属日 = 续费时间落到统计月的日期；没有续费时间、无法识别或不在本月的不会硬塞进某一天，备注里写明原因。生成于 ' +
      (input.generatedAt ?? '') +
      '。',
  };
}

/** 导出图片文件名：当月已续名单-2026-12-郑淼林.png；按日期分块时带「按日期」；非法字符替换成下划线。 */
export function rosterSheetFilename(
  month: string,
  manager?: string | null,
  groupBy: RosterGrouping = 'manager',
): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_').trim();
  return (
    ['当月已续名单', groupBy === 'date' ? '按日期' : '', safe(month), manager ? safe(manager) : '']
      .filter(Boolean)
      .join('-') + '.png'
  );
}

/* ------------------------- 未续费催办清单（图片） ------------------------- */

export const UNRENEWED_SHEET_HEADERS = ['学生', '学生ID', '年级', '课消产品', '上1月课消', '在读天数'];
export const UNRENEWED_NUMERIC = [4, 5];
/** 「上 1 月课消」列强调：0 的排最前，扫一眼就知道哪些人一个月没上课 */
export const UNRENEWED_EMPHASIS = 4;
export const UNRENEWED_ROW_LIMIT = 45;
export const UNRENEWED_TOTAL_LIMIT = 120;

export function unrenewedRowCells(row: RateStudentRow): string[] {
  return [
    row.studentName || '—',
    row.studentId || '—',
    row.grade || '—',
    row.courseProduct || '—',
    String(row.classLast1 ?? 0),
    row.enrollDays == null ? '—' : String(Math.round(row.enrollDays)),
  ];
}

/**
 * 催办清单排序：先按页面上的学管顺序（名单人数降序，未分配垫底），
 * 块内「上 1 月课消」从少到多（0 排最前）→ 在读天数从多到少（老生优先）→ 姓名。
 */
function sortUnrenewed(
  rows: RateStudentRow[],
  managerOrder?: string[],
): { order: string[]; groups: Map<string, RateStudentRow[]> } {
  const groups = new Map<string, RateStudentRow[]>();
  for (const row of rows) {
    const manager = managerKeyOf(row);
    const list = groups.get(manager);
    if (list) list.push(row);
    else groups.set(manager, [row]);
  }
  for (const list of groups.values()) {
    list.sort(
      (a, b) =>
        (a.classLast1 ?? 0) - (b.classLast1 ?? 0) ||
        (b.enrollDays ?? -1) - (a.enrollDays ?? -1) ||
        a.studentName.localeCompare(b.studentName, 'zh-CN'),
    );
  }
  const known = (managerOrder ?? []).filter((manager) => groups.has(manager));
  const rest = [...groups.keys()].filter((manager) => !known.includes(manager));
  return { order: [...known, ...rest], groups };
}

export function buildUnrenewedSheet(input: {
  /** 当前学管范围内续生为否的学生（调用方负责过滤 renewed === false） */
  rows: RateStudentRow[];
  title: string;
  /** 页面矩阵的学管顺序（名册人数降序）；缺省时按 rows 首次出现顺序 */
  managerOrder?: string[];
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? UNRENEWED_ROW_LIMIT;
  const totalLimit = input.totalLimit ?? UNRENEWED_TOTAL_LIMIT;
  const { order, groups } = sortUnrenewed(input.rows, input.managerOrder);
  const sections: PendingSheetSection[] = [];
  let drawn = 0;
  let dropped = 0;
  for (const manager of order) {
    const list = groups.get(manager) ?? [];
    const room = totalLimit - drawn;
    if (room <= 0) {
      dropped += list.length;
      continue;
    }
    const take = Math.min(list.length, limit, room);
    drawn += take;
    dropped += list.length - take;
    const zero = list.filter((row) => (row.classLast1 ?? 0) === 0).length;
    const facts = [list.length + ' 人'].concat(zero > 0 ? ['上1月未消 ' + zero] : []);
    sections.push({
      heading: manager,
      subheading: facts.join(' · '),
      rows: list.slice(0, take).map(unrenewedRowCells),
      overflow: Math.max(0, list.length - take),
      headers: UNRENEWED_SHEET_HEADERS,
      numericColumns: UNRENEWED_NUMERIC,
      emphasisColumn: UNRENEWED_EMPHASIS,
    });
  }
  const zeroTotal = input.rows.filter((row) => (row.classLast1 ?? 0) === 0).length;
  return {
    title: input.title,
    subtitle: [
      input.rows.length + ' 人 / ' + order.length + ' 位学管' + (zeroTotal > 0 ? ' / 上1月未消 ' + zeroTotal : ''),
      input.filterText,
    ]
      .filter(Boolean)
      .join(' · '),
    headers: UNRENEWED_SHEET_HEADERS,
    numericColumns: UNRENEWED_NUMERIC,
    emphasisColumn: UNRENEWED_EMPHASIS,
    sections,
    footer:
      (dropped > 0
        ? '另有 ' +
          dropped +
          ' 人没画进来（按学管分块，整张图最多 ' +
          totalLimit +
          ' 行），完整名单用「导出已续名单 CSV」反向核对或用抽屉导出。'
        : '') +
      ' 名单 = 当前学管范围内续生为否的学生；块内「上 1 月课消」从少到多（0 排最前）、同档在读天数从多到少。只作催办参考，不含联系方式。生成于 ' +
      (input.generatedAt ?? '') +
      '。',
  };
}

/** 催办图片文件名：未续费催办清单-2026-12-郑淼林.png */
export function unrenewedSheetFilename(month: string, manager?: string | null): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_').trim();
  return ['未续费催办清单', safe(month), manager ? safe(manager) : ''].filter(Boolean).join('-') + '.png';
}
