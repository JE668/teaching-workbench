import { Router, Request, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { authMiddleware } from '../middleware/auth.js';

/**
 * 志愿填报模拟微服务代理路由
 *
 * 转发到 microservices/volunteer-info (端口 5932)
 */

const router = Router();

// 微服务基础 URL
const VOLUNTEER_SERVICE_URL = process.env.VOLUNTEER_SERVICE_URL || 'http://localhost:5932';
const VOLUNTEER_API_PREFIX = '/api/volunteer';

/** 代理请求到微服务 */
async function proxyToService(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
  path: string
) {
  try {
    const url = `${VOLUNTEER_SERVICE_URL}${VOLUNTEER_API_PREFIX}${path}`;

    // 构建请求选项
    const options: RequestInit = {
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
        // 透传 Authorization 头
        ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}),
      },
    };

    // GET/HEAD 请求不发送 body
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      options.body = JSON.stringify(req.body);
    }

    const response = await fetch(url, options);

    // 透传响应状态码
    res.status(response.status);

    // 透传响应头（排除一些 hop-by-hop 头）
    const excludedHeaders = ['connection', 'transfer-encoding', 'content-encoding', 'keep-alive'];
    response.headers.forEach((value, key) => {
      if (!excludedHeaders.includes(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });

    // 处理响应体
    if (response.status === 204) {
      res.send();
      return;
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await response.json();
      res.json(data);
    } else {
      // 二进制流（如 Excel 下载）
      const buffer = await response.arrayBuffer();
      res.send(Buffer.from(buffer));
    }
  } catch (error) {
    next(error);
  }
}

/** 健康检查 - 不需要认证 */
router.get('/health', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/health');
}));

/** 学校列表 - 不需要认证（前端下拉框用） */
router.get('/schools', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/schools');
}));

/** 招生计划 - 不需要认证 */
router.get('/plans', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/plans');
}));

/** 分数线 - 不需要认证 */
router.get('/scores', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/scores');
}));

/** 指标分配 - 不需要认证 */
router.get('/indicators', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/indicators');
}));

/** 模拟匹配 - 需要认证 */
router.post('/match', authMiddleware, asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/match');
}));

/** 推荐中职 - 需要认证 */
router.post('/recommend', authMiddleware, asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/recommend');
}));

export default router;