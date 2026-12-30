import { AlertCircle } from 'lucide-react';
import { ItemTable } from './ReportEditPanels';
import { SUMMARY_COLS, type CellKey } from './reportConstants';
import type { ReportItem } from '../../types/reports';

export function MonthlySummaryBody({
  aiError,
  aiField,
  summaryItems,
  onPatch,
  onRemove,
  onMove,
}: {
  aiError: {
    message: string;
    status?: number;
    detail?: { error?: string; message?: string; [key: string]: unknown };
  } | null;
  aiField: string | null;
  summaryItems: ReportItem[];
  onPatch: (id: number, field: CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
}) {
  return (
    <>
      {aiError && aiField === 'summary' && (
        <div className="mb-3 p-3 rounded-xl bg-red-50 dark:bg-red-900/30 ring-1 ring-red-100 animate-fade-up">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
            <div className="flex-1">
              <p className="text-xs font-medium text-red-700 dark:text-red-300">AI 生成失败</p>
              <p className="mt-1 text-xs text-red-600 font-mono">{aiError.message}</p>
              {aiError.status && <p className="mt-1 text-xs text-red-500">HTTP {aiError.status}</p>}
              {aiError.detail && (
                <details className="mt-2">
                  <summary className="text-xs text-red-500 cursor-pointer underline">查看完整错误详情</summary>
                  <pre className="mt-1 text-[11px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
                    {JSON.stringify(aiError.detail, null, 2)}
                  </pre>
                </details>
              )}
            </div>
          </div>
        </div>
      )}
      <ItemTable cols={SUMMARY_COLS} items={summaryItems} onPatch={onPatch} onRemove={onRemove} onMove={onMove} />
    </>
  );
}
