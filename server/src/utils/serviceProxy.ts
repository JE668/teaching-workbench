import { Request, Response, NextFunction } from 'express';

/**
 * 微服务统一代理层
 *
 * 志愿（5932）与教学数据（5931）两个 Flask 微服务的代理共用此实现，保证行为一致：
 *  - GET/HEAD 透传查询字符串（筛选参数依赖它；此前 volunteer 路由丢失 query，服务起来筛选也会静默失效）
 *  - 非 GET 透传 JSON body
 *  - 透传 Authorization 头（JWT 由上游自行校验）
 *  - 上游不可达（ECONNREFUSED 等）时返回 503 + 中文可操作提示，而不是泛化 500
 */

interface ServiceProxyOptions {
  /** 服务中文名，用于错误提示，如「志愿填报微服务」 */
  serviceName: string;
  /** 覆盖基础 URL 的环境变量名 */
  envKey: string;
  /** 未设置环境变量时的默认基础 URL */
  defaultUrl: string;
  /** 微服务 API 前缀，如 /api/volunteer */
  prefix: string;
}

/** hop-by-hop 头不透传 */
const EXCLUDED_HEADERS = ['connection', 'transfer-encoding', 'content-encoding', 'keep-alive'];

/** 上游不可达的网络错误码（undici / node fetch） */
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function extractErrorCode(error: unknown): string {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return String(e?.code ?? e?.cause?.code ?? '');
}

function buildQueryString(query: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null) params.append(key, String(item));
      }
    } else {
      params.append(key, String(value));
    }
  }
  return params.toString();
}

export function createServiceProxy(options: ServiceProxyOptions) {
  const { serviceName, envKey, defaultUrl, prefix } = options;

  return async function proxyToService(
    req: Request,
    res: Response,
    next: NextFunction,
    path: string
  ): Promise<void> {
    // 每次调用时读取环境变量，便于测试覆盖
    const base = (process.env[envKey] || defaultUrl).replace(/\/+$/, '');
    let target = base + prefix + path;

    // GET/HEAD 透传查询字符串；调用方已在 path 带 query（如 /download?fetch_id=...）时不重复附加
    if ((req.method === 'GET' || req.method === 'HEAD') && !path.includes('?')) {
      const qs = buildQueryString(req.query as Record<string, unknown>);
      if (qs) target += '?' + qs;
    }

    const reqHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (req.headers.authorization) reqHeaders.Authorization = req.headers.authorization;

    const fetchOptions: RequestInit = { method: req.method, headers: reqHeaders };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      fetchOptions.body = JSON.stringify(req.body);
    }

    try {
      const upstream = await fetch(target, fetchOptions);

      res.status(upstream.status);
      upstream.headers.forEach((value, key) => {
        if (!EXCLUDED_HEADERS.includes(key.toLowerCase())) res.setHeader(key, value);
      });

      if (upstream.status === 204) {
        res.send();
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await upstream.json();
        res.json(data);
      } else {
        // 二进制流（Excel 下载等）
        const buffer = await upstream.arrayBuffer();
        res.send(Buffer.from(buffer));
      }
    } catch (error) {
      if (UNREACHABLE_CODES.has(extractErrorCode(error))) {
        let hostPort = 'localhost';
        try {
          hostPort = new URL(base).host;
        } catch {
          // base 不是合法 URL 时保留默认提示
        }
        res.status(503).json({
          error:
            '上游服务未运行（' + serviceName + '，' + hostPort + '）。本地开发请先运行 npm run dev:services 启动微服务。' +
            'Upstream service is not running (' + serviceName + ' at ' + hostPort + '). For local development run: npm run dev:services.',
          service: serviceName,
        });
        return;
      }
      next(error);
    }
  };
}
