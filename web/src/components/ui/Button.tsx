'use client';

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.99]',
  {
    variants: {
      variant: {
        default: 'bg-brand-600 text-white hover:bg-brand-700 shadow-sm',
        primary: 'bg-brand-600 text-white hover:bg-brand-700 shadow-sm btn-sheen btn-glow-primary',
        destructive: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
        danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
        outline:
          'border border-neutral-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-neutral-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white',
        secondary:
          'bg-neutral-100 dark:bg-slate-800 text-slate-900 dark:text-white hover:bg-neutral-200 dark:hover:bg-slate-700',
        ghost: 'hover:bg-neutral-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white',
        link: 'text-brand-600 underline-offset-4 hover:underline',
        success: 'bg-emerald-600 text-white hover:bg-emerald-700',
        warning: 'bg-amber-600 text-white hover:bg-amber-700',
        gradient:
          'bg-gradient-to-r from-brand-600 to-violet-600 text-white shadow-lg hover:from-brand-700 hover:to-violet-700 btn-sheen btn-glow-primary',
      },
      size: {
        default: 'h-10 px-4 py-2',
        md: 'h-10 px-4 py-2',
        sm: 'h-9 rounded-lg px-3 text-xs',
        lg: 'h-11 rounded-xl px-5 text-base',
        xl: 'h-12 rounded-2xl px-6 text-lg',
        icon: 'h-10 w-10',
        iconSm: 'h-8 w-8',
        iconLg: 'h-12 w-12',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

type ButtonVariant = VariantProps<typeof buttonVariants>['variant'];
type ButtonSize = VariantProps<typeof buttonVariants>['size'];

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  loading?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: React.ReactNode;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading, disabled, children, icon, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading}
        {...props}
      >
        {loading ? (
          <>
            <svg
              className="mr-2 h-4 w-4 animate-spin"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
            >
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M12 2a10 10 0 0 1 10 10" />
            </svg>
            <span>加载中...</span>
          </>
        ) : (
          <>
            {icon && <span className="mr-2">{icon}</span>}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
