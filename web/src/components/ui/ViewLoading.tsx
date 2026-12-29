import { Loader2 } from 'lucide-react';

/**
 * 看板页签视图的按需加载占位。
 * 只覆盖「这一块 JS 还在下载」的短暂窗口；数据加载中的文案仍由各视图自己给。
 */
export default function ViewLoading({ label }: { label?: string }) {
  return (
    <div
      className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-200 py-16 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400"
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label ? '正在加载' + label + '…' : '正在加载…'}
    </div>
  );
}
