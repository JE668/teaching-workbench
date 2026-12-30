import { Archive, History, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Card, CardHeader } from './ui/Card';
import { cn } from '../lib/utils';
import type { DraftHistoryPanelState } from '../hooks/useDraftHistoryPanel';
import type { DraftHistoryEntry } from '../types/index';

/**
 * 草稿历史侧栏。回访页与报告页原本各写了一份 100 行的同构 JSX，
 * 只有「标题 / 预览 / 标签」的取法不同，这部分由 renderMeta 注入。
 */
export interface DraftHistoryMeta {
  title: string;
  preview: string;
  /** 额外的小标签（如回访板块 chips），可省略 */
  extra?: React.ReactNode;
}

export interface DraftHistoryPanelProps {
  state: DraftHistoryPanelState;
  renderMeta: (item: DraftHistoryEntry) => DraftHistoryMeta;
  description?: string;
}

export function DraftHistoryPanel({ state, renderMeta, description }: DraftHistoryPanelProps) {
  if (!state.open) return null;

  return (
    <aside
      className="fixed right-0 top-0 h-full w-96 lg:static lg:h-auto lg:w-auto lg:grid-cols-1"
      style={{ zIndex: 40 }}
    >
      <div className="lg:col-span-1">
        <Card className="h-full flex flex-col">
          <CardHeader
            title="草稿历史"
            description={description ?? '最近 20 条自动保存记录，点击可恢复'}
            icon={<Archive className="h-4 w-4" />}
            action={
              state.history.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void state.clearAll()}
                  className="text-xs text-red-500 hover:underline"
                >
                  清空全部
                </button>
              ) : null
            }
          />
          <div className="flex-1 overflow-y-auto p-4">
            {state.loading ? (
              <div className="flex items-center justify-center h-32">
                <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
              </div>
            ) : state.history.length === 0 ? (
              <div className="text-center py-8 text-slate-500 dark:text-slate-400">
                <History className="mx-auto h-10 w-10 mb-2 opacity-50" />
                <p className="text-sm">暂无草稿历史</p>
                <p className="text-xs mt-1">编辑内容时会自动记录</p>
              </div>
            ) : (
              <ul className="space-y-3" role="list">
                {state.history.map((item) => {
                  const meta = renderMeta(item);
                  return (
                    <li
                      key={item.id}
                      onClick={() => void state.restore(item)}
                      className="group relative p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 ring-1 ring-slate-100 dark:ring-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 hover:ring-slate-200 dark:hover:ring-slate-700 transition-all cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2 pr-8">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs mb-1">
                            <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                              {meta.title}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {state.formatTime(item.createdAt)}
                            </span>
                            <span
                              className={cn(
                                'rounded-full px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset',
                                item.source === 'ai'
                                  ? 'bg-purple-50 text-purple-700 dark:text-purple-300 ring-purple-200'
                                  : item.source === 'manual'
                                    ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50'
                                    : 'bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700',
                              )}
                            >
                              {item.source === 'ai' ? 'AI' : item.source === 'manual' ? '手动' : '自动'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                            {meta.preview}
                          </div>
                          {meta.extra}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            // 删除按钮在整行可点的「恢复」区域里：冒泡必须先断在这里，
                            // 不能依赖 remove 的实现记得停（hook 换实现就会变成点删就恢复）
                            e.stopPropagation();
                            void state.remove(item.id);
                          }}
                          className="absolute right-2 top-2 opacity-0 group-hover:opacity-100 text-slate-300 dark:text-slate-500 hover:text-red-500 transition-opacity p-1"
                          aria-label="删除此历史记录"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>点击恢复此版本</span>
                        <RotateCcw className="h-3 w-3" />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </aside>
  );
}
