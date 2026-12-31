import { CalendarDays, ListPlus, PencilLine, Plus, Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Textarea } from '../../components/ui/Field';
import { getPlanPlaceholder } from '../../shared/reportTemplate';
import type { MonthlyReport, NextCourseSuggestion, ReportItem } from '../../types/reports';
import { Panel } from './ReportEditPanels';
import { CoursePlanBody } from './CoursePlanBody';

export function PlanPanel({
  report,
  planItems,
  examItems,
  nextCourses,
  addingNext,
  loadingNextCourses,
  aiField,
  aiError,
  onToggle,
  onPatch,
  onRemove,
  onMove,
  onAddEmpty,
  onOpenPicker,
  onLoadNext,
  onAddExam,
  onRunAi,
  onIntroChange,
  onIntroBlur,
  onAddNext,
}: {
  report: MonthlyReport;
  planItems: ReportItem[];
  examItems: ReportItem[];
  nextCourses: NextCourseSuggestion[] | null;
  addingNext: number | null;
  loadingNextCourses: boolean;
  aiField: string | null;
  aiError: {
    message: string;
    status?: number;
    detail?: Record<string, unknown> & { error?: string; message?: string };
  } | null;
  onToggle: (v: boolean) => void;
  onPatch: (id: number, field: import('./reportConstants').CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
  onAddEmpty: () => void;
  onOpenPicker: () => void;
  onLoadNext: () => void;
  onAddExam: () => void;
  onRunAi: () => void;
  onIntroChange: (v: string) => void;
  onIntroBlur: (v: string) => void;
  onAddNext: (course: NextCourseSuggestion['course']) => void;
}) {
  return (
    <Panel
      title="课程规划"
      icon={<PencilLine className="h-4 w-4" />}
      enabled={report.plan_enabled}
      onToggle={onToggle}
      empty={planItems.length === 0 && examItems.length === 0}
      action={
        report.plan_enabled && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" icon={<ListPlus className="h-4 w-4" />} onClick={onAddEmpty}>
              加空行
            </Button>
            <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={onOpenPicker}>
              从课程目录添加
            </Button>
            <Button
              variant="outline"
              size="sm"
              icon={<Sparkles className="h-4 w-4" />}
              loading={loadingNextCourses}
              onClick={onLoadNext}
              title="按课程体系的轨道顺序，推荐每条轨道下一门该上的课"
            >
              推荐下一门
            </Button>
            <Button variant="ghost" size="sm" icon={<CalendarDays className="h-4 w-4" />} onClick={onAddExam}>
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
              onClick={onRunAi}
            >
              AI 编写
            </Button>
          }
          placeholder={getPlanPlaceholder()}
          value={report.plan_intro}
          onChange={(e) => onIntroChange(e.target.value)}
          onBlur={(e) => onIntroBlur(e.target.value)}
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
          onPatch={onPatch}
          onRemove={onRemove}
          onMove={onMove}
          onAddNext={onAddNext}
        />
      }
    />
  );
}
