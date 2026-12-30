import { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import { Search } from 'lucide-react';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import { SortHeader, sortTableRows, nextSort, type SortState } from '../ui/TableSort';

/** 下钻明细弹窗的载荷：表头 + 行 + 导出文件名。经营看板各块共用。 */
export interface Drill {
  title: string;
  note?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  filename: string;
  /** 空结果时的说明（默认「这个月没有对应的明细」）。 */
  emptyText?: string;
}

function DrillModalContent({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(100);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState<string> | null>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    setPage(0);
    setQuery('');
    setSort(null);
    setClosing(false);
  }, [drill]);

  // 全局搜索：匹配任意一列
  const filtered = useMemo(() => {
    if (!query.trim()) return drill.rows;
    const q = query.trim().toLowerCase();
    return drill.rows.filter((row) => row.some((cell) => String(cell).toLowerCase().includes(q)));
  }, [drill, query]);

  // 排序（列索引作为 key）
  const getters = useMemo(() => {
    const g: Record<string, (row: Array<string | number>) => string | number | null | undefined> = {};
    drill.headers.forEach((_, index) => {
      g[String(index)] = (row) => row[index] as string | number | null | undefined;
    });
    return g;
  }, [drill]);

  const sorted = useMemo(() => sortTableRows(filtered, sort, getters), [filtered, sort, getters]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const start = currentPage * pageSize;
  const pageRows = sorted.slice(start, start + pageSize);
  const columns = useMemo<CsvColumn<Array<string | number>>[]>(
    () => drill.headers.map((label, index) => ({ label, value: (row) => row[index] })),
    [drill],
  );

  const handleClose = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, 180);
  };
  return (
    <div
      className={
        'fixed inset-0 z-[60] flex items-center justify-center p-4 ' +
        (closing ? 'bg-slate-900/40 animate-fade-out' : 'bg-slate-900/40 animate-fade-in')
      }
      role="dialog"
      aria-modal="true"
      aria-label={drill.title}
    >
      {/* 挂在 body 上：页面内容区有一层 animate-fade-in，会建立层叠上下文，
          弹窗留在里面时 z-50 会被侧栏的 z-30 压住，左边一列看不全。 */}
      <div
        className={
          'flex max-h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl dark:bg-slate-900 ' +
          (closing ? 'animate-scale-out' : 'animate-scale-in')
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">{drill.title}</h3>
            <p className="mt-0.5 break-words text-[11px] leading-4 text-slate-500 dark:text-slate-400 [overflow-wrap:anywhere]">
              {sorted.length > 0
                ? '共 ' +
                  sorted.length +
                  ' 行' +
                  (query ? '（筛选后）' : '') +
                  '，' +
                  (query ? '导出包含筛选后的 ' : '导出包含全部 ') +
                  sorted.length +
                  ' 行'
                : '共 0 行'}
              {drill.note ? ' · ' + drill.note : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadCsv(drill.filename, columns, sorted)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              导出 CSV
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              关闭
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-2.5 dark:border-slate-800">
          <div className="relative w-full max-w-xs">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
              placeholder="搜索任意列…"
              aria-label="搜索明细"
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            />
          </div>
          <span className="text-[11px] text-slate-400 dark:text-slate-500">点表头排序</span>
        </div>
        <div className="min-w-0 flex-1 overflow-auto">
          <table className="w-full table-auto text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
              <tr>
                {drill.headers.map((header, index) => (
                  <SortHeader
                    key={header + '-' + index}
                    label={header}
                    sortKey={String(index)}
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row, index) => (
                <tr
                  key={start + index}
                  className="border-t border-slate-100 text-slate-700 dark:border-slate-800 dark:text-slate-200"
                >
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className="max-w-[32rem] whitespace-normal break-words px-3 py-1.5 align-top [overflow-wrap:anywhere]"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
              {sorted.length === 0 && (
                <tr>
                  <td colSpan={drill.headers.length} className="px-3 py-8 text-center text-slate-500">
                    {query ? '没有匹配「' + query + '」的明细' : (drill.emptyText ?? '这个月没有对应的明细')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {sorted.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span aria-live="polite">
              第 {start + 1}–{Math.min(start + pageSize, sorted.length)} 条，共 {sorted.length} 条
            </span>
            <div className="flex items-center gap-2">
              <select
                aria-label="每页条数"
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(0);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900"
              >
                <option value={50}>50 条 / 页</option>
                <option value={100}>100 条 / 页</option>
                <option value={200}>200 条 / 页</option>
              </select>
              <button
                type="button"
                onClick={() => setPage(Math.max(0, currentPage - 1))}
                disabled={currentPage === 0}
                className="rounded-lg border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                上一页
              </button>
              <span className="tabular-nums">
                第 {currentPage + 1} / {pageCount} 页
              </span>
              <button
                type="button"
                onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
                disabled={currentPage >= pageCount - 1}
                className="rounded-lg border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** 挂到 body 上，脱离内容区的层叠上下文，遮住侧栏也压得住。 */
export function DrillModal({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  return ReactDOM.createPortal(<DrillModalContent drill={drill} onClose={onClose} />, document.body);
}
