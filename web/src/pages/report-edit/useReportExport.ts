import { useMemo, useState } from 'react';
import { api } from '../../api/client';
import { useToast } from '../../components/ui/Toast';
import { saveBlob } from '../../lib/utils';
import { downloadReportCard, type ReportCardBlock, type ReportCardInput } from '../../lib/reportCard';
import { monthLabel, nextYearMonth, yearMonthText } from './reportConstants';
import type { MonthlyReport, ReportItem } from '../../types/reports';

export function useReportExport(
  report: MonthlyReport | null,
  summaryItems: ReportItem[],
  planItems: ReportItem[],
  examItems: ReportItem[],
) {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);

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

  return { exporting, cardInput, downloadExcel, downloadCard };
}
