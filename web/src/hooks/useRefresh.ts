import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '../api/client';
import { authHeaders } from '../lib/authToken';

/**
 * 实时数据刷新 Hook
 * 支持 SSE (Server-Sent Events) 连接，自动重连，心跳检测
 *
 * 注意：这里没有用 EventSource。EventSource 不支持自定义请求头，也就带不了
 * Authorization，服务端 authMiddleware 一律回 401 —— 表现为「实时连接已建立」
 * 的提示闪过，其实一个事件都收不到，还白白重连 10 次。
 * 改用 fetch + ReadableStream 手工解析 SSE 帧：能带头、能用 AbortController 精确关闭。
 */
export interface RefreshEvent {
  type: 'connected' | 'heartbeat' | 'report_created' | 'report_updated' | 'report_deleted' | 'data_changed';
  reportId: number;
  userId?: number;
  timestamp: string;
  payload?: Record<string, unknown>;
}

export interface UseRefreshOptions {
  reportId: number | null;
  enabled?: boolean;
  onRefresh?: (event: RefreshEvent) => void;
  onConnect?: () => void;
  onDisconnect?: () => void;
  onError?: (error: Error) => void;
  reconnectInterval?: number; // 重连间隔，默认 5000ms
  maxReconnectAttempts?: number; // 最大重连次数，默认 10
}

export interface UseRefreshReturn {
  isConnected: boolean;
  lastEvent: RefreshEvent | null;
  error: Error | null;
  reconnect: () => void;
  disconnect: () => void;
}

export function useRefresh({
  reportId,
  enabled = true,
  onRefresh,
  onConnect,
  onDisconnect,
  onError,
  reconnectInterval = 5000,
  maxReconnectAttempts = 10,
}: UseRefreshOptions): UseRefreshReturn {
  const [isConnected, setIsConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<RefreshEvent | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isManualDisconnectRef = useRef(false);
  const enabledRef = useRef(enabled);
  // 回调一律走 ref：如果直接进 useCallback deps，页面里的内联回调每次渲染都是新引用，
  // 会放大成「connect 变化 → effect 重跑 → 报错 → setError → 页面重渲染 → connect 又变化」的无限循环
  // （流式连接失败 / fetch 抛错这类同步失败路径会瞬间打爆渲染循环）。
  const onRefreshRef = useRef(onRefresh);
  const onConnectRef = useRef(onConnect);
  const onDisconnectRef = useRef(onDisconnect);
  const onErrorRef = useRef(onError);
  const connectRef = useRef<() => void>(() => {});

  // 保持回调最新
  useEffect(() => {
    enabledRef.current = enabled;
    onRefreshRef.current = onRefresh;
    onConnectRef.current = onConnect;
    onDisconnectRef.current = onDisconnect;
    onErrorRef.current = onError;
  });

  const scheduleReconnect = useCallback(() => {
    if (isManualDisconnectRef.current || !enabledRef.current) return;

    if (reconnectAttemptsRef.current >= maxReconnectAttempts) {
      const stopError = new Error('实时连接多次失败，已停止重试');
      setError(stopError);
      onErrorRef.current?.(stopError);
      return;
    }

    reconnectAttemptsRef.current += 1;
    const delay = reconnectInterval * Math.min(reconnectAttemptsRef.current, 5); // 指数退避，最多 5 倍

    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
    reconnectTimeoutRef.current = setTimeout(() => connectRef.current(), delay);
  }, [reconnectInterval, maxReconnectAttempts]);

  const connect = useCallback(() => {
    if (!reportId || !enabledRef.current) return;

    // 关闭现有连接
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const handleFrame = (frame: string) => {
      // 一帧可能有多行（event:/id:/data:），只取 data
      const dataLine = frame
        .split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trim())
        .join('');
      if (!dataLine) return;
      try {
        const data = JSON.parse(dataLine) as RefreshEvent;
        setLastEvent(data);
        // 忽略心跳事件
        if (data.type === 'heartbeat') return;
        onRefreshRef.current?.(data);
      } catch {
        // 半帧、注释行、服务端握手噪声：跳过，不影响后续帧
      }
    };

    void (async () => {
      try {
        const response = await fetch('/api/renewal/refresh/stream?reportId=' + reportId, {
          credentials: 'include',
          headers: { Accept: 'text/event-stream', ...authHeaders() },
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            response.status === 401 ? '实时连接需要重新登录' : '实时连接失败（' + response.status + '）',
          );
        }
        if (!response.body) throw new Error('实时连接不可用：当前浏览器不支持流式响应');

        setIsConnected(true);
        setError(null);
        reconnectAttemptsRef.current = 0;
        onConnectRef.current?.();

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let boundary = buffer.indexOf('\n\n');
          while (boundary >= 0) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            handleFrame(frame);
            boundary = buffer.indexOf('\n\n');
          }
        }

        if (controller.signal.aborted) return;
        // 服务端正常收尾（重启、超时关闭）：当作断线，退避后重连
        setIsConnected(false);
        scheduleReconnect();
      } catch (err) {
        if (controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : '实时连接中断';
        setIsConnected(false);
        setError(new Error(message));
        onErrorRef.current?.(new Error(message));
        onDisconnectRef.current?.();
        scheduleReconnect();
      }
    })();
  }, [reportId, scheduleReconnect]);

  connectRef.current = connect;

  const disconnect = useCallback(() => {
    isManualDisconnectRef.current = true;

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    abortRef.current?.abort();
    abortRef.current = null;

    setIsConnected(false);
    onDisconnectRef.current?.();
  }, []);

  const reconnect = useCallback(() => {
    isManualDisconnectRef.current = false;
    reconnectAttemptsRef.current = 0;
    connect();
  }, [connect]);

  // 组件挂载/卸载时连接/断开
  useEffect(() => {
    if (reportId && enabled) {
      connect();
    } else {
      disconnect();
    }

    return () => {
      disconnect();
    };
  }, [reportId, enabled, connect, disconnect]);

  return {
    isConnected,
    lastEvent,
    error,
    reconnect,
    disconnect,
  };
}

/**
 * 轮询降级 Hook - 当 SSE 不可用时使用
 */
export interface UsePollingOptions {
  reportId: number | null;
  enabled?: boolean;
  interval?: number; // 轮询间隔，默认 30000ms
  onRefresh?: (event: RefreshEvent) => void;
}

export interface UsePollingReturn {
  isPolling: boolean;
  lastEvent: RefreshEvent | null;
  error: Error | null;
  start: () => void;
  stop: () => void;
}

export function usePolling({
  reportId,
  enabled = true,
  interval = 30000,
  onRefresh,
}: UsePollingOptions): UsePollingReturn {
  const [isPolling, setIsPolling] = useState(false);
  const [lastEvent, setLastEvent] = useState<RefreshEvent | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastHashRef = useRef<string>('');

  const onPollRefreshRef = useRef(onRefresh);
  onPollRefreshRef.current = onRefresh;

  const fetchData = useCallback(async () => {
    if (!reportId) return;

    try {
      // 走 api client：轮询原先用裸 fetch，没带 Authorization，每次都是 401，
      // 于是「SSE 失败 → 轮询兜底」这条链路整条都拿不到数据。
      const data = await api.request<Record<string, unknown>>(
        '/renewal/analytics/rate-overview?reportId=' + reportId,
      );
      const hash = JSON.stringify(data);

      if (lastHashRef.current && hash !== lastHashRef.current) {
        const event: RefreshEvent = {
          type: 'data_changed',
          reportId,
          timestamp: new Date().toISOString(),
          payload: data,
        };
        setLastEvent(event);
        onPollRefreshRef.current?.(event);
      }

      lastHashRef.current = hash;
      setError(null);
    } catch (err) {
      setError(err as Error);
    }
  }, [reportId]);

  const start = useCallback(() => {
    if (intervalRef.current) return;

    setIsPolling(true);
    fetchData(); // 立即执行一次

    intervalRef.current = setInterval(fetchData, interval);
  }, [fetchData, interval]);

  const stop = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setIsPolling(false);
  }, []);

  useEffect(() => {
    if (enabled && reportId) {
      start();
    } else {
      stop();
    }

    return () => stop();
  }, [enabled, reportId, start, stop]);

  return {
    isPolling,
    lastEvent,
    error,
    start,
    stop,
  };
}

/**
 * 组合 Hook - 优先使用 SSE，失败时降级到轮询
 */
export interface UseAutoRefreshOptions {
  reportId: number | null;
  enabled?: boolean;
  onRefresh?: (event: RefreshEvent) => void;
  preferSSE?: boolean;
}

export interface UseAutoRefreshReturn {
  isConnected: boolean;
  isPolling: boolean;
  lastEvent: RefreshEvent | null;
  error: Error | null;
  refresh: () => void;
}

export function useAutoRefresh({
  reportId,
  enabled = true,
  onRefresh,
  preferSSE = true,
}: UseAutoRefreshOptions): UseAutoRefreshReturn {
  const sse = useRefresh({
    reportId,
    enabled: enabled && preferSSE,
    onRefresh,
  });

  const polling = usePolling({
    reportId,
    enabled: enabled && (!preferSSE || !sse.isConnected),
    onRefresh,
  });

  const refresh = useCallback(() => {
    // 手动触发刷新：同样走 api client，裸 fetch 会因缺 Authorization 被拒
    if (reportId) {
      api.request('/renewal/refresh/trigger', {
        method: 'POST',
        body: JSON.stringify({ reportId }),
      }).catch(() => {
        // 触发失败不该打断页面：SSE / 轮询仍会带来下一次数据
      });
    }
  }, [reportId]);

  return {
    isConnected: sse.isConnected,
    isPolling: polling.isPolling,
    lastEvent: sse.lastEvent || polling.lastEvent,
    error: sse.error || polling.error,
    refresh,
  };
}

export default useRefresh;
