import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import { saveSessionFromCookieHeader } from '../renewal/biClient.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * GET /api/operations/metrics 与 POST /metrics/sync。
 *
 * 守三件事：
 *  1. 一次同步把 BI 的列定义 + 每月数据落成事实，看板能把它们按 3S 分组读回来；
 *  2. 平台没有批次时也能同步（事实按「本实例」归属），否则新装环境永远同步不了；
 *  3. 没授权 BI 时回 409 并给可操作的中文提示，不是 500。
 */

const METRIC_USER = 7642;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = METRIC_USER;
  next();
});
app.use('/api/operations', operationsRoutes);

let server: Server;
let baseUrl = '';
const realFetch = globalThis.fetch;

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
}

before(async () => {
  initRenewalDb();
  renewalDb.prepare('DELETE FROM renewal_metric_fact').run();
  renewalDb.prepare('DELETE FROM renewal_metric_sync').run();
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  baseUrl = 'http://127.0.0.1:' + port;
});

after(async () => {
  globalThis.fetch = realFetch;
  server.close();
  await once(server, 'close');
});

test('BI 没授权时 /metrics/sync 回 409 并说清要做什么', async () => {
  const res = await realFetch(baseUrl + '/api/operations/metrics/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ monthCount: 3 }),
  });
  assert.equal(res.status, 409);
  const body = (await res.json()) as { error?: string; code?: string };
  assert.equal(body.code, 'auth_expired');
  assert.match(body.error ?? '', /BI 会话已过期/);
});

test('同步把 BI 月报落成事实，/metrics 按 3S 分组读回来', async () => {
  saveSessionFromCookieHeader('BI_SESSION=demo', undefined, METRIC_USER);
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/struct')) {
      return jsonResponse({
        struct: [
          { Prop: 'sum_month', Label: '统计月份' },
          { Prop: 'income_total', Label: '营业收入合计' },
          { Prop: 'income_rate', Label: '收入完成率' },
        ],
      });
    }
    return jsonResponse({
      msg: 'success',
      data: [{ sum_month: 202611, income_total: 12000, income_rate: 75 }],
      total: 1,
    });
  }) as typeof fetch;

  const syncRes = await realFetch(baseUrl + '/api/operations/metrics/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ monthCount: 2 }),
  });
  assert.equal(syncRes.status, 200);
  const synced = (await syncRes.json()) as {
    results?: Array<{ code: string; status: string }>;
    board?: { months: string[] };
  };
  assert.ok((synced.results ?? []).length >= 7, '七张 BI 报表都要跑过一遍');
  assert.ok((synced.board?.months ?? []).length > 0);

  const res = await realFetch(baseUrl + '/api/operations/metrics');
  const body = (await res.json()) as {
    board: {
      months: string[];
      groups: Array<{
        key: string;
        reports: Array<{ code: string; metrics: Array<{ key: string; value: number; unit: string }> }>;
      }>;
      coverage: { ready: number; total: number };
    };
  };
  assert.equal(body.board.groups.length, 3);
  const income = body.board.groups
    .find((group) => group.key === 'study')
    ?.reports.find((report) => report.code === 'rptXhIncomeCampusMon');
  const total = income?.metrics.find((metric) => metric.key === 'income_total');
  assert.equal(total?.value, 12000);
  assert.equal(total?.unit, 'money');
  assert.ok(body.board.coverage.ready >= 1);
});
