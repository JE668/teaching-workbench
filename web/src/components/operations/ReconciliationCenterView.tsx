import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, RefreshCw, Scale, CircleHelp } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { InlineEmpty } from '../ui/InlineEmpty';
import { cn } from '../../lib/utils';
import type { RenewalRecon } from '../../lib/renewal';
import ReconciliationView from '../renewal/ReconciliationView';
import {
  fetchPerformanceRecon,
  fetchReconciliationCenter,
  type HourConcept,
  type ReconciliationCenter,
  type ReconciliationCheck,
  type ReconciliationMetric,
  type ReconciliationStatus,
} from '../../lib/reconciliationCenter';

const STATUS_LABEL: Record<ReconciliationStatus, string> = {
  matched: '对得上',
  different: '有差异',
  incomplete: '缺数据',
};
const STATUS_ICON: Record<ReconciliationStatus, typeof CheckCircle2> = {
  matched: CheckCircle2,
  different: AlertTriangle,
  incomplete: CircleHelp,
};
const STATUS_STYLE: Record<ReconciliationStatus, string> = {
  matched: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  different: 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300',
  incomplete: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};

function formatNumber(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
function formatMetric(value: number | null, unit: ReconciliationMetric['unit']): string {
  if (value === null) return '—';
  if (unit === '元') return '¥' + formatNumber(value);
  if (unit === '人') return formatNumber(value) + ' 人';
  if (unit === '科次') return formatNumber(value) + ' 科次';
  return formatNumber(value) + ' h';
}
function formatDelta(value: number | null, unit: ReconciliationMetric['unit']): string {
  if (value === null) return '—';
  if (value === 0) return unit === '元' ? '¥0' : '0';
  const signed = (value > 0 ? '+' : '−') + formatNumber(Math.abs(value));
  return unit === '元'
    ? (value > 0 ? '+¥' : '−¥') + formatNumber(Math.abs(value))
    : signed + (unit === '课时' ? ' h' : '');
}
function formatHours(value: number | null): string {
  return value === null ? '—' : formatNumber(value) + ' h';
}
function formatStamp(raw: string | null): string {
  if (!raw) return '未记录';
  const date = new Date(raw.length === 10 ? raw + 'T00:00:00Z' : raw);
  if (Number.isNaN(date.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return raw.length === 10
    ? raw
    : date.getFullYear() +
        '-' +
        pad(date.getMonth() + 1) +
        '-' +
        pad(date.getDate()) +
        ' ' +
        pad(date.getHours()) +
        ':' +
        pad(date.getMinutes());
}

function StatusBadge({ status, label }: { status: ReconciliationStatus; label?: string }) {
  const Icon = STATUS_ICON[status];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium',
        STATUS_STYLE[status],
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label ?? STATUS_LABEL[status]}
    </span>
  );
}

function SourceSide({ label, source, asOf }: { label: string; source: string; asOf: string | null }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40">
      <p className="text-xs font-medium text-slate-700 dark:text-slate-200">{label}</p>
      <p className="mt-1 break-words text-[11px] text-slate-500 dark:text-slate-400">{source}</p>
      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">截至 {formatStamp(asOf)}</p>
    </div>
  );
}

function CheckCard({ check }: { check: ReconciliationCheck }) {
  return (
    <Card data-testid={'recon-check-' + check.key} className="flex flex-col">
      <CardBody className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">自动核对 · 同口径</p>
            <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">{check.title}</h3>
          </div>
          <StatusBadge status={check.status} />
        </div>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{check.question}</p>
        <p data-testid="recon-summary" className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-100">
          {check.summary}
        </p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
          <SourceSide {...check.left} />
          <SourceSide {...check.right} />
        </div>
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  指标
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  左值
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  右值
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  差额（左−右）
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  判断
                </th>
              </tr>
            </thead>
            <tbody>
              {check.metrics.map((metric) => (
                <tr
                  key={metric.key}
                  data-testid={'recon-metric-' + metric.key}
                  className="border-t border-slate-100 dark:border-slate-800"
                >
                  <th
                    scope="row"
                    className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700 dark:text-slate-200"
                  >
                    {metric.label}
                  </th>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-700 dark:text-slate-200">
                    {formatMetric(metric.left, metric.unit)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-700 dark:text-slate-200">
                    {formatMetric(metric.right, metric.unit)}
                  </td>
                  <td
                    className={cn(
                      'whitespace-nowrap px-3 py-2.5 font-medium tabular-nums',
                      metric.state === 'different'
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-600 dark:text-slate-300',
                    )}
                  >
                    {formatDelta(metric.delta, metric.unit)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <StatusBadge status={metric.state} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-4 space-y-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {check.caveats.map((caveat) => (
            <li key={caveat}>· {caveat}</li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function HourSource({ source }: { source: HourConcept }) {
  return (
    <div
      data-testid={'recon-hour-' + source.key}
      className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-slate-700/80 dark:bg-slate-800/30"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100">{source.label}</h4>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{source.scope}</p>
        </div>
        <p className="shrink-0 text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
          {formatHours(source.value)}
        </p>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{source.definition}</p>
      <dl className="mt-3 grid gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap gap-x-2">
          <dt className="font-medium text-slate-600 dark:text-slate-300">来源</dt>
          <dd className="break-all">{source.source}</dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="font-medium text-slate-600 dark:text-slate-300">日期范围</dt>
          <dd>{source.range ? source.range.from + ' 至 ' + source.range.to : '未就绪'}</dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="font-medium text-slate-600 dark:text-slate-300">数据截至</dt>
          <dd>{formatStamp(source.asOf)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{source.detail}</p>
    </div>
  );
}

export default function ReconciliationCenterView({
  reportId,
  initialMonth = null,
  onMonthChange,
}: {
  /** 当前经营看板选中的续费批次，仅用于找回业绩差额核销，不拿来推断月报月份。 */
  reportId: number | null;
  initialMonth?: string | null;
  onMonthChange?: (month: string) => void;
}) {
  const [data, setData] = useState<ReconciliationCenter | null>(null);
  const [month, setMonth] = useState<string | null>(initialMonth);
  const selectedMonthRef = useRef<string | null>(initialMonth);
  const onMonthChangeRef = useRef(onMonthChange);
  onMonthChangeRef.current = onMonthChange;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const requestSeq = useRef(0);

  const load = useCallback(async (target: string | null) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const next = await fetchReconciliationCenter(target);
      if (seq !== requestSeq.current) return;
      setData(next);
      selectedMonthRef.current = next.month;
      setMonth((previous) => (previous === next.month ? previous : next.month));
      onMonthChangeRef.current?.(next.month);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(err instanceof Error ? err.message : '口径对账读取失败');
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);
  // 入口月份只取一次；之后月选择与手动刷新显式发起请求，父级回写月份不触发重复拉取。
  useEffect(() => {
    void load(selectedMonthRef.current);
    return () => {
      requestSeq.current += 1;
    };
  }, [load, reload]);

  const pickMonth = (next: string) => {
    selectedMonthRef.current = next;
    setMonth(next);
    void load(next);
  };
  const monthOptions = useMemo(() => {
    const values = [...(data?.months ?? [])];
    if (month && !values.includes(month)) values.push(month);
    if (data?.month && !values.includes(data.month)) values.push(data.month);
    return values.sort().reverse();
  }, [data?.months, data?.month, month]);

  const [perfRecon, setPerfRecon] = useState<RenewalRecon | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);
  const [perfError, setPerfError] = useState<string | null>(null);
  const [perfReload, setPerfReload] = useState(0);
  useEffect(() => {
    let active = true;
    setPerfRecon(null);
    setPerfError(null);
    if (reportId === null) {
      setPerfLoading(false);
      return () => {
        active = false;
      };
    }
    setPerfLoading(true);
    void fetchPerformanceRecon(reportId)
      .then((recon) => {
        if (!active) return;
        if (!recon) {
          setPerfError('当前批次没有返回业绩对账数据');
          return;
        }
        setPerfRecon(recon);
      })
      .catch((err) => {
        if (active) setPerfError(err instanceof Error ? err.message : '业绩对账读取失败');
      })
      .finally(() => {
        if (active) setPerfLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reportId, perfReload]);

  if (loading && !data) {
    return (
      <Card data-testid="reconciliation-center">
        <CardBody className="flex items-center gap-2 p-8 text-sm text-slate-500" role="status">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          正在核对已落库月报与快照…
        </CardBody>
      </Card>
    );
  }
  if (!data) {
    return (
      <Card data-testid="reconciliation-center">
        <CardBody className="p-8 text-center">
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
            {error ?? '口径对账读取失败'}
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setReload((value) => value + 1);
            }}
            className="mt-3 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            重新读取口径对账
          </button>
        </CardBody>
      </Card>
    );
  }

  const statusCounts = { matched: 0, different: 0, incomplete: 0 };
  for (const check of data.checks) statusCounts[check.status] += 1;
  const comparison = data.hours.monthlyComparison;

  return (
    <div data-testid="reconciliation-center" aria-busy={loading} className="space-y-5">
      <Card>
        <CardHeader
          icon={<Scale className="h-5 w-5 text-brand-600" aria-hidden="true" />}
          title="口径对账中心"
          description="先核对能还原的等式，再把跨报表差额摆出来等待核实；只读本地快照，不改写来源数据。"
          action={
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <label htmlFor="reconciliation-month" className="text-xs font-medium text-slate-500 dark:text-slate-400">
                对账月份
              </label>
              <select
                id="reconciliation-month"
                aria-label="对账月份"
                value={month ?? data.month}
                disabled={loading}
                onChange={(event) => pickMonth(event.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
              >
                {monthOptions.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="重新读取口径对账"
                title="重新读取口径对账"
                disabled={loading}
                onClick={() => setReload((value) => value + 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
                刷新
              </button>
            </div>
          }
        />
        <CardBody className="px-6 pb-6 pt-0">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium text-slate-700 dark:text-slate-200">对账月份 {data.month}</span>
            <span data-testid="recon-status-counts" className="text-slate-500 dark:text-slate-400">
              {data.checks.length} 项自动核对：{statusCounts.matched} 项对得上 · {statusCounts.different} 项有差异 ·{' '}
              {statusCounts.incomplete} 项缺数据
            </span>
            {loading && <span className="text-xs text-slate-500">正在读取最新快照…</span>}
          </div>
          {error && (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700/60 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <span>读取失败，下方保留上次成功结果：{error}</span>
              <button
                type="button"
                onClick={() => setReload((value) => value + 1)}
                className="font-medium underline underline-offset-2"
              >
                重试
              </button>
            </div>
          )}
          <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            「对得上」只说明当前检查的等式成立，不等于原始业务数据全部正确。先看结论，再按两侧来源与截止时间判断能否互相比对。
          </p>
        </CardBody>
      </Card>

      <section aria-label="自动口径核对" className="grid items-start gap-4 xl:grid-cols-3">
        {data.checks.map((check) => (
          <CheckCard key={check.key} check={check} />
        ))}
      </section>

      <Card data-testid="recon-hours">
        <CardHeader
          icon={<Clock3 className="h-5 w-5 text-brand-600" aria-hidden="true" />}
          title="课时口径观察"
          description="同一月份，不同颗粒与数据截止时间：四个数字各说各的定义，不强行配平。"
        />
        <CardBody className="space-y-4 px-6 pb-6 pt-0">
          <div
            data-testid="recon-hours-comparison"
            data-state={comparison.status}
            className={cn(
              'rounded-xl border p-4',
              comparison.status === 'different'
                ? 'border-amber-200 bg-amber-50/70 dark:border-amber-700/60 dark:bg-amber-500/10'
                : comparison.status === 'matched'
                  ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-700/60 dark:bg-emerald-500/10'
                  : 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40',
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                月报课消 ↔ 教学月报实际课时
              </h3>
              <StatusBadge
                status={comparison.status}
                label={comparison.status === 'different' ? '差额待核实' : undefined}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm tabular-nums text-slate-700 dark:text-slate-200">
              <span>
                个性化月报课消 <strong>{formatHours(comparison.left)}</strong>
              </span>
              <span>
                教学月报实际 <strong>{formatHours(comparison.right)}</strong>
              </span>
              <span>
                左−右{' '}
                <strong>
                  {comparison.delta === null
                    ? '—'
                    : (comparison.delta > 0 ? '+' : comparison.delta < 0 ? '−' : '') +
                      formatNumber(Math.abs(comparison.delta)) +
                      ' h'}
                </strong>
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{comparison.message}</p>
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-2">
            {data.hours.sources.map((source) => (
              <HourSource key={source.key} source={source} />
            ))}
          </div>
        </CardBody>
      </Card>

      <section aria-label="业绩差额核销" data-testid="reconciliation-performance" className="space-y-2">
        <div className="px-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">续费业绩对账与差额核销</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            这里的业绩差额与核销跟随上方所选续费批次{reportId !== null ? ' #' + reportId : ''}；自动核对按对账月份{' '}
            {data.month} 读取月报与快照。两者范围不同，各自保留口径与备注，不互相覆盖。
          </p>
        </div>
        {reportId === null && !perfLoading && (
          <Card className="p-5">
            <InlineEmpty
              title="还没有可用的续费批次"
              hint="上传或选择批次后可核对业绩差额，并登记已解释 / 待确认备注。"
            />
          </Card>
        )}
        {reportId !== null && perfLoading && (
          <Card>
            <CardBody role="status" className="flex items-center gap-2 p-6 text-sm text-slate-500">
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
              正在读取续费业绩对账…
            </CardBody>
          </Card>
        )}
        {reportId !== null && !perfLoading && perfError && (
          <Card>
            <CardBody className="p-6 text-center">
              <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
                {perfError}
              </p>
              <button
                type="button"
                onClick={() => setPerfReload((value) => value + 1)}
                className="mt-3 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                重新读取业绩对账
              </button>
            </CardBody>
          </Card>
        )}
        {reportId !== null && !perfLoading && !perfError && perfRecon && (
          <ReconciliationView key={perfRecon.reportId} recon={perfRecon} onUpdated={setPerfRecon} />
        )}
      </section>

      <Card>
        <CardBody className="p-5">
          <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">使用边界</h3>
          <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {data.notes.map((note) => (
              <li key={note}>· {note}</li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] text-slate-500">
            结果生成于 {formatStamp(data.generatedAt)} · 只读检查，不写入任何账本或同步游标。
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
