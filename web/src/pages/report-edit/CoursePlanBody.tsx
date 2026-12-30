import { AlertCircle, CalendarDays, Plus, Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ItemTable, ExamRows } from './ReportEditPanels';
import { PLAN_COLS, type CellKey } from './reportConstants';
import type { NextCourseSuggestion, ReportItem } from '../../types/reports';

export function CoursePlanBody({
  aiError,
  aiField,
  planItems,
  nextCourses,
  addingNext,
  examItems,
  onPatch,
  onRemove,
  onMove,
  onAddNext,
}: {
  aiError: {
    message: string;
    status?: number;
    detail?: { error?: string; message?: string; [key: string]: unknown };
  } | null;
  aiField: string | null;
  planItems: ReportItem[];
  nextCourses: NextCourseSuggestion[] | null;
  addingNext: number | null;
  examItems: ReportItem[];
  onPatch: (id: number, field: CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
  onAddNext: (course: NextCourseSuggestion['course']) => void;
}) {
  return (
    <>
      {aiError && aiField === 'plan' && (
        <div className="mb-3 p-3 rounded-xl bg-red-50 dark:bg-red-900/30 ring-1 ring-red-100 animate-fade-up">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
            <div className="flex-1">
              <p className="text-xs font-medium text-red-700 dark:text-red-300">AI 生成失败</p>
              <p className="mt-1 text-xs text-red-600 font-mono">{aiError.message}</p>
              {aiError.status && <p className="mt-1 text-xs text-red-500">HTTP {aiError.status}</p>}
              {aiError.detail && (
                <details className="mt-2">
                  <summary className="text-xs text-red-500 cursor-pointer underline">查看完整错误详情</summary>
                  <pre className="mt-1 text-[11px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
                    {JSON.stringify(aiError.detail, null, 2)}
                  </pre>
                </details>
              )}
            </div>
          </div>
        </div>
      )}
      <ItemTable cols={PLAN_COLS} items={planItems} onPatch={onPatch} onRemove={onRemove} onMove={onMove} />

      {/* 方向 E：按轨道推荐「下月该上什么」，老师点选确认而非手动翻目录 */}
      {nextCourses !== null && (
        <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-900/50 p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Sparkles className="h-3.5 w-3.5" /> 按轨道推荐 · 下月该上什么
          </div>
          {nextCourses.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              课程目录里没有匹配本报告（年级/学科/学期）的课，先确认目录或报告的年级学科学期。
            </p>
          ) : (
            <ul className="space-y-1.5">
              {nextCourses.map((s) => (
                <li key={s.track || '(未分轨)'} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="w-16 shrink-0 font-medium text-slate-600 dark:text-slate-300">
                    {s.track || '未分轨'}
                  </span>
                  {s.finished ? (
                    <span className="text-slate-500 dark:text-slate-400">本轨道已上完（{s.totalCount}门）</span>
                  ) : s.course ? (
                    <>
                      <span className="text-slate-500 dark:text-slate-400">
                        {s.takenCount}/{s.totalCount}
                      </span>
                      <span className="flex-1 min-w-0 truncate text-slate-700 dark:text-slate-200">
                        {s.course.content}
                        {s.course.difficulty ? `（${s.course.difficulty}）` : ''}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Plus className="h-3.5 w-3.5" />}
                        loading={addingNext === s.course.id}
                        onClick={() => void onAddNext(s.course)}
                        title="加到本月规划，保持课程目录关联"
                      >
                        加入规划
                      </Button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {examItems.length > 0 && (
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <CalendarDays className="h-3.5 w-3.5" /> 阶测安排（{examItems.length}）
          </div>
          <ExamRows items={examItems} onPatch={onPatch} onRemove={onRemove} onMove={onMove} />
        </div>
      )}
    </>
  );
}
