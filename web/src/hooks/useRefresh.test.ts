import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useRefresh } from './useRefresh';

/** 用可控分片模拟 SSE 流：避免依赖 jsdom 里是否有 ReadableStream。 */
function streamResponse(chunks: string[], init: { ok?: boolean; status?: number } = {}) {
  let index = 0;
  const body = {
    getReader() {
      return {
        read: async () => {
          if (index >= chunks.length) return { value: undefined, done: true };
          const value = new TextEncoder().encode(chunks[index++]);
          return { value, done: false };
        },
        cancel: async () => {},
      };
    },
  };
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    body,
  } as unknown as Response;
}

describe('useRefresh', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', 'tok-1');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('流式连接带上 Authorization，并派发非心跳事件', async () => {
    const onRefresh = vi.fn();
    const fetchMock = vi.fn(async () =>
      streamResponse([
        'data: {"type":"connected","reportId":7,"timestamp":"t0"}\n\n',
        'data: {"type":"heartbeat","reportId":7,"timestamp":"t1"}\n\n',
        'data: {"type":"data_changed","reportId":7,"timestamp":"t2","payload":{"ok":true}}\n\n',
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useRefresh({ reportId: 7, onRefresh }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/renewal/refresh/stream?reportId=7');
    expect((options.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');

    // 三帧里 connected 会触发一次，heartbeat 必须被吞掉，data_changed 再触发一次
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(onRefresh.mock.calls.map((call) => call[0].type)).toEqual(['connected', 'data_changed']);
    expect(result.current.lastEvent).toMatchObject({ type: 'data_changed' });
    // 流读完后按断线处理（等待退避重连），但整个过程不该产生错误
    expect(result.current.error).toBeNull();
  });

  it('401 时给出可读错误，而不是静默重连', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponse([], { ok: false, status: 401 })),
    );

    const { result } = renderHook(() => useRefresh({ reportId: 7 }));

    await waitFor(() => expect(result.current.error?.message).toBe('实时连接需要重新登录'));
    expect(result.current.isConnected).toBe(false);
  });
});
