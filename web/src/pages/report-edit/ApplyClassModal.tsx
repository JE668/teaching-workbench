import { Users } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';
import type { Classmate, MonthlyReport } from '../../types/reports';

export function ApplyClassModal({
  open,
  onClose,
  report,
  classmates,
  loadingClassmates,
  applyingClass,
  copySummary,
  copyPlan,
  setCopySummary,
  setCopyPlan,
  applyToClass,
}: {
  open: boolean;
  onClose: () => void;
  report: MonthlyReport | null;
  classmates: Classmate[];
  loadingClassmates: boolean;
  applyingClass: boolean;
  copySummary: boolean;
  copyPlan: boolean;
  setCopySummary: (v: boolean) => void;
  setCopyPlan: (v: boolean) => void;
  applyToClass: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="套用到同班同学"
      description="同一个班（同年级·学科·学期·月份）的学生，总结和规划的公共部分高度相似。写好一份后批量套用，再逐个微调个性部分，省去重复写。"
      size="md"
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {classmates.length > 0 ? `将套用到 ${classmates.length} 位同班同学` : '没有同班同学'}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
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
  );
}
