import { CalendarDays, ClipboardList, ListPlus, Plus, Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Textarea } from '../../components/ui/Field';
import { getSummaryPlaceholder } from '../../shared/reportTemplate';
import type { MonthlyReport, ReportItem } from '../../types/reports';
import { Panel } from './ReportEditPanels';
import { MonthlySummaryBody } from './MonthlySummaryBody';

export function SummaryPanel({
  report,
  summaryItems,
  aiField,
  aiError,
  importingLastMonth,
  onToggle,
  onPatch,
  onRemove,
  onMove,
  onAddEmpty,
  onOpenPicker,
  onOpenImport,
  onRunAi,
  onIntroChange,
  onIntroBlur,
}: {
  report: MonthlyReport;
  summaryItems: ReportItem[];
  aiField: string | null;
  aiError: {
    message: string;
    status?: number;
    detail?: Record<string, unknown> & { error?: string; message?: string };
  } | null;
  importingLastMonth: boolean;
  onToggle: (v: boolean) => void;
  onPatch: (id: number, field: import('./reportConstants').CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
  onAddEmpty: () => void;
  onOpenPicker: () => void;
  onOpenImport: () => void;
  onRunAi: () => void;
  onIntroChange: (v: string) => void;
  onIntroBlur: (v: string) => void;
}) {
  return (
    <Panel
      title="月度总结"
      icon={<ClipboardList className="h-4 w-4" />}
      enabled={report.summary_enabled}
      onToggle={onToggle}
      empty={summaryItems.length === 0}
      action={
        report.summary_enabled && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" icon={<ListPlus className="h-4 w-4" />} onClick={onAddEmpty}>
              加空行
            </Button>
            <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={onOpenPicker}>
              从课程目录添加
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<CalendarDays className="h-4 w-4" />}
              loading={importingLastMonth}
              onClick={onOpenImport}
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
              onClick={onRunAi}
            >
              AI 编写
            </Button>
          }
          placeholder={getSummaryPlaceholder()}
          value={report.summary_intro}
          onChange={(e) => onIntroChange(e.target.value)}
          onBlur={(e) => onIntroBlur(e.target.value)}
          rows={6}
        />
      }
      body={
        <MonthlySummaryBody
          aiError={aiError}
          aiField={aiField}
          summaryItems={summaryItems}
          onPatch={onPatch}
          onRemove={onRemove}
          onMove={onMove}
        />
      }
    />
  );
}
