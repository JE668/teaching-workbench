import type { PendingSheet, PendingSheetSection } from './pendingSheet';
import { ACTION_KIND_LABEL, ACTION_RANK_LABEL, type ActionListItem } from './renewalActionList';

/**
 * 今日行动的图片版：一位学管一块，块内按页面顺序（紧急 → 重点 → 跟进）。
 * 发到群里时每人只看自己那一块，不用在一张大表里找名字。
 */
export const ACTION_SHEET_HEADERS = ['优先级', '学生', '年级', '类型', '科目 / 产品', '剩余课时', '排课课时', '风险与建议'];
export const ACTION_NUMERIC = [5, 6];
/** 剩余课时是每天要先处理的量，用琥珀色加粗 */
export const ACTION_EMPHASIS = 5;
export const ACTION_ROW_LIMIT = 8;
export const ACTION_TOTAL_LIMIT = 40;

const OWNER_UNKNOWN = '未分配学管';

function hoursText(value: number | null | undefined): string {
  return value == null ? '—' : value.toFixed(1) + 'h';
}

function ownerOf(item: ActionListItem): string {
  return (item.owner ?? '').trim() || OWNER_UNKNOWN;
}

export function actionRowCells(item: ActionListItem): string[] {
  return [
    ACTION_RANK_LABEL[item.rank] ?? '跟进',
    item.studentName,
    item.grade || '—',
    ACTION_KIND_LABEL[item.kind],
    item.subject || (item.kind === 'unrenewed' ? '产品未填' : '科目未填'),
    hoursText(item.remainingHours),
    hoursText(item.planHours),
    item.riskReason + ' → ' + item.advice,
  ];
}

export function buildActionSheet(input: {
  date: string;
  /** 页面上已经筛过的行 */
  items: ActionListItem[];
  /** 例如「学管 郑淼林」「只看未催」 */
  filterText?: string;
  /** 今日聚焦配额说明，例如「每人 5 条」；全量名单时留空 */
  focusText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? ACTION_ROW_LIMIT;
  const totalLimit = input.totalLimit ?? ACTION_TOTAL_LIMIT;

  const groups = new Map<string, ActionListItem[]>();
  for (const item of input.items) {
    const key = ownerOf(item);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  // 紧急多的学管先上图：图里前两块就是今天最该打的电话
  const ordered = [...groups.entries()].sort((a, b) => {
    const urgent = (list: ActionListItem[]) => list.filter(item => item.rank === 0).length;
    return urgent(b[1]) - urgent(a[1]) || b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN');
  });

  const sections: PendingSheetSection[] = [];
  let drawn = 0;
  let dropped = 0;
  for (const [owner, list] of ordered) {
    const room = totalLimit - drawn;
    if (room <= 0) {
      dropped += list.length;
      continue;
    }
    const take = Math.min(limit, room);
    drawn += Math.min(take, list.length);
    dropped += Math.max(0, list.length - take);
    const students = new Set(list.map(item => item.studentKey)).size;
    const urgent = list.filter(item => item.rank === 0).length;
    sections.push({
      heading: owner,
      subheading: list.length + ' 条 · ' + students + ' 名学生' + (urgent > 0 ? ' · 紧急 ' + urgent : ''),
      rows: list.slice(0, take).map(actionRowCells),
      overflow: Math.max(0, list.length - take),
      headers: ACTION_SHEET_HEADERS,
      numericColumns: ACTION_NUMERIC,
      emphasisColumn: ACTION_EMPHASIS,
    });
  }

  const owners = new Set(input.items.map(ownerOf)).size;
  const students = new Set(input.items.map(item => item.studentKey)).size;
  return {
    title: '今日行动 · ' + input.date,
    subtitle: [
      input.items.length + ' 条 / ' + students + ' 名学生 / ' + owners + ' 位学管',
      input.focusText,
      input.filterText,
    ].filter(Boolean).join(' · '),
    headers: ACTION_SHEET_HEADERS,
    numericColumns: ACTION_NUMERIC,
    emphasisColumn: ACTION_EMPHASIS,
    sections,
    footer:
      (dropped > 0 ? '另有 ' + dropped + ' 条没画进来（按学管分块，整张图最多 ' + totalLimit + ' 行），完整名单用「导出 CSV」或「复制清单」。' : '') +
      ' 块内顺序与页面一致：紧急 → 重点 → 跟进；一个学生可能出现在多条行动里，但「今日聚焦」下每人每天只推一条。生成于 ' + (input.generatedAt ?? '') + '。',
  };
}

export function actionSheetFilename(date: string, extra?: string): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');
  return ['今日行动', date, extra].filter(Boolean).map(value => safe(String(value))).join('-') + '.png';
}
