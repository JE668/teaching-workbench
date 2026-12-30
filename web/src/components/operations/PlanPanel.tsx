import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { cn } from '../../lib/utils';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../ui/TableSort';
import { DrillModal, type Drill } from './DrillModal';
import ConsumeBlock from './ConsumeBlock';
import {
  fetchPlanBoard,
  syncPlanBoard,
  type OpsPlanBoard,
  type OpsPlanFinishRow,
  type OpsPlanGapRow,
  type OpsPlanStudentBucket,
} from '../../lib/operations';

/**
 * 排课实时板：本周排课 + 上周排了本周没排 + 结课预警。
 *
 * 与「经营总览」其它块的关键差别：这块的数据不在 Excel 里（导出只到已发生），
 * 只能实时问 BI。所以没有快照时显示的是一条「去同步」，不是「0 人 0 课时」。
 */

const SKY = '#0ea5e9';
const AMBER = '#f59e0b';
const PURPLE = '#8b5cf6';
const GREEN = '#16a34a';
const RED = '#ef4444';
const GRAY = '#94a3b8';

const GAP_BUCKETS: Array<{ key: OpsPlanStudentBucket; label: string; hint: string; color: string }> = [
  { key: 'exhausted', label: '课时已用尽', hint: '≤ 0.5h，先谈续费', color: RED },
  { key: 'low', label: '课时不足', hint: '剩余 ≤ max(4h, 上周课时)', color: AMBER },
  { key: 'idle', label: '有课时未排', hint: '排课问题，不是续费问题', color: PURPLE },
  { key: 'unknown', label: '课时未知', hint: '没有在册科次记录', color: GRAY },
];

const FINISH_BUCKETS: Array<{ key: 'runout' | 'soon'; label: string; hint: string; color: string }> = [
  { key: 'runout', label: '本周上完就没了', hint: '剩余 ≤ 本周已排课时', color: RED },
  { key: 'soon', label: '两周内用完', hint: '剩余 ≤ 两周课时', color: AMBER },
];

function h(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' h';
}

type GapSortKey = 'student' | 'subject' | 'manager' | 'remaining' | 'hours' | 'bucket';
type FinishSortKey = 'student' | 'subject' | 'manager' | 'remaining' | 'hours' | 'after';

function md(value: string | null | undefined): string {
  return value ? value.slice(5) : '—';
}

function Stat({ label, value, hint, accent }: { label: string; value: string; hint?: string; accent?: string }) {
  return (
    <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 dark:border-slate-700/60 dark:bg-slate-900/60">
      <div className="flex items-center gap-1.5">
        {accent && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} aria-hidden />}
        <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      </div>
      <p className="mt-1.5 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

export default function PlanPanel({ reportId }: { reportId: number | null }) {
  const [plan, setPlan] = useState<OpsPlanBoard | null>(null);
  const [hasSnapshot, setHasSnapshot] = useState(false);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [gapFilter, setGapFilter] = useState<OpsPlanStudentBucket | 'all'>('all');
  const [gapKeyword, setGapKeyword] = useState('');
  const [gapSort, setGapSort] = useState<SortState<GapSortKey> | null>(null);
  const [gapExpanded, setGapExpanded] = useState(false);
  const [finishFilter, setFinishFilter] = useState<'all' | 'runout' | 'soon'>('all');
  const [finishKeyword, setFinishKeyword] = useState('');
  const [finishSort, setFinishSort] = useState<SortState<FinishSortKey> | null>(null);
  const [finishExpanded, setFinishExpanded] = useState(false);

  const load = useCallback(async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchPlanBoard(id);
      setPlan(payload.plan);
      setHasSnapshot(payload.hasSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : '排课板读取失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (reportId) void load(reportId);
    else {
      setPlan(null);
      setHasSnapshot(false);
    }
  }, [reportId, load]);

  const sync = useCallback(async () => {
    if (!reportId) return;
    setSyncing(true);
    setError(null);
    try {
      await syncPlanBoard(reportId);
      await load(reportId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'BI 排课同步失败';
      setError(
        /409|Authorization|会话|Cookie/i.test(message)
          ? 'BI 登录已过期：请在 BI 页面重新登录后，把 Cookie 重新保存一次'
          : message,
      );
    } finally {
      setSyncing(false);
    }
  }, [reportId, load]);

  const gapRows = useMemo<OpsPlanGapRow[]>(() => {
    if (!plan) return [];
    const keyword = gapKeyword.trim().toLowerCase();
    const filtered = plan.gap.filter(
      (row) =>
        (gapFilter === 'all' || row.bucket === gapFilter) &&
        (!keyword ||
          [row.studentName, row.studentId, row.manager ?? '', row.subjects.join('/')].some((value) =>
            value.toLowerCase().includes(keyword),
          )),
    );
    return sortTableRows(filtered, gapSort, {
      student: (row) => row.studentName,
      subject: (row) => row.subjects.join('/'),
      manager: (row) => row.manager ?? '',
      remaining: (row) => row.remainingHours,
      hours: (row) => row.hours,
      bucket: (row) => GAP_BUCKETS.findIndex((bucket) => bucket.key === row.bucket),
    });
  }, [plan, gapFilter, gapKeyword, gapSort]);

  const finishRows = useMemo<OpsPlanFinishRow[]>(() => {
    if (!plan) return [];
    const keyword = finishKeyword.trim().toLowerCase();
    const filtered = plan.finish.filter(
      (row) =>
        (finishFilter === 'all' || row.bucket === finishFilter) &&
        (!keyword ||
          [row.studentName, row.studentId, row.manager ?? '', row.subjects.join('/')].some((value) =>
            value.toLowerCase().includes(keyword),
          )),
    );
    return sortTableRows(filtered, finishSort, {
      student: (row) => row.studentName,
      subject: (row) => row.subjects.join('/'),
      manager: (row) => row.manager ?? '',
      remaining: (row) => row.remainingHours,
      hours: (row) => row.hours,
      after: (row) => row.afterHours,
    });
  }, [plan, finishFilter, finishKeyword, finishSort]);

  const openGap = useCallback(() => {
    if (!plan) return;
    setDrill({
      title: '上周排了课、本周没排的学生',
      note:
        '上周 ' +
        plan.lastWeek.start +
        '~' +
        plan.lastWeek.end +
        '，本周 ' +
        plan.thisWeek.start +
        '~' +
        plan.thisWeek.end,
      headers: [
        '学生',
        '学生ID',
        '年级',
        '学校',
        '学管',
        '上周排课(时)',
        '上周科次',
        '剩余课时',
        '判断',
        '学生状态',
        '科目',
      ],
      rows: gapRows.map((row) => [
        row.studentName,
        row.studentId,
        row.grade ?? '',
        row.school ?? '',
        row.manager ?? '',
        row.hours,
        row.courseNum,
        row.remainingHours ?? '未知',
        GAP_BUCKETS.find((b) => b.key === row.bucket)?.label ?? row.bucket,
        row.studentStatus ?? '',
        row.subjects.join('/'),
      ]),
      filename: 'plan-gap-' + plan.thisWeek.start + '.csv',
    });
  }, [plan, gapRows]);

  const openFinish = useCallback(() => {
    if (!plan) return;
    setDrill({
      title: '结课预警：本周上完快没课时的学生',
      note: '本周排课 ' + plan.thisWeek.start + '~' + plan.thisWeek.end,
      headers: [
        '学生',
        '学生ID',
        '年级',
        '学校',
        '学管',
        '本周排课(时)',
        '本周科次',
        '剩余课时',
        '本周后剩余',
        '判断',
        '科目',
      ],
      rows: finishRows.map((row) => [
        row.studentName,
        row.studentId,
        row.grade ?? '',
        row.school ?? '',
        row.manager ?? '',
        row.hours,
        row.courseNum,
        row.remainingHours ?? '未知',
        row.afterHours ?? '未知',
        FINISH_BUCKETS.find((b) => b.key === row.bucket)?.label ?? row.bucket,
        row.subjects.join('/'),
      ]),
      filename: 'plan-finish-' + plan.thisWeek.start + '.csv',
    });
  }, [plan, finishRows]);

  if (!reportId) return null;

  const summary = plan?.summary;
  const stock = plan?.remaining;
  const stockColor = !stock || stock.source === 'none' ? GRAY : stock.source === 'bi' ? GREEN : AMBER;
  const stockLabel =
    !stock || stock.source === 'none'
      ? '剩余课时缺失'
      : stock.source === 'bi'
        ? '剩余课时 BI 实时 ' + md(stock.snapshot)
        : '剩余课时退回 Excel';
  const stockHint =
    !stock || stock.source === 'none'
      ? 'BI 和 Excel 都没有剩余课时记录，断档分类会全部落到「课时未知」'
      : stock.source === 'bi'
        ? '剩余课时取自 BI「学生科目状态统计」' +
          (stock.snapshot ?? '') +
          ' 当日的科目余额（在读，不含停课/结课），' +
          stock.subjects +
          ' 个科次，同步于 ' +
          (stock.fetchedAt ? stock.fetchedAt.slice(0, 16).replace('T', ' ') : '未知')
        : 'BI 没取到实时课时，退回 Excel 导出那版（' +
          stock.subjects +
          ' 个科次）：数字停在导出那一天，本周上掉的课还没扣';

  const consume = plan?.consume ?? null;

  return (
    <>
      <Card>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">本周排课（BI 实时）</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {plan
                  ? '自然周 ' +
                    plan.thisWeek.start +
                    ' ~ ' +
                    plan.thisWeek.end +
                    '（含已上完和还没上的课）；上周 ' +
                    md(plan.lastWeek.start) +
                    '~' +
                    md(plan.lastWeek.end) +
                    '；下周 ' +
                    md(plan.nextWeek.start) +
                    '~' +
                    md(plan.nextWeek.end)
                  : '排课数据只能从 BI「排课数据总览(实时)」取'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {stock && (
                <span
                  title={stockHint}
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
                  style={{ borderColor: stockColor + '66', color: stockColor }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: stockColor }} aria-hidden />
                  {stockLabel}
                </span>
              )}
              {plan?.fetchedAt && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  同步于 {plan.fetchedAt.slice(0, 16).replace('T', ' ')}
                </span>
              )}
              <button
                type="button"
                onClick={sync}
                disabled={syncing}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {syncing ? '同步中…' : '从 BI 同步'}
              </button>
            </div>
          </div>

          {error && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-900/30 dark:text-rose-300">
              {error}
            </p>
          )}

          {!hasSnapshot && !loading && (
            <div className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center dark:border-slate-700">
              <p className="text-sm text-slate-600 dark:text-slate-300">还没有排课快照</p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Excel 导出只到「已发生」的课时，未来课要连 BI 才有。点右上角「从 BI 同步」拉上周 / 本周 / 下周三周。
              </p>
            </div>
          )}

          {plan && hasSnapshot && summary && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat
                  label="本周排课学生"
                  value={summary.students + ' 人'}
                  hint={'科次 ' + summary.courseNum}
                  accent={SKY}
                />
                <Stat label="本周排课课时" value={h(summary.hours)} hint="按学生×科目汇总" accent={SKY} />
                <Stat
                  label="下周已排学生"
                  value={summary.nextWeekStudents + ' 人'}
                  hint={h(summary.nextWeekHours)}
                  accent={GREEN}
                />
                <Stat
                  label="需要跟进"
                  value={plan.counts.total + finishRows.length + ' 人'}
                  hint={'断档 ' + plan.counts.total + ' 人 · 结课预警 ' + finishRows.length + ' 人'}
                  accent={RED}
                />
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200/80 px-4 py-3 dark:border-slate-700/60">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">按学管</p>
                  <ul className="mt-2 space-y-1.5">
                    {summary.byManager.map((item) => (
                      <li key={item.key} className="flex items-center justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-300">{item.label}</span>
                        <span className="tabular-nums text-slate-500 dark:text-slate-400">
                          {item.students} 人 · {h(item.hours)}
                        </span>
                      </li>
                    ))}
                    {summary.byManager.length === 0 && <li className="text-xs text-slate-500">本周没有排课</li>}
                  </ul>
                </div>
                <div className="rounded-xl border border-slate-200/80 px-4 py-3 dark:border-slate-700/60">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">按科目</p>
                  <ul className="mt-2 space-y-1.5">
                    {summary.bySubject.slice(0, 6).map((item) => (
                      <li key={item.subject} className="flex items-center justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-300">{item.subject}</span>
                        <span className="tabular-nums text-slate-500 dark:text-slate-400">
                          {item.students} 人 · {h(item.hours)}
                        </span>
                      </li>
                    ))}
                    {summary.bySubject.length === 0 && <li className="text-xs text-slate-500">本周没有排课</li>}
                  </ul>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 px-4 py-3 dark:border-slate-700/60">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300">断档：上周排了、本周没排</p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      按剩余课时分成四类，先处理课时用尽的，再处理排课没排的。本周是整周（含已上完的），一整周零排课才算断档
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openGap}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    明细 / CSV
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setGapFilter('all')}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-medium',
                      gapFilter === 'all'
                        ? 'border-slate-300 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300',
                    )}
                  >
                    全部 {plan.counts.total}
                  </button>
                  {GAP_BUCKETS.map((bucket) => (
                    <button
                      key={bucket.key}
                      type="button"
                      onClick={() => setGapFilter(bucket.key)}
                      title={bucket.hint}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[11px] font-medium',
                        gapFilter === bucket.key
                          ? 'border-transparent text-white'
                          : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300',
                      )}
                      style={gapFilter === bucket.key ? { backgroundColor: bucket.color } : undefined}
                    >
                      {bucket.label} {plan.counts[bucket.key]}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={gapKeyword}
                    onChange={(event) => setGapKeyword(event.target.value)}
                    placeholder="搜学生 / 学管 / 科目"
                    aria-label="筛选断档学生"
                    className="min-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    筛出 {gapRows.length} / {plan.gap.length} 人 · 点表头排序
                  </span>
                  {gapKeyword && (
                    <button
                      type="button"
                      onClick={() => setGapKeyword('')}
                      className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                    >
                      清空搜索
                    </button>
                  )}
                </div>
                <div className={cn('mt-2', gapExpanded ? '' : 'max-h-56 overflow-auto')}>
                  <table className="w-full text-left text-xs">
                    <thead className="text-[11px] text-slate-500 dark:text-slate-400">
                      <tr>
                        <SortHeader
                          label="学生"
                          sortKey="student"
                          sort={gapSort}
                          onSort={(key) => setGapSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-1.5"
                        />
                        <SortHeader
                          label="科目"
                          sortKey="subject"
                          sort={gapSort}
                          onSort={(key) => setGapSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-1.5"
                        />
                        <SortHeader
                          label="学管"
                          sortKey="manager"
                          sort={gapSort}
                          onSort={(key) => setGapSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-1.5 pl-6"
                        />
                        <SortHeader
                          label="剩余课时"
                          sortKey="remaining"
                          sort={gapSort}
                          onSort={(key) => setGapSort((prev) => nextSort(prev, key, 'desc'))}
                          align="right"
                          className="py-1.5"
                        />
                        <SortHeader
                          label="上周课时"
                          sortKey="hours"
                          sort={gapSort}
                          onSort={(key) => setGapSort((prev) => nextSort(prev, key, 'desc'))}
                          align="right"
                          className="py-1.5"
                        />
                        <SortHeader
                          label="判断"
                          sortKey="bucket"
                          sort={gapSort}
                          onSort={(key) => setGapSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-1.5 pl-6"
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {gapRows.slice(0, gapExpanded ? 40 : 5).map((row) => {
                        const meta = GAP_BUCKETS.find((b) => b.key === row.bucket)!;
                        return (
                          <tr key={row.studentId} className="border-t border-slate-100 dark:border-slate-800">
                            <td className="py-1.5 text-slate-700 dark:text-slate-200">
                              {row.studentName}
                              <span className="ml-1 text-[11px] text-slate-500">{row.grade ?? ''}</span>
                              {row.school && (
                                <div className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                                  {row.school}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 text-slate-500 dark:text-slate-400">
                              {row.subjects.join('/') || '—'}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pl-6 text-slate-500 dark:text-slate-400">
                              {row.manager ?? '—'}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {row.remainingHours === null ? '未知' : h(row.remainingHours)}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {h(row.hours)}
                            </td>
                            <td className="py-1.5 pl-6">
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: meta.color }}
                                  aria-hidden
                                />
                                {meta.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {gapRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-500">
                            {plan.gap.length === 0 ? '上周排课的学生本周都排上了' : '没有符合筛选条件的学生'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {gapRows.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setGapExpanded((value) => !value)}
                    className="mt-1.5 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                  >
                    {gapExpanded ? '收起' : '展开全部 ' + Math.min(gapRows.length, 40) + ' 人'}
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-slate-200/80 px-4 py-3 dark:border-slate-700/60">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      结课预警：本周上完课时就没了
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      共 {finishRows.length} 人，其中本周上完归零{' '}
                      {finishRows.filter((r) => r.bucket === 'runout').length} 人
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openFinish}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    明细 / CSV
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={finishKeyword}
                    onChange={(event) => setFinishKeyword(event.target.value)}
                    placeholder="搜学生 / 学管 / 科目"
                    aria-label="筛选结课预警学生"
                    className="min-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  />
                  <select
                    aria-label="按结课预警筛选"
                    value={finishFilter}
                    onChange={(event) => setFinishFilter(event.target.value as 'all' | 'runout' | 'soon')}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="all">全部预警</option>
                    {FINISH_BUCKETS.map((bucket) => (
                      <option key={bucket.key} value={bucket.key}>
                        {bucket.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    筛出 {finishRows.length} / {plan.finish.length} 人 · 点表头排序
                  </span>
                </div>
                <div className={cn('mt-2', finishExpanded ? '' : 'max-h-56 overflow-auto')}>
                  <table className="w-full text-left text-xs">
                    <thead className="text-[11px] text-slate-500 dark:text-slate-400">
                      <tr>
                        <SortHeader
                          label="学生"
                          sortKey="student"
                          sort={finishSort}
                          onSort={(key) => setFinishSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-1.5"
                        />
                        <SortHeader
                          label="科目"
                          sortKey="subject"
                          sort={finishSort}
                          onSort={(key) => setFinishSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-1.5"
                        />
                        <SortHeader
                          label="学管"
                          sortKey="manager"
                          sort={finishSort}
                          onSort={(key) => setFinishSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-1.5 pl-6"
                        />
                        <SortHeader
                          label="剩余课时"
                          sortKey="remaining"
                          sort={finishSort}
                          onSort={(key) => setFinishSort((prev) => nextSort(prev, key, 'desc'))}
                          align="right"
                          className="py-1.5"
                        />
                        <SortHeader
                          label="本周排课"
                          sortKey="hours"
                          sort={finishSort}
                          onSort={(key) => setFinishSort((prev) => nextSort(prev, key, 'desc'))}
                          align="right"
                          className="py-1.5"
                        />
                        <SortHeader
                          label="本周后剩余"
                          sortKey="after"
                          sort={finishSort}
                          onSort={(key) => setFinishSort((prev) => nextSort(prev, key, 'desc'))}
                          align="right"
                          className="py-1.5"
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {finishRows.slice(0, finishExpanded ? 40 : 5).map((row) => {
                        const meta = FINISH_BUCKETS.find((b) => b.key === row.bucket)!;
                        return (
                          <tr key={row.studentId} className="border-t border-slate-100 dark:border-slate-800">
                            <td className="py-1.5 text-slate-700 dark:text-slate-200">
                              <span
                                className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle"
                                style={{ backgroundColor: meta.color }}
                                aria-hidden
                              />
                              {row.studentName}
                              <span className="ml-1 text-[11px] text-slate-500">{row.grade ?? ''}</span>
                              {row.school && (
                                <div className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                                  {row.school}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 text-slate-500 dark:text-slate-400">
                              {row.subjects.join('/') || '—'}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pl-6 text-slate-500 dark:text-slate-400">
                              {row.manager ?? '—'}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {row.remainingHours === null ? '未知' : h(row.remainingHours)}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {h(row.hours)}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {row.afterHours === null ? '未知' : h(row.afterHours)}
                            </td>
                          </tr>
                        );
                      })}
                      {finishRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-500">
                            {plan.finish.length === 0 ? '本周没有课时紧张的学生' : '没有符合筛选条件的学生'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {finishRows.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setFinishExpanded((value) => !value)}
                    className="mt-1.5 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                  >
                    {finishExpanded ? '收起' : '展开全部 ' + Math.min(finishRows.length, 40) + ' 人'}
                  </button>
                )}
              </div>

              <p className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">{plan.note}</p>
            </>
          )}
        </CardBody>
      </Card>
      {drill && <DrillModal drill={drill} onClose={() => setDrill(null)} />}
      {consume && <ConsumeBlock reportId={reportId} consume={consume} />}
    </>
  );
}
