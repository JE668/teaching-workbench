import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * GET /api/operations/monthly 与 /monthly/churn。
 *
 * 守三件事：
 *  1. 没有 BI 会话也能看（全读本地库），页面不该因为会话过期就整块空掉；
 *  2. 参数不合法给 400 中文提示，不是 500；
 *  3. 没上传过任何批次也能返回矩阵壳（月列表为空时退回本月），页面自己说「还没同步」。
 */

const USER = 9101;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = USER;
  next();
});
app.use('/api/operations', operationsRoutes);

let server: Server;
let baseUrl = '';
const realFetch = globalThis.fetch;

before(async () => {
  initRenewalDb();
  renewalDb.prepare('DELETE FROM renewal_metric_fact').run();
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  baseUrl = 'http://127.0.0.1:' + port;
});

after(async () => {
  server.close();
  await once(server, 'close');
});

test('库里没有指标事实时也给矩阵壳：十二行、四列、全部 stale', async () => {
  const res = await realFetch(baseUrl + '/api/operations/monthly');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { board: { rows: unknown[]; columns: string[]; month: string; stale: string[] } };
  assert.equal(body.board.rows.length, 12);
  assert.deepEqual(body.board.columns, ['数学组', '文科组', '理综组', '校区']);
  assert.match(body.board.month, /^\d{4}-\d{2}$/);
  assert.ok(body.board.stale.length > 0, '3S 没数据要说明缺什么');
});

test('/monthly?month= 参数乱写就当没传，退到最新一月', async () => {
  const res = await realFetch(baseUrl + '/api/operations/monthly?month=2026-13-99');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { board: { month: string } };
  assert.match(body.board.month, /^\d{4}-\d{2}$/);
});

test('churn 明细缺参数回 400 并说清要什么', async () => {
  const res = await realFetch(baseUrl + '/api/operations/monthly/churn?month=2026-12');
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error: string };
  assert.match(body.error, /month=YYYY-MM/);
});

test('churn 明细 key 只能是 finish/stop/active', async () => {
  const res = await realFetch(baseUrl + '/api/operations/monthly/churn?month=2026-12&key=cancel');
  assert.equal(res.status, 400);
});

test('churn 明细能返回空行而不是报错', async () => {
  const res = await realFetch(baseUrl + '/api/operations/monthly/churn?month=2026-12&key=finish');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { key: string; rows: unknown[] };
  assert.equal(body.key, 'finish');
  assert.deepEqual(body.rows, []);
});

test('同步接口在没授权 BI 时回 409，并给可操作提示', async () => {
  const res = await realFetch(baseUrl + '/api/operations/monthly/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ monthCount: 1 }),
  });
  assert.equal(res.status, 409);
  const body = (await res.json()) as { code?: string; error: string };
  assert.equal(body.code, 'auth_expired');
  assert.match(body.error, /BI 页面重新登录/);
});
