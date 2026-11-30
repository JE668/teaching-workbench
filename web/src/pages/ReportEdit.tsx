import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  ListPlus,
  PencilLine,
  Plus,
  Sparkles,
  Trash2,
  AlertCircle,
  History,
  Archive,
  RotateCcw,
  Loader2,
  Users,
  Target,
  Link2,
  NotebookPen,
} from 'lucide-react';
import { api } from '../api/client';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Input, Select, Textarea } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { ReferencePanel } from '../components/ReferencePanel';
import { StudentProfilePanel } from '../components/StudentProfile';
import { ParentViewPushButton } from '../components/ParentViewPushButton';
import { ExcelTemplatePanel } from '../components/ExcelTemplatePanel';
import UnifiedDraftPanel from '../components/UnifiedDraftPanel';
import { useAppCommand } from '../hooks/useAppCommand';
import { cn, copyText, saveBlob } from '../lib/utils';
import { downloadReportCard, type ReportCardBlock, type ReportCardInput } from '../lib/reportCard';
import { getSummaryPlaceholder, getPlanPlaceholder } from '../shared/reportTemplate';
import {
  ATTENDANCE_OPTIONS,
  CatalogCourseOption,
  Classmate,
  DIFFICULTY_OPTIONS,
  MonthlyReport,
  NextCourseSuggestion,
  ReportItem,
  TERM_OPTIONS,
  UndeliveredCourse,
  formatYearMonth,
  KnowledgeRadarData,
  WeakPoint,
  RemedialExercise,
  KnowledgePointCategory,
  KNOWLEDGE_CATEGORY_LABELS,
  KNOWLEDGE_CATEGORY_COLORS,
  KNOWLEDGE_CATEGORY_ICONS,
  // 阶测错因分析
  ExamAnalysisResult,
  StudentMistakeTrendItem,
  MISTAKE_TAG_TAXONOMY,
  MISTAKE_TAG_COLORS,
  MISTAKE_TAG_ICONS,
} from '../types/reports';

/** 明细行可编辑的列（顺序即展示顺序） */
type CellKey =
  | 'seq'
  | 'content'
  | 'type'
  | 'score'
  | 'difficulty'
  | 'scheduled_at'
  | 'attendance'
  | 'notes_done'
  | 'mistakes_done'
  | 'homework_done'
  | 'exam';

const SUMMARY_COLS: { key: CellKey; label: string; width: string; list?: string[] }[] = [
  { key: 'seq', label: '序号', width: 'w-12' },
  { key: 'content', label: '课程内容', width: 'min-w-56' },
  { key: 'type', label: '课程类型', width: 'w-24' },
  { key: 'score', label: '期末考分值占比', width: 'w-24' },
  { key: 'difficulty', label: '学习难度', width: 'w-20', list: DIFFICULTY_OPTIONS },
  { key: 'attendance', label: '出勤', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'notes_done', label: '笔记整理', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'mistakes_done', label: '错题整理', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'homework_done', label: '作业完成', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'exam', label: '考试情况', width: 'w-24' },
];

/** 新加的总结课默认填好的 5 列——省得每节课都点四下 ✅ */
const SUMMARY_DEFAULTS: Record<string, string> = {
  attendance: '✅️',
  notes_done: '✅️',
  mistakes_done: '✅️',
  homework_done: '✅️',
  exam: '/',
};

/**
 * 方向 B 智能提示：顺延漏上的课到本月总结时，在内容前加这个标记。
 * 随 content 持久化，明细表 / Excel / 图片 / AI 编写里都能看到，
 * 提醒老师「这门是上月规划了却没上、顺延来的，要留意补上」。
 * 老师确认补完后可以直接删掉标记。
 */
const CARRY_OVER_MARKER = '〔上月漏上〕';

const PLAN_COLS: { key: CellKey; label: string; width: string; list?: string[] }[] = [
  { key: 'seq', label: '序号', width: 'w-12' },
  { key: 'content', label: '课程内容', width: 'min-w-56' },
  { key: 'type', label: '课程类型', width: 'w-24' },
  { key: 'score', label: '期末考分值占比', width: 'w-24' },
  { key: 'difficulty', label: '学习难度', width: 'w-20', list: DIFFICULTY_OPTIONS },
];

const cellInputCls =
  'h-8 w-full rounded-lg border border-transparent bg-transparent px-2 text-xs text-slate-700 dark:text-slate-200 ' +
  'hover:border-slate-200 dark:hover:border-slate-700/60 focus:border-brand-400 focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-brand-100 dark:focus:ring-brand-800/50 outline-none transition';

/** '2026-09' → '9月' */
function monthLabel(yearMonth: string): string {
  const m = /^(\d{4})-(\d{1,2})/.exec(String(yearMonth || ''));
  return m ? `${Number(m[2])}月` : '';
}

/** '2026-09' → '2026-10' */
function nextYearMonth(yearMonth: string): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(String(yearMonth || ''));
  if (!m) return String(yearMonth || '');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}

/** '2026-09' → '2026年9月' */
function yearMonthText(yearMonth: string): string {
  const m = /^(\d{4})-(\d{1,2})/.exec(String(yearMonth || ''));
  return m ? `${m[1]}年${Number(m[2])}月` : String(yearMonth || '');
}

/** 就地编辑的单元格：失焦时如果值变了才提交 */
function CellInput({
  value,
  onCommit,
  type = 'text',
  list,
  placeholder,
  ariaLabel,
}: {
  value: string | number | null | undefined;
  onCommit: (next: string) => void;
  type?: string;
  list?: string[];
  placeholder?: string;
  ariaLabel?: string;
}) {
  const original = String(value ?? '');
  const [draft, setDraft] = useState(original);
  const focusedRef = useRef(false);

  // 聚焦（正在输入）时不接受远端值：跨设备草稿同步 / 后台 reload 推来新值
  // 若无条件覆盖，会把用户正打的字顶掉。失焦后由 onBlur 的 commit 走正常流程。
  useEffect(() => {
    if (focusedRef.current) return;
    setDraft(original);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original]);

  return (
    <input
      type={type}
      className={cellInputCls}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      list={list ? `list-${list.join()}` : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => { focusedRef.current = true; }}
      onBlur={() => {
        focusedRef.current = false;
        if (draft !== original) onCommit(draft);
      }}
    />
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-brand-300 dark:focus-visible:ring-brand-800/60',
        checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 transform rounded-full bg-white dark:bg-slate-900 shadow transition-transform duration-200',
          checked ? 'translate-x-6' : 'translate-x-1'
        )}
      />
    </button>
  );
}

export default function ReportEdit() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [items, setItems] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingText, setSavingText] = useState(false);
  const [creatingParentView, setCreatingParentView] = useState(false);
  const [generatingLessonPlans, setGeneratingLessonPlans] = useState(false);
  const [aiField, setAiField] = useState<'summary' | 'plan' | null>(null);
  const aiAbort = useRef<AbortController | null>(null);

  // 命令面板「当前页」动作的落点（下面几个都是函数声明，会提升，不受书写顺序影响）
  useAppCommand('exportExcel', () => { void downloadExcel(); });
  useAppCommand('exportCard', downloadCard);
  useAppCommand('aiSummary', () => { void runAi('summary'); });
  useAppCommand('aiPlan', () => { void runAi('plan'); });
  useAppCommand('importLastMonth', () => { void importFromLastMonth(); });

  // 未保存改动离开守卫：正文保存中 / AI 正在写时刷新或关标签会真丢内容
  useUnsavedGuard(savingText || aiField !== null);
  const [showPicker, setShowPicker] = useState<'summary' | 'plan' | null>(null);
  const [showImportLastMonth, setShowImportLastMonth] = useState(false);
  const [importingLastMonth, setImportingLastMonth] = useState(false);
  // 方向 B：上月规划了、本月却没上的课（由后端比对得出），提示老师一键顺延
  const [undelivered, setUndelivered] = useState<UndeliveredCourse[]>([]);
  const [importingUndelivered, setImportingUndelivered] = useState(false);
  // 方向 E：按轨道推荐「下月该上什么」，老师从手动翻目录变点选确认
  const [nextCourses, setNextCourses] = useState<NextCourseSuggestion[] | null>(null);
  const [loadingNextCourses, setLoadingNextCourses] = useState(false);
  const [addingNext, setAddingNext] = useState<number | null>(null);
  // 方向 F：把这份报告的班级行套用到同班同学
  const [showApplyClass, setShowApplyClass] = useState(false);
  const [classmates, setClassmates] = useState<Classmate[]>([]);
  const [loadingClassmates, setLoadingClassmates] = useState(false);
  const [copySummary, setCopySummary] = useState(true);
  const [copyPlan, setCopyPlan] = useState(false);
  const [applyingClass, setApplyingClass] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  // 知识图谱（知识雷达）
  const [knowledgeRadar, setKnowledgeRadar] = useState<KnowledgeRadarData | null>(null);
  const [weakPoints, setWeakPoints] = useState<WeakPoint[]>([]);
  const [remedialExercises, setRemedialExercises] = useState<RemedialExercise[]>([]);
  const [loadingKnowledge, setLoadingKnowledge] = useState(false);
  const [activeKnowledgeTab, setActiveKnowledgeTab] = useState<'radar' | 'weak' | 'remedial'>('radar');
  // 阶测错因分析
  const [examAnalysis, setExamAnalysis] = useState<ExamAnalysisResult | null>(null);
  const [examTrend, setExamTrend] = useState<StudentMistakeTrendItem[]>([]);
  const [loadingExamAnalysis, setLoadingExamAnalysis] = useState(false);
  const [activeExamTab, setActiveExamTab] = useState<'distribution' | 'review' | 'class-focus'>('distribution');
  type AiErrorDetail = { error?: string; message?: string; [key: string]: unknown };
  const [aiError, setAiError] = useState<{ status?: number; detail?: AiErrorDetail; message: string } | null>(null);

  // 草稿历史
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [draftHistory, setDraftHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // 请求序号：切换报告 id 时旧响应可能后到，必须丢弃（否则 B 页显示 A 的内容）
  const reloadSeq = useRef(0);

  const reload = useCallback(
    async (silent = true) => {
      if (!id) return;
      const seq = ++reloadSeq.current;
      if (!silent) setLoading(true);
      try {
        const data = await api.request<{ report: MonthlyReport; items: ReportItem[] }>(`/reports/${id}`);
        if (seq !== reloadSeq.current) return;
        setReport(data.report);
        setItems(data.items);
      } catch (e) {
        if (seq === reloadSeq.current && !silent) toast.error(e instanceof Error ? e.message : '加载失败');
      } finally {
        if (seq === reloadSeq.current) setLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // 方向 B：加载「上月规划了、本月却没上」的课，供顶部提示 + 一键顺延
  const loadUndelivered = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.request<{ prevReportId: number | null; undelivered: UndeliveredCourse[] }>(
        `/reports/${id}/undelivered`
      );
      setUndelivered(data.undelivered || []);
    } catch {
      // 这个提示是锦上添花，加载失败不阻塞报告编辑
      setUndelivered([]);
    }
  }, [id]);

  useEffect(() => {
    void loadUndelivered();
  }, [loadUndelivered]);

  // 知识图谱：加载知识雷达、薄弱点、补缺推荐
  const loadKnowledge = useCallback(async () => {
    if (!report) return;
    setLoadingKnowledge(true);
    try {
      const [radarRes, weakRes, remedialRes] = await Promise.all([
        api.request<KnowledgeRadarData>(`/api/knowledge/radar/${report.student_id}/${report.subject}`),
        api.request<WeakPoint[]>(`/api/knowledge/weak-points/${report.student_id}/${report.subject}`),
        api.request<RemedialExercise[]>(`/api/knowledge/remedial/${report.student_id}/${report.subject}`),
      ]);
      setKnowledgeRadar(radarRes);
      setWeakPoints(weakRes || []);
      setRemedialExercises(remedialRes || []);
    } catch (e) {
      console.warn('知识图谱加载失败', e);
      setKnowledgeRadar({ concept: [], skill: [], method: [], habit: [] });
      setWeakPoints([]);
      setRemedialExercises([]);
    } finally {
      setLoadingKnowledge(false);
    }
  }, [report]);

  useEffect(() => {
    void loadKnowledge();
  }, [loadKnowledge]);

  // 阶测错因分析：加载错因分析结果和趋势
  const loadExamAnalysis = useCallback(async () => {
    if (!report) return;
    // 只有当有阶测明细时才加载分析
    const hasExamItems = items.some((i) => i.kind === 'exam');
    if (!hasExamItems) {
      setExamAnalysis(null);
      setExamTrend([]);
      return;
    }
    setLoadingExamAnalysis(true);
    try {
      const [analysisRes, trendRes] = await Promise.all([
        api.request<ExamAnalysisResult>('/api/exam-analysis/' + report.student_id + '/latest?subject=' + encodeURIComponent(report.subject)),
        api.request<StudentMistakeTrendItem[]>('/api/exam-analysis/student/' + report.student_id + '/trend?subject=' + encodeURIComponent(report.subject)),
      ]);
      setExamAnalysis(analysisRes);
      setExamTrend(trendRes || []);
    } catch (e) {
      console.warn('阶测错因分析加载失败', e);
      setExamAnalysis(null);
      setExamTrend([]);
    } finally {
      setLoadingExamAnalysis(false);
    }
  }, [report, items]);

  useEffect(() => {
    void loadExamAnalysis();
  }, [loadExamAnalysis]);

  const summaryItems = useMemo(() => items.filter((i) => i.kind === 'summary'), [items]);
  const planItems = useMemo(() => items.filter((i) => i.kind === 'plan'), [items]);

  // URL 参数触发 AI 生成：?aiGenerate=summary 或 ?aiGenerate=plan
  // 触发后立即从地址栏清除该参数：否则明细条数一变 effect 就重跑，
  // 与 AI 无关的加行/删行操作也会反复自动触发生成（有 confirm 兜底但烦人且烧 token）。
  useEffect(() => {
    const aiGenerate = searchParams.get('aiGenerate');
    if (aiGenerate !== 'summary' && aiGenerate !== 'plan') return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('aiGenerate');
      return next;
    }, { replace: true });
    if (aiGenerate === 'summary' && report?.summary_enabled && summaryItems.length > 0) {
      void runAi('summary');
    } else if (aiGenerate === 'plan' && report?.plan_enabled && planItems.length > 0) {
      void runAi('plan');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report?.summary_enabled, report?.plan_enabled, summaryItems.length, planItems.length, searchParams]);

  /** 当前要挑课的面板里已经加过、还连着目录 id 的课——弹窗里灰掉，不允许重复加 */
  const pickerAddedIds = useMemo(() => {
    const kind = showPicker || 'plan';
    return new Set(
      items
        .filter((i) => i.kind === kind && i.course_id != null)
        .map((i) => Number(i.course_id))
    );
  }, [items, showPicker]);
  const examItems = useMemo(() => items.filter((i) => i.kind === 'exam'), [items]);

  /**
   * 两个区块的月份标题，跟服务端导出 Excel 的算法保持一致。
   * 都以报告自己的 year_month 为准，不从明细取日期 —— 明细排序可手动上移，
   * 取首条会把「9月总结」变成「10月总结」，导出的 Excel 和报告文字会一起错。
   */
  const summaryMonth = useMemo(() => monthLabel(report?.year_month ?? ''), [report?.year_month]);
  const planMonth = useMemo(
    () => monthLabel(nextYearMonth(report?.year_month ?? '')),
    [report?.year_month]
  );

  /** 图片卡片输入：关掉哪个开关就不出哪一块 */
  const cardInput = useMemo<ReportCardInput>(() => {
    if (!report) return { blocks: [] };
    const courseEntry = (i: ReportItem) => ({ text: i.content });
    const blocks: ReportCardBlock[] = [];
    if (report.summary_enabled) {
      blocks.push({
        heading: summaryMonth + '总结',
        intro: report.summary_intro,
        entries: summaryItems.map(courseEntry),
      });
    }
    if (report.plan_enabled) {
      blocks.push({
        heading: planMonth + '规划',
        intro: report.plan_intro,
        // 课程在前、阶测在后，跟页面上的排列一致
        entries: [...planItems.map(courseEntry), ...examItems.map((i) => ({ ...courseEntry(i), highlight: true }))],
      });
    }
    const core = [report.term ?? '', report.grade ?? '', report.subject ?? ''].filter(Boolean).join('');
    return {
      title: report.student_name,
      meta: [core, yearMonthText(report.year_month)].filter(Boolean).join(' · '),
      blocks,
      farewell: report.farewell,
      watermark: '星火个性化教学 · 月度总结与课程规划',
    };
  }, [report, summaryItems, planItems, examItems, summaryMonth, planMonth]);

  async function downloadExcel() {
    if (!report) return;
    setExporting(true);
    try {
      const { blob, filename } = await api.downloadFile(`/reports/${report.id}/xlsx`);
      saveBlob(blob, filename);
      toast.success('已导出 Excel');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '导出 Excel 失败');
    } finally {
      setExporting(false);
    }
  }

  function downloadCard() {
    if (!report) return;
    const filename = `${report.student_name} ${monthLabel(report.year_month)}月度报告.png`;
    downloadReportCard(cardInput, filename);
    toast.success('已导出图片');
  }

  async function patchReport(fields: Record<string, unknown>) {
    if (!report) return;
    try {
      const data = await api.request<{ report: MonthlyReport }>(`/reports/${report.id}`, {
        method: 'PATCH',
        body: JSON.stringify(fields),
      });
      setReport(data.report);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    }
  }

  async function patchText(field: 'summary_intro' | 'plan_intro' | 'farewell', value: string) {
    if (!report) return;
    const key = field === 'summary_intro' ? 'summaryIntro' : field === 'plan_intro' ? 'planIntro' : 'farewell';
    setSavingText(true);
    try {
      await patchReport({ [key]: value });
    } finally {
      setSavingText(false);
    }
  }

  /** 只改本地：AI 流式写输入框时用，避免 PATCH 回写把已流出的文字冲掉 */
  function setIntro(field: 'summary_intro' | 'plan_intro', value: string) {
    setReport((prev) => (prev ? ({ ...prev, [field]: value } as MonthlyReport) : prev));
  }

  function appendIntro(field: 'summary_intro' | 'plan_intro', text: string) {
    setReport((prev) => (prev ? ({ ...prev, [field]: (prev[field] || '') + text } as MonthlyReport) : prev));
  }

  async function addItem(kind: 'summary' | 'plan' | 'exam', body: Record<string, unknown> = {}) {
    if (!report) return;
    try {
      // 总结块的课一进来就把出勤/笔记/错题/作业记成 ✅、考试情况记成「/」，
      // 老师只在真的请假、补课、有考试时才改回来
      const base = kind === 'summary' ? { kind, ...SUMMARY_DEFAULTS } : { kind };
      const data = await api.request<{ item: ReportItem }>(`/reports/${report.id}/items`, {
        method: 'POST',
        body: JSON.stringify({ ...base, ...body }),
      });
      setItems((prev) => [...prev, data.item]);
      return data.item;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '添加失败');
      return null;
    }
  }

  /**
   * 从上月规划导入到本月总结。
   * 上月规划里的课程默认都是已上的，所以导入到总结后自动标记出勤/笔记/作业完成。
   */
  async function importFromLastMonth() {
    if (!report || !report.student_id) return;
    setImportingLastMonth(true);
    try {
      // 查询该学生的所有报告，找到上个月的
      const res = await api.request<{ reports: MonthlyReport[] }>(
        `/reports?studentId=${report.student_id}`
      );
      // 按时间排序，找到当前报告的前一个月
      // 不就地 sort 响应数组，也不假设 reports 一定存在（网关 502/字段改名会让这里崩页）
      const sorted = [...(res.reports || [])].sort((a, b) => a.year_month.localeCompare(b.year_month));
      const currentIndex = sorted.findIndex((r) => r.id === report.id);
      if (currentIndex === -1 || currentIndex === 0) {
        toast.error('没有找到上月的报告');
        return;
      }
      const lastReport = sorted[currentIndex - 1];

      // 获取上月的报告详情
      const lastReportData = await api.request<{ report: MonthlyReport; items: ReportItem[] }>(
        `/reports/${lastReport.id}`
      );
      const planItems = lastReportData.items.filter((i) => i.kind === 'plan');

      if (planItems.length === 0) {
        toast.error('上月的规划里没有课程内容');
        return;
      }

      // 导入到本月总结
      let added = 0;
      for (const item of planItems) {
        await addItem('summary', {
          content: item.content,
          type: item.type,
          score: item.score,
          difficulty: item.difficulty,
          course_id: item.course_id, // 保持目录关联
        });
        added++;
      }

      toast.success('已从上月规划导入 ' + added + ' 门课');
      setShowImportLastMonth(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '导入失败');
    } finally {
      setImportingLastMonth(false);
    }
  }

  /**
   * 方向 B：把「上月规划了、本月却没上」的课一键顺延到本月总结。
   * 只顺延后端比对出的漏上课（不是无脑导入全部规划），并保持课程目录关联，
   * 让老师不用再对着两张表人工核对哪些课漏了。
   */
  async function carryOverUndelivered() {
    if (!report || undelivered.length === 0) return;
    setImportingUndelivered(true);
    try {
      let added = 0;
      for (const course of undelivered) {
        await addItem('summary', {
          // 智能提示：内容前标「〔上月漏上〕」，随 content 持久化，
          // 明细表/Excel/图片/AI 编写里都能看到，提醒老师这门是顺延来的、要留意补上
          content: CARRY_OVER_MARKER + course.content,
          course_id: course.course_id ?? undefined, // 保持目录关联
          type: course.type ?? undefined, // 顺延保留上月规划课的类型，老师不用手动补
          difficulty: course.difficulty ?? undefined, // 同上，难度
        });
        added++;
      }
      toast.success('已把 ' + added + ' 门漏上的课顺延到本月总结（已标「上月漏上」）');
      setUndelivered([]); // 顺延完就不再提示
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '顺延失败');
    } finally {
      setImportingUndelivered(false);
    }
  }

  /**
   * 方向 E：加载按轨道推荐的「下月该上什么」。
   * 后端按 (grade,subject,term) 匹配目录，顺学生已上课的 track+seq 往后推。
   */
  async function loadNextCourses() {
    if (!report) return;
    setLoadingNextCourses(true);
    try {
      const data = await api.request<{ suggestions: NextCourseSuggestion[] }>(`/reports/${report.id}/next-courses`);
      setNextCourses(data.suggestions || []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '推荐加载失败');
      setNextCourses([]);
    } finally {
      setLoadingNextCourses(false);
    }
  }

  /** 把推荐的一门课加到本月规划，保持课程目录关联 */
  async function addNextToPlan(course: NextCourseSuggestion['course']) {
    if (!course) return;
    setAddingNext(course.id);
    const item = await addItem('plan', {
      content: course.content,
      type: course.type,
      difficulty: course.difficulty,
      course_id: course.id, // 保持目录关联，下次推荐就不会再推它
    });
    setAddingNext(null);
    if (item) {
      toast.success('已把「' + course.content + '」加到本月规划');
      // 这门课加上后，该轨道的推荐要刷新（takenCount +1，下一门往后推）
      void loadNextCourses();
    }
  }

  /**
   * 方向 F：打开「套用到同班」对话框，先列出同班同学。
   * 同班 = 同年级 + 学科 + 学期 + 月份。写好一份班级行后批量套用，再逐个微调。
   */
  async function openApplyClass() {
    if (!report) return;
    setShowApplyClass(true);
    setLoadingClassmates(true);
    try {
      const data = await api.request<{ classmates: Classmate[] }>(`/reports/${report.id}/classmates`);
      setClassmates(data.classmates || []);
      // 默认勾选：本报告哪个 intro 非空就默认套哪个
      setCopySummary(!!(report.summary_intro && report.summary_intro.trim()));
      setCopyPlan(!!(report.plan_intro && report.plan_intro.trim()));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '查询同班同学失败');
      setClassmates([]);
    } finally {
      setLoadingClassmates(false);
    }
  }

  /** 把勾选的班级行套用到同班同学 */
  async function applyToClass() {
    if (!report) return;
    if (!copySummary && !copyPlan) {
      toast.error('请至少勾选「总结」或「规划」之一');
      return;
    }
    setApplyingClass(true);
    try {
      const data = await api.request<{ updated: number }>(`/reports/${report.id}/apply-to-class`, {
        method: 'POST',
        body: JSON.stringify({ summary: copySummary, plan: copyPlan }),
      });
      const what = [copySummary && '总结', copyPlan && '规划'].filter(Boolean).join('和');
      toast.success('已把' + what + '套用到 ' + data.updated + ' 位同班同学，可再逐个微调');
      setShowApplyClass(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '套用失败');
    } finally {
      setApplyingClass(false);
    }
  }

  async function patchItem(itemId: number, field: CellKey, value: string) {
    if (!report) return;
    try {
      const data = await api.request<{ item: ReportItem }>(`/reports/${report.id}/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: value === '' ? null : value }),
      });
      setItems((prev) => prev.map((i) => (i.id === itemId ? data.item : i)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    }
  }

  async function removeItem(itemId: number) {
    if (!report) return;
    try {
      await api.request(`/reports/${report.id}/items/${itemId}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((i) => i.id !== itemId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
    }
  }

  async function moveItem(itemId: number, dir: 'up' | 'down') {
    if (!report) return;
    try {
      const data = await api.request<{ items: ReportItem[]; moved: boolean }>(
        `/reports/${report.id}/items/move`,
        { method: 'POST', body: JSON.stringify({ itemId, dir }) }
      );
      setItems(data.items);
      if (!data.moved) toast.info('已经到顶了');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '排序失败');
    }
  }

  // 草稿历史相关函数
  const loadDraftHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await api.getDraftHistory(20);
      setDraftHistory(res.history || []);
    } catch (err: any) {
      toast.error('加载草稿历史失败：' + err.message);
    } finally {
      setLoadingHistory(false);
    }
  };

  const restoreDraft = async (item: any) => {
    try {
      const res = await api.restoreDraftHistory(item.id);
      if (res.success && res.payload) {
        // 恢复总结/规划文本
        if (res.payload.summaryIntro) setReport((prev) => prev ? ({ ...prev, summaryIntro: res.payload.summaryIntro } as MonthlyReport) : prev);
        if (res.payload.planIntro) setReport((prev) => prev ? ({ ...prev, planIntro: res.payload.planIntro } as MonthlyReport) : prev);
        if (res.payload.farewell) setReport((prev) => prev ? ({ ...prev, farewell: res.payload.farewell } as MonthlyReport) : prev);
        // 恢复明细行
        if (res.payload.items) setItems(res.payload.items);
        setShowHistoryPanel(false);
        toast.success('已恢复到 ' + new Date(item.createdAt).toLocaleString('zh-CN') + ' 的版本');
      }
    } catch (err: any) {
      toast.error('恢复失败：' + err.message);
    }
  };

  const deleteDraft = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('确定删除这条历史记录吗？')) return;
    try {
      await api.deleteDraftHistory(id);
      setDraftHistory((prev) => prev.filter((h) => h.id !== id));
      toast.success('已删除');
    } catch (err: any) {
      toast.error('删除失败：' + err.message);
    }
  };

  /**
   * AI 编写「本月总结」或「本月规划」，流式写进对应输入框。
   * 材料是这块报告自己的课程明细 + 该学生最近的课后回访，所以两段不会雷同。
   * 已有内容先问一句，免得老师手写的稿子被冲掉；流完立刻落库，不用等失焦。
   */
  async function runAi(field: 'summary' | 'plan') {
    if (!report) return;
    const introKey = field === 'summary' ? 'summary_intro' : 'plan_intro';
    const courses = field === 'summary' ? summaryItems : planItems;
    if (courses.length === 0) {
      toast.error((field === 'summary' ? '总结' : '规划') + '里还没有课程内容，先添加课程再让 AI 写');
      return;
    }
    if ((report[introKey] || '').trim() && !window.confirm('要用 AI 生成的内容替换现在这段文字，继续吗？')) return;

    const controller = new AbortController();
    aiAbort.current = controller;
    setAiField(field);
    setAiError(null); // 清除之前的错误
    setIntro(introKey, '');

    try {
      await api.streamPost(
        `/reports/${report.id}/ai/stream`,
        { field },
        {
          onDelta: (text) => appendIntro(introKey, text),
          onRegenerating: () => toast.info('字数不达标，正在重新生成一次……'),
          onDone: ({ content }) => {
            if (!content) {
              toast.error('AI 未返回任何内容，请检查模型配置后重试');
              return;
            }
            void patchText(introKey, content);
            toast.success('AI 编写完成，可以直接改');
          },
          onError: (msg, err) => {
            const status = err?.status;
            const detail = err?.detail;
            setAiError({
              status,
              detail,
              message: msg,
            });
            toast.error(msg);
          },
        },
        controller.signal
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        const err = e as { status?: number; detail?: AiErrorDetail };
        const status = err?.status;
        const detail = err?.detail;
        setAiError({
          status,
          detail,
          message: e instanceof Error ? e.message : 'AI 编写失败',
        });
        toast.error(e instanceof Error ? e.message : 'AI 编写失败');
      }
    } finally {
      if (aiAbort.current === controller) {
        aiAbort.current = null;
        setAiField(null);
      }
    }
  }

  async function generateLessonPlans() {
    if (!report?.id) {
      toast.error('请先保存报告，再生成备课草案');
      return;
    }
    setGeneratingLessonPlans(true);
    try {
      const data = await api.request<{
        plans: Array<{ id: number }>;
        failures: Array<{ studentId: number; message: string }>;
      }>(`/reports/${report.id}/generate-lesson-plans`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (data.failures.length) {
        toast.info(`已生成 ${data.plans.length} 份，${data.failures.length} 份失败；可在备课助手重试`);
      } else {
        toast.success(`已生成 ${data.plans.length} 份备课草案，请逐周核对后确认`);
      }
      navigate(`/lesson-plans?planId=${data.plans[0].id}`);
    } catch (error) {
      toast.error('从月报生成备课草案失败：' + (error instanceof Error ? error.message : '请稍后重试'));
    } finally {
      setGeneratingLessonPlans(false);
    }
  }

  async function createParentViewLink(parentOpenId?: string): Promise<boolean> {
    if (!report?.id) {
      toast.error('请先保存报告，再生成家长链接');
      return false;
    }
    setCreatingParentView(true);
    try {
      const data = await api.post(`/parent-view/report/${report.id}`, {
        expiresDays: 30,
        ...(parentOpenId ? { parentOpenId } : {}),
      }) as {
        viewUrl?: string;
        accessToken?: string;
        pushResult?: { status: 'sent' | 'skipped' | 'failed'; reason?: string; error?: string };
      };
      const viewUrl = data.viewUrl || (data.accessToken ? `/parent-view/${data.accessToken}` : '');
      if (!viewUrl) throw new Error('服务端未返回家长链接');
      const absoluteUrl = new URL(viewUrl, window.location.origin).href;
      const copied = await copyText(absoluteUrl);
      if (copied) {
        toast.success('家长链接已复制，可发送给家长（30 天内有效）');
      } else {
        toast.error('链接已生成，但复制失败，请检查浏览器剪贴板权限后重试');
      }
      if (data.pushResult?.status === 'sent') {
        toast.success('微信模板消息已推送，家长可打开链接或小程序卡片查看');
      } else if (data.pushResult?.status === 'skipped') {
        toast.info('链接已生成；微信推送未配置，请直接分享链接');
      } else if (data.pushResult?.status === 'failed') {
        toast.error(`链接已生成，但微信推送失败：${data.pushResult.error || data.pushResult.reason || '未知原因'}`);
      }
      return true;
    } catch (error) {
      toast.error('生成家长链接失败：' + (error instanceof Error ? error.message : '请稍后重试'));
      return false;
    } finally {
      setCreatingParentView(false);
    }
  }

  async function deleteAll() {
    if (!report) return;
    setDeleting(true);
    try {
      await api.request(`/reports/${report.id}`, { method: 'DELETE' });
      toast.success('已删除');
      navigate('/reports');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
      setDeleting(false);
    }
  }

  if (loading) {
    return <div className="flex h-64 items-center justify-center text-sm text-slate-500 dark:text-slate-400">加载中…</div>;
  }
  if (!report) {
    return (
      <div className="space-y-4">
        <Link to="/reports" className="inline-flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-brand-600">
          <ArrowLeft className="h-4 w-4" /> 返回报告列表
        </Link>
        <Card className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">没有找到这块报告，可能已经被删除了</Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/reports" className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 dark:text-slate-500 transition hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200" aria-label="返回列表">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-slate-800 dark:text-slate-100">{report.student_name}</h1>
              <span className="text-sm text-slate-400 dark:text-slate-500">{formatYearMonth(report.year_month)}</span>
              {(report.grade || report.subject) && (
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  {[report.grade, report.subject].filter(Boolean).join(' · ')}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
              共 {items.length} 条 · 最后更新 {(report.updated_at || '').slice(0, 16)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={report.term}
            onChange={(e) => void patchReport({ term: e.target.value })}
            options={TERM_OPTIONS.map((t) => ({ value: t, label: t }))}
            className="h-10 w-32"
            aria-label="学期"
          />
          <Button
            variant="outline"
            size="sm"
            icon={<NotebookPen className="h-4 w-4" />}
            loading={generatingLessonPlans}
            disabled={!report.id}
            onClick={() => void generateLessonPlans()}
            title="结合这份月报、学生画像、教材和历史教学记录生成备课草案"
          >
            从月报备课
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<Link2 className="h-4 w-4" />}
            loading={creatingParentView}
            disabled={!report.id}
            onClick={() => void createParentViewLink()}
            title="生成家长查阅链接并复制，有效期 30 天"
          >
            家长链接
          </Button>
          <ParentViewPushButton
            disabled={!report.id}
            loading={creatingParentView}
            onPush={createParentViewLink}
          />
          <Button
            variant="outline"
            size="sm"
            icon={<FileSpreadsheet className="h-4 w-4" />}
            loading={exporting}
            disabled={items.length === 0 && !report.farewell}
            onClick={() => void downloadExcel()}
          >
            导出 Excel
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<FileImage className="h-4 w-4" />}
            onClick={downloadCard}
          >
            导出图片
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<Users className="h-4 w-4" />}
            onClick={() => void openApplyClass()}
            title="把这份报告的班级行套用到同班同学，再逐个微调"
          >
            套用到同班
          </Button>
          <Button variant="outline" size="sm" icon={<Trash2 className="h-4 w-4 text-red-500" />} onClick={() => setConfirmDelete(true)}>
            删除报告
          </Button>
          {/* 草稿历史按钮 */}
          <button
            type="button"
            onClick={() => {
              setShowHistoryPanel(!showHistoryPanel);
              if (!showHistoryPanel) loadDraftHistory();
            }}
            className={cn(
              'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs shadow-soft ring-1 transition-all duration-200',
              showHistoryPanel
                ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50 shadow-soft'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-100 dark:ring-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
            )}
            title={showHistoryPanel ? '关闭历史面板' : '查看草稿历史（最近 20 条自动保存）'}
          >
            <History className="h-3.5 w-3.5" />
            <span className="font-medium">草稿历史</span>
          </button>
          <UnifiedDraftPanel
            entityType="report"
            entityId={report.id}
            currentContent={{ report, items }}
            autoSave
            onRestore={(content: { report: MonthlyReport; items: ReportItem[] }) => {
              setReport(content.report);
              setItems(content.items);
            }}
          />
        </div>
      </header>

      {report.id ? <ExcelTemplatePanel reportId={report.id} /> : null}

      {/* 方向 B：上月规划了、本月却没上的课，提示老师一键顺延，省去人工核对两张表 */}
      {undelivered.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-900/30 px-4 py-3">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
              上月规划了 {undelivered.length} 门课本月没上
            </p>
            <p className="mt-0.5 truncate text-xs text-amber-700 dark:text-amber-300">
              {undelivered.map((c) => c.content).join('、')}
            </p>
          </div>
          <Button
            size="sm"
            icon={<ListPlus className="h-4 w-4" />}
            loading={importingUndelivered}
            onClick={() => void carryOverUndelivered()}
            title="把这批漏上的课顺延到本月总结，保持课程目录关联"
          >
            顺延到本月
          </Button>
        </div>
      )}

      {savingText && <div className="text-xs text-slate-400 dark:text-slate-500">正在保存…</div>}

      <Panel
        title="月度总结"
        icon={<ClipboardList className="h-4 w-4" />}
        enabled={report.summary_enabled}
        onToggle={(v) => void patchReport({ summaryEnabled: v })}
        empty={summaryItems.length === 0}
        action={
          report.summary_enabled && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" icon={<ListPlus className="h-4 w-4" />} onClick={() => void addItem('summary', { seq: nextSeq(summaryItems) })}>
                加空行
              </Button>
              <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setShowPicker('summary')}>
                从课程目录添加
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={<CalendarDays className="h-4 w-4" />}
                loading={importingLastMonth}
                onClick={() => setShowImportLastMonth(true)}
                title="从上月规划导入到本月总结"
              >
                从上月导入
              </Button>
            </div>
          )
        }
        intro={
          <Textarea
            label="本月总结"
            hint={
              <Button
                variant="ghost"
                size="sm"
                icon={<Sparkles className="h-3.5 w-3.5" />}
                loading={aiField === 'summary'}
                disabled={summaryItems.length === 0 || aiField !== null}
                title={summaryItems.length === 0 ? '先添加本月的课程内容' : '按课程明细和最近的回访生成'}
                aria-label="AI 编写本月总结"
                onClick={() => void runAi('summary')}
              >
                AI 编写
              </Button>
            }
            placeholder={getSummaryPlaceholder()}
            value={report.summary_intro}
            onChange={(e) => setReport({ ...report, summary_intro: e.target.value })}
            onBlur={(e) => void patchText('summary_intro', e.target.value)}
            rows={6}
          />
        }
        body={
          <>
            {aiError && aiField === 'summary' && (
              <div className="mb-3 p-3 rounded-xl bg-red-50 dark:bg-red-900/30 ring-1 ring-red-100 animate-fade-up">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                  <div className="flex-1">
                    <p className="text-xs font-medium text-red-700 dark:text-red-300">AI 生成失败</p>
                    <p className="mt-1 text-xs text-red-600 font-mono">{aiError.message}</p>
                    {aiError.status && <p className="mt-1 text-xs text-red-500">HTTP {aiError.status}</p>}
                    {aiError.detail && (
                      <details className="mt-2">
                        <summary className="text-xs text-red-500 cursor-pointer underline">查看完整错误详情</summary>
                        <pre className="mt-1 text-[10px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
                          {JSON.stringify(aiError.detail, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                </div>
              </div>
            )}
            <ItemTable cols={SUMMARY_COLS} items={summaryItems} onPatch={patchItem} onRemove={removeItem} onMove={moveItem} />
          </>
        }
      />

      <Panel
        title="课程规划"
        icon={<PencilLine className="h-4 w-4" />}
        enabled={report.plan_enabled}
        onToggle={(v) => void patchReport({ planEnabled: v })}
        empty={planItems.length === 0 && examItems.length === 0}
        action={
          report.plan_enabled && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" icon={<ListPlus className="h-4 w-4" />} onClick={() => void addItem('plan', { seq: nextSeq(planItems) })}>
                加空行
              </Button>
              <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setShowPicker('plan')}>
                从课程目录添加
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Sparkles className="h-4 w-4" />}
                loading={loadingNextCourses}
                onClick={() => void loadNextCourses()}
                title="按课程体系的轨道顺序，推荐每条轨道下一门该上的课"
              >
                推荐下一门
              </Button>
              <Button variant="ghost" size="sm" icon={<CalendarDays className="h-4 w-4" />} onClick={() => void addItem('exam', { content: '阶测安排' })}>
                手动加阶测
              </Button>
            </div>
          )
        }
      intro={
        <Textarea
          label="本月规划"
          hint={
            <Button
              variant="ghost"
              size="sm"
              icon={<Sparkles className="h-3.5 w-3.5" />}
              loading={aiField === 'plan'}
              disabled={planItems.length === 0 || aiField !== null}
              title={planItems.length === 0 ? '先添加下月的课程内容' : '按课程明细和总结里的收获生成'}
              aria-label="AI 编写本月规划"
              onClick={() => void runAi('plan')}
            >
              AI 编写
            </Button>
          }
          placeholder={getPlanPlaceholder()}
          value={report.plan_intro}
          onChange={(e) => setReport({ ...report, plan_intro: e.target.value })}
          onBlur={(e) => void patchText('plan_intro', e.target.value)}
          rows={3}
        />
      }
      body={
        <>
          {aiError && aiField === 'plan' && (
            <div className="mb-3 p-3 rounded-xl bg-red-50 dark:bg-red-900/30 ring-1 ring-red-100 animate-fade-up">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                <div className="flex-1">
                  <p className="text-xs font-medium text-red-700 dark:text-red-300">AI 生成失败</p>
                  <p className="mt-1 text-xs text-red-600 font-mono">{aiError.message}</p>
                  {aiError.status && <p className="mt-1 text-xs text-red-500">HTTP {aiError.status}</p>}
                  {aiError.detail && (
                    <details className="mt-2">
                      <summary className="text-xs text-red-500 cursor-pointer underline">查看完整错误详情</summary>
                      <pre className="mt-1 text-[10px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
                        {JSON.stringify(aiError.detail, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              </div>
            </div>
          )}
          <ItemTable cols={PLAN_COLS} items={planItems} onPatch={patchItem} onRemove={removeItem} onMove={moveItem} />

          {/* 方向 E：按轨道推荐「下月该上什么」，老师点选确认而非手动翻目录 */}
          {nextCourses !== null && (
            <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-900/50 p-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Sparkles className="h-3.5 w-3.5" /> 按轨道推荐 · 下月该上什么
              </div>
              {nextCourses.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  课程目录里没有匹配本报告（年级/学科/学期）的课，先确认目录或报告的年级学科学期。
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {nextCourses.map((s) => (
                    <li key={s.track || '(未分轨)'} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="w-16 shrink-0 font-medium text-slate-600 dark:text-slate-300">
                        {s.track || '未分轨'}
                      </span>
                      {s.finished ? (
                        <span className="text-slate-400 dark:text-slate-500">本轨道已上完（{s.totalCount}门）</span>
                      ) : s.course ? (
                        <>
                          <span className="text-slate-400 dark:text-slate-500">
                            {s.takenCount}/{s.totalCount}
                          </span>
                          <span className="flex-1 min-w-0 truncate text-slate-700 dark:text-slate-200">
                            {s.course.content}
                            {s.course.difficulty ? `（${s.course.difficulty}）` : ''}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={<Plus className="h-3.5 w-3.5" />}
                            loading={addingNext === s.course.id}
                            onClick={() => void addNextToPlan(s.course)}
                            title="加到本月规划，保持课程目录关联"
                          >
                            加入规划
                          </Button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {examItems.length > 0 && (
            <div>
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <CalendarDays className="h-3.5 w-3.5" /> 阶测安排（{examItems.length}）
              </div>
              <ExamRows items={examItems} onPatch={patchItem} onRemove={removeItem} onMove={moveItem} />
            </div>
          )}
        </>
      }
      />

      {/* 知识雷达 */}
      <Panel
        title="知识雷达"
        icon={<Target className="h-4 w-4" />}
        enabled={true}
        onToggle={() => {}}
        empty={!knowledgeRadar && !loadingKnowledge}
        body={
          <div className="space-y-4">
            {loadingKnowledge ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
                <span className="ml-2 text-sm text-slate-500 dark:text-slate-400">加载知识图谱中…</span>
              </div>
            ) : knowledgeRadar ? (
              <>
                {/* Tab 切换 */}
                <div className="flex gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1" role="tablist">
                  <button
                    role="tab"
                    aria-selected={activeKnowledgeTab === 'radar'}
                    onClick={() => setActiveKnowledgeTab('radar')}
                    className={cn(
                      'rounded-md px-3 py-1.5 text-xs font-medium transition',
                      activeKnowledgeTab === 'radar'
                        ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    )}
                  >
                    知识雷达
                  </button>
                  <button
                    role="tab"
                    aria-selected={activeKnowledgeTab === 'weak'}
                    onClick={() => setActiveKnowledgeTab('weak')}
                    className={cn(
                      'rounded-md px-3 py-1.5 text-xs font-medium transition',
                      activeKnowledgeTab === 'weak'
                        ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    )}
                  >
                    薄弱点（{weakPoints.length}）
                  </button>
                  <button
                    role="tab"
                    aria-selected={activeKnowledgeTab === 'remedial'}
                    onClick={() => setActiveKnowledgeTab('remedial')}
                    className={cn(
                      'rounded-md px-3 py-1.5 text-xs font-medium transition',
                      activeKnowledgeTab === 'remedial'
                        ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    )}
                  >
                    补缺推荐（{remedialExercises.length}）
                  </button>
                </div>

                {/* 知识雷达图 */}
                {activeKnowledgeTab === 'radar' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      {(['concept', 'skill', 'method', 'habit'] as KnowledgePointCategory[]).map((cat) => (
                        <div
                          key={cat}
                          className="rounded-xl p-4 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                        >
                          <div className="flex items-center gap-2 mb-3">
                            <span
                              className="flex h-6 w-6 items-center justify-center rounded-lg text-xs font-medium"
                              style={{
                                backgroundColor: KNOWLEDGE_CATEGORY_COLORS[cat] + '20',
                                color: KNOWLEDGE_CATEGORY_COLORS[cat],
                              }}
                            >
                              {KNOWLEDGE_CATEGORY_ICONS[cat]}
                            </span>
                            <span className="font-medium text-slate-700 dark:text-slate-200">{KNOWLEDGE_CATEGORY_LABELS[cat]}</span>
                          </div>
                          <div className="space-y-2">
                            {knowledgeRadar[cat].map((point, idx) => (
                              <div key={idx} className="flex items-center gap-2 text-xs">
                                <div className="flex-1 min-w-0">
                                  <div className="flex justify-between mb-0.5">
                                    <span className="truncate text-slate-600 dark:text-slate-300">{point.name}</span>
                                    <span className="text-slate-400 dark:text-slate-500 font-mono">{Math.round(point.mastery)}%</span>
                                  </div>
                                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className="h-full rounded-full transition-all duration-500"
                                      style={{
                                        width: point.mastery + '%',
                                        backgroundColor: KNOWLEDGE_CATEGORY_COLORS[cat],
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            ))}
                            {knowledgeRadar[cat].length === 0 && (
                              <p className="text-xs text-slate-400 dark:text-slate-500 text-center py-2">暂无知识点</p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* 总览统计 */}
                    <div className="grid grid-cols-4 gap-3 text-center">
                      {(['concept', 'skill', 'method', 'habit'] as KnowledgePointCategory[]).map((cat) => {
                        const points = knowledgeRadar[cat];
                        const avg = points.length > 0 ? Math.round(points.reduce((s, p) => s + p.mastery, 0) / points.length) : 0;
                        return (
                          <div key={cat} className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900">
                            <div className="text-2xl font-bold" style={{ color: KNOWLEDGE_CATEGORY_COLORS[cat] }}>{avg}%</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">{KNOWLEDGE_CATEGORY_LABELS[cat]} 平均掌握度</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 薄弱点列表 */}
                {activeKnowledgeTab === 'weak' && (
                  <div className="space-y-2">
                    {weakPoints.length === 0 ? (
                      <div className="flex flex-col items-center py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                        <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                        <p>暂无薄弱点，太棒了！</p>
                      </div>
                    ) : (
                      weakPoints.map((wp, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 hover:ring-brand-200 dark:hover:ring-brand-800/50 transition"
                        >
                          <div className="flex items-start gap-3">
                            <div
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-medium"
                              style={{
                                backgroundColor: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] + '20',
                                color: KNOWLEDGE_CATEGORY_COLORS[wp.point_category],
                              }}
                            >
                              {KNOWLEDGE_CATEGORY_ICONS[wp.point_category]}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-slate-700 dark:text-slate-200 truncate">{wp.point_name}</span>
                                <span
                                  className="px-2 py-0.5 text-[10px] font-medium rounded-full ring-1 ring-inset"
                                  style={{
                                    backgroundColor: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] + '20',
                                    color: KNOWLEDGE_CATEGORY_COLORS[wp.point_category],
                                    borderColor: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] + '40',
                                  }}
                                >
                                  {KNOWLEDGE_CATEGORY_LABELS[wp.point_category]}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                                <span className="flex items-center gap-1">
                                  <span className="font-mono" style={{ color: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] }}>{Math.round(wp.mastery_level)}%</span> 掌握度
                                </span>
                                <span className="flex items-center gap-1 text-amber-600">
                                  ⚠ {wp.evidence_count} 次薄弱记录
                                </span>
                              </div>
                              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{wp.evidence_count}</p>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* 补缺推荐 */}
                {activeKnowledgeTab === 'remedial' && (
                  <div className="space-y-2">
                    {remedialExercises.length === 0 ? (
                      <div className="flex flex-col items-center py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                        <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                        <p>暂无补缺推荐</p>
                      </div>
                    ) : (
                      remedialExercises.map((re, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 hover:ring-brand-200 dark:hover:ring-brand-800/50 transition"
                        >
                          <div className="flex items-start gap-3">
                            <div
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-medium"
                              style={{
                                backgroundColor: KNOWLEDGE_CATEGORY_COLORS.skill + '20',
                                color: KNOWLEDGE_CATEGORY_COLORS.skill,
                              }}
                            >
                              {KNOWLEDGE_CATEGORY_ICONS.skill}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-slate-700 dark:text-slate-200 truncate">{re.content}</span>
                                <span
                                  className="px-2 py-0.5 text-[10px] font-medium rounded-full ring-1 ring-inset"
                                  style={{
                                    backgroundColor: KNOWLEDGE_CATEGORY_COLORS.skill + '20',
                                    color: KNOWLEDGE_CATEGORY_COLORS.skill,
                                    borderColor: KNOWLEDGE_CATEGORY_COLORS.skill + '40',
                                  }}
                                >
                                  {KNOWLEDGE_CATEGORY_LABELS.skill}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{re.content}</p>
                              <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-slate-400 dark:text-slate-500">
                                <span className="flex items-center gap-1">
                                  关联：{re.track}
                                </span>
                                <span className="flex items-center gap-1 text-emerald-600">
                                  {re.seq} 序号
                                </span>
                                <span className="flex items-center gap-1 text-blue-600">
                                  {re.band}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                <p>暂无知识图谱数据</p>
              </div>
            )}
          </div>
        }
      />

      {/* 阶测错因分析 */}
      <Panel
        title="阶测错因分析"
        icon={<AlertCircle className="h-4 w-4" />}
        enabled={true}
        onToggle={() => {}}
        empty={!examAnalysis && !loadingExamAnalysis && !examTrend.length}
        body={
          <div className="space-y-4">
            {loadingExamAnalysis ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
                <span className="ml-2 text-sm text-slate-500 dark:text-slate-400">加载阶测分析中…</span>
              </div>
            ) : examAnalysis ? (
              <>
                {/* Tab 切换 */}
                <div className="flex gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1" role="tablist">
                  <button
                    role="tab"
                    aria-selected={activeExamTab === 'distribution'}
                    onClick={() => setActiveExamTab('distribution')}
                    className={cn(
                      'rounded-md px-3 py-1.5 text-xs font-medium transition',
                      activeExamTab === 'distribution'
                        ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    )}
                  >
                    错因分布
                  </button>
                  <button
                    role="tab"
                    aria-selected={activeExamTab === 'review'}
                    onClick={() => setActiveExamTab('review')}
                    className={cn(
                      'rounded-md px-3 py-1.5 text-xs font-medium transition',
                      activeExamTab === 'review'
                        ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    )}
                  >
                    复习微计划
                  </button>
                  <button
                    role="tab"
                    aria-selected={activeExamTab === 'class-focus'}
                    onClick={() => setActiveExamTab('class-focus')}
                    className={cn(
                      'rounded-md px-3 py-1.5 text-xs font-medium transition',
                      activeExamTab === 'class-focus'
                        ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    )}
                  >
                    全班重点
                  </button>
                </div>

                {/* 错因分布 */}
                {activeExamTab === 'distribution' && (
                  <div className="space-y-4">
                    {/* 一级标签分布 */}
                    <div>
                      <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">一级错因分布</h4>
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                        {Object.entries(MISTAKE_TAG_TAXONOMY).map(([primary, secondaries]) => {
                          const count = examAnalysis.summary.tag_distribution[primary] || 0;
                          const total = examAnalysis.summary.analyzed_questions || 1;
                          const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                          const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                          const icon = MISTAKE_TAG_ICONS[primary] || '•';
                          return (
                            <div key={primary} className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900">
                              <div className="flex items-center gap-2 mb-1">
                                <span className="text-lg">{icon}</span>
                                <span className="font-medium text-slate-700 dark:text-slate-200">{primary}</span>
                              </div>
                              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-500"
                                  style={{
                                    width: pct + '%',
                                    backgroundColor: color.replace('bg-', '').replace('-500', '-500'),
                                  }}
                                />
                              </div>
                              <div className="mt-1 flex items-center justify-between text-xs">
                                <span className="text-slate-500 dark:text-slate-400">{count} / {total} 题</span>
                                <span className="font-mono font-medium" style={{ color: color.replace('bg-', '').replace('-500', '-500') }}>
                                  {pct}%
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* 二级标签分布 */}
                    <div>
                      <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">二级错因明细</h4>
                      <div className="space-y-2">
                        {Object.entries(examAnalysis.summary.secondary_distribution || {}).map(([tag, count]) => {
                          let primaryCategory = '';
                          for (const [primary, secondaries] of Object.entries(MISTAKE_TAG_TAXONOMY)) {
                            if (secondaries.includes(tag)) {
                              primaryCategory = primary;
                              break;
                            }
                          }
                          const color = primaryCategory ? MISTAKE_TAG_COLORS[primaryCategory] : 'bg-slate-500';
                          const total = examAnalysis.summary.analyzed_questions || 1;
                          const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                          return (
                            <div key={tag} className="rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900">
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{tag}</span>
                                <span className="text-xs font-mono font-medium" style={{ color: color.replace('bg-', '').replace('-500', '-500') }}>
                                  {count} 题 ({pct}%)
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: pct + '%',
                                    backgroundColor: color.replace('bg-', '').replace('-500', '-500'),
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* 题目级错因详情 */}
                    <div>
                      <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">题目级错因详情</h4>
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {examAnalysis.analyses.map((a, idx) => (
                          <div key={idx} className="rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900">
                            <div className="flex items-start gap-2">
                              <span className="shrink-0 text-xs font-mono text-slate-400 dark:text-slate-500 w-6">Q{a.question_index + 1}</span>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 mb-1">
                                  <span className="px-1.5 py-0.5 rounded text-[10px] bg-violet-50 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300">{a.question_type}</span>
                                  <span className="text-[10px] text-slate-400 dark:text-slate-500">置信度 {Math.round(a.confidence * 100)}%</span>
                                </div>
                                <div className="flex flex-wrap gap-1 mb-1">
                                  {a.mistake_tags.map((tag, ti) => {
                                    const parts = tag.split(':');
                                    const primary = parts[0];
                                    const secondary = parts[1] || tag;
                                    const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                                    return (
                                      <span
                                        key={ti}
                                        className="px-1.5 py-0.5 rounded text-[10px] font-medium ring-1 ring-inset"
                                        style={{
                                          backgroundColor: color.replace('bg-', '').replace('-500', '-100'),
                                          color: color.replace('bg-', '').replace('-500', '-700'),
                                          borderColor: color.replace('bg-', '').replace('-500', '-300'),
                                        }}
                                      >
                                        {secondary}
                                      </span>
                                    );
                                  })}
                                </div>
                                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{a.root_cause}</p>
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {a.review_actions.map((action, ai) => (
                                    <span
                                      key={ai}
                                      className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-200"
                                    >
                                      {action}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 复习微计划 */}
                {activeExamTab === 'review' && (
                  <div className="space-y-4">
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      基于错因分析生成的个性化复习微计划，建议在下次阶测前完成：
                    </p>
                    <div className="space-y-2">
                      {Object.entries(examAnalysis.summary.tag_distribution || {})
                        .filter(([, count]) => count > 0)
                        .sort(([, a], [, b]) => b - a)
                        .map(([primary, count]) => {
                          const secondaries = MISTAKE_TAG_TAXONOMY[primary] || [];
                          const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                          const icon = MISTAKE_TAG_ICONS[primary] || '•';
                          const reviewTips: Record<string, string[]> = {
                            '概念不清': [
                              '重读教材对应章节，梳理核心定义/公式/定理条件',
                              '制作概念卡片：定义、性质、易混淆点对比',
                              '做同类型基础题 5-8 道，巩固概念应用',
                            ],
                            '技巧缺失': [
                              '复盘典型例题，提炼解题路径/辅助线/换元套路',
                              '专项练习对应技巧题 3-5 道，形成肌肉记忆',
                              '整理「必会技巧」清单，考前速览',
                            ],
                            '审题失误': [
                              '养成「圈画关键条件/单位/问法」习惯，做题前 30 秒必圈画',
                              '练习「逆向验证」：算出答案后代入原题检查',
                              '错题标注「漏读条件/单位/隐含条件」具体类型',
                            ],
                            '计算粗心': [
                              '草稿纸分区书写，竖式计算对齐，符号单独核对',
                              '设「1 分钟心算/笔算自检」环节，专查抄写/符号/进退位',
                              '高频易错计算类型（如二次函数顶点、向量模长）单独专练',
                            ],
                            '表达不规范': [
                              '对照评分标准，补全步骤/格式/单位/结论四要素',
                              '模拟规范作答 2-3 道大题，计时+自评',
                              '建立「扣分清单」：跳步、缺单位、格式错、不写结论',
                            ],
                            '时间管理': [
                              '按「易→中→难」分级，设分级时间上限（易 30%/中 50%/难 20%）',
                              '模拟限时实战，练习「遇难题 3 分钟无思路果断标记跳过」',
                              '预留 8-10 分钟检查时间，优先查高分值题/易错点',
                            ],
                          };
                          const tips = reviewTips[primary] || ['针对性练习相关题型', '复盘错题根因', '考前重点速览'];
                          return (
                            <div key={primary} className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900">
                              <div className="flex items-start gap-2 mb-2">
                                <div
                                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-medium"
                                  style={{
                                    backgroundColor: color.replace('bg-', '').replace('-500', '-100'),
                                    color: color.replace('bg-', '').replace('-500', '-700'),
                                  }}
                                >
                                  {icon}
                                </div>
                                <div className="flex-1">
                                  <div className="flex items-center justify-between">
                                    <span className="font-medium text-slate-700 dark:text-slate-200">{primary}</span>
                                    <span className="text-xs font-mono" style={{ color: color.replace('bg-', '').replace('-500', '-700') }}>
                                      {count} 题
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">涉及二级标签：{secondaries.join('、')}</p>
                                </div>
                              </div>
                              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 pl-4">
                                {tips.map((tip, ti) => (
                                  <li key={ti} className="flex items-start gap-1">
                                    <span className="shrink-0 text-emerald-500">→</span>
                                    <span>{tip}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          );
                        })}
                    </div>
                    {Object.keys(examAnalysis.summary.tag_distribution || {}).length === 0 && (
                      <div className="flex flex-col items-center py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                        <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-400" />
                        <p>暂无明显错因，建议保持现有复习节奏</p>
                      </div>
                    )}
                  </div>
                )}

                {/* 全班重点复习 */}
                {activeExamTab === 'class-focus' && (
                  <div className="space-y-4">
                    {examTrend.length > 0 ? (
                      <>
                        <p className="text-sm text-slate-600 dark:text-slate-300">
                          基于该生历史 {examTrend.length} 次阶测错因趋势，结合本次分析，建议全班重点关注：
                        </p>
                        <div>
                          <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">个人历史高频错因 Top 3</h4>
                          {(() => {
                            const trendAgg: Record<string, number> = {};
                            examTrend.forEach((t) => {
                              Object.entries(t.tag_distribution || {}).forEach(([tag, count]) => {
                                trendAgg[tag] = (trendAgg[tag] || 0) + count;
                              });
                            });
                            return Object.entries(trendAgg)
                              .sort(([, a], [, b]) => b - a)
                              .slice(0, 3);
                          })().map(([tag, count], idx) => {
                            let primaryCategory = '';
                            for (const [primary, secondaries] of Object.entries(MISTAKE_TAG_TAXONOMY)) {
                              if (secondaries.includes(tag)) {
                                primaryCategory = primary;
                                break;
                              }
                            }
                            const color = primaryCategory ? MISTAKE_TAG_COLORS[primaryCategory] : 'bg-slate-500';
                            return (
                              <div key={tag} className="flex items-center gap-2 rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900">
                                <span className="w-6 text-center font-medium text-brand-600">#{idx + 1}</span>
                                <span className="flex-1 text-sm font-medium text-slate-700 dark:text-slate-200">{tag}</span>
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" style={{ maxWidth: '120px' }}>
                                    <div
                                      className="h-full rounded-full"
                                      style={{
                                        width: Math.min(100, (count / (examTrend.length * 3)) * 100) + '%',
                                        backgroundColor: color.replace('bg-', '').replace('-500', '-500'),
                                      }}
                                    />
                                  </div>
                                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 w-16 text-right">{count} 次</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div>
                          <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">本次阶测需警惕的错因（对比历史）</h4>
                          <div className="space-y-2">
                            {Object.entries(examAnalysis.summary.tag_distribution || {})
                              .filter(([, count]) => count > 0)
                              .sort(([, a], [, b]) => b - a)
                              .map(([primary, count]) => {
                                const trendCount = examTrend.reduce((sum, t) => sum + (t.tag_distribution[primary] || 0), 0);
                                const avgTrend = examTrend.length > 0 ? trendCount / examTrend.length : 0;
                                const isRising = count > avgTrend * 1.2;
                                const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                                return (
                                  <div key={primary} className="rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900">
                                    <div className="flex items-center justify-between">
                                      <div className="flex items-center gap-2">
                                        <span
                                          className="px-1.5 py-0.5 rounded text-xs font-medium ring-1 ring-inset"
                                          style={{
                                            backgroundColor: color.replace('bg-', '').replace('-500', '-100'),
                                            color: color.replace('bg-', '').replace('-500', '-700'),
                                            borderColor: color.replace('bg-', '').replace('-500', '-300'),
                                          }}
                                        >
                                          {primary}
                                        </span>
                                        {isRising && (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-red-50 dark:bg-red-900/30 text-red-600 ring-1 ring-red-200">
                                            上升趋势 ⚠
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                                        <span>本次：<span className="font-mono" style={{ color: color.replace('bg-', '').replace('-500', '-700') }}>{count}</span></span>
                                        <span>历史均值：<span className="font-mono">{avgTrend.toFixed(1)}</span></span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                          </div>
                        </div>

                        <div className="rounded-xl p-3 bg-brand-50 ring-1 ring-brand-200 dark:ring-brand-800/50">
                          <h4 className="mb-2 text-xs font-medium text-brand-700 dark:text-brand-300 flex items-center gap-1">
                            <span>💡</span> 建议全班同步行动
                          </h4>
                          <ul className="space-y-1 text-xs text-brand-600">
                            <li>• 针对上升趋势错因，安排 1 节专项复习课或早自习专练</li>
                            <li>• 发布对应类型的「避坑指南」到班级群/学习通，家长协同监督</li>
                            <li>• 下次阶测命题时，同类型题目适当降低难度或增加引导条件</li>
                            <li>• 该生个性化：建议错题本按「一级错因」分类整理，周末专项复盘</li>
                          </ul>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col items-center py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                        <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                        <p>暂无历史阶测数据，无法生成趋势对比</p>
                        <p className="text-xs mt-1">积累 2 次以上阶测后可查看趋势分析</p>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                <AlertCircle className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                <p>暂无阶测错因分析数据</p>
                <p className="text-xs mt-1">添加阶测明细后，系统将自动分析错因分布</p>
              </div>
            )}
          </div>
        }
      />

      <Card>
        <CardBody className="p-5">
          <Textarea
            label="结尾祝福语"
            placeholder="对家长的寄语，导出时会附在文件末尾"
            value={report.farewell}
            onChange={(e) => setReport({ ...report, farewell: e.target.value })}
            onBlur={(e) => void patchText('farewell', e.target.value)}
            rows={3}
          />
        </CardBody>
      </Card>

      {/* 双向引用面板：已加载的报告才有 ID 可建立引用 */}
      {report && (
        <div className="mt-6">
          <ReferencePanel
            entityType="report"
            entityId={report.id}
            currentEntityLabel="本报告"
            onSync={({ targetField, content }) => {
              setReport((previous) => previous ? { ...previous, [targetField]: content } as MonthlyReport : previous);
            }}
          />
        </div>
      )}

      {/* 学生画像面板：报告有学生 ID 才有 ID 可显示画像 */}
      {report?.student_id && (
        <div className="mt-6">
          <StudentProfilePanel
            studentId={report.student_id}
            studentName={report.student_name}
            entityType="report"
            entityId={report.id}
          />
        </div>
      )}

      <CoursePicker
        open={showPicker !== null}
        kind={showPicker || 'plan'}
        subject={report.subject}
        reportGrade={report.grade}
        reportTerm={report.term}
        addedIds={pickerAddedIds}
        onClose={() => setShowPicker(null)}
        onPick={async (courses) => {
          const kind = showPicker || 'plan';
          let base = kind === 'plan' ? nextSeq(planItems) : nextSeq(summaryItems);
          let added = 0;
          for (const c of courses) {
            await addItem(kind, {
              seq: base++,
              content: c.content,
              type: c.type,
              score: c.score,
              difficulty: c.difficulty,
              // 记下来源课程，目录里才能看出「这门课已经给几个学生上过了」
              course_id: c.id,
            });
            added++;
          }
          setShowPicker(null);
          toast.success('已添加 ' + added + ' 门课');
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void deleteAll()}
        loading={deleting}
        title="删除这块报告？"
        description={`${report.student_name} · ${formatYearMonth(report.year_month)} 及其 ${items.length} 条明细会一起删掉，不可恢复。`}
        confirmText="删除"
        danger
      />

      <ConfirmDialog
        open={showImportLastMonth}
        onCancel={() => setShowImportLastMonth(false)}
        onConfirm={() => void importFromLastMonth()}
        loading={importingLastMonth}
        title="从上月规划导入？"
        description="上月规划里的课程会导入到本月总结，并保持课程目录关联。导入后你可以手动调整课程内容。"
        confirmText="导入"
      />

      {/* 方向 F：把这份报告的班级行套用到同班同学 */}
      <Modal
        open={showApplyClass}
        onClose={() => setShowApplyClass(false)}
        title="套用到同班同学"
        description="同一个班（同年级·学科·学期·月份）的学生，总结和规划的公共部分高度相似。写好一份后批量套用，再逐个微调个性部分，省去重复写。"
        size="md"
        footer={
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-400 dark:text-slate-500">
              {classmates.length > 0 ? `将套用到 ${classmates.length} 位同班同学` : '没有同班同学'}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setShowApplyClass(false)}>取消</Button>
              <Button
                icon={<Users className="h-4 w-4" />}
                disabled={classmates.length === 0 || (!copySummary && !copyPlan)}
                loading={applyingClass}
                onClick={() => void applyToClass()}
              >
                套用
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 选要套用哪部分 */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">选择要套用的部分</p>
            <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-500"
                checked={copySummary}
                onChange={(e) => setCopySummary(e.target.checked)}
                disabled={!report?.summary_intro?.trim()}
              />
              <span className="flex-1">
                <span className="block text-sm text-slate-700 dark:text-slate-200">本月总结</span>
                <span className="block text-xs text-slate-400 dark:text-slate-500">
                  {report?.summary_intro?.trim() ? '把这份总结的公共描述套用过去' : '本报告总结为空，无可套用'}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-500"
                checked={copyPlan}
                onChange={(e) => setCopyPlan(e.target.checked)}
                disabled={!report?.plan_intro?.trim()}
              />
              <span className="flex-1">
                <span className="block text-sm text-slate-700 dark:text-slate-200">本月规划</span>
                <span className="block text-xs text-slate-400 dark:text-slate-500">
                  {report?.plan_intro?.trim() ? '把这份规划的公共描述套用过去' : '本报告规划为空，无可套用'}
                </span>
              </span>
            </label>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              课程明细不套用 —— 每个学生的出勤和完成度各自不同，套用后可再逐个微调。
            </p>
          </div>

          {/* 同班同学列表 */}
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">同班同学</p>
            {loadingClassmates ? (
              <p className="text-xs text-slate-400 dark:text-slate-500">查询中…</p>
            ) : classmates.length === 0 ? (
              <p className="text-xs text-slate-400 dark:text-slate-500">
                没有同班同学。只有同年级·学科·学期·月份的报告才会出现在这里。
              </p>
            ) : (
              <ul className="max-h-40 space-y-1 overflow-auto">
                {classmates.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900/50 px-2.5 py-1.5 text-xs">
                    <span className="text-slate-700 dark:text-slate-200">{c.studentName}</span>
                    <span className="text-slate-400 dark:text-slate-500">
                      {c.hasSummary ? '有总结' : '无总结'} · {c.hasPlan ? '有规划' : '无规划'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Modal>

      {/* 草稿历史侧边栏（桌面端） */}
      {showHistoryPanel && (
        <aside className="fixed right-0 top-0 h-full w-96 lg:static lg:h-auto lg:w-auto lg:grid-cols-1" style={{ zIndex: 40 }}>
          <div className="lg:col-span-1">
            <Card className="h-full flex flex-col">
              <CardHeader
                title="草稿历史"
                description="最近 20 条自动保存记录，点击可恢复"
                icon={<Archive className="h-4 w-4" />}
                action={
                  draftHistory.length > 0 ? (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm('确定清空所有草稿历史吗？')) return;
                        try {
                          await api.clearDraftHistory();
                          setDraftHistory([]);
                          toast.success('已清空历史');
                        } catch (err: any) {
                          toast.error('清空失败：' + err.message);
                        }
                      }}
                      className="text-xs text-red-500 hover:underline"
                    >
                      清空全部
                    </button>
                  ) : null
                }
              />
              <div className="flex-1 overflow-y-auto p-4">
                {loadingHistory ? (
                  <div className="flex items-center justify-center h-32">
                    <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
                  </div>
                ) : draftHistory.length === 0 ? (
                  <div className="text-center py-8 text-slate-400 dark:text-slate-500">
                    <History className="mx-auto h-10 w-10 mb-2 opacity-50" />
                    <p className="text-sm">暂无草稿历史</p>
                    <p className="text-xs mt-1">编辑内容时会自动记录</p>
                  </div>
                ) : (
                  <ul className="space-y-3" role="list">
                    {draftHistory.map((item) => (
                      <li
                        key={item.id}
                        onClick={() => restoreDraft(item)}
                        className="group relative p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 ring-1 ring-slate-100 dark:ring-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 hover:ring-slate-200 dark:hover:ring-slate-700 transition-all cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2 pr-8">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-xs mb-1">
                              <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                                {item.payload?.summaryIntro || item.payload?.planIntro || '月度总结/规划草稿'}
                              </span>
                              <span className="text-slate-400 dark:text-slate-500 whitespace-nowrap">
                                {new Date(item.createdAt).toLocaleString('zh-CN')}
                              </span>
                              <span
                                className={cn(
                                  'rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset',
                                  item.source === 'ai'
                                    ? 'bg-purple-50 text-purple-700 dark:text-purple-300 ring-purple-200'
                                    : item.source === 'manual'
                                    ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50'
                                    : 'bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700'
                                )}
                              >
                                {item.source === 'ai' ? 'AI' : item.source === 'manual' ? '手动' : '自动'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                              {item.payload?.summaryIntro
                                ? item.payload.summaryIntro.slice(0, 80) + '…'
                                : item.payload?.planIntro
                                ? item.payload.planIntro.slice(0, 80) + '…'
                                : '无内容预览'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => deleteDraft(item.id, e)}
                            className="absolute right-2 top-2 opacity-0 group-hover:opacity-100 text-slate-300 dark:text-slate-500 hover:text-red-500 transition-opacity p-1"
                            aria-label="删除此历史记录"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
                          <span>点击恢复此版本</span>
                          <RotateCcw className="h-3 w-3" />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          </div>
        </aside>
      )}

      {/* 移动端抽屉遮罩 */}
      {showHistoryPanel && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          onClick={() => setShowHistoryPanel(false)}
          aria-hidden="true"
        >
          <div className="absolute inset-0 bg-black/30" />
        </div>
      )}
    </div>
  );
}

function nextSeq(items: ReportItem[]): number {
  return items.reduce((m, i) => Math.max(m, Number(i.seq) || 0), 0) + 1;
}

function Panel({
  title,
  icon,
  enabled,
  onToggle,
  empty,
  action,
  intro,
  body,
}: {
  title: string;
  icon: React.ReactNode;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  empty: boolean;
  action?: React.ReactNode;
  /** 面板打开后就该一直可见的摘要输入（不能被空状态挡掉） */
  intro?: React.ReactNode;
  body?: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {title}
            <Switch checked={enabled} onChange={onToggle} label={title + '开关'} />
            {!enabled && <Badge tone="neutral">已关闭</Badge>}
          </span>
        }
        icon={icon}
        action={enabled ? action : undefined}
        className="p-4"
      />
      {enabled && (
        <CardBody className="space-y-4 p-4">
          {intro}
          {empty ? (
            <div className="flex flex-col items-center py-8 text-center text-sm text-slate-400 dark:text-slate-500">
              <CheckCircle2 className="mb-2 h-6 w-6 text-slate-300 dark:text-slate-500" />
              还没有内容
            </div>
          ) : (
            body
          )}
        </CardBody>
      )}
    </Card>
  );
}

function ItemTable({
  cols,
  items,
  onPatch,
  onRemove,
  onMove,
}: {
  cols: typeof SUMMARY_COLS;
  items: ReportItem[];
  onPatch: (id: number, field: CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
}) {
  const [batchUpdating, setBatchUpdating] = useState<string | null>(null);

  const batchUpdate = async (field: 'attendance' | 'notes_done' | 'mistakes_done' | 'homework_done', value: string) => {
    if (items.length === 0) return;
    setBatchUpdating(field);
    try {
      await Promise.all(
        items.map((item) => onPatch(item.id, field, value))
      );
    } finally {
      setBatchUpdating(null);
    }
  };

  return (
    <div>
      {/* 批量操作栏（仅当有出勤/作业等列时显示） */}
      {items.length > 1 && cols.some((c) => ['attendance', 'notes_done', 'mistakes_done', 'homework_done'].includes(c.key)) && (
        <div className="flex items-center justify-between mb-2 px-1">
          <span className="text-xs text-slate-400 dark:text-slate-500">
            {items.length} 条课程
          </span>
          <div className="flex items-center gap-1.5">
            {cols.some((c) => c.key === 'attendance') && (
              <button
                type="button"
                onClick={() => void batchUpdate('attendance', '✅️')}
                disabled={batchUpdating !== null}
                className="rounded-lg bg-brand-50 px-2 py-1 text-xs text-brand-600 hover:bg-brand-100 dark:hover:bg-brand-900/50 disabled:opacity-50"
                title="全部标记为已出勤"
              >
                {batchUpdating === 'attendance' ? '处理中…' : '✓ 全部出勤'}
              </button>
            )}
            {cols.some((c) => c.key === 'notes_done') && (
              <button
                type="button"
                onClick={() => void batchUpdate('notes_done', '✅️')}
                disabled={batchUpdating !== null}
                className="rounded-lg bg-brand-50 px-2 py-1 text-xs text-brand-600 hover:bg-brand-100 dark:hover:bg-brand-900/50 disabled:opacity-50"
                title="全部标记为笔记已完成"
              >
                {batchUpdating === 'notes_done' ? '处理中…' : '📝 全部笔记'}
              </button>
            )}
            {cols.some((c) => c.key === 'homework_done') && (
              <button
                type="button"
                onClick={() => void batchUpdate('homework_done', '✅️')}
                disabled={batchUpdating !== null}
                className="rounded-lg bg-brand-50 px-2 py-1 text-xs text-brand-600 hover:bg-brand-100 dark:hover:bg-brand-900/50 disabled:opacity-50"
                title="全部标记为作业已完成"
              >
                {batchUpdating === 'homework_done' ? '处理中…' : '📚 全部作业'}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-700">
      {cols.map((c) =>
        c.list ? (
          <datalist key={'dl-' + c.key} id={`list-${c.list.join()}`}>
            {c.list.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        ) : null
      )}
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-slate-100 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 text-left text-slate-500 dark:text-slate-400">
            {cols.map((c) => (
              <th key={c.key} className="whitespace-nowrap px-2 py-2 font-medium">
                {c.label}
              </th>
            ))}
            <th className="w-20 px-2 py-2 font-medium" />
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={item.id} className="border-b border-slate-50 dark:border-slate-800 last:border-0 hover:bg-brand-50/20">
              {cols.map((c) => (
                <td key={c.key} className={cn('p-0.5', c.width)}>
                  <CellInput
                    value={item[c.key]}
                    type={c.key === 'scheduled_at' ? 'date' : 'text'}
                    list={c.list}
                    ariaLabel={`${item.content || '行'} ${c.label}`}
                    onCommit={(v) => void onPatch(item.id, c.key, v)}
                  />
                </td>
              ))}
              <td className="p-0.5">
                <div className="flex items-center justify-end gap-0.5">
                  <button className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30" disabled={idx === 0} onClick={() => void onMove(item.id, 'up')} aria-label="上移" title="上移">
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                  <button className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30" disabled={idx === items.length - 1} onClick={() => void onMove(item.id, 'down')} aria-label="下移" title="下移">
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  <button className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500" onClick={() => void onRemove(item.id)} aria-label="删除" title="删除">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </div>
  );
}

function ExamRows({
  items,
  onPatch,
  onRemove,
  onMove,
}: {
  items: ReportItem[];
  onPatch: (id: number, field: CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
}) {
  return (
    <div className="space-y-1.5">
      {items.map((item, idx) => (
        <div key={item.id} className="flex items-center gap-2 rounded-xl border border-violet-100 dark:border-violet-900/50 bg-violet-50/40 px-2 py-1">
          <Badge tone="violet" className="shrink-0">
            阶测
          </Badge>
          <div className="min-w-0 flex-1">
            <CellInput value={item.content} ariaLabel="阶测内容" onCommit={(v) => void onPatch(item.id, 'content', v)} />
          </div>
          <div className="w-36 shrink-0">
            <CellInput value={item.scheduled_at} type="date" ariaLabel="阶测时间" onCommit={(v) => void onPatch(item.id, 'scheduled_at', v)} />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-white dark:hover:bg-slate-900 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30" disabled={idx === 0} onClick={() => void onMove(item.id, 'up')} aria-label="上移" title="上移">
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-white dark:hover:bg-slate-900 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30" disabled={idx === items.length - 1} onClick={() => void onMove(item.id, 'down')} aria-label="下移" title="下移">
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-white dark:hover:bg-slate-900 hover:text-red-500" onClick={() => void onRemove(item.id)} aria-label="删除" title="删除">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * 从课程目录挑课。
 *
 * 默认只列这块报告学科的课，学期默认锁在报告自己的学期上——报告是秋季的就不该
 * 往里塞寒假的课，目录那边「引用」也跟着对不上。年级 / 学期 / 类型可以再收窄，
 * 「查看全部」一键放开所有条件。已经加进当前面板的课标灰、不能再选，
 * 免得同一门课在总结里写两遍。
 *
 * 新增：常用课程缓存 - 记录最近使用的课程，下次打开时优先展示
 */

/**
 * localStorage 常用课程条目校验：必须是完整课程对象（id + content 都是合法类型）。
 * 缓存里历史上存过纯 id 数字数组，渲染端一旦当对象用会直接白屏，
 * 所以读取端统一先过这道校验，不合法的条目一律丢弃。
 */
function isRecentCourseEntry(v: unknown): v is CatalogCourseOption {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as CatalogCourseOption).id === 'number' &&
    typeof (v as CatalogCourseOption).content === 'string'
  );
}

function CoursePicker({
  open,
  kind,
  subject,
  reportGrade,
  reportTerm,
  addedIds,
  onClose,
  onPick,
}: {
  open: boolean;
  kind: 'summary' | 'plan';
  subject: string;
  reportGrade: string;
  reportTerm: string;
  addedIds: Set<number>;
  onClose: () => void;
  onPick: (courses: CatalogCourseOption[]) => Promise<void>;
}) {
  const [courses, setCourses] = useState<CatalogCourseOption[]>([]);
  const [total, setTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [type, setType] = useState('');
  const [grade, setGrade] = useState('');
  const [term, setTerm] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [grades, setGrades] = useState<string[]>([]);
  const [terms, setTerms] = useState<string[]>([]);
  const [recentCourses, setRecentCourses] = useState<CatalogCourseOption[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  /** 自动展开标记：「同步」类型无结果时自动放开，避免用户看到空列表 */
  const autoClearedType = useRef(false);

  // 加载常用课程（localStorage 缓存）。存的是完整课程对象，脏数据（含旧版的纯 id 数组）一律过滤
  useEffect(() => {
    if (!open) return;
    const key = `recent-courses-${subject}`;
    try {
      const raw = JSON.parse(localStorage.getItem(key) || '[]');
      const saved = Array.isArray(raw) ? raw.filter(isRecentCourseEntry) : [];
      if (saved.length > 0) {
        setRecentCourses(saved);
        setShowRecent(true);
      }
    } catch {
      // 解析失败忽略
    }
  }, [open, subject]);

  useEffect(() => {
    if (!open) {
      autoClearedType.current = false;
      return;
    }
    setKeyword('');
    setType('同步');
    setGrade(reportGrade);
    setTerm(reportTerm);
    setShowAll(false);
    setPicked(new Set());
    void api
      .request<{ grades: string[]; terms: string[] }>('/catalog/facets')
      .then((r) => {
        setGrades(r.grades || []);
        setTerms(r.terms || []);
      })
      .catch(() => undefined);
  }, [open, reportGrade, reportTerm]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const params = new URLSearchParams({ limit: '5000' });
    // subject 始终带：「查看全部」只放开年级/学期/类型，学科范围不变
    if (subject) params.set('subject', subject);
    if (grade) params.set('grade', grade);
    if (term) params.set('term', term);
    if (type) params.set('type', type);
    if (keyword.trim()) params.set('q', keyword.trim());
    api
      .request<{ courses: CatalogCourseOption[]; total: number; rows: number }>(`/catalog/courses?${params}`)
      .then((r) => {
        setCourses(r.courses || []);
        setTotal(r.total || 0);
        setTruncated((r.rows || 0) < (r.total || 0));
      })
      .catch(() => {
        setCourses([]);
        setTotal(0);
      })
      .finally(() => setLoading(false));
  }, [open, subject, grade, term, type, keyword, showAll]);

  // 「同步」类型无结果时自动放开类型筛选，避免用户看到空列表
  useEffect(() => {
    if (!open || showAll || loading || autoClearedType.current) return;
    if (type === '同步' && total === 0 && courses.length === 0) {
      autoClearedType.current = true;
      setType('');
    }
  }, [open, showAll, loading, type, total, courses]);

  const typeOptions = useMemo(() => Array.from(new Set(courses.map((c) => c.type).filter(Boolean))), [courses]);

  const hasFilter = showAll || !!(subject || grade || term || type || keyword.trim());

  const resetAll = () => {
    setKeyword('');
    setType('');
    setGrade('');
    setTerm('');
    setShowAll(true);
  };

  // 「查看全部」是开关：有收窄就展开到全部课程，已经展开了就收回来。
  // 收回时必须把报告学期重新套回去——不然展开过一次再点回来会变成「全部学期」，
  // 寒假的课又悄悄混进秋季的报告里了。
  const toggleShowAll = () => {
    setKeyword('');
    if (showAll) {
      // 收回：恢复默认筛选（年级 + 学期 + 同步）
      setShowAll(false);
      setType('同步');
      setGrade(reportGrade);
      setTerm(reportTerm);
    } else {
      // 展开：放开所有条件
      setShowAll(true);
      setType('');
      setGrade('');
      setTerm('');
    }
  };

  const scopeText = [
    showAll ? '全部课程' : subject ? subject : '',
    grade,
    type || (showAll ? '' : '全部类型'),
    term || (showAll ? '' : '全部学期'),
  ]
    .filter(Boolean)
    .join(' · ');

  const toggle = (c: CatalogCourseOption) => {
    if (addedIds.has(c.id)) return;
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(c.id)) next.delete(c.id);
      else next.add(c.id);
      return next;
    });
  };

  // 选中课程的候选池：当前筛选结果 + 不在其中的常用课程。
  // 常用课程可能被学期 / 类型筛选挡在列表外，但点它的快捷按钮就是要加它。
  const pickedPool = useMemo(
    () => [...courses, ...recentCourses.filter((rc) => !courses.some((c) => c.id === rc.id))],
    [courses, recentCourses]
  );

  /** 点「添加 N 门」：把选中的课交给回调，并把它们记进常用课程缓存（存完整课程对象） */
  const commitPick = async () => {
    if (picked.size === 0) return;
    setBusy(true);
    try {
      const pickedCourses = pickedPool.filter((c) => picked.has(c.id));
      if (pickedCourses.length > 0) {
        const key = `recent-courses-${subject}`;
        let prev: CatalogCourseOption[] = [];
        try {
          const raw = JSON.parse(localStorage.getItem(key) || '[]');
          if (Array.isArray(raw)) prev = raw.filter(isRecentCourseEntry);
        } catch {
          // 解析失败忽略
        }
        // 新选的排前面 + 去重 + 去已添加的，最多保留 20 个
        const merged = [
          ...pickedCourses,
          ...prev.filter((p) => !pickedCourses.some((c) => c.id === p.id) && !addedIds.has(p.id)),
        ].slice(0, 20);
        localStorage.setItem(key, JSON.stringify(merged));
      }
      await onPick(pickedCourses);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={'从课程目录添加 · ' + (kind === 'plan' ? '规划' : '总结')}
      size="lg"
      footer={
        picked.size > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-200">已选 {picked.size} 门课</span>
              {picked.size > 1 && (
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  {pickedPool.filter((c) => picked.has(c.id)).slice(0, 3).map((c) => c.content).join('、')}
                  {picked.size > 3 && '…'}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>
                取消
              </Button>
              <Button
                icon={<FilePlus2 className="h-4 w-4" />}
                disabled={picked.size === 0}
                loading={busy}
                onClick={() => void commitPick()}
              >
                添加 {picked.size} 门
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-400 dark:text-slate-500">已选 {picked.size} 门课</span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>
                取消
              </Button>
              <Button
                icon={<FilePlus2 className="h-4 w-4" />}
                disabled={picked.size === 0}
                loading={busy}
                onClick={() => void commitPick()}
              >
                添加 {picked.size} 门
              </Button>
            </div>
          </div>
        )
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索课程内容 / 教材 / 难度"
            aria-label="搜索"
          />
          <Select
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="全部学期"
            options={terms.map((t) => ({ value: t, label: t }))}
            aria-label="学期"
          />
          <Select
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            placeholder="全部年级"
            options={grades.map((g) => ({ value: g, label: g }))}
            aria-label="年级"
          />
          <Select
            value={type}
            onChange={(e) => setType(e.target.value)}
            placeholder="全部类型"
            options={typeOptions.map((t) => ({ value: t, label: t }))}
            aria-label="课程类型"
          />
        </div>

        {/* 常用课程快捷栏 */}
        {showRecent && recentCourses.length > 0 && !showAll && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50/50 dark:bg-slate-900/40 p-2">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="mr-1">📌</span>常用课程（点击快速选择）
              </span>
              <button
                type="button"
                onClick={() => setShowRecent(false)}
                className="text-xs text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
              >
                收起
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {recentCourses.map((c) => {
                const isAdded = addedIds.has(c.id);
                const isPicked = picked.has(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={isAdded}
                    onClick={() => toggle(c)}
                    className={cn(
                      'rounded-lg px-2 py-1 text-xs transition',
                      isAdded
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-300 dark:text-slate-500 cursor-not-allowed'
                        : isPicked
                        ? 'bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300 ring-1 ring-brand-300 dark:ring-brand-800/60'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-brand-50'
                    )}
                  >
                    {c.content.length > 20 ? c.content.slice(0, 20) + '…' : c.content}
                    {isAdded && <span className="ml-1 text-[10px]">✓</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-slate-400 dark:text-slate-500">
            {scopeText} · 共 {total} 门{truncated ? '，仅显示前 ' + courses.length + ' 门' : ''}
          </span>
          <Button variant="ghost" size="sm" onClick={() => void toggleShowAll()} aria-label="查看全部课程">
            查看全部
          </Button>
        </div>

        <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-100 dark:border-slate-700">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-400 dark:text-slate-500">加载中…</div>
          ) : courses.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400 dark:text-slate-500">
              这个范围里没有匹配的课程。
              {hasFilter && (
                <button onClick={resetAll} className="ml-1 text-brand-600 hover:underline">
                  查看全部课程
                </button>
              )}
              {!hasFilter && (
                <Link to="/catalog" className="ml-1 text-brand-600 hover:underline">
                  去课程目录导入
                </Link>
              )}
            </div>
          ) : (
            <table className="w-full text-xs">
              <tbody>
                {courses.map((c) => {
                  const added = addedIds.has(c.id);
                  return (
                    <tr
                      key={c.id}
                      className={cn(
                        'border-b border-slate-50 dark:border-slate-800 last:border-0',
                        added ? 'text-slate-300 dark:text-slate-500' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50',
                        picked.has(c.id) && 'bg-brand-50/60 dark:bg-brand-900/30'
                      )}
                      onClick={() => toggle(c)}
                      aria-disabled={added}
                    >
                      <td className="w-8 px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          className="accent-brand-600"
                          checked={picked.has(c.id)}
                          disabled={added}
                          readOnly
                          aria-label="选择"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-slate-700 dark:text-slate-200">
                        {c.content}
                        {added && <span className="ml-1.5 text-[11px] text-slate-300 dark:text-slate-500">已添加</span>}
                      </td>
                      <td className="w-16 px-2 py-1.5 text-slate-400 dark:text-slate-500">{c.term}</td>
                      <td className="w-20 px-2 py-1.5 text-slate-400 dark:text-slate-500">{c.type}</td>
                      <td className="w-16 px-2 py-1.5 text-slate-400 dark:text-slate-500">{c.score}</td>
                      <td className="w-20 px-2 py-1.5 text-slate-400 dark:text-slate-500">{c.difficulty}</td>
                      <td className="w-24 truncate px-2 py-1.5 text-slate-400 dark:text-slate-500">{c.textbook}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  );
}
