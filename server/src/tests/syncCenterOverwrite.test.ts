import './setup.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  getSyncCenterStatus,
  getSyncRun,
  planSyncTasks,
  rollbackSyncRun,
  startSyncRun,
  waitForActiveSync,
  type SyncTaskExecutor,
} from '../operations/syncCenter.js';
import { settledWeekOf } from '../operations/weeklyRisk.js';

initRenewalDb();
const now = new Date('2026-12-19T12:00:00+08:00');

function cleanSyncCenter(): void {
  getSyncCenterStatus();
  const backups = renewalDb.prepare('SELECT backup_table FROM data_sync_backup').all() as Array<{
    backup_table: string;
  }>;
  for (const item of backups) renewalDb.exec('DROP TABLE IF EXISTS "' + item.backup_table.replace(/"/g, '""') + '"');
  renewalDb.exec(
    'DELETE FROM data_sync_backup; DELETE FROM data_sync_task; DELETE FROM data_sync_run; DELETE FROM renewal_subject_detail; DELETE FROM renewal_student_detail; DELETE FROM renewal_report; DELETE FROM renewal_weekly_group_metric; DELETE FROM renewal_weekly_avg_row; DELETE FROM renewal_weekly_avg_week;',
  );
}
function seedReport(userId: number, month: string, name: string): number {
  const info = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_size, stat_month, uploaded_by, uploaded_at, error_count, status) VALUES (?, 1, ?, ?, '2026-12-01T00:00:00.000Z', 0, 'committed')",
    )
    .run('sample.xlsx', month, userId);
  const id = Number(info.lastInsertRowid);
  renewalDb
    .prepare(
      "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject) VALUES (?, ?, ?, '数学')",
    )
    .run(id, 'OLD-ID', name);
  return id;
}

beforeEach(async () => {
  await waitForActiveSync();
  cleanSyncCenter();
});
afterEach(async () => {
  await waitForActiveSync();
  cleanSyncCenter();
});

test('覆盖模式必须显式确认，确认后可按月度、周度与实时快照展开完整计划', () => {
  assert.throws(() => planSyncTasks({ mode: 'overwrite' }, now), /必须先确认/);
  const plan = planSyncTasks({ mode: 'overwrite', confirmOverwrite: true, monthsBack: 2, weekCount: 2 }, now);
  assert.equal(plan.mode, 'overwrite');
  assert.deepEqual(plan.params.months, ['2026-12', '2026-11']);
  assert.equal(plan.tasks.filter((item) => item.category.cadence === '月度').length, 20);
  assert.equal(plan.tasks.filter((item) => item.category.cadence === '周度').length, 2);
  assert.equal(plan.tasks.filter((item) => item.category.cadence === '实时快照').length, 3);
  assert.throws(
    () => startSyncRun(7, { mode: 'overwrite', categories: ['renewal_rates'], months: ['2026-12'] }, { now }),
    /必须先确认/,
  );
  assert.equal(getSyncCenterStatus().runs.length, 0, '未确认时连任务都不应创建');
});

test('覆盖成功保留覆盖前分区；手动回滚恢复旧行、移除新行，其他月份不受影响', async () => {
  const reportId = seedReport(7, '2026-12', '旧学生');
  const otherReport = seedReport(7, '2026-11', '十一月学生');
  const otherUser = seedReport(8, '2026-12', '别人的学生');
  const replace: SyncTaskExecutor = async (task) => {
    renewalDb.prepare('DELETE FROM renewal_subject_detail WHERE report_id = ?').run(reportId);
    renewalDb
      .prepare(
        "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject) VALUES (?, 'NEW-ID', '新学生', '英语')",
      )
      .run(reportId);
    return { status: 'succeeded', rows: 1, message: '已重拉替换' };
  };
  const started = startSyncRun(
    7,
    { mode: 'overwrite', confirmOverwrite: true, categories: ['renewal_rates'], months: ['2026-12'] },
    { execute: replace, now },
  );
  await waitForActiveSync();
  let run = getSyncRun(started.id, 7)!;
  assert.equal(run.status, 'succeeded');
  assert.equal(run.backupStatus, 'ready');
  assert.ok(run.backupRows >= 2);
  assert.deepEqual(run.backupTables.map((item) => item.table).sort(), [
    'renewal_report',
    'renewal_student_detail',
    'renewal_subject_detail',
  ]);
  let rows = renewalDb
    .prepare('SELECT report_id, student_name FROM renewal_subject_detail ORDER BY report_id')
    .all() as Array<{ report_id: number; student_name: string }>;
  assert.ok(rows.some((row) => row.report_id === reportId && row.student_name === '新学生'));
  assert.ok(rows.some((row) => row.report_id === otherReport && row.student_name === '十一月学生'));
  assert.ok(rows.some((row) => row.report_id === otherUser && row.student_name === '别人的学生'));
  assert.throws(() => rollbackSyncRun(8, started.id), /只能回滚自己的/);
  run = rollbackSyncRun(7, started.id);
  assert.equal(run.backupStatus, 'restored');
  assert.ok(run.rolledBackAt);
  assert.match(run.message, /已回滚到覆盖前备份/);
  rows = renewalDb
    .prepare('SELECT report_id, student_name FROM renewal_subject_detail ORDER BY report_id')
    .all() as Array<{ report_id: number; student_name: string }>;
  assert.deepEqual(rows.map((row) => row.student_name).sort(), ['十一月学生', '别人的学生', '旧学生'].sort());
  assert.ok(rows.some((row) => row.report_id === reportId && row.student_name === '旧学生'));
  assert.equal(
    Number(
      (
        renewalDb.prepare('SELECT COUNT(*) AS n FROM data_sync_backup WHERE run_id = ?').get(started.id) as {
          n: number;
        }
      ).n,
    ),
    0,
  );
  assert.throws(() => rollbackSyncRun(7, started.id), /已经回滚过/);
});

test('覆盖任务失败或跳过时自动恢复该分区，旧数据原样保留且任务如实报错', async () => {
  const reportId = seedReport(7, '2026-12', '必须保留');
  let attempt = 0;
  const broken: SyncTaskExecutor = async () => {
    attempt += 1;
    renewalDb.prepare('DELETE FROM renewal_subject_detail WHERE report_id = ?').run(reportId);
    renewalDb
      .prepare(
        "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject) VALUES (?, 'HALF', '半截新数据', '数学')",
      )
      .run(reportId);
    return attempt === 1 ? { status: 'failed', message: 'BI 中途断开' } : { status: 'skipped', message: '来源为空' };
  };
  const started = startSyncRun(
    7,
    { mode: 'overwrite', confirmOverwrite: true, categories: ['renewal_rates'], months: ['2026-12'] },
    { execute: broken, now },
  );
  await waitForActiveSync();
  let run = getSyncRun(started.id, 7)!;
  let names = (
    renewalDb.prepare('SELECT student_name FROM renewal_subject_detail').all() as Array<{ student_name: string }>
  ).map((row) => row.student_name);
  assert.deepEqual(
    names,
    ['必须保留'],
    JSON.stringify({ run, backups: renewalDb.prepare('SELECT * FROM data_sync_backup').all() }),
  );
  assert.equal(run.status, 'failed');
  assert.match(run.tasks[0].message, /已自动恢复该分区覆盖前备份/, JSON.stringify(run.tasks[0]));
  assert.equal(run.backupStatus, 'none', '全部失败并自动恢复后不应再宣称有可回滚备份');
  const { retrySyncRun } = await import('../operations/syncCenter.js');
  retrySyncRun(7, started.id, { execute: broken });
  await waitForActiveSync();
  run = getSyncRun(started.id, 7)!;
  assert.equal(run.status, 'empty');
  assert.equal(run.tasks[0].attempts, 2);
  assert.match(run.tasks[0].message, /来源为空.*已自动恢复/);
  names = (
    renewalDb.prepare('SELECT student_name FROM renewal_subject_detail').all() as Array<{ student_name: string }>
  ).map((row) => row.student_name);
  assert.deepEqual(names, ['必须保留']);
});

test('非覆盖任务没有备份，也不能走回滚入口', async () => {
  const started = startSyncRun(
    7,
    { mode: 'refresh', categories: ['ops_cashflow'] },
    { execute: async () => ({ status: 'succeeded', rows: 1 }), now },
  );
  await waitForActiveSync();
  const run = getSyncRun(started.id, 7)!;
  assert.equal(run.backupStatus, 'none');
  assert.equal(run.backupRows, 0);
  assert.throws(() => rollbackSyncRun(7, started.id), /只有「全量重拉并覆盖」/);
});

test('周度覆盖按周备份科组归档：回滚恢复旧科组、撤销新科组，不碰另一周', async () => {
  const code = 'rptXhPersonSubjectGroupStudentAvgWeek';
  const seedArchive = (
    weekId: number,
    start: string,
    end: string,
    groupId: string,
    groupName: string,
    avg: number,
    ownerId = 7,
  ) => {
    renewalDb
      .prepare(
        `INSERT INTO renewal_weekly_group_metric
      (owner_id, report_code, week_id, week_name, week_start, week_end, subject_group_id, subject_group_name, rows, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(
        ownerId,
        code,
        weekId,
        start + ' ~ ' + end,
        start,
        end,
        groupId,
        groupName,
        JSON.stringify([{ subject_avg_count: avg }]),
      );
  };
  const targetWeek = settledWeekOf('2026-11-30').weekId;
  const otherWeek = settledWeekOf('2026-11-23').weekId;
  seedArchive(targetWeek, '2026-11-30', '2026-12-06', 'DAT0000000436', '数学组', 1.7);
  seedArchive(targetWeek, '2026-11-30', '2026-12-06', 'DAT0000000440', '理综组', 1.9);
  seedArchive(otherWeek, '2026-11-23', '2026-11-29', 'DAT0000000436', '数学组', 1.5);
  const replace: SyncTaskExecutor = async (task) => {
    assert.equal(task.period, '2026-11-30');
    renewalDb
      .prepare('DELETE FROM renewal_weekly_group_metric WHERE owner_id = 7 AND report_code = ? AND week_id = ?')
      .run(code, targetWeek);
    seedArchive(targetWeek, '2026-11-30', '2026-12-06', 'DAT0000000438', '文科组', 2.1);
    return { status: 'succeeded', rows: 1, message: '周度已重拉' };
  };
  const started = startSyncRun(
    7,
    { mode: 'overwrite', confirmOverwrite: true, categories: ['weekly_avg'], weekStarts: ['2026-11-30'] },
    { execute: replace, now },
  );
  await waitForActiveSync();
  const detail = () =>
    renewalDb
      .prepare(
        'SELECT week_id, subject_group_name, payload FROM renewal_weekly_group_metric ORDER BY week_id = ?, subject_group_name',
      )
      .all(targetWeek) as Array<{ week_id: number; subject_group_name: string; payload: string }>;
  let run = getSyncRun(started.id, 7)!;
  assert.equal(run.status, 'succeeded');
  assert.equal(run.backupStatus, 'ready');
  assert.ok(run.backupTables.some((item) => item.table === 'renewal_weekly_group_metric'));
  assert.deepEqual(
    detail().map((row) => row.subject_group_name),
    ['数学组', '文科组'],
    '重拉后目标周只有新科组，另一周原样保留',
  );
  run = rollbackSyncRun(7, started.id);
  assert.equal(run.backupStatus, 'restored');
  const restored = detail();
  assert.deepEqual(
    restored.map((row) => [row.week_id, row.subject_group_name]),
    [
      [otherWeek, '数学组'],
      [targetWeek, '数学组'],
      [targetWeek, '理综组'],
    ],
  );
  assert.equal(JSON.parse(restored[2].payload)[0].subject_avg_count, 1.9);
});

test('周度覆盖备份与回滚只作用于当前账号的归档，不计入其他账号同周数据', async () => {
  const code = 'rptXhPersonSubjectGroupStudentAvgWeek';
  const targetWeek = settledWeekOf('2026-11-30').weekId;
  const seed = (ownerId: number, groupName: string, avg: number) =>
    renewalDb
      .prepare(
        `INSERT INTO renewal_weekly_group_metric
    (owner_id, report_code, week_id, week_name, week_start, week_end, subject_group_id, subject_group_name, rows, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(
        ownerId,
        code,
        targetWeek,
        '2026-11-30 ~ 2026-12-06',
        '2026-11-30',
        '2026-12-06',
        'DAT0000000436',
        groupName,
        JSON.stringify([{ subject_avg_count: avg }]),
      );
  seed(7, '我的旧组', 1.7);
  seed(8, '他人组', 9.9);
  const replace: SyncTaskExecutor = async () => {
    renewalDb
      .prepare('DELETE FROM renewal_weekly_group_metric WHERE owner_id = 7 AND report_code = ? AND week_id = ?')
      .run(code, targetWeek);
    seed(7, '我的新组', 2.1);
    return { status: 'succeeded', rows: 1 };
  };
  const started = startSyncRun(
    7,
    { mode: 'overwrite', confirmOverwrite: true, categories: ['weekly_avg'], weekStarts: ['2026-11-30'] },
    { execute: replace, now },
  );
  await waitForActiveSync();
  const names = (ownerId: number) =>
    (
      renewalDb
        .prepare('SELECT subject_group_name FROM renewal_weekly_group_metric WHERE owner_id = ? AND week_id = ?')
        .all(ownerId, targetWeek) as Array<{ subject_group_name: string }>
    ).map((row) => row.subject_group_name);
  const run = getSyncRun(started.id, 7)!;
  assert.equal(run.status, 'succeeded');
  assert.equal(run.backupRows, 1, '周度备份只应包含当前账号自己的一行归档');
  assert.deepEqual(names(7), ['我的新组']);
  assert.deepEqual(names(8), ['他人组']);
  rollbackSyncRun(7, started.id);
  assert.deepEqual(names(7), ['我的旧组']);
  assert.deepEqual(names(8), ['他人组'], '回滚不能删除或改写其他账号同周的归档');
});
