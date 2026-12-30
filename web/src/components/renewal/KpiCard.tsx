import React from 'react';
import { cn } from '../../lib/utils';
import Sparkline from './Sparkline';

/** 数据新鲜度：live=1 小时内 recent=1 天内 stale=更旧 unknown=无时间信息 */
export type KpiFreshness = 'live' | 'recent' | 'stale' | 'unknown';

export interface KpiCardProps {
  label: string;
  value: string;
  hint?: string;
  icon?: React.ReactNode;
  /** 进度 0-100；若不传则不显示进度条 */
  progress?: number;
  /** 进度条语义色：根据业务指标自动判断，或显式指定 */
  progressTone?: 'auto' | 'success' | 'warning' | 'danger' | 'neutral' | 'brand';
  /** 趋势：数值为变化百分比，正=上升，负=下降 */
  trend?: { value: number; label: string } | null;
  /** 迷你趋势图数据点（建议 12-24 个点） */
  sparkline?: number[];
  /** 数据新鲜度：'live' | 'recent' | 'stale' | 'unknown' */
  freshness?: KpiFreshness;
  /** 单位后缀（如 '人'、'万'、'%'），显示在数值右侧小字 */
  unit?: string;
  /** 色调主题 */
  tone?: 'brand' | 'emerald' | 'violet' | 'amber' | 'red' | 'sky' | 'slate';
  className?: string;
  /** 传入后整张卡变成可点的按钮（例如点「高危 ≤5h」直接筛出对应明细） */
  onClick?: () => void;
  /** 与 onClick 配套：当前是否处于激活态，仅影响视觉与 aria-pressed */
  pressed?: boolean;
}

const TONES = {
  brand: {
    icon: 'bg-brand-50 text-brand-600',
    bar: 'bg-brand-500',
    value: 'text-slate-800 dark:text-slate-100',
    trend: 'text-brand-600',
    ring: 'ring-brand-500/20',
  },
  emerald: {
    icon: 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600',
    bar: 'bg-emerald-500',
    value: 'text-emerald-600',
    trend: 'text-emerald-600',
    ring: 'ring-emerald-500/20',
  },
  violet: {
    icon: 'bg-violet-50 dark:bg-violet-900/40 text-violet-600',
    bar: 'bg-violet-500',
    value: 'text-violet-600',
    trend: 'text-violet-600',
    ring: 'ring-violet-500/20',
  },
  amber: {
    icon: 'bg-amber-50 dark:bg-amber-900/30 text-amber-600',
    bar: 'bg-amber-500',
    value: 'text-amber-600',
    trend: 'text-amber-600',
    ring: 'ring-amber-500/20',
  },
  red: {
    icon: 'bg-red-50 dark:bg-red-900/30 text-red-600',
    bar: 'bg-red-500',
    value: 'text-red-600',
    trend: 'text-red-600',
    ring: 'ring-red-500/20',
  },
  sky: {
    icon: 'bg-sky-50 dark:bg-sky-900/30 text-sky-600',
    bar: 'bg-sky-500',
    value: 'text-sky-600',
    trend: 'text-sky-600',
    ring: 'ring-sky-500/20',
  },
  slate: {
    icon: 'bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-300',
    bar: 'bg-slate-500',
    value: 'text-slate-600 dark:text-slate-300',
    trend: 'text-slate-600 dark:text-slate-300',
    ring: 'ring-slate-500/20',
  },
} as const;

const PROGRESS_TONES = {
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  danger: 'bg-red-500',
  neutral: 'bg-slate-400',
  brand: 'bg-brand-500',
  auto: 'bg-brand-500',
} as const;

/** 新鲜度只在页头说一次；卡内退化成标签旁的极淡描边圆点，颜色只在需要警觉时出现。 */
const FRESHNESS_CONFIG = {
  live: { dot: 'bg-emerald-500/70', label: '实时', title: '数据为最新上传批次' },
  recent: { dot: 'bg-slate-300 dark:bg-slate-600', label: '近一小时', title: '数据在 1 小时内更新' },
  stale: { dot: 'bg-amber-500', label: '较旧', title: '数据超过 1 小时未更新' },
  unknown: { dot: 'bg-slate-300 dark:bg-slate-600', label: '时间未知', title: '无法确定数据时间' },
} as const;

/**
 * 汇总指标卡 — Phase 2 增强版
 * - 数值更大、视觉层级更清晰
 * - 支持趋势指标（环比/同比）+ 语义色箭头
 * - 进度条支持语义色（达标绿/预警黄/危险红）
 * - 内嵌 Sparkline 迷你趋势图
 * - 数据新鲜度指示器
 * - 单位后缀标准化
 * - 更醒目的图标区域
 */
export default function KpiCard({
  label,
  value,
  hint,
  icon,
  progress,
  progressTone = 'auto',
  trend,
  sparkline,
  freshness = 'unknown',
  unit,
  tone = 'brand',
  className,
  onClick,
  pressed = false,
}: KpiCardProps) {
  const t = TONES[tone];
  const isUnavailable = value === '下月开启' || value === '—';
  const freshnessCfg = FRESHNESS_CONFIG[freshness];

  // 自动推断进度条语义色
  const resolvedProgressTone =
    progressTone === 'auto'
      ? progress !== undefined && progress >= 80
        ? 'success'
        : progress !== undefined && progress >= 60
          ? 'warning'
          : 'danger'
      : progressTone;
  const progressColor = PROGRESS_TONES[resolvedProgressTone];
  // 百分比数字跟着进度条走：brand/neutral 是中性描述，不该被画成红色告警。
  const progressLabelTone =
    resolvedProgressTone === 'success'
      ? 'text-emerald-600 dark:text-emerald-400'
      : resolvedProgressTone === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : resolvedProgressTone === 'danger'
          ? 'text-red-600 dark:text-red-400'
          : 'text-slate-500 dark:text-slate-400';

  // 汇总卡本来只读；带 onClick 时升级成按钮，键盘与读屏都按 <button> 语义处理，
  // 但保留 div 结构以免卡内 <p>/<div> 嵌进 <button> 触发 HTML 嵌套错误。
  const interactiveProps = onClick
    ? {
        role: 'button' as const,
        tabIndex: 0,
        'aria-pressed': pressed,
        onClick,
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onClick();
          }
        },
      }
    : {};

  return (
    <div
      {...interactiveProps}
      className={cn(
        'glass-surface glass-hover flex h-full flex-col rounded-2xl border p-5',
        onClick &&
          'cursor-pointer text-left transition-shadow hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40',
        pressed && 'ring-2 ring-brand-500/60',
        className,
      )}
    >
      <div className="flex flex-1 items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-xs font-medium tracking-wide text-slate-500 dark:text-slate-400">
                {label}
              </span>
              {/* 新鲜度：一行四张卡不再各挂一颗彩色胶囊，改为标签旁的默认灰点，仅 stale 会亮琥珀 */}
              {freshness !== 'recent' && (
                <span
                  className={cn('h-1.5 w-1.5 flex-shrink-0 rounded-full', freshnessCfg.dot)}
                  title={freshnessCfg.title}
                  aria-label={freshnessCfg.label}
                  role="img"
                />
              )}
            </div>
            {icon && (
              <span className={cn('flex-shrink-0 flex h-9 w-9 items-center justify-center rounded-xl', t.icon, t.ring)}>
                {icon}
              </span>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span
              key={value}
              className={cn(
                'chart-number text-3xl font-bold tabular-nums',
                t.value,
                isUnavailable && 'text-slate-500 dark:text-slate-400',
              )}
            >
              {value}
            </span>
            {unit && !isUnavailable && (
              <span className="text-lg font-medium text-slate-500 dark:text-slate-400 self-end mb-1">{unit}</span>
            )}
          </div>
          {hint && (
            <div className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400" title={hint}>
              {hint}
            </div>
          )}
          {trend && (
            <div className="mt-2.5 flex items-center gap-1.5">
              <span
                className={cn(
                  'text-xs font-medium flex items-center gap-0.5',
                  trend.value > 0
                    ? 'text-emerald-600'
                    : trend.value < 0
                      ? 'text-red-600'
                      : 'text-slate-500 dark:text-slate-400',
                )}
              >
                {trend.value > 0 ? (
                  <svg
                    className="h-3 w-3"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    aria-hidden="true"
                  >
                    <path d="M18 15l-6-6-6 6" />
                  </svg>
                ) : trend.value < 0 ? (
                  <svg
                    className="h-3 w-3"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    aria-hidden="true"
                  >
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                ) : (
                  <svg
                    className="h-3 w-3"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14" />
                  </svg>
                )}
                {trend.value > 0 ? '+' : ''}
                {Math.abs(trend.value).toFixed(1)}%
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">{trend.label}</span>
            </div>
          )}
          {/* Sparkline 迷你趋势图 */}
          {sparkline && sparkline.length > 1 && (
            <div className="mt-3" aria-label={`${label} 趋势：${sparkline.join(', ')}`}>
              <Sparkline data={sparkline} tone={tone} width={160} height={36} showDots={false} />
            </div>
          )}
        </div>
      </div>
      {progress !== undefined && !isUnavailable && (
        <div className="mt-3.5">
          <div className="flex items-center justify-between text-[11px] font-medium mb-1">
            <span className="text-slate-500 dark:text-slate-400">进度</span>
            <span className={cn('tabular-nums', progressLabelTone)}>{Math.round(progress)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className={cn('h-full rounded-full transition-all duration-700 ease-out', progressColor)}
              style={{ width: Math.max(0, Math.min(100, progress)) + '%' }}
              role="progressbar"
              aria-valuenow={Math.round(progress)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${label} 完成度 ${Math.round(progress)}%`}
            />
          </div>
        </div>
      )}
    </div>
  );
}
