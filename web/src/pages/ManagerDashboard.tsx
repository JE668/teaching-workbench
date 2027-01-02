import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Users } from 'lucide-react';
import { api } from '../api/client';
import DashboardTabs from '../components/ui/DashboardTabs';
import ViewLoading from '../components/ui/ViewLoading';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Button } from '../components/ui/Button';
import { cn } from '../lib/utils';
import type { ReportSummary, RenewalWindowRow, RenewalWindowSource } from '../lib/renewal';

/** 学管看板：把原来散在续费分析与经营看板里的学管执行内容集中到一个入口。 */
const loadManagerLedgerView = () => import('../components/operations/ManagerLedgerView');
const loadWeeklyRiskView = () => import('../components/operations/WeeklyRiskView');
const loadBalanceGapView = () => import('../components/operations/BalanceGapView');
const loadFulfillmentMapView = () => import('../components/operations/FulfillmentMapView');
const loadPausedStudentsView = () => import('../components/renewal/PausedStudentsView');
const loadWindowView = () => import('../components/renewal/WindowView');
const loadChurnRadarPanel = () => import('../components/renewal/bi/ChurnRadarPanel');
const loadRenewalLedgerView = () => import('../components/renewal/ManagerLedgerView');
const ManagerLedgerView = lazy(loadManagerLedgerView);
const WeeklyRiskView = lazy(loadWeeklyRiskView);
const BalanceGapView = lazy(loadBalanceGapView);
const FulfillmentMapView = lazy(loadFulfillmentMapView);
const PausedStudentsView = lazy(loadPausedStudentsView);
const WindowView = lazy(loadWindowView);
const ChurnRadarPanel = lazy(loadChurnRadarPanel);
const RenewalLedgerView = lazy(loadRenewalLedgerView);

type ManagerView = 'ledger' | 'weekly' | 'balance-gap' | 'fulfillment' | 'paused' | 'window' | 'radar';

const VIEWS: { key: ManagerView; label: string; hint: string }[] = [
  {
    key: 'ledger',
    label: '学管综合台账',
    hint: '学管 → 学生 → 学生×科目三层台账：在册与科目余额、待开课科目、未分配余额、本月课消',
  },
  {
    key: 'weekly',
    label: '单科周均调控',
    hint: '对照上周单科周均分母与本周、下周排课快照，按 A/B/C/D 四档标记，按学管分工赶在周日前核实处理',
  },
  {
    key: 'balance-gap',
    label: '余额排课缺口',
    hint: '把在册余额与同批次本周、下周排课对齐：在读有余额却两周未排的科次优先跟进',
  },
  {
    key: 'fulfillment',
    label: '履约地图',
    hint: '按学生×科目×自然周看逐节考勤快照：应上的每一节到了哪一步，只覆盖已排课次',
  },
  {
    key: 'paused',
    label: '停课复课',
    hint: '停课科目清单：停多久、还压着多少课时、近两周还排不排课，来自 BI 余额快照',
  },
  {
    key: 'window',
    label: '续费窗口',
    hint: '学生×科目的剩余课时，按窗口排序，来自 BI；学管视角看临期与高危名单',
  },
  {
    key: 'radar',
    label: '续费风险雷达',
    hint: '学生×科目的沉默风险、低效预警与待核实，来自续费批次；可按学管筛选并打开学生档案',
  },
];

const VIEW_KEYS = new Set<string>(VIEWS.map((item) => item.key));
function viewFromQuery(raw: string | null): ManagerView {
  if (raw === 'manager') return 'ledger';
  return raw && VIEW_KEYS.has(raw) ? (raw as ManagerView) : 'ledger';
}

function prefetchView(key: ManagerView): void {
  const loaders: Record<ManagerView, () => Promise<unknown>> = {
    ledger: loadManagerLedgerView,
    weekly: loadWeeklyRiskView,
    'balance-gap': loadBalanceGapView,
    fulfillment: loadFulfillmentMapView,
    paused: loadPausedStudentsView,
    window: loadWindowView,
    radar: loadChurnRadarPanel,
  };
  void loaders[key]?.();
}

function responseRows(response: unknown): RenewalWindowRow[] {
  const rows = (response as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) throw new Error('接口响应缺少 rows 数组');
  return rows as RenewalWindowRow[];
}

function responseWindowSource(response: unknown): RenewalWindowSource | undefined {
  const raw = (response as { source?: unknown } | null)?.source;
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as { kind?: unknown; snapshotDate?: unknown; fetchedAt?: unknown };
  if (source.kind !== 'bi' && source.kind !== 'none') return undefined;
  return {
    kind: source.kind,
    snapshotDate: typeof source.snapshotDate === 'string' ? source.snapshotDate : null,
    fetchedAt: typeof source.fetchedAt === 'string' ? source.fetchedAt : null,
  };
}

export default function ManagerDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = viewFromQuery(searchParams.get('view'));
  const active = VIEWS.find((item) => item.key === view) ?? VIEWS[0];

  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [reportId, setReportId] = useState<number | null>(null);
  const [windowRows, setWindowRows] = useState<RenewalWindowRow[]>([]);
  const [windowSource, setWindowSource] = useState<RenewalWindowSource | undefined>(undefined);
  const [windowLoading, setWindowLoading] = useState(false);
  const [windowError, setWindowError] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [ledgerMode, setLedgerMode] = useState<'triple' | 'renewal'>('triple');
  const reportIdRef = useRef<number | null>(null);
  reportIdRef.current = reportId;

  const selectView = (next: ManagerView) => {
    const params = new URLSearchParams(searchParams);
    params.set('view', next);
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ reports?: ReportSummary[] }>('/renewal/reports')
      .then((response) => {
        if (cancelled) return;
        const available = (response.reports ?? []).filter(
          (report) => report.status === 'committed' || report.status === 'committed_with_warnings',
        );
        setReports(available);
        const requestedRaw = searchParams.get('reportId');
        const requested = requestedRaw === null ? null : Number(requestedRaw);
        const valid = requested !== null && available.some((report) => report.reportId === requested);
        const current = reportIdRef.current;
        const currentValid = current !== null && available.some((report) => report.reportId === current);
        setReportId(valid ? requested : currentValid ? current : (available[0]?.reportId ?? null));
      })
      .catch(() => {
        if (!cancelled) setReports([]);
      });
    return () => {
      cancelled = true;
    };
    // searchParams 只在挂载时读取一次，避免 reportId 变化触发重取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (view !== 'window' || reportId === null) return;
    let cancelled = false;
    setWindowLoading(true);
    setWindowError(null);
    api
      .get(`/renewal/analytics/window?reportId=${reportId}`)
      .then((response) => {
        if (cancelled) return;
        setWindowRows(responseRows(response));
        setWindowSource(responseWindowSource(response));
      })
      .catch((error: unknown) => {
        if (!cancelled) setWindowError(error instanceof Error ? error.message : '续费窗口读取失败');
      })
      .finally(() => {
        if (!cancelled) setWindowLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, reportId, refreshVersion]);

  const reportOptions = useMemo(
    () =>
      reports.map((report) => ({
        reportId: report.reportId,
        label: report.statMonth ? `${report.statMonth} 批次` : `批次 ${report.reportId}`,
      })),
    [reports],
  );

  const needsReport = view === 'window' || view === 'paused' || view === 'radar';

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6">
      <header className="overflow-hidden rounded-3xl border border-brand-100 bg-gradient-to-br from-brand-50 via-white to-violet-50 p-6 shadow-soft dark:border-brand-900 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm">
              <Users className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight heading-gradient">学管看板</h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
                学管执行视角：台账、单科周均、余额缺口、履约、停课与续费窗口。四张表人数不同源于基线、时点与来源不同，不能直接相减，按学管核实后再决定排课或催办。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {needsReport && reportOptions.length > 0 && (
              <select
                value={reportId ?? ''}
                onChange={(event) => setReportId(Number(event.target.value) || null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
                aria-label="数据批次"
              >
                {reportOptions.map((option) => (
                  <option key={option.reportId} value={option.reportId}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
            <Button variant="outline" size="sm" onClick={() => setRefreshVersion((version) => version + 1)}>
              刷新
            </Button>
          </div>
        </div>
      </header>

      <DashboardTabs
        items={VIEWS.map((item) => ({ key: item.key, label: item.label }))}
        value={view}
        onChange={selectView}
        ariaLabel="学管看板视图"
        idPrefix="manager-dashboard-view"
        panelId="manager-dashboard-panel"
        variant="pill"
        onIntent={prefetchView}
      />
      <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">{active.hint}</p>
      {view === 'ledger' && (
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-700/60 dark:bg-slate-900"
            role="group"
            aria-label="台账口径"
          >
            {(
              [
                {
                  key: 'triple',
                  label: '三层台账',
                  title: '学管 → 学生 → 学生×科目：在册与科目余额、待开课科目、未分配余额、本月课消',
                },
                {
                  key: 'renewal',
                  label: '续费汇总台账',
                  title: '按学管汇总的在册学生、剩余课时、续生率、未支付待收与续费业绩',
                },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                title={item.title}
                aria-pressed={ledgerMode === item.key}
                onClick={() => setLedgerMode(item.key)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                  ledgerMode === item.key
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {ledgerMode === 'triple'
              ? '本地口径汇总：学管 → 学生 → 学生×科目，点学生可展开科目明细'
              : '续费批次口径：按学管汇总续生率、剩余课时、未支付待收与续费业绩，可点学管展开学生'}
          </span>
        </div>
      )}

      <div id="manager-dashboard-panel" role="tabpanel" aria-label={active.label}>
        <Suspense fallback={<ViewLoading label={active.label} />}>
          {view === 'ledger' && ledgerMode === 'triple' && <ManagerLedgerView refreshKey={refreshVersion} />}
          {view === 'ledger' &&
            ledgerMode === 'renewal' &&
            (reportId === null ? (
              <Card>
                <EmptyState title="还没有续费数据批次" description="请先到「数据与口径 → 数据同步」同步 BI 数据。" />
              </Card>
            ) : (
              <RenewalLedgerView reportId={reportId} />
            ))}
          {view === 'weekly' && <WeeklyRiskView refreshKey={refreshVersion} />}
          {view === 'balance-gap' && <BalanceGapView refreshKey={refreshVersion} />}
          {view === 'fulfillment' && <FulfillmentMapView refreshKey={refreshVersion} />}
          {view === 'paused' &&
            (reportId === null ? (
              <Card>
                <EmptyState title="还没有续费数据批次" description="请先到「数据与口径 → 数据同步」同步 BI 数据。" />
              </Card>
            ) : (
              <PausedStudentsView reportId={reportId} freshness={undefined} initialManager={null} />
            ))}
          {view === 'window' &&
            (reportId === null ? (
              <Card>
                <EmptyState title="还没有续费数据批次" description="请先到「数据与口径 → 数据同步」同步 BI 数据。" />
              </Card>
            ) : windowLoading ? (
              <ViewLoading label="续费窗口" />
            ) : windowError ? (
              <Card>
                <EmptyState title="续费窗口没读出来" description={windowError} />
              </Card>
            ) : (
              <WindowView rows={windowRows} freshness={undefined} source={windowSource} />
            ))}
          {view === 'radar' &&
            (reportId === null ? (
              <Card>
                <EmptyState title="还没有续费数据批次" description="请先到「数据与口径 → 数据同步」同步 BI 数据。" />
              </Card>
            ) : (
              <ChurnRadarPanel reportId={reportId} />
            ))}
        </Suspense>
      </div>
    </div>
  );
}

export type { ManagerView };
