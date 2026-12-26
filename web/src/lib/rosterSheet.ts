import type { PendingSheet, PendingSheetSection } from './pendingSheet';
import type { StudentRosterRow } from './dailyRenewal';

/**
 * 续生名单的图片版：按学管分块，块内先是本月有日期的（按日期升序、同天按姓名），
 * 再是没有日期 / 续费时间不在本月 / 无法识别的（垫底，备注里写明原因）。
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

export function buildRosterSheet(input: {
  /** 已按页面口径排好序的名单（buildStudentRoster 的结果） */
  rows: StudentRosterRow[];
  title: string;
  /** 口径说明，例如「学管 郑淼林 · 只看筛选后的」；可留空 */
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? ROSTER_ROW_LIMIT;
  const totalLimit = input.totalLimit ?? ROSTER_TOTAL_LIMIT;
  const rows = input.rows;
  // 按学管分块：块的出现顺序跟着 rows 走（rows 已按矩阵的学管顺序排好），不重新按人数排
  const order: string[] = [];
  const groups = new Map<string, StudentRosterRow[]>();
  for (const row of rows) {
    const manager = row.manager || MANAGER_UNKNOWN;
    const list = groups.get(manager);
    if (list) list.push(row);
    else { groups.set(manager, [row]); order.push(manager); }
  }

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
    const flagged = list.filter(isFlagged).length;
    const unrenewed = list.filter(row => !row.renewed).length;
    const facts = [list.length + ' 人']
      .concat(unrenewed > 0 ? ['未续费 ' + unrenewed] : [])
      .concat(flagged > 0 ? ['有备注 ' + flagged] : []);
    sections.push({
      heading: manager,
      subheading: facts.join(' · '),
      rows: list.slice(0, take).map(rosterRowCells),
      overflow: Math.max(0, list.length - take),
      headers: ROSTER_SHEET_HEADERS,
      numericColumns: ROSTER_NUMERIC,
      emphasisColumn: ROSTER_EMPHASIS,
    });
  }

  const managers = order.length;
  const flagged = rows.filter(isFlagged).length;
  return {
    title: input.title,
    subtitle: [
      rows.length + ' 人 / ' + managers + ' 位学管' + (flagged > 0 ? ' / 有备注 ' + flagged : ''),
      input.filterText,
    ].filter(Boolean).join(' · '),
    headers: ROSTER_SHEET_HEADERS,
    numericColumns: ROSTER_NUMERIC,
    emphasisColumn: ROSTER_EMPHASIS,
    sections,
    footer:
      (dropped > 0 ? '另有 ' + dropped + ' 人没画进来（按学管分块，整张图最多 ' + totalLimit + ' 行），完整名单用「导出 CSV」。' : '') +
      ' 归属日 = 续费时间落到统计月的日期；没有续费时间、无法识别或不在本月的不会硬塞进某一天，备注里写明原因。生成于 ' + (input.generatedAt ?? '') + '。',
  };
}

/** 导出图片文件名：当月已续名单-2026-12-郑淼林.png；非法字符替换成下划线。 */
export function rosterSheetFilename(month: string, manager?: string | null): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_').trim();
  return ['当月已续名单', safe(month), manager ? safe(manager) : ''].filter(Boolean).join('-') + '.png';
}