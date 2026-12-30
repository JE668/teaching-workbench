import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarDays,
  ClipboardList,
  FileImage,
  FileSpreadsheet,
  ListPlus,
  PencilLine,
  Plus,
  Sparkles,
  Trash2,
  AlertCircle,
  History,
  Users,
  Target,
  Link2,
  NotebookPen,
} from 'lucide-react';
import { api } from '../api/client';
import { Button } from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { Card, CardBody } from '../components/ui/Card';
import { Select, Textarea } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { ReferencePanel } from '../components/ReferencePanel';
import { StudentProfilePanel } from '../components/StudentProfile';
import { ParentViewPushButton } from '../components/ParentViewPushButton';
import { ExcelTemplatePanel } from '../components/ExcelTemplatePanel';
import UnifiedDraftPanel from '../components/UnifiedDraftPanel';
import { DraftHistoryPanel } from '../components/DraftHistoryPanel';
import { useDraftHistoryPanel } from '../hooks/useDraftHistoryPanel';
import { useAppCommand } from '../hooks/useAppCommand';
import { cn, copyText, saveBlob } from '../lib/utils';
import { downloadReportCard, type ReportCardBlock, type ReportCardInput } from '../lib/reportCard';
import { getSummaryPlaceholder, getPlanPlaceholder } from '../shared/reportTemplate';
import {
  Classmate,
  MonthlyReport,
  NextCourseSuggestion,
  ReportItem,
  TERM_OPTIONS,
  UndeliveredCourse,
  formatYearMonth,
  KnowledgeRadarData,
  WeakPoint,
  RemedialExercise,
  // 阶测错因分析
  ExamAnalysisResult,
  StudentMistakeTrendItem,
} from '../types/reports';

import {
  CARRY_OVER_MARKER,
  PLAN_COLS,
  SUMMARY_COLS,
  SUMMARY_DEFAULTS,
  monthLabel,
  nextYearMonth,
  type CellKey,
  yearMonthText,
} from './report-edit/reportConstants';
import { ExamRows, ItemTable, Panel, nextSeq } from './report-edit/ReportEditPanels';
import { KnowledgeRadarPanel } from './report-edit/KnowledgeRadarPanel';
import { ExamAnalysisPanel } from './report-edit/ExamAnalysisPanel';
import { CoursePicker } from './report-edit/CoursePicker';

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
  useAppCommand('exportExcel', () => {
    void downloadExcel();
  });
  useAppCommand('exportCard', downloadCard);
  useAppCommand('aiSummary', () => {
    void runAi('summary');
  });
  useAppCommand('aiPlan', () => {
    void runAi('plan');
  });
  useAppCommand('importLastMonth', () => {
    void importFromLastMonth();
  });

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
  // 阶测错因分析
  const [examAnalysis, setExamAnalysis] = useState<ExamAnalysisResult | null>(null);
  const [examTrend, setExamTrend] = useState<StudentMistakeTrendItem[]>([]);
  const [loadingExamAnalysis, setLoadingExamAnalysis] = useState(false);
  // 草稿历史面板：与课后回访页共用 useDraftHistoryPanel + DraftHistoryPanel，
  // 这里只交代恢复出来的 payload 怎么落回报告状态（总结 / 规划 / 结语 / 明细行）。
  const historyPanel = useDraftHistoryPanel({
    // 历史表是按用户存的，回访草稿也会混进来；报告页只认自己的那几种 payload。
    filter: (item) => {
      const p = item.payload as Record<string, unknown>;
      return !!(p.summaryIntro || p.planIntro || p.items) && !p.form;
    },
    applyRestored: (payload) => {
      const p = payload as {
        summaryIntro?: string;
        planIntro?: string;
        farewell?: string;
        items?: ReportItem[];
      };
      if (p.summaryIntro)
        setReport((prev) => (prev ? ({ ...prev, summaryIntro: p.summaryIntro } as MonthlyReport) : prev));
      if (p.planIntro) setReport((prev) => (prev ? ({ ...prev, planIntro: p.planIntro } as MonthlyReport) : prev));
      if (p.farewell) setReport((prev) => (prev ? ({ ...prev, farewell: p.farewell } as MonthlyReport) : prev));
      if (p.items) setItems(p.items);
    },
    formatTime: (createdAt) => new Date(createdAt).toLocaleString('zh-CN'),
  });

  type AiErrorDetail = { error?: string; message?: string; [key: string]: unknown };
  const [aiError, setAiError] = useState<{ status?: number; detail?: AiErrorDetail; message: string } | null>(null);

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
    [id],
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
        `/reports/${id}/undelivered`,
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
        api.request<ExamAnalysisResult>(
          '/api/exam-analysis/' + report.student_id + '/latest?subject=' + encodeURIComponent(report.subject),
        ),
        api.request<StudentMistakeTrendItem[]>(
          '/api/exam-analysis/student/' + report.student_id + '/trend?subject=' + encodeURIComponent(report.subject),
        ),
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
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('aiGenerate');
        return next;
      },
      { replace: true },
    );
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
    return new Set(items.filter((i) => i.kind === kind && i.course_id != null).map((i) => Number(i.course_id)));
  }, [items, showPicker]);
  const examItems = useMemo(() => items.filter((i) => i.kind === 'exam'), [items]);

  /**
   * 两个区块的月份标题，跟服务端导出 Excel 的算法保持一致。
   * 都以报告自己的 year_month 为准，不从明细取日期 —— 明细排序可手动上移，
   * 取首条会把「9月总结」变成「10月总结」，导出的 Excel 和报告文字会一起错。
   */
  const summaryMonth = useMemo(() => monthLabel(report?.year_month ?? ''), [report?.year_month]);
  const planMonth = useMemo(() => monthLabel(nextYearMonth(report?.year_month ?? '')), [report?.year_month]);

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
      const res = await api.request<{ reports: MonthlyReport[] }>(`/reports?studentId=${report.student_id}`);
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
        `/reports/${lastReport.id}`,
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
      const data = await api.request<{ items: ReportItem[]; moved: boolean }>(`/reports/${report.id}/items/move`, {
        method: 'POST',
        body: JSON.stringify({ itemId, dir }),
      });
      setItems(data.items);
      if (!data.moved) toast.info('已经到顶了');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '排序失败');
    }
  }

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
            // detail 来自服务端 SSE 事件（动态形状），按错误详情结构断言
            const detail = err?.detail as AiErrorDetail | undefined;
            setAiError({
              status,
              detail,
              message: msg,
            });
            toast.error(msg);
          },
        },
        controller.signal,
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
      const data = (await api.post(`/parent-view/report/${report.id}`, {
        expiresDays: 30,
        ...(parentOpenId ? { parentOpenId } : {}),
      })) as {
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
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500 dark:text-slate-400">加载中…</div>
    );
  }
  if (!report) {
    return (
      <div className="space-y-4">
        <Link
          to="/reports"
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-brand-600"
        >
          <ArrowLeft className="h-4 w-4" /> 返回报告列表
        </Link>
        <Card className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          没有找到这块报告，可能已经被删除了
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/reports"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 transition hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="返回列表"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-slate-800 dark:text-slate-100">{report.student_name}</h1>
              <span className="text-sm text-slate-500 dark:text-slate-400">{formatYearMonth(report.year_month)}</span>
              {(report.grade || report.subject) && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {[report.grade, report.subject].filter(Boolean).join(' · ')}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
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
          <ParentViewPushButton disabled={!report.id} loading={creatingParentView} onPush={createParentViewLink} />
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
          <Button variant="outline" size="sm" icon={<FileImage className="h-4 w-4" />} onClick={downloadCard}>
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
          <Button
            variant="outline"
            size="sm"
            icon={<Trash2 className="h-4 w-4 text-red-500" />}
            onClick={() => setConfirmDelete(true)}
          >
            删除报告
          </Button>
          {/* 草稿历史按钮 */}
          <button
            type="button"
            onClick={() => {
              historyPanel.toggle();
            }}
            className={cn(
              'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs shadow-soft ring-1 transition-all duration-200',
              historyPanel.open
                ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50 shadow-soft'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-100 dark:ring-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50',
            )}
            title={historyPanel.open ? '关闭历史面板' : '查看草稿历史（最近 20 条自动保存）'}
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

      {savingText && <div className="text-xs text-slate-500 dark:text-slate-400">正在保存…</div>}

      <Panel
        title="月度总结"
        icon={<ClipboardList className="h-4 w-4" />}
        enabled={report.summary_enabled}
        onToggle={(v) => void patchReport({ summaryEnabled: v })}
        empty={summaryItems.length === 0}
        action={
          report.summary_enabled && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<ListPlus className="h-4 w-4" />}
                onClick={() => void addItem('summary', { seq: nextSeq(summaryItems) })}
              >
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
                        <pre className="mt-1 text-[11px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
                          {JSON.stringify(aiError.detail, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                </div>
              </div>
            )}
            <ItemTable
              cols={SUMMARY_COLS}
              items={summaryItems}
              onPatch={patchItem}
              onRemove={removeItem}
              onMove={moveItem}
            />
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
              <Button
                variant="outline"
                size="sm"
                icon={<ListPlus className="h-4 w-4" />}
                onClick={() => void addItem('plan', { seq: nextSeq(planItems) })}
              >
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
              <Button
                variant="ghost"
                size="sm"
                icon={<CalendarDays className="h-4 w-4" />}
                onClick={() => void addItem('exam', { content: '阶测安排' })}
              >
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
                        <pre className="mt-1 text-[11px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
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
                  <p className="text-xs text-slate-500 dark:text-slate-400">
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
                          <span className="text-slate-500 dark:text-slate-400">本轨道已上完（{s.totalCount}门）</span>
                        ) : s.course ? (
                          <>
                            <span className="text-slate-500 dark:text-slate-400">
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
          <KnowledgeRadarPanel
            data={knowledgeRadar}
            loading={loadingKnowledge}
            weakPoints={weakPoints}
            remedialExercises={remedialExercises}
          />
        }
      />

      {/* 阶测错因分析 */}
      <Panel
        title="阶测错因分析"
        icon={<AlertCircle className="h-4 w-4" />}
        enabled={true}
        onToggle={() => {}}
        empty={!examAnalysis && !loadingExamAnalysis && !examTrend.length}
        body={<ExamAnalysisPanel analysis={examAnalysis} loading={loadingExamAnalysis} trend={examTrend} />}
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
              setReport((previous) =>
                previous ? ({ ...previous, [targetField]: content } as MonthlyReport) : previous,
              );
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
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {classmates.length > 0 ? `将套用到 ${classmates.length} 位同班同学` : '没有同班同学'}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setShowApplyClass(false)}>
                取消
              </Button>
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
                <span className="block text-xs text-slate-500 dark:text-slate-400">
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
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  {report?.plan_intro?.trim() ? '把这份规划的公共描述套用过去' : '本报告规划为空，无可套用'}
                </span>
              </span>
            </label>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              课程明细不套用 —— 每个学生的出勤和完成度各自不同，套用后可再逐个微调。
            </p>
          </div>

          {/* 同班同学列表 */}
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">同班同学</p>
            {loadingClassmates ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">查询中…</p>
            ) : classmates.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                没有同班同学。只有同年级·学科·学期·月份的报告才会出现在这里。
              </p>
            ) : (
              <ul className="max-h-40 space-y-1 overflow-auto">
                {classmates.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900/50 px-2.5 py-1.5 text-xs"
                  >
                    <span className="text-slate-700 dark:text-slate-200">{c.studentName}</span>
                    <span className="text-slate-500 dark:text-slate-400">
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
      <DraftHistoryPanel
        state={historyPanel}
        renderMeta={(item) => {
          const payload = item.payload as { summaryIntro?: string; planIntro?: string };
          return {
            title: payload?.summaryIntro || payload?.planIntro || '月度总结/规划草稿',
            preview: payload?.summaryIntro
              ? payload.summaryIntro.slice(0, 80) + '…'
              : payload?.planIntro
                ? payload.planIntro.slice(0, 80) + '…'
                : '无内容预览',
          };
        }}
      />

      {/* 移动端抽屉遮罩 */}
      {historyPanel.open && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => historyPanel.close()} aria-hidden="true">
          <div className="absolute inset-0 bg-black/30" />
        </div>
      )}
    </div>
  );
}
