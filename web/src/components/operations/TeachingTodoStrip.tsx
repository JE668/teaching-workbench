import { Link } from 'react-router-dom';
import { ArrowRight, ClipboardCheck, BookOpenCheck, GraduationCap, NotebookPen } from 'lucide-react';
import { Card, CardBody } from '../ui/Card';
import type { OpsTeachingServiceBoard, OpsTeachingUnfinishedItem } from '../../lib/operations';
import { isoDateOf, localToday, previousWeekBounds, type DateScope } from './TeachingBreakdown';

/**
 * 我的教学服务待办：把四块未完成收成四张卡，先说清「上周欠了多少、欠在谁手上」，
 * 点一张卡就带着模块和日期口径跳到未完成看板，不用先在矩阵里找格子。
 */
const MODELS = [
  { code: 'feedback', label: '课堂反馈', icon: ClipboardCheck },
  { code: 'evaluate_analysis', label: '阶段测试', icon: GraduationCap },
  { code: 'tutorplan', label: '个辅方案', icon: NotebookPen },
  { code: 'prepare', label: '课前备课', icon: BookOpenCheck },
];

function topTeachers(items: OpsTeachingUnfinishedItem[]): Array<{ teacher: string; missing: number }> {
  const map = new Map<string, number>();
  for (const item of items) {
    if (item.teacher === '—') continue;
    map.set(item.teacher, (map.get(item.teacher) ?? 0) + item.missing);
  }
  return [...map.entries()]
    .map(([teacher, missing]) => ({ teacher, missing }))
    .sort((a, b) => b.missing - a.missing || a.teacher.localeCompare(b.teacher, 'zh-CN'))
    .slice(0, 3);
}

export default function TeachingTodoStrip({
  board,
  onPick,
  onPickTeacher,
  today: todayProp,
}: {
  board: OpsTeachingServiceBoard;
  /** 点卡片时把模块和日期口径交给未完成看板 */
  onPick: (model: string, scope: DateScope) => void;
  /** 点老师名字：只看这位老师在这个模块、这个日期口径下欠的 */
  onPickTeacher?: (model: string, scope: DateScope, teacher: string) => void;
  /** 仅测试用固定时钟 */
  today?: string;
}) {
  const today = todayProp ?? localToday();
  const lastWeek = previousWeekBounds(today);
  const cards = MODELS.map((model) => {
    const items = board.unfinished.items.filter((item) => item.model === model.code);
    const dated = items.map((item) => ({ item, day: isoDateOf(item.date) }));
    const lastWeekItems = dated
      .filter((entry) => entry.day !== null && entry.day >= lastWeek.start && entry.day <= lastWeek.end)
      .map((entry) => entry.item);
    const hasDate = dated.some((entry) => entry.day !== null);
    const scope: DateScope = lastWeekItems.length > 0 ? 'lastweek' : 'all';
    const shown = lastWeekItems.length > 0 ? lastWeekItems : items;
    const teacherCount = new Set(shown.map((item) => item.teacher).filter((name) => name !== '—')).size;
    // 整月条数直接取看板汇总，避免明细只返回部分行时卡片数比看板小
    const summary = board.unfinished.byModel.find((row) => row.code === model.code);
    return {
      ...model,
      total: summary?.count ?? items.length,
      lastWeek: lastWeekItems.length,
      hasDate,
      scope,
      teachers: topTeachers(shown),
      teacherCount,
    };
  });
  const headline = cards.reduce((sum, card) => sum + card.lastWeek, 0);

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
              我的教学服务待办 · 今天先看这几件
            </h3>
            <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
              {headline > 0
                ? '上周还欠 ' +
                  headline +
                  ' 条（课程日期落在 ' +
                  lastWeek.start +
                  ' ~ ' +
                  lastWeek.end +
                  '），点一张卡直接看是谁、哪个学生、哪节课。'
                : '上周没有课程日期落在 ' +
                  lastWeek.start +
                  ' ~ ' +
                  lastWeek.end +
                  ' 的未完成项；下面按整月口径列出还在欠的。'}
            </p>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            共 {board.unfinished.total.toLocaleString('zh-CN')} 条未完成
          </p>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="teaching-todo-strip">
          {cards.map((card) => {
            const Icon = card.icon;
            const empty = card.total === 0;
            return (
              <div
                key={card.code}
                data-testid={'todo-' + card.code}
                className={
                  'rounded-xl border px-3 py-2.5 ' +
                  (empty
                    ? 'border-dashed border-slate-200 opacity-60 dark:border-slate-700'
                    : 'border-slate-200 dark:border-slate-700')
                }
              >
                <button
                  type="button"
                  aria-label={'看' + card.label + '的未完成明细'}
                  disabled={empty}
                  onClick={() => onPick(card.code, card.scope)}
                  className={
                    'w-full text-left ' +
                    (empty ? '' : 'rounded-lg transition-colors hover:text-brand-700 dark:hover:text-brand-300')
                  }
                >
                  <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
                    <Icon className="h-3.5 w-3.5 text-brand-600 dark:text-brand-300" />
                    {card.label}
                  </span>
                  <span className="mt-1.5 block text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                    {card.total.toLocaleString('zh-CN')}
                    <span className="ml-1 text-[11px] font-normal text-slate-500 dark:text-slate-400">条未完成</span>
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                    {empty
                      ? '这个月没有未完成'
                      : card.hasDate
                        ? '上周 ' + card.lastWeek + ' 条 · ' + card.teacherCount + ' 位老师'
                        : '无课程日期 · 按整月待完成'}
                  </span>
                </button>
                {card.teachers.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {card.teachers.map((row) => (
                      <button
                        key={row.teacher}
                        type="button"
                        aria-label={'只看' + card.label + '里 ' + row.teacher + ' 的未完成'}
                        title={'只看 ' + row.teacher + ' 在这个模块欠的 ' + row.missing + ' 条'}
                        onClick={() => onPickTeacher?.(card.code, card.scope, row.teacher)}
                        className="rounded-full border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-500 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-brand-700 dark:hover:bg-brand-900/30 dark:hover:text-brand-300"
                      >
                        {row.teacher} {row.missing}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            课时和续费动作不在这一页：去「续费 · 今日行动」，那边已按每位学管每日配额收敛，其余进本周池。
          </p>
          <Link
            to="/renewal?view=action"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-300"
          >
            需处理课时 / 续费动作
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </CardBody>
    </Card>
  );
}
