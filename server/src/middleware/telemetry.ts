import { Request, Response, NextFunction } from 'express';
import { trace, SpanStatusCode, SpanKind } from '@opentelemetry/api';
import { getTracer, recordHistogram, recordMetric, commonAttributes } from '../config/telemetry.js';

/**
 * Express 请求追踪中间件
 *
 * 自动为每个请求创建 Span，记录：
 * - HTTP 方法、路由、状态码
 * - 请求/响应大小
 * - 延迟直方图
 * - 错误追踪
 */
export function telemetryMiddleware(req: Request, res: Response, next: NextFunction) {
  const tracer = getTracer();
  const startTime = Date.now();

  // 从 Express 路由获取路由模板（如 /api/students/:id）
  const route = req.route?.path ?? req.path;

  // 创建请求 Span
  const span = tracer.startSpan(`${req.method} ${route}`, {
    kind: SpanKind.SERVER,
    attributes: {
      ...commonAttributes.method(req.method),
      ...commonAttributes.route(route),
      'http.scheme': req.protocol,
      'http.target': req.originalUrl,
      'http.user_agent': req.get('user-agent') || '',
      'http.request_content_length': req.get('content-length') || 0,
    },
  });

  // 将 span 挂载到请求对象，供下游使用
  (req as any).otelSpan = span;

  // 响应结束时记录指标
  const originalSend = res.send;
  res.send = function (body?: any): Response {
    const durationMs = Date.now() - startTime;
    const statusCode = res.statusCode;

    // 记录 HTTP 指标
    recordHistogram('http.server.duration', durationMs, {
      ...commonAttributes.method(req.method),
      ...commonAttributes.route(route),
      ...commonAttributes.statusCode(statusCode),
    });

    recordMetric('http.server.requests', 1, {
      ...commonAttributes.method(req.method),
      ...commonAttributes.route(route),
      ...commonAttributes.statusCode(statusCode),
    });

    if (res.get('content-length')) {
      recordHistogram('http.server.response_size', parseInt(res.get('content-length')!, 10), {
        ...commonAttributes.route(route),
      });
    }

    // 结束 Span
    span.setAttribute('http.status_code', statusCode);
    if (statusCode >= 400) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${statusCode}` });
    } else {
      span.setStatus({ code: SpanStatusCode.OK });
    }
    span.end();

    return originalSend.call(this, body);
  };

  next();
}

/** 获取当前请求的 Span（供路由内手动添加属性/事件） */
export function getReqSpan(req: Request) {
  return (req as any).otelSpan as ReturnType<typeof trace.getTracer> extends any ? any : any;
}

/** 手动记录业务事件到当前 Span */
export function addSpanEvent(req: Request, name: string, attributes?: Record<string, any>) {
  const span = getReqSpan(req);
  if (span) {
    span.addEvent(name, attributes);
  }
}

/** 手动设置 Span 属性 */
export function setSpanAttribute(req: Request, key: string, value: string | number | boolean) {
  const span = getReqSpan(req);
  if (span) {
    span.setAttribute(key, value);
  }
}

/** 记录业务错误到当前 Span */
export function recordSpanError(req: Request, error: Error) {
  const span = getReqSpan(req);
  if (span) {
    span.recordException(error);
    span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
  }
}
