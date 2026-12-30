'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

interface SpinnerProps extends React.HTMLAttributes<HTMLDivElement> {
  size?: 'sm' | 'md' | 'lg';
  color?: 'brand' | 'white' | 'neutral';
}

const sizeClasses = {
  sm: 'h-4 w-4 border-[2px]',
  md: 'h-6 w-6 border-[2px]',
  lg: 'h-8 w-8 border-[3px]',
};

const colorClasses = {
  brand: 'border-brand-500 border-t-transparent',
  white: 'border-white border-t-transparent',
  neutral: 'border-neutral-400 border-t-transparent',
};

export function Spinner({ className, size = 'md', color = 'brand', ...props }: SpinnerProps) {
  return (
    <div
      className={cn(
        'inline-block animate-spin rounded-full',
        'border-solid',
        sizeClasses[size],
        colorClasses[color],
        className,
      )}
      role="status"
      aria-label="加载中"
      {...props}
    >
      <span className="sr-only">加载中...</span>
    </div>
  );
}
