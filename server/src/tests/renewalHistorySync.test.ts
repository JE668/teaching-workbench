import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { clearBossSession, saveBossSessionFromCookieHeader } from '../renewal/bossClient.js';
import {
  BOSS_EARLIEST_STAT_MONTH,
  EARLIEST_STAT_MONTH,
  MAX_HISTORY_MONTHS,
  bossMonthsSinceEarliest,
  historyMatrix,
  historyMonths,
  monthsSinceEarliest,
  normalizeMonths,
  startHistorySync,
  getHistoryJob,
} from '../renewal/historySync.js';

/**
 * 历史回填守三件事：
 *  1. 月份轴算对：往前推 N 个月，跨年不出 2026-00 这种鬼月份；
 *  2. 已同步成功的月份跳过，别每点一次就把整年的行重洗一遍；
 *  3. 会话过期整批停 —— 401 之后继续打剩下的月份会直接撞风控。
 *
 * 这里不 mock 网络：没有会话时 runBiSync/runBossSync 就地返回 auth_expired、不外呼，
 * 正好就是「授权过期」这条路径的真实行为。
 */

initRenewalDb();

// 每个用例一个 owner，天然隔离，不靠清表；必须顺序递增，不能用标签长度 + 随机数，
// 否则偶发撞号会让后面的用例沿用前面的同步记录（CI 曾出现 auth_expired 变成 skipped）。
let nextOwner = 9000 + Math.floor(Math.random() * 100000);

function owner(_text: string): number {
  return nextOwner++;
}

function recordBi(userId: number, statMonth: string, status = 'succeeded'): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_bi_sync (report_id, uploaded_by, stat_month, status, message, subject_rows, student_rows) VALUES (NULL, ?, ?, ?, 'seed', 12, 20)",
    )
    .run(userId, statMonth, status);
}

function recordBoss(userId: number, statMonth: string, status = 'succeeded'): void {
  renewalDb
    .prepare(
      "INSERT INTO renewal_boss_sync (report_id, uploaded_by, stat_month, status, message, perf_rows, total_amount) VALUES (NULL, ?, ?, ?, 'seed', 8, 1000)",
    )
    .run(userId, statMonth, status);
}

test('月份轴：往前推 N 个月，跨年不出 13 月也不出 0 月', () => {
  assert.deepEqual(historyMonths(3, '2026-12'), ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(historyMonths(3, '2026-02'), ['2025-12', '2026-01', '2026-02']);
  assert.deepEqual(historyMonths(1, '2026-01'), ['2026-01']);
  // 超过上限就按上限截断，避免误传 999 打爆对方系统
  assert.equal(historyMonths(999, '2026-12').length, MAX_HISTORY_MONTHS);
});

test('补齐全部：从业绩最早的 2015-01 拉到当月，两边起点各算各的', () => {
  assert.equal(EARLIEST_STAT_MONTH, '2022-09');
  assert.equal(BOSS_EARLIEST_STAT_MONTH, '2015-01');
  const bi = monthsSinceEarliest('2026-12');
  assert.equal(bi[0], '2022-09');
  assert.equal(bi.length, 52);
  assert.deepEqual(monthsSinceEarliest('2022-08'), []);
  // 业绩要往前多拖 7 年多：2015-01 → 2026-12 = 144 个月
  const boss = bossMonthsSinceEarliest('2026-12');
  assert.equal(boss[0], '2015-01');
  assert.equal(boss[boss.length - 1], '2026-12');
  assert.equal(boss.length, 144);
  assert.ok(boss.length < MAX_HISTORY_MONTHS, '全量不能撞上限，否则最早那几年会被截掉');
});

test('同一个月先成功后失败，矩阵认成功那次：不要把有数据的月报成需授权', () => {
  const userId = owner('rank');
  recordBi(userId, '2026-11');
  recordBoss(userId, '2026-11');
  recordBoss(userId, '2026-11', 'auth_expired');
  const rows = historyMatrix(userId, 1, '2026-11');
  assert.equal(rows[0].boss?.status, 'succeeded');
  assert.equal(rows[0].boss?.rows, 8);
});

test('月份参数只收 YYYY-MM，乱七八糟的写法当没填', () => {
  assert.equal(normalizeMonths(['2026/11', '202611', '', null]), null);
  assert.deepEqual(normalizeMonths(['2026-11', '2026-10', '2026-11']), ['2026-10', '2026-11']);
  assert.equal(normalizeMonths('2026-11'), null);
});

test('矩阵按月份给最近一次 BI / Boss 结果，没同步过的月份是 null', () => {
  const userId = owner('matrix');
  recordBi(userId, '2026-11');
  recordBoss(userId, '2026-11');
  recordBi(userId, '2026-10', 'failed');
  const rows = historyMatrix(userId, 3, '2026-12');
  assert.deepEqual(
    rows.map((row) => row.statMonth),
    ['2026-10', '2026-11', '2026-12'],
  );
  assert.equal(rows[0].bi?.status, 'failed');
  assert.equal(rows[0].boss, null);
  assert.equal(rows[1].bi?.rows, 12);
  assert.equal(rows[1].boss?.rows, 8);
  assert.equal(rows[2].bi, null);
});

test('已同步成功的月份跳过，一个外呼都不发', async () => {
  const userId = owner('skip');
  for (const month of ['2026-10', '2026-11', '2026-12']) {
    recordBi(userId, month);
    recordBoss(userId, month);
  }
  const started = startHistorySync(userId, { months: ['2026-10', '2026-11'], wait: async () => {} });
  assert.equal(started.started, true);
  // 后台是异步跑的，等它收尾
  for (let i = 0; i < 50 && getHistoryJob(userId).running; i++) await new Promise((r) => setTimeout(r, 10));
  const job = getHistoryJob(userId);
  assert.equal(job.running, false);
  assert.equal(job.months.length, 2);
  assert.deepEqual(
    job.months.map((item) => item.bi.status),
    ['skipped', 'skipped'],
  );
  assert.deepEqual(
    job.months.map((item) => item.boss.status),
    ['skipped', 'skipped'],
  );
  assert.equal(job.aborted, false);
});

test('BI 授权过期就整批停下，后面的月份不再外呼', async () => {
  const userId = owner('auth');
  // 这个用例不留任何会话：runBiSync 会立刻回 auth_expired
  const started = startHistorySync(userId, { months: ['2026-11', '2026-12'], wait: async () => {} });
  assert.equal(started.started, true);
  for (let i = 0; i < 50 && getHistoryJob(userId).running; i++) await new Promise((r) => setTimeout(r, 10));
  const job = getHistoryJob(userId);
  assert.equal(job.running, false);
  assert.equal(job.aborted, true);
  assert.equal(job.months.length, 1, '过期之后不该再发第二个月的请求');
  assert.equal(job.months[0].bi.status, 'auth_expired');
  assert.equal(job.months[0].boss.status, 'skipped');
  assert.match(job.message, /授权过期/);
});

test('Boss 授权过期只停业绩，BI 明细照补，整批不算中止', async () => {
  const userId = owner('bossdown');
  // BI 已有明细 → 不外出；Boss 没有会话 → 第一个月就 auth_expired
  recordBi(userId, '2026-11');
  recordBi(userId, '2026-12');
  const started = startHistorySync(userId, { months: ['2026-11', '2026-12'], wait: async () => {} });
  assert.equal(started.started, true);
  for (let i = 0; i < 100 && getHistoryJob(userId).running; i++) await new Promise((r) => setTimeout(r, 10));
  const job = getHistoryJob(userId);
  assert.equal(job.running, false);
  assert.equal(job.aborted, false, 'Boss 挂了不该把整批标成中止');
  assert.equal(job.months.length, 2, '第二个月还要继续跑 BI 的账');
  assert.equal(job.months[0].boss.status, 'auth_expired');
  assert.equal(job.months[1].boss.status, 'skipped');
  assert.match(job.months[1].boss.message, /Boss 未授权/);
  assert.deepEqual(
    job.months.map((item) => item.bi.status),
    ['skipped', 'skipped'],
  );
});

test('早于 2022-09 的月份不查 BI：只补业绩，也不该被当成 BI 过期', async () => {
  const userId = owner('early');
  // 这几年 BI 里根本没有续科明细，硬查会返回 0 行还白等一轮；Boss 也没有会话
  const started = startHistorySync(userId, { months: ['2015-01', '2015-02'], wait: async () => {} });
  assert.equal(started.started, true);
  for (let i = 0; i < 100 && getHistoryJob(userId).running; i++) await new Promise((r) => setTimeout(r, 10));
  const job = getHistoryJob(userId);
  assert.equal(job.running, false);
  assert.equal(job.aborted, false, '早年的月份不该把整批标成中止');
  assert.deepEqual(
    job.months.map((item) => item.bi.status),
    ['skipped', 'skipped'],
  );
  assert.match(job.months[0].bi.message, /2022-09/);
  assert.equal(job.months[0].boss.status, 'auth_expired');
  assert.equal(job.months[1].boss.status, 'skipped');
});

test('Boss 确认该月无业绩时回填步骤记 empty，不记 failed', async () => {
  const userId = owner('bossempty');
  const realFetch = globalThis.fetch;
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, userId);
  (globalThis as any).fetch = async (url: string) => {
    const json = (payload: unknown) => ({ status: 200, text: async () => JSON.stringify(payload) });
    if (String(url).includes('pageDepositOnlyOrder')) return json({ resultCode: 0, data: { list: [], total: 0 } });
    return json({ resultCode: 0, records: 0, rows: [] });
  };
  try {
    const started = startHistorySync(userId, { months: ['2015-01'], wait: async () => {} });
    assert.equal(started.started, true);
    for (let i = 0; i < 100 && getHistoryJob(userId).running; i++) await new Promise((r) => setTimeout(r, 10));
    const job = getHistoryJob(userId);
    assert.equal(job.months[0].boss.status, 'empty');
    assert.match(job.months[0].boss.message, /没有签约业绩/);
    const matrix = historyMatrix(userId, 144, '2026-12').find((row) => row.statMonth === '2015-01');
    assert.equal(matrix?.boss?.status, 'empty');
  } finally {
    (globalThis as any).fetch = realFetch;
    clearBossSession(userId);
  }
});

test('回填在跑的时候不再启动第二批', async () => {
  const userId = owner('busy');
  const first = startHistorySync(userId, { months: ['2026-11', '2026-12'], wait: async () => {} });
  assert.equal(first.started, true);
  const second = startHistorySync(userId, { months: ['2026-12'], wait: async () => {} });
  assert.equal(second.started, false);
  assert.match(second.message, /已经在跑/);
  for (let i = 0; i < 50 && getHistoryJob(userId).running; i++) await new Promise((r) => setTimeout(r, 10));
});
