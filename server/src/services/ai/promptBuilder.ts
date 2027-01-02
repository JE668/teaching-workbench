/**
 * AI 提示词构建
 *
 * 组装 user 消息内容块：提示词 + 图片（Base64 Data URL） + OCR 文本
 */

import { FollowUpGenerateParams } from './prompt.js';
import { getOcrText } from '../ocr.js';
import { imageToBase64DataUrl } from './utils.js';
import { log } from '../../utils/logger.js';
import { STREAM_USAGE_OPTIONS, supportsStreamUsage } from './streamOptions.js';

/** 组装 user 消息内容块：提示词 + 图片（Base64 Data URL） + OCR 文本 */
export async function buildUserContent(
  params: FollowUpGenerateParams,
  correction?: string,
  userId?: number,
): Promise<any[]> {
  const { buildPrompt } = await import('./prompt.js');
  const userContent: any[] = [{ type: 'text', text: buildPrompt(params, correction, userId) }];

  // OCR 文本：若上传了图片，读取已识别的文本作为额外上下文
  if (userId && params.images.length > 0) {
    const ocrMap = getOcrText(userId, params.images);
    const ocrLines = Object.entries(ocrMap)
      .filter(([, text]) => text.trim())
      .map(([path, text]) => `--- 图片 ${path} OCR 文本 ---\n${text}\n`);
    if (ocrLines.length > 0) {
      userContent.push({
        type: 'text',
        text:
          '以下是上传图片的 OCR 识别文本（供参考，可能包含识别错误，以实际图片为准）：\n\n' +
          ocrLines.join('\n') +
          '\n请结合 OCR 文本与图片视觉信息综合判断，不要盲目照抄 OCR 结果。',
      });
    }
  }

  for (const imagePath of params.images) {
    try {
      // 传 userId 做归属校验：只允许读自己暂存/归档目录里的图
      userContent.push({
        type: 'image_url',
        image_url: { url: await imageToBase64DataUrl(imagePath, userId) },
      });
    } catch (error: unknown) {
      log.warn({ image: imagePath, err: errMsg(error) }, '图片加载失败');
    }
  }

  if (params.images.length > 0) {
    userContent.push({
      type: 'text',
      text: [
        '以上是与本次课程相关的图片（作业、试卷、板书等）。',
        '',
        '请先仔细观察图片，识别：题目类型、学生的作答情况、出错位置、书写规范程度、老师批改痕迹。',
        '',
        '然后在【学生收获】或【课后任务】中，结合你实际观察到的细节来写。',
        '例如写成"第3题在通分时漏乘分子导致失分"，而不是笼统地说"看图有进步"。',
        '',
        '如果图片与本次课程主题关联不大、或内容模糊无法辨识，请以文字信息为准，',
        '不要凭空编造图片里并不存在的内容。',
      ].join('\n'),
    });
  }

  return userContent;
}

/** 构造请求体 */
export async function buildRequest(
  config: any,
  userId: number,
  params: FollowUpGenerateParams,
  correction?: string,
  stream = false,
  structured = false,
): Promise<any> {
  const { buildStructuredPrompt, STRUCTURED_RESPONSE_FORMAT } = await import('./prompt.js');
  const body: any = {
    model: config.model,
    messages: [
      {
        role: 'system',
        content: structured
          ? await buildStructuredPrompt(params, correction, userId)
          : '你是一位专业的1对1教育咨询师，擅长撰写课后回访反馈。输出简洁、专业、有温度。',
      },
      { role: 'user', content: await buildUserContent(params, correction, userId) },
    ],
    max_tokens: 2000,
    temperature: 0.7,
    reasoning_effort: config.reasoningEffort,
  };
  if (stream) {
    body.stream = true;
    // 让上游在最后一个 chunk 里带上 usage，看板才能统计流式调用的 token
    if (supportsStreamUsage(config.provider)) body.stream_options = STREAM_USAGE_OPTIONS;
  }
  if (structured) body.response_format = STRUCTURED_RESPONSE_FORMAT;
  return body;
}

/** 通用聊天请求体构建 */
import { getAiConfig } from '../../config/settings.js';
import { errMsg } from '../../utils/error.js';

export function buildChatRequest(userId: number, messages: any[], opts: any, stream: boolean): any {
  const config = getAiConfig(userId);
  const base = {
    model: config.model,
    messages,
    max_tokens: opts.maxTokens ?? 1600,
    temperature: opts.temperature ?? 0.7,
    stream,
    ...(stream && supportsStreamUsage(config.provider) ? { stream_options: STREAM_USAGE_OPTIONS } : {}),
  };
  // gemini-proxy (Google OpenAI 兼容层) 不支持 reasoning_effort 字段
  if (config.provider !== 'gemini-proxy') {
    return { ...base, reasoning_effort: config.reasoningEffort };
  }
  return base;
}
