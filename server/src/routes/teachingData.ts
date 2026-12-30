import { Router, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { authMiddleware } from '../middleware/auth.js';
import { createServiceProxy } from '../utils/serviceProxy.js';
import { log } from '../utils/logger.js';
import { listTeachingBatches, listTeachingRows, recordTeachingBatch } from '../services/teachingData/persist.js';
import { readTeachingSession, saveTeachingSessionFromToken } from '../operations/teachingSync.js';

/**
 * 教学数据工具微服务代理路由
 *
 * 转发到 microservices/teaching-data-tool (端口 5931)
 */

const router = Router();

// 统一代理：透传 query/body/Authorization，上游不可达时返回 503 + 中文提示
const proxy = createServiceProxy({
  serviceName: '教学数据微服务',
  envKey: 'TEACHING_DATA_SERVICE_URL',
  defaultUrl: 'http://localhost:5931',
  prefix: '/api/teaching-data',
});

/**
 * 数据提取页登录成功后，把上游发的 access-token 记进工作台的共享会话。
 *
 * 以前这个 token 只留在页面内存里，而「经营总览 · 教学服务 3S」读的是
 * DATA_DIR/teaching-access-token.json —— 同一个平台、同一个 token，
 * 用户刚在数据提取页登录完，切到看板又被要一次 token。
 * 现在登录/二次验证成功即落盘，看板直接复用。
 */
function rememberTeachingToken(body: unknown, userId: number): void {
  const token = (body as { token?: unknown } | null)?.token;
  if (typeof token !== 'string' || token.trim().length < 8) return;
  try {
    saveTeachingSessionFromToken(token, userId);
  } catch (error) {
    log.warn({ err: error instanceof Error ? error.message : String(error) }, '登录成功但没能记住教学平台 token');
  }
}

/** 只在上游成功时记住 token；失败响应里的 token 字段不可信 */
function rememberOnSuccessFor(userId: number) {
  return {
    onJson: (info: { status: number; body: unknown }) => {
      if (info.status === 200) rememberTeachingToken(info.body, userId);
    },
  };
}

/** 健康检查 - 不需要认证 */
router.get(
  '/health',
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/health');
  }),
);

/** 获取配置 - 不需要认证（前端初始化用） */
router.get(
  '/config',
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/config');
  }),
);

/** 登录 - 不需要认证 */
router.post(
  '/login',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/login', rememberOnSuccessFor(req.userId!));
  }),
);

/** 二次验证发送 - 不需要认证 */
router.post(
  '/2step/send',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/2step/send');
  }),
);

/** 二次验证验证 - 不需要认证 */
router.post(
  '/2step/verify',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/2step/verify', rememberOnSuccessFor(req.userId!));
  }),
);

/**
 * 取回全量行（预览只回 7 列，落库要完整字段）。
 *
 * 数据本来就缓存在微服务内存里，这次是本地往返，不重新爬；
 * 拿不到就返回 null —— 落库失败不该让「提取成功」变成错误。
 */
async function loadFullRows(fetchId: string, authorization?: string): Promise<Array<Record<string, unknown>> | null> {
  const base = (process.env.TEACHING_DATA_SERVICE_URL || 'http://localhost:5931').replace(/\/+$/, '');
  const url = base + '/api/teaching-data/download?format=json&fetch_id=' + encodeURIComponent(fetchId);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authorization) headers.Authorization = authorization;
  const upstream = await fetch(url, { method: 'GET', headers });
  if (!upstream.ok) {
    log.warn({ fetchId, status: upstream.status }, '取全量教学数据失败，本次只返回预览');
    return null;
  }
  const body = (await upstream.json()) as { rows?: unknown };
  if (!Array.isArray(body.rows)) return null;
  return body.rows as Array<Record<string, unknown>>;
}

/** 抓取数据 - 需要认证。抓完顺手把全量行与月指标落库（教学服务 3S 读它） */
router.post(
  '/fetch',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const ownerId = req.userId!;
    const params = (req.body ?? {}) as Record<string, unknown>;
    // 只填了筛选条件、没贴 token：用工作台里保存的那份（数据提取页登录或 3S 贴过都算）。
    // 上游仍然会验一次 token，过期就回 401，这里不做任何"假装已登录"的兜底。
    if (typeof params.token !== 'string' || params.token.trim().length < 8) {
      const saved = readTeachingSession(ownerId);
      if (saved) req.body = { ...params, token: saved.token };
    } else {
      rememberTeachingToken({ token: params.token }, ownerId);
    }
    await proxy(req, res, next, '/fetch', {
      onJson: async (info) => {
        if (info.status !== 200) return;
        const fetchId =
          typeof (info.body as { fetchId?: unknown })?.fetchId === 'string'
            ? String((info.body as { fetchId: string }).fetchId)
            : '';
        if (!fetchId) return;
        const rows = await loadFullRows(fetchId, req.headers.authorization);
        if (!rows || rows.length === 0) return;
        const text = (key: string): string => (typeof params[key] === 'string' ? String(params[key]) : '');
        recordTeachingBatch({
          ownerId,
          fetchId,
          modelType: text('modelType'),
          dept: text('dept'),
          startDate: text('startDate'),
          endDate: text('endDate'),
          schoolYear: text('schoolYear'),
          term: text('term'),
          examType: text('examType'),
          rows,
          warnings: Array.isArray((info.body as { warnings?: unknown }).warnings)
            ? (info.body as { warnings: string[] }).warnings
            : [],
        });
      },
    });
  }),
);

/** 最近的提取入库记录（3S 页脚与教学数据页都能用） */
router.get(
  '/batches',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.json({ batches: listTeachingBatches(req.userId!) });
  }),
);

/**
 * 某次提取的明细行（3S 页点卡片看明细）。
 *
 * 只读本地 teaching_fetch_row，不碰微服务：微服务内存 30 分钟就没了，
 * 而「上周那批为什么完成率只有 60%」往往是一周后才问起。
 */
router.get(
  '/batches/:id/rows',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const batchId = Number(req.params.id);
    if (!Number.isInteger(batchId) || batchId <= 0) {
      res.status(400).json({ error: '批次 id 不对' });
      return;
    }
    const limit = Number(req.query.limit ?? 500);
    const result = listTeachingRows(req.userId!, batchId, Number.isFinite(limit) ? limit : 500);
    if (!result) {
      res.status(404).json({ error: '没有这批数据，或者它不是你这个账号提取的' });
      return;
    }
    res.json(result);
  }),
);

/** 导出 Excel - 需要认证（查询参数 fetch_id 经 GET 透传） */
router.get(
  '/download',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/download');
  }),
);

export default router;
