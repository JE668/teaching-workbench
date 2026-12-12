import { useCallback, useEffect, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { cn } from '../../lib/utils';
import {
  describeMetricStatus,
  fetchMetricBoard,
  fetchTeachingBatches,
  formatMetric,
  syncMetrics,
  type MetricBoard,
  type MetricGroup,
  type MetricReport,
  type TeachingBatch,
} from '../../lib/metrics';

/**
 * 教学服务 3S。
 *
 * 三个 S 是这家机构自己看经营的角度，页面按它分组：
 *  S1 学科运营 —— 排得满不满（饱和度、单科/单位周平均）
 *  S2 服务过程 —— 服务跟不跟得上（反馈、辅导计划、评价、备课）
 *  S3 学业成果 —— 续不续、钱收不收得回（续结比、激停比、营收、现金流）
 *
 * 两张数据源：BI 的月报（靠「同步」拉）与教学平台的四次提取（提取跑完自动入库）。
 * 两边都存成同一种「指标事实」，所以同一页、同一个月能并排看。
 */

const TONE_CLASS: Record<'ok' | 'idle' | 'warn' | 'bad', string> = {
  ok: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  idle: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  warn: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  bad: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300',
};

const MODEL_LABEL: Record<string, string> = {
  feedback: '课堂反馈',
  tutorplan: '个辅方案',
  evaluate_analysis: '阶段评估',
  prepare: '课前备课',
};

const DEPT_LABEL: Record<string, string> = { all: '全科组', math: '数学组', science: '理综组', arts: '文科组' };

function ReportTile({ report }: { report: MetricReport }) {
  const status = describeMetricStatus(report);
  const primary = report.metrics.filter(metric => metric.primary).slice(0, 3);
  const rest = report.metrics.filter(metric => !primary.includes(metric));
  const showMissing = report.metrics.length === 0 && report.missing.length > 0;

  return (
    <div className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-700/60">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100" title={report.title}>
            {report.title}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
            {report.source === 'bi' ? 'BI 月报' : '教学平台提取'}
            {report.rows > 0 ? ' · ' + report.rows + ' 行' : ''}
            {report.fetchedAt ? ' · ' + report.fetchedAt.slice(5, 10) + ' 同步' : ''}
          </p>
        </div>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium', TONE_CLASS[status.tone])}>
          {status.text}
        </span>
      </div>

      {primary.length > 0 ? (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {primary.map(metric => (
            <div key={metric.key}>
              <p className="truncate text-[11px] text-slate-400 dark:text-slate-500" title={metric.label}>{metric.label}</p>
              <p className="mt-0.5 truncate text-sm font-semibold text-slate-800 dark:text-slate-100" title={formatMetric(metric.value, metric.unit)}>
                {formatMetric(metric.value, metric.unit)}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs text-slate-400 dark:text-slate-500">
          {report.status === 'pending' ? '还没同步过这张表' : '这个月没有数'}
        </p>
      )}

      {rest.length > 0 && (
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
          {rest.slice(0, 8).map(metric => (
            <div key={metric.key} className="flex items-baseline justify-between gap-2">
              <dt className="truncate text-[11px] text-slate-400 dark:text-slate-500" title={metric.label}>{metric.label}</dt>
              <dd className="shrink-0 text-[11px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                {formatMetric(metric.value, metric.unit)}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {report.note && (
        <p className="mt-2 text-[11px] leading-4 text-slate-400 dark:text-slate-500">{report.note}</p>
      )}
      {showMissing && (
        <p className="mt-1 text-[11px] leading-4 text-amber-600 dark:text-amber-400">
          这张表回的是空（列里有：{report.missing.slice(0, 5).join('、')}）
        </p>
      )}
      {report.metrics.length === 0 && report.status !== 'pending' && report.message && (
        <p className="mt-1 line-clamp-3 text-[11px] leading-4 text-slate-400 dark:text-slate-500" title={report.message}>
          {report.message}
        </p>
      )}
    </div>
  );
}

function GroupSection({ group }: { group: MetricGroup }) {
  const ready = group.reports.filter(report => report.metrics.length > 0).length;
  return (
    <Card>
      <CardBody className="p-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pb-3 pt-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              {group.label}
              <span className="ml-2 text-[11px] font-normal uppercase tracking-wide text-slate-400">{group.title}</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{group.hint}</p>
          </div>
          <span className="text-[11px] text-slate-400 dark:text-slate-500">{ready} / {group.reports.length} 张有数</span>
        </div>
        <div className="grid gap-3 px-6 pb-5 md:grid-cols-2 xl:grid-cols-3">
          {group.reports.map(report => <ReportTile key={report.code} report={report} />)}
        </div>
      </CardBody>
    </Card>
  );
}

export default function Service3SView() {
  const [board, setBoard] = useState<MetricBoard | null>(null);
  const [batches, setBatches] = useState<TeachingBatch[]>([]);
  const [month, setMonth] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (target: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchMetricBoard(target);
      setBoard(next);
      setMonth(next.month);
    } catch (err) {
      setError(err instanceof Error ? err.message : '3S 指标读取失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(null); }, [load]);

  useEffect(() => {
    let alive = true;
    fetchTeachingBatches()
      .then(next => { if (alive) setBatches(next); })
      .catch(() => { if (alive) setBatches([]); });
    return () => { alive = false; };
  }, []);

  const sync = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const result = await syncMetrics(6);
      const list = result.results ?? [];
      const ok = list.filter(item => item.status === 'succeeded').length;
      const empty = list.filter(item => item.status === 'empty').length;
      const failed = list.filter(item => item.status === 'failed').length;
      setNotice(
        '同步完成：' + ok + ' 张拿到数' +
        (empty > 0 ? '，' + empty + ' 张空' : '') +
        (failed > 0 ? '，' + failed + ' 张失败（看卡片里的原话）' : ''),
      );
      await load(month);
    } catch (err) {
      setError(err instanceof Error ? err.message : '3S 指标同步失败');
    } finally {
      setSyncing(false);
    }
  };

  const months = board?.months ?? [];
  const coverage = board?.coverage;

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">教学服务 3S</h2>
              <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
                按月看三件事：课排得满不满、服务跟不跟得上、续不续得下去。
                {coverage ? ' 现在 ' + coverage.ready + ' / ' + coverage.total + ' 张表有数。' : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={month ?? ''}
                onChange={event => { setMonth(event.target.value); void load(event.target.value); }}
                aria-label="选择指标月份"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
              >
                {months.length === 0 && <option value="">还没有数据</option>}
                {months.map(item => <option key={item} value={item}>{item}</option>)}
              </select>
              <button
                type="button"
                onClick={() => void sync()}
                disabled={syncing}
                className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {syncing ? '同步中…' : '同步最近 6 个月'}
              </button>
            </div>
          </div>
          <p className="mt-2 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
            同步走 BI 的月报（营收、现金流、饱和度、单科/单位周平均、续结比、激停比），一张一张按月落库；
            教学平台的四张表在教学数据提取跑完时自动入库，不用在这里点。
          </p>
        </CardBody>
      </Card>

      {error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200" role="alert">
          {error}
        </div>
      )}
      {notice && !error && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs leading-5 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-900/20 dark:text-emerald-200" role="status">
          {notice}
        </div>
      )}

      {loading && !board && (
        <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500" role="status">正在读取 3S 指标…</div>
      )}

      {!loading && board && months.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center dark:border-slate-700">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">还没有任何 3S 指标</p>
          <p className="mx-auto mt-1 max-w-xl text-xs leading-5 text-slate-400 dark:text-slate-500">
            点右上「同步最近 6 个月」把 BI 的月报拉下来；教学平台那四张表则去「教学数据提取」跑一次（跑完自动入库）。
          </p>
        </div>
      )}

      {board && months.length > 0 && board.groups.map(group => <GroupSection key={group.key} group={group} />)}

      {batches.length > 0 && (
        <Card>
          <CardBody className="p-0">
            <div className="px-6 pb-2 pt-5">
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">教学数据入库记录</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                每次在教学数据提取点「开始提取」，全量行都会落库（不只是页面那 7 列预览），再按月汇成上面的指标。
              </p>
            </div>
            <div className="overflow-x-auto px-6 pb-5">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 dark:text-slate-500">
                    <th className="py-1.5 pr-4 font-medium">模块</th>
                    <th className="py-1.5 pr-4 font-medium">科组</th>
                    <th className="py-1.5 pr-4 font-medium">区间</th>
                    <th className="py-1.5 pr-4 font-medium">行数</th>
                    <th className="py-1.5 font-medium">入库时间</th>
                  </tr>
                </thead>
                <tbody className="text-slate-600 dark:text-slate-300">
                  {batches.map(batch => (
                    <tr key={batch.batchId} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 pr-4">{MODEL_LABEL[batch.modelType] ?? batch.modelType}</td>
                      <td className="py-1.5 pr-4">{DEPT_LABEL[batch.dept] ?? batch.dept}</td>
                      <td className="py-1.5 pr-4 tabular-nums">
                        {batch.startDate && batch.endDate ? batch.startDate + ' ~ ' + batch.endDate : '—'}
                      </td>
                      <td className="py-1.5 pr-4 tabular-nums">{batch.rows}</td>
                      <td className="py-1.5 tabular-nums">{batch.createdAt.replace('T', ' ').slice(0, 16)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
