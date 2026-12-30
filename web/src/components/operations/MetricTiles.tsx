import { useState, type ReactNode } from 'react';
import { Card, CardBody } from '../ui/Card';
import { cn } from '../../lib/utils';
import { describeMetricStatus, formatMetric, type MetricReport } from '../../lib/metrics';
import { DrillModal, type Drill } from './DrillModal';

/**
 * 指标卡片墙：一张报表一张卡，点「明细」看它由哪些行算出来。
 *
 * 经营总览（BI 月报）与教学服务 3S（教学平台四次提取）共用这一个组件 ——
 * 两边数据结构同一套（renewal_metric_fact），只是 source 不同，没必要写两份卡片。
 * 明细怎么取由调用方给（onDrill）：BI 走原始行，教学平台走落库的提取明细。
 */

const TONE_CLASS: Record<'ok' | 'idle' | 'warn' | 'bad', string> = {
  ok: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  idle: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  warn: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  bad: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300',
};

export function MetricTile({
  report,
  onDrill,
  busy,
}: {
  report: MetricReport;
  onDrill?: (report: MetricReport) => void;
  busy?: boolean;
}) {
  const status = describeMetricStatus(report);
  const primary = report.metrics.filter((metric) => metric.primary).slice(0, 3);
  const shown = primary.length > 0 ? primary : report.metrics.slice(0, 3);
  const rest = report.metrics.filter((metric) => !shown.includes(metric));
  const showMissing = report.metrics.length === 0 && report.missing.length > 0;

  return (
    <div className="flex flex-col rounded-xl border border-slate-200 p-3.5 dark:border-slate-700/60">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100" title={report.title}>
            {report.title}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {report.source === 'bi' ? 'BI 月报' : '教学平台提取'}
            {report.rows > 0 ? ' · ' + report.rows + ' 行' : ''}
            {report.fetchedAt ? ' · ' + report.fetchedAt.slice(0, 10) : ''}
          </p>
        </div>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', TONE_CLASS[status.tone])}>
          {status.text}
        </span>
      </div>

      {shown.length > 0 ? (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {shown.map((metric) => (
            <div key={metric.key}>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400" title={metric.label}>
                {metric.label}
              </p>
              <p
                className="mt-0.5 truncate text-sm font-semibold text-slate-800 dark:text-slate-100"
                title={formatMetric(metric.value, metric.unit)}
              >
                {formatMetric(metric.value, metric.unit)}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {report.status === 'pending' ? '还没同步过这张表' : '这个月没有数'}
        </p>
      )}

      {rest.length > 0 && (
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
          {rest.slice(0, 6).map((metric) => (
            <div key={metric.key} className="flex items-baseline justify-between gap-2">
              <dt className="truncate text-[11px] text-slate-500 dark:text-slate-400" title={metric.label}>
                {metric.label}
              </dt>
              <dd className="shrink-0 text-[11px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                {formatMetric(metric.value, metric.unit)}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {report.note && <p className="mt-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{report.note}</p>}
      {showMissing && (
        <p className="mt-1 text-[11px] leading-4 text-amber-600 dark:text-amber-400">
          这张表回的是空（列里有：{report.missing.slice(0, 5).join('、')}）
        </p>
      )}
      {report.metrics.length === 0 && report.status !== 'pending' && report.message && (
        <p
          className="mt-1 line-clamp-3 text-[11px] leading-4 text-slate-500 dark:text-slate-400"
          title={report.message}
        >
          {report.message}
        </p>
      )}

      {onDrill && report.metrics.length > 0 && (
        <button
          type="button"
          onClick={() => onDrill(report)}
          disabled={busy}
          className="mt-2.5 self-start rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:border-slate-700 dark:text-brand-400 dark:hover:bg-brand-900/20"
        >
          {busy ? '明细加载中…' : '看明细 →'}
        </button>
      )}
    </div>
  );
}

export default function MetricTiles({
  title,
  hint,
  reports,
  onDrill,
  footer,
  columnClass,
}: {
  title: string;
  hint?: string;
  reports: MetricReport[];
  onDrill?: (report: MetricReport) => Promise<Drill | null>;
  footer?: ReactNode;
  columnClass?: string;
}) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const open = async (report: MetricReport) => {
    if (!onDrill) return;
    setBusy(report.code);
    setNotice(null);
    try {
      const next = await onDrill(report);
      if (next) setDrill(next);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '明细取不到');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardBody className="p-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pb-3 pt-5">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
            {hint && <p className="mt-0.5 text-xs leading-5 text-slate-500 dark:text-slate-400">{hint}</p>}
          </div>
          {footer}
        </div>
        {notice && (
          <p className="mx-6 mb-2 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-4 text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            {notice}
          </p>
        )}
        {reports.length === 0 ? (
          <p className="px-6 pb-6 text-xs leading-5 text-slate-500 dark:text-slate-400">
            这个月还没有入库的指标：点右上「同步最近 6 个月」从 BI 拉一次，或者先去教学数据提取跑一遍。
          </p>
        ) : (
          <div className={cn('grid gap-3 px-6 pb-5 md:grid-cols-2', columnClass ?? 'xl:grid-cols-4')}>
            {reports.map((report) => (
              <MetricTile
                key={report.code}
                report={report}
                onDrill={onDrill ? (report) => void open(report) : undefined}
                busy={busy === report.code}
              />
            ))}
          </div>
        )}
      </CardBody>
      {drill && <DrillModal drill={drill} onClose={() => setDrill(null)} />}
    </Card>
  );
}
