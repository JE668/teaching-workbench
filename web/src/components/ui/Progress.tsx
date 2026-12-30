'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

const sizeClasses = {
  sm: 'h-1.5',
  md: 'h-2',
  lg: 'h-3',
};

const variantClasses = {
  default: 'bg-gradient-to-r from-brand-500 to-violet-600',
  success: 'bg-gradient-to-r from-emerald-500 to-green-600',
  warning: 'bg-gradient-to-r from-amber-500 to-orange-500',
  danger: 'bg-gradient-to-r from-red-500 to-red-600',
};

interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: number;
  max?: number;
  showLabel?: boolean;
  variant?: 'default' | 'success' | 'warning' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  label?: string;
}

export function Progress({
  className,
  value = 0,
  max = 100,
  showLabel = false,
  variant = 'default',
  size = 'md',
  label = '进度',
  ...props
}: ProgressProps) {
  const percentage = Math.min(Math.max(value, 0), max);
  const percentageString = `${Math.round((percentage / max) * 100)}%`;

  return (
    <div className={cn('w-full', className)} {...props}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</span>
        {showLabel && <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{percentageString}</span>}
      </div>
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-slate-700',
          sizeClasses[size],
        )}
      >
        <div
          className={cn('h-full rounded-full transition-all duration-500 ease-out', variantClasses[variant])}
          style={{ width: `${percentageString}` }}
        />
      </div>
    </div>
  );
}
