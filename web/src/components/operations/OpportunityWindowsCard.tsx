import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchOpportunityWindows, type OpsOpportunityBoard, type OpportunityTone } from '../../lib/operations';

const TONE: Record<OpportunityTone, { frame: string; badge: string; value: string }> = {
  urgent: {
    frame: 'border-amber-300 bg-amber-50/70 dark:border-amber-800/70 dark:bg-amber-950/20',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
    value: 'text-amber-700 dark:text-amber-300',
  },
  soon: {
    frame: 'border-sky-200 bg-sky-50/60 dark:border-sky-900/60 dark:bg-sky-950/20',
    badge: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-200',
    value: 'text-sky-700 dark:text-sky-300',
  },
  normal: {
    frame: 'border-slate-200 bg-white/70 dark:border-slate-700 dark:bg-slate-900/40',
    badge: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    value: 'text-slate-900 dark:text-slate-50',
  },
  calm: {
    frame: 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/50 dark:bg-emerald-950/20',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200',
    value: 'text-emerald-700 dark:text-emerald-300',
  },
  muted: {
    frame: 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-900/30',
    badge: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
    value: 'text-slate-500 dark:text-slate-400',
  },
};

/**
 * 经营窗口提醒：把「本周 / 本月哪些节点还能处理、数据里已有多少待办」放在经营页顶部。
 * 纯提醒，不提供自动修改业务数据的按钮；加载失败不遮挡下面的经营总览。
 */
export default function OpportunityWindowsCard({
  onOpenView,
}: {
  onOpenView?: (view: 'weekly' | 'service3s') => void;
}) {
  const [board, setBoard] = useState<OpsOpportunityBoard | null>(null);

  useEffect(() => {
    let alive = true;
    fetchOpportunityWindows()
      .then((next) => {
        if (alive && Array.isArray(next.hints)) setBoard(next);
      })
      .catch(() => {
        /* 提醒是非关键区块：取不到不挡住下面的月度看板 */
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!board || board.hints.length === 0) return null;

  return (
    <section data-testid="opportunity-windows" className="glass-surface rounded-2xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">经营窗口提醒</h2>
          <p className="mt-0.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
            用本地数据提示本周、本月还来得及处理的节点；只做提醒，不自动修改业务数据。
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] tabular-nums text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          今日快照 · {board.today}
        </span>
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {board.hints.map((hint) => {
          const tone = TONE[hint.tone] ?? TONE.normal;
          return (
            <article
              key={hint.key}
              data-testid={'window-' + hint.key}
              className={'flex flex-col rounded-xl border p-3 ' + tone.frame}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className={'inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ' + tone.badge}>
                    {hint.eyebrow}
                  </p>
                  <h3 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-50">{hint.title}</h3>
                </div>
                <p className="shrink-0 text-right">
                  <span className={'block text-2xl font-bold leading-none tabular-nums ' + tone.value}>
                    {hint.value === null ? '待同步' : hint.value}
                  </span>
                  <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    {hint.value === null ? '数据未齐' : hint.unit}
                  </span>
                </p>
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-700 dark:text-slate-200">{hint.summary}</p>
              <p className="mt-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{hint.detail}</p>
              {hint.actionLabel && hint.to && (
                <Link
                  to={hint.to}
                  className="mt-2 self-start text-[11px] font-medium text-brand-700 underline underline-offset-2 hover:text-brand-600 dark:text-brand-300"
                >
                  {hint.actionLabel} →
                </Link>
              )}
              {hint.actionLabel && hint.view && onOpenView && (
                <button
                  type="button"
                  onClick={() => onOpenView(hint.view!)}
                  className="mt-2 self-start text-[11px] font-medium text-brand-700 underline underline-offset-2 hover:text-brand-600 dark:text-brand-300"
                >
                  {hint.actionLabel} →
                </button>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
