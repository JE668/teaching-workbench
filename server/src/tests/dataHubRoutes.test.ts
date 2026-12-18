import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser } from './helpers.js';

before(async () => { await startServer(); });
after(async () => { await stopServer(); });

test('数据接入状态需要登录', async () => {
  const r = await req('GET', '/api/operations/data/status?month=2026-12');
  assert.equal(r.status, 401);
});

test('数据接入状态返回库况与三源，即使没有任务', async () => {
  const token = await createUser('data-hub-status');
  const r = await req('GET', '/api/operations/data/status?month=2026-12', { token });
  assert.equal(r.status, 200);
  const body = r.body as any;
  assert.ok(Array.isArray(body.inventory.items));
  assert.ok(body.inventory.items.length >= 8);
  assert.equal(typeof body.inventory.totalRows, 'number');
  assert.ok(body.sources === null || Array.isArray(body.sources.sources));
});

test('未知步骤直接 400，不会误跑成全部同步', async () => {
  const token = await createUser('data-hub-bad-step');
  const r = await req('POST', '/api/operations/data/sync', { token, body: { month: '2026-12', steps: ['nope'] } });
  assert.equal(r.status, 400);
  assert.match(String((r.body as any).error), /bi/);
});

test('只跑教学平台时，未登录应标 skipped 且其它步骤不动', async () => {
  const token = await createUser('data-hub-teaching');
  const started = await req('POST', '/api/operations/data/sync', {
    token,
    body: { month: '2026-12', months: 1, steps: ['teaching'], reason: '测试单步' },
  });
  assert.ok(started.status === 202 || started.status === 200);
  const body = started.body as any;
  assert.equal(body.job.steps.length, 6);
  assert.equal(body.job.steps.find((step: any) => step.key === 'bi').status, 'skipped');
  let job = body.job;
  for (let i = 0; i < 20 && job.status !== 'done'; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 50));
    const status = await req('GET', '/api/operations/data/status?month=2026-12', { token });
    job = (status.body as any).job;
  }
  assert.equal(job.status, 'done');
  const teaching = job.steps.find((step: any) => step.key === 'teaching');
  assert.equal(teaching.status, 'skipped');
  assert.match(teaching.message, /还没登录/);
});