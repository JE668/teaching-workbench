import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../../lib/utils';

export interface DashboardTabItem<K extends string> {
  key: K;
  label: string;
}

interface DashboardTabsProps<K extends string> {
  items: DashboardTabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  ariaLabel: string;
  /** 用于生成 tab id：`${idPrefix}-tab-${key}`。panelId 存在时 tab 的 aria-controls 指向它。 */
  idPrefix: string;
  panelId?: string;
  variant?: 'underline' | 'pill';
  className?: string;
  /** 挂在 tablist 右侧的 contextual 信息（数据批次 / 同步时间）。 */
  trailing?: ReactNode;
  /** 悬停或键盘焦点落到页签上时预取该视图的 JS 分包，点下去就不用等加载。 */
  onIntent?: (key: K) => void;
}

export function dashboardTabId(idPrefix: string, key: string): string {
  return `${idPrefix}-tab-${key}`;
}

/**
 * 看板 tab 条：视觉沿用两块看板各自的样式，行为统一。
 * 左右方向键 / Home / End 切换选中项（roving tabindex，只让当前 tab 进 Tab 序列），
 * 和 WAI-ARIA tabs pattern 保持一致。
 */
export default function DashboardTabs<K extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  idPrefix,
  panelId,
  variant = 'underline',
  className,
  trailing,
  onIntent,
}: DashboardTabsProps<K>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = items.length - 1;
    let next = -1;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    if (next < 0 || next === index) return;
    event.preventDefault();
    onChange(items[next].key);
    buttonRefs.current[next]?.focus();
  };

  const underline = variant === 'underline';
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      className={cn('flex flex-wrap items-center gap-1', className)}
    >
      {items.map((item, index) => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            ref={(node) => {
              buttonRefs.current[index] = node;
            }}
            id={dashboardTabId(idPrefix, item.key)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.key)}
            onMouseEnter={() => onIntent?.(item.key)}
            onFocus={() => onIntent?.(item.key)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50',
              underline
                ? cn(
                    'relative -mb-px rounded-t-lg px-3.5 py-2 text-sm font-medium transition-colors',
                    active
                      ? 'text-brand-700 dark:text-brand-300'
                      : 'text-slate-500 hover:bg-slate-100/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200',
                  )
                : cn(
                    'rounded-lg px-3 py-2 text-xs font-semibold transition-colors',
                    active
                      ? 'bg-slate-800 text-white shadow-sm dark:bg-slate-100 dark:text-slate-900'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800',
                  ),
            )}
          >
            {underline ? (
              <>
                <span>{item.label}</span>
                {active && (
                  <span
                    aria-hidden
                    className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-600 dark:bg-brand-400"
                  />
                )}
              </>
            ) : (
              item.label
            )}
          </button>
        );
      })}
      {trailing}
    </div>
  );
}
