/**
 * 流式请求的 usage 支持（OpenAI 兼容约定：stream_options.include_usage）。
 *
 * 多数兼容上游会忽略不认识的字段，但少数会在参数校验阶段直接 400。
 * 这里统一提供一个「带 usage 发起请求，被拒则去掉字段重试一次」的包装，
 * 保证拿不到 usage 时最多退化成原来的 0 token，而不是整条流式链路报错。
 */

export const STREAM_USAGE_OPTIONS = { include_usage: true } as const;

/** gemini-proxy 是 Google 的兼容层，保守起见不发送该字段。 */
export function supportsStreamUsage(provider: string): boolean {
  return provider !== 'gemini-proxy';
}

/** 判断上游错误是不是「不认识 stream_options / include_usage」这一类参数拒绝。 */
export function isStreamOptionsRejected(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: unknown; message?: unknown };
  const status = typeof e.status === 'number' ? e.status : null;
  const message = typeof e.message === 'string' ? e.message : '';
  if (!/stream_options|include_usage/i.test(message)) return false;
  if (status === 400 || status === 422) return true;
  return /unknown|unsupported|unrecognized|invalid|not supported/i.test(message);
}

/**
 * 发起一次 chat.completions.create 请求：若请求带了 stream_options 且上游因此报参数错误，
 * 去掉该字段再试一次（只重试一次）。
 */
export async function createChatCompletion<T>(create: (body: any) => Promise<T>, body: any): Promise<T> {
  try {
    return await create(body);
  } catch (error) {
    if (!body || !body.stream_options || !isStreamOptionsRejected(error)) throw error;
    const retryBody = { ...body };
    delete retryBody.stream_options;
    return create(retryBody);
  }
}
