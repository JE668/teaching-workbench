import { AlertCircle, ListPlus } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import type { UndeliveredCourse } from '../../types/reports';

export function UndeliveredBanner({
  undelivered,
  importingUndelivered,
  onCarryOver,
}: {
  undelivered: UndeliveredCourse[];
  importingUndelivered: boolean;
  onCarryOver: () => void;
}) {
  if (undelivered.length === 0) return null;
  return (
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
        onClick={onCarryOver}
        title="把这批漏上的课顺延到本月总结，保持课程目录关联"
      >
        顺延到本月
      </Button>
    </div>
  );
}
