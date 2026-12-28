'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

export interface ExportButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** 传入 label 时作为按钮文字；也可以直接传 children（如带图标）。 */
  label?: string;
}

/** 看板里所有「导出」动作共用的按钮外观：同一边框、圆角、字号与禁用态。 */
export const ExportButton = React.forwardRef<HTMLButtonElement, ExportButtonProps>(
  ({ label, children, className, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      className={cn(
        'inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800',
        className,
      )}
      {...props}
    >
      {children}
      {label}
    </button>
  ),
);
ExportButton.displayName = 'ExportButton';

export default ExportButton;
