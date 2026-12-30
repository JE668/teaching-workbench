import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Search } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface Column<T> {
  key: string;
  label: string;
  align?: 'left' | 'right';
  /** 有 sortValue 的列可以点表头排序（数值按数值排，字符串按拼音序） */
  sortValue?: (row: T) => number | string;
  render: (row: T) => ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  rows: T[];
  columns: Column<T>[];
  /** 行键。同校多行、指标/分数线等源数据没有主键时必须能带下标兜底，否则 React 会报重复 key。 */
  rowKey: (row: T, index: number) => string | number;
  /** 搜索框匹配的文本；不传就不出搜索框 */
  searchText?: (row: T) => string;
  searchPlaceholder?: string;
  pageSize?: number;
  emptyText?: string;
  /** 左侧附加筛选器（年份、批次…），和搜索框同一行 */
  toolbar?: ReactNode;
  /** 右侧统计文案 */
  summary?: ReactNode;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
}

/**
 * 志愿填报三张查询表共用的表格壳。
 *
 * 起因：分数线 1723 行、指标分配 1133 行直接全量渲染，既卡又找不到东西。
 * 这里统一给「搜索 + 点表头排序 + 分页」，让筛选逻辑只写一遍。
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  searchText,
  searchPlaceholder = '搜索学校 / 专业',
  pageSize = 50,
  emptyText = '没有匹配的数据',
  toolbar,
  summary,
  initialSort,
}: DataTableProps<T>) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(initialSort ?? null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !searchText) return rows;
    return rows.filter((row) => searchText(row).toLowerCase().includes(q));
  }, [rows, query, searchText]);

  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return filtered;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
      return String(va).localeCompare(String(vb), 'zh-Hans-CN') * dir;
    });
  }, [filtered, sort, columns]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pageCount - 1);
  const visible = sorted.slice(current * pageSize, current * pageSize + pageSize);

  const toggleSort = (key: string) => {
    setPage(0);
    setSort((prev) =>
      prev && prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' },
    );
  };

  const countText =
    '共 ' + sorted.length + ' 条' + (sorted.length > 0 ? ' · 第 ' + (current + 1) + ' / ' + pageCount + ' 页' : '');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {toolbar}
        {searchText ? (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder={searchPlaceholder}
              className="h-9 w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-sm text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
            />
          </div>
        ) : null}
        <div className="ml-auto text-xs text-slate-500 dark:text-slate-400">
          {summary ?? <span className="tabular-nums">{countText}</span>}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/50 dark:text-slate-400">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={cn(
                    'whitespace-nowrap px-3 py-3 font-medium',
                    col.align === 'right' ? 'text-right' : 'text-left',
                  )}
                >
                  {col.sortValue ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={cn(
                        'inline-flex items-center gap-1 hover:text-brand-600 dark:hover:text-brand-300',
                        sort?.key === col.key && 'text-brand-600 dark:text-brand-300',
                      )}
                    >
                      {col.label}
                      {sort?.key === col.key ? (
                        sort.dir === 'asc' ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )
                      ) : null}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {visible.map((row, index) => (
              <tr key={rowKey(row, index)} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      'px-3 py-2.5 text-slate-600 dark:text-slate-300',
                      col.align === 'right' ? 'text-right tabular-nums' : 'text-left',
                      col.className,
                    )}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-3 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                >
                  {emptyText}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {pageCount > 1 ? (
        <div className="flex items-center justify-end gap-2 text-xs text-slate-500 dark:text-slate-400">
          <button
            type="button"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2 disabled:opacity-40 dark:border-slate-700/60"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> 上一页
          </button>
          <span className="tabular-nums">
            {current + 1} / {pageCount}
          </span>
          <button
            type="button"
            disabled={current >= pageCount - 1}
            onClick={() => setPage(current + 1)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2 disabled:opacity-40 dark:border-slate-700/60"
          >
            下一页 <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
