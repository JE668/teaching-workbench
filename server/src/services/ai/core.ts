/**
 * 核心生成能力（回访专用）
 *
 * 包含：generateOnce、streamOnce、runFollowUpGeneration、runStreamGeneration、retryGeneration
 * 以及测试注入点
 */

import { withUserAiSlot } from './gate.js';
import { startStreamWatchdog } from './streamWatchdog.js';
import { buildRequest } from './promptBuilder.js';
import { getClient, getAiConfig } from './client.js';
import { recordAiMetrics, type AiStreamUsage } from '../aiMetrics.js';
import { createChatCompletion } from './streamOptions.js';
import { countWords } from './utils.js';
import { parseStructuredOutput, structuredToText } from './prompt.js';
import type { FollowUpGenerateParams } from './prompt.js';
import { errMsg } from '../../utils/error.js';

// Re-export types
export type { FollowUpGenerateParams, FollowUpHistoryItem } from './prompt.js';

// ============ 生成入口 ============

/** 单次调用（非流式）。供字数重试逻辑复用。 */
export async function generateOnce(
  userId: number,
  params: FollowUpGenerateParams,
  correction?: string,
  endpoint = 'followup_once',
): Promise<StructuredFollowUpResult> {
  return withUserAiSlot(userId, async () => {
    const config = getAiConfig(userId);
    const ai = getClient(userId, config);
    const start = Date.now();
    let response;
    try {
      // structured=false：走 buildPrompt 按老师勾选的板块逐段生成纯文本，不强制 5 字段 JSON
      response = await createChatCompletion(
        (body) => ai.chat.completions.create(body),
        await buildRequest(config, userId, params, correction, false, false),
      );
      const content = (response.choices[0].message.content || '').trim();
      const structured = parseStructuredOutput(content);
      const text = structured ? structuredToText(structured) : content;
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
        wordCount: countWords(text),
      });
      return { structured, text, wordCount: countWords(text) };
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
    }
  });
}

/** 单次调用（流式），逐块产出文本增量。
 *  @param externalSignal 路由层在客户端断开时传进来的 abort 信号；
 *  与内部 watchdog 信号合并后下发给上游，确保客户端断开能立即停止上游请求（释放并发槽、停止计费）。 */
export async function* streamOnce(
  userId: number,
  params: FollowUpGenerateParams,
  correction?: string,
  endpoint = 'followup_stream',
  externalSignal?: AbortSignal,
): AsyncGenerator<string> {
  await (
    await import('./gate.js')
  ).acquireAiSlot('interactive', (await import('./gate.js')).AI_QUEUE_TIMEOUT_MS, userId);
  const config = getAiConfig(userId);
  const ai = getClient(userId, config);
  const start = Date.now();
  let fullContent = '';
  let recorded = false;
  const watchdog = startStreamWatchdog();
  // 合并内外信号：任一触发即中止。Node 20+ 支持 AbortSignal.any。
  const mergedSignal = externalSignal ? AbortSignal.any([watchdog.signal, externalSignal]) : watchdog.signal;
  try {
    const stream = (await createChatCompletion(
      (body) => ai.chat.completions.create(body, { signal: mergedSignal }),
      await buildRequest(config, userId, params, correction, true, false),
    )) as unknown as AsyncIterable<any>;
    let usage: AiStreamUsage | null = null;
    for await (const chunk of stream) {
      watchdog.kick();
      if (chunk && chunk.usage) usage = chunk.usage as AiStreamUsage;
      const delta =
        chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta ? chunk.choices[0].delta.content : null;
      if (delta) {
        fullContent += delta;
        yield delta as string;
      }
    }
    recorded = true;
    await recordAiMetrics({
      userId,
      provider: config.provider,
      model: config.model,
      endpoint,
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
      totalTokens: usage?.total_tokens,
      latencyMs: Date.now() - start,
      status: 'success',
      wordCount: countWords(fullContent),
    });
  } catch (error: unknown) {
    if (!recorded) {
      await recordAiMetrics({
        userId,
        provider: config.provider,
        model: config.model,
        endpoint,
        latencyMs: Date.now() - start,
        status: 'error',
        errorMessage: errMsg(error),
      });
    }
    throw error;
  } finally {
    watchdog.done();
    (await import('./gate.js')).releaseAiSlot(userId, 'interactive');
  }
}

// ============ 兼容层：旧路由/测试依赖的导出 ============

// 回访生成的测试注入点
export interface StructuredFollowUpResult {
  structured: Record<string, string> | null;
  text: string;
  wordCount: number;
}

type FollowUpGenerator = (
  userId: number,
  params: FollowUpGenerateParams,
  correction?: string,
) => Promise<StructuredFollowUpResult>;
type FollowUpStreamer = (userId: number, params: FollowUpGenerateParams) => AsyncGenerator<string>;
type OnceGenerator = (
  userId: number,
  params: FollowUpGenerateParams,
  correction?: string,
) => Promise<StructuredFollowUpResult>;

let generatorImpl: FollowUpGenerator = generateOnce;
let streamerImpl: FollowUpStreamer = streamOnce;
let onceImpl: OnceGenerator = (userId, params, correction) => generateOnce(userId, params, correction);

/** 替换非流式生成实现（仅供测试） */
export function setFollowUpGenerator(fn: FollowUpGenerator): void {
  generatorImpl = fn;
  // 测试桩同样接收纠偏指令，重试路径才能断言 correction 真的传到了模型请求
  onceImpl = (userId, params, correction) => fn(userId, params, correction);
}

/** 替换流式生成实现（仅供测试） */
export function setFollowUpStreamer(fn: FollowUpStreamer): void {
  streamerImpl = fn;
}

/** 恢复为真实的模型调用 */
export function resetFollowUpGenerator(): void {
  generatorImpl = generateOnce;
  streamerImpl = streamOnce;
  onceImpl = (userId, params, correction) => generateOnce(userId, params, correction);
}

/** 路由统一入口：非流式（含字数重试） */
export function runFollowUpGeneration(
  userId: number,
  params: FollowUpGenerateParams,
): Promise<StructuredFollowUpResult> {
  return generatorImpl(userId, params);
}

/** 路由统一入口：流式
 *  @param externalSignal 客户端断开时由路由层传入的 abort 信号，透传给底层 streamOnce。 */
export function runStreamGeneration(
  userId: number,
  params: FollowUpGenerateParams,
  externalSignal?: AbortSignal,
): AsyncGenerator<string> {
  // 测试注入点保留旧签名；生产实现透传信号
  if (streamerImpl === streamOnce) return streamOnce(userId, params, undefined, 'followup_stream', externalSignal);
  return streamerImpl(userId, params);
}

/** 带纠偏指令的单次调用（流式路由用于字数重试） */
export function retryGeneration(
  userId: number,
  params: FollowUpGenerateParams,
  correction: string,
): Promise<StructuredFollowUpResult> {
  return onceImpl(userId, params, correction);
}
