import { useState } from 'react';
import { cn } from '../../../lib/utils';
import { pct2 } from '../../../lib/percent';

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
  onPick,
  formatValue,
}: {
  data: DonutDatum[];
  centerValue: string;
  centerLabel: string;
  size?: number;
  thickness?: number;
  /** 点图例里的某一段，带着这一段的名字回调，用来弹明细 */
  onPick?: (label: string) => void;
  /** 图例绝对值怎么印：金额要跟全站一样写成万元，人数直接印数字 */
  formatValue?: (value: number) => string;
}) {
  const total = data.reduce((sum, item) => sum + Math.max(item.value, 0), 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="chart-pop relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={centerLabel}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={thickness}
            className="stroke-slate-100 dark:stroke-slate-800"
          />
          {total > 0 &&
            data.map((item) => {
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
          <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{centerLabel}</span>
        </div>
      </div>
      <ul className="w-full space-y-2">
        {data.map((item) => (
          <li
            key={item.label}
            onClick={onPick ? () => onPick(item.label) : undefined}
            role={onPick ? 'button' : undefined}
            tabIndex={onPick ? 0 : undefined}
            aria-label={
              onPick
                ? item.label + '，' + (formatValue ?? ((value: number) => value.toLocaleString('zh-CN')))(item.value)
                : undefined
            }
            onKeyDown={
              onPick
                ? (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onPick(item.label);
                  }
                : undefined
            }
            className={cn(
              'flex items-center gap-2 rounded-lg px-1 py-0.5 text-xs',
              onPick &&
                'cursor-pointer transition-colors hover:bg-slate-50 hover:ring-1 hover:ring-brand-200 dark:hover:bg-slate-800/60 dark:hover:ring-brand-800',
            )}
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
            <span className="flex-1 truncate text-slate-600 dark:text-slate-300">{item.label}</span>
            <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200">
              {(formatValue ?? ((value: number) => value.toLocaleString('zh-CN')))(item.value)}
            </span>
            <span className="w-11 text-right tabular-nums text-slate-500 dark:text-slate-400">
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
  onPick,
}: {
  value: number | null;
  label: string;
  caption?: string;
  size?: number;
  onPick?: () => void;
}) {
  const ratio = value === null ? 0 : Math.max(0, Math.min(value, 120)) / 120;
  const radius = size / 2 - 16;
  const cx = size / 2;
  const cy = size / 2;
  const arc = Math.PI * radius;
  const color = value === null ? '#94a3b8' : value >= 100 ? '#16a34a' : value >= 80 ? '#f59e0b' : '#ef4444';

  return (
    <div
      className={cn('chart-pop flex flex-col items-center', onPick && 'cursor-pointer')}
      onClick={onPick}
      title={onPick ? '点击查看明细' : undefined}
    >
      <svg width={size} height={size / 2 + 18} viewBox={`0 0 ${size} ${size / 2 + 18}`} role="img" aria-label={label}>
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          strokeWidth={16}
          strokeLinecap="round"
          className="stroke-slate-100 dark:stroke-slate-800"
        />
        {value !== null && (
          <path
            d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
            fill="none"
            stroke={color}
            strokeWidth={16}
            strokeLinecap="round"
            strokeDasharray={`${arc * ratio} ${arc}`}
          />
        )}
        <text
          x={cx}
          y={cy - 14}
          textAnchor="middle"
          className="fill-slate-800 dark:fill-slate-100"
          style={{ fontSize: 26, fontWeight: 600 }}
        >
          {pct2(value)}
        </text>
        <text
          x={cx}
          y={cy + 6}
          textAnchor="middle"
          className="fill-slate-400 dark:fill-slate-500"
          style={{ fontSize: 11 }}
        >
          {label}
        </text>
      </svg>
      {caption && <p className="-mt-1 text-center text-[11px] text-slate-500 dark:text-slate-400">{caption}</p>}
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
  onPick,
  formatValue,
  unit = '人次',
}: {
  items: StackItem[];
  height?: number;
  maxTicks?: number;
  /** 柱顶一行小字，用来补柱高表达不了的比率（例如每科续科率）。 */
  topLabels?: (string | null)[];
  /** 点某根柱，带着该柱的名字回调（年级 / 科目名），用来弹明细 */
  onPick?: (label: string) => void;
  /** 刻度与悬停文字用同一个格式化函数（金额 / 课时都得换个单位写法），默认直接印数字 */
  formatValue?: (value: number) => string;
  /** 悬停文字里的量词，默认「人次」 */
  unit?: string;
}) {
  const totals = items.map((item) => item.segments.reduce((sum, seg) => sum + seg.value, 0));
  const max = Math.max(1, ...totals);
  const tickStep = Math.ceil(max / maxTicks / 5) * 5;
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  return (
    <div className="relative">
      <div className="flex items-end gap-2">
        <div
          className="flex flex-col justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
          style={{ height }}
        >
          {[0, 1, 2].map((i) => (
            <span key={i} className="leading-none">
              {(() => {
                // 求和出来的课时常是 5541.799999999999 这种，刻度上直接印会被当成精确数
                const tick = Math.max(0, Math.round((max - i * tickStep) * 10) / 10);
                return formatValue ? formatValue(tick) : tick.toLocaleString('zh-CN');
              })()}
            </span>
          ))}
        </div>
        <div className="flex flex-1 items-end gap-2" style={{ height }}>
          {items.map((item, index) => {
            const total = item.segments.reduce((sum, seg) => sum + seg.value, 0);
            const topLabel = topLabels?.[index] ?? null;
            return (
              <div
                key={item.label}
                onMouseEnter={() => setHoverIndex(index)}
                onMouseLeave={() => setHoverIndex((current) => (current === index ? null : current))}
                onFocus={() => setHoverIndex(index)}
                onBlur={() => setHoverIndex((current) => (current === index ? null : current))}
                onClick={onPick ? () => onPick(item.label) : undefined}
                role={onPick ? 'button' : undefined}
                tabIndex={onPick ? 0 : undefined}
                aria-label={
                  onPick ? item.label + '，' + (formatValue ? formatValue(total) : total) + ' ' + unit : undefined
                }
                onKeyDown={
                  onPick
                    ? (event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        onPick(item.label);
                      }
                    : undefined
                }
                className={cn(
                  'group relative flex h-full min-w-0 flex-1 flex-col justify-end rounded-md',
                  onPick && 'cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50',
                )}
                title={
                  item.label +
                  ' · ' +
                  (formatValue ? formatValue(total) : total) +
                  ' ' +
                  unit +
                  (onPick ? ' · 点击看明细' : '')
                }
              >
                {hoverIndex === index && (
                  <div
                    data-testid="stacked-hover"
                    role="status"
                    className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 w-max max-w-[min(20rem,92%)] -translate-x-1/2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-[11px] leading-5 text-slate-600 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-300"
                  >
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      {item.label} · 合计 {formatValue ? formatValue(total) : total} {unit}
                    </div>
                    {item.segments.map((seg) => (
                      <div key={seg.label} className="flex items-center gap-1.5 whitespace-nowrap">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                        <span>{seg.label}</span>
                        <span className="ml-auto pl-4 tabular-nums">
                          {formatValue ? formatValue(seg.value) : seg.value} {unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {topLabel && (
                  <span className="mb-1 text-center text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
                    {topLabel}
                  </span>
                )}
                <div className="flex w-full flex-col-reverse overflow-hidden rounded-t-md">
                  {item.segments.map((seg, segIndex) => (
                    <div
                      key={seg.label}
                      className="chart-bar-y"
                      style={{
                        height: (seg.value / max) * (height - 18),
                        backgroundColor: seg.color,
                        animationDelay: segIndex * 60 + 'ms',
                      }}
                      title={seg.label + ' ' + (formatValue ? formatValue(seg.value) : seg.value)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** 柱图下方的标签行，与 StackedColumns 的 flex-1 对齐。 */
export function ColumnAxis({ labels }: { labels: string[] }) {
  return (
    <div className="mt-2 flex gap-2 pl-7">
      {labels.map((label) => (
        <span
          key={label}
          className="min-w-0 flex-1 whitespace-normal break-words text-center text-[11px] leading-4 text-slate-500 dark:text-slate-400"
        >
          {label}
        </span>
      ))}
    </div>
  );
}

/** 双组对比条：同一指标在两个人群上的横向对比（预存 / 未预存）。 */
export function CompareBars({
  rows,
  onPick,
}: {
  rows: { label: string; value: number | null; base: number; color: string; hint?: string }[];
  onPick?: (label: string) => void;
}) {
  const max = Math.max(1, ...rows.map((row) => row.value ?? 0));
  return (
    <ul className="space-y-4">
      {rows.map((row) => (
        <li
          key={row.label}
          onClick={onPick ? () => onPick(row.label) : undefined}
          className={cn(
            onPick && 'cursor-pointer rounded-lg transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40',
          )}
        >
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{row.label}</span>
            <span className="text-sm tabular-nums font-semibold" style={{ color: row.color }}>
              {pct2(row.value)}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{ width: ((row.value ?? 0) / max) * 100 + '%', backgroundColor: row.color }}
            />
          </div>
          {row.hint && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{row.hint}</p>}
        </li>
      ))}
    </ul>
  );
}

export function BiStat({
  label,
  value,
  hint,
  tone = 'slate',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'slate' | 'violet' | 'emerald' | 'amber' | 'sky';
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
      {hint && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}
export interface HeatCell {
  row: string;
  col: string;
  base: number;
  renewed: number;
  rate: number | null;
}

export interface HeatRowTotal {
  row: string;
  base: number;
  renewed: number;
  rate: number | null;
}

const HEAT_LOW: [number, number, number] = [238, 242, 255];
const HEAT_HIGH: [number, number, number] = [67, 56, 202];

/** 单色阶：低值近白、高值深靛，按亮度自动切黑字 / 白字 */
function heatTint(rate: number | null): { backgroundColor: string; color: string } | null {
  if (rate === null) return null;
  const t = Math.min(1, Math.max(0, rate / 100));
  const rgb = HEAT_LOW.map((low, index) => Math.round(low + (HEAT_HIGH[index] - low) * (0.08 + 0.92 * t)));
  const luminance = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return {
    backgroundColor: 'rgb(' + rgb.join(', ') + ')',
    color: luminance > 0.62 ? '#312e81' : '#ffffff',
  };
}

/**
 * 热力图：行 × 列 的命中率矩阵，格内是比率 + 样本量。
 * 样本不足 minBase 的格子降透明度并给虚线提示，避免 1 例 100% 被当真。
 */
export function Heatmap({
  rows,
  cols,
  cells,
  rowTotals,
  minBase = 5,
  unit = '',
  caption,
  foldedRows,
  foldedBase,
  foldedLabel = '其他年级',
  onPick,
}: {
  rows: string[];
  cols: string[];
  cells: HeatCell[];
  rowTotals?: HeatRowTotal[];
  minBase?: number;
  unit?: string;
  caption?: string;
  /** 被折起来的小样本行（后端并进「其他年级」的那批），默认不展示 */
  foldedRows?: string[];
  foldedBase?: number;
  foldedLabel?: string;
  /** 点某一格，带 row / col 回调，用来弹该格的明细 */
  onPick?: (row: string, col: string) => void;
}) {
  const [showFolded, setShowFolded] = useState(false);
  const lookup = new Map(cells.map((cell) => [cell.row + '|' + cell.col, cell]));
  const gridTemplateColumns = '64px repeat(' + cols.length + ', minmax(0, 1fr))' + (rowTotals ? ' 76px' : '');
  const folded = foldedRows ?? [];
  const visibleRows = showFolded ? [...rows, ...folded] : rows;

  return (
    <div>
      <div className="overflow-x-auto">
        <div className="min-w-[520px]">
          <div className="grid items-center gap-1.5" style={{ gridTemplateColumns }}>
            <span />
            {cols.map((col) => (
              // 五档时列变窄，允许折成两行，别用 truncate 把「60-80 小时」切成「60-8…」
              <span
                key={col}
                className="px-0.5 text-center text-[11px] font-medium leading-tight text-slate-500 dark:text-slate-400"
              >
                {col}
              </span>
            ))}
            {rowTotals && (
              <span className="text-center text-[11px] font-medium text-slate-500 dark:text-slate-400">合计</span>
            )}
          </div>
          {visibleRows.map((row) => {
            const total = rowTotals?.find((item) => item.row === row);
            const isFolded = folded.includes(row);
            return (
              <div key={row} className="mt-1.5 grid items-center gap-1.5" style={{ gridTemplateColumns }}>
                <span
                  className={cn(
                    'truncate text-xs font-medium',
                    isFolded ? 'text-slate-500 dark:text-slate-400' : 'text-slate-600 dark:text-slate-300',
                  )}
                >
                  {row}
                </span>
                {cols.map((col) => {
                  const cell = lookup.get(row + '|' + col);
                  const rate = cell?.rate ?? null;
                  const base = cell?.base ?? 0;
                  const thin = base > 0 && base < minBase;
                  // 样本不够的格子不给颜色：2 科次 0% 涂成浅色也会被读成「这届不续」
                  const tint = base === 0 || thin ? null : heatTint(rate);
                  return (
                    <div
                      key={col}
                      role={onPick ? 'button' : undefined}
                      tabIndex={onPick ? 0 : undefined}
                      aria-label={
                        onPick
                          ? base > 0
                            ? row + ' · ' + col + '，' + base + ' ' + unit + '，续 ' + (cell?.renewed ?? 0) + ' ' + unit
                            : row + ' · ' + col + '，无样本'
                          : undefined
                      }
                      onClick={onPick ? () => onPick(row, col) : undefined}
                      onKeyDown={
                        onPick
                          ? (event) => {
                              if (event.key !== 'Enter' && event.key !== ' ') return;
                              event.preventDefault();
                              onPick(row, col);
                            }
                          : undefined
                      }
                      title={
                        base > 0
                          ? row + ' · ' + col + '：' + base + ' ' + unit + '，命中 ' + (cell?.renewed ?? 0) + ' ' + unit
                          : row + ' · ' + col + '：无样本'
                      }
                      className={cn(
                        'flex h-11 flex-col items-center justify-center rounded-lg text-center transition-colors',
                        !tint && 'border border-dashed border-slate-200 dark:border-slate-700',
                        !tint &&
                          (base === 0 ? 'text-slate-300 dark:text-slate-600' : 'text-slate-500 dark:text-slate-400'),
                        onPick && 'cursor-pointer hover:ring-2 hover:ring-brand-300/60',
                      )}
                      style={tint ?? undefined}
                    >
                      <span className="text-sm font-semibold tabular-nums">
                        {rate === null ? '—' : Math.round(rate) + '%'}
                      </span>
                      <span className="text-[11px] tabular-nums opacity-80">
                        {base > 0 ? base + ' ' + unit : '无样本'}
                      </span>
                    </div>
                  );
                })}
                {rowTotals && (
                  <div className="flex h-11 flex-col items-center justify-center rounded-lg bg-slate-50 text-center dark:bg-slate-900/50">
                    <span className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                      {total?.rate == null ? '—' : Math.round(total.rate) + '%'}
                    </span>
                    <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {total ? total.base + ' ' + unit : ''}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div
          className="h-1.5 w-24 rounded-full"
          style={{ background: 'linear-gradient(90deg, rgb(238, 242, 255), rgb(67, 56, 202))' }}
        />
        <span className="text-[11px] text-slate-500 dark:text-slate-400">低 → 高</span>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          虚线格为样本 &lt; {minBase} {unit}，仅供参考
        </span>
        {caption && <span className="text-[11px] text-slate-500 dark:text-slate-400">{caption}</span>}
        {folded.length > 0 && (
          <button
            type="button"
            onClick={() => setShowFolded((prev) => !prev)}
            className="ml-auto rounded-full border border-slate-200 px-2.5 py-0.5 text-[11px] text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400"
          >
            {showFolded ? '收起' : '显示'}
            {foldedLabel}（{folded.length} 个年级
            {foldedBase ? ' · ' + foldedBase + ' ' + unit : ''}）
          </button>
        )}
      </div>
    </div>
  );
}

export interface TrendLineSeries {
  key: string;
  color: string;
  values: number[];
}

/** 叠加在金额折线之上的副轴折线（如退费率）：空值断线，不补 0 */
export interface TrendLineOverlay {
  key: string;
  color: string;
  values: Array<number | null>;
  /** 右轴刻度与圆点提示的格式化（含单位），缺省为 value + '%' */
  formatValue?: (value: number) => string;
}

/** 把上限收成好看的刻度基数（1 / 2 / 2.5 / 5 / 10 乘以 10 的幂），全为 0 时按 10 */
function niceCeil(value: number): number {
  if (!(value > 0)) return 10;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  const f = value / exp;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * exp;
}

/** 多序列折线：月度趋势（退费金额等），全部 SVG，不引图表库；悬停任一月份看当月全部数值，点圆点可下钻 */
export function TrendLines({
  labels,
  series,
  height = 176,
  formatValue,
  unit = '',
  onSeriesClick,
  onPointClick,
  overlay,
  ariaLabel = '退费月度趋势',
  legendTotal = 'sum',
  hoverLabel,
}: {
  labels: string[];
  series: TrendLineSeries[];
  height?: number;
  formatValue?: (value: number) => string;
  unit?: string;
  /** 传了就允许点图例下钻到这条序列的合同 */
  onSeriesClick?: (key: string) => void;
  /** 传了就允许点圆点下钻到该月明细：金额圆点带系列 key，副轴圆点不带（代表整体当月） */
  onPointClick?: (index: number, seriesKey?: string) => void;
  /** 副轴折线：右轴单独标刻度，虚线绘制；空值月份不画点、断开连线 */
  overlay?: TrendLineOverlay;
  /** 图的无障碍名称；默认沿用退费趋势，其它累计类折线可覆盖 */
  ariaLabel?: string;
  /** 图例里的数字：sum = 各点求和（金额趋势），last = 最后一个点（累计曲线，求和没有意义），none = 不显示 */
  legendTotal?: 'sum' | 'last' | 'none';
  /** 悬停明细的标题：默认用横轴标签，每日趋势可补全年月日 */
  hoverLabel?: (label: string, index: number) => string;
}) {
  const width = 640;
  const left = 46;
  const right = overlay ? 42 : 14;
  const top = 14;
  const bottom = 26;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const max = Math.max(1, ...series.flatMap((item) => item.values.map((value) => Math.max(0, value))));
  const xOf = (index: number) =>
    labels.length <= 1 ? left + plotWidth / 2 : left + (index / (labels.length - 1)) * plotWidth;
  const yOf = (value: number) => top + plotHeight - (Math.max(0, value) / max) * plotHeight;
  const format = formatValue ?? ((value: number) => value.toLocaleString('zh-CN'));
  const formatOverlay = overlay?.formatValue ?? ((value: number) => value + '%');
  const overlayTicks = overlay ? [0, 0.5, 1] : [];
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const overlayMax = overlay
    ? niceCeil(
        Math.max(
          0,
          ...overlay.values
            .slice(0, labels.length)
            .map((value) => (value != null && Number.isFinite(value) ? Math.max(0, value) : 0)),
        ),
      )
    : 1;
  const yOfOverlay = (value: number) => top + plotHeight - (Math.max(0, value) / overlayMax) * plotHeight;
  const overlaySegments: Array<Array<{ index: number; x: number; y: number; value: number }>> = [];
  if (overlay) {
    let current: Array<{ index: number; x: number; y: number; value: number }> = [];
    labels.forEach((_, index) => {
      const value = overlay.values[index];
      if (value == null || !Number.isFinite(value)) {
        if (current.length > 0) overlaySegments.push(current);
        current = [];
        return;
      }
      current.push({ index, x: xOf(index), y: yOfOverlay(value), value });
    });
    if (current.length > 0) overlaySegments.push(current);
  }
  const hoveredLabel = hoverIndex === null ? null : labels[hoverIndex];
  const hoverPct = hoverIndex === null ? 50 : Math.min(84, Math.max(16, (xOf(hoverIndex) / width) * 100));
  const bandWidth = labels.length <= 1 ? plotWidth : plotWidth / (labels.length - 1);
  return (
    <div>
      <div className="relative">
        {hoverIndex !== null && hoveredLabel !== null && (
          <div
            data-testid="trend-hover"
            role="status"
            className="pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] leading-relaxed shadow-lg dark:border-slate-700 dark:bg-slate-900/95"
            style={{ left: hoverPct + '%', top: 2 }}
          >
            <div className="mb-0.5 whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
              {hoverLabel ? hoverLabel(hoveredLabel, hoverIndex) : hoveredLabel}
            </div>
            {series.map((item) => (
              <div key={item.key} className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                <span className="text-slate-500 dark:text-slate-400">{item.key}</span>
                <span className="ml-auto pl-2 tabular-nums font-medium text-slate-700 dark:text-slate-200">
                  {format(item.values[hoverIndex] ?? 0)}
                  {unit}
                </span>
              </div>
            ))}
            {overlay && overlay.values[hoverIndex] != null && Number.isFinite(overlay.values[hoverIndex] as number) && (
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className="inline-block h-0 w-4 shrink-0 border-t-2 border-dashed"
                  style={{ borderColor: overlay.color }}
                />
                <span className="text-slate-500 dark:text-slate-400">{overlay.key}</span>
                <span className="ml-auto pl-2 tabular-nums font-medium text-slate-700 dark:text-slate-200">
                  {formatOverlay(overlay.values[hoverIndex] as number)}
                </span>
              </div>
            )}
          </div>
        )}
        <svg
          viewBox={'0 0 ' + width + ' ' + height}
          width="100%"
          height={height}
          role="img"
          aria-label={ariaLabel}
          onMouseLeave={() => setHoverIndex(null)}
        >
          {[0, 0.5, 1].map((ratio) => {
            const y = top + plotHeight - ratio * plotHeight;
            return (
              <g key={ratio}>
                <line
                  x1={left}
                  y1={y}
                  x2={width - right}
                  y2={y}
                  className="stroke-slate-100 dark:stroke-slate-800"
                  strokeDasharray={ratio === 0 ? undefined : '3 4'}
                />
                <text
                  x={left - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 dark:fill-slate-500"
                  style={{ fontSize: 10 }}
                >
                  {format(max * ratio)}
                </text>
              </g>
            );
          })}
          {overlay &&
            overlayTicks.map((ratio) => {
              const y = top + plotHeight - ratio * plotHeight;
              return (
                <text
                  key={'overlay-' + ratio}
                  x={width - right + 4}
                  y={y + 3}
                  textAnchor="start"
                  className="fill-slate-400 dark:fill-slate-500"
                  style={{ fontSize: 10 }}
                >
                  {formatOverlay(overlayMax * ratio)}
                </text>
              );
            })}
          {labels.map((label, index) => (
            <text
              key={label}
              x={xOf(index)}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-400 dark:fill-slate-500"
              style={{ fontSize: 10 }}
            >
              {label}
            </text>
          ))}
          {/* 透明命中带覆盖整个绘图区，鼠标移到月份附近（不用精准对着小圆点）就显示当月明细 */}
          {labels.map((label, index) => {
            const x = labels.length <= 1 ? left : xOf(index) - bandWidth / 2;
            const w = labels.length <= 1 ? plotWidth : Math.min(bandWidth, left + plotWidth - x);
            return (
              <rect
                key={'hover-' + label}
                data-testid="trend-hover-band"
                data-index={index}
                x={Math.max(left, x)}
                y={top}
                width={Math.max(0, w)}
                height={plotHeight}
                fill="transparent"
                onMouseEnter={() => setHoverIndex(index)}
              />
            );
          })}
          {series.map((item) => {
            const points = item.values.map((value, index) => [xOf(index), yOf(value)] as const);
            const path = points.map(([x, y], index) => (index === 0 ? 'M ' : 'L ') + x + ' ' + y).join(' ');
            return (
              <g key={item.key}>
                <path
                  d={path}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {points.map(([x, y], index) => (
                  <circle
                    key={index}
                    cx={x}
                    cy={y}
                    r={3}
                    fill={item.color}
                    stroke="white"
                    strokeWidth={1}
                    onClick={onPointClick ? () => onPointClick(index, item.key) : undefined}
                    style={onPointClick ? { cursor: 'pointer' } : undefined}
                  >
                    <title>{item.key + ' · ' + labels[index] + ' · ' + format(item.values[index] ?? 0) + unit}</title>
                  </circle>
                ))}
              </g>
            );
          })}
          {overlay && (
            <g data-testid="rate-overlay" data-series-key={overlay.key}>
              {overlaySegments.map((segment, segmentIndex) => (
                <g key={segmentIndex}>
                  <path
                    d={segment.map((point, index) => (index === 0 ? 'M ' : 'L ') + point.x + ' ' + point.y).join(' ')}
                    fill="none"
                    stroke={overlay.color}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {segment.map((point) => (
                    <circle
                      key={point.index}
                      cx={point.x}
                      cy={point.y}
                      r={3.5}
                      fill={overlay.color}
                      stroke="white"
                      strokeWidth={1}
                      onClick={onPointClick ? () => onPointClick(point.index) : undefined}
                      style={onPointClick ? { cursor: 'pointer' } : undefined}
                    >
                      <title>{overlay.key + ' · ' + labels[point.index] + ' · ' + formatOverlay(point.value)}</title>
                    </circle>
                  ))}
                </g>
              ))}
            </g>
          )}
        </svg>
      </div>
      <div data-testid="trend-legend" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {series.map((item) => {
          const label = (
            <>
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              <span>{item.key}</span>
              {legendTotal !== 'none' && (
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {format(
                    legendTotal === 'last'
                      ? (item.values[item.values.length - 1] ?? 0)
                      : item.values.reduce((sum, value) => sum + value, 0),
                  )}
                  {unit}
                </span>
              )}
            </>
          );
          return onSeriesClick ? (
            <button
              key={item.key}
              type="button"
              onClick={() => onSeriesClick(item.key)}
              title={'只看 ' + item.key + ' 的退费合同'}
              className="inline-flex items-center gap-1.5 rounded-full px-1.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {label}
            </button>
          ) : (
            <span
              key={item.key}
              className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300"
            >
              {label}
            </span>
          );
        })}
        {overlay && (
          <span
            data-testid="rate-legend"
            className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300"
          >
            <span className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: overlay.color }} />
            <span>{overlay.key}</span>
          </span>
        )}
      </div>
    </div>
  );
}
