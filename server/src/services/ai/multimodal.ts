/**
 * 多模态融合：观察结构化提取
 */

import { acquireAiSlot, releaseAiSlot, AI_QUEUE_TIMEOUT_MS } from './gate.js';
import { buildUserContent } from './promptBuilder.js';
import { getClient, getAiConfig } from './client.js';
import { recordAiMetrics } from '../aiMetrics.js';
import { buildMultimodalPrompt, parseMultimodalObservations, MULTIMODAL_RESPONSE_FORMAT } from './prompt.js';
import { FollowUpGenerateParams } from './prompt.js';
import { errMsg } from '../../utils/error.js';

export interface MultimodalObservation {
  type: 'question_type' | 'mistake' | 'teacher_mark' | 'handwriting' | 'key_info' | 'other';
  detail: string;
  evidence_image_index: number;
}

export interface MultimodalObservationsResult {
  observations: MultimodalObservation[];
}

/**
 * 从上传的图片中提取结构化观察信息
 * 两步：
 * 1) 调用模型输出 JSON 格式的 observations（使用 response_format json_schema 强制结构化）
 * 2) 解析并校验，返回 MultimodalObservationsResult
 */
export async function extractMultimodalObservations(
  userId: number,
  params: FollowUpGenerateParams,
  endpoint = 'multimodal_observations',
): Promise<MultimodalObservationsResult> {
  await acquireAiSlot('interactive', AI_QUEUE_TIMEOUT_MS, userId);
  const start = Date.now();
  const config = getAiConfig(userId);
  let ai;
  try {
    // 放在 try 里：配置缺失（未配 KEY）或地址非法时也必须归还槽位，
    // 否则一次配置错误就会永久吃掉一个并发名额，之后所有人都在排队。
    ai = getClient(userId, config);
  } catch (error) {
    releaseAiSlot(userId, 'interactive');
    throw error;
  }
  try {
    const body: any = {
      model: config.model,
      messages: [
        {
          role: 'system',
          content: buildMultimodalPrompt(params),
        },
        { role: 'user', content: await buildUserContent(params, undefined, userId) },
      ],
      max_tokens: 2000,
      temperature: 0.3,
      reasoning_effort: config.reasoningEffort,
      response_format: MULTIMODAL_RESPONSE_FORMAT,
    };
    const response = await ai.chat.completions.create(body);
    const content = (response.choices[0].message.content || '').trim();
    const parsed = parseMultimodalObservations(content);
    if (!parsed) {
      throw new Error('多模态观察输出解析失败：格式不符合 JSON Schema');
    }
    await recordAiMetrics({
      userId,
      provider: config.provider,
      model: config.model,
      endpoint,
      promptTokens: response.usage?.prompt_tokens,
      completionTokens: response.usage?.completion_tokens,
      totalTokens: response.usage?.total_tokens,
      latencyMs: Date.now() - start,
      status: 'success',
      wordCount: 0,
    });
    return parsed;
  } catch (error: unknown) {
    await recordAiMetrics({
      userId,
      provider: config.provider,
      model: config.model,
      endpoint,
      latencyMs: Date.now() - start,
      status: 'error',
      errorMessage: errMsg(error),
    });
    throw error;
  } finally {
    releaseAiSlot(userId, 'interactive');
  }
}

export {
  parseMultimodalObservations,
  multimodalObservationsToText,
  MULTIMODAL_RESPONSE_FORMAT,
  MULTIMODAL_OBSERVATIONS_SCHEMA,
} from './prompt.js';
