import type { PendingSheet, PendingSheetSection } from './pendingSheet';
import type { RenewalWindowRow } from './renewal';

/**
 * 续费窗口的图片版：按单科剩余课时分档（≤5 / ≤10 / ≤20 / >20），档内按剩余课时升序。
 * 分档而不是按学管：这一页要回答的是「还剩几节课就没了的人有哪些」，档位本身就是优先级。
 */
export const WINDOW_SHEET_HEADERS = ['学生', '年级', '科目', '剩余课时', '学生状态', '停课日期', '首次报读', '学管师'];
export const WINDOW_NUMERIC = [3];
export const WINDOW_EMPHASIS = 3;
export const WINDOW_ROW_LIMIT = 12;
export const WINDOW_TOTAL_LIMIT = 48;

/** 档位上限（含）；最后一段是 >20 */
const TIERS: Array<{ max: number; heading: string }> = [
  { max: 5, heading: '≤ 5 课时 · 本周就会结课' },
  { max: 10, heading: '5 ~ 10 课时' },
  { max: 20, heading: '10 ~ 20 课时' },
  { max: Infinity, heading: '> 20 课时' },
];

const MANAGER_UNKNOWN = '未分配学管';

function tierOf(hours: number): number {
  const index = TIERS.findIndex((tier) => hours <= tier.max);
  return index < 0 ? TIERS.length - 1 : index;
}

function hoursText(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)) + 'h';
}

export function windowRowCells(row: RenewalWindowRow): string[] {
  return [
    row.studentName,
    row.grade || '—',
    row.subject || '—',
    hoursText(row.remainingHours),
    row.studentStatus || '—',
    row.stopDate || '—',
    row.firstEnrollDate || '—',
    row.manager || MANAGER_UNKNOWN,
  ];
}

export function buildWindowSheet(input: {
  /** 页面标题里用的月份，例如「2026-12」 */
  month?: string | null;
  /** 页面上已经筛过的科次 */
  rows: RenewalWindowRow[];
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? WINDOW_ROW_LIMIT;
  const totalLimit = input.totalLimit ?? WINDOW_TOTAL_LIMIT;

  const buckets: RenewalWindowRow[][] = TIERS.map(() => []);
  for (const row of input.rows) buckets[tierOf(row.remainingHours)].push(row);

  const sections: PendingSheetSection[] = [];
  let drawn = 0;
  let dropped = 0;
  for (let index = 0; index < TIERS.length; index += 1) {
    const list = buckets[index];
    if (list.length === 0) continue;
    // 档内按剩余课时升序：最紧的排第一行
    const sorted = [...list].sort(
      (a, b) => a.remainingHours - b.remainingHours || a.studentName.localeCompare(b.studentName, 'zh-Hans-CN'),
    );
    const room = totalLimit - drawn;
    if (room <= 0) {
      dropped += sorted.length;
      continue;
    }
    const take = Math.min(limit, room);
    drawn += Math.min(take, sorted.length);
    dropped += Math.max(0, sorted.length - take);
    const students = new Set(sorted.map((row) => row.studentId || row.studentName)).size;
    sections.push({
      heading: TIERS[index].heading,
      subheading:
        sorted.length +
        ' 个科次 · ' +
        students +
        ' 名学生 · 合计 ' +
        hoursText(sorted.reduce((sum, row) => sum + row.remainingHours, 0)),
      rows: sorted.slice(0, take).map(windowRowCells),
      overflow: Math.max(0, sorted.length - take),
      headers: WINDOW_SHEET_HEADERS,
      numericColumns: WINDOW_NUMERIC,
      emphasisColumn: WINDOW_EMPHASIS,
    });
  }

  const students = new Set(input.rows.map((row) => row.studentId || row.studentName)).size;
  return {
    title: '续费窗口 · 剩余课时分档' + (input.month ? ' · ' + input.month : ''),
    subtitle: [input.rows.length + ' 个科次 / ' + students + ' 名学生', input.filterText].filter(Boolean).join(' · '),
    headers: WINDOW_SHEET_HEADERS,
    numericColumns: WINDOW_NUMERIC,
    emphasisColumn: WINDOW_EMPHASIS,
    sections,
    footer:
      (dropped > 0
        ? '另有 ' +
          dropped +
          ' 个科次没画进来（按剩余课时分档，整张图最多 ' +
          totalLimit +
          ' 行），完整清单用「导出 CSV」。'
        : '') +
      ' 口径：本批次最新 BI 科目余额快照，一行 = 学生 × 科目，剩余课时按单科计；档内升序，最紧的在最上面。生成于 ' +
      (input.generatedAt ?? '') +
      '。',
  };
}

export function windowSheetFilename(month: string | null | undefined, extra?: string): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');
  return (
    ['续费窗口', month, extra]
      .filter(Boolean)
      .map((value) => safe(String(value)))
      .join('-') + '.png'
  );
}
