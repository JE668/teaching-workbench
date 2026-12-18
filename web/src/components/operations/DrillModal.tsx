import { useMemo } from 'react';
import ReactDOM from 'react-dom';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';

/** 下钻明细弹窗的载荷：表头 + 行 + 导出文件名。经营看板各块共用。 */
export interface Drill {
  title: string;
  note?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  filename: string;
}

function DrillModalContent({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  const columns = useMemo<CsvColumn<Array<string | number>>[]>(
    () => drill.headers.map((label, index) => ({ label, value: row => row[index] })),
    [drill],
  );
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={drill.title}
    >
      {/* 挂在 body 上：页面内容区有一层 animate-fade-in，会建立层叠上下文，
          弹窗留在里面时 z-50 会被侧栏的 z-30 压住，左边一列看不全。 */}
      <div className="flex max-h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{drill.title}</h3>
            <p className="mt-0.5 break-words text-[11px] leading-4 text-slate-400 dark:text-slate-500 [overflow-wrap:anywhere]">
              共 {drill.rows.length} 行{drill.note ? ' · ' + drill.note : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadCsv(drill.filename, columns, drill.rows)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              导出 CSV
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              关闭
            </button>
          </div>
        </div>
        <div className="min-w-0 flex-1 overflow-auto">
          <table className="w-full table-auto text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
              <tr>
                {drill.headers.map(header => (
                  <th key={header} className="whitespace-nowrap px-3 py-2 align-bottom font-medium">{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {drill.rows.map((row, index) => (
                <tr key={index} className="border-t border-slate-100 text-slate-700 dark:border-slate-800 dark:text-slate-200">
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className="max-w-[32rem] whitespace-normal break-words px-3 py-1.5 align-top [overflow-wrap:anywhere]"
                    >{cell}</td>
                  ))}
                </tr>
              ))}
              {drill.rows.length === 0 && (
                <tr><td colSpan={drill.headers.length} className="px-3 py-8 text-center text-slate-400">这个月没有对应的明细</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** 挂到 body 上，脱离内容区的层叠上下文，遮住侧栏也压得住。 */
export function DrillModal({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  return ReactDOM.createPortal(<DrillModalContent drill={drill} onClose={onClose} />, document.body);
}
