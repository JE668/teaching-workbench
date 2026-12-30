import './setup.js';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser, userIdOf } from './helpers.js';
import { renewalDb } from '../renewal/db.js';
import { saveSessionFromCookieHeader, clearSession } from '../renewal/biClient.js';
import { saveBossSessionFromCookieHeader, clearBossSession } from '../renewal/bossClient.js';
import { clearTeachingSession } from '../operations/teachingSync.js';
import { startHistorySync } from '../renewal/historySync.js';
import { startDataSync, getDataSyncJob } from '../operations/dataSync.js';

/**
 * 跨账号可见性回归：账号 B 既不能读到 A 的同步看板，也不能通过会话/任务状态
 * 看到 A 的连接状态或进度；B 的清除/启动操作不能影响 A。
 * 每个测试文件独立 DATA_DIR，主体用真实 HTTP 路由验证 req.userId 是否一路传到查询。
 */

let ownerToken = '';
let otherToken = '';
let ownerId = 0;
let otherId = 0;

before(async () => {
  await startServer();
  ownerToken = await createUser('isolation-owner');
  otherToken = await createUser('isolation-other');
  ownerId = userIdOf(ownerToken);
  otherId = userIdOf(otherToken);
  assert.notEqual(ownerId, otherId);
});

after(async () => {
  clearSession(ownerId);
  clearSession(otherId);
  clearBossSession(ownerId);
  clearBossSession(otherId);
  clearTeachingSession(ownerId);
  clearTeachingSession(otherId);
  await stopServer();
});

test('月度流失明细只回当前账号自己的停课事件', async () => {
  const secret = '仅账号甲可见的停课学生';
  renewalDb
    .prepare(
      "INSERT INTO renewal_active_stop_event (owner_id, stat_month, student_id, subject, product_type, status, biz_date, student_name) VALUES (?, '2026-12', 'ISO-STOP-1', '数学', '', '停课', '2026-12-05', ?)",
    )
    .run(ownerId, secret);
  const mine = await req('GET', '/api/operations/monthly/churn?month=2026-12&key=stop', { token: ownerToken });
  assert.equal(mine.status, 200);
  assert.ok(JSON.stringify(mine.body).includes(secret), '账号应能看到自己的明细（也验证路由把当前 userId 传进来了）');
  const others = await req('GET', '/api/operations/monthly/churn?month=2026-12&key=stop', { token: otherToken });
  assert.equal(others.status, 200);
  assert.equal(JSON.stringify(others.body).includes(secret), false, '别的账号不能看到这条明细');
  assert.deepEqual(others.body.rows, []);
});

test('经营指标看板只回当前账号自己的指标事实', async () => {
  const secretLabel = '仅账号甲可见的指标名';
  renewalDb
    .prepare(
      "INSERT INTO renewal_metric_fact (owner_id, report_code, stat_month, metric_key, metric_label, unit, value, rows) VALUES (?, 'teaching.feedback', '2026-12', 'isolationSecretMetric', ?, 'number', 4321, 7)",
    )
    .run(ownerId, secretLabel);
  const mine = await req('GET', '/api/operations/metrics?month=2026-12', { token: ownerToken });
  assert.equal(mine.status, 200);
  assert.ok(JSON.stringify(mine.body).includes(secretLabel));
  const others = await req('GET', '/api/operations/metrics?month=2026-12', { token: otherToken });
  assert.equal(others.status, 200);
  assert.equal(JSON.stringify(others.body).includes(secretLabel), false, '别的账号不能看到这条指标');
});

test('教学平台会话按账号隔离：B 看不到 A 的授权状态，B 清除也不会清掉 A', async () => {
  const saved = await req('POST', '/api/operations/teaching/session', {
    token: ownerToken,
    body: { token: 'teaching-token-only-owner' },
  });
  assert.equal(saved.status, 200);
  assert.equal((await req('GET', '/api/operations/teaching/session', { token: ownerToken })).body.saved, true);
  assert.equal((await req('GET', '/api/operations/teaching/session', { token: otherToken })).body.saved, false);
  assert.equal((await req('DELETE', '/api/operations/teaching/session', { token: otherToken })).status, 200);
  assert.equal((await req('GET', '/api/operations/teaching/session', { token: ownerToken })).body.saved, true);
});

test('BI 与 BOSS 会话按账号隔离，状态接口不串号', async () => {
  saveSessionFromCookieHeader('token=bi-session-only-owner', undefined, ownerId);
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=boss-session-only-owner', undefined, ownerId);
  const biMine = await req('GET', '/api/renewal/bi/status', { token: ownerToken });
  const biOther = await req('GET', '/api/renewal/bi/status', { token: otherToken });
  assert.equal(biMine.body.hasSession, true);
  assert.equal(biOther.body.hasSession, false);
  const bossMine = await req('GET', '/api/renewal/boss/status', { token: ownerToken });
  const bossOther = await req('GET', '/api/renewal/boss/status', { token: otherToken });
  assert.equal(bossMine.body.hasSession, true);
  assert.equal(bossOther.body.hasSession, false);
  assert.equal((await req('DELETE', '/api/renewal/bi/session', { token: otherToken })).status, 200);
  assert.equal((await req('DELETE', '/api/renewal/boss/session', { token: otherToken })).status, 200);
  assert.equal((await req('GET', '/api/renewal/bi/status', { token: ownerToken })).body.hasSession, true);
  assert.equal((await req('GET', '/api/renewal/boss/status', { token: ownerToken })).body.hasSession, true);
  clearSession(ownerId);
  clearBossSession(ownerId);
});

test('旧版数据接入任务按账号分别保存，B 看不到 A 的后台任务', async () => {
  assert.equal(getDataSyncJob(ownerId), null);
  const started = startDataSync(ownerId, { month: '2015-12', months: 1, steps: ['bi'] });
  assert.equal(started.started, true);
  const mine = await req('GET', '/api/operations/data/status?month=2015-12', { token: ownerToken });
  assert.equal(mine.status, 200);
  assert.ok(mine.body.job, 'A 应看到自己的任务（即便它已结束也要保留结果）');
  const others = await req('GET', '/api/operations/data/status?month=2015-12', { token: otherToken });
  assert.equal(others.status, 200);
  assert.equal(others.body.job, null, 'B 不能看到 A 的任务');
});

test('历史回填进度按账号隔离：A 正在回填时 B 看到的是空闲状态', async () => {
  // 没有会话时外呼立即返回 auth_expired；唯一可能的 wait 挂起，把 A 的任务留在 running 用于检查。
  const started = startHistorySync(ownerId, { months: ['2015-01'], wait: () => new Promise<void>(() => {}) });
  assert.equal(started.started, true);
  const mine = await req('GET', '/api/renewal/history/status?count=1', { token: ownerToken });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.job.running, true);
  const others = await req('GET', '/api/renewal/history/status?count=1', { token: otherToken });
  assert.equal(others.status, 200);
  assert.equal(others.body.job.running, false, 'B 不应看到 A 正在回填');
  assert.deepEqual(others.body.job.months, []);
});
