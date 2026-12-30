import { z } from 'zod';

/**
 * 前后端共用的请求体 schema（唯一事实源）。
 *
 * 为什么放在 shared/：
 *  - 同一份约束以前在 server/src/utils/schemas.ts 里写一遍、前端再凭记忆写一遍，
 *    两边文案和边界值迟早分叉（用��看到的是 A，服务端拒绝时说的是 B）。
 *  - 这里只依赖 zod，不碰 express / sqlite，所以 web 能直接 import。
 *
 * 约定：
 *  - 一律 .catchall(z.unknown())，保留 handler 可能用到的额外字段；
 *  - 错误信息用中文，与 REST 的 400 { error } 文案一致；
 *  - 不做过度 coerce，归一化仍交给 mappers 里的 normalize*。
 */

/** 支持的 AI 服务商（与 server/src/routes/settings.ts 的 Provider 联合类型同源） */
export const AI_PROVIDERS = ['sensenova', 'gemini-proxy'] as const;
/** 思考等级白名单（各模型支持度不同，这里是文档确认的全集） */
export const EFFORT_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
/** AI 请求超时的可设置区间（毫秒）：太短会稳定超时，太长会让用户在前端干等 */
export const AI_TIMEOUT_MIN_MS = 5000;
export const AI_TIMEOUT_MAX_MS = 300000;
export const AI_MODEL_MAX_LEN = 100;
export const AI_PROMPT_STYLE_MAX_LEN = 500;

const reqd = (msg = '该项为必填项') => z.string().trim().min(1, msg);

/** 设置项可能是字符串也可能是数字（前端表单统一转字符串，但接口不假设） */
const scalar = z.union([z.string(), z.number()]);

/** 空串表示「清掉覆盖、回到 .env」，任何值约束都必须放行空串 */
const isBlank = (v: string | number) => String(v).trim() === '';

/**
 * PUT /api/settings 的请求体。
 *
 * 只覆盖「值本身的合法性」：白名单过滤、密钥掩码、SSRF 探测仍在 handler 里，
 * 因为它们需要读库 / 发 DNS 解析，放进 schema 会污染这个纯函数模块。
 */
export const settingsPatchSchema = z
  .object({
    'ai.provider': scalar
      .optional()
      .refine((v) => v === undefined || isBlank(v) || (AI_PROVIDERS as readonly string[]).includes(String(v).trim()), {
        message: '未知的 AI 服务商',
      }),
    'ai.reasoningEffort': scalar
      .optional()
      .refine((v) => v === undefined || isBlank(v) || (EFFORT_LEVELS as readonly string[]).includes(String(v).trim()), {
        message: '不支持的思考等级',
      }),
    'ai.timeoutMs': scalar.optional().refine(
      (v) => {
        if (v === undefined || isBlank(v)) return true;
        const ms = Number(String(v).trim());
        return Number.isFinite(ms) && ms >= AI_TIMEOUT_MIN_MS && ms <= AI_TIMEOUT_MAX_MS;
      },
      { message: '超时时间需在 5-300 秒之间' },
    ),
    'ai.model': scalar
      .optional()
      .refine((v) => v === undefined || isBlank(v) || String(v).trim().length <= AI_MODEL_MAX_LEN, {
        message: '模型名过长',
      }),
    'ai.geminiProxy.model': scalar
      .optional()
      .refine((v) => v === undefined || isBlank(v) || String(v).trim().length <= AI_MODEL_MAX_LEN, {
        message: '模型名过长',
      }),
    'ai.prompt.style': scalar.optional().refine((v) => v === undefined || String(v).length <= AI_PROMPT_STYLE_MAX_LEN, {
      message: '风格偏好不超过 500 字',
    }),
  })
  .catchall(z.unknown());

// ============ 听评课 ============

export const observationCreateSchema = z
  .object({
    topic: reqd('请填写课题'),
    // courseId：故意不收窄。课题手输、目录里查不到时留空，用户填错了不该连整张评课表都存不了，
    // 所以这里先全收，交给 numOrNull 统一归一成「正整数或 null」。
    courseId: z.unknown().optional(),
    teacherId: z.union([z.number(), z.coerce.number(), z.null()]).optional(),
    lessonType: z.string().optional(),
    observedAt: z.string().trim().optional().nullable(),
    grade: z.string().trim().optional().nullable(),
    subject: z.string().trim().optional().nullable(),
    level: z.string().trim().optional().nullable(),
    studentName: z.string().trim().optional().nullable(),
    classNotes: z.string().optional(),
    overallGrade: z.string().optional().nullable(),
    status: z.string().optional(),
    teacherReply: z.string().optional(),
    // ===== 听评课表 v2（A4 横向 13 行）=====
    // 表版本：v1 = 原来的 8 项评价格子，v2 = 8 板块打分 + 两块纵向合并大格
    formVersion: z.enum(['v1', 'v2']).optional(),
    campus: z.string().trim().optional().nullable(),
    subjectGroup: z.string().trim().optional().nullable(),
    // 8 个板块得分与得分依据。结构由 normalizeObservationV2Items 收口，
    // 这里不写死数组长度 —— 前端改版加板块时不该因为 schema 太窄整张表存不了
    scoreItems: z.unknown().optional(),
    scores: z.unknown().optional(),
  })
  .catchall(z.unknown());

export const observationUpdateSchema = z
  .object({
    topic: z.string().trim().optional(),
    courseId: z.unknown().optional(),
    teacherId: z.union([z.number(), z.coerce.number(), z.null()]).optional(),
    lessonType: z.string().optional(),
    observedAt: z.string().trim().optional().nullable(),
    grade: z.string().trim().optional().nullable(),
    subject: z.string().trim().optional().nullable(),
    level: z.string().trim().optional().nullable(),
    studentName: z.string().trim().optional().nullable(),
    classNotes: z.string().optional(),
    overallGrade: z.string().optional().nullable(),
    status: z.string().optional(),
    teacherReply: z.string().optional(),
    formVersion: z.enum(['v1', 'v2']).optional(),
    campus: z.string().trim().optional().nullable(),
    subjectGroup: z.string().trim().optional().nullable(),
    scoreItems: z.unknown().optional(),
    scores: z.unknown().optional(),
  })
  .catchall(z.unknown());
