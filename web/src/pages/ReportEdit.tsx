import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarDays,
  ClipboardList,
  ListPlus,
  PencilLine,
  Plus,
  Sparkles,
  AlertCircle,
  Target,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Textarea } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { ExcelTemplatePanel } from '../components/ExcelTemplatePanel';
import { useDraftHistoryPanel } from '../hooks/useDraftHistoryPanel';
import { useAppCommand } from '../hooks/useAppCommand';
import { getSummaryPlaceholder, getPlanPlaceholder } from '../shared/reportTemplate';
import {
  MonthlyReport,
  ReportItem,
  // 阶测错因分析
} from '../types/reports';

import { Panel, nextSeq } from './report-edit/ReportEditPanels';
import { KnowledgeRadarPanel } from './report-edit/KnowledgeRadarPanel';
import { ExamAnalysisPanel } from './report-edit/ExamAnalysisPanel';
import { MonthlySummaryBody } from './report-edit/MonthlySummaryBody';
import { CoursePlanBody } from './report-edit/CoursePlanBody';
import { ReportEditHeader } from './report-edit/ReportEditHeader';
import { ApplyClassModal } from './report-edit/ApplyClassModal';
import { CoursePicker } from './report-edit/CoursePicker';
import { FooterPanels } from './report-edit/FooterPanels';
import { ConfirmDialogs } from './report-edit/ConfirmDialogs';
import { HistoryPanel } from './report-edit/HistoryPanel';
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
          <MonthlySummaryBody
            aiError={aiError}
            aiField={aiField}
            summaryItems={summaryItems}
            onPatch={patchItem}
            onRemove={removeItem}
            onMove={moveItem}
          />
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
          <CoursePlanBody
            aiError={aiError}
            aiField={aiField}
            planItems={planItems}
            nextCourses={nextCourses}
            addingNext={addingNext}
            examItems={examItems}
            onPatch={patchItem}
            onRemove={removeItem}
            onMove={moveItem}
            onAddNext={addNextToPlan}
          />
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
