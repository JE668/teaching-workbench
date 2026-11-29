import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { Resource } from '@opentelemetry/resources';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { trace, metrics, SpanStatusCode, SpanKind } from '@opentelemetry/api';

/**
 * OpenTelemetry 初始化配置
 *
 * 提供：
 * - 自动 HTTP/Express/DB 追踪
 * - Prometheus 指标导出（/metrics 端点复用）
 * - 自定义业务 Span/指标辅助
 */

let sdk: NodeSDK | null = null;
let initialized = false;

/** 初始化 OpenTelemetry SDK */
export function initTelemetry(serviceName = 'teaching-workbench') {
  if (initialized) return;

  // 资源属性
  const resource = new Resource({
    [SemanticResourceAttributes.SERVICE_NAME]: serviceName,
    [SemanticResourceAttributes.SERVICE_VERSION]: process.env.BUILD_SHA || 'dev',
    [SemanticResourceAttributes.DEPLOYMENT_ENVIRONMENT]: process.env.NODE_ENV || 'development',
  });

  // Prometheus 指标导出器（复用现有 /metrics 端点逻辑）
  const prometheusExporter = new PrometheusExporter({
    port: parseInt(process.env.OTEL_PROMETHEUS_PORT || '9464', 10),
    endpoint: '/metrics',
  }, () => {
    console.log('[OTEL] Prometheus exporter ready');
  });

  // OTLP Trace 导出器（可选：发送到 Jaeger/Zipkin/Tempo 等）
  const otlpExporter = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
    ? new OTLPTraceExporter({
        url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
        headers: process.env.OTEL_EXPORTER_OTLP_HEADERS
          ? JSON.parse(process.env.OTEL_EXPORTER_OTLP_HEADERS)
          : {},
      })
    : null;

  // 创建 SDK
  sdk = new NodeSDK({
    resource,
    spanProcessors: otlpExporter
      ? [new BatchSpanProcessor(otlpExporter)]
      : [],
    metricReader: new PeriodicExportingMetricReader({
      exporter: prometheusExporter,
      exportIntervalMillis: 10_000, // 10s 导出一次
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        // 禁用不需要的自动插桩
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
        // Express 自动插桩（已包含路由、中间件、错误）
        '@opentelemetry/instrumentation-express': {
          enabled: true,
          requestHook: (span, req) => {
            // 记录用户 ID（如果有）
            if ((req as any).userId) {
              span.setAttribute('enduser.id', String((req as any).userId));
            }
          },
        },
        // HTTP 客户端自动插桩（记录上游 AI 服务调用）
        '@opentelemetry/instrumentation-http': {
          enabled: true,
          requestHook: (span, req) => {
            // 记录请求体大小（不记录敏感内容）
            if (req.headers['content-length']) {
              span.setAttribute('http.request.content_length', req.headers['content-length']);
            }
          },
        },
        // SQLite/Better-sqlite3 暂无官方插桩，手动添加
      ],
    },
  });

  // 启动
  sdk.start();
  initialized = true;
  console.log('[OTEL] OpenTelemetry initialized');

  // 优雅关闭
  process.on('SIGTERM', async () => {
    await sdk?.shutdown();
    console.log('[OTEL] Shutdown complete');
  });

  // 导出全局 tracer/meter
  return {
    tracer: trace.getTracer(serviceName),
    meter: metrics.getMeter(serviceName),
  };
}

/** 获取全局 tracer（延迟初始化） */
let cachedTracer: ReturnType<typeof trace.getTracer> | null = null;
export function getTracer(name = 'teaching-workbench') {
  if (!cachedTracer) {
    const { tracer } = initTelemetry();
    cachedTracer = tracer;
  }
  return cachedTracer;
}

/** 获取全局 meter */
let cachedMeter: ReturnType<typeof metrics.getMeter> | null = null;
export function getMeter(name = 'teaching-workbench') {
  if (!cachedMeter) {
    const { meter } = initTelemetry();
    cachedMeter = meter;
  }
  return cachedMeter;
}

/**
 * 创建业务 Span 的便捷函数
 */
export async function withSpan<T>(
  name: string,
  fn: (span: any) => Promise<T>,
  options: { kind?: SpanKind; attributes?: Record<string, any> } = {}
): Promise<T> {
  const tracer = getTracer();
  return tracer.startActiveSpan(name, { kind: options.kind, attributes: options.attributes }, async (span) => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error: any) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error?.message ?? String(error),
      });
      span.recordException(error);
      throw error;
    } finally {
      span.end();
    }
  });
}

/**
 * 记录业务指标的便捷函数
 */
export function recordMetric(
  name: string,
  value: number,
  attributes: Record<string, string> = {}
) {
  const meter = getMeter();
  const counter = meter.createCounter(name, {
    description: `Business metric: ${name}`,
  });
  counter.add(value, attributes);
}

/**
 * 记录直方图指标（延迟、大小等）
 */
export function recordHistogram(
  name: string,
  value: number,
  attributes: Record<string, string> = {}
) {
  const meter = getMeter();
  const histogram = meter.createHistogram(name, {
    description: `Business histogram: ${name}`,
    unit: 'ms',
  });
  histogram.record(value, attributes);
}

/** 通用属性构建器 */
export const commonAttributes = {
  userId: (userId: number) => ({ 'enduser.id': String(userId) }),
  route: (route: string) => ({ 'http.route': route }),
  method: (method: string) => ({ 'http.method': method }),
  statusCode: (code: number) => ({ 'http.status_code': code }),
  errorType: (type: string) => ({ 'error.type': type }),
};