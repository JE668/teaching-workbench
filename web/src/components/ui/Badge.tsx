'use client';

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-neutral-100 dark:bg-slate-800 text-neutral-800 dark:text-slate-200',
        secondary: 'bg-neutral-100 dark:bg-slate-800 text-neutral-700 dark:text-slate-300',
        neutral: 'bg-neutral-100 dark:bg-slate-800 text-neutral-700 dark:text-slate-300',
        destructive: 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300',
        danger: 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300',
        success: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300',
        emerald: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300',
        warning: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300',
        amber: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300',
        info: 'bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300',
        brand: 'bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300',
        violet: 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300',
        outline: 'border border-neutral-300 dark:border-slate-600 bg-transparent text-slate-700 dark:text-slate-200',
      },
      size: {
        default: 'px-2.5 py-0.5 text-xs',
        sm: 'px-2 py-0 text-[10px]',
        lg: 'px-3 py-1 text-sm',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

type BadgeVariant = VariantProps<typeof badgeVariants>['variant'];
type BadgeSize = VariantProps<typeof badgeVariants>['size'];

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement> {
  /** 主属性。tone 是历史别名，与 variant 等价 */
  variant?: BadgeVariant;
  /** 历史别名，等价于 variant */
  tone?: BadgeVariant;
  size?: BadgeSize;
}

const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant, tone, size, ...props }, ref) => {
    return (
      <span
        ref={ref}
        className={cn(badgeVariants({ variant: variant ?? tone, size, className }))}
        {...props}
      />
    );
  }
);
Badge.displayName = 'Badge';

export { Badge, badgeVariants };
