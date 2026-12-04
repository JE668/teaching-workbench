import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { ToastProvider } from '../components/ui/Toast';
import { useDraftHistoryPanel } from './useDraftHistoryPanel';
import { api } from '../api/client';
import type { DraftHistoryEntry } from '../types/index';

/**
 * 草稿历史面板：回访页与报告页共用。这里只测数据层语义，
 * 页面各自「恢复后写回哪些字段」由 pages 的用例覆盖。
 */

vi.mock('../api/client', () => ({
  api: {
    getDraftHistory: vi.fn(),
    restoreDraftHistory: vi.fn(),
    deleteDraftHistory: vi.fn(),
    clearDraftHistory: vi.fn(),
  },
}));

const getDraftHistory = api.getDraftHistory as Mock;
const restoreDraftHistory = api.restoreDraftHistory as Mock;
const deleteDraftHistory = api.deleteDraftHistory as Mock;
const clearDraftHistory = api.clearDraftHistory as Mock;

const wrapper = ({ children }: { children: React.ReactNode }) => <ToastProvider>{children}</ToastProvider>;

function entry(id: number, over: Partial<DraftHistoryEntry> = {}): DraftHistoryEntry {
  return {
    id,
    payload: { content: '第 ' + id + ' 版' },
    createdAt: '2026-12-04 10:00:00',
    source: 'auto',
    clientId: null,
    ...over,
  };
}

const confirmMock = vi.fn(() => true);

beforeEach(() => {
  vi.clearAllMocks();
  confirmMock.mockReturnValue(true);
  vi.stubGlobal('confirm', confirmMock);
  getDraftHistory.mockResolvedValue({ history: [entry(2), entry(1)] });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useDraftHistoryPanel', () => {
  it('打开时才拉历史，关闭不会重复请求', async () => {
    const { result } = renderHook(() => useDraftHistoryPanel({ applyRestored: vi.fn() }), { wrapper });
    expect(getDraftHistory).not.toHaveBeenCalled();

    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.history).toHaveLength(2));
    expect(result.current.open).toBe(true);
    expect(getDraftHistory).toHaveBeenCalledWith(20);

    await act(async () => {
      result.current.toggle();
    });
    expect(result.current.open).toBe(false);
    expect(getDraftHistory).toHaveBeenCalledTimes(1);
  });

  it('恢复：把 payload 交给页面，并收起面板', async () => {
    const applyRestored = vi.fn();
    restoreDraftHistory.mockResolvedValue({ success: true, payload: { content: '旧版内容' } });
    const { result } = renderHook(() => useDraftHistoryPanel({ applyRestored }), { wrapper });

    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.open).toBe(true));

    await act(async () => {
      await result.current.restore(entry(1));
    });
    expect(restoreDraftHistory).toHaveBeenCalledWith(1);
    expect(applyRestored).toHaveBeenCalledWith({ content: '旧版内容' });
    expect(result.current.open).toBe(false);
  });

  it('恢复失败时不清空面板、不调用页面写回', async () => {
    const applyRestored = vi.fn();
    restoreDraftHistory.mockRejectedValue(new Error('历史版本不存在'));
    const { result } = renderHook(() => useDraftHistoryPanel({ applyRestored }), { wrapper });

    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.open).toBe(true));

    await act(async () => {
      await result.current.restore(entry(9));
    });
    expect(applyRestored).not.toHaveBeenCalled();
    expect(result.current.open).toBe(true);
  });

  it('删除需要二次确认，取消则不发请求', async () => {
    confirmMock.mockReturnValue(false);
    const { result } = renderHook(() => useDraftHistoryPanel({ applyRestored: vi.fn() }), { wrapper });
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.history).toHaveLength(2));

    await act(async () => {
      await result.current.remove(2);
    });
    expect(confirmMock).toHaveBeenCalled();
    expect(deleteDraftHistory).not.toHaveBeenCalled();
    expect(result.current.history).toHaveLength(2);
  });

  it('删除成功后从列表移除（阻止冒泡到「恢复」由面板组件负责）', async () => {
    deleteDraftHistory.mockResolvedValue({ success: true });
    const { result } = renderHook(() => useDraftHistoryPanel({ applyRestored: vi.fn() }), { wrapper });
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.history).toHaveLength(2));

    await act(async () => {
      await result.current.remove(2);
    });
    expect(deleteDraftHistory).toHaveBeenCalledWith(2);
    expect(result.current.history.map((h) => h.id)).toEqual([1]);
  });

  it('清空：确认后清本地列表，取消则保留', async () => {
    clearDraftHistory.mockResolvedValue({ success: true });
    const { result } = renderHook(() => useDraftHistoryPanel({ applyRestored: vi.fn() }), { wrapper });
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.history).toHaveLength(2));

    confirmMock.mockReturnValue(false);
    await act(async () => {
      await result.current.clearAll();
    });
    expect(clearDraftHistory).not.toHaveBeenCalled();
    expect(result.current.history).toHaveLength(2);

    confirmMock.mockReturnValue(true);
    await act(async () => {
      await result.current.clearAll();
    });
    expect(clearDraftHistory).toHaveBeenCalled();
    expect(result.current.history).toEqual([]);
  });


  it('filter 只列本页认得的记录（历史表按用户存，报告与回访会混在一起）', async () => {
    getDraftHistory.mockResolvedValue({
      history: [
        entry(3, { payload: { content: '回访草稿' } }),
        entry(2, { payload: { summaryIntro: '报告草稿' } }),
        entry(1, { payload: { planIntro: '报告规划' } }),
      ],
    });
    const { result } = renderHook(
      () => useDraftHistoryPanel({ applyRestored: vi.fn(), filter: (item) => !!(item.payload as any).content }),
      { wrapper }
    );
    await act(async () => {
      result.current.toggle();
    });
    await waitFor(() => expect(result.current.history).toHaveLength(1));
    expect(result.current.history[0].id).toBe(3);
  });

  it('formatTime 默认相对时间，可被页面覆盖为绝对时间', () => {
    const { result } = renderHook(
      () => useDraftHistoryPanel({ applyRestored: vi.fn(), formatTime: (s) => 'T:' + s }),
      { wrapper }
    );
    expect(result.current.formatTime('2026-12-04')).toBe('T:2026-12-04');
  });
});
