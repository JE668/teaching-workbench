import { api } from '../../api/client';
import { useToast } from '../../components/ui/Toast';
import { SUMMARY_DEFAULTS, type CellKey } from './reportConstants';
import type { MonthlyReport, ReportItem } from '../../types/reports';

export function useReportItems(
  report: MonthlyReport | null,
  setReport: React.Dispatch<React.SetStateAction<MonthlyReport | null>>,
  setItems: React.Dispatch<React.SetStateAction<ReportItem[]>>,
  setSavingText: React.Dispatch<React.SetStateAction<boolean>>,
) {
  const toast = useToast();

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

  return { patchReport, patchText, setIntro, appendIntro, addItem, patchItem, removeItem, moveItem };
}
