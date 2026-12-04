import type { ZodType } from 'zod';

/**
 * 前端提交前的同一份校验。
 *
 * 服务端已经用 shared/schemas.ts 校验过一遍，前端再校验不是为了「信不过后端」，
 * 而是为了把错误当场说出来：现在请求打过去才知道被拒，用户填了 501 字的风格偏好
 * 也得等一次网络往返才看到「不超过 500 字」。
 *
 * 约束只有一份（shared/schemas.ts），两边的边界值和中文文案天然一致。
 */
export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string; field?: string };

export function validatePayload<T>(schema: ZodType<T>, value: unknown): ValidationResult<T> {
  const result = schema.safeParse(value ?? {});
  if (result.success) return { ok: true, data: result.data };

  const issue = result.error.issues[0];
  return {
    ok: false,
    message: issue?.message || '参数错误',
    // path 里可能是数字（数组下标），拼成 ai.model / images.0 这种可读形式
    field: issue?.path?.length ? issue.path.join('.') : undefined,
  };
}
