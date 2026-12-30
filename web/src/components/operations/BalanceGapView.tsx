import { useEffect, useMemo, useState } from 'react';
import { InlineEmpty } from '../ui/InlineEmpty';
import { ExportButton } from '../ui/ExportButton';
import { cn } from '../../lib/utils';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import { fetchBalanceGapBoard, type BalanceGapBoard, type BalanceGapStudent } from '../../lib/operations';

/** 余额排课缺口：把学管台账的有余额科次与同批次本周、下周排课对上。 */
type GapTab = 'inClass' | 'complete' | 'stopped' | 'pending';

const TAB_LABELS: Record<GapTab, string> = {
  inClass: '在读未排',
  complete: '在读全部未排',
  stopped: '停课有余额',
  pending: '待开课有余额',
};

export const BALANCE_GAP_CSV_COLUMNS: CsvColumn<BalanceGapStudent>[] = [
  { label: '学管', value: (row) => row.managerName || '未分配学管' },
  { label: '学管工号', value: (row) => row.managerNo },
  { label: '学生', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '学生状态', value: (row) => row.status },
  { label: '是否全部未排', value: (row) => (row.completeMissing ? '是' : '否') },
  { label: '在册余额(小时)', value: (row) => row.restHours },
  { label: '未分配余额(小时)', value: (row) => row.unallocatedHours },
  {
    label: '两周均未排科目',
    value: (row) =>
      row.missingSubjects.map((item) => item.subject + ' ' + item.remainingHours.toFixed(1) + 'h').join('；'),
  },
  {
    label: '未排科目状态',
    value: (row) =>
      row.missingSubjects
        .map((item) => item.subject + '：' + (item.statuses.length ? item.statuses.join('/') : '未知'))
        .join('；'),
  },
  {
    label: '上次已结算日期（按未排科目）',
    value: (row) => row.missingSubjects.map((item) => item.subject + '：' + (item.lastSettledDate ?? '—')).join('；'),
  },
  { label: '未排科次', value: (row) => row.missingSubjectCount },
  { label: '未排余额(小时)', value: (row) => row.missingHours },
  { label: '本周计划(小时)', value: (row) => row.thisWeekPlanHours },
  { label: '下周计划(小时)', value: (row) => row.nextWeekPlanHours },
  { label: '本月已课消(小时)', value: (row) => row.consumeHours },
];

function hours(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toFixed(1) + 'h';
}

function shortWeek(start: string, end: string): string {
  return start.slice(5) + ' ~ ' + end.slice(5);
}

function formatStamp(raw: string | null): string {
  if (!raw) return '—';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    date.getFullYear() +
    '-' +
    pad(date.getMonth() + 1) +
    '-' +
    pad(date.getDate()) +
    ' ' +
    pad(date.getHours()) +
    ':' +
    pad(date.getMinutes())
  );
}

const KPI_TONES: Record<string, { card: string; active: string; dot: string }> = {
  amber: {
    card: 'border-amber-200 bg-gradient-to-br from-amber-50 to-white dark:border-amber-800/50 dark:from-amber-950/40 dark:to-slate-900',
    active: 'ring-2 ring-amber-400/80 ring-offset-1 dark:ring-offset-slate-950',
    dot: 'bg-amber-500',
  },
  rose: {
    card: 'border-rose-200 bg-gradient-to-br from-rose-50 to-white dark:border-rose-800/50 dark:from-rose-950/40 dark:to-slate-900',
    active: 'ring-2 ring-rose-400/80 ring-offset-1 dark:ring-offset-slate-950',
    dot: 'bg-rose-500',
  },
  slate: {
    card: 'border-slate-200 bg-gradient-to-br from-slate-50 to-white dark:border-slate-700/60 dark:from-slate-800/60 dark:to-slate-900',
    active: 'ring-2 ring-slate-400/80 ring-offset-1 dark:ring-offset-slate-950',
    dot: 'bg-slate-500',
  },
  sky: {
    card: 'border-sky-200 bg-gradient-to-br from-sky-50 to-white dark:border-sky-800/50 dark:from-sky-950/40 dark:to-slate-900',
    active: 'ring-2 ring-sky-400/80 ring-offset-1 dark:ring-offset-slate-950',
    dot: 'bg-sky-500',
  },
};

function GapKpi({
  label,
  value,
  hint,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: string;
  hint: string;
  tone: keyof typeof KPI_TONES;
  active: boolean;
  onClick: () => void;
}) {
  const theme = KPI_TONES[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title="点击只看这一类"
      className={cn(
        'rounded-2xl border p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
        theme.card,
        active && theme.active,
      )}
    >
      <span className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
        <span className={cn('h-2 w-2 rounded-full', theme.dot)} />
        {label}
        <span className="ml-auto text-[11px] font-normal text-slate-500">点击筛选</span>
      </span>
      <span className="mt-1.5 block text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
        {value}
      </span>
      <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">{hint}</span>
    </button>
  );
}

export default function BalanceGapView({ refreshKey = 0 }: { refreshKey?: number }) {
  const [board, setBoard] = useState<BalanceGapBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [tab, setTab] = useState<GapTab>('inClass');
  const [query, setQuery] = useState('');
  const [managerKey, setManagerKey] = useState('all');
  const [subject, setSubject] = useState('all');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchBalanceGapBoard()
      .then((result) => {
        if (active) {
          setBoard(result);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '余额排课缺口读取失败');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey, reloadVersion]);

  const subjectOptions = useMemo(
    () =>
      [...new Set((board?.students ?? []).flatMap((row) => row.missingSubjects.map((item) => item.subject)))].sort(
        (a, b) => a.localeCompare(b, 'zh-CN'),
      ),
    [board],
  );

  const baseRows = useMemo(() => {
    const rows = board?.students ?? [];
    if (tab === 'inClass') return rows.filter((row) => row.status === '在读');
    if (tab === 'complete') return rows.filter((row) => row.status === '在读' && row.completeMissing);
    if (tab === 'stopped') return rows.filter((row) => row.status === '停课');
    return rows.filter((row) => row.status === '待开课');
  }, [board, tab]);

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return baseRows.filter((row) => {
      if (managerKey !== 'all' && row.managerKey !== managerKey) return false;
      if (subject !== 'all' && !row.missingSubjects.some((item) => item.subject === subject)) return false;
      if (!keyword) return true;
      return [
        row.studentName,
        row.studentId,
        row.managerName ?? '',
        row.grade ?? '',
        ...row.missingSubjects.map((item) => item.subject),
      ].some((value) => value.toLowerCase().includes(keyword));
    });
  }, [baseRows, query, managerKey, subject]);

  const filtering = query.trim() !== '' || managerKey !== 'all' || subject !== 'all';
  const clearFilters = () => {
    setQuery('');
    setManagerKey('all');
    setSubject('all');
  };
  const toggleManager = (key: string) => setManagerKey((current) => (current === key ? 'all' : key));
  const exportRows = () => {
    if (!board) return;
    downloadCsv(
      '余额排课缺口-' + (board.month || '当前') + '-' + TAB_LABELS[tab] + (filtering ? '-筛选结果' : ''),
      BALANCE_GAP_CSV_COLUMNS,
      visible,
    );
  };

  const ready = board?.status === 'ready';
  const totals = board?.totals;

  return (
    <section className="space-y-5" aria-label="余额排课缺口">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">余额排课缺口</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-500 dark:text-slate-400">
            把在册余额与本周、下周排课对齐：优先找出在读、有余额但两周都没排的科次；停课有余额、待开课余额单独列出，按学管直接跟进。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setReloadVersion((v) => v + 1)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            刷新
          </button>
          {ready && (
            <ExportButton onClick={exportRows} disabled={visible.length === 0}>
              导出当前名单（{visible.length}）
            </ExportButton>
          )}
        </div>
      </div>

      {loading && (
        <div
          role="status"
          className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900"
        >
          正在核对余额与两周排课…
        </div>
      )}
      {error && !loading && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300"
        >
          {error}
          <button type="button" onClick={() => setReloadVersion((v) => v + 1)} className="ml-3 font-medium underline">
            重试
          </button>
        </div>
      )}
      {!loading && !error && !board && (
        <InlineEmpty
          title="还没有可核对的余额排课数据"
          hint="先导入同一批次的在册余额与预排课程快照。系统会选你最新一个有在册学生或科目余额的批次，核对本周、下周排课。"
        />
      )}
      {!loading && !error && board && board.status === 'waiting' && (
        <div
          role="status"
          data-testid="balance-gap-waiting"
          className="rounded-2xl border border-amber-200 bg-amber-50/80 p-5 dark:border-amber-800/60 dark:bg-amber-950/30"
        >
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">还差排课快照，暂不下缺口结论</p>
          <p className="mt-1 text-xs leading-5 text-amber-800 dark:text-amber-300">
            缺少的排课周：{board.missingWeeks.join('、')}
            。系统不会把「没有排课快照」当成「两周未排课」；补齐排课后刷新即可。
          </p>
          <p data-testid="balance-gap-context" className="mt-3 text-xs text-amber-700/80 dark:text-amber-300/80">
            统计月份 {board.month || '未识别'} · 余额快照 {board.snapshotAt || '—'} · 批次 #{board.reportId}
          </p>
        </div>
      )}
      {!loading && !error && ready && board && totals && (
        <>
          <div className="rounded-2xl border border-slate-200 bg-white/80 p-4 shadow-sm dark:border-slate-700/60 dark:bg-slate-900/70">
            <div data-testid="balance-gap-context" className="text-xs leading-5 text-slate-500 dark:text-slate-400">
              统计月份 {board.month || '未识别'} · 余额快照 {board.snapshotAt || '—'} · 批次 #{board.reportId}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                本周 {shortWeek(board.thisWeek.weekStart, board.thisWeek.weekEnd)} · {board.coverage.thisWeek.rows} 行 ·
                更新 {formatStamp(board.coverage.thisWeek.fetchedAt)}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                下周 {shortWeek(board.nextWeek.weekStart, board.nextWeek.weekEnd)} · {board.coverage.nextWeek.rows} 行 ·
                更新 {formatStamp(board.coverage.nextWeek.fetchedAt)}
              </span>
            </div>
          </div>

          <div data-testid="balance-gap-kpis" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <GapKpi
              label="在读未排"
              value={totals.inClassMissingStudents + ' 人'}
              hint={
                totals.inClassMissingSubjects +
                ' 科次 · ' +
                totals.inClassMissingHours.toFixed(1) +
                'h · 在读有余额 ' +
                totals.inClassBalanceStudents +
                ' 人'
              }
              tone="amber"
              active={tab === 'inClass'}
              onClick={() => setTab('inClass')}
            />
            <GapKpi
              label="在读全部未排"
              value={totals.inClassCompleteMissingStudents + ' 人'}
              hint={'在读生所有有余额科目两周都未排 · ' + totals.inClassCompleteMissingHours.toFixed(1) + 'h'}
              tone="rose"
              active={tab === 'complete'}
              onClick={() => setTab('complete')}
            />
            <GapKpi
              label="停课有余额"
              value={totals.stoppedMissingStudents + ' 人'}
              hint={
                totals.stoppedMissingSubjects +
                ' 科次 · ' +
                totals.stoppedMissingHours.toFixed(1) +
                'h · 先核实是否唤醒或继续停课'
              }
              tone="slate"
              active={tab === 'stopped'}
              onClick={() => setTab('stopped')}
            />
            <GapKpi
              label="待开课有余额"
              value={totals.pendingMissingStudents + ' 人'}
              hint={
                totals.pendingMissingSubjects +
                ' 科次 · ' +
                totals.pendingMissingHours.toFixed(1) +
                'h · 安排开课与排课'
              }
              tone="sky"
              active={tab === 'pending'}
              onClick={() => setTab('pending')}
            />
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700/60 dark:bg-slate-900">
            <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">学管汇总</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                先看哪位学管手里的在读未排缺口最大；点学管名可只筛选他的学生。
              </p>
            </div>
            <div className="overflow-x-auto">
              <table aria-label="学管余额排课汇总" className="w-full min-w-[860px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">学管</th>
                    <th className="px-3 py-2.5 font-medium">在读有余额</th>
                    <th className="px-3 py-2.5 font-medium">在读未排</th>
                    <th className="px-3 py-2.5 font-medium">未排余额</th>
                    <th className="px-3 py-2.5 font-medium">在读全部未排</th>
                    <th className="px-3 py-2.5 font-medium">停课未排</th>
                    <th className="px-3 py-2.5 font-medium">待开课未排</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {board.managers.map((manager) => {
                    const label = manager.managerName || '未分配学管';
                    const selected = managerKey === manager.managerKey;
                    return (
                      <tr key={manager.managerKey} className={cn(selected && 'bg-brand-50/60 dark:bg-brand-900/20')}>
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => toggleManager(manager.managerKey)}
                            aria-label={'按学管筛选 ' + label}
                            aria-pressed={selected}
                            className={cn(
                              'rounded-md px-1.5 py-0.5 text-left font-medium hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-brand-900/30 dark:hover:text-brand-300',
                              selected
                                ? 'bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200'
                                : 'text-slate-800 dark:text-slate-200',
                            )}
                          >
                            {label}
                            <span className="ml-1 text-[11px] font-normal text-slate-500">
                              {manager.managerNo || ''}
                            </span>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-slate-600 dark:text-slate-300">
                          {manager.inClassBalanceStudents}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums">
                          <span
                            className={cn(
                              manager.inClassMissingSubjects > 0
                                ? 'font-semibold text-amber-700 dark:text-amber-300'
                                : 'text-slate-500',
                            )}
                          >
                            {manager.inClassMissingStudents} 人 · {manager.inClassMissingSubjects} 科
                          </span>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums font-medium text-slate-800 dark:text-slate-100">
                          {manager.inClassMissingHours.toFixed(1)}h
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-rose-700 dark:text-rose-300">
                          {manager.inClassCompleteMissingStudents} 人
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-slate-600 dark:text-slate-300">
                          {manager.stoppedMissingStudents} 人 / {manager.stoppedMissingSubjects} 科
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-slate-600 dark:text-slate-300">
                          {manager.pendingMissingStudents} 人 / {manager.pendingMissingSubjects} 科
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t border-slate-200 bg-slate-50/70 font-medium dark:border-slate-700 dark:bg-slate-800/40">
                  <tr>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">合计</td>
                    <td className="px-3 py-2.5 tabular-nums">{totals.inClassBalanceStudents}</td>
                    <td className="px-3 py-2.5 tabular-nums text-amber-700 dark:text-amber-300">
                      {totals.inClassMissingStudents} 人 · {totals.inClassMissingSubjects} 科
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{totals.inClassMissingHours.toFixed(1)}h</td>
                    <td className="px-3 py-2.5 tabular-nums text-rose-700 dark:text-rose-300">
                      {totals.inClassCompleteMissingStudents} 人
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">
                      {totals.stoppedMissingStudents} 人 / {totals.stoppedMissingSubjects} 科
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">
                      {totals.pendingMissingStudents} 人 / {totals.pendingMissingSubjects} 科
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700/60 dark:bg-slate-900">
            <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">排课缺口明细</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                仅列剩余小时 &gt; 0 的科次；排课看同一批次本周和下周的活跃行。
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {(
                  [
                    [
                      'inClass',
                      '在读未排',
                      totals.inClassMissingStudents + ' 人 · ' + totals.inClassMissingSubjects + ' 科',
                    ],
                    [
                      'complete',
                      '在读全部未排',
                      totals.inClassCompleteMissingStudents +
                        ' 人 · ' +
                        totals.inClassCompleteMissingHours.toFixed(1) +
                        'h',
                    ],
                    [
                      'stopped',
                      '停课有余额',
                      totals.stoppedMissingStudents + ' 人 · ' + totals.stoppedMissingSubjects + ' 科',
                    ],
                    [
                      'pending',
                      '待开课有余额',
                      totals.pendingMissingStudents + ' 人 · ' + totals.pendingMissingSubjects + ' 科',
                    ],
                  ] as [GapTab, string, string][]
                ).map(([key, label, stat]) => (
                  <button
                    key={key}
                    type="button"
                    data-testid={'gap-tab-' + key}
                    onClick={() => setTab(key)}
                    aria-pressed={tab === key}
                    className={cn(
                      'rounded-xl border px-3 py-2 text-left text-xs transition',
                      tab === key
                        ? 'border-brand-400 bg-brand-50 text-brand-800 shadow-sm dark:border-brand-500/60 dark:bg-brand-900/30 dark:text-brand-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800',
                    )}
                  >
                    <span className="block font-medium">{label}</span>
                    <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">{stat}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                type="search"
                aria-label="搜索余额排课学生"
                placeholder="搜学生 / ID / 学管 / 年级 / 科目"
                className="min-w-[210px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              <select
                value={managerKey}
                onChange={(event) => setManagerKey(event.target.value)}
                aria-label="按学管筛选"
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">全部学管</option>
                {board.managers.map((manager) => (
                  <option key={manager.managerKey} value={manager.managerKey}>
                    {manager.managerName || '未分配学管'}
                  </option>
                ))}
              </select>
              <select
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                aria-label="按未排科目筛选"
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">全部未排科目</option>
                {subjectOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
              {filtering && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  清空筛选
                </button>
              )}
              <span
                data-testid="balance-gap-filter-summary"
                className="ml-auto text-xs text-slate-500 dark:text-slate-400"
              >
                筛出 {visible.length} / 共 {baseRows.length} 名学生
                {managerKey !== 'all' ? ' · 当前学管 ' + managerLabel(board, managerKey) : ''}
                {subject !== 'all' ? ' · 科目 ' + subject : ''}
              </span>
            </div>

            {visible.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                当前筛选下没有排课缺口。
                {filtering && (
                  <button type="button" onClick={clearFilters} className="ml-2 font-medium text-brand-600 underline">
                    清空筛选
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table aria-label="余额排课缺口明细" className="w-full min-w-[1180px] text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">学管</th>
                      <th className="px-3 py-2.5 font-medium">学生</th>
                      <th className="px-3 py-2.5 font-medium">状态</th>
                      <th className="px-3 py-2.5 font-medium">在册余额</th>
                      <th className="px-3 py-2.5 font-medium">两周均未排的有余额科次 · 科目状态</th>
                      <th
                        className="px-3 py-2.5 font-medium"
                        title="最近已结算且有实际课消的授课日；无课次明细时为 —，不用排课或余额变动日期代替"
                      >
                        上次已结算日期
                      </th>
                      <th className="px-3 py-2.5 font-medium">未排余额</th>
                      <th className="px-3 py-2.5 font-medium">本周计划</th>
                      <th className="px-3 py-2.5 font-medium">下周计划</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {visible.map((row) => (
                      <tr key={row.key} className="align-top hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          <span className="font-medium">{row.managerName || '未分配学管'}</span>
                          {row.managerNo && (
                            <span className="mt-0.5 block text-[11px] text-slate-500">{row.managerNo}</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span className="font-medium text-slate-900 dark:text-slate-100">{row.studentName}</span>
                          {row.completeMissing && (
                            <span className="ml-1.5 rounded-full bg-rose-100 px-1.5 py-0.5 text-[11px] font-medium text-rose-700 dark:bg-rose-900/40 dark:text-rose-300">
                              全部未排
                            </span>
                          )}
                          <span className="mt-0.5 block font-mono text-[11px] text-slate-500">
                            {row.studentId}
                            {row.grade ? ' · ' + row.grade : ''}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={cn(
                              'inline-block rounded-full px-2 py-0.5 text-[11px] font-medium',
                              row.status === '在读'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                                : row.status === '停课'
                                  ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                  : 'bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300',
                            )}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-3 py-3 tabular-nums text-slate-700 dark:text-slate-200">
                          {hours(row.restHours)}
                          {row.unallocatedHours > 0 && (
                            <span
                              className="mt-0.5 block text-[11px] text-amber-600 dark:text-amber-400"
                              title="在册余额减科目余额合计的差额，仅作核实提示"
                            >
                              未分配 {row.unallocatedHours.toFixed(1)}h
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {row.missingSubjects.map((item) => (
                              <span
                                key={item.subject}
                                title="本周未排 · 下周未排"
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200"
                              >
                                {item.subject}
                                <span className="font-semibold tabular-nums">{item.remainingHours.toFixed(1)}h</span>
                                <span className="rounded bg-white/70 px-1 text-[11px] dark:bg-slate-900/50">
                                  {item.statuses.length ? item.statuses.join(' / ') : '状态未知'}
                                </span>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-col gap-1">
                            {row.missingSubjects.map((item) => (
                              <span
                                key={item.subject}
                                className={cn(
                                  'whitespace-nowrap text-[11px]',
                                  item.lastSettledDate ? 'text-slate-700 dark:text-slate-200' : 'text-slate-500',
                                )}
                                title={
                                  item.lastBalanceChangeDate
                                    ? '余额最近变更日 ' + item.lastBalanceChangeDate + '（非结算日）'
                                    : undefined
                                }
                              >
                                <span className="mr-1 text-slate-500">{item.subject}</span>
                                {item.lastSettledDate ?? '—'}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {row.missingHours.toFixed(1)}h
                        </td>
                        <td
                          className={cn(
                            'px-3 py-3 tabular-nums',
                            row.thisWeekPlanHours > 0
                              ? 'text-slate-700 dark:text-slate-200'
                              : 'text-rose-600 dark:text-rose-400',
                          )}
                        >
                          {row.thisWeekPlanHours.toFixed(1)}h
                        </td>
                        <td
                          className={cn(
                            'px-3 py-3 tabular-nums',
                            row.nextWeekPlanHours > 0
                              ? 'text-slate-700 dark:text-slate-200'
                              : 'text-rose-600 dark:text-rose-400',
                          )}
                        >
                          {row.nextWeekPlanHours.toFixed(1)}h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 text-xs leading-5 text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
            {board.note}
          </p>
        </>
      )}
    </section>
  );
}

function managerLabel(board: BalanceGapBoard, key: string): string {
  const manager = board.managers.find((item) => item.managerKey === key);
  return manager?.managerName || '未分配学管';
}
