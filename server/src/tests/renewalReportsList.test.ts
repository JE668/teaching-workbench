import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser } from './helpers.js';
let token = '';
before(async () => {
  await startServer();
  token = await createUser('reports-list');
});
after(async () => {
  await stopServer();
});
test('续费看板恢复读取批次列表，不再报接口不存在', async () => {
  const response = await req('GET', '/api/renewal/reports', { token });
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.reports));
});
