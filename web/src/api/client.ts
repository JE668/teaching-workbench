const BASE_URL = '/api';

import type { DraftHistoryEntry, User } from '../types/index';
import { useAIBudgetStore } from '../store';

type UnauthorizedHandler = () => void;

/** HTTP 错误：保留原有 message，同时把状态码与服务端 retryAfter 带给页面（如验证码冷却倒计时） */
export class ApiError extends Error {
  readonly status?: number;
  readonly retryAfter?: number;
  readonly data?: Record<string, unknown>;

  constructor(message: string, init: { status?: number; retryAfter?: number; data?: Record<string, unknown> } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = init.status;
    this.retryAfter = init.retryAfter;
    this.data = init.data;
  }
}

function parseRetryAfter(errorData: Record<string, unknown>, response: Response): number | undefined {
  const raw = errorData.retryAfter ?? response.headers?.get?.('Retry-After');
  if (raw === null || raw === undefined || raw === '') return undefined;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.max(1, Math.ceil(seconds));
}

/** 从 ApiError（或其他带 retryAfter 的异常）读取冷却秒数 */
export function readRetryAfter(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const raw = (error as { retryAfter?: unknown }).retryAfter;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.max(1, Math.ceil(raw));
}

// 简单的 token 估算：中文约 1.5 token/字符，英文约 0.75 token/字符
export function estimateTokens(text: string): number {
  const chinese = (text.match(/[一-龥]/g) || []).length;
  const english = (text.match(/[a-zA-Z]/g) || []).length;
  const other = text.length - chinese - english;
  return Math.round(chinese * 1.5 + english * 0.75 + other * 1);
}

async function fetchApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    // 按 name 判，不用 instanceof Error：DOMException 在部分 Node 版本 / 测试环境里
    // 并不挂到 Error 原型链上，用 instanceof 会把超时又误判成网络失败。
    const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
    if (name === 'AbortError') throw error;
    // TimeoutError 是 withTimeout() 自己 abort 出来的，链路是通的，只是等太久了。
    // 以前一律报「网络连接失败」，用户会去查网线/代理，而真实原因是同步还没跑完。
    if (name === 'TimeoutError') {
      throw new Error('请求超时：服务端还在处理，等一会儿刷新页面看结果（别重复点）');
    }
    throw new Error('网络连接失败，请检查网络后重试');
  }
}

/**
 * 合并外部 AbortSignal 与内部超时信号。
 * 任一触发即中止；返回 controller 便于调用方在请求完成后清理定时器。
 * @param external 调用方传入的 signal（可能为 undefined）
 * @param timeoutMs 请求超时毫秒数；0 或 falsy 表示不限时
 */
function withTimeout(
  external: AbortSignal | null | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  if (!timeoutMs) {
    if (!external) return { signal: new AbortController().signal, cleanup: () => {} };
    // 仅外部信号：原样返回即可（fetch 接受任意 AbortSignal）
    return { signal: external, cleanup: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('请求超时', 'TimeoutError')), timeoutMs);
  const onExternalAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener('abort', onExternalAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onExternalAbort);
    },
  };
}

/** 各类请求的默认超时（毫秒）。0 = 不限时。 */
const DEFAULT_TIMEOUTS = {
  request: 15_000,
  upload: 60_000,
  stream: 0, // SSE 长连接，超时由服务端 watchdog 控制
} as const;

class ApiClient {
  private token: string | null = null;
  private user: User | null = null;
  private onUnauthorized: UnauthorizedHandler | null = null;

  /**
   * 注册「登录态失效」回调（由 AuthProvider 注入）。
   * 作用：任何请求收到 401 时统一清掉本地登录态并跳回登录页，
   * 而不是在页面上弹一句"认证令牌无效"让用户摸不着头脑。
   */
  setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
    this.onUnauthorized = handler;
  }

  /**
   * 这个 401 是不是「顶掉工作台登录态」的信号。
   * 两类不触发：
   *  - /auth/login、/auth/register：401 就是账号密码错，重登会死循环
   *  - /teaching-data/*：那是晓教育平台的 401（平台账号密码错 / 上游 token 过期），
   *    跟工作台登录态无关；以前会顺手把人踢下线，用户在「连接教学平台」里输错一次
   *    公司账号，整个工作台就登出了
   */
  private isAuthPath(path: string) {
    return path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/teaching-data/');
  }

  /**
   * 统一的 401 处理。
   * 仅当"本次请求确实带了令牌"且"不是登录/注册接口"时才触发，
   * 避免密码输错就把会话清掉。
   */
  private handleUnauthorized(path: string, hadToken: boolean) {
    if (!hadToken || this.isAuthPath(path)) return;
    this.clearAuth();
    this.onUnauthorized?.();
  }

  setToken(token: string) {
    this.token = token;
    localStorage.setItem('token', token);
  }

  setTokenFromStorage() {
    this.token = localStorage.getItem('token');
    // localStorage 可能被外部写坏（旧版本残留、其他脚本、手工改）：
    // 裸 parse 抛错会让应用在启动阶段白屏，而不是降级到未登录。
    const raw = localStorage.getItem('user');
    if (!raw) {
      this.user = null;
      return;
    }
    try {
      this.user = JSON.parse(raw);
    } catch {
      this.user = null;
      localStorage.removeItem('user');
    }
  }

  getUser() {
    return this.user;
  }

  setUser(user: User) {
    this.user = user;
    localStorage.setItem('user', JSON.stringify(user));
  }

  clearAuth() {
    this.token = null;
    this.user = null;
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }

  getToken(): string | null {
    return this.token;
  }

  /** 判断是否需要记录 token 用量（AI 生成相关接口） */
  private shouldTrackTokens(path: string): boolean {
    return (
      path.startsWith('/followups/generate') ||
      path.startsWith('/reports/') ||
      path.startsWith('/observations/') ||
      path.startsWith('/lesson-plans/') ||
      path.startsWith('/ai/')
    );
  }

  /** 记录 token 使用到预算 store */
  private recordTokenUsage(promptTokens: number, completionTokens: number): void {
    try {
      // 简单估算：SenseNova 约 0.002 元/1K tokens (参考价)
      const totalTokens = promptTokens + completionTokens;
      const cost = (totalTokens / 1000) * 0.002;
      // 曾用 require('../store') 取 store —— 浏览器 ESM 下没有 require，
      // 且 store 上根本没有 recordUsage 方法，整段被 catch 吞掉，等于从未记账。
      useAIBudgetStore.getState().addSpent(cost);
    } catch {
      // store 可能未初始化，静默忽略
    }
  }

  async request<T>(path: string, options: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
    if (path.startsWith('/api/') || path === '/api') {
      throw new Error('API 路径配置错误：request() 已自动添加 /api 前缀');
    }

    // W12：只有带 body 的请求才设 Content-Type。GET/DELETE 不带 body，
    // 设置 Content-Type 反而会让部分网关/反代误判为不合法请求并直接拒绝。
    const headers: Record<string, string> = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers as Record<string, string>),
    };

    if (this.token) {
      headers['Authorization'] = 'Bearer ' + this.token;
    }

    // 大多数请求保持 15 秒超时；分页提取等长任务可显式放宽，且不把自定义字段传给 fetch。
    const { timeoutMs = DEFAULT_TIMEOUTS.request, ...fetchOptions } = options;
    const { signal: mergedSignal, cleanup } = withTimeout(options.signal, timeoutMs);
    try {
      const response = await fetchApi(BASE_URL + path, {
        ...fetchOptions,
        headers,
        signal: mergedSignal,
      });

      if (!response.ok) {
        const errorData = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (response.status === 401) {
          this.handleUnauthorized(path, !!this.token);
        }
        const serverMessage = (errorData.error as string) || (errorData.message as string) || '';
        throw new ApiError(serverMessage || '请求失败', {
          status: response.status,
          retryAfter: parseRetryAfter(errorData, response),
          data: errorData,
        });
      }

      // 204 / 无 Content-Length 的成功响应没有 JSON body，
      // 一律 response.json() 会抛 "Unexpected end of JSON input" 而不是拿到成功。
      if (response.status === 204) return undefined as T;
      const len = response.headers.get('content-length');
      if (len === '0') return undefined as T;
      const data = (await response.json()) as T;

      // 记录 token 使用（仅 AI 生成相关接口）
      if (this.shouldTrackTokens(path)) {
        const promptTokens = estimateTokens(JSON.stringify(options.body || ''));
        const completionTokens = estimateTokens(JSON.stringify(data));
        this.recordTokenUsage(promptTokens, completionTokens);
      }

      return data;
    } finally {
      cleanup();
    }
  }

  async upload<T>(path: string, formData: FormData, signal?: AbortSignal): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token) {
      headers['Authorization'] = 'Bearer ' + this.token;
    }
    const { signal: mergedSignal, cleanup } = withTimeout(signal, DEFAULT_TIMEOUTS.upload);
    let response: Response;
    try {
      response = await fetchApi(BASE_URL + path, {
        method: 'POST',
        headers,
        body: formData,
        signal: mergedSignal,
      });
    } finally {
      // 注意：upload 在拿到 response 后还要读 body（json），不能立即 cleanup；
      // 但 abort 只影响 fetch 阶段，body 读取不受 signal 控制，这里立即 cleanup 是安全的。
      cleanup();
    }
    if (!response.ok) {
      // 注意：反向代理层（nginx / Lucky 等）拒绝时返回的是 HTML 错误页，
      // 解析 JSON 会失败。此时必须把 HTTP 状态带出来，
      // 否则用户只看到笼统的"上传失败"，无从排查。
      const errorData = await response.json().catch(() => ({}) as Record<string, unknown>);

      if (response.status === 401) {
        this.handleUnauthorized(path, !!this.token);
      }

      if (errorData?.error) throw new Error(errorData.error);

      if (response.status === 413) {
        throw new Error('图片过大被拒绝，单张不能超过 40MB（可能是反向代理的体积限制）');
      }
      throw new Error('上传失败（HTTP ' + response.status + '）');
    }
    return response.json();
  }

  /**
   * GET 并以 SSE 流式接收（用于跨设备草稿同步）。
   *
   * 为什么不用 EventSource：它无法携带 Authorization 头，
   * 而我们的鉴权是 JWT 头（非 cookie）。用 fetch 流即可带上头。
   */
  async streamGet(
    path: string,
    handlers: { onEvent?: (event: string, data: any) => void; onOpen?: () => void },
    signal?: AbortSignal,
  ): Promise<void> {
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;

    const res = await fetchApi(BASE_URL + path, { method: 'GET', headers, signal });

    if (!res.ok) {
      if (res.status === 401) {
        this.handleUnauthorized(path, !!this.token);
      }
      throw new Error('订阅失败: ' + res.status);
    }
    if (!res.body) {
      throw new Error('当前环境不支持流式响应');
    }

    handlers.onOpen?.();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const dispatch = (frame: string) => {
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) return;

      let data: any = null;
      try {
        data = JSON.parse(dataLines.join('\n'));
      } catch {
        return;
      }
      handlers.onEvent?.(event, data);
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        // 冲掉可能残留的最后一帧
        if (buffer.trim()) dispatch(buffer);
        break;
      }

      buffer += decoder.decode(value, { stream: true });

      // SSE 以空行分帧；注意分隔符可能被网络切成两半
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (frame.trim()) dispatch(frame);
      }
    }
  }

  /**
   * POST 并以 SSE 流式接收（用于 AI 生成）。
   * 事件：delta | regenerating | done | error
   */
  async streamPost(
    path: string,
    body: unknown,
    handlers: {
      onDelta?: (text: string) => void;
      onRegenerating?: (wordCount: number) => void;
      onDone?: (payload: { content: string; wordCount: number; regenerated: boolean }) => void;
      onError?: (message: string, error?: { status?: number; detail?: unknown }) => void;
    },
    signal?: AbortSignal,
  ): Promise<void> {
    const resumeEnabled = path === '/followups/generate/stream';
    const maxResumeAttempts = 3;
    let streamId = '';
    let lastEventId = 0;
    let resumeAttempts = 0;
    let finished = false;

    const waitBeforeResume = async () => {
      resumeAttempts++;
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, 100);
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
      });

      // 浏览器仍离线时不要快速烧完重试次数；恢复网络后继续同一条流。
      if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && !navigator.onLine) {
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            window.removeEventListener('online', onOnline);
            signal?.removeEventListener('abort', onAbort);
          };
          const onOnline = () => {
            cleanup();
            resolve();
          };
          const onAbort = () => {
            cleanup();
            const error = new Error('Aborted');
            error.name = 'AbortError';
            reject(error);
          };
          window.addEventListener('online', onOnline, { once: true });
          if (signal?.aborted) onAbort();
          else {
            signal?.addEventListener('abort', onAbort, { once: true });
            if (navigator.onLine) onOnline();
          }
        });
      }
    };

    for (;;) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
      if (resumeEnabled && streamId) {
        headers['X-Stream-ID'] = streamId;
        headers['Last-Event-ID'] = String(lastEventId);
      }

      let res: Response;
      try {
        res = await fetchApi(BASE_URL + path, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal,
        });
      } catch (error) {
        if ((error instanceof Error && error.name === 'AbortError') || signal?.aborted) throw error;
        if (resumeEnabled && streamId && resumeAttempts < maxResumeAttempts) {
          await waitBeforeResume();
          continue;
        }
        throw error;
      }

      if (resumeEnabled) {
        const responseStreamId = res.headers?.get?.('x-stream-id');
        if (responseStreamId) streamId = responseStreamId;
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}) as Record<string, unknown>);
        if (
          resumeEnabled &&
          streamId &&
          res.status === 409 &&
          err.code === 'STREAM_IN_PROGRESS' &&
          resumeAttempts < maxResumeAttempts
        ) {
          await waitBeforeResume();
          continue;
        }
        if (res.status === 401) this.handleUnauthorized(path, !!this.token);
        const e = new Error(err.error || '请求失败') as Error & { status?: number; detail?: unknown };
        e.status = res.status;
        e.detail = err;
        throw e;
      }
      if (!res.body) throw new Error('当前环境不支持流式响应');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const dispatch = (frame: string) => {
        let event = 'message';
        let id: string | null = null;
        const dataLines: string[] = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) return;

        let data: any = null;
        try {
          data = JSON.parse(dataLines.join('\n'));
        } catch {
          return;
        }

        if (event === 'delta') {
          if (id && /^\d+$/.test(id)) {
            const seq = Number(id);
            if (seq <= lastEventId) return;
            lastEventId = seq;
          }
          handlers.onDelta?.(data.text || '');
        } else if (event === 'regenerating') {
          handlers.onRegenerating?.(data.wordCount);
        } else if (event === 'done') {
          finished = true;
          // 记录流式生成的 token 使用
          if (data.content) {
            const promptTokens = estimateTokens(JSON.stringify(body));
            const completionTokens = estimateTokens(data.content);
            this.recordTokenUsage(promptTokens, completionTokens);
          }
          handlers.onDone?.(data);
        } else if (event === 'error') {
          finished = true;
          handlers.onError?.(data.error || '生成失败', { status: data.status, detail: data });
        }
      };

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sep: number;
          while ((sep = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            if (frame.trim()) dispatch(frame);
          }
        }
        if (buffer.trim()) dispatch(buffer);
      } catch (error) {
        if ((error instanceof Error && error.name === 'AbortError') || signal?.aborted) throw error;
        if (!resumeEnabled || !streamId) throw error;
        // reader 的网络错误与正常 EOF 一样进入下面的有限次续传。
      } finally {
        try {
          reader.releaseLock();
        } catch {
          /* ignore */
        }
      }

      if (finished) return;
      if (resumeEnabled && streamId && resumeAttempts < maxResumeAttempts) {
        await waitBeforeResume();
        continue;
      }
      handlers.onError?.('生成中断，请重试');
      return;
    }
  }

  /**
   * POST 并以 SSE 接收任意事件（长耗时批量任务用）。
   *
   * 与 streamPost 的区别：不认死事件名，原样回调 (event, data)，
   * 事件词汇表由服务端决定（如批量定档的 start / progress / done / error）。
   */
  async streamPostRaw(
    path: string,
    body: unknown,
    handlers: { onEvent?: (event: string, data: any) => void; onOpen?: () => void },
    signal?: AbortSignal,
  ): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;

    const res = await fetchApi(BASE_URL + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}) as Record<string, unknown>);
      if (res.status === 401) {
        this.handleUnauthorized(path, !!this.token);
      }
      throw new Error(err.error || '请求失败');
    }
    if (!res.body) {
      throw new Error('当前环境不支持流式响应');
    }

    handlers.onOpen?.();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const dispatch = (frame: string) => {
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) return;
      let data: any = null;
      try {
        data = JSON.parse(dataLines.join('\n'));
      } catch {
        return;
      }
      handlers.onEvent?.(event, data);
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          if (frame.trim()) dispatch(frame);
        }
      }
      if (buffer.trim()) dispatch(buffer);
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  }

  /** 下载文件（返回 Blob，供前端另存） */
  async download(path: string): Promise<Blob> {
    return (await this.downloadFile(path)).blob;
  }

  /** 下载文件并带回服务器给的文件名 */
  async downloadFile(path: string): Promise<{ blob: Blob; filename: string }> {
    const headers: Record<string, string> = {};
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;

    const res = await fetchApi(BASE_URL + path, { headers });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}) as Record<string, unknown>);
      if (res.status === 401) {
        this.handleUnauthorized(path, !!this.token);
      }
      throw new Error(err.error || '下载失败');
    }
    return { blob: await res.blob(), filename: filenameFromHeaders(res.headers) || '下载文件' };
  }

  get<T = any>(path: string): Promise<T> {
    return this.request<T>(path);
  }

  post<T = any>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method: 'POST', body: JSON.stringify(body) });
  }

  put<T = any>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PUT', body: JSON.stringify(body) });
  }

  patch<T = any>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
  }

  delete<T = any>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: 'DELETE',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  /** 草稿历史相关 API */
  async getDraftHistory(limit?: number): Promise<{ history: DraftHistoryEntry[] }> {
    const params = limit ? `?limit=${limit}` : '';
    return this.request(`/draft/history${params}`);
  }

  async restoreDraftHistory(
    id: number,
    clientId?: string,
  ): Promise<{ success: boolean; payload: Record<string, any> }> {
    return this.post(`/draft/history/${id}/restore`, { clientId });
  }

  async deleteDraftHistory(id: number): Promise<{ success: boolean }> {
    return this.delete<{ success: boolean }>(`/draft/history/${id}`);
  }

  async clearDraftHistory(): Promise<{ success: boolean }> {
    return this.delete<{ success: boolean }>(`/draft/history`);
  }
}

/** 从 Content-Disposition 里取文件名，优先 RFC 5987 的 UTF-8 编码形式 */
function filenameFromHeaders(headers: Headers): string | null {
  const raw = headers.get('content-disposition') || '';

  // RFC 6266 的编码形式是 filename*=UTF-8''<百分号编码>。
  // 参数值的分隔符只有 ; 和 ,，而 ' 是合法字符（编码形式本身就是 charset'lang'value），
  // 所以捕获组只能用 [^;] 截断。写成 [^';] 会在第一个撇号处就断掉，整串只剩 "UTF-8"，
  // 下载下来的文件会变成无扩展名的 UTF-8 —— 这是真的导出坏掉。
  const star = /filename\*\s*=\s*([^;,]+)/i.exec(raw)?.[1]?.trim();
  if (star) {
    const quoted = star.replace(/^"|"$/g, '');
    // 编码形式按第三个 ' 之前的内容切出 charset 与 lang，剩下的才是文件名
    const parts = quoted.split("'");
    const encoded = parts.length >= 3 ? parts.slice(2).join("'") : quoted;
    try {
      return decodeURIComponent(encoded);
    } catch {
      return null;
    }
  }

  // ASCII 回退：filename="中文或英文.csv" / filename=plain.csv
  return /filename\s*=\s*"([^"]*)"/i.exec(raw)?.[1] || /filename\s*=\s*([^";,]+)/i.exec(raw)?.[1]?.trim() || null;
}

export const api = new ApiClient();
