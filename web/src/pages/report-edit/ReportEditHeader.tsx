import { Link } from 'react-router-dom';
import { ArrowLeft, FileImage, FileSpreadsheet, History, Link2, NotebookPen, Trash2, Users } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Field';
import { ParentViewPushButton } from '../../components/ParentViewPushButton';
import UnifiedDraftPanel from '../../components/UnifiedDraftPanel';
import { cn } from '../../lib/utils';
import { TERM_OPTIONS, type MonthlyReport, type ReportItem, formatYearMonth } from '../../types/reports';

export function ReportEditHeader({
  report,
  items,
  patchReport,
  generatingLessonPlans,
  generateLessonPlans,
  creatingParentView,
  createParentViewLink,
  exporting,
  downloadExcel,
  downloadCard,
  openApplyClass,
  setConfirmDelete,
  historyOpen,
  onToggleHistory,
  onRestore,
}: {
  report: MonthlyReport;
  items: ReportItem[];
  patchReport: (patch: Partial<MonthlyReport>) => void;
  generatingLessonPlans: boolean;
  generateLessonPlans: () => void;
  creatingParentView: boolean;
  createParentViewLink: (parentOpenId?: string) => Promise<boolean>;
  exporting: boolean;
  downloadExcel: () => void;
  downloadCard: () => void;
  openApplyClass: () => void;
  setConfirmDelete: (v: boolean) => void;
  historyOpen: boolean;
  onToggleHistory: () => void;
  onRestore: (content: { report: MonthlyReport; items: ReportItem[] }) => void;
}) {
  return (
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
        <Button
          variant="outline"
          size="sm"
          icon={<FileImage className="h-4 w-4" />}
          onClick={() => void downloadCard()}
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
        <Button
          variant="outline"
          size="sm"
          icon={<Trash2 className="h-4 w-4 text-red-500" />}
          onClick={() => setConfirmDelete(true)}
        >
          删除报告
        </Button>
        <button
          type="button"
          onClick={() => onToggleHistory()}
          className={cn(
            'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs shadow-soft ring-1 transition-all duration-200',
            historyOpen
              ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50 shadow-soft'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-100 dark:ring-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50',
          )}
          title={historyOpen ? '关闭历史面板' : '查看草稿历史（最近 20 条自动保存）'}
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
            onRestore(content);
          }}
        />
      </div>
    </header>
  );
}
