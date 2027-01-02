import './setup.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  getSyncCenterStatus,
  getSyncFreshness,
  getSyncRun,
  monthlyMetricCodes,
  planSyncTasks,
  retrySyncRun,
  startSyncRun,
  waitForActiveSync,
  type SyncTaskExecutor,
} from '../operations/syncCenter.js';

initRenewalDb();
const now = new Date('2026-12-19T12:00:00+08:00'); // 周六：最近已结算周为 12-07 ~ 12-13

beforeEach(async () => {
  await waitForActiveSync();
  getSyncCenterStatus();
  renewalDb.exec('DELETE FROM data_sync_task; DELETE FROM data_sync_run;');
});
afterEach(async () => {
  await waitForActiveSync();
});

test('增量计划覆盖三类来源：本月 10 个类别 + 最近已结算周 + 4 个实时快照（含 BOSS 学生名单）', () => {
  const plan = planSyncTasks({ mode: 'incremental' }, now);
  assert.equal(plan.mode, 'incremental');
  assert.equal(plan.tasks.length, 15);
  const monthly = plan.tasks.filter((item) => item.category.cadence === '月度');
  assert.equal(monthly.length, 10);
  assert.ok(monthly.every((item) => item.period === '2026-12'));
  const weekly = plan.tasks.filter((item) => item.category.cadence === '周度');
  assert.deepEqual(
    weekly.map((item) => [item.category.key, item.period]),
    [['weekly_avg', '2026-12-07']],
  );
  const snapshots = plan.tasks.filter((item) => item.category.cadence === '实时快照');
  assert.deepEqual(
    snapshots.map((item) => item.category.key),
    ['ops_cashflow', 'ops_capacity', 'plan_snapshot', 'boss_students'],
  );
  assert.ok(plan.tasks.some((item) => item.category.source === 'BI'));
  assert.ok(plan.tasks.some((item) => item.category.source === 'BOSS'));
  assert.ok(plan.tasks.some((item) => item.category.source === '教学平台'));
});

test('新鲜度巡检按当前周期识别缺失、失败与成功，只看当前账号自己的同步记录', async () => {
  const empty = getSyncFreshness(7, now);
  assert.equal(empty.items.length, 15);
  assert.equal(empty.counts.missing, 15);
  assert.equal(empty.missingCategories.length, 15);
  const refresh = startSyncRun(
    7,
    { mode: 'refresh' },
    { execute: async () => ({ status: 'succeeded', rows: 5 }), now },
  );
  await waitForActiveSync();
  const partial = getSyncFreshness(7, now);
  assert.equal(partial.counts.ok, 4);
  assert.equal(partial.counts.missing, 11);
  assert.equal(partial.items.find((item) => item.category === 'weekly_avg')?.state, 'missing');
  assert.equal(partial.items.find((item) => item.category === 'ops_cashflow')?.lastRunId, refresh.id);
  assert.equal(getSyncFreshness(8, now).counts.ok, 0, '别人的成功任务不能当作当前账号已同步');
  startSyncRun(
    7,
    { mode: 'incremental', categories: ['weekly_avg'] },
    { execute: async () => ({ status: 'failed', message: '会话过期' }), now },
  );
  await waitForActiveSync();
  const failed = getSyncFreshness(7, now);
  assert.equal(failed.items.find((item) => item.category === 'weekly_avg')?.state, 'failed');
  assert.equal(failed.items.find((item) => item.category === 'weekly_avg')?.message, '会话过期');
  assert.equal(getSyncCenterStatus(5, 7).freshness.counts.failed >= 0, true);
});

test('本周期没有同步记录但本地已有历史数据时，巡检提示历史数据而不是「尚未执行」', () => {
  const userId = 11;
  renewalDb
    .prepare(
      "INSERT OR REPLACE INTO renewal_ops_cashflow_month (owner_id, stat_month, new_amount, renewal_amount, total_amount, target_amount, fetched_at) VALUES (?, '2026-11', 100, 0, 100, 0, '2026-12-01T00:00:00.000Z')",
    )
    .run(userId);
  try {
    const freshness = getSyncFreshness(userId, now);
    const item = freshness.items.find((row) => row.category === 'ops_cashflow');
    assert.ok(item);
    assert.equal(item.state, 'missing');
    assert.equal(item.localRows, 1);
    assert.match(item.message, /历史同步已有数据（1 行/);
  } finally {
    renewalDb.prepare('DELETE FROM renewal_ops_cashflow_month WHERE owner_id = ?').run(userId);
  }
});

test('历史回填按 月 × 类别 与 周 × 类别 展开，不含实时快照', () => {
  const plan = planSyncTasks({ mode: 'backfill', monthsBack: 3, weekCount: 2 }, now);
  assert.deepEqual(plan.params.months, ['2026-12', '2026-11', '2026-10']);
  assert.deepEqual(plan.params.weekStarts, ['2026-12-07', '2026-11-30']);
  assert.equal(plan.tasks.filter((item) => item.category.cadence === '月度').length, 30);
  assert.equal(plan.tasks.filter((item) => item.category.cadence === '周度').length, 2);
  assert.equal(plan.tasks.filter((item) => item.category.cadence === '实时快照').length, 0);
  assert.throws(() => planSyncTasks({ mode: 'backfill', categories: ['ops_capacity'] }, now), /历史回填只接受/);
  assert.throws(() => planSyncTasks({ mode: 'refresh', categories: ['renewal_rates'] }, now), /快照刷新只接受/);
  assert.throws(
    () => planSyncTasks({ mode: 'refresh', categories: ['ops_capacity', 'renewal_rates'] }, now),
    /不能混入/,
  );
  const refresh = planSyncTasks({ mode: 'refresh' }, now);
  assert.deepEqual(
    refresh.tasks.map((item) => item.category.key),
    ['ops_cashflow', 'ops_capacity', 'plan_snapshot', 'boss_students'],
  );
});

test('周期范围校验：月份格式、回填上限、周必须周一起且已结算', () => {
  assert.throws(() => planSyncTasks({ mode: 'backfill', months: ['2026-13'] }, now), /月份格式/);
  assert.throws(() => planSyncTasks({ mode: 'backfill', monthsBack: 601 }, now), /1–600/);
  assert.throws(() => planSyncTasks({ mode: 'backfill', weekCount: 1041 }, now), /1–1040/);
  assert.throws(
    () => planSyncTasks({ mode: 'backfill', months: ['2027-01'], categories: ['renewal_rates'] }, now),
    /不能晚于当前月/,
  );
  assert.throws(() => planSyncTasks({ mode: 'backfill', weekStarts: ['2026-12-08'] }, now), /必须是周一/);
  assert.throws(() => planSyncTasks({ mode: 'backfill', weekStarts: ['2026-12-14'] }, now), /还没结算完/);
  assert.throws(() => planSyncTasks({ mode: 'backfill', categories: ['unknown'] }, now), /未知同步类别/);
  assert.throws(() => planSyncTasks({ mode: 'whatever' as never }, now), /同步模式/);
});

test('每一步独立报告结果；失败后只重试失败/跳过项，已成功项不重跑', async () => {
  let calls: string[] = [];
  let attempt = 0;
  const flaky: SyncTaskExecutor = async (task) => {
    calls.push(task.category + '@' + task.period + '#' + attempt);
    if (task.category === 'ops_capacity') return { status: 'failed', message: 'BI 超时' };
    if (task.category === 'ops_cashflow') return { status: 'skipped', message: '尚未登录' };
    return { status: 'succeeded', rows: 12, message: 'ok', checkpoint: { category: task.category, checked: true } };
  };
  const started = startSyncRun(7, { mode: 'refresh' }, { execute: flaky, now });
  assert.equal(started.status, 'running');
  await waitForActiveSync();
  let run = getSyncRun(started.id, 7)!;
  assert.equal(run.status, 'partial');
  assert.deepEqual(run.counts, { total: 4, succeeded: 2, failed: 1, skipped: 1, pending: 0, running: 0 });
  assert.deepEqual(
    run.tasks.map((t) => [t.category, t.status, t.rows, t.attempts]),
    [
      ['ops_cashflow', 'skipped', 0, 1],
      ['ops_capacity', 'failed', 0, 1],
      ['plan_snapshot', 'succeeded', 12, 1],
      ['boss_students', 'succeeded', 12, 1],
    ],
  );
  assert.deepEqual(run.tasks[2].checkpoint, { category: 'plan_snapshot', checked: true });
  const firstRound = calls.map((item) => item.split('#')[0]);
  calls = [];
  attempt = 1;
  const retried = retrySyncRun(7, started.id, {
    execute: async (task) => {
      calls.push(task.category + '@' + task.period + '#' + attempt);
      return { status: 'succeeded', rows: 5, message: '第二次成功' };
    },
  });
  assert.equal(retried.status, 'running');
  await waitForActiveSync();
  run = getSyncRun(started.id, 7)!;
  assert.equal(run.status, 'partial');
  assert.deepEqual(run.counts, { total: 4, succeeded: 3, failed: 0, skipped: 1, pending: 0, running: 0 });
  assert.deepEqual(calls, ['ops_capacity@latest#1']);
  assert.ok(firstRound.includes('plan_snapshot@latest'));
  assert.ok(!firstRound.some((item) => item.startsWith('plan_snapshot@latest#1')) || firstRound.length === 3);
  assert.deepEqual(
    run.tasks.map((t) => [t.category, t.attempts, t.rows]),
    [
      ['ops_cashflow', 1, 0],
      ['ops_capacity', 2, 5],
      ['plan_snapshot', 1, 12],
      ['boss_students', 1, 12],
    ],
  );
});

test('上次进程中断：running 项恢复为待继续，已完成与待继续项从断点接着跑', async () => {
  const first: SyncTaskExecutor = async (task) => {
    if (task.category === 'ops_cashflow') return { status: 'succeeded', rows: 3, message: '已落库' };
    if (task.category === 'ops_capacity') return { status: 'succeeded', rows: 4, message: '已落库' };
    return { status: 'succeeded', rows: 1, message: '已落库' };
  };
  const started = startSyncRun(7, { mode: 'refresh' }, { execute: first, now });
  await waitForActiveSync();
  // 模拟进程在第二项执行中突然退出：数据库里第一项成功、第二项 running、第三项还没开始
  renewalDb.prepare('UPDATE data_sync_run SET status = ?, finished_at = NULL WHERE id = ?').run('running', started.id);
  // 心跳已经超过阈值，说明持有它的进程不在了
  renewalDb
    .prepare('UPDATE data_sync_run SET updated_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 10 * 60_000).toISOString(), started.id);
  renewalDb
    .prepare('UPDATE data_sync_task SET status = ?, finished_at = NULL WHERE run_id = ? AND seq = 2')
    .run('running', started.id);
  renewalDb
    .prepare('UPDATE data_sync_task SET status = ?, finished_at = NULL WHERE run_id = ? AND seq = 3')
    .run('pending', started.id);
  const status = getSyncCenterStatus();
  const interrupted = status.runs.find((item) => item.id === started.id)!;
  assert.equal(interrupted.status, 'interrupted');
  assert.deepEqual(
    interrupted.tasks.map((t) => t.status),
    ['succeeded', 'pending', 'pending', 'succeeded'],
  );
  assert.equal(interrupted.tasks[1].message, '上次同步中断，等待继续');
  const calls: string[] = [];
  retrySyncRun(7, started.id, {
    execute: async (task) => {
      calls.push(task.category);
      return { status: 'succeeded', rows: 2, message: '续跑成功' };
    },
  });
  await waitForActiveSync();
  assert.deepEqual(calls, ['ops_capacity', 'plan_snapshot']);
  const done = getSyncRun(started.id)!;
  assert.equal(done.status, 'succeeded');
  assert.deepEqual(
    done.tasks.map((t) => [t.category, t.attempts, t.rows]),
    [
      ['ops_cashflow', 1, 3],
      ['ops_capacity', 2, 2],
      ['plan_snapshot', 2, 2],
      ['boss_students', 1, 1],
    ],
  );
});

test('心跳未超时的 running 任务不会被误回收', async () => {
  const started = startSyncRun(
    7,
    { mode: 'refresh', categories: ['ops_cashflow'] },
    {
      execute: async () => ({ status: 'succeeded', rows: 1 }),
      now,
    },
  );
  await waitForActiveSync();
  renewalDb
    .prepare('UPDATE data_sync_run SET status = ?, finished_at = NULL, updated_at = ? WHERE id = ?')
    .run('running', new Date().toISOString(), started.id);
  renewalDb
    .prepare("UPDATE data_sync_task SET status = 'running', finished_at = NULL WHERE run_id = ?")
    .run(started.id);
  const stillRunning = getSyncRun(started.id)!;
  assert.equal(stillRunning.status, 'running');
  assert.equal(stillRunning.tasks[0].status, 'running');
});

test('活跃任务未结束时拒绝并发启动与并发重试；不能操作别人的任务', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = startSyncRun(
    7,
    { mode: 'refresh', categories: ['ops_cashflow'] },
    {
      execute: async () => {
        await gate;
        return { status: 'succeeded', rows: 1 };
      },
      now,
    },
  );
  assert.throws(() => startSyncRun(7, { mode: 'refresh' }, { now }), /已有同步任务在运行/);
  assert.equal(getSyncCenterStatus(5, 8).activeRunId, null, '别人的任务不应让当前用户的页面一直显示运行中');
  assert.throws(() => retrySyncRun(7, started.id), /已有同步任务在运行/);
  release();
  await waitForActiveSync();
  assert.throws(() => retrySyncRun(8, started.id), /只能继续自己的同步任务/);
  assert.equal(getSyncRun(started.id, 8), null);
  assert.throws(() => retrySyncRun(7, started.id), /没有失败、跳过或待继续/);
});

test('进程死在最后一项已落库、run 还没写终态的窗口：读取时补写成功终态，不会永远转圈', async () => {
  const started = startSyncRun(
    7,
    { mode: 'refresh', categories: ['ops_cashflow', 'ops_capacity'] },
    {
      execute: async () => ({ status: 'succeeded', rows: 2, message: '已落库' }),
      now,
    },
  );
  await waitForActiveSync();
  renewalDb.prepare('UPDATE data_sync_run SET status = ?, finished_at = NULL WHERE id = ?').run('running', started.id);
  renewalDb
    .prepare('UPDATE data_sync_run SET updated_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 10 * 60_000).toISOString(), started.id);
  const recovered = getSyncRun(started.id)!;
  assert.equal(recovered.status, 'succeeded');
  assert.ok(recovered.finishedAt);
  assert.equal(recovered.counts.succeeded, 2);
  assert.match(recovered.message, /成功 2/);
});

test('进程死在任务刚建立、尚未开始任何一项时：标为已中断，重试从第一项开始', async () => {
  const started = startSyncRun(
    7,
    { mode: 'refresh', categories: ['ops_cashflow'] },
    {
      execute: async () => ({ status: 'succeeded', rows: 1 }),
      now,
    },
  );
  await waitForActiveSync();
  renewalDb.prepare('UPDATE data_sync_run SET status = ?, finished_at = NULL WHERE id = ?').run('running', started.id);
  renewalDb
    .prepare('UPDATE data_sync_run SET updated_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 10 * 60_000).toISOString(), started.id);
  renewalDb
    .prepare('UPDATE data_sync_task SET status = ?, attempts = 0, finished_at = NULL WHERE run_id = ?')
    .run('pending', started.id);
  const interrupted = getSyncCenterStatus().runs.find((item) => item.id === started.id)!;
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(interrupted.tasks[0].status, 'pending');
  let calls = 0;
  retrySyncRun(7, started.id, {
    execute: async () => {
      calls += 1;
      return { status: 'succeeded', rows: 5 };
    },
  });
  await waitForActiveSync();
  const done = getSyncRun(started.id)!;
  assert.equal(calls, 1);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.tasks[0].attempts, 1);
});

test('任意起止范围覆盖跨年历史；重复输入的月份和周只生成一项任务', () => {
  const plan = planSyncTasks(
    {
      mode: 'backfill',
      categories: ['renewal_rates', 'weekly_avg'],
      monthsBack: 134,
      weekStarts: ['2026-12-07', '2026-11-30', '2026-12-07'],
    },
    now,
  );
  assert.equal(plan.tasks.filter((item) => item.category.key === 'renewal_rates').length, 134);
  assert.equal(plan.tasks.filter((item) => item.category.key === 'weekly_avg').length, 2);
  assert.equal(new Set(plan.tasks.map((item) => item.category.key + '|' + item.period)).size, plan.tasks.length);
  const explicit = planSyncTasks(
    {
      mode: 'backfill',
      categories: ['renewal_rates', 'weekly_avg'],
      months: ['2024-02', '2024-01', '2024-02'],
      weekStarts: ['2026-11-30', '2026-12-07', '2026-12-07'],
    },
    now,
  );
  assert.deepEqual(explicit.params.months, ['2024-02', '2024-01']);
  assert.deepEqual(explicit.params.weekStarts, ['2026-12-07', '2026-11-30']);
  assert.equal(explicit.tasks.length, 4);
});

test('月报、月矩阵和周报各管各的报表：跨类别不重抓、不重写', () => {
  const codes = monthlyMetricCodes();
  for (const owned of [
    'rptXhPersonSubjectGroupSubjectAvgWeek',
    'rptXhPersonSubjectGroupStudentAvgWeek',
    'subjectGroupSaturationMon',
    'subjectGroupRenewFinishMon',
    'subjectGroupActiveStopMon',
    'rptXhPersonConsumeSubjectMon',
    'rptXhIncomeCampusMon',
  ]) {
    assert.equal(codes.includes(owned), false, owned + ' 应归月矩阵或周均类别');
  }
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.length > 0);
});
