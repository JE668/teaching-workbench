import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { initDatabase } from '../config/database.js';
import { initRenewalDb } from '../renewal/db.js';
import teachingDataRoutes from '../routes/teachingData.js';
import { clearTeachingSession, readTeachingSession } from '../operations/teachingSync.js';

/**
 * 教学平台 token 只存一处。
 *
 * 用户的实际抱怨：在「教学数据提取」页用账号登录完，切到经营总览的 3S 又被要一次
 * access-token。原因是提取页的 token 只活在页面内存，而 3S 读 DATA_DIR 里的会话文件。
 * 这两条用例锁住修复：登录成功即落盘；提取请求没带 token 时用落盘那份补上。
 */

const app = express();
app.use(express.json());
app.use('/api/teaching-data', teachingDataRoutes);

let server: Server;
let baseUrl = '';
const realFetch = globalThis.fetch;
let seenFetchToken: string | null = null;

before(async () => {
  await initDatabase();
  initRenewalDb();
  clearTeachingSession();
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/login')) {
      return new Response(JSON.stringify({ token: 'login-token-abcdef' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/fetch')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { token?: string };
      seenFetchToken = body.token ?? '';
      return new Response(JSON.stringify({ fetchId: '', data: [], total: 0, warnings: [] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ rows: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务器没起来');
  baseUrl = 'http://127.0.0.1:' + address.port;
});

after(async () => {
  globalThis.fetch = realFetch;
  clearTeachingSession();
  server.close();
  await once(server, 'close');
});

test('数据提取页登录成功后，token 写进工作台共享会话（3S 不用再要一次）', async () => {
  clearTeachingSession();
  // 全局 fetch 已被换成上游桩，请求自己的测试服务器要显式用真 fetch（否则连桩都会被打中）
  const response = await realFetch(baseUrl + '/api/teaching-data/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: 'teacher', password: 'secret' }),
  });
  assert.equal(response.status, 200);
  const session = readTeachingSession();
  assert.equal(session?.token, 'login-token-abcdef', '登录成功却没记住 token');
});

test('提取请求没带 token 时用共享会话补，带了就顺手更新', async () => {
  const secret = process.env.JWT_SECRET || env.JWT_SECRET;
  const token = jwt.sign({ userId: 77 }, secret, { algorithm: 'HS256' });
  const response = await realFetch(baseUrl + '/api/teaching-data/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ modelType: 'feedback', startDate: '2026-12-01', endDate: '2026-12-31' }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(seenFetchToken, 'login-token-abcdef', '没带 token 时没复用共享会话');

  await realFetch(baseUrl + '/api/teaching-data/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ token: 'manual-token-123456', modelType: 'feedback' }),
  });
  assert.equal(readTeachingSession()?.token, 'manual-token-123456', '手动贴的 token 没更新共享会话');
});
