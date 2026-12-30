import ConfirmDialog from '../../components/ui/ConfirmDialog';
import { formatYearMonth, type MonthlyReport, type ReportItem } from '../../types/reports';

export function ConfirmDialogs({
  report,
  items,
  confirmDelete,
  setConfirmDelete,
  deleting,
  deleteAll,
  showImportLastMonth,
  setShowImportLastMonth,
  importingLastMonth,
  importFromLastMonth,
}: {
  report: MonthlyReport;
  items: ReportItem[];
  confirmDelete: boolean;
  setConfirmDelete: (v: boolean) => void;
  deleting: boolean;
  deleteAll: () => Promise<void>;
  showImportLastMonth: boolean;
  setShowImportLastMonth: (v: boolean) => void;
  importingLastMonth: boolean;
  importFromLastMonth: () => Promise<void>;
}) {
  return (
    <>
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
    </>
  );
}
