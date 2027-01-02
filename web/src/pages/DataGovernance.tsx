import { Suspense, lazy, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DatabaseZap, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import DashboardTabs from '../components/ui/DashboardTabs';
import ViewLoading from '../components/ui/ViewLoading';
import DataHubPanel from '../components/renewal/DataHubPanel';
import { fetchDataHubStatus } from '../lib/operations';
import type { DataHubStatus } from '../lib/operations';
import type { DateScope } from '../components/operations/TeachingBreakdown';

/** 数据与口径：数据同步、口径对账、教学服务 3S 与数据健康度统一收拢到这一个一级页面。 */
const loadReconciliationCenterView = () => import('../components/operations/ReconciliationCenterView');
const loadService3SView = () => import('../components/operations/Service3SView');
const ReconciliationCenterView = lazy(loadReconciliationCenterView);
const Service3SView = lazy(loadService3SView);

type GovernanceView = 'sync' | 'reconciliation' | 'service3s' | 'health';

const VIEWS: { key: GovernanceView; label: string; hint: string }[] = [
  {
    key: 'sync',
    label: '数据同步',
    hint: 'BI、BOSS 与教学平台统一登录、增量/回填同步，逐类结果与本地数据资产都在这里',
  },
  {
    key: 'reconciliation',
    label: '口径对账',
    hint: '同口径自动核对月报与其明细、现金流两条落库路径；跨报表差额单列待核实',
  },
  {
    key: 'service3s',
    label: '教学服务 3S',
    hint: '课堂反馈 / 个辅方案 / 阶段评估 / 课前备课四块给率与明细',
  },
  {
    key: 'health',
    label: '数据健康度',
    hint: '同步任务耗时、失败率、最近同步时间与缺口项，一屏看数据是否新鲜',
  },
];

const VIEW_KEYS = new Set<string>(VIEWS.map((item) => item.key));
function viewFromQuery(raw: string | null): GovernanceView {
  return raw && VIEW_KEYS.has(raw) ? (raw as GovernanceView) : 'sync';
}

function prefetchView(key: GovernanceView): void {
  if (key === 'reconciliation') void loadReconciliationCenterView();
  if (key === 'service3s') void loadService3SView();
}

function formatStamp(raw: string | null | undefined): string {
  if (!raw) return '—';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function healthTone(ok: boolean): string {
  return ok
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-900/20 dark:text-emerald-200'
    : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200';
}

function currentMonth(): string {
  const now = new Date();
  return String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

function HealthPanel() {
  const [status, setStatus] = useState<DataHubStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchDataHubStatus()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : '数据健康度读取失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  if (loading && !status) return <ViewLoading label="数据健康度" />;
  if (error && !status) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
        {error}
      </div>
    );
  }
  if (!status) return null;

  const inventory = status.inventory;
  const readiness = status.readiness;
  const job = status.job;
  const syncCenter = status.syncCenter;
  const sources = status.sources;
  const activeItems = (inventory?.items ?? []).filter((item) => !item.retired);
  const archivedItems = (inventory?.items ?? []).filter((item) => item.retired);
  const failedItems = activeItems.filter((item) => item.state === 'stale' || item.state === 'empty');
  const totalItems = activeItems.length;
  const readyItems = activeItems.filter((item) => item.state === 'ok').length;
  const metricsOk = readiness ? readiness.metrics.filter((metric) => metric.syncStatus === 'succeeded').length : 0;
  const boardsOk = readiness ? readiness.boards.filter((board) => board.state === 'ready').length : 0;
  const boardsNotReady = readiness ? readiness.boards.length - boardsOk : 0;
  const lastRun = syncCenter?.runs?.[0];

  const cards: Array<{ label: string; value: string; note: string; ok: boolean }> = [
    {
      label: '数据资产',
      value: `${readyItems}/${totalItems}`,
      note: `${failedItems.length} 项过期或为空${archivedItems.length > 0 ? ` · ${archivedItems.length} 项归档` : ''}`,
      ok: failedItems.length === 0,
    },
    {
      label: '指标就绪',
      value: readiness ? `${metricsOk}/${readiness.metrics.length}` : '—',
      note: readiness ? `月份 ${readiness.month}` : '暂无就绪度数据',
      ok: readiness ? metricsOk === readiness.metrics.length : true,
    },
    {
      label: '看板就绪',
      value: readiness ? `${boardsOk}/${readiness.boards.length}` : '—',
      note: readiness ? (boardsNotReady > 0 ? `${boardsNotReady} 个看板有缺口` : '全部就绪') : '暂无就绪度数据',
      ok: readiness ? boardsOk === readiness.boards.length : true,
    },
    {
      label: '最近同步',
      value: job
        ? formatStamp(job.finishedAt ?? job.startedAt)
        : lastRun
          ? formatStamp(lastRun.finishedAt ?? lastRun.startedAt)
          : '—',
      note: job
        ? job.status === 'running'
          ? '旧版全量同步进行中'
          : '旧版全量同步已完成'
        : lastRun
          ? `同步中心：${lastRun.status}`
          : '还没有同步记录',
      ok: job ? job.status !== 'running' : lastRun ? lastRun.status === 'succeeded' : true,
    },
  ];

  return (
    <div className="space-y-4">
      {readiness && readiness.month === currentMonth() && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
          所选月份是当前月（{readiness.month}）：月报类指标通常要到月中下旬才出数，月初 0 行属正常，稍后自动同步即可。
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <div
            key={card.label}
            className={`rounded-2xl border p-5 shadow-soft dark:border-slate-700/60 dark:bg-slate-900/60 ${healthTone(card.ok)}`}
          >
            <p className="text-xs font-medium uppercase tracking-wide opacity-80">{card.label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{card.value}</p>
            <p className="mt-1 text-xs opacity-80">{card.note}</p>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft dark:border-slate-700/60 dark:bg-slate-900/60">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">缺口项</h2>
          <button
            type="button"
            onClick={() => setReload((value) => value + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 重新检查
          </button>
        </div>
        {failedItems.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">所有数据域都已就绪，没有缺失或过期项。</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {failedItems.slice(0, 40).map((item) => (
              <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="font-medium text-slate-700 dark:text-slate-200">{item.label}</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {item.stateLabel}
                  {item.latest ? ` · 最新 ${item.latest}` : ''}
                  {item.note ? ` · ${item.note}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft dark:border-slate-700/60 dark:bg-slate-900/60">
        <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">同步与来源</h2>
        <div className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300">
          <p>生成时间：{formatStamp(status.generatedAt)}</p>
          {lastRun && (
            <p>
              同步中心最近一次：{lastRun.status} · 完成于 {formatStamp(lastRun.finishedAt ?? lastRun.startedAt)}
            </p>
          )}
          {sources && <p>数据来源：BI / BOSS / 教学平台（三源状态以同步中心为准）</p>}
        </div>
      </section>
    </div>
  );
}

export default function DataGovernance() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = viewFromQuery(searchParams.get('view'));
  const active = VIEWS.find((item) => item.key === view) ?? VIEWS[0];
  const [reportId, setReportId] = useState<number | null>(null);
  const [month, setMonth] = useState<string | null>(searchParams.get('month'));
  const initialModel = searchParams.get('model');
  const initialScope = searchParams.get('scope') as DateScope | null;

  const selectView = (next: GovernanceView) => {
    const params = new URLSearchParams(searchParams);
    params.set('view', next);
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ reports?: Array<{ reportId: number; statMonth: string | null; status: string }> }>('/renewal/reports')
      .then((response) => {
        if (cancelled) return;
        const available = (response.reports ?? []).filter(
          (report) => report.status === 'committed' || report.status === 'committed_with_warnings',
        );
        setReportId(available[0]?.reportId ?? null);
      })
      .catch(() => {
        if (!cancelled) setReportId(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6">
      <header className="overflow-hidden rounded-3xl border border-brand-100 bg-gradient-to-br from-brand-50 via-white to-sky-50 p-6 shadow-soft dark:border-brand-900 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm">
            <DatabaseZap className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight heading-gradient">数据与口径</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
              数据同步、口径对账、教学服务 3S
              与数据健康度统一在这里。看板只读已同步结果；哪个平台没登录，就到数据同步页重新授权。
            </p>
          </div>
        </div>
      </header>

      <DashboardTabs
        items={VIEWS.map((item) => ({ key: item.key, label: item.label }))}
        value={view}
        onChange={selectView}
        ariaLabel="数据与口径视图"
        idPrefix="data-governance-view"
        panelId="data-governance-panel"
        variant="pill"
        onIntent={prefetchView}
      />
      <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">{active.hint}</p>

      <div id="data-governance-panel" role="tabpanel" aria-label={active.label}>
        <Suspense fallback={<ViewLoading label={active.label} />}>
          {view === 'sync' && <DataHubPanel />}
          {view === 'reconciliation' && (
            <ReconciliationCenterView reportId={reportId} initialMonth={month} onMonthChange={setMonth} />
          )}
          {view === 'service3s' && (
            <Service3SView
              initialMonth={month}
              onMonthChange={setMonth}
              initialModel={initialModel}
              initialScope={initialScope}
            />
          )}
          {view === 'health' && <HealthPanel />}
        </Suspense>
      </div>
    </div>
  );
}
