import type { PendingSheet, PendingSheetSection } from './pendingSheet';
import type { WeeklyLowAverageRow, WeeklyRiskBoard, WeeklyUnlistedRow, WeeklyUnplannedRow } from './weeklyRisk';

/**
 * 单科周均调控的图片版：一张图只画当前 tab 的名单，按科组分块——
 * 判断「是个别科次漏排，还是整个科组偏低」时，看块比看行快。
 * 排版数据在这里算好，画图交给 exportImage.ts（jsdom 没有 canvas，纯数据才能进单测）。
 */

export type WeeklyTabKey = 'A' | 'B' | 'C' | 'D';

export const WEEKLY_TAB_LABEL: Record<WeeklyTabKey, string> = {
  A: 'A 两周都未排',
  B: 'B 本周新排未在上周分母',
  C: 'C 连续两周低周均',
  D: 'D 周均达标（良性）',
};

/** 每块最多列多少行 */
export const WEEKLY_ROW_LIMIT = 12;
/** 整张图最多列多少行 */
export const WEEKLY_TOTAL_LIMIT = 48;

const GROUP_UNKNOWN = '未归类科组';

function hours(value: number | null | undefined): string {
  return value == null ? '—' : value.toFixed(1) + 'h';
}

function groupOf(row: { group?: string }): string {
  return row.group && row.group.trim() ? row.group : GROUP_UNKNOWN;
}

type AnyRow = WeeklyUnplannedRow | WeeklyUnlistedRow | WeeklyLowAverageRow;

function statusOf(row: AnyRow): string {
  const statuses = 'balanceStatuses' in row && row.balanceStatuses ? row.balanceStatuses : [];
  if (statuses.length > 0) return statuses.join('/');
  return ('statusFlag' in row ? row.statusFlag : null) ?? '—';
}

function settledOf(row: AnyRow): string {
  return ('lastSettledDate' in row ? row.lastSettledDate : null) ?? '—';
}

/** 与页面同口径：优先具体排课日；旧快照没有排课日时回退周范围，并标明不是具体日。 */
function lastPlanOf(row: AnyRow): string {
  const date = 'lastPlanDate' in row ? row.lastPlanDate : null;
  if (date) return date;
  const start = 'lastPlanWeekStart' in row ? row.lastPlanWeekStart : null;
  const end = 'lastPlanWeekEnd' in row ? row.lastPlanWeekEnd : null;
  return start ? '周 ' + start + '~' + (end ?? '') : '—';
}

function unallocatedOf(row: WeeklyUnplannedRow): string {
  if (!row.hasUnallocatedContract) return '—';
  const parts = [];
  if ((row.unallocatedHours ?? 0) > 0.01) parts.push('未分配 ' + hours(row.unallocatedHours));
  if ((row.pendingContractHours ?? 0) > 0.01) parts.push('待开课 ' + hours(row.pendingContractHours));
  return parts.length > 0 ? parts.join(' / ') : '有未分配合同';
}

function planOf(row: WeeklyUnlistedRow): string {
  if (!row.hasMultiSubjectPlan) return hours(row.planHours);
  return (row.planHours > 0 ? hours(row.planHours) + ' + ' : '') + '多科合计 ' + hours(row.multiSubjectPlanHours ?? 0);
}

function coursesOf(row: WeeklyUnlistedRow): string {
  if (!row.hasMultiSubjectPlan) return row.courseNum + ' 次';
  return (row.courseNum > 0 ? row.courseNum + ' + ' : '') + (row.multiSubjectCourseNum ?? 0) + ' 次（含多科合计）';
}

function teachersOf(row: { teachers: string[] }): string {
  return row.teachers.length > 0 ? row.teachers.join('、') : '—';
}

export function weeklySheetHeaders(tab: WeeklyTabKey, hoursActual: boolean): string[] {
  const common = ['学生', '年级', '学管师', '科目', '科组', '科目状态', '上次已结算', '上次预排'];
  if (tab === 'A') return [...common, '任课老师', '该科剩余', '学生总剩余', '未分配课时合同'];
  if (tab === 'B') return [...common, '与上周差异', '本周计划', '科次数', '任课老师', '产品类型'];
  return [
    ...common,
    '任课老师',
    hoursActual ? '上上周实际' : '上上周计划',
    hoursActual ? '上周实际' : '上周计划',
    '两周平均',
    '该科剩余',
  ];
}

export function weeklySheetRowCells(
  tab: WeeklyTabKey,
  row: WeeklyUnplannedRow | WeeklyUnlistedRow | WeeklyLowAverageRow,
): string[] {
  const head = [
    row.studentName,
    row.grade || '—',
    row.manager || '—',
    row.subject,
    groupOf(row),
    statusOf(row),
    settledOf(row),
    lastPlanOf(row),
  ];
  if (tab === 'A') {
    const a = row as WeeklyUnplannedRow;
    return [...head, teachersOf(a), hours(a.remainingHours), hours(a.studentRemainingHours), unallocatedOf(a)];
  }
  if (tab === 'B') {
    const b = row as WeeklyUnlistedRow;
    return [
      ...head,
      b.reason === 'student' ? '上周无该生' : '新增科目',
      planOf(b),
      coursesOf(b),
      teachersOf(b),
      b.productTypes.length > 0 ? b.productTypes.join('、') : '—',
    ];
  }
  const c = row as WeeklyLowAverageRow;
  return [
    ...head,
    teachersOf(c),
    hours(c.beforeWeekHours),
    hours(c.lastWeekHours),
    hours(c.twoWeekAvg),
    hours(c.remainingHours),
  ];
}

export function buildWeeklySheet(input: {
  tab: WeeklyTabKey;
  board: WeeklyRiskBoard;
  /** 页面上已经筛过的行（含当前排序） */
  rows: Array<WeeklyUnplannedRow | WeeklyUnlistedRow | WeeklyLowAverageRow>;
  hoursActual?: boolean;
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? WEEKLY_ROW_LIMIT;
  const totalLimit = input.totalLimit ?? WEEKLY_TOTAL_LIMIT;
  const headers = weeklySheetHeaders(input.tab, input.hoursActual ?? false);

  const groups = new Map<string, typeof input.rows>();
  for (const row of input.rows) {
    const key = groupOf(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  // 科次多的科组先上图：C 名单里数学组往往占一半，放第一块才看得出整体偏低
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN'));
  const sections: PendingSheetSection[] = [];
  let drawn = 0;
  let dropped = 0;
  for (const [group, list] of ordered) {
    const room = totalLimit - drawn;
    if (room <= 0) {
      dropped += list.length;
      continue;
    }
    const take = Math.min(limit, room);
    drawn += Math.min(take, list.length);
    dropped += Math.max(0, list.length - take);
    sections.push({
      heading: group,
      subheading:
        list.length +
        ' 个科次' +
        (list.some((row) => remainingOf(row) != null) ? ' · 剩余合计 ' + sumHours(list).toFixed(1) + 'h' : ''),
      rows: list.slice(0, take).map((row) => weeklySheetRowCells(input.tab, row)),
      overflow: Math.max(0, list.length - take),
      headers,
      numericColumns: input.tab === 'A' ? [9, 10] : input.tab === 'B' ? [9, 10] : [9, 10, 11, 12],
      emphasisColumn: input.tab === 'B' ? 9 : input.tab === 'A' ? 9 : 11,
    });
  }

  const weekRange =
    input.tab === 'B'
      ? input.board.thisWeek.start + ' ~ ' + input.board.thisWeek.end
      : input.tab === 'A'
        ? input.board.thisWeek.start + ' ~ ' + input.board.nextWeek.end
        : (input.board.beforeWeek?.weekStart ?? '—') + ' ~ ' + (input.board.week?.weekEnd ?? '—');
  const students = new Set(input.rows.map((row) => row.studentId || row.studentName)).size;
  const note =
    input.tab === 'A'
      ? '本周与下周排课快照都为 0：先核实是否漏排；已结课的确认是否仍有剩余课时。'
      : input.tab === 'B'
        ? '本周有正课时或课次数，但不在上周单科周均明细：核对首次排课或新增科目的统计归属。'
        : (input.hoursActual ? '按两周逐节考勤已扣费实际小时' : '按两周单科排课计划小时（不是财务确认课消）') +
          '，阈值严格 ' +
          (input.tab === 'C' ? '< ' : '≥ ') +
          '2h。';

  return {
    title: '单科周均调控 · ' + WEEKLY_TAB_LABEL[input.tab],
    subtitle: [weekRange, input.rows.length + ' 个科次 / ' + students + ' 名学生', input.filterText]
      .filter(Boolean)
      .join(' · '),
    headers,
    numericColumns: input.tab === 'A' ? [9, 10] : input.tab === 'B' ? [9, 10] : [9, 10, 11, 12],
    emphasisColumn: input.tab === 'B' ? 9 : input.tab === 'A' ? 9 : 11,
    sections,
    footer:
      (dropped > 0
        ? '另有 ' +
          dropped +
          ' 个科次没画进来（按科组分块，整张图最多 ' +
          totalLimit +
          ' 行），完整清单用「导出 CSV」。'
        : '') +
      note +
      ' 科次口径 = 学生 ID + 科目；科组由科目名归并（数学→数学组；语文/英语/政治/历史/地理→文科组；物理/化学/生物/科学→理综组；其余为「未归类科组」）。生成于 ' +
      (input.generatedAt ?? '') +
      '。',
  };
}

function remainingOf(row: AnyRow): number | null {
  return 'remainingHours' in row ? (row.remainingHours ?? null) : null;
}

function sumHours(list: AnyRow[]): number {
  return list.reduce((sum, row) => sum + (remainingOf(row) ?? 0), 0);
}

export function weeklySheetFilename(tab: WeeklyTabKey, weekStart: string, weekEnd: string, extra?: string): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');
  return (
    ['单科周均调控', tab, weekStart + '至' + weekEnd, extra]
      .filter(Boolean)
      .map((value) => safe(String(value)))
      .join('-') + '.png'
  );
}
