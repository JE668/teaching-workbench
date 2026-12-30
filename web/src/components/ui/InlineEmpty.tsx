'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

interface InlineEmptyProps {
  icon?: React.ReactNode;
  title: string;
  hint?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/**
 * 看板卡片内的紧凑空态：一行主说明、一行可操作的下一步，不占一屏。
 * 整页无数据时仍用 EmptyState。
 */
export function InlineEmpty({ icon, title, hint, action, className }: InlineEmptyProps): React.ReactElement {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-200 bg-slate-50/40 px-4 py-5 text-center dark:border-slate-800 dark:bg-slate-900/30',
        className,
      )}
    >
      <div className="flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
        {icon}
        <span>{title}</span>
      </div>
      {hint && <p className="max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p>}
      {action && <div className="mt-1 text-xs">{action}</div>}
    </div>
  );
}

export default InlineEmpty;
