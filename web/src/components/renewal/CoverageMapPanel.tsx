import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, Loader2, RefreshCw } from 'lucide-react';
import {
  fetchDataCoverageMap,
  type CoverageCell,
  type CoverageRow,
  type DataCoverageMap,
} from '../../lib/dataCoverage';
import { cn, relativeTime } from '../../lib/utils';
import { Button } from '../ui/Button';
import { Card, CardBody, CardHeader } from '../ui/Card';

interface Props {
  /** 数据接入状态刷新后由外层递进，自动重读覆盖地图；读取本身不触发任何同步。 */
  refreshKey?: string;
}

const SPAN: Record<string, string> = { monthly: '月度', week: '周度', day: '逐日' };
const CADENCE_LABEL: Record<string, string> = { month: '月度', week: '周度', day: '逐日' };

function cellTitle(row: CoverageRow, cell: CoverageCell, label: string): string {
  if (cell.state === 'covered') {
    return (
      label +
      '：有记录，' +
      cell.rows.toLocaleString('zh-CN') +
      ' 行' +
      (cell.latestAt ? '，来源最新时间 ' + cell.latestAt : '')
    );
  }
  return label + '：本地没有记录（可能未同步、尚未产生业务或未映射，不等于业务为零）';
}

/** 本地数据覆盖地图：按周期格子看有没有记录；只呈现观察窗口，不用空值推断经营结果。 */
export default function CoverageMapPanel({ refreshKey = '' }: Props) {
  const [map, setMap] = useState<DataCoverageMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [onlyGaps, setOnlyGaps] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchDataCoverageMap()
      .then((next) => {
        if (!active) return;
        setMap(next);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '读取数据覆盖地图失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload, refreshKey]);

  const sections = useMemo(
    () =>
      (map?.sections ?? []).map((section) => ({
        ...section,
        visible: onlyGaps ? section.items.filter((item) => item.missing > 0) : section.items,
      })),
    [map, onlyGaps],
  );
  const totalCells = map ? map.summary.cellsCovered + map.summary.cellsMissing : 0;
  const coveredSnapshots = map ? map.snapshots.filter((item) => item.status === 'covered').length : 0;

  return (
    <Card data-testid="coverage-map-panel">
      <CardHeader
        title="数据覆盖地图"
        description="按周期看本地库哪些期间已有记录、哪些期间还没见到数据。只读展示，不触发同步，也不把无记录当作业务为零。"
        icon={<Database className="h-5 w-5 text-brand-600" />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" aria-pressed={onlyGaps} onClick={() => setOnlyGaps((value) => !value)}>
              {onlyGaps ? '显示全部类别' : '只看有缺口的类别'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={loading}
              onClick={() => setReload((value) => value + 1)}
              icon={<RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />}
            >
              重新读取
            </Button>
          </div>
        }
      />
      <CardBody className="space-y-5">
        {!map && loading && (
          <p role="status" className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取数据覆盖地图…
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <span className="flex-1">
              {error}
              {map ? '；下面仍是上一次读取的结果。' : ''}
            </span>
            {!map && (
              <button type="button" className="font-medium underline" onClick={() => setReload((value) => value + 1)}>
                重新读取
              </button>
            )}
          </div>
        )}
        {map && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                观察基准日{' '}
                <strong data-testid="coverage-asof" className="font-medium text-slate-800 dark:text-slate-100">
                  {map.asOf}
                </strong>{' '}
                · 北京自然日
              </span>
              <span>库里有行只说明已经存下数据；缺格先看同步状态，再判断是否当期没有业务。</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60">
                <p className="text-[11px] text-slate-500">进入地图的周期数据</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                  {map.summary.calendarDatasets}
                  <span className="ml-1 text-xs font-normal text-slate-500">类</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {map.sections
                    .map(
                      (section) =>
                        (SPAN[section.label] ?? CADENCE_LABEL[section.cadence] ?? section.label) +
                        ' ' +
                        section.items.length,
                    )
                    .join(' · ')}
                </p>
              </div>
              <div className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60">
                <p className="text-[11px] text-slate-500">有记录的周期格</p>
                <p
                  data-testid="coverage-cells-covered"
                  className="mt-1 text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300"
                >
                  {map.summary.cellsCovered}
                  <span className="ml-1 text-xs font-normal text-slate-500">/ {totalCells} 格</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">按当前窗口内可见数据行统计</p>
              </div>
              <div className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60">
                <p className="text-[11px] text-slate-500">未见记录的周期格</p>
                <p
                  data-testid="coverage-cells-missing"
                  className="mt-1 text-lg font-semibold tabular-nums text-slate-700 dark:text-slate-200"
                >
                  {map.summary.cellsMissing}
                  <span className="ml-1 text-xs font-normal text-slate-500">格</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  涉及 {map.summary.datasetsWithGaps} 类；本期未结束，空或不齐不等于中断
                </p>
              </div>
              <div className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60">
                <p className="text-[11px] text-slate-500">已有最新快照</p>
                <p
                  data-testid="coverage-snapshots-covered"
                  className="mt-1 text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300"
                >
                  {coveredSnapshots}
                  <span className="ml-1 text-xs font-normal text-slate-500">/ {map.summary.snapshotDatasets} 类</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">只反映最近一次观测，不补历史快照</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 text-[11px] text-slate-500" aria-label="覆盖地图图例">
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-3 w-3 rounded-sm bg-emerald-500/80" />
                有记录（格内是行数，悬停看最新来源时间）
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-3 w-3 rounded-sm border border-dashed border-slate-300 bg-slate-50" />
                本地未见记录
              </span>
              <span>「本账号」仅当前账号；「共享表」为全库口径。</span>
            </div>

            {sections.map((section) => (
              <section key={section.cadence} data-testid={'coverage-section-' + section.cadence} className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-base font-medium text-slate-900 dark:text-white">
                    {section.label}
                    <span className="ml-2 text-[11px] font-normal text-slate-500">{section.hint}</span>
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    {section.visible.length} / {section.items.length} 类
                  </span>
                </div>
                <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-slate-700/60">
                  <table className="min-w-max border-collapse text-xs">
                    <thead className="bg-neutral-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                      <tr>
                        <th className="sticky left-0 z-10 min-w-[245px] max-w-[290px] bg-neutral-50 px-3 py-2 text-left align-bottom font-medium dark:bg-slate-800">
                          数据类别 / 来源
                        </th>
                        {section.periods.map((period) => (
                          <th
                            key={period.period}
                            title={period.start + ' ~ ' + period.end}
                            className={cn(
                              'min-w-[54px] px-1.5 py-2 text-center font-medium',
                              period.current && 'text-brand-700 dark:text-brand-300',
                            )}
                          >
                            <span className="block whitespace-nowrap">{period.label}</span>
                            {period.current && <span className="mt-0.5 block text-[9px] font-normal">本期</span>}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-slate-800">
                      {section.visible.map((item) => (
                        <tr key={item.key} data-testid={'coverage-row-' + item.key}>
                          <th
                            scope="row"
                            className="sticky left-0 z-10 max-w-[290px] bg-white px-3 py-2 text-left font-normal dark:bg-slate-900"
                          >
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-slate-800 dark:text-slate-100">{item.label}</span>
                              <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                {item.source}
                              </span>
                              <span
                                className={cn(
                                  'rounded px-1 py-0.5 text-[9px]',
                                  item.scope === 'account'
                                    ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300'
                                    : 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
                                )}
                              >
                                {item.scope === 'account' ? '本账号' : '共享表'}
                              </span>
                            </span>
                            <span
                              className="mt-0.5 block truncate text-[11px] font-normal text-slate-500"
                              title={item.description}
                            >
                              {item.description}
                            </span>
                          </th>
                          {item.cells.map((cell, index) => {
                            const period = section.periods[index];
                            const label = period
                              ? period.start === period.end
                                ? period.start
                                : period.start + ' ~ ' + period.end
                              : cell.period;
                            return (
                              <td key={cell.period} className="px-1 py-1.5 text-center">
                                <div
                                  data-testid={'coverage-cell-' + item.key + '-' + cell.period}
                                  data-state={cell.state}
                                  title={cellTitle(item, cell, label)}
                                  className={cn(
                                    'mx-auto min-w-[44px] rounded-md px-1 py-1.5 text-[11px] font-medium tabular-nums',
                                    cell.state === 'covered'
                                      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/20'
                                      : 'border border-dashed border-slate-200 bg-slate-50/60 text-slate-300 dark:border-slate-700 dark:bg-slate-800/30 dark:text-slate-600',
                                  )}
                                >
                                  {cell.state === 'covered' ? cell.rows.toLocaleString('zh-CN') : '—'}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                      {section.visible.length === 0 && (
                        <tr>
                          <td colSpan={section.periods.length + 1} className="px-3 py-4 text-center text-slate-500">
                            这个观察窗口内没有符合筛选条件的类别。
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}

            <section data-testid="coverage-snapshots">
              <h4 className="mb-2 text-base font-medium text-slate-900 dark:text-white">
                最新快照{' '}
                <span className="ml-2 text-[11px] font-normal text-slate-500">
                  只显示当前库里的最新观测，不进入上面的周期格子
                </span>
              </h4>
              <div className="grid gap-3 sm:grid-cols-2">
                {map.snapshots.map((item) => (
                  <article
                    key={item.key}
                    data-testid={'coverage-snapshot-' + item.key}
                    className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h5 className="text-xs font-medium text-slate-800 dark:text-slate-100">{item.label}</h5>
                        <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          {item.source}
                        </span>
                        <span
                          className={cn(
                            'rounded px-1 py-0.5 text-[9px]',
                            item.scope === 'account'
                              ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300'
                              : 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
                          )}
                        >
                          {item.scope === 'account' ? '本账号' : '共享表'}
                        </span>
                      </div>
                      <span
                        className={cn(
                          'inline-flex flex-shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px]',
                          item.status === 'covered'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
                        )}
                      >
                        {item.status === 'covered' && <CheckCircle2 className="h-3 w-3" />}
                        {item.status === 'covered' ? '已有快照' : '未见快照'}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{item.description}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                      <div>
                        <dt className="inline text-slate-500">观测行数 </dt>
                        <dd className="inline font-medium tabular-nums text-slate-700 dark:text-slate-200">
                          {item.status === 'covered' ? item.rows.toLocaleString('zh-CN') + ' 行' : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-slate-500">快照日 </dt>
                        <dd className="inline font-medium text-slate-700 dark:text-slate-200">
                          {item.snapshotDate ?? '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-slate-500">数据区间 </dt>
                        <dd className="inline font-medium text-slate-700 dark:text-slate-200">
                          {item.range ? item.range.from + ' ~ ' + item.range.to : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-slate-500">最近获取 </dt>
                        <dd
                          className="inline font-medium text-slate-700 dark:text-slate-200"
                          title={item.fetchedAt ?? undefined}
                        >
                          {item.fetchedAt ? relativeTime(item.fetchedAt) : '—'}
                        </dd>
                      </div>
                    </dl>
                  </article>
                ))}
              </div>
            </section>
            <details className="rounded-xl border border-neutral-200 px-3 py-2 text-[11px] text-slate-500 dark:border-slate-700/60 dark:text-slate-400">
              <summary className="cursor-pointer font-medium text-slate-700 dark:text-slate-200">
                口径与边界 · 怎么读这张图
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {map.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
              <p className="mt-1">
                观察窗口为月度近 12 个月、周度近 8 周（周一到周日）、逐日近 14
                天，均含本期。窗口之外未作判定；如需补齐或重拉，请使用上方同步中心的范围与模式。
              </p>
            </details>
          </>
        )}
      </CardBody>
    </Card>
  );
}
