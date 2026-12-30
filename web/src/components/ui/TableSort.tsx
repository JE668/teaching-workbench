import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '../../lib/utils';

/** 看板明细表的共享排序工具：表头按钮 + aria-sort + 稳定排序（空值永远排最后）。 */
export type SortDirection = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDirection;
}

export type SortValue = string | number | null | undefined;

/** 同一列再点一次就反向；换一列时用调用方给的方向（数值列一般 desc，文本列 asc）。 */
export function nextSort<K extends string>(
  current: SortState<K> | null,
  key: K,
  firstDir: SortDirection = 'desc',
): SortState<K> {
  if (current?.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: firstDir };
}

/**
 * 纯函数排序，便于单测。数字按大小比，其余按中文 localeCompare；
 * null / undefined / 空串无论升降序都放最后，免得空值霸榜。
 */
export function sortTableRows<T>(
  rows: T[],
  state: SortState<string> | null,
  getters: Record<string, (row: T) => SortValue>,
): T[] {
  if (!state) return rows;
  const getter = getters[state.key];
  if (!getter) return rows;
  const sign = state.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = getter(a);
    const right = getter(b);
    const leftEmpty = left === null || left === undefined || left === '';
    const rightEmpty = right === null || right === undefined || right === '';
    if (leftEmpty && rightEmpty) return 0;
    if (leftEmpty) return 1;
    if (rightEmpty) return -1;
    if (typeof left === 'number' && typeof right === 'number') return (left - right) * sign;
    return String(left).localeCompare(String(right), 'zh-Hans-CN') * sign;
  });
}

/** 可点击的排序表头。aria-sort 让读屏用户也能听出当前按哪列、什么方向。 */
export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
  className,
  title,
}: {
  label: string;
  sortKey: K;
  sort: SortState<K> | null;
  onSort: (key: K) => void;
  align?: 'left' | 'right';
  className?: string;
  title?: string;
}) {
  const active = sort?.key === sortKey;
  const direction = active ? sort?.dir : null;
  const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('font-medium', className)}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={title ?? '按' + label + '排序'}
        className={cn(
          'inline-flex items-center gap-1 rounded text-inherit transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 dark:hover:text-slate-100',
          align === 'right' && 'flex-row-reverse',
          active && 'text-slate-800 dark:text-slate-100',
        )}
      >
        {label}
        <Icon className={cn('h-3 w-3 shrink-0', active ? 'opacity-100' : 'opacity-40')} aria-hidden="true" />
      </button>
    </th>
  );
}
