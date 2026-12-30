import type { ReactNode } from 'react';
import { Info } from 'lucide-react';

/**
 * 口径条 —— 每块看板顶部只放一条。
 *
 * 用户反馈「看不清晰」的真实来源不是配色，而是同一屏出现多个分母却都不标口径
 * （330 = 学生×科目人次，225 = 去重学生）。所以每块看板必须自报：分母是谁、
 * 分子是什么、和别的看板差在哪。
 */
export interface CaliberItem {
  label: string;
  value: string;
  note?: string;
}

export function CaliberStrip({ items, note }: { items: CaliberItem[]; note?: string }) {
  return (
    <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 dark:border-slate-700/60 dark:bg-slate-900/60">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-500 shadow-sm dark:bg-slate-800 dark:text-slate-400">
          <Info className="h-3 w-3" aria-hidden />
          口径
        </span>
        <div className="grid flex-1 grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((item) => (
            <div key={item.label} className="min-w-0">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</p>
              <p className="truncate text-sm font-medium text-slate-700 dark:text-slate-200" title={item.value}>
                {item.value}
              </p>
              {item.note && <p className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">{item.note}</p>}
            </div>
          ))}
        </div>
      </div>
      {note && (
        <p className="mt-2 border-t border-slate-200/70 pt-2 text-[11px] leading-4 text-slate-500 dark:border-slate-700/60 dark:text-slate-500">
          {note}
        </p>
      )}
    </div>
  );
}

/** 看板脚注：讲清「为什么这样算」，一句话说完，不铺段落。 */
export function BoardFoot({ children }: { children: ReactNode }) {
  return <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">{children}</p>;
}

export default CaliberStrip;
