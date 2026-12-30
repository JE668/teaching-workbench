import { useCallback, useState } from 'react';
import { api } from '../api/client';
import { useToast } from '../components/ui/Toast';
import { relativeTime } from '../lib/utils';
import type { DraftHistoryEntry } from '../types/index';

/**
 * 草稿历史面板的数据层。
 *
 * 回访页与月度报告页原本各写了一份完全相同的「列历史 / 恢复 / 删除 / 清空」逻辑
 * （各 40 行上下，只有恢复后写回哪些字段不同），这里抽成一处，
 * 页面只提供 applyRestored 决定 payload 怎么落回自己的状态。
 */
export interface UseDraftHistoryPanelOptions {
  /**
   * 把历史 payload 写回页面状态。payload 与本页无关（历史表是按用户存的，
   * 不区分是回访草稿还是报告草稿）时请抛错，由 hook 统一提示恢复失败。
   */
  applyRestored: (payload: Record<string, unknown>) => void;
  /** 只列出本页认得的记录，默认全列 */
  filter?: (item: DraftHistoryEntry) => boolean;
  /** 时间显示，回访页用相对时间、报告页用绝对时间 */
  formatTime?: (createdAt: string) => string;
  /** 拉取条数，默认 20（与后端 MAX_HISTORY 一致） */
  limit?: number;
}

export interface DraftHistoryPanelState {
  open: boolean;
  history: DraftHistoryEntry[];
  loading: boolean;
  toggle: () => void;
  close: () => void;
  reload: () => Promise<void>;
  restore: (item: DraftHistoryEntry) => Promise<void>;
  remove: (id: number) => Promise<void>;
  clearAll: () => Promise<void>;
  formatTime: (createdAt: string) => string;
}

export function useDraftHistoryPanel({
  applyRestored,
  filter,
  formatTime = relativeTime,
  limit = 20,
}: UseDraftHistoryPanelOptions): DraftHistoryPanelState {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<DraftHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getDraftHistory(limit);
      const rows = res.history || [];
      setHistory(filter ? rows.filter(filter) : rows);
    } catch (err) {
      toast.error('加载草稿历史失败：' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setLoading(false);
    }
  }, [filter, limit, toast]);

  /** 打开时才拉数据：面板关着的时候不必为它发请求 */
  const toggle = useCallback(() => {
    setOpen((prev) => {
      if (!prev) void reload();
      return !prev;
    });
  }, [reload]);

  const close = useCallback(() => setOpen(false), []);

  const restore = useCallback(
    async (item: DraftHistoryEntry) => {
      try {
        const res = await api.restoreDraftHistory(item.id);
        if (!res.success || !res.payload) return;
        applyRestored(res.payload as Record<string, unknown>);
        setOpen(false);
        toast.success('已恢复到 ' + formatTime(item.createdAt) + ' 的版本');
      } catch (err) {
        toast.error('恢复失败：' + (err instanceof Error ? err.message : String(err)));
      }
    },
    [applyRestored, formatTime, toast],
  );

  const remove = useCallback(
    async (id: number) => {
      // 删除不可撤销，先问一句
      if (typeof window !== 'undefined' && !window.confirm('确定删除这条历史记录吗？')) return;
      try {
        await api.deleteDraftHistory(id);
        setHistory((prev) => prev.filter((h) => h.id !== id));
        toast.success('已删除');
      } catch (err) {
        toast.error('删除失败：' + (err instanceof Error ? err.message : String(err)));
      }
    },
    [toast],
  );

  const clearAll = useCallback(async () => {
    if (typeof window !== 'undefined' && !window.confirm('确定清空所有草稿历史吗？')) return;
    try {
      await api.clearDraftHistory();
      setHistory([]);
      toast.success('已清空历史');
    } catch (err) {
      toast.error('清空失败：' + (err instanceof Error ? err.message : String(err)));
    }
  }, [toast]);

  return { open, history, loading, toggle, close, reload, restore, remove, clearAll, formatTime };
}
