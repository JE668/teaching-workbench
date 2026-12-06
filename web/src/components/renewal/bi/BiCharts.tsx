import { cn } from '../../../lib/utils';

/** 图表基元：全部用 CSS / SVG 自建，项目没有图表库，避免为几块图引进依赖。 */

export interface DonutDatum {
  label: string;
  value: number;
  color: string;
}

/** 环形图：左侧环 + 右侧图例（占比 + 绝对值），total 为 0 时给灰环而不是空白。 */
export function Donut({
  data,
  centerValue,
  centerLabel,
  size = 168,
  thickness = 18,
}: {
  data: DonutDatum[];
  centerValue: string;
  centerLabel: string;
  size?: number;
  thickness?: number;
}) {
  const total = data.reduce((sum, item) => sum + Math.max(item.value, 0), 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={centerLabel}>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none"
            strokeWidth={thickness} className="stroke-slate-100 dark:stroke-slate-800" />
          {total > 0 && data.map((item) => {
            const value = Math.max(item.value, 0);
            const length = (value / total) * circumference;
            const dash = `${Math.max(length - 2, 0)} ${circumference}`;
            const circle = (
              <circle
                key={item.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={item.color}
                strokeWidth={thickness}
                strokeDasharray={dash}
                strokeDashoffset={-offset}
                strokeLinecap="round"
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            );
            offset += length;
            return circle;
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold tabular-nums text-slate-800 dark:text-slate-100">{centerValue}</span>
          <span className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">{centerLabel}</span>
        </div>
      </div>
      <ul className="w-full space-y-2">
        {data.map((item) => (
          <li key={item.label} className="flex items-center gap-2 text-xs">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
            <span className="flex-1 truncate text-slate-600 dark:text-slate-300">{item.label}</span>
            <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200">{item.value.toLocaleString('zh-CN')}</span>
            <span className="w-11 text-right tabular-nums text-slate-400 dark:text-slate-500">
              {total > 0 ? ((item.value / total) * 100).toFixed(0) + '%' : '—'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 半圆仪表：达成率类指标（现金流 vs 目标）。0-120% 映射到半圆。 */
export function Gauge({
  value,
  label,
  caption,
  size = 220,
}: {
  value: number | null;
  label: string;
  caption?: string;
  size?: number;
}) {
  const ratio = value === null ? 0 : Math.max(0, Math.min(value, 120)) / 120;
  const radius = size / 2 - 16;
  const cx = size / 2;
  const cy = size / 2;
  const arc = Math.PI * radius;
  const color = value === null ? '#94a3b8' : value >= 100 ? '#16a34a' : value >= 80 ? '#f59e0b' : '#ef4444';

  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size / 2 + 18} viewBox={`0 0 ${size} ${size / 2 + 18}`} role="img" aria-label={label}>
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none" strokeWidth={16} strokeLinecap="round"
          className="stroke-slate-100 dark:stroke-slate-800"
        />
        {value !== null && (
          <path
            d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
            fill="none" stroke={color} strokeWidth={16} strokeLinecap="round"
            strokeDasharray={`${arc * ratio} ${arc}`}
          />
        )}
        <text x={cx} y={cy - 14} textAnchor="middle" className="fill-slate-800 dark:fill-slate-100"
          style={{ fontSize: 26, fontWeight: 600 }}>{value === null ? '—' : value.toFixed(1) + '%'}</text>
        <text x={cx} y={cy + 6} textAnchor="middle" className="fill-slate-400 dark:fill-slate-500"
          style={{ fontSize: 11 }}>{label}</text>
      </svg>
      {caption && <p className="-mt-1 text-center text-[11px] text-slate-400 dark:text-slate-500">{caption}</p>}
    </div>
  );
}

export interface StackItem {
  label: string;
  segments: { label: string; value: number; color: string }[];
}

/** 堆叠柱：一年级一根柱，柱内分已续 / 待续。 */
export function StackedColumns({
  items,
  height = 170,
  maxTicks = 3,
  topLabels,
}: {
  items: StackItem[];
  height?: number;
  maxTicks?: number;
  /** 柱顶一行小字，用来补柱高表达不了的比率（例如每科续科率）。 */
  topLabels?: (string | null)[];
}) {
  const totals = items.map(item => item.segments.reduce((sum, seg) => sum + seg.value, 0));
  const max = Math.max(1, ...totals);
  const tickStep = Math.ceil(max / maxTicks / 5) * 5;

  return (
    <div className="flex items-end gap-2">
      <div className="flex flex-col justify-between text-[10px] tabular-nums text-slate-400 dark:text-slate-500"
        style={{ height }}>
        {[0, 1, 2].map(i => (
          <span key={i} className="leading-none">{Math.max(0, max - i * tickStep)}</span>
        ))}
      </div>
      <div className="flex flex-1 items-end gap-2" style={{ height }}>
        {items.map((item, index) => {
          const total = item.segments.reduce((sum, seg) => sum + seg.value, 0);
          const topLabel = topLabels?.[index] ?? null;
          return (
            <div key={item.label} className="group flex h-full flex-1 flex-col justify-end" title={item.label + ' · ' + total + ' 人次'}>
              {topLabel && (
                <span className="mb-1 text-center text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-400">{topLabel}</span>
              )}
              <div className="flex w-full flex-col-reverse overflow-hidden rounded-t-md">
                {item.segments.map((seg) => (
                  <div key={seg.label} style={{ height: (seg.value / max) * (height - 18), backgroundColor: seg.color }}
                    title={seg.label + ' ' + seg.value} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 柱图下方的标签行，与 StackedColumns 的 flex-1 对齐。 */
export function ColumnAxis({ labels }: { labels: string[] }) {
  return (
    <div className="mt-2 flex gap-2 pl-7">
      {labels.map((label) => (
        <span key={label} className="flex-1 truncate text-center text-[10px] text-slate-400 dark:text-slate-500">{label}</span>
      ))}
    </div>
  );
}

/** 双组对比条：同一指标在两个人群上的横向对比（预存 / 未预存）。 */
export function CompareBars({
  rows,
}: {
  rows: { label: string; value: number | null; base: number; color: string; hint?: string }[];
}) {
  const max = Math.max(1, ...rows.map(row => row.value ?? 0));
  return (
    <ul className="space-y-4">
      {rows.map((row) => (
        <li key={row.label}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{row.label}</span>
            <span className="text-sm tabular-nums font-semibold" style={{ color: row.color }}>
              {row.value === null ? '—' : row.value.toFixed(1) + '%'}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className="h-full rounded-full transition-all duration-500"
              style={{ width: ((row.value ?? 0) / max) * 100 + '%', backgroundColor: row.color }} />
          </div>
          {row.hint && <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">{row.hint}</p>}
        </li>
      ))}
    </ul>
  );
}

export function BiStat({ label, value, hint, tone = 'slate' }: {
  label: string; value: string; hint?: string; tone?: 'slate' | 'violet' | 'emerald' | 'amber' | 'sky';
}) {
  const tones = {
    slate: 'text-slate-800 dark:text-slate-100',
    violet: 'text-violet-600 dark:text-violet-400',
    emerald: 'text-emerald-600 dark:text-emerald-400',
    amber: 'text-amber-600 dark:text-amber-400',
    sky: 'text-sky-600 dark:text-sky-400',
  } as const;
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/40">
      <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
      <p className={cn('mt-1 text-lg font-semibold tabular-nums', tones[tone])}>{value}</p>
      {hint && <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">{hint}</p>}
    </div>
  );
}
