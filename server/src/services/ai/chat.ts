/**
 * 通用聊天能力（月度总结 / 课程规划 / 听评课等）
 */

import { acquireAiSlot, releaseAiSlot, AI_QUEUE_TIMEOUT_MS, withUserAiSlot } from './gate.js';
import { startStreamWatchdog } from './streamWatchdog.js';
import { buildChatRequest } from './promptBuilder.js';
import { getSharedClient } from './client.js';
import { createChatCompletion } from './streamOptions.js';
import { pickUsage, type AiUsageSink } from '../aiMetrics.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  maxTokens?: number;
  temperature?: number;
  /** 上游返回的 usage 会写到这里，供调用方记录指标（测试桩不写则保持空） */
  usageSink?: AiUsageSink;
}

/** 通用单次调用（非流式）。进闸门，与回访的 generateOnce 同口径 */
export async function generateChatOnce(
  userId: number,
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<string> {
  return withUserAiSlot(userId, async () => {
    const client = getSharedClient(userId);
    const response = await createChatCompletion(
      (body) => client.chat.completions.create(body),
      buildChatRequest(userId, messages, opts, false),
    );
    const usage = pickUsage(response);
    if (usage && opts.usageSink) opts.usageSink.usage = usage;
    return (response.choices[0].message.content || '').trim();
  });
}

/** 通用单次调用（流式），逐块产出文本增量。占位到流读完，与 streamOnce 同一套口径。
 *  @param externalSignal 路由层在客户端断开时传入的 abort 信号（与 streamOnce 同口径）。 */
export async function* streamChat(
  userId: number,
  messages: ChatMessage[],
  opts: ChatOptions = {},
  externalSignal?: AbortSignal,
): AsyncGenerator<string> {
  await acquireAiSlot('interactive', AI_QUEUE_TIMEOUT_MS, userId);
  const watchdog = startStreamWatchdog();
  const mergedSignal = externalSignal ? AbortSignal.any([watchdog.signal, externalSignal]) : watchdog.signal;
  try {
    const client = getSharedClient(userId);
    const stream = (await createChatCompletion(
      (body) => client.chat.completions.create(body, { signal: mergedSignal }),
      buildChatRequest(userId, messages, opts, true),
    )) as unknown as AsyncIterable<any>;
    for await (const chunk of stream) {
      watchdog.kick();
      const usage = pickUsage(chunk);
      if (usage && opts.usageSink) opts.usageSink.usage = usage;
      const delta =
        chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta ? chunk.choices[0].delta.content : null;
      if (delta) yield delta as string;
    }
  } finally {
    watchdog.done();
    releaseAiSlot(userId, 'interactive');
  }
}

/** 测试注入点 */
type ChatGenerator = (userId: number, messages: ChatMessage[], opts: ChatOptions) => Promise<string>;
type ChatStreamer = (userId: number, messages: ChatMessage[], opts: ChatOptions) => AsyncGenerator<string>;

let chatOnceImpl: ChatGenerator = generateChatOnce;
let chatStreamImpl: ChatStreamer = streamChat;

/** 替换通用非流式实现（仅供测试） */
export function setChatGenerator(fn: ChatGenerator): void {
  chatOnceImpl = fn;
}

/** 替换通用流式实现（仅供测试） */
export function setChatStreamer(fn: ChatStreamer): void {
  chatStreamImpl = fn;
}

/** 恢复为真实的模型调用 */
export function resetChatGenerator(): void {
  chatOnceImpl = generateChatOnce;
  chatStreamImpl = streamChat;
}

/** 路由统一入口：通用非流式 */
export function runChatOnce(userId: number, messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  return chatOnceImpl(userId, messages, opts);
}

/** 路由统一入口：通用流式。
 *  @param externalSignal 客户端断开时由路由层传入的 abort 信号，透传给底层 streamChat。 */
export function runChatStream(
  userId: number,
  messages: ChatMessage[],
  opts: ChatOptions = {},
  externalSignal?: AbortSignal,
): AsyncGenerator<string> {
  // 生产实现透传信号；测试注入点保留旧签名
  if (chatStreamImpl === streamChat) return streamChat(userId, messages, opts, externalSignal);
  return chatStreamImpl(userId, messages, opts);
}
