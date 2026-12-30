import { useState } from 'react';
import { api } from '../../api/client';
import { Classmate, MonthlyReport, NextCourseSuggestion, ReportItem, UndeliveredCourse } from '../../types/reports';
import { CARRY_OVER_MARKER } from './reportConstants';
import { copyText } from '../../lib/utils';

type Toast = {
  error: (m: string) => void;
  success: (m: string) => void;
  info: (m: string) => void;
};

type AddItem = (
  kind: 'summary' | 'plan' | 'exam',
  body?: Record<string, unknown>,
) => Promise<ReportItem | null | undefined>;

export function useReportActions(deps: {
  report: MonthlyReport | null;
  items: ReportItem[];
  undelivered: UndeliveredCourse[];
  addItem: AddItem;
  reload: (silent?: boolean) => Promise<void>;
  setUndelivered: React.Dispatch<React.SetStateAction<UndeliveredCourse[]>>;
  setImportingUndelivered: React.Dispatch<React.SetStateAction<boolean>>;
  navigate: (to: string) => void;
  toast: Toast;
}) {
  const { report, undelivered, addItem, reload, navigate, toast, setUndelivered, setImportingUndelivered } = deps;

  const [showPicker, setShowPicker] = useState<'summary' | 'plan' | null>(null);
  const [showImportLastMonth, setShowImportLastMonth] = useState(false);
  const [importingLastMonth, setImportingLastMonth] = useState(false);
  const [nextCourses, setNextCourses] = useState<NextCourseSuggestion[] | null>(null);
  const [loadingNextCourses, setLoadingNextCourses] = useState(false);
  const [addingNext, setAddingNext] = useState<number | null>(null);
  const [showApplyClass, setShowApplyClass] = useState(false);
  const [classmates, setClassmates] = useState<Classmate[]>([]);
  const [loadingClassmates, setLoadingClassmates] = useState(false);
  const [copySummary, setCopySummary] = useState(true);
  const [copyPlan, setCopyPlan] = useState(false);
  const [applyingClass, setApplyingClass] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [creatingParentView, setCreatingParentView] = useState(false);
  const [generatingLessonPlans, setGeneratingLessonPlans] = useState(false);

  async function importFromLastMonth() {
    if (!report || !report.student_id) return;
    setImportingLastMonth(true);
    try {
      const res = await api.request<{ reports: MonthlyReport[] }>(`/reports?studentId=${report.student_id}`);
      const sorted = [...(res.reports || [])].sort((a, b) => a.year_month.localeCompare(b.year_month));
      const currentIndex = sorted.findIndex((r) => r.id === report.id);
      if (currentIndex === -1 || currentIndex === 0) {
        toast.error('没有找到上月的报告');
        return;
      }
      const lastReport = sorted[currentIndex - 1];
      const lastReportData = await api.request<{ report: MonthlyReport; items: ReportItem[] }>(
        `/reports/${lastReport.id}`,
      );
      const planItems = lastReportData.items.filter((i) => i.kind === 'plan');
      if (planItems.length === 0) {
        toast.error('上月的规划里没有课程内容');
        return;
      }
      let added = 0;
      for (const item of planItems) {
        await addItem('summary', {
          content: item.content,
          type: item.type,
          score: item.score,
          difficulty: item.difficulty,
          course_id: item.course_id,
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

  async function carryOverUndelivered() {
    if (!report || undelivered.length === 0) return;
    setImportingUndelivered(true);
    try {
      let added = 0;
      for (const course of undelivered) {
        await addItem('summary', {
          content: CARRY_OVER_MARKER + course.content,
          course_id: course.course_id ?? undefined,
          type: course.type ?? undefined,
          difficulty: course.difficulty ?? undefined,
        });
        added++;
      }
      toast.success('已把 ' + added + ' 门漏上的课顺延到本月总结（已标「上月漏上」）');
      setUndelivered([]);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '顺延失败');
    } finally {
      setImportingUndelivered(false);
    }
  }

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

  async function addNextToPlan(course: NextCourseSuggestion['course']) {
    if (!course) return;
    setAddingNext(course.id);
    const item = await addItem('plan', {
      content: course.content,
      type: course.type,
      difficulty: course.difficulty,
      course_id: course.id,
    });
    setAddingNext(null);
    if (item) {
      toast.success('已把「' + course.content + '」加到本月规划');
      void loadNextCourses();
    }
  }

  async function openApplyClass() {
    if (!report) return;
    setShowApplyClass(true);
    setLoadingClassmates(true);
    try {
      const data = await api.request<{ classmates: Classmate[] }>(`/reports/${report.id}/classmates`);
      setClassmates(data.classmates || []);
      setCopySummary(!!(report.summary_intro && report.summary_intro.trim()));
      setCopyPlan(!!(report.plan_intro && report.plan_intro.trim()));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '查询同班同学失败');
      setClassmates([]);
    } finally {
      setLoadingClassmates(false);
    }
  }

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

  return {
    showPicker,
    setShowPicker,
    showImportLastMonth,
    setShowImportLastMonth,
    importingLastMonth,
    setImportingLastMonth,
    nextCourses,
    setNextCourses,
    loadingNextCourses,
    setLoadingNextCourses,
    addingNext,
    setAddingNext,
    showApplyClass,
    setShowApplyClass,
    classmates,
    setClassmates,
    loadingClassmates,
    setLoadingClassmates,
    copySummary,
    setCopySummary,
    copyPlan,
    setCopyPlan,
    applyingClass,
    setApplyingClass,
    confirmDelete,
    setConfirmDelete,
    deleting,
    setDeleting,
    creatingParentView,
    setCreatingParentView,
    generatingLessonPlans,
    setGeneratingLessonPlans,
    importFromLastMonth,
    carryOverUndelivered,
    loadNextCourses,
    addNextToPlan,
    openApplyClass,
    applyToClass,
    generateLessonPlans,
    createParentViewLink,
    deleteAll,
  };
}
