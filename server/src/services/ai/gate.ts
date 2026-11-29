/**
 * AI 并发闸门 + 优先级队列
 *
 * 解决：多用户并发 AI 请求时的公平调度、防止单用户饿死、高优抢占低优
 */

import { env } from '../../config/env.js';
import { log } from '../../utils/logger.js';

/** AI 任务优先级：交互式生成 > 批量任务 > 后台任务 */
export type AiTaskPriority = 'interactive' | 'batch' | 'background';

/** 单个用户同时最多几个 AI 请求 */
export const MAX_CONCURRENT_AI = 2;
/** 全站同时最多几个（多用户叠加时的保护上限，防上游限流/爆预算） */
export const MAX_CONCURRENT_AI_GLOBAL = 8;

/** 优先级对应的并发限制（单用户/全局） */
export const PRIORITY_LIMITS: Record<AiTaskPriority, { user: number; global: number }> = {
  interactive: { user: 2, global: 6 },  // 交互式优先，预留大部分槽位
  batch: { user: 2, global: 4 },        // 批量任务限制更严
  background: { user: 1, global: 2 },   // 后台任务最低优先级
};

/** 没有登录用户上下文的调用（启动时的后台任务、单测）统一算进这个桶 */
const UNBOUND_AI_USER = 0;

interface QueuedTask {
  priority: AiTaskPriority;
  userId: number;
  resolve: () => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  enqueuedAt: number;
}

/** 当前按优先级分桶的并发计数 */
let aiInFlightByPriority: Record<AiTaskPriority, number> = {
  interactive: 0,
  batch: 0,
  background: 0,
};

/** userId -> 该用户按优先级分桶的并发计数 */
const aiInFlightByUser = new Map<number, Record<AiTaskPriority, number>>();

/** 等待队列（按优先级分组，组内 FIFO） */
const aiWaitersByPriority: Record<AiTaskPriority, QueuedTask[]> = {
  interactive: [],
  batch: [],
  background: [],
};

/** 排队上限：超过就快速失败，而不是无限挂在某个卡死的生成上 */
export const AI_QUEUE_TIMEOUT_MS = 120_000;

export class AiQueueTimeoutError extends Error {
  constructor() {
    super('AI 排队等待超过 2 分钟，前序生成可能已卡住，请稍后重试。');
    this.name = 'AiQueueTimeoutError';
  }
}

/** 归一化用户标识：未登录/非法值都落到匿名桶，绝不因为缺 userId 就跳过限流 */
function bucketOf(userId?: number | null): number {
  return typeof userId === 'number' && Number.isFinite(userId) && userId > 0 ? userId : UNBOUND_AI_USER;
}

function getUserBuckets(userId: number): Record<AiTaskPriority, number> {
  const buckets = aiInFlightByUser.get(userId);
  if (!buckets) {
    const empty: Record<AiTaskPriority, number> = { interactive: 0, batch: 0, background: 0 };
    aiInFlightByUser.set(userId, empty);
    return empty;
  }
  return buckets;
}

/** 该用户在指定优先级是否还有余量 */
function hasRoomForPriority(userId: number, priority: AiTaskPriority): boolean {
  const limits = PRIORITY_LIMITS[priority];
  const userBuckets = getUserBuckets(userId);
  return userBuckets[priority] < limits.user && aiInFlightByPriority[priority] < limits.global;
}

/** 唤醒指定优先级队列中第一个有余量的等待者 */
function wakeNextWaiterForPriority(priority: AiTaskPriority): void {
  const queue = aiWaitersByPriority[priority];
  const idx = queue.findIndex((w) => hasRoomForPriority(w.userId, priority));
  if (idx < 0) return;
  const [next] = queue.splice(idx, 1);
  clearTimeout(next.timer);
  next.resolve();
}

/** 任务完成后唤醒所有优先级队列（高优先级先被唤醒） */
function wakeAllWaiters(): void {
  // 按优先级顺序唤醒：interactive -> batch -> background
  for (const priority of ['interactive', 'batch', 'background'] as AiTaskPriority[]) {
    wakeNextWaiterForPriority(priority);
  }
}

/** 抢占检查：若有 interactive 任务等待且全局/用户槽位满，尝试抢占最旧的低优任务 */
function tryPreemptLowPriority(newPriority: AiTaskPriority): void {
  // 只有 interactive 可以抢占 batch/background
  if (newPriority !== 'interactive') return;

  // 检查是否有 interactive 任务在等待
  if (aiWaitersByPriority.interactive.length === 0) return;

  // 寻找可抢占的低优任务（优先抢占 background，再 batch）
  for (const victimPriority of ['background', 'batch'] as AiTaskPriority[]) {
    // 只有当低优任务占用了本该给 interactive 的全局/用户槽位时才抢占
    if (aiInFlightByPriority[victimPriority] === 0) continue;

    // 找到该优先级中最早入队的任务（最旧的）
    const userEntries = Array.from(aiInFlightByUser.entries());
    let victim: { userId: number; priority: AiTaskPriority } | null = null;
    let oldestEnqueued = Infinity;

    for (const [userId, buckets] of userEntries) {
      if (buckets[victimPriority] > 0) {
        // 找到该用户在该优先级下最旧的等待任务
        for (const task of aiWaitersByPriority[victimPriority]) {
          if (task.userId === userId && task.enqueuedAt < oldestEnqueued) {
            oldestEnqueued = task.enqueuedAt;
            victim = { userId, priority: victimPriority };
          }
        }
      }
    }

    if (victim) {
      // 标记抢占：从等待队列中移除并拒绝
      const victimQueue = aiWaitersByPriority[victim.priority];
      const idx = victimQueue.findIndex((t) => t.userId === victim!.userId && t.priority === victim!.priority);
      if (idx >= 0) {
        const [preempted] = victimQueue.splice(idx, 1);
        clearTimeout(preempted.timer);
        preempted.reject(new Error('AI 任务被高优先级交互式请求抢占，请稍后重试'));
        log.info({ victimPriority: victim.priority, victimUserId: victim.userId }, 'AI 低优任务被抢占');
      }
      return; // 一次只抢占一个槽位
    }
  }
}

/**
 * 占用一个 AI 并发槽（支持优先级）。
 * @param priority 任务优先级，默认 interactive
 * @param timeoutMs 排队上限，超时抛 AiQueueTimeoutError
 * @param userId 按用户分桶的键；不传算匿名桶
 */
export async function acquireAiSlot(
  priority: AiTaskPriority = 'interactive',
  timeoutMs: number = AI_QUEUE_TIMEOUT_MS,
  userId?: number | null
): Promise<void> {
  const bucket = bucketOf(userId);
  const enqueuedAt = Date.now();

  // 抢占检查：interactive 到来时尝试抢占低优任务
  tryPreemptLowPriority(priority);

  // 用循环而不是单次判断：被唤醒时可能刚好被同桶的其他人抢先，重新排队即可
  while (!hasRoomForPriority(bucket, priority)) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const queue = aiWaitersByPriority[priority];
        const k = queue.findIndex((w) => w.timer === timer);
        if (k >= 0) queue.splice(k, 1);
        reject(new AiQueueTimeoutError());
      }, timeoutMs);
      aiWaitersByPriority[priority].push({ priority, userId: bucket, resolve, reject, timer, enqueuedAt });
    });
  }
  aiInFlightByPriority[priority]++;
  getUserBuckets(bucket)[priority]++;
}

/** 释放一个 AI 并发槽（必须传与 acquireAiSlot 相同的 userId 和 priority，否则桶会对不上） */
export function releaseAiSlot(
  userId?: number | null,
  priority: AiTaskPriority = 'interactive'
): void {
  const bucket = bucketOf(userId);
  aiInFlightByPriority[priority] = Math.max(0, aiInFlightByPriority[priority] - 1);
  const userBuckets = getUserBuckets(bucket);
  userBuckets[priority] = Math.max(0, userBuckets[priority] - 1);
  // 清理空桶
  if (userBuckets.interactive === 0 && userBuckets.batch === 0 && userBuckets.background === 0) {
    aiInFlightByUser.delete(bucket);
  }
  wakeAllWaiters();
}

/** 把一次 AI 调用放进并发闸门（支持优先级） */
export async function withAiSlot<T>(
  fn: () => Promise<T>,
  priority: AiTaskPriority = 'interactive',
  userId?: number | null
): Promise<T> {
  await acquireAiSlot(priority, AI_QUEUE_TIMEOUT_MS, userId);
  try {
    return await fn();
  } finally {
    releaseAiSlot(userId, priority);
  }
}

/** 按用户分桶的闸门包装：AI 入口一律用这个，别用无 userId 的 withAiSlot */
export async function withUserAiSlot<T>(
  userId: number,
  fn: () => Promise<T>,
  priority: AiTaskPriority = 'interactive'
): Promise<T> {
  return withAiSlot(fn, priority, userId);
}

/** 当前正在跑的 AI 请求数：不传 priority 返回全站总数 */
export function getAiInFlightCount(priority?: AiTaskPriority | null, userId?: number | null): number {
  if (priority === undefined || priority === null) {
    return aiInFlightByPriority.interactive + aiInFlightByPriority.batch + aiInFlightByPriority.background;
  }
  if (userId === undefined || userId === null) {
    return aiInFlightByPriority[priority];
  }
  return getUserBuckets(bucketOf(userId))[priority];
}

/** 获取队列深度（用于 metrics 监控） */
export function getAiQueueDepth(priority?: AiTaskPriority): number {
  if (priority === undefined || priority === null) {
    return aiWaitersByPriority.interactive.length + aiWaitersByPriority.batch.length + aiWaitersByPriority.background.length;
  }
  return aiWaitersByPriority[priority].length;
}

/** 重置闸门计数（仅供测试） */
export function resetAiGate(): void {
  aiInFlightByPriority = { interactive: 0, batch: 0, background: 0 };
  aiInFlightByUser.clear();
  for (const priority of ['interactive', 'batch', 'background'] as AiTaskPriority[]) {
    for (const w of aiWaitersByPriority[priority]) clearTimeout(w.timer);
    aiWaitersByPriority[priority].length = 0;
  }
}