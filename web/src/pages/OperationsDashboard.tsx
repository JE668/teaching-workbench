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
const loadService3SView = () => import('../components/operations/Service3SView');
const loadWeeklyRiskView = () => import('../components/operations/WeeklyRiskView');
const loadManagerLedgerView = () => import('../components/operations/ManagerLedgerView');
const loadBalanceGapView = () => import('../components/operations/BalanceGapView');
const loadFulfillmentMapView = () => import('../components/operations/FulfillmentMapView');
const loadReconciliationCenterView = () => import('../components/operations/ReconciliationCenterView');
const MonthlyView = lazy(loadMonthlyView);
const PlanPanel = lazy(loadPlanPanel);
const ConsumptionView = lazy(loadConsumptionView);
const CapacityForecastPanel = lazy(loadCapacityForecastPanel);
const TeacherCapacityCard = lazy(loadTeacherCapacityCard);
const OperatingRevenueView = lazy(loadOperatingRevenueView);
const Service3SView = lazy(loadService3SView);
const WeeklyRiskView = lazy(loadWeeklyRiskView);
const ManagerLedgerView = lazy(loadManagerLedgerView);
const BalanceGapView = lazy(loadBalanceGapView);
const FulfillmentMapView = lazy(loadFulfillmentMapView);
const ReconciliationCenterView = lazy(loadReconciliationCenterView);

/**
 * 经营看板：经营总览 + 课时消耗 + 营业收入。
 *
 * 与续费看板共用同一份批次（reportId），因为课时消耗与业绩都是按学习中心、按月导出的；
 * 但三块指标回答的是不同问题，所以单独一页、不放进取续费的 tab 里。
 *
 * 经营总览自己按课次月份取数（课次月份与业绩统计月常常不同月），所以它不依赖上面的 overview 预取。
 */

type OpsView = 'business' | 'consumption' | 'revenue' | 'service3s' | 'reconciliation' | 'management';
type ManagementView = 'ledger' | 'balance-gap' | 'weekly' | 'fulfillment';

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
    key: 'revenue',
    label: '收入与回款',
    hint: '财务确认营业收入、实收与优惠构成；财务收入、合同业绩和实际到账是三个口径，分别标注来源',
  },
  { key: 'service3s', label: '教学服务 3S', hint: '课堂反馈 / 个辅方案 / 阶段评估 / 课前备课，每块都能点开看明细' },
  {
    key: 'reconciliation',
    label: '口径对账',
    hint: '同口径自动核对月报与其明细、现金流两条落库路径；跨报表课时差额单列待核实，业绩差额按所选续费批次逐条核销',
  },
  {
    key: 'management',
    label: '学管与排课',
    hint: '先查学管综合台账，再按口径用余额缺口、单科周均调控与逐节履约地图排优先级；三个名单口径不同，不直接相减',
  },
];

const MANAGEMENT_VIEWS: { key: ManagementView; label: string; hint: string }[] = [
  {
    key: 'ledger',
    label: '学管综合台账',
    hint: '学管 → 学生 → 学生×科目三层台账：在册与科目余额、待开课科目、未分配余额、本月课消',
  },
  {
    key: 'balance-gap',
    label: '余额排课缺口',
    hint: '把在册余额与同批次本周、下周排课对齐：在读有余额却两周未排的科次优先跟进，停课与待开课有余额单列',
  },
  {
    key: 'weekly',
    label: '单科周均调控',
    hint: '对照上周单科周均分母与本周、下周排课快照：A 两周都未排（含预排课程明细里最近一次排课周）、B 本周新排未在上周分母、C 连续两周低周均（默认计划小时 < 2h，考勤完整时按已扣费实际小时；两周都是 0 的归 A）、D 周均达标良性对照，可按科组/年级筛选排序，按学管分工赶在周日前核实处理',
  },
  {
    key: 'fulfillment',
    label: '履约地图',
    hint: '按学生×科目×自然周看逐节考勤快照：应上的每一节到了哪一步（待上、待考勤、待学管确认、待扣费、已扣费）；只覆盖已排课次，不等同财务月结',
  },
];
/** 深链只认这几个追欠口径，别让拼错的 scope 把看板筛成空 */
function scopeFromQuery(raw: string | null): 'today' | 'week' | 'lastweek' | 'overdue' | null {
  return raw === 'today' || raw === 'week' || raw === 'lastweek' || raw === 'overdue' ? raw : null;
}

/** 悬停 / 聚焦页签时预取该页签会用到的几个分包。 */
function prefetchOpsView(key: OpsView): void {
  const loaders: Record<OpsView, Array<() => Promise<unknown>>> = {
    business: [loadMonthlyView, loadPlanPanel],
    consumption: [loadConsumptionView, loadCapacityForecastPanel, loadTeacherCapacityCard],
    revenue: [loadOperatingRevenueView],
    service3s: [loadService3SView],
    reconciliation: [loadReconciliationCenterView],
    management: [loadManagerLedgerView, loadBalanceGapView, loadWeeklyRiskView, loadFulfillmentMapView],
  };
  for (const load of loaders[key] ?? []) void load();
}

function prefetchManagementView(key: ManagementView): void {
  const loaders: Record<ManagementView, () => Promise<unknown>> = {
    ledger: loadManagerLedgerView,
    'balance-gap': loadBalanceGapView,
    weekly: loadWeeklyRiskView,
    fulfillment: loadFulfillmentMapView,
  };
  void loaders[key]?.();
}

const LEGACY_MANAGEMENT_VIEWS: Record<string, ManagementView> = {
  ledger: 'ledger',
  'balance-gap': 'balance-gap',
  weekly: 'weekly',
  fulfillment: 'fulfillment',
};

/** 看板锚定月份只接受 YYYY-MM；非法值不写回地址，也不拖累默认月份。 */
function isStatMonth(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** 旧链接把三个学管子视图当成一级页签，这里统一折叠到「学管与排课」并记住子视图。 */
function parseOpsLocation(params: URLSearchParams): { view: OpsView; managementView: ManagementView } {
  const raw = params.get('view');
  const legacy = raw ? LEGACY_MANAGEMENT_VIEWS[raw] : undefined;
  if (legacy) return { view: 'management', managementView: legacy };
  const view = VIEWS.find((item) => item.key === raw)?.key ?? 'business';
  const sub = params.get('sub') as ManagementView | null;
  return { view, managementView: MANAGEMENT_VIEWS.some((item) => item.key === sub) ? sub! : 'ledger' };
}

export default function OperationsDashboard() {
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [reportId, setReportId] = useState<number | null>(null);
  // 视图写进 URL：分享 / 刷新能回到同一个 tab
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // 页签与锚定月份都以 URL 为唯一来源：侧栏同页链接、浏览器前进后退都会让页面跟着变。
  const { view, managementView } = parseOpsLocation(searchParams);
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
    if (next === 'management') params.set('sub', managementView);
    else params.delete('sub');
    if (month) params.set('month', month);
    setSearchParams(params, { replace: true });
  };
  const openManagementView = (next: ManagementView, monthOverride: string | null = focusMonth) => {
    const params = new URLSearchParams(searchParams);
    params.set('view', 'management');
    params.set('sub', next);
    if (isStatMonth(monthOverride)) params.set('month', monthOverride);
    setSearchParams(params, { replace: true });
  };
  /** 总览摘要下钻：把摘要的月份一起带给目标页签；3S 与收入页会按该月取数，不退回默认月份。 */
  const openFromOverview = (target: 'weekly' | 'service3s' | 'revenue' | 'consumption', month?: string) => {
    const anchor = isStatMonth(month) ? month : null;
    if (target === 'weekly') {
      openManagementView('weekly', anchor);
      return;
    }
    navigateView(target, anchor);
  };

  // 旧链接第一次落地后改成可分享的新地址；刷新或转发不再回到旧入口。
  useEffect(() => {
    const raw = searchParams.get('view');
    const legacy = raw ? LEGACY_MANAGEMENT_VIEWS[raw] : undefined;
    if (!legacy) return;
    const params = new URLSearchParams(searchParams);
    params.set('view', 'management');
    params.set('sub', legacy);
    setSearchParams(params, { replace: true });
  }, [searchParams, setSearchParams]);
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
  /** 教学 3S 与学管排课组各自选数据源，不跟业绩批次下拉走。 */
  const batchFree = view === 'service3s' || view === 'management';
  const activeManagement = MANAGEMENT_VIEWS.find((item) => item.key === managementView)!;

  // 换 tab（主 tab 或学管子 tab）都回到页顶；原来只有 pathname 变化才滚顶。
  const previousTabRef = useRef(`${view}:${managementView}`);
  useEffect(() => {
    const tabKey = `${view}:${managementView}`;
    if (previousTabRef.current === tabKey) return;
    previousTabRef.current = tabKey;
    if (window.scrollY > 0) window.scrollTo({ top: 0, left: 0 });
  }, [view, managementView]);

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
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">经营看板</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {current.hint}
            <Link to="/renewal" className="ml-3 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">
              续费分析 →
            </Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 3S 页只读教学平台落库的四块数据，不吃批次，所以那一页不摆批次下拉与 BI 同步 */}
          {!batchFree && (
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
          )}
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

      {!batchFree && reports.length > 0 && !monthReport && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
          <span className="font-medium">{thisMonth} 还没有批次。</span>
          <span>
            现在看的是 {currentReport?.statMonth || '上一次批次'}
            {currentReport?.uploadedAt ? '（' + currentReport.uploadedAt.slice(5, 10) + ' 上传）' : ''}。 到{' '}
            <Link to="/renewal/upload" className="font-medium underline">
              数据同步中心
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
          currentReport && !batchFree ? (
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
          {!batchFree && currentReport?.statMonth && (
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
          {batchFree && <span>3S 与学管排课按各自数据快照时点，不跟随业绩批次</span>}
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
              {reportId !== null ? (
                <PlanPanel reportId={reportId} />
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-500">
                  排课与断档要按批次算：请先到{' '}
                  <Link to="/renewal/upload" className="font-medium text-brand-600 underline">
                    数据同步中心
                  </Link>{' '}
                  同步最新一批 BI 数据
                </div>
              )}
            </div>
          )}

          {view === 'service3s' && (
            <Service3SView
              initialMonth={focusMonth}
              onMonthChange={rememberMonth}
              initialModel={searchParams.get('model')}
              initialScope={scopeFromQuery(searchParams.get('scope'))}
            />
          )}
          {view === 'reconciliation' && (
            <ReconciliationCenterView reportId={reportId} initialMonth={focusMonth} onMonthChange={rememberMonth} />
          )}
          {view === 'management' && (
            <section className="space-y-4" aria-label="学管与排课">
              <DashboardTabs
                items={MANAGEMENT_VIEWS.map((item) => ({ key: item.key, label: item.label }))}
                value={managementView}
                onChange={(next) => openManagementView(next)}
                ariaLabel="学管与排课视图"
                idPrefix="operations-management-view"
                panelId="operations-management-panel"
                variant="pill"
                onIntent={prefetchManagementView}
              />
              <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">{activeManagement.hint}</p>
              <p
                data-testid="management-scope-note"
                className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-5 text-sky-800 dark:border-sky-900/50 dark:bg-sky-900/20 dark:text-sky-200"
              >
                口径提示：余额排课缺口比较「本地在册余额 + 同批次两周排课」；单科周均调控的 A 以「BI
                上周单科周均明细」为分母，C
                优先用逐节考勤已扣费实际小时。履约地图只统计逐节考勤快照中已经安排的课：缺时长不补零，截至基准日未完结不自动判流失，也不等同财务月结。四张表人数不同源于基线、时点与来源不同，不能直接相减；按学管核实后再决定是否排课、停课或催办。
              </p>
              <div
                id="operations-management-panel"
                role="tabpanel"
                aria-labelledby={dashboardTabId('operations-management-view', managementView)}
              >
                {/* 内层 Suspense：切换学管子视图时只替换下面的内容，页签与口径提示保持挂载 */}
                <Suspense fallback={<ViewLoading label={activeManagement.label} />}>
                  {managementView === 'ledger' && <ManagerLedgerView refreshKey={refreshVersion} />}
                  {managementView === 'balance-gap' && <BalanceGapView refreshKey={refreshVersion} />}
                  {managementView === 'weekly' && <WeeklyRiskView refreshKey={refreshVersion} />}
                  {managementView === 'fulfillment' && <FulfillmentMapView refreshKey={refreshVersion} />}
                </Suspense>
              </div>
            </section>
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
              <Link to="/renewal/upload" className="font-medium text-brand-600 underline">
                数据同步中心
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
              <TeacherCapacityCard reportId={reportId} />
            </div>
          )}
          {view === 'revenue' && (
            <OperatingRevenueView
              initialMonth={focusMonth ?? currentReport?.statMonth ?? null}
              onMonthChange={rememberMonth}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}
