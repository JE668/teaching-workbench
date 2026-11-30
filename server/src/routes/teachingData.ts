import { Router, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { authMiddleware } from '../middleware/auth.js';
import { createServiceProxy } from '../utils/serviceProxy.js';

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

/** 健康检查 - 不需要认证 */
router.get('/health', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxy(req, res, next, '/health');
}));

/** 获取配置 - 不需要认证（前端初始化用） */
router.get('/config', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxy(req, res, next, '/config');
}));

/** 登录 - 不需要认证 */
router.post('/login', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxy(req, res, next, '/login');
}));

/** 二次验证发送 - 不需要认证 */
router.post('/2step/send', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxy(req, res, next, '/2step/send');
}));

/** 二次验证验证 - 不需要认证 */
router.post('/2step/verify', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxy(req, res, next, '/2step/verify');
}));

/** 抓取数据 - 需要认证 */
router.post('/fetch', authMiddleware, asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxy(req, res, next, '/fetch');
}));

/** 导出 Excel - 需要认证（查询参数 fetch_id 经 GET 透传） */
router.get('/download', authMiddleware, asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxy(req, res, next, '/download');
}));

export default router;
