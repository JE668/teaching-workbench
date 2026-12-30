/**
 * AI 流式空闲看门狗
 *
 * 解决：SDK 的 timeout 只管连接/首响应；流式生成中途上游挂住（不发 chunk 也不关连接）
 * 时，for await 循环会永久挂起，把并发闸门的槽永久占死。
 * 这里用 AbortController + 「相邻 chunk 最大间隔」定时器：每收到一个 chunk 就复位，
 * 空闲超过阈值就 abort，循环随即抛错、finally 释放槽。正在正常产出的慢生成不受影响。
 */

import { env } from '../../config/env.js';

export class AiStreamIdleError extends Error {
  constructor() {
    super(
      'AI 流式生成中断：超过 ' +
        Math.round(env.AI_STREAM_IDLE_TIMEOUT_MS / 1000) +
        ' 秒没有收到新内容，已中止本次生成。请重试。',
    );
    this.name = 'AiStreamIdleError';
  }
}

export interface StreamWatchdog {
  signal: AbortSignal;
  /** 每收到一个 chunk 调用，复位空闲定时器 */
  kick(): void;
  /** 流结束/出错后调用，清理定时器 */
  done(): void;
}

export function startStreamWatchdog(): StreamWatchdog {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | null = null;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new AiStreamIdleError()), env.AI_STREAM_IDLE_TIMEOUT_MS);
    timer.unref?.();
  };
  arm();
  return {
    signal: controller.signal,
    kick: arm,
    done: () => {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
