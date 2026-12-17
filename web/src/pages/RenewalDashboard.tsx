import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Download, RefreshCw, TrendingUp, Upload } from 'lucide-react';
import { api } from '../api/client';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Card } from '../components/ui/Card';
import TeacherViewEnhanced from '../components/renewal/TeacherViewEnhanced';
import GroupViewEnhanced from '../components/renewal/GroupViewEnhanced';
import RiskViewEnhanced from '../components/renewal/RiskViewEnhanced';
import DepositView from '../components/renewal/DepositView';
import PanoramaView from '../components/renewal/PanoramaView';
import WindowView from '../components/renewal/WindowView';
import ActionListView from '../components/renewal/ActionListView';
import ReconciliationView from '../components/renewal/ReconciliationView';
import PlanVsActualView from '../components/renewal/PlanVsActualView';
import BiBoard from '../components/renewal/bi/BiBoard';
import InsightBoard from '../components/renewal/bi/InsightBoard';
import BiSyncButton from '../components/renewal/BiSyncButton';
import DashboardHeader, { type DashboardViewKey } from '../components/renewal/DashboardHeader';
import SourceStrip from '../components/renewal/SourceStrip';
import type { KpiFreshness } from '../components/renewal/KpiCard';
import RenewalOverviewKpis from '../components/renewal/RenewalOverviewKpis';
import { useAutoRefresh } from '../hooks/useRefresh';
import { ToastProvider, useToastManager } from '../components/Toast';
import type { RefreshEvent } from '../hooks/useRefresh';
import { downloadCsv } from '../lib/exportCsv';
import type { ImportIssueGroup } from '../lib/renewalWarnings';
import { cn } from '../lib/utils';
import AIBudgetAlert from '../components/renewal/AIBudgetAlert';
import { fetchBossSyncStatus } from '../lib/renewalBi';
import {
  buildRenewalOverview,
  gridLegend,
  type DepositOverview,
  type FunnelRow,
  type GroupGradeMatrix,
  type GroupSummaryRow,
  type ManagerPerfRow,
  type MentorMatrix,
  type RateOverview,
  type ReportSummary,
  type RiskStudentRow,
  type TeacherGradeMatrix,
  type TeacherStatRow,
  type PanoramaOverview,
  type RenewalWindowRow,
  type SubjectRenewalOverview,
  type RenewalRecon,
  type PlanVsActualOverview,
  subjectColorMeta,
} from '../lib/renewal';
type Section = 'teacher' | 'group' | 'manager' | 'funnel' | 'risk' | 'status' | 'matrices' | 'deposit' | 'panorama' | 'window' | 'action' | 'subject' | 'recon' | 'plan';
type View = "teacher" | "group" | "manager" | "funnel" | "risk" | "deposit" | "panorama" | "window" | "action" | "subject" | "recon" | "plan" | "followup" | "capacity";


/**
 * 键 → 中文名，同时充当 URL 白名单。
 * 早先只有五个决策视图在这里，于是 ?view=deposit 这类链接会被静默打回续生率——
 * 明明页面已经写好、后端也有接口，用户却永远点不到。过程表补齐后，「更多分析」才算真的能进。
 */
const VIEWS: { key: View; label: string }[] = [
  // 今日行动放第一项：其它板回答「发生了什么」，这一页只回答「今天先打哪几通电话」
  { key: 'action', label: '今日行动' },
  { key: 'funnel', label: '续生率' },
  { key: 'subject', label: '续科率' },
  { key: 'manager', label: '现金流' },
  { key: 'followup', label: '流失预警' },
  { key: 'capacity', label: '产能预测' },
  { key: 'deposit', label: '预存' },
  { key: 'panorama', label: '续费全景' },
  { key: 'window', label: '续费窗口' },
  { key: 'teacher', label: '教师统计' },
  { key: 'group', label: '科组对比' },
  { key: 'recon', label: '业绩对账' },
  { key: 'plan', label: '计划 vs 实际' },
];

/** 页头只要「键 → 中文名」，查表不到就回落成键本身，不抛错。 */
const viewLabel = (key: DashboardViewKey): string => VIEWS.find(item => item.key === key)?.label ?? key;
const SECTION_LABEL: Record<Section, string> = {
  teacher: '教师统计',
  group: '科组对比',
  manager: '现金流',
  funnel: '续生率',
  risk: '风险清单',
  status: '学生状态汇总',
  matrices: '学管与年级矩阵',
  deposit: '预存',
  panorama: '续费全景',
  window: '续费窗口',
  action: '今日行动',
  subject: '续科率',
  recon: '业绩对账',
  plan: '计划 vs 实际',
};
const ALL_SECTIONS = Object.keys(SECTION_LABEL) as Section[];
const VIEW_SECTION: Record<View, Section> = {
  teacher: 'teacher',
  group: 'group',
  manager: 'manager',
  funnel: 'funnel',
  risk: 'risk',
  deposit: 'deposit',
  panorama: 'panorama',
  window: 'window',
  action: 'action',
  subject: 'subject',
  recon: 'recon',
  plan: 'plan',
  followup: 'risk',
  capacity: 'risk',
};

/** 三块 BI 大板自己取数、自己导 CSV；页头的「导出当前视图」只服务别的视图 */
const BI_VIEWS: View[] = ['funnel', 'subject', 'manager'];
const isBiView = (key: View): boolean => BI_VIEWS.includes(key);
/** 今日行动的导出按钮在组件里（跟着筛选后的名单走），页头那颗不再重复渲染 */
const hidesHeaderExport = (key: View): boolean => isBiView(key) || key === 'action';

/**
 * 首屏只拉当前视图真要用的表。早先无论停在哪个 tab 都拉 teacher/group/manager/funnel/status 五份
 * （实测约 54KB）：三个 BI tab 渲染的是 BiBoard 自己取的三件套；teacher/group 只有教师视图、
 * 科组视图和它们上面的 KPI 行在用；status 连消费方都没有，取回来直接丢掉。
 */
function sectionsForView(currentView: View, currentTab: string): Section[] {
  if (currentView === 'teacher') return currentTab === 'mentor' ? ['teacher', 'matrices'] : ['teacher'];
  if (currentView === 'group') return ['group'];
  return [];
}

function responseRows<T>(response: unknown): T[] {
  const rows = (response as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) throw new Error('接口响应缺少 rows 数组');
  return rows as T[];
}

function messageOf(error: unknown, label: string): string {
  return error instanceof Error && error.message ? error.message : `${label}加载失败`;
}

function SectionFailure({ label, message, onRetry }: { label: string; message: string; onRetry: () => void }) {
  return (
    <Card className="p-8 text-center" role="alert">
      <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-amber-500" />
      <h2 className="text-base font-semibold text-slate-700 dark:text-slate-200">{label}加载失败</h2>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{message}</p>
      <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">空响应与请求失败分开处理；可单独重试本模块</p>
      <Button className="mt-4" variant="outline" onClick={onRetry}>重试{label}</Button>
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
  /** BI 大板不经过 loadSection，靠这个计数重新取数（同步完成 / 点刷新都会自增） */
  const [dataVersion, setDataVersion] = useState(0);
  // 视图写进 URL：以前刷新或分享都会掉回默认 tab，看到一半的页没法发给别人
  const [view, setView] = useState<View>(() => {
    const raw = searchParams.get('view');
    const found = VIEWS.find(item => item.key === raw);
    return (found?.key ?? 'funnel') as View;
  });
  const [tab, setTab] = useState('stage');
  const viewRef = useRef<View>(view);
  viewRef.current = view;
  const [dismissedWarning, setDismissedWarning] = useState(false);

  const [teacherRows, setTeacherRows] = useState<TeacherStatRow[]>([]);
  const [groupRows, setGroupRows] = useState<GroupSummaryRow[]>([]);
  const [managerRows, setManagerRows] = useState<ManagerPerfRow[]>([]);
  const [funnelRows, setFunnelRows] = useState<FunnelRow[]>([]);
  const [riskRows, setRiskRows] = useState<RiskStudentRow[]>([]);
  const [, setStatusRows] = useState<{ status: string; count: number }[]>([]);
  const [mentorMatrix, setMentorMatrix] = useState<MentorMatrix | null>(null);
  const [teacherGradeMatrix, setTeacherGradeMatrix] = useState<TeacherGradeMatrix | null>(null);
  const [groupGradeMatrix, setGroupGradeMatrix] = useState<GroupGradeMatrix | null>(null);
  const [rateOverview, setRateOverview] = useState<RateOverview | null>(null);
  const [depositOverview, setDepositOverview] = useState<DepositOverview | null>(null);
  const [panorama, setPanorama] = useState<PanoramaOverview | null>(null);
  const [windowRows, setWindowRows] = useState<RenewalWindowRow[]>([]);
  const [subjectOverview, setSubjectOverview] = useState<SubjectRenewalOverview | null>(null);
  const [recon, setRecon] = useState<RenewalRecon | null>(null);
  const [planOverview, setPlanOverview] = useState<PlanVsActualOverview | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());


  // Real-time refresh integration
  const toast = useToastManager();
  useAutoRefresh({
    reportId,
    enabled: !!reportId,
    onRefresh: (event: RefreshEvent) => {
      if (event.type === 'data_changed' || event.type === 'report_updated') {
        toast.refresh('数据已更新', '检测到续费数据变更，正在刷新看板…', { duration: 3000 });
        // 触发当前视图重新加载
        if (currentReport) {
          void loadAll(currentReport.reportId, tabRef.current, viewRef.current);
        }
      } else if (event.type === 'connected') {
        toast.success('实时连接已建立', '将自动接收数据更新推送', { duration: 2000 });
      }
    },
    preferSSE: true,
  });

  // 多期对比/趋势图数据源：后端按令牌里的 userId + centerName 取，前端不再持有用户对象

  const [loadedSections, setLoadedSections] = useState<Set<Section>>(new Set());
  const [pendingSections, setPendingSections] = useState<Set<Section>>(new Set());
  const [errors, setErrors] = useState<Partial<Record<Section, string>>>({});
  const requestRefs = useRef<Record<Section, number>>({ teacher: 0, group: 0, manager: 0, funnel: 0, risk: 0, status: 0, matrices: 0, deposit: 0, panorama: 0, window: 0, action: 0, subject: 0, recon: 0, plan: 0 });
  const reportsRequestRef = useRef(0);
  const reportIdRef = useRef<number | null>(null);
  const tabRef = useRef(tab);

  const replaceReportParam = useCallback((id: number | null) => {
    const next = new URLSearchParams(searchParamsRef.current);
    if (id === null) next.delete('reportId');
    else next.set('reportId', String(id));
    setSearchParams(next, { replace: true });
  }, [setSearchParams]);

  const resetReportData = useCallback(() => {
    for (const section of ALL_SECTIONS) requestRefs.current[section] += 1;
    setTeacherRows([]);
    setGroupRows([]);
    setManagerRows([]);
    setFunnelRows([]);
    setRiskRows([]);
    setStatusRows([]);
    setMentorMatrix(null);
    setTeacherGradeMatrix(null);
    setGroupGradeMatrix(null);
    setRateOverview(null);
    setDepositOverview(null);
    setPanorama(null);
    setWindowRows([]);
    setExpanded(new Set());
    setLoadedSections(new Set());
    setPendingSections(new Set());
    setErrors({});
  }, []);

  const loadReports = useCallback(async (): Promise<number | null> => {
    const requestId = ++reportsRequestRef.current;
    setReportsLoading(true);
    setReportsError(null);
    try {
      const response = await api.get('/renewal/reports') as { reports?: unknown };
      if (!Array.isArray(response.reports)) throw new Error('接口响应缺少 reports 数组');
      const available = (response.reports as ReportSummary[]).filter(
        report => report.status === 'committed' || report.status === 'committed_with_warnings',
      );
      if (requestId !== reportsRequestRef.current) return reportIdRef.current;

      const requestedRaw = searchParamsRef.current.get('reportId');
      const requestedId = requestedRaw === null ? null : Number(requestedRaw);
      const requestedIsValid = requestedId !== null
        && Number.isInteger(requestedId)
        && requestedId > 0
        && available.some(report => report.reportId === requestedId);
      const current = reportIdRef.current;
      const selected = current !== null && available.some(report => report.reportId === current)
        ? current
        : requestedIsValid
          ? requestedId
          : available[0]?.reportId ?? null;

      if (selected !== current) resetReportData();
      setReports(available);
      setReportsLoaded(true);
      reportIdRef.current = selected;
      setReportId(selected);
      if (requestedRaw !== null && !requestedIsValid && current === null) replaceReportParam(selected);
      return selected;
    } catch (error) {
      if (requestId === reportsRequestRef.current) setReportsError(messageOf(error, '报表列表'));
      return reportIdRef.current;
    } finally {
      if (requestId === reportsRequestRef.current) setReportsLoading(false);
    }
  }, [replaceReportParam, resetReportData]);

  const loadSection = useCallback(async (section: Section, id: number, currentTab: string) => {
    const requestId = ++requestRefs.current[section];
    setPendingSections(previous => new Set(previous).add(section));
    setErrors(previous => {
      const next = { ...previous };
      delete next[section];
      return next;
    });
    const isCurrent = () => requestId === requestRefs.current[section]
      && reportIdRef.current === id
      && (!(section === 'teacher' || section === 'group' || section === 'matrices') || tabRef.current === currentTab);

    try {
      if (section === 'matrices') {
        const [mentor, teacherGrade, groupGrade, rate] = await Promise.all([
          api.get(`/renewal/analytics/mentor-matrix?reportId=${id}`),
          api.get(`/renewal/analytics/teacher-grade-matrix?reportId=${id}`),
          api.get(`/renewal/analytics/group-grade-matrix?reportId=${id}`),
          api.get(`/renewal/analytics/rate-overview?reportId=${id}&tab=${currentTab}`),
        ]);
        if (!isCurrent()) return;
        setMentorMatrix((mentor as { matrix?: MentorMatrix | null }).matrix ?? null);
        setTeacherGradeMatrix((teacherGrade as { matrix?: TeacherGradeMatrix | null }).matrix ?? null);
        setGroupGradeMatrix((groupGrade as { matrix?: GroupGradeMatrix | null }).matrix ?? null);
        setRateOverview((rate as { overview?: RateOverview | null }).overview ?? null);
      } else if (section === 'deposit') {
        const response = await api.get(`/renewal/analytics/deposit-overview?reportId=${id}`);
        if (!isCurrent()) return;
        setDepositOverview((response as { overview?: DepositOverview | null }).overview ?? null);
      } else if (section === 'panorama') {
        const response = await api.get(`/renewal/analytics/panorama?reportId=${id}`);
        if (!isCurrent()) return;
        setPanorama((response as { overview?: PanoramaOverview | null }).overview ?? null);
      } else if (section === 'plan') {
        const response = await api.get(`/renewal/analytics/plan-vs-actual?reportId=${id}`);
        if (!isCurrent()) return;
        setPlanOverview((response as { overview?: PlanVsActualOverview | null }).overview ?? null);
      } else if (section === 'recon') {
        const response = await api.get(`/renewal/analytics/recon?reportId=${id}`);
        if (!isCurrent()) return;
        setRecon((response as { recon?: RenewalRecon | null }).recon ?? null);
      } else if (section === 'subject') {
        const response = await api.get(`/renewal/analytics/subject-renewal?reportId=${id}`);
        if (!isCurrent()) return;
        setSubjectOverview((response as { overview?: SubjectRenewalOverview | null }).overview ?? null);
      } else if (section === 'window') {
        const response = await api.get(`/renewal/analytics/window?reportId=${id}`);
        if (!isCurrent()) return;
        setWindowRows(responseRows<RenewalWindowRow>(response));
      } else if (section === 'action') {
        // 今日行动不新增接口：直接复用「续费窗口」与「预存」两份现成数据，在前端合成一张行动清单
        const [windowRes, depositRes] = await Promise.all([
          api.get(`/renewal/analytics/window?reportId=${id}`),
          api.get(`/renewal/analytics/deposit-overview?reportId=${id}`),
        ]);
        if (!isCurrent()) return;
        setWindowRows(responseRows<RenewalWindowRow>(windowRes));
        setDepositOverview((depositRes as { overview?: DepositOverview | null }).overview ?? null);
      } else {
        let response: unknown;
        if (section === 'teacher') response = await api.get(`/renewal/dashboard/teacher-stats?tab=${currentTab}&reportId=${id}`);
        else if (section === 'group') response = await api.get(`/renewal/analytics/group-compare?tab=${currentTab}&reportId=${id}`);
        else if (section === 'manager') response = await api.get(`/renewal/analytics/manager-perf?reportId=${id}`);
        else if (section === 'funnel') response = await api.get(`/renewal/analytics/funnel?reportId=${id}`);
        else if (section === 'risk') {
          const first = await api.get(`/renewal/analytics/risk-list?page=1&pageSize=200&reportId=${id}`) as { rows?: RiskStudentRow[]; total?: number; totalPages?: number };
          const allRows = [...(first.rows || [])];
          const totalPages = Math.max(1, first.totalPages ?? 1);
          for (let page = 2; page <= totalPages; page += 1) {
            if (!isCurrent()) return;
            const next = await api.get(`/renewal/analytics/risk-list?page=${page}&pageSize=200&reportId=${id}`) as { rows?: RiskStudentRow[] };
            allRows.push(...(next.rows || []));
          }
          if (first.total !== undefined && allRows.length !== first.total) {
            throw new Error(`待关注学生加载不完整：应有 ${first.total} 条，实际 ${allRows.length} 条`);
          }
          response = { ...first, rows: allRows };
        } else response = await api.get(`/renewal/analytics/student-status?reportId=${id}`);
        const rows = responseRows<unknown>(response);
        if (!isCurrent()) return;
        if (section === 'teacher') setTeacherRows(rows as TeacherStatRow[]);
        else if (section === 'group') setGroupRows(rows as GroupSummaryRow[]);
        else if (section === 'manager') setManagerRows(rows as ManagerPerfRow[]);
        else if (section === 'funnel') setFunnelRows(rows as FunnelRow[]);
        else if (section === 'risk') setRiskRows(rows as RiskStudentRow[]);
        else setStatusRows(rows as { status: string; count: number }[]);
      }
      setLoadedSections(previous => new Set(previous).add(section));
    } catch (error) {
      if (isCurrent()) setErrors(previous => ({ ...previous, [section]: messageOf(error, SECTION_LABEL[section]) }));
    } finally {
      if (requestId === requestRefs.current[section]) {
        setPendingSections(previous => {
          const next = new Set(previous);
          next.delete(section);
          return next;
        });
      }
    }
  }, []);

  const loadAll = useCallback(async (id: number, currentTab: string, currentView: View) => {
    const sections = sectionsForView(currentView, currentTab);
    await Promise.all(sections.map(section => loadSection(section, id, currentTab)));
  }, [loadSection]);

  useEffect(() => {
    void loadReports();
    return () => { reportsRequestRef.current += 1; };
  }, [loadReports]);

  useEffect(() => {
    if (reportId === null) return;
    void loadAll(reportId, tab, view);
    return () => {
      for (const section of ALL_SECTIONS) requestRefs.current[section] += 1;
    };
  }, [loadAll, reportId, tab, view]);

  // 按需视图（风险清单 / 定金券）：切到对应 tab 才加载，避免初始请求
  useEffect(() => {
    const lazy: Section | null = view === 'risk' ? 'risk' : view === 'deposit' ? 'deposit'
      : view === 'panorama' ? 'panorama' : view === 'window' ? 'window' : view === 'action' ? 'action'
        : view === 'subject' ? 'subject' : view === 'recon' ? 'recon' : view === 'plan' ? 'plan' : null;
    if (reportId === null || lazy === null) return;
    if (loadedSections.has(lazy) || pendingSections.has(lazy) || errors[lazy]) return;
    void loadSection(lazy, reportId, tabRef.current);
  }, [errors, loadSection, loadedSections, pendingSections, reportId, view]);

  const selectReport = (id: number) => {
    resetReportData();
    setDismissedWarning(false);
    reportIdRef.current = id;
    setReportId(id);
    replaceReportParam(id);
  };

  const selectTab = (nextTab: string) => {
    tabRef.current = nextTab;
    setTab(nextTab);
  };

  const selectView = (next: View) => {
    setView(next);
    const params = new URLSearchParams(searchParamsRef.current);
    params.set('view', next);
    setSearchParams(params, { replace: true });
  };

  const refresh = async () => {
    setRefreshing(true);
    const selected = await loadReports();
    const target = selected ?? reportIdRef.current;
    if (target !== null) {
      const requests = [loadAll(target, tabRef.current, viewRef.current)];
      if (view === 'risk') requests.push(loadSection('risk', target, tabRef.current));
      if (view === 'deposit') requests.push(loadSection('deposit', target, tabRef.current));
      if (view === 'panorama') requests.push(loadSection('panorama', target, tabRef.current));
      if (view === 'window') requests.push(loadSection('window', target, tabRef.current));
      if (view === 'action') requests.push(loadSection('action', target, tabRef.current));
      if (view === 'subject') requests.push(loadSection('subject', target, tabRef.current));
      if (view === 'recon') requests.push(loadSection('recon', target, tabRef.current));
      if (view === 'plan') requests.push(loadSection('plan', target, tabRef.current));
      await Promise.all(requests);
    }
    setDataVersion(version => version + 1);
    setRefreshing(false);
  };

  const retry = (section: Section) => {
    const id = reportIdRef.current;
    if (id !== null) void loadSection(section, id, tabRef.current);
  };

  const toggleTeacher = (name: string) => {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const overview = useMemo(() => buildRenewalOverview(teacherRows), [teacherRows]);

  const currentReport = reports.find(report => report.reportId === reportId);

  // 业绩时刻单独问一次 Boss 状态：reports 列表里只带了 BI 明细的同步时刻，
  // 少了这一条，页头会把「业绩也刚同步过」显示成「业绩还是那天早上那份 Excel」。
  const [bossSyncedAt, setBossSyncedAt] = useState<string | null>(null);
  useEffect(() => {
    if (!reportId) {
      setBossSyncedAt(null);
      return;
    }
    let alive = true;
    fetchBossSyncStatus()
      .then(summary => {
        if (!alive) return;
        const sameBatch = summary.reportId === null || summary.reportId === reportId;
        setBossSyncedAt(summary.status === 'succeeded' && sameBatch ? summary.syncedAt : null);
      })
      .catch(() => { if (alive) setBossSyncedAt(null); });
    return () => { alive = false; };
  }, [reportId, dataVersion]);

  // 导入问题按类型分组：页头气泡原先只有「含 153 条警告」这种总数，
  // 用户无法判断是「公式没缓存」这种可忽略的，还是「整表跳过」这种致命的。
  const [issueGroups, setIssueGroups] = useState<{ warnings: ImportIssueGroup[]; errors: ImportIssueGroup[] }>({ warnings: [], errors: [] });
  useEffect(() => {
    if (!reportId) {
      setIssueGroups({ warnings: [], errors: [] });
      return;
    }
    let alive = true;
    api.request<{ summary: { groups: ImportIssueGroup[] } }>(`/renewal/reports/${reportId}/errors`)
      .then(data => {
        if (!alive) return;
        // 公式缓存缺失是 Excel 导出常态（保存时未写公式结果），不当作需要用户处理的问题：
        // 158 条这种噪声会把「整表跳过」这类真问题埋掉，所以进页头之前就滤掉。
        const groups = (Array.isArray(data?.summary?.groups) ? data.summary.groups : [])
          .filter(group => group.errorType !== 'formula_cache_missing');
        setIssueGroups({
          warnings: groups.filter(group => group.severity === 'warning'),
          errors: groups.filter(group => group.severity === 'error'),
        });
      })
      .catch(() => {
        // 拉不到分组只是少了说明，不该把看板打成错误态：保留总数气泡即可
        if (alive) setIssueGroups({ warnings: [], errors: [] });
      });
    return () => {
      alive = false;
    };
  }, [reportId]);
  // 页头警告数按过滤后的分组求和：批次总数里含公式缓存缺失，直接显示会虚高一个量级
  const reviewWarningCount = useMemo(
    () => issueGroups.warnings.reduce((sum, group) => sum + group.count, 0),
    [issueGroups.warnings],
  );
  // 数据新鲜度：按当前批次的 uploadedAt 计算（1 小时内 live / 1 天内 recent / 更旧 stale）。
  // 服务端返回 'YYYY-MM-DD HH:MM:SS'（UTC+8，无 T），补上时区标记后解析。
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
  const currentSection = VIEW_SECTION[view];
  const currentLoaded = loadedSections.has(currentSection);
  const currentError = errors[currentSection];
  const currentPending = pendingSections.has(currentSection);
  const backgroundErrors = (Object.entries(errors) as [Section, string][]).filter(
    ([section]) => section !== currentSection || currentLoaded,
  );

  const exportCurrentView = () => {
    if (!currentReport) return;
    const prefix = `续费-${currentReport.centerName || '学习中心'}-${currentReport.statMonth || '未识别月份'}-${VIEWS.find(item => item.key === view)?.label}`;
    if (view === 'teacher') {
      downloadCsv(`${prefix}-${tab}`, [
        { label: '教师', value: row => row.teacherName }, { label: '工号', value: row => row.teacherNo },
        { label: '科组', value: row => row.subjectGroup }, { label: '学生基数', value: row => row.baseCount },
        { label: '总预存', value: row => row.prepaidCount }, { label: '非毕业班预存', value: row => row.extra?.prepaid_nongrad },
        { label: '已续科', value: row => row.renewedCount }, { label: '80%目标差额', value: row => row.incentiveGap },
        { label: '学生网格人数', value: row => row.studentCount },
      ], teacherRows);
    } else if (view === 'group') {
      downloadCsv(prefix, [
        { label: '科组', value: row => row.subjectGroup }, { label: '教师数', value: row => row.teacherCount },
        { label: '学生基数', value: row => row.baseCount }, { label: '总预存', value: row => row.prepaidCount },
        { label: '预存率（%）', value: row => row.prepaidRate }, { label: '已续科', value: row => row.renewedCount },
        { label: '续科率（%）', value: row => row.renewRate }, { label: '80%目标差额', value: row => row.incentiveGap },
      ], groupRows);
    } else if (view === 'manager') {
      downloadCsv(prefix, [
        { label: '学管', value: row => row.managerName },
        { label: '续费-一对一', value: row => row.renew.one2one },
        { label: '续费-一对多', value: row => row.renew.one2many },
        { label: '续费-小班', value: row => row.renew.small },
        { label: '续费-其他', value: row => row.renew.other },
        { label: '续费合计', value: row => row.renew.total },
        { label: '新签-一对一', value: row => row.newsign.one2one },
        { label: '新签-一对多', value: row => row.newsign.one2many },
        { label: '新签-小班', value: row => row.newsign.small },
        { label: '新签-其他', value: row => row.newsign.other },
        { label: '新签合计', value: row => row.newsign.total },
        { label: '现金流-一对一', value: row => row.productCashflow?.one2one },
        { label: '现金流-一对多', value: row => row.productCashflow?.one2many },
        { label: '现金流-小班', value: row => row.productCashflow?.small },
        { label: '现金流-其他', value: row => row.productCashflow?.other },
        { label: '现金流目标-一对一', value: row => row.productTargets?.one2one },
        { label: '现金流目标-一对多', value: row => row.productTargets?.one2many },
        { label: '现金流目标-小班', value: row => row.productTargets?.small },
        { label: '现金流目标-其他', value: row => row.productTargets?.other },
        { label: 'Excel任务金额', value: row => row.importedTaskAmount ?? row.taskAmount },
        { label: '有效任务金额', value: row => row.taskAmount },
        { label: '现金流合计', value: row => row.cashflowTotal },
        { label: '完成率（%）', value: row => row.completionRate },
        { label: '实际带生数', value: row => row.actualStudents },
        { label: '已续科人数', value: row => row.renewedCount },
      ], managerRows);
    } else if (view === 'funnel') {
      downloadCsv(prefix, [
        { label: '学管', value: row => row.managerName }, { label: '学生数', value: row => row.students },
        { label: '上2个月有课消', value: row => row.classedLast2 }, { label: '上1个月有课消', value: row => row.classedLast1 },
        { label: '本月已续费', value: row => row.renewed }, { label: '续费率（%）', value: row => row.renewRate },
      ], funnelRows);
    } else if (view === 'deposit') {
      downloadCsv(prefix, [
        { label: '建券员工', value: row => row.employee }, { label: '建券时间', value: row => row.createdAt },
        { label: '金额', value: row => row.amount }, { label: '支付状态', value: row => row.payStatus },
        { label: '使用状态', value: row => row.useStatus }, { label: '关联学生', value: row => row.studentName },
        { label: '学生年级', value: row => row.grade }, { label: '意向使用年级', value: row => row.intendedGrade },
        { label: '关联合同编号', value: row => row.contractNo }, { label: '备注', value: row => row.remark },
      ], depositOverview ? depositOverview.rows : []);
    } else if (view === 'panorama' && panorama) {
      downloadCsv(`${prefix}-计划vs实际`, [
        { label: '学管/业绩人员', value: row => row.name },
        { label: '计划金额', value: row => row.planAmount },
        { label: '计划学生数', value: row => row.planStudents },
        { label: '实际金额', value: row => row.actualAmount },
        { label: '合同数', value: row => row.contracts },
        { label: '达成率', value: row => (row.rate === null ? '' : (row.rate * 100).toFixed(1) + '%') },
      ], (function () {
        const names = new Set<string>([
          ...panorama.plan.byManager.map(item => item.manager),
          ...panorama.actual.byPerson.map(item => item.person),
        ]);
        const planByName = new Map(panorama.plan.byManager.map(item => [item.manager, item]));
        const actualByName = new Map(panorama.actual.byPerson.map(item => [item.person, item]));
        return Array.from(names).map(name => {
          const p = planByName.get(name);
          const a = actualByName.get(name);
          return {
            name,
            planAmount: p?.amount ?? 0,
            planStudents: p?.students ?? 0,
            actualAmount: a?.amount ?? 0,
            contracts: a?.contracts ?? 0,
            rate: p && p.amount > 0 ? (a?.amount ?? 0) / p.amount : null,
          };
        }).sort((a, b) => b.actualAmount - a.actualAmount);
      })());
    } else if (view === 'subject') {
      downloadCsv(prefix, [
        { label: '学生', value: row => row.studentName }, { label: '学生ID', value: row => row.studentId },
        { label: '老师', value: row => row.teacher }, { label: '科目', value: row => row.subject },
        { label: '学管师', value: row => row.manager }, { label: '年级', value: row => row.grade },
        { label: '剩余课时', value: row => row.remainingHours },
        { label: '上月科目状态', value: row => row.lastMonthSubjectStatus },
        { label: '本月是否续科', value: row => row.subjectRenewed },
        { label: '整生续费', value: row => (row.matchedStudent ? row.studentRenewed : '未匹配') },
        { label: '本科次染色', value: row => subjectColorMeta(row.color).label },
        { label: '学生标色', value: row => subjectColorMeta(row.nameColor).label },
      ], subjectOverview?.rows ?? []);
    } else if (view === 'window') {
      downloadCsv(prefix, [
        { label: '学生', value: row => row.studentName }, { label: '学生ID', value: row => row.studentId },
        { label: '年级', value: row => row.grade }, { label: '在读学校', value: row => row.school },
        { label: '科目', value: row => row.subject }, { label: '剩余课时', value: row => row.remainingHours },
        { label: '学生状态', value: row => row.studentStatus }, { label: '科目状态', value: row => row.subjectStatus },
        { label: '停/结课日期', value: row => row.stopDate },
      ], windowRows);
    } else {
      downloadCsv(prefix, [
        { label: '学生ID', value: row => row.studentId }, { label: '学生', value: row => row.studentName },
        { label: '学管', value: row => row.managerName }, { label: '年级', value: row => row.grade },
        { label: '课程', value: row => row.courseProduct }, { label: '在读天数', value: row => row.enrollDays },
        { label: '上2个月课消', value: row => row.classLast2 }, { label: '上1个月课消', value: row => row.classLast1 },
      ], riskRows);
    }
  };

  if (reportsLoaded && reports.length === 0 && !reportsError) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">续费分析</h1>
        <Card>
          <EmptyState
            icon={<TrendingUp className="h-7 w-7" />}
            title="还没有这个月的续费数据"
            description="续科率 / 续生率来自 BI，业绩来自 BOSS 个人业绩统计，教学 3S 来自教学平台。在经营看板同步三系统后，这里按月出数；旧 Excel 仍可从兼容导入补。"
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link to="/operations"><Button icon={<RefreshCw className="h-4 w-4" />}>去经营看板同步</Button></Link>
                <Link to="/renewal/upload"><Button variant="outline" icon={<Upload className="h-4 w-4" />}>兼容导入（旧 Excel）</Button></Link>
              </div>
            }
          />
        </Card>
      </div>
    );
  }

  // 懒加载视图的三态：失败给重试、加载中给提示、加载完但确实没数据给空态。
  // 早先这些分支统一 return null，点过去就是整页空白，和「这张表本来就没有」看不出区别。
  const renderLazyView = (content: ReactNode) => {
    if (content) return content;
    if (currentError) {
      return <SectionFailure label={SECTION_LABEL[currentSection]} message={currentError} onRetry={() => retry(currentSection)} />;
    }
    if (currentPending || !currentLoaded) {
      return <p role="status" className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">正在加载{SECTION_LABEL[currentSection]}…</p>;
    }
    return (
      <Card>
        <EmptyState
          title={`这个月没有${SECTION_LABEL[currentSection]}数据`}
          description="三系统里这个月没有对应的表，或该表本身为空；换一个月份，或在经营看板重新同步后再看。"
          action={<Button variant="outline" onClick={() => retry(currentSection)}>重新加载</Button>}
        />
      </Card>
    );
  };

  const renderCurrentView = () => {
    // 三块主视图统一走 /analytics/bi：直接读学生明细去重口径，不再走 grid_students
    if (view === 'funnel' || view === 'subject' || view === 'manager') {
      return reportId === null ? null : <BiBoard reportId={reportId} view={view} refreshKey={dataVersion} />;
    }
    if (view === 'followup' || view === 'capacity') {
      const insightView = view === 'followup' ? 'risk' : 'capacity';
      return reportId === null ? null : <InsightBoard reportId={reportId} view={insightView} />;
    }
    if (currentError && !currentLoaded) {
      return <SectionFailure label={SECTION_LABEL[currentSection]} message={currentError} onRetry={() => retry(currentSection)} />;
    }
    if (!currentLoaded) {
      return <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">{currentPending ? '加载中…' : '等待报表数据…'}</div>;
    }
    if (view === 'teacher') {
      return <TeacherViewEnhanced
        rows={teacherRows}
        tab={tab}
        setTab={selectTab}
        expanded={expanded}
        toggleTeacher={toggleTeacher}
        mentorMatrix={mentorMatrix ?? undefined}
        teacherGradeMatrix={teacherGradeMatrix ?? undefined}
        groupGradeMatrix={groupGradeMatrix ?? undefined}
        rateOverview={rateOverview ?? undefined}
        matrixLoading={pendingSections.has('matrices')}
      />;
    }
    if (view === 'group') return <GroupViewEnhanced rows={groupRows} tab={tab} setTab={selectTab} />;
    if (view === 'deposit') return renderLazyView(depositOverview ? <DepositView overview={depositOverview} freshness={dataFreshness} /> : null);
    if (view === 'panorama') return renderLazyView(panorama ? <PanoramaView overview={panorama} freshness={dataFreshness} /> : null);
    // 窗口行空也要把组件交出去：它自带「本批次没有在册科次」空态，
    // 比懒加载兜底的「这个月没有续费窗口数据」更能说明缺的是哪张表。
    if (view === 'window') return renderLazyView(currentLoaded ? <WindowView rows={windowRows} freshness={dataFreshness} /> : null);
    // 今日行动把两张表合成一张清单：任一方没取到就不出名单，避免「只催了一半」被当成全部
    if (view === 'action') return renderLazyView(currentLoaded ? <ActionListView windowRows={windowRows} depositOverview={depositOverview} freshness={dataFreshness} reportId={reportId} /> : null);
    if (view === 'recon') return renderLazyView(recon ? <ReconciliationView recon={recon} freshness={dataFreshness} onUpdated={setRecon} /> : null);
    if (view === 'plan') return renderLazyView(planOverview ? <PlanVsActualView overview={planOverview} freshness={dataFreshness} /> : null);
    return reportId === null ? null : <RiskViewEnhanced key={reportId} rows={riskRows} reportId={reportId} />;
  };

  // 批次操作区：从原来页面顶部那一行搬进 DashboardHeader 的 actions 插槽，
  // 标题、批次、导出、刷新收成同一行，首屏不再出现两层标题。
  const batchActions = (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={reportId ?? ''}
        onChange={event => selectReport(Number(event.target.value))}
        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
        aria-label="选择统计月"
      >
        {reportId === null && <option value="">请选择统计月</option>}
        {reports.map(report => (
          <option key={report.reportId} value={report.reportId}>
            {/* Excel 退场后，这里的身份是「哪个月」，中心名只是附带信息 */}
            {(report.statMonth || '未识别月份') + (report.centerName ? ' · ' + report.centerName : '')}
          </option>
        ))}
      </select>
      {/* 同一份批次的两个看板：续费看「谁该续」，经营看「钱和课时」，互相跳一次不用回导航 */}
      <Link to="/operations"
        className="rounded-lg px-2 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-900/30">
        经营看板 →
      </Link>
      {/* BI 同步放在最左：它决定下面所有数字是哪一刻的，比导出更靠前 */}
      <BiSyncButton onSynced={() => void refresh()} />
      {/* 多期对比比的是教师统计表（基数 / 预存 / 续科），BI 大板没有这张表，按钮会变成无反馈的死控件 */}
      {/* BI 三个 tab 的导出在 BiBoard 里（屏幕与 CSV 同源），页头这颗只管其余视图 */}
      {!hidesHeaderExport(view) && (
        <Button variant="outline" size="md" disabled={!currentLoaded || !currentReport} icon={<Download className="h-4 w-4" />} onClick={exportCurrentView}>导出当前视图</Button>
      )}
      <Button variant="outline" size="md" disabled={refreshing} icon={<RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />} onClick={() => void refresh()}>刷新</Button>
    </div>
  );

  return (
    <ToastProvider position="top-right" maxToasts={5}>
      <div className="space-y-6">
      {/* AI 成本预算告警：与批次数据无关，不随报表加载状态消失 */}
      <AIBudgetAlert />

      {reportsError && (
        <SectionFailure label="报表列表" message={reportsError} onRetry={() => void loadReports()} />
      )}
      {reportId === null && !reportsError && (
        <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">{reportsLoading ? '加载报表列表…' : '还没有可选月份'}</div>
      )}

      {reportId !== null && (
        <>
          {/* 页头骨架：主标签分组 + 图例只在教师统计出现 + 更新时刻/警告只说一次 */}
          <DashboardHeader
            view={view}
            onViewChange={selectView}
            labelOf={viewLabel}
            legend={gridLegend()}
            uploadedAt={currentReport?.uploadedAt}
            biSyncedAt={currentReport?.biSyncedAt ?? null}
            bossSyncedAt={bossSyncedAt}
            warningCount={reviewWarningCount}
            errorCount={issueGroups.errors.reduce((sum, group) => sum + group.count, 0)}
            warningGroups={issueGroups.warnings}
            errorGroups={issueGroups.errors}
            warningsDismissed={dismissedWarning}
            onDismissWarnings={() => setDismissedWarning(true)}
            actions={batchActions}
          />

          {/* 三源状态：这一屏的数字分别由 BI / BOSS / teaching 供给，缺哪块就在这一行点名 */}
          <SourceStrip month={currentReport?.statMonth ?? null} refreshKey={dataVersion} />

          {/* 总览 KPI 紧贴页头：先看「谁在看」，再看「在看什么数字」 */}
          {(view === 'teacher' || view === 'group') && loadedSections.has('teacher') && (
            <RenewalOverviewKpis tab={tab} overview={overview} freshness={dataFreshness} />
          )}

          {/* 批次警告已收进 DashboardHeader 的琥珀气泡，不再占一整行 */}

          {backgroundErrors.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-900/30 p-4" role="alert">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-300">部分数据更新失败，页面保留各模块上次成功数据</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {backgroundErrors.map(([section, message]) => (
                  <Button key={section} size="sm" variant="outline" onClick={() => retry(section)} title={message}>
                    重试{SECTION_LABEL[section]}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {currentLoaded && currentPending && <p className="text-xs text-slate-400 dark:text-slate-500" role="status">正在刷新，当前显示上次成功数据…</p>}
          {renderCurrentView()}

        </>
      )}
    </div>
    </ToastProvider>
  );
}

