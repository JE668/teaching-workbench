/**
 * AI 调用成本/性能看板。
 *
 * 面向教学主管/校区负责人：看 AI 用量、成本、成功率、延迟分布、错误排查。
 * 基于 ai_metrics 表（只写不删、90 天保留），不增加新表。
 */
import { Router } from 'express';
import { db } from '../config/database.js';
import { AuthenticatedRequest } from '../types/index.js';
import { cleanupAiMetrics } from '../services/aiMetrics.js';
import { errMsg } from '../utils/error.js';

/** ai_metrics 聚合行（/summary 用） */
interface AiMetricAggRow {
  [key: string]: unknown;
  calls: number;
  success_count: number;
  error_count: number;
  retry_count: number;
  avg_latency_ms: number | null;
  max_latency_ms: number | null;
  total_tokens: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  avg_word_count: number | null;
  last_call: string | null;
}

/** ai_metrics 聚合行（时间序列用） */
interface AiMetricTrendRow {
  period: string;
  calls: number;
  success_count: number;
  error_count: number;
  retry_count: number;
  avg_latency_ms: number | null;
  total_tokens: number | null;
}

/** ai_metrics 聚合行（按 endpoint 分组用） */
interface AiMetricEndpointRow {
  endpoint: string;
  calls: number;
  success_count: number;
  error_count: number;
  retry_count: number;
  avg_latency_ms: number | null;
  total_tokens: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  avg_word_count: number | null;
  last_call: string | null;
}

const router = Router();

function parseQueryNumber(value: unknown, fallback: number): number {
  const parsed = Number(Array.isArray(value) ? value[0] : value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function parseBodyNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * GET /api/ai-metrics/summary
 * 查询参数：days（默认 30）、groupBy（provider|model|endpoint，默认 endpoint）
 * 返回：分组聚合统计（调用量、成功率、平均延迟、总 token、平均字数、最后调用时间）
 */
router.get('/summary', (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const days = Math.min(Math.max(parseQueryNumber(req.query.days, 30), 1), 365);
    const groupBy = (req.query.groupBy as string) || 'endpoint';

    const validGroupBy = ['provider', 'model', 'endpoint'];
    if (!validGroupBy.includes(groupBy)) {
      return res.status(400).json({ error: 'groupBy 必须是 provider|model|endpoint 之一' });
    }

    const rows = db
      .prepare(
        `SELECT
           ${groupBy} as \`group\`,
           COUNT(*) as calls,
           SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_count,
           SUM(CASE WHEN status = 'retry' THEN 1 ELSE 0 END) as retry_count,
           AVG(latency_ms) as avg_latency_ms,
           MIN(latency_ms) as min_latency_ms,
           MAX(latency_ms) as max_latency_ms,
           SUM(total_tokens) as total_tokens,
           SUM(prompt_tokens) as prompt_tokens,
           SUM(completion_tokens) as completion_tokens,
           AVG(word_count) as avg_word_count,
           MAX(created_at) as last_call
         FROM ai_metrics
         WHERE user_id = ? AND created_at >= datetime('now', '-' || ? || ' days', '+8 hours')
         GROUP BY ${groupBy}
         ORDER BY calls DESC`,
      )
      .all(userId, days) as AiMetricAggRow[];

    // 计算成功率
    const summary = rows.map((r) => ({
      ...r,
      successRate: r.calls ? Math.round((r.success_count / r.calls) * 10000) / 100 : 0,
      errorRate: r.calls ? Math.round((r.error_count / r.calls) * 10000) / 100 : 0,
      retryRate: r.calls ? Math.round((r.retry_count / r.calls) * 10000) / 100 : 0,
      avg_latency_ms: r.avg_latency_ms ? Math.round(r.avg_latency_ms) : 0,
    }));

    res.json({ summary, days, groupBy });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取 AI 指标摘要失败', message: errMsg(error) });
  }
});

/**
 * GET /api/ai-metrics/timeseries
 * 查询参数：days（默认 30）、interval（hour|day，默认 day）、metric（calls|tokens|latency|success_rate）
 * 返回：时间序列数据，用于画折线图
 */
router.get('/timeseries', (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const days = Math.min(Math.max(parseQueryNumber(req.query.days, 30), 1), 90);
    const interval = (req.query.interval as string) || 'day';
    const metric = (req.query.metric as string) || 'calls';

    const validInterval = ['hour', 'day'];
    if (!validInterval.includes(interval)) {
      return res.status(400).json({ error: 'interval 必须是 hour 或 day' });
    }
    const validMetric = ['calls', 'tokens', 'latency', 'success_rate', 'errors'];
    if (!validMetric.includes(metric)) {
      return res.status(400).json({ error: 'metric 必须是 calls|tokens|latency|success_rate|errors 之一' });
    }

    const groupBy = interval === 'hour' ? "strftime('%Y-%m-%d %H:00', created_at)" : 'date(created_at)';

    const rows = db
      .prepare(
        `SELECT
           ${groupBy} as period,
           COUNT(*) as calls,
           SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_count,
           AVG(latency_ms) as avg_latency_ms,
           SUM(total_tokens) as total_tokens
         FROM ai_metrics
         WHERE user_id = ? AND created_at >= datetime('now', '-' || ? || ' days', '+8 hours')
         GROUP BY ${groupBy}
         ORDER BY period ASC`,
      )
      .all(userId, days) as AiMetricTrendRow[];

    // 补全缺失的时间点
    const data = rows.map((r) => ({
      period: r.period,
      calls: r.calls,
      successRate: r.calls ? Math.round((r.success_count / r.calls) * 10000) / 100 : 0,
      errorCount: r.error_count,
      avgLatencyMs: r.avg_latency_ms ? Math.round(r.avg_latency_ms) : 0,
      tokens: r.total_tokens,
    }));

    res.json({ data, days, interval, metric });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取 AI 指标时间序列失败', message: errMsg(error) });
  }
});

/**
 * GET /api/ai-metrics/errors
 * 查询参数：limit（默认 50）、days（默认 30）
 * 返回：最近的错误记录，用于排查
 */
router.get('/errors', (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const limit = Math.min(Math.max(parseQueryNumber(req.query.limit, 50), 1), 200);
    const days = Math.min(Math.max(parseQueryNumber(req.query.days, 30), 1), 90);

    const rows = db
      .prepare(
        `SELECT
           provider, model, endpoint, error_message, retry_count, latency_ms, created_at
         FROM ai_metrics
         WHERE user_id = ? AND status = 'error'
           AND created_at >= datetime('now', '-' || ? || ' days', '+8 hours')
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(userId, days, limit) as AiMetricTrendRow[];

    res.json({ errors: rows, limit, days });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取 AI 错误记录失败', message: errMsg(error) });
  }
});

/**
 * GET /api/ai-metrics/endpoints
 * 返回所有 endpoint 的统计对比（哪个端点最贵、最慢、错误最多）
 */
router.get('/endpoints', (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const days = Math.min(Math.max(Number(req.query.days || 30), 1), 365);

    const rows = db
      .prepare(
        `SELECT
           endpoint,
           COUNT(*) as calls,
           SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_count,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_count,
           AVG(latency_ms) as avg_latency_ms,
           SUM(total_tokens) as total_tokens,
           SUM(prompt_tokens) as prompt_tokens,
           SUM(completion_tokens) as completion_tokens,
           AVG(word_count) as avg_word_count,
           MAX(created_at) as last_call
         FROM ai_metrics
         WHERE user_id = ? AND created_at >= datetime('now', '-' || ? || ' days', '+8 hours')
         GROUP BY endpoint
         ORDER BY calls DESC`,
      )
      .all(userId, days) as AiMetricEndpointRow[];

    const endpoints = rows.map((r) => ({
      endpoint: r.endpoint,
      calls: r.calls,
      successRate: r.calls ? Math.round((r.success_count / r.calls) * 10000) / 100 : 0,
      errorRate: r.calls ? Math.round((r.error_count / r.calls) * 10000) / 100 : 0,
      avgLatencyMs: r.avg_latency_ms ? Math.round(r.avg_latency_ms) : 0,
      totalTokens: r.total_tokens,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      // 0 与「没有字数记录」语义不同：前者是真实零字，后者展示「—」
      avgWordCount: r.avg_word_count === null ? null : Math.round(r.avg_word_count),
      lastCall: r.last_call,
    }));

    res.json({ endpoints, days });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取端点统计失败', message: errMsg(error) });
  }
});

/**
 * POST /api/ai-metrics/cleanup
 * 手动触发清理（保留天数默认 90 天，最小 7 天）
 * 管理员可见
 */
router.post('/cleanup', (req: AuthenticatedRequest, res) => {
  try {
    const days = Math.min(Math.max(Math.floor(parseBodyNumber(req.body?.days, 90)), 7), 365);
    const deleted = cleanupAiMetrics(days, req.userId!);
    res.json({ deleted, days });
  } catch (error: unknown) {
    res.status(500).json({ error: '清理 AI 指标失败', message: errMsg(error) });
  }
});

/** 估算单价的模型定价表（元/百万 token）。供 spend 估算用，不追求精确计费——
 *  服务商调价后在这里补一行即可，未收录模型回退到 DEFAULT_MODEL_PRICE。 */
const MODEL_PRICES_CNY_PER_MTOKEN: Record<string, { input: number; output: number }> = {
  'sensenova-6.8-flash-lite': { input: 0.6, output: 1.6 },
  'gemini-3.8-flash': { input: 1.0, output: 3.0 },
};
const DEFAULT_MODEL_PRICE = { input: 1.0, output: 3.0 };

function estimateCostCny(model: string, promptTokens: number, completionTokens: number): number {
  const price = MODEL_PRICES_CNY_PER_MTOKEN[model] ?? DEFAULT_MODEL_PRICE;
  return (promptTokens / 1_000_000) * price.input + (completionTokens / 1_000_000) * price.output;
}

/**
 * GET /api/ai-metrics/spend?days=30
 * 按自然日汇总 token 用量并按模型单价折算为人民币估算值。
 * 供前端 AI 预算告警（月度/今日花费）取真实用量 —— 只做估算，口径写明。
 */
router.get('/spend', (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const days = Math.min(Math.max(parseQueryNumber(req.query.days, 31), 1), 90);

    const rows = db
      .prepare(
        `SELECT date(created_at) as day, model,
           SUM(CASE WHEN status != 'error' THEN prompt_tokens ELSE 0 END) as prompt_tokens,
           SUM(CASE WHEN status != 'error' THEN completion_tokens ELSE 0 END) as completion_tokens
         FROM ai_metrics
         WHERE user_id = ? AND created_at >= datetime('now', '-' || ? || ' days', '+8 hours')
         GROUP BY date(created_at), model
         ORDER BY day DESC`,
      )
      .all(userId, days) as Array<{ day: string; model: string; prompt_tokens: number; completion_tokens: number }>;

    // today 按 +8 小时口径（与 created_at 一致），避免 UTC 边界算错「今日」
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    let month = 0; // 近 30 天滚动
    let todayCost = 0;
    const byDay: { day: string; costCny: number; promptTokens: number; completionTokens: number }[] = [];
    const dayMap = new Map<string, { costCny: number; promptTokens: number; completionTokens: number }>();

    for (const r of rows) {
      const cost = estimateCostCny(r.model, r.prompt_tokens, r.completion_tokens);
      const entry = dayMap.get(r.day) ?? { costCny: 0, promptTokens: 0, completionTokens: 0 };
      entry.costCny += cost;
      entry.promptTokens += r.prompt_tokens;
      entry.completionTokens += r.completion_tokens;
      dayMap.set(r.day, entry);
      month += cost;
      if (r.day === today) todayCost = entry.costCny;
    }

    for (const [day, v] of dayMap) {
      byDay.push({ day, ...v, costCny: Math.round(v.costCny * 10000) / 10000 });
    }
    byDay.sort((a, b) => (a.day < b.day ? 1 : -1));

    res.json({
      // 估算口径：月 = 近 30 天滚动窗口（非自然月，与告警「本月预算」的滚动语义一致）
      monthSpentCny: Math.round(month * 10000) / 10000,
      todaySpentCny: Math.round(todayCost * 10000) / 10000,
      estimated: true,
      pricingSource: '内置单价表（元/百万 token），可在 MODEL_PRICES_CNY_PER_MTOKEN 调整',
      byDay,
    });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取 AI 花费估算失败', message: errMsg(error) });
  }
});

export default router;
