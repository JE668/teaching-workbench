'use client';

import { Skeleton } from './Skeleton';
import { cn } from '../../lib/utils';

interface PageSkeletonProps {
  className?: string;
}

export function PageSkeleton({ className }: PageSkeletonProps) {
  return (
    <div className={cn('space-y-6 animate-fade-in', className)}>
      {/* 页面头部骨架 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-10 w-32" />
        </div>
      </div>

      {/* 统计卡片骨架 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-neutral-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-5"
          >
            <div className="flex items-start justify-between">
              <div>
                <Skeleton className="h-4 w-24 mb-2" />
                <Skeleton className="h-8 w-16" />
              </div>
              <Skeleton className="h-12 w-12 rounded-xl" />
            </div>
            <p className="mt-4 h-4 w-3/4" />
          </div>
        ))}
      </div>

      {/* 快捷操作骨架 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="group relative p-4 rounded-2xl border border-neutral-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 transition-all duration-300"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-100 dark:bg-slate-800 mb-3" />
            <h3 className="font-semibold text-slate-800 dark:text-slate-100 mb-1 h-6 w-24" />
            <p className="text-xs text-slate-500 dark:text-slate-400 h-4 w-40" />
            <div className="absolute bottom-3 right-3 h-5 w-5" />
          </div>
        ))}
      </div>

      {/* 主要内容区域骨架 */}
      <div className="grid gap-6 lg:grid-cols-5">
        {/* 待回访 */}
        <div className="lg:col-span-5 rounded-2xl border border-neutral-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-neutral-100 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">待回访</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">超过 N 天没回访的学生</p>
            </div>
            <div className="flex items-center gap-1">
              {[3, 7, 14, 30].map((d) => (
                <button
                  key={d}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors bg-neutral-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-neutral-200 dark:hover:bg-slate-700"
                >
                  {d} 天
                </button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-neutral-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-neutral-50 dark:hover:bg-slate-800"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-900/30 text-xs font-semibold text-amber-600" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-800 dark:text-slate-100 h-5 w-32" />
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400 h-4 w-40" />
                </div>
                <span className="shrink-0 text-xs font-medium px-2 py-1 rounded-full bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300">
                  N 天前
                </span>
                <span className="shrink-0 text-xs font-medium text-brand-600">去回访 →</span>
              </div>
            ))}
          </div>
        </div>

        {/* 近期回访 */}
        <div className="lg:col-span-3 rounded-2xl border border-neutral-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-neutral-100 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">近期回访</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">最新生成的课后反馈</p>
            </div>
            <a
              href="#"
              className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700 dark:hover:text-brand-300"
            >
              全部 <span className="inline-block">→</span>
            </a>
          </div>
          <div className="divide-y divide-neutral-100 dark:divide-slate-800">
            {Array.from({ length: 5 }).map((_, i) => (
              <a
                key={i}
                href="#"
                className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-neutral-50/50"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-50 dark:from-brand-950/40 to-violet-50 dark:to-violet-950/30 text-sm font-semibold text-brand-600 ring-1 ring-brand-100 dark:ring-brand-800/50" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-semibold text-slate-800 dark:text-slate-100 h-5 w-32" />
                    <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                      优秀
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400 h-4 w-40" />
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xs text-slate-500 dark:text-slate-400 h-3" />
                  <p className="mt-0.5 text-[11px] text-slate-300 dark:text-slate-500 h-3" />
                </div>
              </a>
            ))}
          </div>
        </div>

        {/* 学生概览 */}
        <div className="lg:col-span-2 rounded-2xl border border-neutral-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-neutral-100 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">学生概览</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">最近添加的学生</p>
            </div>
            <a
              href="#"
              className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700 dark:hover:text-brand-300"
            >
              全部 <span className="inline-block">→</span>
            </a>
          </div>
          <div className="space-y-1 p-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <a
                key={i}
                href="#"
                className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-neutral-50 dark:hover:bg-slate-800"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 dark:bg-slate-800 text-sm font-semibold text-slate-500 dark:text-slate-400" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-800 dark:text-slate-100 h-5 w-32" />
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400 h-4 w-40" />
                </div>
                <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-neutral-100 dark:bg-slate-800 text-neutral-600">
                  日期
                </span>
              </a>
            ))}
            <a
              href="#"
              className="block text-center text-xs font-medium text-brand-600 hover:text-brand-700 dark:hover:text-brand-300 mt-2"
            >
              查看全部 <span className="inline-block">→</span>
            </a>
          </div>
        </div>
      </div>

      {/* 数据洞察区 */}
      <section aria-label="数据洞察">
        <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100 mb-4">数据洞察</h2>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-gradient-to-br from-brand-50 dark:from-brand-950/40 to-violet-50 dark:to-violet-950/30 p-5 border border-brand-100 dark:border-brand-900">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-brand-700 dark:text-brand-300 uppercase tracking-wider">
                  本周活跃度
                </p>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">87%</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">较上周 +12%</p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-100 dark:bg-brand-900/50">
                <svg className="h-6 w-6 text-brand-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6"
                  />
                </svg>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-emerald-50 dark:from-emerald-950/30 to-green-50 dark:to-green-950/30 p-5 border border-emerald-100 dark:border-emerald-900/60">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300 uppercase tracking-wider">
                  回访完成率
                </p>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">94%</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">本月目标 90% ✓</p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/40">
                <svg className="h-6 w-6 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-amber-50 dark:from-amber-950/30 to-orange-50 dark:to-orange-950/30 p-5 border border-amber-100 dark:border-amber-900/60">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300 uppercase tracking-wider">
                  需关注学生
                </p>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">3</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">1 名从未回访</p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/40">
                <svg className="h-6 w-6 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export default PageSkeleton;
