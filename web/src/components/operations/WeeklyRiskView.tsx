import { useEffect, useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import ExportButton from '../ui/ExportButton';
import { BiStat } from '../renewal/bi/BiCharts';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import BarList from '../renewal/BarList';
import { ImageDown } from 'lucide-react';
import { downloadPendingSheetPng } from '../../lib/exportImage';
import { buildWeeklySheet, weeklySheetFilename } from '../../lib/weeklySheet';
import { localStamp } from '../../lib/localDate';
import {
  fetchWeeklyRisk,
  type WeeklyRiskBoard,
  type WeeklyArchiveOption,
  type WeeklyUnplannedRow,
  type WeeklyUnlistedRow,
  type WeeklyLowAverageRow,
} from '../../lib/weeklyRisk';

type TabKey = 'A' | 'B' | 'C' | 'D';
type AnyRow = WeeklyUnplannedRow | WeeklyUnlistedRow | WeeklyLowAverageRow;
type SortKey = 'status' | 'default' | 'grade' | 'group' | 'hours' | 'avg' | 'lastplan';

const GRADE_ORDER = ['初一', '初二', '初三', '高一', '高二', '高三'];
const GROUP_UNKNOWN = '未归类科组';
const STATUS_ORDER = ['在读', '停课', '结课'];

function stamp(value: string | null): string {
  if (!value) return '—';
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return value;
  // BI 快照时间是 UTC；统一按北京时间展示，避免周一凌晨看错日期。
  return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}
function plusDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function hours(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const rounded = Math.round(value * 100) / 100;
  return (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')) + 'h';
}
function remainingTone(value: number | null): string {
  if (value === null) return 'text-slate-500';
  return value <= 0
    ? 'font-medium text-rose-600 dark:text-rose-400'
    : value <= 12
      ? 'font-medium text-amber-700 dark:text-amber-300'
      : 'text-slate-700 dark:text-slate-200';
}
function managerOf(row: AnyRow): string {
  return row.manager || '未匹配学管';
}
function statusesOf(row: AnyRow): string[] {
  const statuses = ('balanceStatuses' in row ? row.balanceStatuses : undefined) ?? [];
  if (statuses.length > 0) return statuses;
  const fallback = 'statusFlag' in row ? row.statusFlag : null;
  return fallback ? [fallback] : [];
}
function settledOf(row: AnyRow): string {
  return ('lastSettledDate' in row ? row.lastSettledDate : null) ?? '—';
}
/** 科目状态排序：在读 → 停课 → 结课 → 其他状态 → 未知（没有状态）。 */
function statusTextRank(status: string): number {
  const index = STATUS_ORDER.indexOf(status);
  if (index !== -1) return index;
  return status === '未知' ? STATUS_ORDER.length + 1 : STATUS_ORDER.length;
}
function statusRank(row: AnyRow): number {
  const statuses = statusesOf(row);
  if (statuses.length === 0) return STATUS_ORDER.length + 1;
  return Math.min(...statuses.map(statusTextRank));
}
/** 已同步排课快照里该科次最晚的排课日；旧数据只有周范围时返回 null。 */
function lastPlanDateOf(row: AnyRow): string | null {
  const date = 'lastPlanDate' in row ? row.lastPlanDate : null;
  return date || null;
}
/** 旧排课快照没有具体排课日时，只能用该科次最近一次有排课的周范围兜底（不是具体日）。 */
function lastPlanWeekOf(row: AnyRow): string | null {
  const start = 'lastPlanWeekStart' in row ? row.lastPlanWeekStart : null;
  const end = 'lastPlanWeekEnd' in row ? row.lastPlanWeekEnd : null;
  return start ? start + '~' + (end ?? '') : null;
}
/** CSV 与页面同口径：优先具体排课日，没有时保留旧快照的周范围并标「周」。 */
function lastPlanDateOrWeekOf(row: AnyRow): string {
  const date = lastPlanDateOf(row);
  if (date) return date;
  const week = lastPlanWeekOf(row);
  return week ? '周 ' + week : '';
}
function rowText(row: AnyRow): string {
  return [row.studentName, row.studentId, row.grade, row.manager, row.subject, ...row.teachers, ...row.productTypes]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}
function groupOf(row: AnyRow): string {
  return 'group' in row && row.group ? row.group : GROUP_UNKNOWN;
}
function gradeRank(grade: string | null): number {
  const index = GRADE_ORDER.indexOf(grade || '');
  return index === -1 ? GRADE_ORDER.length : index;
}
function compareRows(key: SortKey) {
  const byBase = (a: AnyRow, b: AnyRow) =>
    managerOf(a).localeCompare(managerOf(b), 'zh-CN') ||
    a.studentName.localeCompare(b.studentName, 'zh-CN') ||
    a.subject.localeCompare(b.subject, 'zh-CN');
  return (a: AnyRow, b: AnyRow) => {
    if (key === 'status') return statusRank(a) - statusRank(b) || byBase(a, b);
    if (key === 'grade')
      return (
        gradeRank(a.grade) - gradeRank(b.grade) || (a.grade || '').localeCompare(b.grade || '', 'zh-CN') || byBase(a, b)
      );
    if (key === 'group') return groupOf(a).localeCompare(groupOf(b), 'zh-CN') || byBase(a, b);
    if (key === 'hours') {
      const left = 'remainingHours' in a ? a.remainingHours : null;
      const right = 'remainingHours' in b ? b.remainingHours : null;
      // 未知课时排最后：不是 0，不能假装它最紧急。
      if (left === null && right !== null) return 1;
      if (right === null && left !== null) return -1;
      if (left !== null && right !== null && left !== right) return left - right;
      return byBase(a, b);
    }
    if (key === 'avg') {
      const left = 'twoWeekAvg' in a ? a.twoWeekAvg : null;
      const right = 'twoWeekAvg' in b ? b.twoWeekAvg : null;
      if (left !== null && right !== null && left !== right) return left - right;
      return byBase(a, b);
    }
    if (key === 'default') return 0; // 服务端已按「学管 → 学生 → 科目」排好，保持原序不改动
    if (key === 'lastplan') {
      const left = 'lastPlanWeekStart' in a ? a.lastPlanWeekStart : null;
      const right = 'lastPlanWeekStart' in b ? b.lastPlanWeekStart : null;
      if (!left && !right) return byBase(a, b);
      if (!left) return 1;
      if (!right) return -1;
      return right.localeCompare(left) || byBase(a, b);
    }
    return byBase(a, b);
  };
}

export const WEEKLY_UNPLANNED_COLUMNS: CsvColumn<WeeklyUnplannedRow>[] = [
  { label: '学生姓名', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '学管师', value: (row) => row.manager },
  { label: '学管师工号', value: (row) => row.managerNo },
  { label: '科目', value: (row) => row.subject },
  { label: '科组', value: (row) => groupOf(row) },
  { label: '科目当前状态', value: (row) => statusesOf(row).join('/') || '未知' },
  { label: '上次已结算日期', value: (row) => settledOf(row) },
  { label: '上次预排日期', value: (row) => lastPlanDateOrWeekOf(row) },
  {
    label: '最近排课周',
    value: (row) => (row.lastPlanWeekStart ? row.lastPlanWeekStart + ' ~ ' + (row.lastPlanWeekEnd ?? '') : ''),
  },
  { label: '最近排课周计划小时', value: (row) => row.lastPlanHours ?? '' },
  { label: '最近排课周科次数', value: (row) => row.lastPlanCourseNum ?? '' },
  { label: '任课老师', value: (row) => row.teachers.join('、') },
  { label: '产品类型', value: (row) => row.productTypes.join('、') },
  { label: '该科剩余小时', value: (row) => row.remainingHours },
  { label: '学生总剩余小时', value: (row) => row.studentRemainingHours },
  {
    label: '学生总余额来源',
    value: (row) =>
      row.studentRemainingSource === 'register'
        ? '在册余额'
        : row.studentRemainingSource === 'subject-sum'
          ? '科目余额合计'
          : '无',
  },
  { label: '未分配小时', value: (row) => row.unallocatedHours },
  { label: '待开课合同小时', value: (row) => row.pendingContractHours },
  { label: '有未分配课时合同', value: (row) => (row.hasUnallocatedContract ? '是' : '否') },
  {
    label: '建议动作',
    value: (row) =>
      row.hasUnallocatedContract ? '核对未分配/待开课合同，再确认补排或结课' : '核实是否漏排，或确认结课/调整排课',
  },
];
export const WEEKLY_UNLISTED_COLUMNS: CsvColumn<WeeklyUnlistedRow>[] = [
  { label: '学生姓名', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '学管师', value: (row) => row.manager },
  { label: '科目', value: (row) => row.subject },
  { label: '科组', value: (row) => groupOf(row) },
  { label: '科目当前状态', value: (row) => statusesOf(row).join('/') || '未知' },
  { label: '上次已结算日期', value: (row) => settledOf(row) },
  { label: '上次预排日期', value: (row) => lastPlanDateOrWeekOf(row) },
  { label: '与上周差异', value: (row) => (row.reason === 'student' ? '上周无该生' : '新增科目') },
  { label: '单科排课行计划小时', value: (row) => row.planHours },
  { label: '多科合计行计划小时（未摊到单科）', value: (row) => row.multiSubjectPlanHours },
  { label: '单科排课行科次数', value: (row) => row.courseNum },
  { label: '多科合计行科次数', value: (row) => row.multiSubjectCourseNum },
  { label: '任课老师', value: (row) => row.teachers.join('、') },
  { label: '产品类型', value: (row) => row.productTypes.join('、') },
  { label: '建议动作', value: () => '核对是否首次排课或新增科目，确认统计归属' },
];
export const WEEKLY_LOW_AVG_COLUMNS: CsvColumn<WeeklyLowAverageRow>[] = [
  { label: '学生姓名', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '学管师', value: (row) => row.manager },
  { label: '学管师工号', value: (row) => row.managerNo },
  { label: '科目', value: (row) => row.subject },
  { label: '科组', value: (row) => groupOf(row) },
  { label: '科目当前状态', value: (row) => statusesOf(row).join('/') || '未知' },
  { label: '上次已结算日期', value: (row) => settledOf(row) },
  { label: '上次预排日期', value: (row) => lastPlanDateOrWeekOf(row) },
  { label: '任课老师', value: (row) => row.teachers.join('、') },
  { label: '产品类型', value: (row) => row.productTypes.join('、') },
  { label: '上上周计划小时', value: (row) => row.beforeWeekHours },
  { label: '上周计划小时', value: (row) => row.lastWeekHours },
  { label: '两周平均计划小时', value: (row) => row.twoWeekAvg },
  { label: '该科剩余小时', value: (row) => row.remainingHours },
  { label: '口径', value: () => '两周排课计划小时均严格小于阈值；不是财务确认课消' },
  { label: '建议动作', value: () => '连续两周低于 2h，核实低频原因并确认后续排课频次' },
];

export const WEEKLY_LOW_ACTUAL_COLUMNS: CsvColumn<WeeklyLowAverageRow>[] = [
  { label: '学生姓名', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '学管师', value: (row) => row.manager },
  { label: '学管师工号', value: (row) => row.managerNo },
  { label: '科目', value: (row) => row.subject },
  { label: '科组', value: (row) => groupOf(row) },
  { label: '科目当前状态', value: (row) => statusesOf(row).join('/') || '未知' },
  { label: '上次已结算日期', value: (row) => settledOf(row) },
  { label: '上次预排日期', value: (row) => lastPlanDateOrWeekOf(row) },
  { label: '任课老师', value: (row) => row.teachers.join('、') },
  { label: '产品类型', value: (row) => row.productTypes.join('、') },
  { label: '上上周已扣费实际小时', value: (row) => row.beforeWeekHours },
  { label: '上周已扣费实际小时', value: (row) => row.lastWeekHours },
  { label: '两周平均已扣费小时', value: (row) => row.twoWeekAvg },
  { label: '该科剩余小时', value: (row) => row.remainingHours },
  { label: '口径', value: () => '逐节考勤已扣费实际小时：两周均严格小于阈值；不是排课计划小时' },
  { label: '建议动作', value: () => '连续两周低于 2h，核实低频原因并确认后续排课频次' },
];

const chip = (selected: boolean) =>
  selected
    ? 'rounded-full bg-slate-800 px-3 py-1 text-[11px] font-medium text-white dark:bg-slate-200 dark:text-slate-900'
    : 'rounded-full border border-slate-200 px-3 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800';
const managerChip = (selected: boolean) =>
  selected
    ? 'rounded-lg border border-brand-300 bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-200'
    : 'rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800';
const TH = 'px-3 py-2 font-medium whitespace-nowrap';
const TD = 'px-3 py-2 align-top';

export default function WeeklyRiskView({ refreshKey = 0 }: { refreshKey?: number }) {
  const [board, setBoard] = useState<WeeklyRiskBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [active, setActive] = useState<TabKey>('A');
  const [manager, setManager] = useState('全部');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('全部');
  const [gradeFilter, setGradeFilter] = useState('全部');
  const [groupFilter, setGroupFilter] = useState('全部');
  const [sortKey, setSortKey] = useState<SortKey>('status');
  const [reasonFilter, setReasonFilter] = useState<'all' | 'student' | 'subject'>('all');
  const [onlyUnallocated, setOnlyUnallocated] = useState(false);
  /** 非空 = 正在回看历史周（值为那一期本周的周一）；默认跟随当前周。 */
  const [archiveAnchor, setArchiveAnchor] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fetchWeeklyRisk(archiveAnchor ?? undefined)
      .then((next) => {
        if (alive) setBoard(next);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : '单科周均调控名单加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey, tick, archiveAnchor]);

  const managers = useMemo(() => {
    const names = new Set<string>();
    const sp = board?.subjectPlan;
    for (const row of [
      ...(sp?.unplanned.rows ?? []),
      ...(sp?.unlisted.rows ?? []),
      ...(sp?.lowAverage.rows ?? []),
      ...(sp?.healthy?.rows ?? []),
    ])
      names.add(managerOf(row));
    return [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [board]);

  if (!board) {
    if (error) {
      return (
        <div
          className="rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-900/20"
          role="alert"
        >
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          <button
            type="button"
            onClick={() => setTick((v) => v + 1)}
            className="mt-2 text-xs font-medium text-red-700 underline dark:text-red-300"
          >
            重试
          </button>
        </div>
      );
    }
    return (
      <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400" role="status">
        正在读取两周单科周均与排课快照…
      </div>
    );
  }

  const sp = board.subjectPlan;
  const week = board.week;
  const lowWaiting = sp.lowAverage.status === 'waiting';
  const healthy = sp.healthy;
  const healthyWaiting = !healthy || healthy.status === 'waiting';
  const healthyRows = healthy?.rows ?? [];
  const allRows = [...sp.unplanned.rows, ...sp.unlisted.rows, ...sp.lowAverage.rows, ...healthyRows] as AnyRow[];
  const statusSet = new Set(allRows.flatMap(statusesOf));
  if (allRows.some((row) => statusesOf(row).length === 0)) statusSet.add('未知');
  const statusOptions = [...statusSet].sort(
    (a, b) => statusTextRank(a) - statusTextRank(b) || a.localeCompare(b, 'zh-CN'),
  );
  const gradeOptions = [...new Set(allRows.map((row) => row.grade || '未填写'))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  );
  const groupOptions = [...new Set(allRows.map(groupOf))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const clearFilters = () => {
    setManager('全部');
    setQuery('');
    setStatusFilter('全部');
    setGradeFilter('全部');
    setGroupFilter('全部');
    setReasonFilter('all');
    setOnlyUnallocated(false);
  };
  const switchTab = (next: TabKey) => {
    setActive(next);
    clearFilters();
  };
  const archiveWeeks = board.archiveWeeks ?? [];
  const viewingArchive = archiveAnchor !== null;
  const openArchive = (item: WeeklyArchiveOption) => {
    setActive('A');
    clearFilters();
    setArchiveAnchor(item.viewAnchor);
  };

  if (board.status === 'waiting') {
    return (
      <div className="space-y-4">
        {viewingArchive && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50/70 px-4 py-3 text-xs text-violet-800 dark:border-violet-800/60 dark:bg-violet-900/20 dark:text-violet-200"
          >
            <span>
              正在回看历史周 {board.thisWeek.start} ~ {board.thisWeek.end}：
              {board.reason ?? '这一期所需快照未齐，名单暂未就绪'}
            </span>
            <button
              type="button"
              onClick={() => setArchiveAnchor(null)}
              disabled={loading}
              className="rounded-lg border border-violet-300 px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 dark:border-violet-700"
            >
              {loading ? '读取中…' : '回到当前周'}
            </button>
          </div>
        )}
        <Card>
          <CardBody>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">单科周均调控</h2>
            <p className="mt-1 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              把上周单科周均分母、本周和下周排课快照放在一起，按学生 × 科目形成四张名单：A 两周都未排、B
              本周新排但不在上周分母、C 连续两周低周均、D
              周均达标（良性对照）。仅作日常核实提醒，不自动改课、不自动改数。
            </p>
            <button
              type="button"
              onClick={() => setTick((v) => v + 1)}
              disabled={loading}
              className="mt-2 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"
            >
              {loading ? '读取中…' : '重新读取名单'}
            </button>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-900/20">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-200">名单暂未就绪</p>
              <p className="mt-1 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                {board.reason ?? '排课或周均快照未同步'}
              </p>
              <p className="mt-2 text-[11px] leading-relaxed text-amber-700/80 dark:text-amber-300/80">
                点右上角「同步数据」会一起更新最近两周的周均明细与排课快照；不会拿未就绪的旧周名单充当本周行动清单。
              </p>
            </div>
            {!viewingArchive && archiveWeeks.length > 0 && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-900/50">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  已有周次可回看（历史名单，不等于本周待办）
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  库里已经存有下面的周均明细。点开按当时两周的排课快照回看那一期名单，方便缺最新周时先核对上一期；当前周还是等新周报同步后再算。
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {archiveWeeks.map((item) => (
                    <button
                      key={item.weekId}
                      type="button"
                      onClick={() => openArchive(item)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-brand-300 hover:bg-brand-50/40 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-brand-700 dark:hover:bg-brand-900/20"
                    >
                      <span className="block text-xs font-medium text-slate-800 dark:text-slate-100">
                        回看 {item.viewAnchor} ~ {plusDays(item.viewAnchor, 6)} 名单
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        周均基线 {item.weekStart} ~ {item.weekEnd} · 单科周均 {item.subjectAvgCount ?? '—'} · 同步于{' '}
                        {stamp(item.fetchedAt)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    );
  }

  const activeRowsDb =
    active === 'A'
      ? sp.unplanned.rows
      : active === 'B'
        ? sp.unlisted.rows
        : active === 'C'
          ? sp.lowAverage.rows
          : healthyRows;
  const baseRows: AnyRow[] =
    active === 'A'
      ? sp.unplanned.rows.filter((row) => !onlyUnallocated || row.hasUnallocatedContract)
      : active === 'B'
        ? sp.unlisted.rows.filter((row) => reasonFilter === 'all' || row.reason === reasonFilter)
        : active === 'C'
          ? sp.lowAverage.rows
          : healthyRows;
  const q = query.trim().toLowerCase();
  const visible: AnyRow[] = baseRows
    .filter(
      (row) =>
        (manager === '全部' || managerOf(row) === manager) &&
        (statusFilter === '全部' ||
          (statusFilter === '未知' ? statusesOf(row).length === 0 : statusesOf(row).includes(statusFilter))) &&
        (gradeFilter === '全部' || (row.grade || '未填写') === gradeFilter) &&
        (groupFilter === '全部' || groupOf(row) === groupFilter) &&
        (!q || rowText(row).includes(q)),
    )
    .sort(compareRows(sortKey));
  const managerCount = new Map<string, number>();
  for (const row of baseRows) managerCount.set(managerOf(row), (managerCount.get(managerOf(row)) ?? 0) + 1);
  const filtering =
    manager !== '全部' ||
    q !== '' ||
    statusFilter !== '全部' ||
    gradeFilter !== '全部' ||
    groupFilter !== '全部' ||
    reasonFilter !== 'all' ||
    onlyUnallocated;
  const unallocatedCount = sp.unplanned.rows.filter((row) => row.hasUnallocatedContract).length;
  const unlistedReasonCount = (reason: 'student' | 'subject') =>
    sp.unlisted.rows.filter((row) => row.reason === reason).length;
  const statusLabelsOf = (row: AnyRow): string[] => {
    const statuses = statusesOf(row);
    return statuses.length > 0 ? statuses : ['未知'];
  };
  const tabStatusOptions = [...new Set(baseRows.flatMap(statusLabelsOf))].sort(
    (a, b) => statusTextRank(a) - statusTextRank(b) || a.localeCompare(b, 'zh-CN'),
  );
  const statusCount = new Map<string, number>();
  for (const row of baseRows)
    for (const label of statusLabelsOf(row)) statusCount.set(label, (statusCount.get(label) ?? 0) + 1);
  const tabLabel =
    active === 'A'
      ? 'A · 两周都未排'
      : active === 'B'
        ? 'B · 本周新排未在上周分母'
        : active === 'C'
          ? 'C · 连续两周低周均'
          : 'D · 周均达标（良性）';
  const tableName =
    active === 'A'
      ? 'A · 本周与下周均未排科次名单'
      : active === 'B'
        ? 'B · 本周已排但不在上周周均名单的科次'
        : active === 'C'
          ? 'C · 连续两周低周均科次名单'
          : 'D · 两周周均达标科次名单';
  const lowSource = sp.lowAverage.hoursSource ?? 'plan';
  const lowActual = lowSource === 'actual_charged';
  const lowAttendanceSnapshots = sp.lowAverage.attendanceSnapshots ?? [];
  const lowThreshold = sp.lowAverage.threshold ?? 2;
  const healthySource = healthy?.hoursSource ?? 'plan';
  const healthyActual = healthySource === 'actual_charged';
  const exportRows = () => {
    if (visible.length === 0) return;
    if (active === 'A')
      downloadCsv(
        '单科周均调控-A两周未排-' + board.thisWeek.start + '-至-' + board.nextWeek.end,
        WEEKLY_UNPLANNED_COLUMNS,
        visible as WeeklyUnplannedRow[],
      );
    else if (active === 'B')
      downloadCsv(
        '单科周均调控-B新排科次-' + board.thisWeek.start + '-至-' + board.thisWeek.end,
        WEEKLY_UNLISTED_COLUMNS,
        visible as WeeklyUnlistedRow[],
      );
    else if (active === 'C')
      downloadCsv(
        '单科周均调控-C连续低周均-' + (board.beforeWeek?.weekStart ?? '') + '-至-' + (week?.weekEnd ?? ''),
        lowActual ? WEEKLY_LOW_ACTUAL_COLUMNS : WEEKLY_LOW_AVG_COLUMNS,
        visible as WeeklyLowAverageRow[],
      );
    else
      downloadCsv(
        '单科周均调控-D周均达标-' + (board.beforeWeek?.weekStart ?? '') + '-至-' + (week?.weekEnd ?? ''),
        healthyActual ? WEEKLY_LOW_ACTUAL_COLUMNS : WEEKLY_LOW_AVG_COLUMNS,
        visible as WeeklyLowAverageRow[],
      );
  };
  /** 图片版：按科组分块，方便发到群里问「这个组是不是整体漏排」。沿用当前筛选与排序。 */
  const exportPng = () => {
    if (visible.length === 0 || exporting) return;
    setExporting(true);
    try {
      const weekStart =
        active === 'A'
          ? board.thisWeek.start
          : active === 'B'
            ? board.thisWeek.start
            : (board.beforeWeek?.weekStart ?? '');
      const weekEnd = active === 'A' ? board.nextWeek.end : active === 'B' ? board.thisWeek.end : (week?.weekEnd ?? '');
      const scope = [
        manager !== '全部' ? '学管 ' + manager : '',
        statusFilter !== '全部' ? statusFilter : '',
        gradeFilter !== '全部' ? gradeFilter : '',
        groupFilter !== '全部' ? groupFilter : '',
        query.trim() ? '搜「' + query.trim() + '」' : '',
        onlyUnallocated ? '只看有未分配课时合同' : '',
        reasonFilter !== 'all' ? (reasonFilter === 'student' ? '上周无该生' : '新增科目') : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const sheet = buildWeeklySheet({
        tab: active,
        board,
        rows: visible,
        hoursActual: active === 'D' ? healthyActual : lowActual,
        filterText: scope,
        generatedAt: localStamp(),
      });
      downloadPendingSheetPng(sheet, weeklySheetFilename(active, weekStart, weekEnd, scope ? '筛选后' : undefined));
    } finally {
      setExporting(false);
    }
  };
  /** 本周名单按科组 / 年级分布，给「这个组整体偏不偏低」一个总览，不用逐行数。 */
  const groupBreakdown = (() => {
    const counts = new Map<string, number>();
    for (const row of baseRows) counts.set(groupOf(row), (counts.get(groupOf(row)) ?? 0) + 1);
    const max = Math.max(1, ...counts.values());
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value: value + ' 个科次', rawValue: value, ratio: value / max }));
  })();
  const gradeBreakdown = (() => {
    const counts = new Map<string, number>();
    for (const row of baseRows) counts.set(row.grade || '未填写', (counts.get(row.grade || '未填写') ?? 0) + 1);
    const max = Math.max(1, ...counts.values());
    return [...counts.entries()]
      .sort((a, b) => gradeRank(a[0]) - gradeRank(b[0]) || b[1] - a[1])
      .map(([label, value]) => ({ label, value: value + ' 个科次', rawValue: value, ratio: value / max }));
  })();
  const detailCopy =
    active === 'A'
      ? '上周单科周均明细里有这个学生 × 科目，但本周和下周排课快照都是 0（计划小时与课次数均无正数）。先核实是否漏排；若已结课请及时处理，若已排请检查排课单。'
      : active === 'B'
        ? '本周已有正课时或课次数，但该学生 × 科目不在上周单科周均明细。常见于新签、新增科目或上周未纳入统计；先核对业务归属，再决定是否调整排课或补登记。'
        : active === 'C'
          ? lowActual
            ? '上上周与上周都出现在单科周均明细，且两周逐节考勤的已扣费实际小时都严格低于 ' +
              lowThreshold +
              'h 的科次。已扣费小时按学生 ID + 科目聚合，可直接拆开排课时的多科合计行；它是教师已确认考勤、学管已审核并完成扣费的实际课时，不是排课计划。'
            : '上上周与上周都出现在单科周均明细，且两周单科排课计划小时都严格低于 ' +
              lowThreshold +
              'h 的科次。按两周平均值从低到高排列，供核实低频原因；这里用的是排课计划小时，不是财务确认课消。若某周只有「数学,物理」多科合计行，小时无法归到单科，不据此判定低周均。'
          : healthyActual
            ? '与 C 同一批两周都出现在单科周均明细的科次，但两周逐节考勤的已扣费实际小时平均已不低于 ' +
              lowThreshold +
              'h。这是良性对照：用来判断低周均到底是个别科次的问题，还是整个科组都偏低。'
            : '与 C 同一批两周都出现在单科周均明细的科次，但两周单科排课计划小时平均已不低于 ' +
              lowThreshold +
              'h。这是良性对照：用来判断低周均到底是个别科次的问题，还是整个科组都偏低；口径为排课计划小时，不是财务确认课消。';

  return (
    <div className="space-y-4">
      {viewingArchive && week && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50/70 px-4 py-3 text-xs text-violet-800 dark:border-violet-800/60 dark:bg-violet-900/20 dark:text-violet-200"
        >
          <div>
            <p className="font-medium">
              正在回看历史周 {board.thisWeek.start} ~ {board.thisWeek.end} 的名单
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed">
              周均基线 {week.weekStart} ~ {week.weekEnd}，排课取当时两周的快照；这是历史回看，不是当前待办。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setArchiveAnchor(null)}
            disabled={loading}
            className="rounded-lg border border-violet-300 px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 dark:border-violet-700"
          >
            {loading ? '读取中…' : '回到当前周'}
          </button>
        </div>
      )}
      <Card>
        <CardBody>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">单科周均调控</h2>
              <p className="mt-1 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                以「学生 ID + 科目」为科次口径，对照上周单科周均分母与本周、下周排课快照，分成四张名单：A 两周都未排、B
                本周新排未在上周分母、C 连续两周低周均、D 周均达标（良性对照）。名单每周一 0
                点后随新一期周均明细更新；建议在周日 24:00 前按学管核实并处理，避免漏排、错归属或长期低频消耗。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTick((v) => v + 1)}
              disabled={loading}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {loading ? '读取中…' : '重新读取名单'}
            </button>
          </div>
          {error && (
            <p
              role="alert"
              className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300"
            >
              刷新失败：{error}（当前显示上一次读取的名单）
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            {week && (
              <span>
                上周周均：
                <b className="font-medium text-slate-700 dark:text-slate-200">
                  {week.weekName}（{week.weekStart} ~ {week.weekEnd}）
                </b>
              </span>
            )}
            <span>
              {viewingArchive ? '历史对照' : '对照排课'}：
              <b className="font-medium text-slate-700 dark:text-slate-200">
                本周 {board.thisWeek.start} ~ {board.thisWeek.end} · 下周 {board.nextWeek.start} ~ {board.nextWeek.end}
              </b>
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            周均明细快照 {stamp(week?.fetchedAt ?? null)} · 排课快照 {stamp(board.planSnapshotAt)}（北京时间）
          </p>
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <BiStat
          label="上周单科周均分母"
          value={sp.unplanned.denominatorPairs.toLocaleString('zh-CN') + ' 个科次'}
          tone="sky"
          hint={sp.unplanned.denominatorStudents + ' 名学生 · 单科明细 ' + (week?.subjectRows ?? 0) + ' 行'}
        />
        <BiStat
          label="A · 两周都未排"
          value={sp.unplanned.pairCount.toLocaleString('zh-CN') + ' 个科次'}
          tone="amber"
          hint={sp.unplanned.studentCount + ' 名学生 · 本周与下周排课均为 0'}
        />
        <BiStat
          label="B · 本周新排未登记"
          value={sp.unlisted.pairCount.toLocaleString('zh-CN') + ' 个科次'}
          tone="violet"
          hint={'本周已排 ' + sp.unlisted.scheduledPairs + ' 个科次，其中不在上周单科分母'}
        />
        <BiStat
          label="C · 连续两周低周均"
          value={lowWaiting ? '待补数据' : sp.lowAverage.rows.length.toLocaleString('zh-CN') + ' 个科次'}
          tone="emerald"
          hint={
            lowWaiting
              ? '缺上上周周均或两周排课快照'
              : lowActual
                ? '两周已扣费实际小时都 < ' + lowThreshold + 'h'
                : '两周排课计划小时都 < ' +
                  lowThreshold +
                  'h（非财务确认课消）' +
                  ((sp.lowAverage.multiSubjectUnknown ?? 0) > 0
                    ? '；另有 ' + sp.lowAverage.multiSubjectUnknown + ' 个多科合计未判定'
                    : '')
          }
        />
        <BiStat
          label="D · 周均达标（良性）"
          value={healthyWaiting ? '待补数据' : healthyRows.length.toLocaleString('zh-CN') + ' 个科次'}
          tone="slate"
          hint={
            healthyWaiting
              ? '缺上上周周均或两周排课快照'
              : healthyActual
                ? '两周已扣费实际小时平均 ≥ ' + lowThreshold + 'h'
                : '两周排课计划小时平均 ≥ ' + lowThreshold + 'h'
          }
        />
      </div>

      <Card>
        <CardBody>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">当前名单的结构：科组与年级</h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {tabLabel} · 共 {baseRows.length} 个科次，点条目即可只看这一类
            </span>
          </div>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">按科组</p>
              <div className="mt-2">
                <BarList
                  rows={groupBreakdown}
                  compact
                  onSelect={(label) => setGroupFilter(groupFilter === label ? '全部' : label)}
                />
              </div>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">按年级</p>
              <div className="mt-2">
                <BarList
                  rows={gradeBreakdown}
                  compact
                  onSelect={(label) => setGradeFilter(gradeFilter === label ? '全部' : label)}
                />
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      <div role="tablist" aria-label="单科周均调控名单" className="flex flex-wrap gap-2">
        {(['A', 'B', 'C', 'D'] as TabKey[]).map((key) => {
          const label =
            key === 'A'
              ? 'A · 两周都未排'
              : key === 'B'
                ? 'B · 本周新排未在上周分母'
                : key === 'C'
                  ? 'C · 连续两周低周均'
                  : 'D · 周均达标（良性）';
          const count =
            key === 'A'
              ? sp.unplanned.rows.length
              : key === 'B'
                ? sp.unlisted.rows.length
                : key === 'C'
                  ? lowWaiting
                    ? '待补'
                    : sp.lowAverage.rows.length
                  : healthyWaiting
                    ? '待补'
                    : healthyRows.length;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active === key}
              onClick={() => switchTab(key)}
              className={
                active === key
                  ? 'rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white shadow-sm dark:bg-slate-100 dark:text-slate-900'
                  : 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }
            >
              {label}（{count}）
            </button>
          );
        })}
      </div>

      <Card>
        <CardBody>
          <div role="tabpanel" aria-label={tabLabel} className="space-y-3">
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600 dark:bg-slate-900/60 dark:text-slate-300">
              {detailCopy}
            </p>
            {active === 'C' && !lowWaiting && (
              <div className="flex flex-wrap items-center gap-2 text-[11px]" data-testid="low-hours-source">
                <span
                  className={
                    lowActual
                      ? 'rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                      : 'rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                  }
                >
                  {lowActual ? '口径：逐节考勤 · 已扣费实际小时' : '口径：排课计划小时（估算）'}
                </span>
                {lowActual ? (
                  <span className="text-slate-500 dark:text-slate-400">
                    考勤快照{' '}
                    {lowAttendanceSnapshots.length > 0
                      ? lowAttendanceSnapshots.map((item) => item.snapshotDate).join('、')
                      : '已覆盖两周'}
                  </span>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">
                    两周逐节考勤未完整覆盖（缺已扣费明细、时长或晚于覆盖日的新快照），已自动回退排课计划小时
                  </span>
                )}
              </div>
            )}
            {active === 'C' && !lowWaiting && (sp.lowAverage.zeroBothWeeks ?? 0) > 0 && (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:bg-slate-900/60 dark:text-slate-300">
                另有 {sp.lowAverage.zeroBothWeeks} 个科次两周都是 0h，已经在 A 名单（两周都未排）里，C 不再重复列出。
              </p>
            )}
            {active === 'C' && !lowWaiting && (sp.lowAverage.multiSubjectUnknown ?? 0) > 0 && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
                有 {sp.lowAverage.multiSubjectUnknown}{' '}
                个科次至少一周只出现在多科合计排课行里，无法归属单科小时，暂不判定是否低于 {lowThreshold}h。
              </p>
            )}
            {active === 'C' && lowWaiting ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-900/20">
                <p className="text-sm font-medium text-amber-800 dark:text-amber-200">C 名单暂未就绪</p>
                <p className="mt-1 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  {sp.lowAverage.reason ?? '缺上上周周均或两周排课快照'}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-amber-700/80 dark:text-amber-300/80">
                  A / B 名单仍可正常查看；C 只在两周排课快照与上上周周均明细齐全后计算，不会用缺失数据推断为低周均。
                </p>
              </div>
            ) : active === 'D' && healthyWaiting ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-900/20">
                <p className="text-sm font-medium text-amber-800 dark:text-amber-200">D 名单暂未就绪</p>
                <p className="mt-1 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  {healthy?.reason ?? '缺上上周周均或两周排课快照'}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-amber-700/80 dark:text-amber-300/80">
                  D 与 C
                  同一批交集科次，只是两周平均达到阈值；两周数据不齐时同样不出名单，避免把「没数据」当成「达标」。
                </p>
              </div>
            ) : (
              <>
                {managers.length > 0 && (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">按学管分工</h3>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        点学管姓名只看 TA 名下科次；再次点击取消筛选
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        aria-pressed={manager === '全部'}
                        onClick={() => setManager('全部')}
                        className={managerChip(manager === '全部')}
                      >
                        全部学管 <span className="ml-1 tabular-nums opacity-70">{baseRows.length}</span>
                      </button>
                      {managers.map((name) => {
                        const count = managerCount.get(name) ?? 0;
                        return (
                          <button
                            key={name}
                            type="button"
                            aria-pressed={manager === name}
                            title={name + ' 当前筛选下 ' + count + ' 个科次'}
                            onClick={() => setManager(manager === name ? '全部' : name)}
                            className={managerChip(manager === name)}
                          >
                            {name}{' '}
                            <span className="ml-1 font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                              {count}
                            </span>
                            <span className="ml-1 text-[11px] text-slate-500">科次</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                      {active === 'A'
                        ? '需要核实的未排科次'
                        : active === 'B'
                          ? '需要核对的新排科次'
                          : active === 'C'
                            ? '需要核实的低周均科次'
                            : '周均达标的良性科次'}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      筛出 {visible.length} / 共 {activeRowsDb.length} 个科次
                      {manager !== '全部' ? ' · 当前学管 ' + (managerCount.get(manager) ?? 0) + ' 个科次' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <ExportButton
                      onClick={exportPng}
                      disabled={visible.length === 0 || exporting}
                      aria-label="导出名单图片"
                    >
                      <ImageDown className="h-3.5 w-3.5" />
                      导出图片
                    </ExportButton>
                    <ExportButton onClick={exportRows} disabled={visible.length === 0}>
                      {filtering
                        ? '导出筛选结果（' + visible.length + ' 个科次）'
                        : '导出当前名单（' + visible.length + ' 个科次）'}
                    </ExportButton>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索学生、学生 ID、学管、科目或老师"
                    aria-label="搜索调控名单"
                    className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  />
                  <select
                    aria-label="按科目状态筛选"
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="全部">全部科目状态</option>
                    {statusOptions.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="按年级筛选"
                    value={gradeFilter}
                    onChange={(event) => setGradeFilter(event.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="全部">全部年级</option>
                    {gradeOptions.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="按科组筛选"
                    value={groupFilter}
                    onChange={(event) => setGroupFilter(event.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="全部">全部科组</option>
                    {groupOptions.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="排序方式"
                    value={sortKey}
                    onChange={(event) => setSortKey(event.target.value as SortKey)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="status">排序：科目状态（在读 → 停课 → 结课）</option>
                    <option value="default">排序：学管 → 学生</option>
                    <option value="grade">排序：年级从低到高</option>
                    <option value="group">排序：科组</option>
                    <option value="hours">排序：该科剩余从少到多</option>
                    <option value="avg">排序：两周平均从低到高</option>
                    <option value="lastplan">排序：最近排课周从新到旧</option>
                  </select>
                  {active === 'A' && (
                    <button
                      type="button"
                      aria-pressed={onlyUnallocated}
                      onClick={() => setOnlyUnallocated((v) => !v)}
                      className={chip(onlyUnallocated)}
                    >
                      只看有未分配课时合同（{unallocatedCount}）
                    </button>
                  )}
                  {active === 'B' && (
                    <>
                      <button
                        type="button"
                        aria-pressed={reasonFilter === 'all'}
                        onClick={() => setReasonFilter('all')}
                        className={chip(reasonFilter === 'all')}
                      >
                        全部原因（{sp.unlisted.rows.length}）
                      </button>
                      <button
                        type="button"
                        aria-pressed={reasonFilter === 'subject'}
                        onClick={() => setReasonFilter(reasonFilter === 'subject' ? 'all' : 'subject')}
                        className={chip(reasonFilter === 'subject')}
                      >
                        新增科目（{unlistedReasonCount('subject')}）
                      </button>
                      <button
                        type="button"
                        aria-pressed={reasonFilter === 'student'}
                        onClick={() => setReasonFilter(reasonFilter === 'student' ? 'all' : 'student')}
                        className={chip(reasonFilter === 'student')}
                      >
                        上周无该生（{unlistedReasonCount('student')}）
                      </button>
                    </>
                  )}
                  {filtering && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-300"
                    >
                      清空筛选
                    </button>
                  )}
                </div>

                {tabStatusOptions.length > 0 && (
                  <div role="group" aria-label="按科目状态快捷筛选" className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">状态筛选：</span>
                    <button
                      type="button"
                      aria-pressed={statusFilter === '全部'}
                      onClick={() => setStatusFilter('全部')}
                      className={chip(statusFilter === '全部')}
                    >
                      全部状态 <span className="ml-1 tabular-nums opacity-70">{baseRows.length}</span>
                    </button>
                    {tabStatusOptions.map((status) => (
                      <button
                        key={status}
                        type="button"
                        aria-pressed={statusFilter === status}
                        onClick={() => setStatusFilter(statusFilter === status ? '全部' : status)}
                        className={chip(statusFilter === status)}
                      >
                        {status} <span className="ml-1 tabular-nums opacity-70">{statusCount.get(status) ?? 0}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="max-h-[72vh] overflow-auto rounded-xl border border-slate-100 dark:border-slate-800">
                  <table className="w-full min-w-[1360px] text-left text-xs table-enhance" aria-label={tableName}>
                    <thead className="sticky top-0 z-10 bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                      <tr>
                        {active === 'A' && (
                          <>
                            <th className={TH}>学生</th>
                            <th className={TH}>年级</th>
                            <th className={TH}>学管师</th>
                            <th className={TH}>科目</th>
                            <th className={TH}>科组</th>
                            <th className={TH}>科目状态</th>
                            <th className={TH + ' text-right'} title="最近已结算且实际课消大于 0 的授课日">
                              上次已结算
                            </th>
                            <th
                              className={TH}
                              title="已同步排课快照里该科次最晚的排课日；旧快照没有排课日时回退显示最近排课周"
                            >
                              上次预排
                            </th>
                            <th className={TH}>任课老师</th>
                            <th className={TH + ' text-right'}>该科剩余</th>
                            <th className={TH + ' text-right'}>学生总剩余</th>
                            <th className={TH + ' text-right'}>未分配课时合同</th>
                            <th className={TH}>建议动作</th>
                          </>
                        )}
                        {active === 'B' && (
                          <>
                            <th className={TH}>学生</th>
                            <th className={TH}>年级</th>
                            <th className={TH}>学管师</th>
                            <th className={TH}>科目</th>
                            <th className={TH}>科组</th>
                            <th className={TH}>科目状态</th>
                            <th className={TH + ' text-right'} title="最近已结算且实际课消大于 0 的授课日">
                              上次已结算
                            </th>
                            <th
                              className={TH}
                              title="已同步排课快照里该科次最晚的排课日；旧快照没有排课日时回退显示最近排课周"
                            >
                              上次预排
                            </th>
                            <th className={TH}>与上周差异</th>
                            <th className={TH + ' text-right'}>本周计划</th>
                            <th className={TH + ' text-right'}>科次数</th>
                            <th className={TH}>任课老师</th>
                            <th className={TH}>产品类型</th>
                            <th className={TH}>建议动作</th>
                          </>
                        )}
                        {active === 'C' && (
                          <>
                            <th className={TH}>学生</th>
                            <th className={TH}>年级</th>
                            <th className={TH}>学管师</th>
                            <th className={TH}>科目</th>
                            <th className={TH}>科组</th>
                            <th className={TH}>科目状态</th>
                            <th className={TH + ' text-right'} title="最近已结算且实际课消大于 0 的授课日">
                              上次已结算
                            </th>
                            <th
                              className={TH}
                              title="已同步排课快照里该科次最晚的排课日；旧快照没有排课日时回退显示最近排课周"
                            >
                              上次预排
                            </th>
                            <th className={TH}>任课老师</th>
                            <th className={TH + ' text-right'}>{lowActual ? '上上周实际' : '上上周计划'}</th>
                            <th className={TH + ' text-right'}>{lowActual ? '上周实际' : '上周计划'}</th>
                            <th className={TH + ' text-right'}>两周平均</th>
                            <th className={TH + ' text-right'}>该科剩余</th>
                            <th className={TH}>建议动作</th>
                          </>
                        )}
                        {active === 'D' && (
                          <>
                            <th className={TH}>学生</th>
                            <th className={TH}>年级</th>
                            <th className={TH}>学管师</th>
                            <th className={TH}>科目</th>
                            <th className={TH}>科组</th>
                            <th className={TH}>科目状态</th>
                            <th className={TH + ' text-right'} title="最近已结算且实际课消大于 0 的授课日">
                              上次已结算
                            </th>
                            <th
                              className={TH}
                              title="已同步排课快照里该科次最晚的排课日；旧快照没有排课日时回退显示最近排课周"
                            >
                              上次预排
                            </th>
                            <th className={TH}>任课老师</th>
                            <th className={TH + ' text-right'}>{healthyActual ? '上上周实际' : '上上周计划'}</th>
                            <th className={TH + ' text-right'}>{healthyActual ? '上周实际' : '上周计划'}</th>
                            <th className={TH + ' text-right'}>两周平均</th>
                            <th className={TH + ' text-right'}>该科剩余</th>
                            <th className={TH}>对照说明</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((row) => {
                        const planDate = lastPlanDateOf(row);
                        const planWeek = lastPlanWeekOf(row);
                        const common = (
                          <>
                            <td className={TD}>
                              <div className="font-medium text-slate-800 dark:text-slate-100">{row.studentName}</div>
                              <div className="mt-0.5 text-[11px] text-slate-500">{row.studentId}</div>
                            </td>
                            <td className={TD}>{row.grade || '—'}</td>
                            <td className={TD}>{row.manager || '—'}</td>
                            <td className={TD}>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                {row.subject}
                              </span>
                            </td>
                            <td className={TD}>
                              <span className="whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">
                                {groupOf(row)}
                              </span>
                            </td>
                            <td className={TD}>
                              <div className="flex flex-wrap gap-1">
                                {(statusesOf(row).length ? statusesOf(row) : ['未知']).map((status) => (
                                  <span
                                    key={status}
                                    className="whitespace-nowrap rounded bg-sky-50 px-1.5 py-0.5 text-[11px] text-sky-700 dark:bg-sky-900/30 dark:text-sky-300"
                                  >
                                    {status}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td
                              className={
                                TD + ' whitespace-nowrap tabular-nums text-right text-slate-600 dark:text-slate-300'
                              }
                            >
                              {settledOf(row)}
                            </td>
                            <td
                              className={TD + ' whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300'}
                              title={
                                planDate
                                  ? '已同步排课快照里该科次最晚的排课日'
                                  : planWeek
                                    ? '旧排课快照没有具体排课日，这里回退显示该科次最近一次有排课的周'
                                    : undefined
                              }
                            >
                              {planDate ??
                                (planWeek ? (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                    周 {planWeek}
                                  </span>
                                ) : (
                                  '—'
                                ))}
                            </td>
                          </>
                        );
                        if (active === 'A') {
                          const a = row as WeeklyUnplannedRow;
                          return (
                            <tr key={row.key} className="border-t border-slate-100 dark:border-slate-800">
                              {common}
                              <td className={TD}>{a.teachers.length > 0 ? a.teachers.join('、') : '—'}</td>
                              <td
                                className={
                                  TD + ' whitespace-nowrap tabular-nums text-right ' + remainingTone(a.remainingHours)
                                }
                              >
                                {hours(a.remainingHours)}
                              </td>
                              <td className={TD + ' whitespace-nowrap tabular-nums text-right'}>
                                <span className={remainingTone(a.studentRemainingHours)}>
                                  {hours(a.studentRemainingHours)}
                                </span>
                                {a.studentRemainingSource !== 'none' && (
                                  <span className="ml-1 rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                    {a.studentRemainingSource === 'register' ? '在册余额' : '科目合计'}
                                  </span>
                                )}
                              </td>
                              <td className={TD + ' text-right'}>
                                {a.hasUnallocatedContract ? (
                                  <div className="flex flex-col items-end gap-1">
                                    {(a.unallocatedHours ?? 0) > 0.01 && (
                                      <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                                        未分配 {hours(a.unallocatedHours)}
                                      </span>
                                    )}
                                    {(a.pendingContractHours ?? 0) > 0.01 && (
                                      <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-900/30 dark:text-sky-300">
                                        待开课 {hours(a.pendingContractHours)}
                                      </span>
                                    )}
                                    {(a.unallocatedHours ?? 0) <= 0.01 && (a.pendingContractHours ?? 0) <= 0.01 && (
                                      <span className="text-[11px] text-amber-700 dark:text-amber-300">
                                        有未分配合同
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-500">—</span>
                                )}
                              </td>
                              <td className={TD + ' min-w-[180px] leading-relaxed text-slate-600 dark:text-slate-300'}>
                                {a.hasUnallocatedContract
                                  ? '先核对未分配/待开课合同，再确认补排或结课'
                                  : a.statusFlag === '结课'
                                    ? '核实结课状态，确认是否仍有剩余课时'
                                    : '核实是否漏排，或确认结课/调整排课'}
                              </td>
                            </tr>
                          );
                        }
                        if (active === 'B') {
                          const b = row as WeeklyUnlistedRow;
                          return (
                            <tr key={row.key} className="border-t border-slate-100 dark:border-slate-800">
                              {common}
                              <td className={TD}>
                                <span
                                  className={
                                    b.reason === 'student'
                                      ? 'rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
                                      : 'rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-900/30 dark:text-sky-300'
                                  }
                                >
                                  {b.reason === 'student' ? '上周无该生' : '新增科目'}
                                </span>
                              </td>
                              <td
                                className={TD + ' whitespace-nowrap tabular-nums text-right font-medium'}
                                title={
                                  b.hasMultiSubjectPlan
                                    ? '多科合计行（如「数学,物理」）的小时是整行数，不能摊到单科'
                                    : undefined
                                }
                              >
                                {b.hasMultiSubjectPlan ? (
                                  <>
                                    {b.planHours > 0 && <>{hours(b.planHours)} + </>}多科合计{' '}
                                    {hours(b.multiSubjectPlanHours ?? 0)}
                                  </>
                                ) : (
                                  hours(b.planHours)
                                )}
                              </td>
                              <td className={TD + ' whitespace-nowrap tabular-nums text-right'}>
                                {b.hasMultiSubjectPlan ? (
                                  <>
                                    {b.courseNum > 0 && <>{b.courseNum} + </>}
                                    {b.multiSubjectCourseNum ?? 0} 次（含多科合计）
                                  </>
                                ) : (
                                  b.courseNum + ' 次'
                                )}
                              </td>
                              <td className={TD}>{b.teachers.length > 0 ? b.teachers.join('、') : '—'}</td>
                              <td className={TD}>{b.productTypes.length > 0 ? b.productTypes.join('、') : '—'}</td>
                              <td className={TD + ' min-w-[170px] leading-relaxed text-slate-600 dark:text-slate-300'}>
                                核对是否首次排课或新增科目，确认统计归属
                              </td>
                            </tr>
                          );
                        }
                        const c = row as WeeklyLowAverageRow;
                        const avgTone =
                          active === 'D'
                            ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                            : 'font-semibold text-amber-700 dark:text-amber-300';
                        return (
                          <tr key={row.key} className="border-t border-slate-100 dark:border-slate-800">
                            {common}
                            <td className={TD}>{c.teachers.length > 0 ? c.teachers.join('、') : '—'}</td>
                            <td className={TD + ' whitespace-nowrap tabular-nums text-right'}>
                              {hours(c.beforeWeekHours)}
                            </td>
                            <td className={TD + ' whitespace-nowrap tabular-nums text-right'}>
                              {hours(c.lastWeekHours)}
                            </td>
                            <td className={TD + ' whitespace-nowrap tabular-nums text-right ' + avgTone}>
                              {hours(c.twoWeekAvg)}
                            </td>
                            <td
                              className={
                                TD + ' whitespace-nowrap tabular-nums text-right ' + remainingTone(c.remainingHours)
                              }
                            >
                              {hours(c.remainingHours)}
                            </td>
                            <td className={TD + ' min-w-[180px] leading-relaxed text-slate-600 dark:text-slate-300'}>
                              {active === 'D'
                                ? '两周平均 ' +
                                  hours(c.twoWeekAvg) +
                                  ' ≥ ' +
                                  lowThreshold +
                                  'h，作为良性对照；可对照 C 看同科组是否整体偏低'
                                : '连续两周低于 ' + lowThreshold + 'h，核实低频原因并确认后续排课频次'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {visible.length === 0 && (
                  <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    {filtering
                      ? '没有符合当前筛选条件的科次。'
                      : active === 'A'
                        ? '上周单科周均分母里的科次，本周和下周都有排课计划。'
                        : active === 'B'
                          ? '本周已排科次都在上周单科周均分母里。'
                          : active === 'C'
                            ? '没有连续两周' +
                              (lowActual ? '已扣费实际小时' : '排课计划小时') +
                              '都低于 ' +
                              lowThreshold +
                              'h 的科次。'
                            : '两周都在单科周均明细里的科次，平均都还没到 ' + lowThreshold + 'h。'}
                  </div>
                )}
              </>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">口径说明</h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              所属学管取上周单科周均明细；不代表业绩归属
            </span>
          </div>
          <ul className="mt-2 space-y-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            <li>
              • 科次键 = 学生 ID + 规范化科目；排课按同一 report_id 快照聚合。仅计划小时或课次数 &gt; 0
              才算已排；未填科目的学生不会被省略。
            </li>
            <li>
              • A：上周单科明细中的科次，本周与下周排课均为
              0。该科剩余取科目余额合计；学生总剩余优先取在册余额，缺失时回退科目余额合计（来源已标）。
            </li>
            <li>
              • 「有未分配课时合同」= 在册学生总余额 − 所有科目余额合计 &gt;
              0，或存在余额状态为「待开课」的合同。即使该科剩余为 0，也要先核实是否还有未落到科目的合同。
            </li>
            <li>
              • 排课快照的科目可能是「数学,物理」这类多科合计行：所列科目都算已排（用于 A/B
              的命中），但整行小时和课次数不能分摊到单科，单列标为「多科合计」。单科排课行的小时/课次才计入 C
              与单科展示。
            </li>
            <li>
              •
              B：本周已排科次不在上周单科明细，原因区分「上周无该生」与「该生新增该科目」，用于核对首次排课或统计归属。
            </li>
            <li>
              • C：上上周与上周都在单科明细的交集科次，阈值严格 &lt; {lowThreshold}h（等于 {lowThreshold}h
              不计入）。逐节考勤完整覆盖两周时，按学生 ID +
              科目聚合已扣费实际小时（charged=1），直接用已扣费明细归到单科，不受排课「多科合计」行影响；快照日期与口径在
              C 名单上方标注。
            </li>
            <li>
              • C 的逐节考勤回退：两周只要缺晚于覆盖日的月快照、无已扣费行或已扣费行缺时长，就整张 C
              名单回退到两周单科排课计划小时，并在名单上方明确标注「排课计划小时（估算）」。此模式下任一周只命中多科合计行无法归属单科小时，单列「多科合计未判定」，不推断为低周均；排课计划小时不是财务确认的实际课消。
            </li>
            <li>
              • D：与 C 是同一批「两周都在单科明细」的交集科次，但两周平均 ≥ {lowThreshold}h，属于良性对照名单，用来判断
              C 到底是个别科次问题还是整个科组偏低；C 严格 &lt; {lowThreshold}h，两边不重复。
            </li>
            <li>• C 只列「两周有量但都低」的科次：两周都是 0h 的科次已在 A 名单里，C 单独提示数量、不重复列出。</li>
            <li>
              •
              科目当前状态取最新余额快照（同一科多产品时全部列出）；未匹配余额时回退上周周报状态。上次已结算日期只取已结算且有实际课消的最近授课日，未同步返回「—」，不用排课计划或余额变动日代替。上次预排日期取已同步排课快照里该科次最晚的排课日（小时或课次数大于
              0）；旧快照没有具体排课日时回退显示该科次最近一次有排课的周范围（标「周」），那不是具体日期，也不代表已结算。
            </li>
            <li>
              • A/B/C/D 都按「学生 ID +
              科目」一条，科组由科目名归并（数学→数学组；语文/英语/政治/历史/地理→文科组；物理/化学/生物/科学→理综组；其余为「未归类科组」）。支持按学管、科组、年级、科目状态筛选（另有状态快捷筛选），以及按科目状态/年级/科组/剩余课时/两周平均/最近排课周排序；默认按科目状态排序：在读
              → 停课 → 结课 → 其他 → 未知，同状态再按学管 → 学生 → 科目。导出跟随当前筛选与排序。
            </li>
            <li>• 本页只提供提醒和动作建议，不自动调课、不修改课时与业绩数据；名单每周一 0 点后更新。</li>
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
