import { api } from '../api/client';
import type { CsvColumn } from './exportCsv';

/** 后端 GET /api/renewal/analytics/subject-warnings 的响应体：{ warnings }，可能为 null。 */
export const SUBJECT_WARNINGS_PATH = '/renewal/analytics/subject-warnings';

export interface WeekRange {
  weekStart: string;
  weekEnd: string;
}

export type FinishWeek = 'this' | 'next';

export interface SubjectStopWarning {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  subject: string;
  /** 科次余额状态（多产品行合并后的展示值，如「在读」或「在读 / 停课」）。 */
  status: string;
  statuses: string[];
  productType: string | null;
  productTypes: string[];
  remainingHours: number;
  /** 最近一次已结算且实际课消 > 0 的授课日。 */
  lastSettledDate: string;
  /** asOf 与该结算日的 UTC 自然日差（> 7 才入名单）。 */
  daysSinceSettled: number;
  /** 余额最近变更日（YYYYMMDD，原样展示，仅辅助参考）。 */
  lastBalanceChangeDate: string | null;
  /** 余额快照日。 */
  snapshotAt: string | null;
}

export interface SubjectFinishWarning {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  subject: string;
  teacher: string | null;
  productType: string | null;
  planHours: number;
  courseNum: number;
  /** 排课快照里的学生状态，固定为「结课」。 */
  status: string;
  finishWeek: FinishWeek;
  weekStart: string;
  weekEnd: string;
}

export interface SubjectChurnStats {
  stopPairs: number;
  finishPairs: number;
  stopHours: number;
  finishHours: number;
  /** 在读、有余额、当前无活跃排课，但缺已结算课次无法判断的科次数。 */
  missingSettlement: number;
}

export interface SubjectChurnCoverage {
  balanceSnapshotAt: string | null;
  planRows: number;
  planWeekStarts: string[];
  planWeekEnd: string | null;
}

export interface SubjectChurnWarnings {
  reportId: number;
  asOf: string;
  stopDays: 7;
  thisWeek: WeekRange;
  nextWeek: WeekRange;
  coverage: SubjectChurnCoverage;
  stop: SubjectStopWarning[];
  finish: SubjectFinishWarning[];
  stats: SubjectChurnStats;
  notes: string[];
}

export interface SubjectChurnFilters {
  /** 'all' 或学管展示标签（空学管归一为「未分配」）。 */
  manager: string;
  /** 停课：'all' 或科次状态展示值。 */
  status: string;
  /** 结课：'all' | 'this' | 'next'。 */
  week: 'all' | FinishWeek;
  /** 学生 / 科目 / 学管 / 年级 / 教师 / 产品 / 状态 关键字。 */
  keyword: string;
}

/** 科次预警接口地址；reportId 必须是正整数。 */
export function subjectWarningsUrl(reportId: number): string {
  if (!Number.isInteger(reportId) || reportId <= 0) throw new Error('reportId 必须是正整数');
  return SUBJECT_WARNINGS_PATH + '?reportId=' + encodeURIComponent(String(reportId));
}

/** 拉取指定批次的科次停课/结课预警；返回 null 表示该批次不存在、不属于当前账号或没有余额快照。 */
export async function fetchSubjectChurnWarnings(reportId: number): Promise<SubjectChurnWarnings | null> {
  const res = await api.get<{ warnings: SubjectChurnWarnings | null }>(subjectWarningsUrl(reportId));
  return res?.warnings ?? null;
}

/** 学管空值在所有展示/筛选/CSV 中统一显示为「未分配」。 */
export function managerLabel(manager: string | null | undefined): string {
  const text = (manager ?? '').trim();
  return text === '' ? '未分配' : text;
}

export function finishWeekLabel(week: FinishWeek): string {
  return week === 'this' ? '本周' : '下周';
}

/** 结课余量行的周次文案，如「本周（12-14 ~ 12-20）」。 */
export function finishWeekRangeLabel(row: Pick<SubjectFinishWarning, 'finishWeek' | 'weekStart' | 'weekEnd'>): string {
  return finishWeekLabel(row.finishWeek) + '（' + row.weekStart.slice(5) + ' ~ ' + row.weekEnd.slice(5) + '）';
}

/** 课时的可读写法：整数原样，小数最多两位并去掉末尾 0。 */
export function formatHours(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function matchesKeyword(text: string, keyword: string): boolean {
  const needle = keyword.trim().toLowerCase();
  if (needle === '') return true;
  return text.toLowerCase().includes(needle);
}

function includesKeyword(row: Record<string, unknown>, fields: string[], keyword: string): boolean {
  if (keyword.trim() === '') return true;
  const haystack = fields
    .map((field) => {
      const value = row[field];
      if (value === null || value === undefined) return '';
      return Array.isArray(value) ? value.join(' ') : String(value);
    })
    .join(' ');
  return matchesKeyword(haystack, keyword);
}

export function filterStopWarnings(
  rows: SubjectStopWarning[],
  filter: Pick<SubjectChurnFilters, 'manager' | 'status' | 'keyword'>,
): SubjectStopWarning[] {
  const keyword = filter.keyword ?? '';
  return rows.filter((row) => {
    if (filter.manager && filter.manager !== 'all' && managerLabel(row.manager) !== filter.manager) return false;
    if (filter.status && filter.status !== 'all' && row.status !== filter.status) return false;
    return includesKeyword(
      row as unknown as Record<string, unknown>,
      ['studentName', 'studentId', 'subject', 'grade', 'status', 'manager', 'productTypes', 'lastSettledDate'],
      keyword,
    );
  });
}

export function filterFinishWarnings(
  rows: SubjectFinishWarning[],
  filter: Pick<SubjectChurnFilters, 'manager' | 'week' | 'keyword'>,
): SubjectFinishWarning[] {
  const keyword = filter.keyword ?? '';
  return rows.filter((row) => {
    if (filter.manager && filter.manager !== 'all' && managerLabel(row.manager) !== filter.manager) return false;
    if (filter.week && filter.week !== 'all' && row.finishWeek !== filter.week) return false;
    return includesKeyword(
      row as unknown as Record<string, unknown>,
      [
        'studentName',
        'studentId',
        'subject',
        'grade',
        'status',
        'manager',
        'teacher',
        'productType',
        'weekStart',
        'weekEnd',
      ],
      keyword,
    );
  });
}

/** 汇总两类名单中出现的学管展示标签（去重、按中文排序），用于筛选下拉。 */
export function collectManagers(stop: SubjectStopWarning[], finish: SubjectFinishWarning[]): string[] {
  const seen = new Set<string>();
  for (const row of stop) seen.add(managerLabel(row.manager));
  for (const row of finish) seen.add(managerLabel(row.manager));
  return Array.from(seen).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 停课名单里出现的状态展示值（去重、按中文排序），用于筛选下拉。 */
export function collectStopStatuses(rows: SubjectStopWarning[]): string[] {
  return Array.from(new Set(rows.map((row) => row.status))).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 停课 CSV 中文表头（含上次已结算日与超期天数口径）。 */
export function stopCsvColumns(): CsvColumn<SubjectStopWarning>[] {
  return [
    { label: '学生', value: (row) => row.studentName },
    { label: '年级', value: (row) => row.grade ?? '' },
    { label: '学管', value: (row) => managerLabel(row.manager) },
    { label: '科目', value: (row) => row.subject },
    { label: '科次状态', value: (row) => row.status },
    { label: '产品', value: (row) => row.productTypes.join(' / ') || row.productType || '' },
    { label: '剩余课时', value: (row) => row.remainingHours },
    { label: '上次结算日（已结算且实际课消>0）', value: (row) => row.lastSettledDate },
    { label: '超期天数', value: (row) => row.daysSinceSettled },
    { label: '最近余额变更日', value: (row) => row.lastBalanceChangeDate ?? '' },
    { label: '余额快照日', value: (row) => row.snapshotAt ?? '' },
  ];
}

/** 结课计划提示 CSV 中文表头；导出的是排课快照里的「结课」计划状态，不是已确认结课。 */
export function finishCsvColumns(): CsvColumn<SubjectFinishWarning>[] {
  return [
    { label: '学生', value: (row) => row.studentName },
    { label: '年级', value: (row) => row.grade ?? '' },
    { label: '学管', value: (row) => managerLabel(row.manager) },
    { label: '科目', value: (row) => row.subject },
    { label: '周次', value: (row) => finishWeekLabel(row.finishWeek) },
    { label: '周开始', value: (row) => row.weekStart },
    { label: '周结束', value: (row) => row.weekEnd },
    { label: '计划课时', value: (row) => row.planHours },
    { label: '计划课次', value: (row) => row.courseNum },
    { label: '教师', value: (row) => row.teacher ?? '' },
    { label: '产品类型', value: (row) => row.productType ?? '' },
    { label: '排课状态（计划提示，考勤后需复核）', value: (row) => row.status },
  ];
}
