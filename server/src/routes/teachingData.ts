import { Router, Request, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * 教学数据工具微服务代理路由
 *
 * 转发到 microservices/teaching-data-tool (端口 5931)
 */

const router = Router();

// 微服务基础 URL
const TEACHING_DATA_SERVICE_URL = process.env.TEACHING_DATA_SERVICE_URL || 'http://localhost:5931';
const TEACHING_DATA_API_PREFIX = '/api/teaching-data';

/** 代理请求到微服务 */
async function proxyToService(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
  path: string
) {
  try {
    const url = `${TEACHING_DATA_SERVICE_URL}${TEACHING_DATA_API_PREFIX}${path}`;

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

/** 获取配置 - 不需要认证（前端初始化用） */
router.get('/config', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/config');
}));

/** 登录 - 不需要认证 */
router.post('/login', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/login');
}));

/** 二次验证发送 - 不需要认证 */
router.post('/2step/send', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/2step/send');
}));

/** 二次验证验证 - 不需要认证 */
router.post('/2step/verify', asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/2step/verify');
}));

/** 以下接口需要 JWT 认证 */
import { authMiddleware } from '../middleware/auth.js';

/** 抓取数据 - 需要认证 */
router.post('/fetch', authMiddleware, asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  await proxyToService(req, res, next, '/fetch');
}));

/** 导出 Excel - 需要认证 */
router.get('/download', authMiddleware, asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  // 下载接口保留查询参数
  const queryString = new URLSearchParams(req.query as Record<string, string>).toString();
  const path = `/download${queryString ? `?${queryString}` : ''}`;
  await proxyToService(req, res, next, path);
}));

export default router;