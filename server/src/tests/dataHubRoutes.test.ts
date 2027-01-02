import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser } from './helpers.js';

before(async () => {
  await startServer();
});
after(async () => {
  await stopServer();
});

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
  assert.ok(Array.isArray(body.syncCenter.categories));
  assert.equal(body.syncCenter.categories.length, 15);
  assert.ok(Array.isArray(body.syncCenter.runs));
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
    await new Promise((resolve) => setTimeout(resolve, 50));
    const status = await req('GET', '/api/operations/data/status?month=2026-12', { token });
    job = (status.body as any).job;
  }
  assert.equal(job.status, 'done');
  const teaching = job.steps.find((step: any) => step.key === 'teaching');
  assert.equal(teaching.status, 'skipped');
  assert.match(teaching.message, /还没登录/);
});

test('同步中心状态需要登录，并只返回本账号的任务', async () => {
  const anonymous = await req('GET', '/api/operations/sync-center/status');
  assert.equal(anonymous.status, 401);
  const token = await createUser('sync-center-status');
  const r = await req('GET', '/api/operations/sync-center/status?limit=3', { token });
  assert.equal(r.status, 200);
  const body = r.body as any;
  assert.ok(Array.isArray(body.categories));
  assert.equal(body.categories.length, 15);
  assert.ok(Array.isArray(body.runs));
  assert.equal(body.activeRunId, null);
});

test('履约地图需要登录并拒绝非法月份或观察日；新账号显式返回空地图', async () => {
  assert.equal((await req('GET', '/api/operations/fulfillment-map')).status, 401);
  const token = await createUser('fulfillment-map-route');
  assert.equal((await req('GET', '/api/operations/fulfillment-map?month=2026-13', { token })).status, 400);
  assert.equal(
    (await req('GET', '/api/operations/fulfillment-map?month=2026-12&asOf=2026-02-30', { token })).status,
    400,
  );
  const r = await req('GET', '/api/operations/fulfillment-map?month=2026-12', { token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { map: null, months: [] });
});

test('数据覆盖地图需要登录，返回按周期分组的只读摘要，不因空库报错', async () => {
  assert.equal((await req('GET', '/api/operations/coverage-map')).status, 401);
  const token = await createUser('coverage-map-route');
  const r = await req('GET', '/api/operations/coverage-map', { token });
  assert.equal(r.status, 200);
  const body = r.body as any;
  assert.match(body.asOf, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(
    body.sections.map((s: any) => [s.cadence, s.periods.length, s.items.length]),
    [
      ['month', 12, 12],
      ['week', 8, 3],
      ['day', 14, 4],
    ],
  );
  assert.equal(body.summary.calendarDatasets, 19);
  assert.equal(body.summary.snapshotDatasets, 4);
  assert.equal(body.summary.cellsCovered + body.summary.cellsMissing, 224);
  assert.equal(body.snapshots.length, 4);
});

test('口径对账中心需要登录、拒绝非法月份，空账号显式返回缺数据而不补零', async () => {
  assert.equal((await req('GET', '/api/operations/reconciliation-center')).status, 401);
  const token = await createUser('reconciliation-center-route');
  for (const month of ['2026-13', '2026-00', '2026-1', 'abc']) {
    const bad = await req('GET', '/api/operations/reconciliation-center?month=' + month, { token });
    assert.equal(bad.status, 400);
    assert.match(String((bad.body as any).error), /YYYY-MM/);
  }
  const r = await req('GET', '/api/operations/reconciliation-center?month=2026-12', { token });
  assert.equal(r.status, 200);
  const body = r.body as any;
  assert.equal(body.month, '2026-12');
  assert.deepEqual(
    body.checks.map((c: any) => c.key),
    ['cashflow_facts', 'consume_counts', 'teaching_detail_sum'],
  );
  assert.ok(body.checks.every((c: any) => c.status === 'incomplete'));
  assert.deepEqual(
    body.hours.sources.map((s: any) => s.key),
    ['personalized_month', 'teaching_actual', 'plan_full_weeks', 'attendance_charged'],
  );
  assert.ok(body.hours.sources.every((s: any) => s.value === null));
  assert.equal(body.hours.monthlyComparison.status, 'incomplete');
  assert.equal(body.hours.monthlyComparison.left, null);
  assert.equal(body.hours.monthlyComparison.right, null);
  assert.equal(body.hours.monthlyComparison.delta, null);
  assert.ok(body.months.includes('2026-12'));
});

test('同步中心拒绝非法范围且不会建出半个任务', async () => {
  const token = await createUser('sync-center-bad-range');
  const badMode = await req('POST', '/api/operations/sync-center/runs', { token, body: { mode: 'whatever' } });
  assert.equal(badMode.status, 400);
  assert.match(String((badMode.body as any).error), /同步模式/);
  const mixed = await req('POST', '/api/operations/sync-center/runs', {
    token,
    body: { mode: 'refresh', categories: ['renewal_rates'] },
  });
  assert.equal(mixed.status, 400);
  assert.match(String((mixed.body as any).error), /快照刷新只接受/);
  const missing = await req('GET', '/api/operations/sync-center/runs/999999', { token });
  assert.equal(missing.status, 404);
  const status = await req('GET', '/api/operations/sync-center/status', { token });
  assert.deepEqual((status.body as any).runs, []);
});
