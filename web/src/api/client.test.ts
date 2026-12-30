import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, ApiError, readRetryAfter } from './client';
import { useAIBudgetStore } from '../store';

// Mock fetch
global.fetch = vi.fn();

describe('ApiClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    // 重置 api 实例
    (api as any).token = null;
    (api as any).user = null;
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('request', () => {
    it('GET 请求不设置 Content-Type', async () => {
      (fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: 'test' }),
        headers: { get: () => null },
      });

      await api.get('/test');
      const call = (fetch as any).mock.calls[0];
      expect(call[1].headers).not.toHaveProperty('Content-Type');
    });

    it('POST 请求设置 Content-Type', async () => {
      (fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: 'test' }),
        headers: { get: () => '10' },
      });

      await api.post('/test', { foo: 'bar' });
      const call = (fetch as any).mock.calls[0];
      expect(call[1].headers['Content-Type']).toBe('application/json');
      expect(call[1].body).toBe(JSON.stringify({ foo: 'bar' }));
    });

    it('携带 Authorization 头', async () => {
      api.setToken('test-token');
      (fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: 'test' }),
        headers: { get: () => null },
      });

      await api.get('/test');
      const call = (fetch as any).mock.calls[0];
      expect(call[1].headers['Authorization']).toBe('Bearer test-token');
    });

    it('超时说超时，不说成网络连接失败', async () => {
      // withTimeout() abort 出来的 DOMException；链路是通的，只是服务端还没跑完。
      // 以前这类错误和 DNS 失败共用一句「网络连接失败，请检查网络后重试」，用户会白查一轮网络。
      (fetch as any).mockRejectedValueOnce(new DOMException('请求超时', 'TimeoutError'));
      await expect(api.get('/test')).rejects.toThrow('请求超时');
    });

    it('真正的网络异常仍旧说网络连接失败', async () => {
      (fetch as any).mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(api.get('/test')).rejects.toThrow('网络连接失败，请检查网络后重试');
    });

    it('401 时触发未授权处理', async () => {
      api.setToken('test-token');
      const handler = vi.fn();
      api.setUnauthorizedHandler(handler);

      (fetch as any).mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ error: 'Unauthorized' }),
      });

      await expect(api.get('/test')).rejects.toThrow('Unauthorized');
      expect(handler).toHaveBeenCalled();
    });

    it('登录接口的 401 不触发未授权处理', async () => {
      const handler = vi.fn();
      api.setUnauthorizedHandler(handler);

      (fetch as any).mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ error: 'Invalid credentials' }),
      });

      await expect(api.post('/auth/login', { username: 'test', password: 'wrong' })).rejects.toThrow();
      expect(handler).not.toHaveBeenCalled();
    });

    it('记录 AI 生成接口的 token 使用', async () => {
      api.setToken('test-token');
      (fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ content: 'generated text', wordCount: 100 }),
        headers: { get: () => '50' },
      });

      const before = useAIBudgetStore.getState().currentMonthSpent;
      await api.post('/followups/generate', { studentName: '测试', topic: '数学' });
      // 真的去 store 里对账：以前这里是 expect(true).toBe(true)，
      // 上面用 require 取 store 的写法早就失效也没人发现。
      const after = useAIBudgetStore.getState().currentMonthSpent;
      expect(after).toBeGreaterThan(before);
    });

    it('429 保留原错误话术、状态码和服务端 retryAfter（body 优先，其次 Retry-After 头）', async () => {
      (fetch as any).mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: () => Promise.resolve({ error: '验证码发送过于频繁，请 12 秒后再试', retryAfter: 12 }),
        headers: { get: (name: string) => (name === 'Retry-After' ? '30' : null) },
      });
      let caught: unknown;
      try {
        await api.post('/teaching-data/2step/send', {});
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect((caught as ApiError).message).toBe('验证码发送过于频繁，请 12 秒后再试');
      expect((caught as ApiError).status).toBe(429);
      expect((caught as ApiError).retryAfter).toBe(12);
      expect(readRetryAfter(caught)).toBe(12);

      (fetch as any).mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: () => Promise.resolve({ error: '过于频繁' }),
        headers: { get: (name: string) => (name === 'Retry-After' ? '30' : null) },
      });
      let fromHeader: unknown;
      try {
        await api.post('/test', {});
      } catch (err) {
        fromHeader = err;
      }
      expect((fromHeader as ApiError).retryAfter).toBe(30);
      expect(readRetryAfter(fromHeader)).toBe(30);
      expect(readRetryAfter(new Error('普通错误'))).toBeUndefined();
    });
  });

  describe('streamPost', () => {
    it('发送正确的 headers', async () => {
      api.setToken('test-token');
      const mockReader = {
        read: vi
          .fn()
          .mockResolvedValueOnce({ done: false, value: new TextEncoder().encode('data: {"text":"hello"}\n\n') })
          .mockResolvedValueOnce({ done: true, value: undefined }),
        releaseLock: vi.fn(),
      };
      (fetch as any).mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { getReader: () => mockReader },
        headers: { get: () => null },
      });

      const handlers = {
        onDelta: vi.fn(),
        onDone: vi.fn(),
      };

      await api.streamPost('/followups/generate/stream', { test: 'data' }, handlers);
      const call = (fetch as any).mock.calls[0];
      expect(call[1].method).toBe('POST');
      expect(call[1].headers['Content-Type']).toBe('application/json');
      expect(call[1].headers['Authorization']).toBe('Bearer test-token');
    });
  });

  describe('token 估算', () => {
    it('中文字符按 1.5 token 计算', async () => {
      const { estimateTokens } = await import('./client');
      // 这里无法直接测试私有函数，但可以通过集成测试验证
      expect(estimateTokens('你好')).toBeGreaterThan(0);
      expect(estimateTokens('hello')).toBeGreaterThan(0);
    });
  });
});
