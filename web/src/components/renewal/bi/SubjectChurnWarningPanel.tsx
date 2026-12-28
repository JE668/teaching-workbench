import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { cn } from '../../../lib/utils';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../../ui/TableSort';
import { downloadCsv } from '../../../lib/exportCsv';
import {
  collectManagers,
  collectStopStatuses,
  fetchSubjectChurnWarnings,
  filterFinishWarnings,
  filterStopWarnings,
  finishCsvColumns,
  finishWeekRangeLabel,
  formatHours,
  managerLabel,
  stopCsvColumns,
  type FinishWeek,
  type SubjectChurnWarnings,
  type SubjectFinishWarning,
  type SubjectStopWarning,
} from '../../../lib/churnWarning';

export interface SubjectChurnWarningPanelProps {
  reportId: number;
  /** 上层数据刷新后自增，触发重新取数（可选）。 */
  refreshKey?: number;
}

type Tab = 'stop' | 'finish';
type WeekFilter = 'all' | FinishWeek;
type StopSortKey = 'student' | 'subject' | 'grade' | 'manager' | 'status' | 'remaining' | 'lastSettled' | 'days';
type FinishSortKey = 'student' | 'subject' | 'grade' | 'manager' | 'week' | 'plan' | 'courseNum' | 'teacher' | 'product' | 'status';

const SELECT_CLASS = 'rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300';
const INPUT_CLASS = 'w-44 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';
const TH_CLASS = 'whitespace-nowrap py-2 pr-3 font-medium';

function Kpi({ label, value, hint, tone = 'default' }: { label: string; value: string; hint?: string; tone?: 'default' | 'danger' | 'warning' }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/40">
      <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
      <p className={cn('mt-1 text-xl font-semibold leading-none tabular-nums', tone === 'danger' ? 'text-rose-600 dark:text-rose-300' : tone === 'warning' ? 'text-amber-600 dark:text-amber-300' : 'text-slate-900 dark:text-white')}>{value}</p>
      {hint ? <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p> : null}
    </div>
  );
}

function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'rose' | 'amber' | 'emerald' }) {
  const toneClass = tone === 'rose' ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300'
    : tone === 'amber' ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
      : tone === 'emerald' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
        : 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300';
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium', toneClass)}>{children}</span>;
}

/**
 * 「续费分析—流失预警」科次级停课 / 结课预警面板。
 * 停课：在读且有余额的科次，距上次已结算且实际课消 > 0 超过 7 天、当前无活跃排课。
 * 结课：本周 / 下周排课快照中 student_status=结课 的科次，仅为计划 / 状态提示，考勤后需复核。
 * 数据来自 GET /api/renewal/analytics/subject-warnings?reportId=，响应体 { warnings }。
 */
export function SubjectChurnWarningPanel({ reportId, refreshKey = 0 }: SubjectChurnWarningPanelProps) {
  const [data, setData] = useState<SubjectChurnWarnings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<Tab>('stop');
  const [manager, setManager] = useState('all');
  const [stopStatus, setStopStatus] = useState('all');
  const [finishWeek, setFinishWeek] = useState<WeekFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [stopSort, setStopSort] = useState<SortState<StopSortKey> | null>(null);
  const [finishSort, setFinishSort] = useState<SortState<FinishSortKey> | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fetchSubjectChurnWarnings(reportId)
      .then((res) => { if (alive) setData(res); })
      .catch((err: unknown) => {
        if (!alive) return;
        setData(null);
        setError(err instanceof Error ? err.message : '停课 / 结课预警加载失败');
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [reportId, reloadKey, refreshKey]);

  // 切换批次时回到默认 tab 与空筛选，避免沿用上一批次的筛选条件。
  useEffect(() => {
    setTab('stop');
    setManager('all');
    setStopStatus('all');
    setFinishWeek('all');
    setKeyword('');
  }, [reportId]);

  const stopRows = useMemo<SubjectStopWarning[]>(() => data?.stop ?? [], [data]);
  const finishRows = useMemo<SubjectFinishWarning[]>(() => data?.finish ?? [], [data]);
  const managerOptions = useMemo(() => collectManagers(stopRows, finishRows), [stopRows, finishRows]);
  const stopStatusOptions = useMemo(() => collectStopStatuses(stopRows), [stopRows]);

  const filteredStop = useMemo(
    () => filterStopWarnings(stopRows, { manager, status: stopStatus, keyword }),
    [stopRows, manager, stopStatus, keyword],
  );
  const filteredFinish = useMemo(
    () => filterFinishWarnings(finishRows, { manager, week: finishWeek, keyword }),
    [finishRows, manager, finishWeek, keyword],
  );

  const sortedStop = useMemo(() => sortTableRows(filteredStop, stopSort, {
    student: row => row.studentName,
    subject: row => row.subject,
    grade: row => row.grade,
    manager: row => managerLabel(row.manager),
    status: row => row.status,
    remaining: row => row.remainingHours,
    lastSettled: row => row.lastSettledDate,
    days: row => row.daysSinceSettled,
  }), [filteredStop, stopSort]);
  const sortedFinish = useMemo(() => sortTableRows(filteredFinish, finishSort, {
    student: row => row.studentName,
    subject: row => row.subject,
    grade: row => row.grade,
    manager: row => managerLabel(row.manager),
    week: row => row.finishWeek,
    plan: row => row.planHours,
    courseNum: row => row.courseNum,
    teacher: row => row.teacher,
    product: row => row.productType,
    status: row => row.status,
  }), [filteredFinish, finishSort]);

  if (loading) {
    return (
      <section className="glass-surface rounded-2xl border p-4" aria-label="科次级停课与结课预警">
        <p role="status" className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">正在加载停课 / 结课预警…</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="glass-surface rounded-2xl border p-4" aria-label="科次级停课与结课预警">
        <div role="alert" className="flex flex-col items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/60 px-3 py-6 text-center text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          <p className="font-medium">停课 / 结课预警加载失败</p>
          <p className="break-all">{error}</p>
          <button type="button" onClick={() => setReloadKey((key) => key + 1)} className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-slate-800">重试</button>
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="glass-surface rounded-2xl border p-4" aria-label="科次级停课与结课预警">
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">停课 / 结课预警</h3>
        <p role="status" className="mt-3 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-6 text-center text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
          当前批次没有可用的余额快照，或该批次不存在 / 不属于当前账号，无法生成科次预警。
        </p>
      </section>
    );
  }

  const { stats, coverage } = data;
  const visibleRows = tab === 'stop' ? filteredStop : filteredFinish;
  const stopFiltered = manager !== 'all' || stopStatus !== 'all' || keyword.trim() !== '';
  const finishFiltered = manager !== 'all' || finishWeek !== 'all' || keyword.trim() !== '';

  const resetFilters = () => {
    setManager('all');
    setStopStatus('all');
    setFinishWeek('all');
    setKeyword('');
  };

  const handleExport = () => {
    if (tab === 'stop') {
      downloadCsv('科次停课预警_' + data.asOf + '.csv', stopCsvColumns(), filteredStop);
    } else {
      downloadCsv('科次结课计划提示_' + data.asOf + '.csv', finishCsvColumns(), filteredFinish);
    }
  };

  return (
    <section className="glass-surface glass-hover rounded-2xl border p-4" aria-label="科次级停课与结课预警">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">停课 / 结课预警</h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            按学生 × 科目科次 · 截至 {data.asOf} · 批次 #{data.reportId} · 停课口径：距上次已结算且实际课消 &gt; 0 超过 {data.stopDays ?? 7} 天且当前无活跃排课
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">余额快照 {coverage.balanceSnapshotAt ?? '—'}</span>
          <button
            type="button"
            onClick={handleExport}
            disabled={visibleRows.length === 0}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-brand-300 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-brand-700"
          >
            导出当前筛选 CSV
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Kpi label="停课预警科次" value={stats.stopPairs + ' 个'} hint={'剩余课时合计 ' + formatHours(stats.stopHours) + ' 课时'} tone="danger" />
        <Kpi label="结课计划科次" value={stats.finishPairs + ' 个'} hint={'计划课时合计 ' + formatHours(stats.finishHours) + ' 课时'} tone="warning" />
        <Kpi label="停课涉及剩余课时" value={formatHours(stats.stopHours) + ' 课时'} hint={'在读且有余额、当前无活跃排课，超 ' + data.stopDays + ' 天未结算'} />
        <Kpi label="结课计划课时" value={formatHours(stats.finishHours) + ' 课时'} hint="本周 / 下周排课快照中状态为结课的行" />
      </div>

      {stats.missingSettlement > 0 ? (
        <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          另有 {stats.missingSettlement} 个在读且有余额、当前无活跃排课的科次缺少已结算（实际课消 &gt; 0）课次记录，无法判断停课风险，未计入预警名单。
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="预警类型" className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
          <button
            type="button"
            role="tab"
            id="subject-churn-tab-stop"
            aria-selected={tab === 'stop'}
            aria-controls="subject-churn-panel"
            onClick={() => setTab('stop')}
            className={cn('rounded-md px-3 py-1 text-xs font-medium transition-colors', tab === 'stop' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200')}
          >
            停课预警 <span className="ml-0.5 tabular-nums">{stopRows.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            id="subject-churn-tab-finish"
            aria-selected={tab === 'finish'}
            aria-controls="subject-churn-panel"
            onClick={() => setTab('finish')}
            className={cn('rounded-md px-3 py-1 text-xs font-medium transition-colors', tab === 'finish' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200')}
          >
            结课计划提示 <span className="ml-0.5 tabular-nums">{finishRows.length}</span>
          </button>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          {tab === 'stop' ? '近 ' + data.stopDays + ' 天以上未结算且当前无活跃排课的科次' : '本周 ' + data.thisWeek.weekStart + ' ~ ' + data.thisWeek.weekEnd + ' / 下周 ' + data.nextWeek.weekStart + ' ~ ' + data.nextWeek.weekEnd}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select aria-label="按学管筛选" value={manager} onChange={(event) => setManager(event.target.value)} className={SELECT_CLASS}>
          <option value="all">全部学管</option>
          {managerOptions.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        {tab === 'stop' ? (
          <select aria-label="按状态筛选" value={stopStatus} onChange={(event) => setStopStatus(event.target.value)} className={SELECT_CLASS}>
            <option value="all">全部状态</option>
            {stopStatusOptions.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        ) : (
          <select aria-label="按周次筛选" value={finishWeek} onChange={(event) => setFinishWeek(event.target.value as WeekFilter)} className={SELECT_CLASS}>
            <option value="all">全部周次</option>
            <option value="this">本周</option>
            <option value="next">下周</option>
          </select>
        )}
        <input
          aria-label="关键字筛选"
          type="search"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="学生 / 科目 / 教师 / 学管"
          className={INPUT_CLASS}
        />
        <button type="button" onClick={resetFilters} className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200">重置筛选</button>
        <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">
          当前显示 {visibleRows.length} / {tab === 'stop' ? stopRows.length : finishRows.length} 条
        </span>
      </div>

      <div role="tabpanel" id="subject-churn-panel" aria-labelledby={tab === 'stop' ? 'subject-churn-tab-stop' : 'subject-churn-tab-finish'} className="mt-3 max-h-[420px] overflow-auto">
        {tab === 'stop' ? (
          filteredStop.length === 0 ? (
            <p className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-6 text-center text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
              {stopFiltered ? '当前筛选下暂无匹配的停课预警。' : '按当前口径暂无停课预警：需同时满足在读且有剩余课时、距上次已结算且实际课消 > 0 超过 ' + data.stopDays + ' 天、当前无活跃排课。'}
            </p>
          ) : (
            <table className="w-full text-left text-xs" aria-label="停课预警明细">
              <thead className="sticky top-0 bg-white text-[11px] text-slate-500 dark:bg-slate-900">
                <tr>
                  <SortHeader label="学生" sortKey="student" sort={stopSort} onSort={key => setStopSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                  <SortHeader label="科目 / 产品" sortKey="subject" sort={stopSort} onSort={key => setStopSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                  <SortHeader label="年级" sortKey="grade" sort={stopSort} onSort={key => setStopSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                  <SortHeader label="学管" sortKey="manager" sort={stopSort} onSort={key => setStopSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                  <SortHeader label="状态" sortKey="status" sort={stopSort} onSort={key => setStopSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                  <SortHeader label="剩余课时" sortKey="remaining" sort={stopSort} align="right" onSort={key => setStopSort(prev => nextSort(prev, key, 'desc'))} className={cn(TH_CLASS, 'text-right')} />
                  <SortHeader label="上次已结算" sortKey="lastSettled" sort={stopSort} onSort={key => setStopSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                  <SortHeader label="超期天数" sortKey="days" sort={stopSort} align="right" onSort={key => setStopSort(prev => nextSort(prev, key, 'desc'))} className={cn(TH_CLASS, 'pr-0 text-right')} />
                </tr>
              </thead>
              <tbody>
                {sortedStop.map((row) => (
                  <tr key={row.key} className="border-b border-slate-50 last:border-0 dark:border-slate-800">
                    <td className="py-2 pr-3 font-medium text-slate-800 dark:text-slate-100">{row.studentName}</td>
                    <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">
                      <span>{row.subject}</span>
                      {row.productTypes.length > 0 ? <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">（{row.productTypes.join(' / ')}）</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.grade ?? '—'}</td>
                    <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{managerLabel(row.manager)}</td>
                    <td className="py-2 pr-3"><Badge tone={row.status.includes('停课') ? 'amber' : 'slate'}>{row.status}</Badge></td>
                    <td className="py-2 pr-3 text-right font-medium tabular-nums text-slate-800 dark:text-slate-100">{formatHours(row.remainingHours)} 课时</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{row.lastSettledDate}</td>
                    <td className="py-2 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-300">{row.daysSinceSettled} 天</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <>
            {filteredFinish.length === 0 ? (
              <p className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-6 text-center text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
                {finishFiltered ? '当前筛选下暂无匹配的结课计划提示。' : '本周与下周的排课快照中暂无「结课」状态的计划提示。'}
              </p>
            ) : (
              <table className="w-full text-left text-xs" aria-label="结课计划提示明细">
                <thead className="sticky top-0 bg-white text-[11px] text-slate-500 dark:bg-slate-900">
                  <tr>
                    <SortHeader label="学生" sortKey="student" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                    <SortHeader label="科目" sortKey="subject" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                    <SortHeader label="年级" sortKey="grade" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                    <SortHeader label="学管" sortKey="manager" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                    <SortHeader label="周次" sortKey="week" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                    <SortHeader label="计划课时" sortKey="plan" sort={finishSort} align="right" onSort={key => setFinishSort(prev => nextSort(prev, key, 'desc'))} className={cn(TH_CLASS, 'text-right')} />
                    <SortHeader label="课次" sortKey="courseNum" sort={finishSort} align="right" onSort={key => setFinishSort(prev => nextSort(prev, key, 'desc'))} className={cn(TH_CLASS, 'text-right')} />
                    <SortHeader label="教师" sortKey="teacher" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                    <SortHeader label="产品" sortKey="product" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={TH_CLASS} />
                    <SortHeader label="状态" sortKey="status" sort={finishSort} onSort={key => setFinishSort(prev => nextSort(prev, key, 'asc'))} className={cn(TH_CLASS, 'pr-0')} />
                  </tr>
                </thead>
                <tbody>
                  {sortedFinish.map((row) => (
                    <tr key={row.key} className="border-b border-slate-50 last:border-0 dark:border-slate-800">
                      <td className="py-2 pr-3 font-medium text-slate-800 dark:text-slate-100">{row.studentName}</td>
                      <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{row.subject}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.grade ?? '—'}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{managerLabel(row.manager)}</td>
                      <td className="py-2 pr-3"><Badge tone={row.finishWeek === 'this' ? 'emerald' : 'slate'}>{finishWeekRangeLabel(row)}</Badge></td>
                      <td className="py-2 pr-3 text-right font-medium tabular-nums text-slate-800 dark:text-slate-100">{formatHours(row.planHours)} 课时</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">{row.courseNum} 节</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.teacher ?? '—'}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.productType ?? '—'}</td>
                      <td className="py-2 text-slate-500 dark:text-slate-400"><Badge tone={row.finishWeek === 'this' ? 'amber' : 'slate'}>{row.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              结课仅为排课快照中的计划 / 状态提示，不代表已实际结课；考勤后是否结课需复核。
            </p>
          </>
        )}
      </div>

      <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
        <p className="font-semibold text-slate-700 dark:text-slate-200">口径说明</p>
        <p className="mt-1 text-slate-500 dark:text-slate-400">
          覆盖：余额快照 {coverage.balanceSnapshotAt ?? '—'} · 排课 {coverage.planWeekStarts[0] ?? '—'} ~ {coverage.planWeekEnd ?? '—'}（{coverage.planRows} 行）
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {data.notes.map((note, index) => <li key={index}>{note}</li>)}
        </ul>
      </div>
    </section>
  );
}
