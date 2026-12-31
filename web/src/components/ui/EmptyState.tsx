'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps): React.ReactElement {
  return (
    <div className={cn('flex flex-col items-center justify-center py-14 px-6 text-center', className)}>
      {icon && (
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-neutral-200/60 bg-neutral-50/60 dark:border-slate-700/40 dark:bg-slate-800/40 text-neutral-400 dark:text-slate-500 shadow-sm">
          {typeof icon === 'object' && 'type' in icon
            ? React.cloneElement(icon as React.ReactElement<{ className?: string }>, {
                className: 'h-12 w-12 mx-auto text-neutral-300',
              })
            : icon}
        </div>
      )}
      <h3 className="mb-2 text-lg font-semibold text-slate-900 dark:text-white">{title}</h3>
      {description && <p className="mb-6 text-sm text-slate-500 dark:text-slate-400 max-w-xs">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
