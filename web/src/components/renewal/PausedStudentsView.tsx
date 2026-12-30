import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Download, ImageDown, PauseCircle, RefreshCw, UserRound } from 'lucide-react';
import { api } from '../../api/client';
import { Badge } from '../../components/ui/Badge';
import ExportButton from '../ui/ExportButton';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { BoardFoot, CaliberStrip } from './CaliberStrip';
import BarList from './BarList';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import { buildPausedSheet, pausedSheetFilename } from '../../lib/pausedSheet';
import { downloadPendingSheetPng } from '../../lib/exportImage';
import { cn } from '../../lib/utils';
import type { PausedStudents, PausedUnitRow } from '../../lib/renewal';

/**
 * 停课复课清单：一个停课科目一行，回答「谁停了、停多久了、还压着多少课时、该先打谁」。
 *
 * 与学管台账的停课课时口径不同，页面顶部口径条必须写清楚：
 *   台账按学生状态（整生停课）算，本页按科目状态算，含「学生还在上别的科目、这一科停了」。
 */

type SortKey = 'hours' | 'days' | 'manager';

const SORTS: { key: SortKey; label: string; title: string }[] = [
  { key: 'hours', label: '该科剩余', title: '该科目压着的剩余课时，从多到少' },
  { key: 'days', label: '停课天数', title: '从停课事件最早的业务日期算起，从久到近' },
  { key: 'manager', label: '学管', title: '按学管名排序，同一学管的科次排在一起' },
];

export const PAUSED_COLUMNS: CsvColumn<PausedUnitRow>[] = [
  { label: '学管', value: (row) => row.manager ?? '' },
  { label: '工号', value: (row) => row.managerNo ?? '' },
  { label: '学生', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade ?? '' },
  { label: '科目', value: (row) => row.subject },
  { label: '科组', value: (row) => row.group },
  { label: '产品', value: (row) => row.productType ?? '' },
  { label: '停课来源', value: (row) => (row.pausedSource === 'student' ? '整生停课' : '科目停课') },
  { label: '停课开始', value: (row) => row.stopStartDate ?? '' },
  { label: '停课天数', value: (row) => row.pausedDays ?? '' },
  { label: '该科剩余课时', value: (row) => row.remainingHours },
  { label: '学生总剩余课时', value: (row) => row.studentRemainingHours },
  { label: '最近课消', value: (row) => row.lastChargedDate ?? '' },
  { label: '最近排课周', value: (row) => row.lastPlanWeekStart ?? '' },
  { label: '先核对', value: (row) => (row.conflict ? '是' : '') },
];

function hours(value: number): string {
  return value.toFixed(1) + 'h';
}

function managerOf(row: PausedUnitRow): string {
  return row.manager || '未分配';
}

function sortValue(row: PausedUnitRow, key: SortKey): number | string {
  if (key === 'hours') return row.remainingHours;
  if (key === 'days') return row.pausedDays ?? -1;
  return managerOf(row);
}

export default function PausedStudentsView({
  reportId,
  freshness,
  initialManager = null,
}: {
  reportId: number;
  freshness?: KpiFreshness;
  initialManager?: string | null;
}) {
  const [data, setData] = useState<PausedStudents | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [managerFilter, setManagerFilter] = useState(initialManager ?? '全部');
  const [gradeFilter, setGradeFilter] = useState('全部');
  const [subjectFilter, setSubjectFilter] = useState('全部');
  const [keyword, setKeyword] = useState('');
  const [onlyOver30, setOnlyOver30] = useState(false);
  const [onlyConflict, setOnlyConflict] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('hours');
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<PausedStudents>('/renewal/analytics/paused-students?reportId=' + reportId);
      setData(response);
    } catch (loadError) {
      setError(loadError instanceof Error && loadError.message ? loadError.message : '复课清单加载失败');
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const managers = useMemo(
    () => [...new Set(rows.map(managerOf))].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
    [rows],
  );
  const grades = useMemo(
    () => [...new Set(rows.map((row) => row.grade || '未填年级'))].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
    [rows],
  );
  const subjects = useMemo(
    () => [...new Set(rows.map((row) => row.subject))].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
    [rows],
  );

  const visible = useMemo(() => {
    const text = keyword.trim();
    return rows
      .filter((row) => {
        if (managerFilter !== '全部' && managerOf(row) !== managerFilter) return false;
        if (gradeFilter !== '全部' && (row.grade || '未填年级') !== gradeFilter) return false;
        if (subjectFilter !== '全部' && row.subject !== subjectFilter) return false;
        if (onlyOver30 && row.tier !== 'high') return false;
        if (onlyConflict && !row.conflict) return false;
        if (text && !row.studentName.includes(text) && !row.studentId.includes(text)) return false;
        return true;
      })
      .sort((a, b) => {
        const left = sortValue(a, sortKey);
        const right = sortValue(b, sortKey);
        if (typeof left === 'string' || typeof right === 'string')
          return String(left).localeCompare(String(right), 'zh-Hans-CN');
        return right - left;
      });
  }, [rows, managerFilter, gradeFilter, subjectFilter, onlyOver30, onlyConflict, keyword, sortKey]);

  const filtering =
    managerFilter !== '全部' ||
    gradeFilter !== '全部' ||
    subjectFilter !== '全部' ||
    keyword.trim() !== '' ||
    onlyOver30 ||
    onlyConflict;

  const managerBars = useMemo(() => {
    const map = new Map<string, { units: number; hours: number }>();
    for (const row of rows) {
      const key = managerOf(row);
      const current = map.get(key) ?? { units: 0, hours: 0 };
      current.units += 1;
      current.hours += row.remainingHours;
      map.set(key, current);
    }
    const list = [...map.entries()].sort((a, b) => b[1].hours - a[1].hours);
    const max = list[0]?.[1].hours ?? 1;
    return list.map(([label, value]) => ({
      label,
      value: hours(value.hours),
      rawValue: value.hours,
      ratio: Math.round((value.hours / max) * 100),
      hint: value.units + ' 个停课科次',
    }));
  }, [rows]);

  const conflictCount = rows.filter((row) => row.conflict).length;

  function clearFilters() {
    setManagerFilter('全部');
    setGradeFilter('全部');
    setSubjectFilter('全部');
    setKeyword('');
    setOnlyOver30(false);
    setOnlyConflict(false);
  }

  function exportCsv() {
    const stamp = data?.meta.snapshotDate ?? 'latest';
    downloadCsv('停课复课清单-' + stamp + '.csv', PAUSED_COLUMNS, visible);
  }

  /** 导出成一张按学管分块的图：例会上一眼看出谁手上压的停课课时最多 */
  function exportPng() {
    if (!data) return;
    setExporting(true);
    try {
      const filterText = [
        managerFilter !== '全部' ? managerFilter : '',
        gradeFilter !== '全部' ? gradeFilter : '',
        subjectFilter !== '全部' ? subjectFilter : '',
        keyword.trim() ? '搜「' + keyword.trim() + '」' : '',
        onlyOver30 ? '只看超 30 天' : '',
        onlyConflict ? '只看需核对' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const sheet = buildPausedSheet({
        data,
        rows: visible,
        filterText: filterText || undefined,
        generatedAt: new Date().toLocaleString('zh-CN'),
      });
      downloadPendingSheetPng(sheet, pausedSheetFilename(data.meta.snapshotDate, filterText || undefined));
    } finally {
      setExporting(false);
    }
  }

  if (loading && !data) {
    return <p className="text-sm text-slate-500 dark:text-slate-400">正在读取停课复课清单…</p>;
  }
  if (error && !data) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-5 w-5" aria-hidden />}
        title="复课清单读取失败"
        description={error}
        action={
          <button type="button" onClick={() => void load()} className="text-sm font-medium text-brand-600">
            重试
          </button>
        }
      />
    );
  }
  if (!data) return null;

  const totals = data.totals;
  const gapHours = totals.hours - data.meta.registerPausedHours;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          label="停课科次"
          value={String(totals.units)}
          unit="个"
          tone="slate"
          freshness={freshness}
          hint={data.meta.snapshotDate ? '余额快照 ' + data.meta.snapshotDate : '没有余额快照'}
          icon={<PauseCircle className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="停课学生"
          value={String(totals.students)}
          unit="人"
          tone="violet"
          freshness={freshness}
          hint={'台账整生停课 ' + data.meta.registerPausedStudents + ' 人'}
          icon={<UserRound className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="压着课时"
          value={hours(totals.hours)}
          tone="red"
          freshness={freshness}
          hint={'台账口径 ' + hours(data.meta.registerPausedHours)}
          icon={<CalendarClock className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="停课超 30 天"
          value={String(totals.over30Days)}
          unit="个"
          tone="amber"
          freshness={freshness}
          hint={hours(totals.over30Hours) + ' · 最该先打'}
          icon={<AlertTriangle className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="需先核对"
          value={String(conflictCount)}
          unit="个"
          tone="sky"
          freshness={freshness}
          hint="近两周还有课消或排课，状态可能没更新"
          icon={<AlertTriangle className="h-4 w-4" aria-hidden />}
        />
      </div>

      <CaliberStrip
        items={[
          { label: '停课科次', value: '余额科目状态=停课', note: '学生还在上别的科目、这一科停了，也会在这里' },
          {
            label: '整生停课',
            value: data.meta.registerPausedStudents + ' 人 · ' + hours(data.meta.registerPausedHours),
            note: '台账的停课课时就是这个口径',
          },
          {
            label: '停课天数',
            value: '停课事件最早业务日期',
            note: '有 ' + (totals.units - totals.withStopDate) + ' 个科次查不到事件，留空不倒推',
          },
          { label: '最近课消', value: '考勤快照 charged=1 的最大日期', note: '空 = 这份快照里一直没有扣过课时' },
        ]}
        note={[
          gapHours > 0.05
            ? '本页比台账多出 ' + hours(gapHours) + '，差额来自「学生还在上别的科目、这一科停了」，不是两处算错。'
            : '',
          data.meta.note,
        ]
          .filter(Boolean)
          .join(' ')}
      />

      <Card>
        <CardHeader
          title="停课复课清单"
          description="一个停课科目一行：停多久了、压着多少课时、还排不排课；先打停课超 30 天且课时最多的"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜学生或 ID"
                aria-label="搜索停课学生"
                className="h-8 w-36 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <select
                value={managerFilter}
                onChange={(event) => setManagerFilter(event.target.value)}
                aria-label="按学管筛选"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="全部">全部学管</option>
                {managers.map((manager) => (
                  <option key={manager} value={manager}>
                    {manager}
                  </option>
                ))}
              </select>
              <select
                value={gradeFilter}
                onChange={(event) => setGradeFilter(event.target.value)}
                aria-label="按年级筛选"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="全部">全部年级</option>
                {grades.map((grade) => (
                  <option key={grade} value={grade}>
                    {grade}
                  </option>
                ))}
              </select>
              <select
                value={subjectFilter}
                onChange={(event) => setSubjectFilter(event.target.value)}
                aria-label="按科目筛选"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="全部">全部科目</option>
                {subjects.map((subject) => (
                  <option key={subject} value={subject}>
                    {subject}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setOnlyOver30((value) => !value)}
                aria-pressed={onlyOver30}
                className={cn(
                  'h-8 rounded-lg border px-2.5 text-xs',
                  onlyOver30
                    ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-900/20 dark:text-amber-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900',
                )}
              >
                只看超 30 天（{totals.over30Days}）
              </button>
              <button
                type="button"
                onClick={() => setOnlyConflict((value) => !value)}
                aria-pressed={onlyConflict}
                className={cn(
                  'h-8 rounded-lg border px-2.5 text-xs',
                  onlyConflict
                    ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-900/20 dark:text-sky-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900',
                )}
              >
                只看需核对（{conflictCount}）
              </button>
              {filtering && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  清空筛选
                </button>
              )}
              <ExportButton onClick={exportPng} disabled={exporting} aria-label="导出复课清单图片" className="h-8">
                <ImageDown className={cn('h-3.5 w-3.5', exporting && 'animate-pulse')} aria-hidden />
                导出图片
              </ExportButton>
              <ExportButton onClick={exportCsv} className="h-8">
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出 CSV
              </ExportButton>
              <button
                type="button"
                onClick={() => void load()}
                aria-label="重新读取复课清单"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden />
                刷新
              </button>
            </div>
          }
        />
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              {filtering
                ? '筛出 ' + visible.length + ' / 共 ' + rows.length + ' 个停课科次'
                : '共 ' + rows.length + ' 个停课科次'}
            </span>
            <span className="flex items-center gap-1">
              排序：
              {SORTS.map((sort) => (
                <button
                  key={sort.key}
                  type="button"
                  onClick={() => setSortKey(sort.key)}
                  aria-pressed={sortKey === sort.key}
                  title={sort.title}
                  className={cn(
                    'rounded-md border px-2 py-0.5',
                    sortKey === sort.key
                      ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-900/20 dark:text-brand-300'
                      : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400',
                  )}
                >
                  {sort.label}
                </button>
              ))}
            </span>
          </div>

          {visible.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              没有符合当前筛选条件的停课科次。
            </p>
          ) : (
            <div className="max-h-[72vh] overflow-auto rounded-xl border border-slate-100 dark:border-slate-800">
              <table
                aria-label="停课复课清单"
                className="w-full min-w-[1180px] border-separate border-spacing-0 text-sm"
              >
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900">
                  <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
                    {[
                      '学生',
                      '年级',
                      '学管',
                      '科目',
                      '科组',
                      '停课开始',
                      '停课天数',
                      '该科剩余',
                      '学生总剩余',
                      '最近课消',
                      '最近排课',
                      '备注',
                    ].map((head) => (
                      <th
                        key={head}
                        scope="col"
                        className="whitespace-nowrap border-b border-slate-200 px-3 py-2 font-medium dark:border-slate-700"
                      >
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.key} className="border-b border-slate-50 dark:border-slate-800/60">
                      <td className="px-3 py-2">
                        <span className="font-medium text-slate-700 dark:text-slate-200">{row.studentName}</span>
                        {row.pausedSource === 'student' && (
                          <Badge variant="outline" className="ml-1.5">
                            整生停课
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{row.grade || '—'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{managerOf(row)}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{row.subject}</td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{row.group}</td>
                      <td className="px-3 py-2 tabular-nums text-slate-600 dark:text-slate-300">
                        {row.stopStartDate ?? '—'}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {row.pausedDays == null ? (
                          <span className="text-slate-500 dark:text-slate-400">—</span>
                        ) : (
                          <span
                            className={
                              row.tier === 'high'
                                ? 'font-medium text-amber-600 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-300'
                            }
                          >
                            {row.pausedDays} 天
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-red-600 dark:text-red-400">
                        {hours(row.remainingHours)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {hours(row.studentRemainingHours)}
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                        {row.lastChargedDate
                          ? row.lastChargedDate + (row.idleDays != null ? ' · ' + row.idleDays + ' 天前' : '')
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                        {row.lastPlanWeekStart
                          ? row.lastPlanWeekStart +
                            ' 起' +
                            (row.lastPlanHours != null ? ' · ' + hours(row.lastPlanHours) : '')
                          : '—'}
                      </td>
                      <td className="px-3 py-2">
                        {row.conflict ? (
                          <Badge variant="warning">先核对</Badge>
                        ) : row.tier === 'high' ? (
                          <Badge variant="destructive">超 30 天</Badge>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                按学管：谁手上停课的课时最多
              </p>
              <BarList
                rows={managerBars}
                onSelect={(label) => setManagerFilter((current) => (current === label ? '全部' : label))}
                compact
              />
            </div>
            <div className="text-xs leading-5 text-slate-500 dark:text-slate-400">
              <p className="mb-1 font-medium text-slate-600 dark:text-slate-300">怎么用这张表</p>
              <p>1. 先打「超 30 天」且「该科剩余」最多的：课时压得越久越难复课。</p>
              <p>2. 「先核对」的先别催家长：近两周还有课消或还有排课，说明停课状态没更新，先和教学确认。</p>
              <p>3. 「学生总剩余」比「该科剩余」大，说明这位学生别的科目还在上，别按整生停课去谈。</p>
            </div>
          </div>
        </CardBody>
        <BoardFoot>
          停课天数只认停课事件，查不到就留空，不按快照日期倒推；最近课消取考勤快照里真正扣过课时的那一天，空表示这份快照里一次都没扣。
        </BoardFoot>
      </Card>
    </div>
  );
}
