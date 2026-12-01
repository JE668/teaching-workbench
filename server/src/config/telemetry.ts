import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { resourceFromAttributes, type Resource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace';
import { trace, metrics, SpanStatusCode, SpanKind } from '@opentelemetry/api';
import { errMsg } from '../utils/error.js';

/**
 * OpenTelemetry 初始化配置
 *
 * 提供：
 * - 自动 HTTP/Express 追踪
 * - Prometheus 指标导出（独立端口 9464，与自研 /metrics 并存）
 * - OTLP Trace 导出（设置 OTEL_EXPORTER_OTLP_ENDPOINT 时启用）
 * - 自定义业务 Span/指标辅助
 *
 * 默认关闭：需设置 OTEL_ENABLED=1 才初始化（零依赖部署不必背上 SDK 开销）。
 */

let sdk: NodeSDK | null = null;
let initialized = false;

/** initTelemetry 的返回结构（tracer/meter 为 no-op 安全实例） */
interface TelemetryHandles {
  tracer: ReturnType<typeof trace.getTracer>;
  meter: ReturnType<typeof metrics.getMeter>;
}

/** 初始化 OpenTelemetry SDK（OTEL_ENABLED=1 时由入口调用） */
export function initTelemetry(serviceName = 'teaching-workbench'): TelemetryHandles {
  if (initialized) {
    return { tracer: trace.getTracer(serviceName), meter: metrics.getMeter(serviceName) };
  }
  initialized = true; // 无论成败只初始化一次

  try {
    // 资源属性（新版 API 用 resourceFromAttributes；旧 SemanticResourceAttributes 常量已废弃）
    const resource: Resource = resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
      [ATTR_SERVICE_VERSION]: process.env.BUILD_SHA || 'dev',
      'deployment.environment.name': process.env.NODE_ENV || 'development',
    });

    // Prometheus 指标导出器：pull 模型，PrometheusExporter 自带抓取服务器
    // （独立监听 OTEL_PROMETHEUS_PORT，默认 9464，不占用应用的 /metrics）
    const prometheusExporter = new PrometheusExporter({
      port: parseInt(process.env.OTEL_PROMETHEUS_PORT || '9464', 10),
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

    sdk = new NodeSDK({
      resource,
      spanProcessors: otlpExporter ? [new BatchSpanProcessor({ exporter: otlpExporter })] : [],
      // PrometheusExporter 是 PullMetricReader，直接放入 metricReaders 数组
      // （不要包 PeriodicExportingMetricReader，那是给 push 型 exporter 用的）
      metricReaders: [prometheusExporter],
      instrumentations: [
        getNodeAutoInstrumentations({
          // 禁用不需要的自动插桩
          '@opentelemetry/instrumentation-fs': { enabled: false },
          '@opentelemetry/instrumentation-dns': { enabled: false },
          // Express 自动插桩（已包含路由、中间件、错误）
          '@opentelemetry/instrumentation-express': {
            enabled: true,
            requestHook: (span, req: any) => {
              // 记录用户 ID（如果有）
              if (req?.userId) {
                span.setAttribute('enduser.id', String(req.userId));
              }
            },
          },
          // HTTP 客户端自动插桩（记录上游 AI 服务调用）
          '@opentelemetry/instrumentation-http': {
            enabled: true,
            requestHook: (span, req: any) => {
              // 记录请求体大小（不记录敏感内容）
              const len = req?.headers?.['content-length'];
              if (len) {
                span.setAttribute('http.request.content_length', String(len));
              }
            },
          },
          // SQLite/Better-sqlite3 暂无官方插桩，手动添加
        }),
      ],
    });

    sdk.start();
    console.log('[OTEL] OpenTelemetry initialized');

    // 优雅关闭
    const shutdown = async () => {
      try {
        await sdk?.shutdown();
        console.log('[OTEL] Shutdown complete');
      } catch (e) {
        console.warn('[OTEL] shutdown error:', (e as Error).message);
      }
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  } catch (e) {
    // 遥测失败绝不能拖垮业务进程
    console.warn('[OTEL] init failed (telemetry disabled):', (e as Error).message);
  }

  // 导出全局 tracer/meter（未初始化时 api 返回 no-op 实现，安全）
  return {
    tracer: trace.getTracer(serviceName),
    meter: metrics.getMeter(serviceName),
  };
}

/** OTEL 是否已启用（入口判断用） */
export function isTelemetryEnabled(): boolean {
  return process.env.OTEL_ENABLED === '1';
}

/** 获取全局 tracer（延迟初始化） */
let cachedTracer: ReturnType<typeof trace.getTracer> | null = null;
export function getTracer(name = 'teaching-workbench') {
  if (!cachedTracer) {
    cachedTracer = initTelemetry(name).tracer;
  }
  return cachedTracer;
}

/** 获取全局 meter */
let cachedMeter: ReturnType<typeof metrics.getMeter> | null = null;
export function getMeter(name = 'teaching-workbench') {
  if (!cachedMeter) {
    cachedMeter = initTelemetry(name).meter;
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
    } catch (error: unknown) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: errMsg(error) ?? String(error),
      });
      span.recordException(error instanceof Error ? error : new Error(String(error)));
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
  statusCode: (code: number) => ({ 'http.status_code': String(code) }),
  errorType: (type: string) => ({ 'error.type': type }),
};
