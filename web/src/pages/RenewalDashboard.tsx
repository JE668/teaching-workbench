import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Download, RefreshCw, TrendingUp } from 'lucide-react';
import { api } from '../api/client';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Card } from '../components/ui/Card';
// 八个页签的视图各自成包：进了续费看板只下当前视图的代码，切页签再补。
// 三张 BI 大板（续生率 / 续科率 / 合同业绩）长期是首屏最大的那块 JS。
const loadDepositView = () => import('../components/renewal/DepositView');
const loadWindowView = () => import('../components/renewal/WindowView');
const loadActionListView = () => import('../components/renewal/ActionListView');
const loadManagerLedgerView = () => import('../components/renewal/ManagerLedgerView');
const loadPausedStudentsView = () => import('../components/renewal/PausedStudentsView');
const loadBiBoard = () => import('../components/renewal/bi/BiBoard');
const DepositView = lazy(loadDepositView);
const WindowView = lazy(loadWindowView);
const ActionListView = lazy(loadActionListView);
const ManagerLedgerView = lazy(loadManagerLedgerView);
const PausedStudentsView = lazy(loadPausedStudentsView);
const BiBoard = lazy(loadBiBoard);
import DashboardHeader, { type DashboardViewKey } from '../components/renewal/DashboardHeader';
import { dashboardTabId } from '../components/ui/DashboardTabs';
import ViewLoading from '../components/ui/ViewLoading';
import SourceStrip from '../components/renewal/SourceStrip';
import type { KpiFreshness } from '../components/renewal/KpiCard';
import { useAutoRefresh } from '../hooks/useRefresh';
import { ToastProvider, useToastManager } from '../components/Toast';
import type { RefreshEvent } from '../hooks/useRefresh';
import { downloadCsv } from '../lib/exportCsv';
import { cn } from '../lib/utils';
import AIBudgetAlert from '../components/renewal/AIBudgetAlert';
import { fetchBossSyncStatus } from '../lib/renewalBi';
import type { DepositOverview, ReportSummary, RenewalWindowRow, RenewalWindowSource } from '../lib/renewal';

/** 续费看板只保留六个决策入口；旧教师、对账、计划等 Excel 页面已退出此页。 */
type View = DashboardViewKey;
type BiView = 'funnel' | 'subject' | 'manager';
type DataSection = 'deposit' | 'window';

const VIEWS: { key: View; label: string }[] = [
  // 今日行动放第一项：其它板回答「发生了什么」，这一页只回答「今天先打哪几通电话」
  { key: 'action', label: '今日行动' },
  { key: 'funnel', label: '续生率' },
  { key: 'subject', label: '续科率' },
  { key: 'manager', label: '续费合同业绩' },
  { key: 'ledger', label: '学管台账' },
  { key: 'paused', label: '停课复课' },
  { key: 'deposit', label: '预存' },
  { key: 'window', label: '续费窗口' },
];

const viewLabel = (key: View): string => VIEWS.find((item) => item.key === key)?.label ?? key;
/** 悬停 / 聚焦页签时先起下载，点下去通常分包已经到位。 */
function prefetchView(key: View): void {
  const loaders: Record<View, () => Promise<unknown>> = {
    action: loadActionListView,
    funnel: loadBiBoard,
    subject: loadBiBoard,
    manager: loadBiBoard,
    ledger: loadManagerLedgerView,
    paused: loadPausedStudentsView,
    deposit: loadDepositView,
    window: loadWindowView,
  };
  void loaders[key]?.();
}
/** 三块 BI 大板自己取数、自己导 CSV；页头导出只服务预存与续费窗口；今日行动的导出在组件内部。 */
const isBiView = (key: View): key is BiView => key === 'funnel' || key === 'subject' || key === 'manager';
const hidesHeaderExport = (key: View): boolean =>
  isBiView(key) || key === 'action' || key === 'ledger' || key === 'paused';

/** 视图以 URL 为准：侧栏链接、浏览器前进后退、分享链接都会让 tab 跟着变。 */
function viewFromQuery(raw: string | null): View {
  // 旧链接兼容：流失预警已由今日行动承接，产能预测拆回续费合同业绩与经营看板。
  const legacy = raw === 'followup' ? 'action' : raw === 'capacity' ? 'manager' : raw;
  return VIEWS.find((item) => item.key === legacy)?.key ?? 'funnel';
}

function messageOf(error: unknown, label: string): string {
  return error instanceof Error && error.message ? error.message : `${label}加载失败`;
}

function responseRows(response: unknown): RenewalWindowRow[] {
  const rows = (response as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) throw new Error('接口响应缺少 rows 数组');
  return rows as RenewalWindowRow[];
}

/** 旧接口 / 旧夹具可能不回 source；没有可信的 kind 时不展示来源徽标。 */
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

function SectionFailure({ label, message, onRetry }: { label: string; message: string; onRetry: () => void }) {
  return (
    <Card className="p-8 text-center" role="alert">
      <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-amber-500" />
      <h2 className="text-base font-semibold text-slate-700 dark:text-slate-200">{label}加载失败</h2>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{message}</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">空响应与请求失败分开处理；可单独重试本模块</p>
      <Button className="mt-4" variant="outline" onClick={onRetry}>
        重试{label}
      </Button>
    </Card>
  );
}

export default function RenewalDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;

  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [reportId, setReportId] = useState<number | null>(null);
  const [reportsLoaded, setReportsLoaded] = useState(false);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** BI 大板与懒加载视图都靠这个计数重新取数（同步完成 / 点刷新都会自增）。 */
  const [dataVersion, setDataVersion] = useState(0);
  // 视图写在 URL 里并直接由它派生：刷新、分享、侧栏同页链接和浏览器后退都能回到同一个 tab。
  const view = viewFromQuery(searchParams.get('view'));
  /** 从学管台账点过来时带上学管名，停课页按这位学管先筛好。 */
  const pausedManager = view === 'paused' ? searchParams.get('manager') : null;

  const [depositOverview, setDepositOverview] = useState<DepositOverview | null>(null);
  const [windowRows, setWindowRows] = useState<RenewalWindowRow[]>([]);
  const [windowSource, setWindowSource] = useState<RenewalWindowSource | undefined>(undefined);
  const [loadedSections, setLoadedSections] = useState<Set<DataSection>>(new Set());
  const [pendingSections, setPendingSections] = useState<Set<DataSection>>(new Set());
  const [errors, setErrors] = useState<Partial<Record<DataSection, string>>>({});
  const requestRefs = useRef<Record<DataSection, number>>({ deposit: 0, window: 0 });
  const loadedVersionRef = useRef<Partial<Record<DataSection, number>>>({});
  const reportsRequestRef = useRef(0);
  const reportIdRef = useRef<number | null>(null);

  const replaceReportParam = useCallback(
    (id: number | null) => {
      const next = new URLSearchParams(searchParamsRef.current);
      if (id === null) next.delete('reportId');
      else next.set('reportId', String(id));
      setSearchParams(next, { replace: true });
    },
    [setSearchParams],
  );

  const resetReportData = useCallback(() => {
    requestRefs.current.deposit += 1;
    requestRefs.current.window += 1;
    loadedVersionRef.current = {};
    setDepositOverview(null);
    setWindowRows([]);
    setWindowSource(undefined);
    setLoadedSections(new Set());
    setPendingSections(new Set());
    setErrors({});
  }, []);

  const loadReports = useCallback(async (): Promise<number | null> => {
    const requestId = ++reportsRequestRef.current;
    setReportsLoading(true);
    setReportsError(null);
    try {
      const response = (await api.get('/renewal/reports')) as { reports?: unknown };
      if (!Array.isArray(response.reports)) throw new Error('接口响应缺少 reports 数组');
      const available = (response.reports as ReportSummary[]).filter(
        (report) => report.status === 'committed' || report.status === 'committed_with_warnings',
      );
      if (requestId !== reportsRequestRef.current) return reportIdRef.current;
      const requestedRaw = searchParamsRef.current.get('reportId');
      const requestedId = requestedRaw === null ? null : Number(requestedRaw);
      const requestedIsValid =
        requestedId !== null &&
        Number.isInteger(requestedId) &&
        requestedId > 0 &&
        available.some((report) => report.reportId === requestedId);
      // 经营总览的现金流卡按月份跳到本页：没有指定批次时按 statMonth 命中对应批次，不退回最新上传。
      const requestedMonth = searchParamsRef.current.get('month');
      const monthMatch = requestedMonth
        ? (available.find((report) => report.statMonth === requestedMonth)?.reportId ?? null)
        : null;
      const current = reportIdRef.current;
      const selected =
        current !== null && available.some((report) => report.reportId === current)
          ? current
          : requestedIsValid
            ? requestedId
            : (monthMatch ?? available[0]?.reportId ?? null);
      if (selected !== current) resetReportData();
      setReports(available);
      setReportsLoaded(true);
      reportIdRef.current = selected;
      setReportId(selected);
      const resolvedByMonth = requestedRaw === null && monthMatch !== null && selected === monthMatch;
      if (((requestedRaw !== null && !requestedIsValid) || resolvedByMonth) && current === null)
        replaceReportParam(selected);
      return selected;
    } catch (error) {
      if (requestId === reportsRequestRef.current) setReportsError(messageOf(error, '报表列表'));
      return reportIdRef.current;
    } finally {
      if (requestId === reportsRequestRef.current) setReportsLoading(false);
    }
  }, [replaceReportParam, resetReportData]);

  useEffect(() => {
    void loadReports();
    return () => {
      reportsRequestRef.current += 1;
    };
  }, [loadReports]);

  /** 只加载两个页头带导出的明细视图；BI 大板与今日行动各自取数。 */
  const loadSection = useCallback(async (section: DataSection, id: number, version: number) => {
    const requestId = ++requestRefs.current[section];
    setPendingSections((previous) => new Set(previous).add(section));
    setErrors((previous) => {
      const next = { ...previous };
      delete next[section];
      return next;
    });
    const isCurrent = () => requestId === requestRefs.current[section] && reportIdRef.current === id;
    try {
      if (section === 'deposit') {
        const response = await api.get(`/renewal/analytics/deposit-overview?reportId=${id}`);
        if (!isCurrent()) return;
        setDepositOverview((response as { overview?: DepositOverview | null }).overview ?? null);
      } else {
        const response = await api.get(`/renewal/analytics/window?reportId=${id}`);
        if (!isCurrent()) return;
        setWindowRows(responseRows(response));
        setWindowSource(responseWindowSource(response));
      }
      setLoadedSections((previous) => new Set(previous).add(section));
      loadedVersionRef.current[section] = version;
    } catch (error) {
      if (isCurrent()) setErrors((previous) => ({ ...previous, [section]: messageOf(error, viewLabel(section)) }));
    } finally {
      if (requestId === requestRefs.current[section]) {
        setPendingSections((previous) => {
          const next = new Set(previous);
          next.delete(section);
          return next;
        });
      }
    }
  }, []);

  const dataSection: DataSection | null = view === 'deposit' || view === 'window' ? view : null;
  useEffect(() => {
    if (dataSection === null || reportId === null) return;
    if (loadedSections.has(dataSection) && loadedVersionRef.current[dataSection] === dataVersion) return;
    void loadSection(dataSection, reportId, dataVersion);
  }, [dataSection, dataVersion, loadSection, loadedSections, reportId]);

  const selectReport = (id: number) => {
    resetReportData();
    reportIdRef.current = id;
    setReportId(id);
    replaceReportParam(id);
  };

  const selectView = (next: View, manager?: string | null) => {
    const params = new URLSearchParams(searchParamsRef.current);
    params.set('view', next);
    if (next === 'paused' && manager) params.set('manager', manager);
    else params.delete('manager');
    setSearchParams(params, { replace: true });
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await loadReports();
      setDataVersion((version) => version + 1);
    } finally {
      setRefreshing(false);
    }
  };

  // 换 tab 时回到页顶：原来只有路由 pathname 变化才滚顶，同页切 tab 会停在旧滚动位置。
  const previousViewRef = useRef<View>(view);
  useEffect(() => {
    if (previousViewRef.current === view) return;
    previousViewRef.current = view;
    if (window.scrollY > 0) window.scrollTo({ top: 0, left: 0 });
  }, [view]);

  const currentReport = reports.find((report) => report.reportId === reportId);
  const toast = useToastManager();
  useAutoRefresh({
    reportId,
    enabled: !!reportId,
    onRefresh: (event: RefreshEvent) => {
      if (event.type === 'data_changed' || event.type === 'report_updated') {
        toast.refresh('数据已更新', '检测到续费数据变更，正在刷新看板…', { duration: 3000 });
        setDataVersion((version) => version + 1);
        void loadReports();
      } else if (event.type === 'connected') {
        toast.success('实时连接已建立', '将自动接收数据更新推送', { duration: 2000 });
      }
    },
    preferSSE: true,
  });

  // 业绩时刻单独问一次 Boss 状态：reports 列表里只带了 BI 明细的同步时刻。
  const [bossSyncedAt, setBossSyncedAt] = useState<string | null>(null);
  useEffect(() => {
    if (!reportId) {
      setBossSyncedAt(null);
      return;
    }
    let alive = true;
    fetchBossSyncStatus()
      .then((summary) => {
        if (!alive) return;
        const sameBatch = summary.reportId === null || summary.reportId === reportId;
        setBossSyncedAt(summary.status === 'succeeded' && sameBatch ? summary.syncedAt : null);
      })
      .catch(() => {
        if (alive) setBossSyncedAt(null);
      });
    return () => {
      alive = false;
    };
  }, [reportId, dataVersion]);

  // 数据新鲜度：按当前批次的 uploadedAt 计算（1 小时内 live / 1 天内 recent / 更旧 stale）。
  const dataFreshness = useMemo<KpiFreshness>(() => {
    const raw = currentReport?.uploadedAt;
    if (!raw) return 'unknown';
    const iso = raw.includes('T') ? raw : raw.replace(' ', 'T') + '+08:00';
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return 'unknown';
    const diffMin = (Date.now() - t) / 60000;
    if (diffMin < 60) return 'live';
    if (diffMin < 1440) return 'recent';
    return 'stale';
  }, [currentReport]);

  const currentLoaded = dataSection ? loadedSections.has(dataSection) : false;
  const currentPending = dataSection ? pendingSections.has(dataSection) : false;
  const currentError = dataSection ? errors[dataSection] : undefined;
  const retryCurrent = () => {
    const id = reportIdRef.current;
    if (dataSection && id !== null) void loadSection(dataSection, id, dataVersion);
  };

  const exportCurrentView = () => {
    if (!currentReport || !dataSection) return;
    const prefix = `续费-${currentReport.centerName || '学习中心'}-${currentReport.statMonth || '未识别月份'}-${viewLabel(view)}`;
    if (dataSection === 'deposit') {
      downloadCsv(
        prefix,
        [
          { label: '建券员工', value: (raw) => (raw as DepositOverview['rows'][number]).employee },
          { label: '建券时间', value: (raw) => (raw as DepositOverview['rows'][number]).createdAt },
          { label: '金额', value: (raw) => (raw as DepositOverview['rows'][number]).amount },
          { label: '支付状态', value: (raw) => (raw as DepositOverview['rows'][number]).payStatus },
          { label: '使用状态', value: (raw) => (raw as DepositOverview['rows'][number]).useStatus },
          { label: '关联学生', value: (raw) => (raw as DepositOverview['rows'][number]).studentName },
          { label: '学生年级', value: (raw) => (raw as DepositOverview['rows'][number]).grade },
          { label: '意向使用年级', value: (raw) => (raw as DepositOverview['rows'][number]).intendedGrade },
          { label: '关联合同编号', value: (raw) => (raw as DepositOverview['rows'][number]).contractNo },
          { label: '备注', value: (raw) => (raw as DepositOverview['rows'][number]).remark },
        ],
        depositOverview?.rows ?? [],
      );
      return;
    }
    downloadCsv(
      prefix,
      [
        { label: '学生', value: (row) => row.studentName },
        { label: '学生ID', value: (row) => row.studentId },
        { label: '年级', value: (row) => row.grade },
        { label: '在读学校', value: (row) => row.school },
        { label: '科目', value: (row) => row.subject },
        { label: '剩余课时', value: (row) => row.remainingHours },
        { label: '学生状态', value: (row) => row.studentStatus },
        { label: '科目状态', value: (row) => row.subjectStatus },
        { label: '停/结课日期', value: (row) => row.stopDate },
      ],
      windowRows,
    );
  };

  if (reportsLoaded && reports.length === 0 && !reportsError) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">续费分析</h1>
        <Card>
          <EmptyState
            icon={<TrendingUp className="h-7 w-7" />}
            title="还没有这个月的续费数据"
            description="续科率 / 续生率来自 BI，业绩来自 BOSS 个人业绩统计，教学 3S 来自教学平台。在经营看板同步三系统后，这里按月出数。"
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link to="/operations">
                  <Button icon={<RefreshCw className="h-4 w-4" />}>去经营看板同步</Button>
                </Link>
              </div>
            }
          />
        </Card>
      </div>
    );
  }

  const renderDataEmpty = () => (
    <Card>
      <EmptyState
        title={`这个月没有${viewLabel(view)}数据`}
        description="三系统里这个月没有对应的表，或该表本身为空；换一个月份，或在经营看板重新同步后再看。"
        action={
          <Button variant="outline" onClick={retryCurrent}>
            重新加载
          </Button>
        }
      />
    </Card>
  );

  const renderCurrentView = () => {
    if (reportId === null) return null;
    if (isBiView(view))
      return (
        <BiBoard reportId={reportId} view={view} refreshKey={dataVersion} onOpenAction={() => selectView('action')} />
      );
    if (view === 'action') return <ActionListView freshness={dataFreshness} reportId={reportId} />;
    if (view === 'ledger')
      return (
        <ManagerLedgerView
          freshness={dataFreshness}
          reportId={reportId}
          onOpenPaused={(manager) => {
            selectView('paused', manager);
          }}
        />
      );
    if (view === 'paused')
      return <PausedStudentsView freshness={dataFreshness} reportId={reportId} initialManager={pausedManager} />;
    if (!currentLoaded) {
      if (currentError) return <SectionFailure label={viewLabel(view)} message={currentError} onRetry={retryCurrent} />;
      return currentPending ? (
        <p role="status" className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
          正在加载{viewLabel(view)}…
        </p>
      ) : (
        <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">等待报表数据…</div>
      );
    }
    if (view === 'deposit')
      return depositOverview ? <DepositView overview={depositOverview} freshness={dataFreshness} /> : renderDataEmpty();
    if (view === 'window') return <WindowView rows={windowRows} freshness={dataFreshness} source={windowSource} />;
    return null;
  };

  const batchActions = (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={reportId ?? ''}
        onChange={(event) => selectReport(Number(event.target.value))}
        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
        aria-label="选择统计月"
      >
        {reportId === null && <option value="">请选择统计月</option>}
        {reports.map((report) => (
          <option key={report.reportId} value={report.reportId}>
            {(report.statMonth || '未识别月份') + (report.centerName ? ' · ' + report.centerName : '')}
          </option>
        ))}
      </select>
      <Link
        to="/operations"
        className="rounded-lg px-2 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-900/30"
      >
        经营看板 →
      </Link>
      {!hidesHeaderExport(view) && (
        <Button
          variant="outline"
          size="md"
          disabled={!currentLoaded || !currentReport}
          icon={<Download className="h-4 w-4" />}
          onClick={exportCurrentView}
        >
          导出当前视图
        </Button>
      )}
      <Button
        variant="outline"
        size="md"
        disabled={refreshing}
        icon={<RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />}
        onClick={() => void refresh()}
      >
        刷新
      </Button>
    </div>
  );

  return (
    <ToastProvider position="top-right" maxToasts={5}>
      <div className="space-y-4">
        <AIBudgetAlert />
        {reportsError && <SectionFailure label="报表列表" message={reportsError} onRetry={() => void loadReports()} />}
        {reportId === null && !reportsError && (
          <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
            {reportsLoading ? '加载报表列表…' : '还没有可选月份'}
          </div>
        )}
        {reportId !== null && (
          <>
            <DashboardHeader
              view={view}
              onViewChange={selectView}
              labelOf={viewLabel}
              biSyncedAt={currentReport?.biSyncedAt ?? null}
              bossSyncedAt={bossSyncedAt}
              actions={batchActions}
              onIntent={prefetchView}
            />
            <SourceStrip month={currentReport?.statMonth ?? null} refreshKey={dataVersion} />
            {currentError && currentLoaded && (
              <div
                className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-900/30"
                role="alert"
              >
                <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
                  更新失败，当前保留上次成功数据：{currentError}
                </p>
                <Button className="mt-2" size="sm" variant="outline" onClick={retryCurrent}>
                  重试{viewLabel(view)}
                </Button>
              </div>
            )}
            {currentLoaded && currentPending && (
              <p className="text-xs text-slate-500 dark:text-slate-400" role="status">
                正在刷新，当前显示上次成功数据…
              </p>
            )}
            <div id="renewal-view-panel" role="tabpanel" aria-labelledby={dashboardTabId('renewal-view', view)}>
              <Suspense fallback={<ViewLoading label={viewLabel(view)} />}>{renderCurrentView()}</Suspense>
            </div>
          </>
        )}
      </div>
    </ToastProvider>
  );
}
