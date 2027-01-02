import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { cn } from '../lib/utils';
import type { ReportSummary } from '../lib/renewal';
import { fetchOperationsOverview, type OperationsOverview } from '../lib/operations';
import { scrollToHash } from '../lib/scroll';
import { formatUploadedAt } from '../components/renewal/DashboardHeader';
import { Button } from '../components/ui/Button';
import DashboardTabs, { dashboardTabId } from '../components/ui/DashboardTabs';
import ViewLoading from '../components/ui/ViewLoading';

// 六个一级页签（外加学管与排课的四张子表）各自按需加载：
// 打开经营总览只为「经营总览」这一包付流量，不再首屏把整套看板 JS 都拉下来。
const loadMonthlyView = () => import('../components/operations/MonthlyView');
const loadPlanPanel = () => import('../components/operations/PlanPanel');
const loadConsumptionView = () => import('../components/operations/ConsumptionView');
const loadCapacityForecastPanel = () => import('../components/operations/CapacityForecastPanel');
const loadTeacherCapacityCard = () => import('../components/operations/TeacherCapacityCard');
const loadOperatingRevenueView = () => import('../components/operations/OperatingRevenueView');
const loadGrowthBoard = () => import('../components/operations/GrowthBoard');
const loadCashflowTrendCard = () => import('../components/operations/CashflowTrendCard');
const MonthlyView = lazy(loadMonthlyView);
const PlanPanel = lazy(loadPlanPanel);
const ConsumptionView = lazy(loadConsumptionView);
const CapacityForecastPanel = lazy(loadCapacityForecastPanel);
const TeacherCapacityCard = lazy(loadTeacherCapacityCard);
const OperatingRevenueView = lazy(loadOperatingRevenueView);
const GrowthBoard = lazy(loadGrowthBoard);
const CashflowTrendCard = lazy(loadCashflowTrendCard);

/**
 * 经营看板：经营总览 + 课时消耗 + 营业收入。
 *
 * 与续费看板共用同一份批次（reportId），因为课时消耗与业绩都是按学习中心、按月导出的；
 * 但三块指标回答的是不同问题，所以单独一页、不放进取续费的 tab 里。
 *
 * 经营总览自己按课次月份取数（课次月份与业绩统计月常常不同月），所以它不依赖上面的 overview 预取。
 */

type OpsView = 'business' | 'consumption' | 'teacher' | 'revenue' | 'growth';

/**
 * 当前自然月，格式与批次的 statMonth 一致（YYYY-MM）。
 * 用本地时区：服务端把月份也按 +08:00 算，两边同一天不会跨月。
 */
function currentStatMonth(now = new Date()): string {
  return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

/**
 * 默认选哪个批次：当月优先，其次保住用户手选的那个，最后才退回最新上传。
 * 不按列表第一个取——列表按上传时间倒序，上个月补传一次 Excel 就会把看板悄悄拽回上个月。
 */
function pickReportId(list: ReportSummary[], prefer: number | null): number | null {
  if (list.length === 0) return null;
  if (prefer !== null && list.some((report) => report.reportId === prefer)) return prefer;
  const month = currentStatMonth();
  const hit = list.find((report) => report.statMonth === month);
  if (hit) return hit.reportId;
  return list[0].reportId;
}

const VIEWS: { key: OpsView; label: string; hint: string }[] = [
  { key: 'business', label: '经营总览', hint: '三科组与校区合计的九项月度指标、营收与现金流结构、科次流失' },
  { key: 'consumption', label: '课时与产能', hint: '实际课消、目标预测、教师逐日考勤、带生续科与剩余库存统一在这里看' },
  {
    key: 'teacher',
    label: '教师产能',
    hint: '教师续科率、课耗、带生与剩余库存：沿用续费批次的 BI 教师续科口径，带生下限可调',
  },
  {
    key: 'revenue',
    label: '收入与回款',
    hint: '财务确认营业收入、实收与优惠构成；财务收入、合同业绩和实际到账是三个口径，分别标注来源',
  },
  {
    key: 'growth',
    label: '增长归因',
    hint: '本月业绩（新签 / 续费 / 退费）按部门、产品线、业绩人员与校区拆解，带环比与近 12 月趋势',
  },
];

/** 悬停 / 聚焦页签时预取该页签会用到的几个分包。 */
function prefetchOpsView(key: OpsView): void {
  const loaders: Record<OpsView, Array<() => Promise<unknown>>> = {
    business: [loadMonthlyView, loadPlanPanel, loadCashflowTrendCard],
    consumption: [loadConsumptionView, loadCapacityForecastPanel],
    teacher: [loadTeacherCapacityCard],
    revenue: [loadOperatingRevenueView],
    growth: [loadGrowthBoard],
  };
  for (const load of loaders[key] ?? []) void load();
}

/** 看板锚定月份只接受 YYYY-MM；非法值不写回地址，也不拖累默认月份。 */
function isStatMonth(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/**
 * 旧链接里已经拆出去的两个子视图：学管相关的四个视图搬去「学管看板」，
 * 3S 与口径对账搬去「数据与口径」。返回 { path, view } 便于整页重定向。
 */
const LEGACY_VIEW_REDIRECTS: Record<string, { path: string; view: string }> = {
  ledger: { path: '/manager-dashboard', view: 'ledger' },
  'balance-gap': { path: '/manager-dashboard', view: 'balance-gap' },
  weekly: { path: '/manager-dashboard', view: 'weekly' },
  fulfillment: { path: '/manager-dashboard', view: 'fulfillment' },
  service3s: { path: '/data-governance', view: 'service3s' },
  reconciliation: { path: '/data-governance', view: 'reconciliation' },
};

/** 看板锚定月份只接受 YYYY-MM；非法值不写回地址，也不拖累默认月份。 */
function parseOpsLocation(params: URLSearchParams): OpsView {
  const raw = params.get('view');
  return VIEWS.find((item) => item.key === raw)?.key ?? 'business';
}

export default function OperationsDashboard() {
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [reportId, setReportId] = useState<number | null>(null);
  // 视图写进 URL：分享 / 刷新能回到同一个 tab
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // 页签与锚定月份都以 URL 为唯一来源：侧栏同页链接、浏览器前进后退都会让页面跟着变。
  const view = parseOpsLocation(searchParams);
  /** 跨页签共享的锚定月份；只由用户切月或已加载数据实际月份回写，不从批次名猜。 */
  const monthParam = searchParams.get('month');
  const focusMonth = isStatMonth(monthParam) ? monthParam : null;
  const rememberMonth = useCallback(
    (month: string) => {
      if (!isStatMonth(month)) return;
      setSearchParams(
        (previousParams) => {
          if (previousParams.get('month') === month) return previousParams;
          const params = new URLSearchParams(previousParams);
          params.set('month', month);
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const navigateView = (next: OpsView, monthOverride: string | null = null) => {
    const month = isStatMonth(monthOverride) ? monthOverride : focusMonth;
    if (next === 'consumption' && month) {
      // 进入批次驱动的课时与库存页时，优先把批次切到锚定月份对应的那一份，避免月份条与数据批次各说各话。
      const hit = reports.find((report) => report.statMonth === month);
      if (hit && hit.reportId !== reportId) setReportId(hit.reportId);
    }
    const params = new URLSearchParams(searchParams);
    params.set('view', next);
    params.delete('sub');
    if (month) params.set('month', month);
    setSearchParams(params, { replace: true });
  };
  /** 总览摘要下钻：把摘要的月份一起带给目标页；3S 与收入页会按该月取数，不退回默认月份。 */
  const openFromOverview = (target: 'weekly' | 'service3s' | 'revenue' | 'consumption', month?: string) => {
    const anchor = isStatMonth(month) ? month : null;
    if (target === 'weekly') {
      navigate('/manager-dashboard?view=weekly' + (anchor ? '&month=' + anchor : ''));
      return;
    }
    if (target === 'service3s') {
      navigate('/data-governance?view=service3s' + (anchor ? '&month=' + anchor : ''));
      return;
    }
    navigateView(target, anchor);
  };

  // 旧链接第一次落地后整页跳去新入口；刷新或转发不再回到旧地址。
  useEffect(() => {
    const raw = searchParams.get('view');
    const redirect = raw ? LEGACY_VIEW_REDIRECTS[raw] : undefined;
    if (!redirect) return;
    const params = new URLSearchParams(searchParams);
    params.set('view', redirect.view);
    params.delete('sub');
    navigate(redirect.path + '?' + params.toString(), { replace: true });
  }, [searchParams, navigate]);
  const [data, setData] = useState<OperationsOverview | null>(null);
  /** data 属于哪个批次：切换批次时旧数配新批次标签会读成「这个月的数据变了」 */
  const [dataId, setDataId] = useState<number | null>(null);
  /** 同一个批次来回切 tab 不再重拉；点「同步数据」后批次号变，自然走到新 id */
  const cacheRef = useRef(new Map<number, OperationsOverview>());
  const focusMonthRef = useRef(focusMonth);
  focusMonthRef.current = focusMonth;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 整页刷新：清掉 overview 内存缓存并让当前子视图重新挂载，各自重新取数。 */
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  /** prefer：同步回来的批次 ID；不带就按「当月 → 手选 → 最新」挑 */
  const loadReports = useCallback(async (prefer: number | null = null) => {
    try {
      const res = (await api.get('/renewal/reports')) as { reports?: ReportSummary[] };
      const list = Array.isArray(res.reports) ? res.reports : [];
      setReports(list);
      setReportId((prev) => {
        if (prefer !== null) return pickReportId(list, prefer);
        const anchor = focusMonthRef.current;
        if (anchor) {
          const hit = list.find((report) => report.statMonth === anchor);
          if (hit) return hit.reportId;
        }
        return pickReportId(list, prev);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '报表列表加载失败');
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  /**
   * 从首页待办点过来时带着 #biz-plan / #biz-metrics 这类锚点。
   * 块是数据回来后才画出来的，所以等 data 到了再滚一次，否则停在页头自己往下找。
   */
  const location = useLocation();
  useEffect(() => {
    if (!data || !location.hash) return;
    scrollToHash(location.hash);
  }, [data, location.hash]);

  const load = useCallback(async (id: number) => {
    const cached = cacheRef.current.get(id);
    if (cached) {
      setData(cached);
      setDataId(id);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchOperationsOverview(id);
      cacheRef.current.set(id, next);
      setData(next);
      setDataId(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '经营数据加载失败');
      setData(null);
      setDataId(null);
    } finally {
      setLoading(false);
    }
  }, []);

  /** 只有课时消耗用 overview；营业收入读 BI 财务月度报表，经营总览与 3S 各自走自己的接口 */
  const needsOverview = view === 'consumption';

  useEffect(() => {
    // 经营总览走 /operations/business 自己的接口，不必为它预取 overview
    if (reportId !== null && needsOverview) void load(reportId);
  }, [reportId, needsOverview, load]);

  // 只认当前批次的数据：切换批次时旧数不出现在新标签下
  const shown = dataId === reportId ? data : null;
  const switching = loading && reportId !== null && dataId !== reportId;

  const thisMonth = currentStatMonth();
  const currentReport = reports.find((report) => report.reportId === reportId) ?? null;
  const biSyncedLabel = formatUploadedAt(currentReport?.biSyncedAt);
  const monthReport = reports.find((report) => report.statMonth === thisMonth) ?? null;
  const current = VIEWS.find((item) => item.key === view)!;
  // 换 tab 回到页顶；原来只有 pathname 变化才滚顶。
  const previousTabRef = useRef(view);
  useEffect(() => {
    if (previousTabRef.current === view) return;
    previousTabRef.current = view;
    if (window.scrollY > 0) window.scrollTo({ top: 0, left: 0 });
  }, [view]);

  const refreshAll = async () => {
    if (refreshing) return;
    setRefreshing(true);
    cacheRef.current.clear();
    try {
      // 带上当前批次，刷新不把用户手选的批次跳回锚定月份
      await loadReports(reportId);
      if (needsOverview && reportId !== null) await load(reportId);
    } finally {
      setRefreshing(false);
      setRefreshVersion((version) => version + 1);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight heading-gradient">经营看板</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {current.hint}
            <Link to="/renewal" className="ml-3 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">
              续费分析 →
            </Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {
            <select
              value={reportId ?? ''}
              onChange={(event) => setReportId(Number(event.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
              aria-label="选择报表批次"
            >
              {reports.length === 0 && <option value="">暂无批次</option>}
              {reports.map((report) => (
                <option key={report.reportId} value={report.reportId}>
                  {(report.centerName || report.fileName) + ' · ' + (report.statMonth || '未识别月份')}
                  {report.statMonth === thisMonth ? ' · 当月' : ''}
                </option>
              ))}
            </select>
          }
          {/* 整页刷新：清缓存、重取批次列表与当前视图，换 tab 时也能看到最新快照 */}
          <Button
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void refreshAll()}
            title="重新取报表列表与当前视图的数据"
            aria-label="刷新整页数据"
            icon={<RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} aria-hidden="true" />}
          />
        </div>
      </div>

      {reports.length > 0 && !monthReport && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
          <span className="font-medium">{thisMonth} 还没有批次。</span>
          <span>
            现在看的是 {currentReport?.statMonth || '上一次批次'}
            {currentReport?.uploadedAt ? '（' + currentReport.uploadedAt.slice(5, 10) + ' 上传）' : ''}。 到{' '}
            <Link to="/data-governance?view=sync" className="font-medium underline">
              数据同步
            </Link>{' '}
            登录并同步 {thisMonth} 的 BI 数据。
          </span>
        </div>
      )}

      <DashboardTabs
        items={VIEWS.map((item) => ({ key: item.key, label: item.label }))}
        value={view}
        onChange={(next) => navigateView(next)}
        ariaLabel="经营看板视图"
        idPrefix="operations-view"
        panelId="operations-view-panel"
        onIntent={prefetchOpsView}
        className="border-b border-slate-200 dark:border-slate-800"
        trailing={
          currentReport ? (
            <span className="ml-auto pb-2 text-xs text-slate-500 dark:text-slate-400">
              数据批次：{currentReport.centerName || currentReport.fileName} · {currentReport.statMonth || '未识别月份'}
              {biSyncedLabel ? ` · BI 同步 ${biSyncedLabel}` : ''}
            </span>
          ) : undefined
        }
      />

      <div
        key={refreshVersion}
        id="operations-view-panel"
        role="tabpanel"
        aria-labelledby={dashboardTabId('operations-view', view)}
        className="space-y-4"
      >
        <div
          data-testid="ops-period-context"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] leading-5 text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300"
        >
          <span className="font-semibold text-slate-700 dark:text-slate-200">期间上下文</span>
          {focusMonth ? (
            <span>
              锚定月份 <strong className="tabular-nums text-brand-700 dark:text-brand-300">{focusMonth}</strong>
            </span>
          ) : (
            <span>尚未锚定月份 · 各模块先按自己的默认月份取数</span>
          )}
          {currentReport?.statMonth && (
            <span>
              数据批次 <strong className="tabular-nums">{currentReport.statMonth}</strong>
            </span>
          )}
          {view === 'consumption' &&
            focusMonth &&
            currentReport?.statMonth &&
            focusMonth !== currentReport.statMonth && (
              <span className="text-amber-700 dark:text-amber-300">
                锚定月份与当前批次不同：月度目标按锚定月份，批次库存仍按已选批次展示。
              </span>
            )}
        </div>

        <Suspense fallback={<ViewLoading label={VIEWS.find((item) => item.key === view)?.label} />}>
          {/* 经营总览：月度矩阵走 BI/BOSS 落库的数据，没有批次也能看；排课与断档仍按批次算 */}
          {view === 'business' && (
            <div className="space-y-4">
              <MonthlyView
                reportId={reportId}
                initialMonth={focusMonth}
                onMonthChange={rememberMonth}
                onOpenView={openFromOverview}
                onOpenCashflow={(month) => navigate('/renewal?view=manager&month=' + encodeURIComponent(month))}
              />
              <CashflowTrendCard />
              {reportId !== null ? (
                <PlanPanel reportId={reportId} />
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-500">
                  排课与断档要按批次算：请先到{' '}
                  <Link to="/data-governance?view=sync" className="font-medium text-brand-600 underline">
                    数据同步
                  </Link>{' '}
                  同步最新一批 BI 数据
                </div>
              )}
            </div>
          )}

          {needsOverview && error && (
            <div
              className="rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-900/20"
              role="alert"
            >
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
              {reportId !== null && (
                <button
                  onClick={() => void load(reportId)}
                  className="mt-2 text-xs font-medium text-red-700 underline dark:text-red-300"
                >
                  重试
                </button>
              )}
            </div>
          )}

          {needsOverview && !error && switching && (
            <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400" role="status">
              正在读取 {currentReport?.statMonth || '当前批次'} 的课时与业绩数据…
            </div>
          )}

          {needsOverview && !error && !loading && reports.length === 0 && (
            <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
              还没有可用的批次：请先到{' '}
              <Link to="/data-governance?view=sync" className="font-medium text-brand-600 underline">
                数据同步
              </Link>{' '}
              登录并同步 BI 数据
            </div>
          )}

          {needsOverview && shown && view === 'consumption' && (
            <div className="space-y-4">
              <ConsumptionView
                data={shown.consumption}
                meta={shown.meta}
                live={shown.live}
                preferredMonth={focusMonth ?? shown.meta.statMonth}
              />
              <CapacityForecastPanel
                month={focusMonth ?? shown.meta.statMonth ?? new Date().toISOString().slice(0, 7)}
              />
            </div>
          )}
          {view === 'teacher' && (
            <div className="space-y-4">
              <TeacherCapacityCard reportId={reportId} />
            </div>
          )}
          {view === 'revenue' && (
            <OperatingRevenueView
              initialMonth={focusMonth ?? currentReport?.statMonth ?? null}
              onMonthChange={rememberMonth}
            />
          )}
          {view === 'growth' && <GrowthBoard initialMonth={focusMonth ?? currentReport?.statMonth ?? null} />}
        </Suspense>
      </div>
    </div>
  );
}
