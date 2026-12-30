import { Router, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { authMiddleware } from '../middleware/auth.js';
import { createServiceProxy } from '../utils/serviceProxy.js';

/**
 * 志愿填报模拟微服务代理路由
 *
 * 转发到 microservices/volunteer-info (端口 5932)
 */

const router = Router();

// 统一代理：透传 query/body/Authorization，上游不可达时返回 503 + 中文提示
const proxy = createServiceProxy({
  serviceName: '志愿填报微服务',
  envKey: 'VOLUNTEER_SERVICE_URL',
  defaultUrl: 'http://localhost:5932',
  prefix: '/api/volunteer',
});

/** 健康检查 - 不需要认证 */
router.get(
  '/health',
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/health');
  }),
);

/** 学校列表 - 不需要认证（前端下拉框用） */
router.get(
  '/schools',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/schools');
  }),
);

/** 招生计划 - 不需要认证 */
router.get(
  '/plans',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/plans');
  }),
);

/** 分数线 - 不需要认证 */
router.get(
  '/scores',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/scores');
  }),
);

/** 指标分配 - 不需要认证 */
router.get(
  '/indicators',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/indicators');
  }),
);

/** 模拟匹配 - 需要认证 */
router.post(
  '/match',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/match');
  }),
);

/** 推荐中职 - 需要认证 */
router.post(
  '/recommend',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    await proxy(req, res, next, '/recommend');
  }),
);

export default router;
