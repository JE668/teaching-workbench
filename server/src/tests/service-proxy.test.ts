import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import type { AddressInfo } from 'net';
import { createServiceProxy } from '../utils/serviceProxy.js';

/**
 * 微服务统一代理层测试
 *
 * 用一个本地 http 服务当「上游微服务」，验证：
 *  - GET 透传查询字符串、POST 透传 body（此前 volunteer 路由丢 query 导致筛选静默失效）
 *  - 状态码 / JSON / 二进制透传
 *  - 上游不可达（ECONNREFUSED）→ 503 + 中文可操作提示，而不是泛化 500
 */

interface CapturedUp {
  method?: string;
  url?: string;
  headers?: http.IncomingHttpHeaders;
  body?: string;
}

let upServer: http.Server | null = null;
let upPort = 0;
let lastReq: CapturedUp = {};
let echoProxy: ((req: any, res: any, next: any, path: string) => Promise<void>) | null = null;

before(async () => {
  upServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      lastReq = { method: req.method, url: req.url, headers: req.headers, body: raw };
      if (req.url?.startsWith('/api/echo/boom500')) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'boom' }));
      } else if (req.url?.startsWith('/api/echo/binary')) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(Buffer.from([1, 2, 3, 4]));
      } else {
        // 默认：任意 /api/echo/* 路径都回 200 echo（透传 url/method/body 供断言）
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url: req.url, method: req.method, body: raw || null }));
      }
    });
  });
  await new Promise<void>((resolve) => upServer!.listen(0, '127.0.0.1', resolve));
  upPort = (upServer.address() as AddressInfo).port;
  // 代理必须在 before 里创建：defaultUrl 需要真实的随机端口
  echoProxy = createServiceProxy({
    serviceName: '测试微服务',
    envKey: 'ECHO_SERVICE_URL',
    defaultUrl: 'http://127.0.0.1:' + upPort,
    prefix: '/api/echo',
  });
});

after(async () => {
  if (!upServer) return;
  upServer.closeIdleConnections?.();
  upServer.closeAllConnections?.();
  await new Promise<void>((resolve) => upServer!.close(() => resolve()));
  upServer = null;
  echoProxy = null;
});

function makeRes() {
  const cap = { statusCode: 0, json: null as any, sent: null as unknown, headers: new Map<string, string>() };
  const r: any = {
    status(code: number) {
      cap.statusCode = code;
      return r;
    },
    setHeader(key: string, value: string) {
      cap.headers.set(key, value);
      return r;
    },
    json(data: any) {
      cap.json = data;
      return r;
    },
    send(data: unknown) {
      cap.sent = data;
      return r;
    },
  };
  return { r, cap };
}

test('GET 透传查询字符串到上游', async () => {
  const { r, cap } = makeRes();
  const next: any = (err: unknown) => {
    throw new Error('next called: ' + String(err));
  };
  await echoProxy!(
    { method: 'GET', headers: {}, query: { year: '2026', type: 'all' }, body: {} } as any,
    r,
    next,
    '/scores',
  );
  assert.equal(cap.statusCode, 200);
  assert.match(lastReq.url || '', /\/api\/echo\/scores\?year=2026&type=all/);
  assert.deepEqual(cap.json, { ok: true, url: '/api/echo/scores?year=2026&type=all', method: 'GET', body: null });
});

test('POST 透传 JSON body 与 Authorization', async () => {
  const { r, cap } = makeRes();
  const next: any = (err: unknown) => {
    throw new Error('next called: ' + String(err));
  };
  await echoProxy!(
    {
      method: 'POST',
      headers: { authorization: 'Bearer test-token' },
      query: {},
      body: { year: 2026, totalScore: 580 },
    } as any,
    r,
    next,
    '/health',
  );
  assert.equal(cap.statusCode, 200);
  assert.equal(lastReq.headers?.authorization, 'Bearer test-token');
  const fwd = JSON.parse(lastReq.body || '{}');
  assert.equal(fwd.year, 2026);
  assert.equal(fwd.totalScore, 580);
});

test('上游 500 原样透传状态码与 JSON', async () => {
  const { r, cap } = makeRes();
  const next: any = (err: unknown) => {
    throw new Error('next called: ' + String(err));
  };
  await echoProxy!({ method: 'GET', headers: {}, query: {}, body: {} } as any, r, next, '/boom500');
  assert.equal(cap.statusCode, 500);
  assert.equal(cap.json.error, 'boom');
  assert.ok(cap.json.hint, '500 透传应带日志位置提示');
});

test('二进制响应走 arrayBuffer 分支', async () => {
  const { r, cap } = makeRes();
  const next: any = (err: unknown) => {
    throw new Error('next called: ' + String(err));
  };
  await echoProxy!({ method: 'GET', headers: {}, query: {}, body: {} } as any, r, next, '/binary');
  assert.equal(cap.statusCode, 200);
  assert.ok(Buffer.isBuffer(cap.sent));
  assert.deepEqual([...(cap.sent as Buffer)], [1, 2, 3, 4]);
});

test('上游不可达（ECONNREFUSED）→ 503 + 中文可操作提示', async () => {
  // 指向一个必然无监听的端口（高端口 = 真实「服务未启动」场景，cause.code=ECONNREFUSED）
  const deadProxy = createServiceProxy({
    serviceName: '死掉的微服务',
    envKey: 'DEAD_SERVICE_URL',
    defaultUrl: 'http://127.0.0.1:59999',
    prefix: '/api/x',
  });
  const { r, cap } = makeRes();
  let nextCalled = false;
  const next: any = (err: unknown) => {
    nextCalled = true;
    void err;
  };
  await deadProxy({ method: 'GET', headers: {}, query: {}, body: {} } as any, r, next, '/health');
  assert.equal(nextCalled, false, '不可达不应进 next(error)');
  assert.equal(cap.statusCode, 503);
  assert.match(cap.json.error, /上游服务未运行/);
  assert.match(cap.json.error, /npm run dev:services/);
  assert.equal(cap.json.service, '死掉的微服务');
});

test('path 已带 query 时不重复附加 req.query', async () => {
  const { r, cap } = makeRes();
  const next: any = (err: unknown) => {
    throw new Error('next called: ' + String(err));
  };
  await echoProxy!(
    { method: 'GET', headers: {}, query: { fetch_id: 'abc' }, body: {} } as any,
    r,
    next,
    '/health?fetch_id=abc',
  );
  assert.equal(cap.statusCode, 200);
  assert.match(lastReq.url || '', /\/api\/echo\/health\?fetch_id=abc$/);
});
