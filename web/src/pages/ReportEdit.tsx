import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Card } from '../components/ui/Card';
import { useToast } from '../components/ui/Toast';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { ExcelTemplatePanel } from '../components/ExcelTemplatePanel';
import { useDraftHistoryPanel } from '../hooks/useDraftHistoryPanel';
import { useAppCommand } from '../hooks/useAppCommand';
import {
  MonthlyReport,
  ReportItem,
  // 阶测错因分析
} from '../types/reports';

import { ReportEditHeader } from './report-edit/ReportEditHeader';
import { nextSeq } from './report-edit/ReportEditPanels';
import { ApplyClassModal } from './report-edit/ApplyClassModal';
import { CoursePicker } from './report-edit/CoursePicker';
import { FooterPanels } from './report-edit/FooterPanels';
import { ConfirmDialogs } from './report-edit/ConfirmDialogs';
import { HistoryPanel } from './report-edit/HistoryPanel';
import { UndeliveredBanner } from './report-edit/UndeliveredBanner';
import { SummaryPanel } from './report-edit/SummaryPanel';
import { PlanPanel } from './report-edit/PlanPanel';
import { RadarPanel } from './report-edit/RadarPanel';
import { ExamPanel } from './report-edit/ExamPanel';
import { useReportExport } from './report-edit/useReportExport';
import { useReportItems } from './report-edit/useReportItems';
import { useReportData } from './report-edit/useReportData';
import { useReportAi } from './report-edit/useReportAi';
import { useReportActions } from './report-edit/useReportActions';

export default function ReportEdit() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();

  const {
    report,
    setReport,
    items,
    setItems,
    loading,
    undelivered,
    setUndelivered,
    importingUndelivered,
    setImportingUndelivered,
    knowledgeRadar,
    weakPoints,
    remedialExercises,
    loadingKnowledge,
    examAnalysis,
    examTrend,
    loadingExamAnalysis,
    reload,
  } = useReportData(id, toast);

  const [savingText, setSavingText] = useState(false);

  // 命令面板「当前页」动作的落点（下面几个都是函数声明，会提升，不受书写顺序影响）
  useAppCommand('exportExcel', () => {
    void downloadExcel();
  });
  useAppCommand('exportCard', () => {
    downloadCard();
  });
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
  // 方向 B：上月规划了、本月却没上的课（由后端比对得出），提示老师一键顺延
  // 方向 E：按轨道推荐「下月该上什么」，老师从手动翻目录变点选确认
  // 方向 F：把这份报告的班级行套用到同班同学
  // 知识图谱（知识雷达）
  // 阶测错因分析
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

  // 请求序号：切换报告 id 时旧响应可能后到，必须丢弃（否则 B 页显示 A 的内容）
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

  const examItems = useMemo(() => items.filter((i) => i.kind === 'exam'), [items]);

  const { exporting, downloadExcel, downloadCard } = useReportExport(report, summaryItems, planItems, examItems);

  const { patchReport, patchText, setIntro, appendIntro, addItem, patchItem, removeItem, moveItem } = useReportItems(
    report,
    setReport,
    setItems,
    setSavingText,
  );

  const { runAi, aiField, aiError } = useReportAi(report, summaryItems, planItems, setIntro, appendIntro, patchText);

  const {
    showPicker,
    setShowPicker,
    showImportLastMonth,
    setShowImportLastMonth,
    importingLastMonth,
    nextCourses,
    loadingNextCourses,
    addingNext,
    showApplyClass,
    setShowApplyClass,
    classmates,
    loadingClassmates,
    copySummary,
    setCopySummary,
    copyPlan,
    setCopyPlan,
    applyingClass,
    confirmDelete,
    setConfirmDelete,
    deleting,
    creatingParentView,
    generatingLessonPlans,
    importFromLastMonth,
    carryOverUndelivered,
    loadNextCourses,
    addNextToPlan,
    openApplyClass,
    applyToClass,
    generateLessonPlans,
    createParentViewLink,
    deleteAll,
  } = useReportActions({
    report,
    items,
    undelivered,
    addItem,
    reload,
    navigate,
    toast,
    setUndelivered,
    setImportingUndelivered,
  });

  const pickerAddedIds = useMemo(() => {
    const kind = showPicker || 'plan';
    return new Set(items.filter((i) => i.kind === kind && i.course_id != null).map((i) => Number(i.course_id)));
  }, [items, showPicker]);

  useUnsavedGuard(savingText || aiField !== null);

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
      <ReportEditHeader
        report={report}
        items={items}
        patchReport={patchReport}
        generatingLessonPlans={generatingLessonPlans}
        generateLessonPlans={() => void generateLessonPlans()}
        creatingParentView={creatingParentView}
        createParentViewLink={createParentViewLink}
        exporting={exporting}
        downloadExcel={() => void downloadExcel()}
        downloadCard={() => void downloadCard()}
        openApplyClass={() => void openApplyClass()}
        setConfirmDelete={setConfirmDelete}
        historyOpen={historyPanel.open}
        onToggleHistory={() => historyPanel.toggle()}
        onRestore={(content) => {
          setReport(content.report);
          setItems(content.items);
        }}
      />

      {report.id ? <ExcelTemplatePanel reportId={report.id} /> : null}

      <UndeliveredBanner
        undelivered={undelivered}
        importingUndelivered={importingUndelivered}
        onCarryOver={() => void carryOverUndelivered()}
      />

      {savingText && <div className="text-xs text-slate-500 dark:text-slate-400">正在保存…</div>}

      <SummaryPanel
        report={report}
        summaryItems={summaryItems}
        aiField={aiField}
        aiError={aiError}
        importingLastMonth={importingLastMonth}
        onToggle={(v) => void patchReport({ summaryEnabled: v })}
        onPatch={patchItem}
        onRemove={removeItem}
        onMove={moveItem}
        onAddEmpty={() => void addItem('summary', { seq: nextSeq(summaryItems) })}
        onOpenPicker={() => setShowPicker('summary')}
        onOpenImport={() => setShowImportLastMonth(true)}
        onRunAi={() => void runAi('summary')}
        onIntroChange={(v) => setReport({ ...report, summary_intro: v })}
        onIntroBlur={(v) => void patchText('summary_intro', v)}
      />
      <PlanPanel
        report={report}
        planItems={planItems}
        examItems={examItems}
        nextCourses={nextCourses}
        addingNext={addingNext}
        loadingNextCourses={loadingNextCourses}
        aiField={aiField}
        aiError={aiError}
        onToggle={(v) => void patchReport({ planEnabled: v })}
        onPatch={patchItem}
        onRemove={removeItem}
        onMove={moveItem}
        onAddEmpty={() => void addItem('plan', { seq: nextSeq(planItems) })}
        onOpenPicker={() => setShowPicker('plan')}
        onLoadNext={() => void loadNextCourses()}
        onAddExam={() => void addItem('exam', { content: '阶测安排' })}
        onRunAi={() => void runAi('plan')}
        onIntroChange={(v) => setReport({ ...report, plan_intro: v })}
        onIntroBlur={(v) => void patchText('plan_intro', v)}
        onAddNext={(course) => void addNextToPlan(course)}
      />
      <RadarPanel
        data={knowledgeRadar}
        loading={loadingKnowledge}
        weakPoints={weakPoints}
        remedialExercises={remedialExercises}
      />

      <ExamPanel analysis={examAnalysis} loading={loadingExamAnalysis} trend={examTrend} />
      <FooterPanels
        report={report}
        onFarewellChange={(value) => setReport((previous) => (previous ? { ...previous, farewell: value } : previous))}
        onFarewellBlur={(value) => void patchText('farewell', value)}
        onSyncReference={(targetField, content) =>
          setReport((previous) => (previous ? ({ ...previous, [targetField]: content } as MonthlyReport) : previous))
        }
      />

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

      <ConfirmDialogs
        report={report}
        items={items}
        confirmDelete={confirmDelete}
        setConfirmDelete={setConfirmDelete}
        deleting={deleting}
        deleteAll={deleteAll}
        showImportLastMonth={showImportLastMonth}
        setShowImportLastMonth={setShowImportLastMonth}
        importingLastMonth={importingLastMonth}
        importFromLastMonth={importFromLastMonth}
      />

      {/* 方向 F：把这份报告的班级行套用到同班同学 */}
      <ApplyClassModal
        open={showApplyClass}
        onClose={() => setShowApplyClass(false)}
        report={report}
        classmates={classmates}
        loadingClassmates={loadingClassmates}
        applyingClass={applyingClass}
        copySummary={copySummary}
        copyPlan={copyPlan}
        setCopySummary={setCopySummary}
        setCopyPlan={setCopyPlan}
        applyToClass={() => void applyToClass()}
      />

      {/* 草稿历史侧边栏（桌面端） */}
      <HistoryPanel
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
    </div>
  );
}
