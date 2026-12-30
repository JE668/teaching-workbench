// 报告编辑：面板容器 + 课程明细表格（自 ReportEdit.tsx 拆出，行为不变）
import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { cn } from '../../lib/utils';
import type { ReportItem } from '../../types/reports';
import { CellInput, Switch } from './ReportEditCells';
import { SUMMARY_COLS, type CellKey } from './reportConstants';

export function nextSeq(items: ReportItem[]): number {
  return items.reduce((m, i) => Math.max(m, Number(i.seq) || 0), 0) + 1;
}

export function Panel({
  title,
  icon,
  enabled,
  onToggle,
  empty,
  action,
  intro,
  body,
}: {
  title: string;
  icon: React.ReactNode;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  empty: boolean;
  action?: React.ReactNode;
  /** 面板打开后就该一直可见的摘要输入（不能被空状态挡掉） */
  intro?: React.ReactNode;
  body?: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {title}
            <Switch checked={enabled} onChange={onToggle} label={title + '开关'} />
            {!enabled && <Badge tone="neutral">已关闭</Badge>}
          </span>
        }
        icon={icon}
        action={enabled ? action : undefined}
        className="p-4"
      />
      {enabled && (
        <CardBody className="space-y-4 p-4">
          {intro}
          {empty ? (
            <div className="flex flex-col items-center py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="mb-2 h-6 w-6 text-slate-300 dark:text-slate-500" />
              还没有内容
            </div>
          ) : (
            body
          )}
        </CardBody>
      )}
    </Card>
  );
}

export function ItemTable({
  cols,
  items,
  onPatch,
  onRemove,
  onMove,
}: {
  cols: typeof SUMMARY_COLS;
  items: ReportItem[];
  onPatch: (id: number, field: CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
}) {
  const [batchUpdating, setBatchUpdating] = useState<string | null>(null);

  const batchUpdate = async (field: 'attendance' | 'notes_done' | 'mistakes_done' | 'homework_done', value: string) => {
    if (items.length === 0) return;
    setBatchUpdating(field);
    try {
      await Promise.all(items.map((item) => onPatch(item.id, field, value)));
    } finally {
      setBatchUpdating(null);
    }
  };

  return (
    <div>
      {/* 批量操作栏（仅当有出勤/作业等列时显示） */}
      {items.length > 1 &&
        cols.some((c) => ['attendance', 'notes_done', 'mistakes_done', 'homework_done'].includes(c.key)) && (
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-xs text-slate-500 dark:text-slate-400">{items.length} 条课程</span>
            <div className="flex items-center gap-1.5">
              {cols.some((c) => c.key === 'attendance') && (
                <button
                  type="button"
                  onClick={() => void batchUpdate('attendance', '✅️')}
                  disabled={batchUpdating !== null}
                  className="rounded-lg bg-brand-50 px-2 py-1 text-xs text-brand-600 hover:bg-brand-100 dark:hover:bg-brand-900/50 disabled:opacity-50"
                  title="全部标记为已出勤"
                >
                  {batchUpdating === 'attendance' ? '处理中…' : '✓ 全部出勤'}
                </button>
              )}
              {cols.some((c) => c.key === 'notes_done') && (
                <button
                  type="button"
                  onClick={() => void batchUpdate('notes_done', '✅️')}
                  disabled={batchUpdating !== null}
                  className="rounded-lg bg-brand-50 px-2 py-1 text-xs text-brand-600 hover:bg-brand-100 dark:hover:bg-brand-900/50 disabled:opacity-50"
                  title="全部标记为笔记已完成"
                >
                  {batchUpdating === 'notes_done' ? '处理中…' : '📝 全部笔记'}
                </button>
              )}
              {cols.some((c) => c.key === 'homework_done') && (
                <button
                  type="button"
                  onClick={() => void batchUpdate('homework_done', '✅️')}
                  disabled={batchUpdating !== null}
                  className="rounded-lg bg-brand-50 px-2 py-1 text-xs text-brand-600 hover:bg-brand-100 dark:hover:bg-brand-900/50 disabled:opacity-50"
                  title="全部标记为作业已完成"
                >
                  {batchUpdating === 'homework_done' ? '处理中…' : '📚 全部作业'}
                </button>
              )}
            </div>
          </div>
        )}

      <div className="overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-700">
        {cols.map((c) =>
          c.list ? (
            <datalist key={'dl-' + c.key} id={`list-${c.list.join()}`}>
              {c.list.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          ) : null,
        )}
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-100 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 text-left text-slate-500 dark:text-slate-400">
              {cols.map((c) => (
                <th key={c.key} className="whitespace-nowrap px-2 py-2 font-medium">
                  {c.label}
                </th>
              ))}
              <th className="w-20 px-2 py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <tr
                key={item.id}
                className="border-b border-slate-50 dark:border-slate-800 last:border-0 hover:bg-brand-50/20"
              >
                {cols.map((c) => (
                  <td key={c.key} className={cn('p-0.5', c.width)}>
                    <CellInput
                      value={item[c.key]}
                      type={c.key === 'scheduled_at' ? 'date' : 'text'}
                      list={c.list}
                      ariaLabel={`${item.content || '行'} ${c.label}`}
                      onCommit={(v) => void onPatch(item.id, c.key, v)}
                    />
                  </td>
                ))}
                <td className="p-0.5">
                  <div className="flex items-center justify-end gap-0.5">
                    <button
                      className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30"
                      disabled={idx === 0}
                      onClick={() => void onMove(item.id, 'up')}
                      aria-label="上移"
                      title="上移"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30"
                      disabled={idx === items.length - 1}
                      onClick={() => void onMove(item.id, 'down')}
                      aria-label="下移"
                      title="下移"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500"
                      onClick={() => void onRemove(item.id)}
                      aria-label="删除"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ExamRows({
  items,
  onPatch,
  onRemove,
  onMove,
}: {
  items: ReportItem[];
  onPatch: (id: number, field: CellKey, value: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
  onMove: (id: number, dir: 'up' | 'down') => Promise<void>;
}) {
  return (
    <div className="space-y-1.5">
      {items.map((item, idx) => (
        <div
          key={item.id}
          className="flex items-center gap-2 rounded-xl border border-violet-100 dark:border-violet-900/50 bg-violet-50/40 px-2 py-1"
        >
          <Badge tone="violet" className="shrink-0">
            阶测
          </Badge>
          <div className="min-w-0 flex-1">
            <CellInput
              value={item.content}
              ariaLabel="阶测内容"
              onCommit={(v) => void onPatch(item.id, 'content', v)}
            />
          </div>
          <div className="w-36 shrink-0">
            <CellInput
              value={item.scheduled_at}
              type="date"
              ariaLabel="阶测时间"
              onCommit={(v) => void onPatch(item.id, 'scheduled_at', v)}
            />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-white dark:hover:bg-slate-900 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30"
              disabled={idx === 0}
              onClick={() => void onMove(item.id, 'up')}
              aria-label="上移"
              title="上移"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-white dark:hover:bg-slate-900 hover:text-slate-600 dark:hover:text-slate-300 disabled:opacity-30"
              disabled={idx === items.length - 1}
              onClick={() => void onMove(item.id, 'down')}
              aria-label="下移"
              title="下移"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              className="rounded p-1 text-slate-300 dark:text-slate-500 hover:bg-white dark:hover:bg-slate-900 hover:text-red-500"
              onClick={() => void onRemove(item.id)}
              aria-label="删除"
              title="删除"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
