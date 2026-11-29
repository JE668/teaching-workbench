'use client';

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-neutral-100 text-neutral-800',
        secondary: 'bg-neutral-100 text-neutral-700',
        neutral: 'bg-neutral-100 text-neutral-700',
        destructive: 'bg-red-100 text-red-700',
        danger: 'bg-red-100 text-red-700',
        success: 'bg-emerald-100 text-emerald-700',
        emerald: 'bg-emerald-100 text-emerald-700',
        warning: 'bg-amber-100 text-amber-700',
        amber: 'bg-amber-100 text-amber-700',
        info: 'bg-sky-100 text-sky-700',
        brand: 'bg-brand-100 text-brand-700',
        violet: 'bg-violet-100 text-violet-700',
        outline: 'border border-neutral-300 bg-transparent text-slate-700',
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
