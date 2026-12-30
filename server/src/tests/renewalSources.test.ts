import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser, userIdOf } from './helpers.js';
import { renewalDb } from '../renewal/db.js';
import { renewalSources } from '../renewal/sources.js';

/**
 * 三源状态条的契约：这个月的数分别来自 BI / BOSS / teaching，缺一块要能点名。
 * 只读库，所以这里直接写库造状态，不碰外呼。
 */

before(async () => {
  await startServer();
});
after(async () => {
  await stopServer();
});

function seedReport(userId: number, month: string): number {
  const result = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('BI ' + month, 'bi:' + month.replace('-', ''), month, userId);
  return Number(result.lastInsertRowid);
}

describe('三源状态', () => {
  test('未登录访问被拒', async () => {
    const r = await req('GET', '/api/renewal/sources?month=2026-12');
    assert.equal(r.status, 401);
  });

  test('月份格式不合法返回 400', async () => {
    const token = await createUser('sources-bad-month');
    const r = await req('GET', '/api/renewal/sources?month=2026-13', { token });
    assert.equal(r.status, 400);
    assert.match(String((r.body as any).error), /2026-12/);
  });

  test('三源齐 / 缺 teaching / 别的用户看不到', async () => {
    const token = await createUser('sources-owner');
    const userId = userIdOf(token);
    const reportId = seedReport(userId, '2026-12');
    renewalDb
      .prepare(
        "INSERT INTO renewal_bi_sync (report_id, uploaded_by, stat_month, status, message, subject_rows, student_rows) VALUES (?, ?, ?, 'succeeded', '', 364, 236)",
      )
      .run(reportId, userId, '2026-12');
    renewalDb
      .prepare(
        "INSERT INTO renewal_boss_sync (report_id, uploaded_by, stat_month, status, message, perf_rows, total_amount) VALUES (?, ?, ?, 'succeeded', '', 220, 3597234)",
      )
      .run(reportId, userId, '2026-12');

    const beforeTeaching = renewalSources(userId, '2026-12');
    assert.equal(beforeTeaching.reportId, reportId);
    assert.equal(beforeTeaching.sources.length, 3);
    assert.equal(beforeTeaching.sources[0].state, 'ok');
    assert.equal(beforeTeaching.sources[0].rows, 364);
    assert.match(beforeTeaching.sources[0].detail, /364 科次 \/ 236 名学生/);
    assert.equal(beforeTeaching.sources[1].state, 'ok');
    assert.match(beforeTeaching.sources[1].detail, /220 条/);
    assert.equal(beforeTeaching.sources[2].state, 'empty');
    assert.equal(beforeTeaching.complete, false);

    // 成功过之后又失败一次，状态仍算有数（否则用户会以为库里那批数没了）
    renewalDb
      .prepare(
        "INSERT INTO renewal_bi_sync (uploaded_by, stat_month, status, message) VALUES (?, '2026-12', 'auth_expired', 'BI 会话已过期')",
      )
      .run(userId);
    assert.equal(renewalSources(userId, '2026-12').sources[0].state, 'ok');
    assert.equal(renewalSources(userId, '2026-12').sources[0].rows, 364);

    renewalDb
      .prepare(
        "INSERT INTO renewal_metric_fact (owner_id, report_code, stat_month, metric_key, value, rows) VALUES (?, 'teaching.feedback', '2026-12', 'uploadRate', 66.6, 521)",
      )
      .run(userId);
    const complete = renewalSources(userId, '2026-12');
    assert.equal(complete.sources[2].state, 'ok');
    assert.equal(complete.sources[2].rows, 521);
    assert.match(complete.sources[2].detail, /1 块/);
    assert.equal(complete.complete, true);

    const otherToken = await createUser('sources-other');
    const other = await req('GET', '/api/renewal/sources?month=2026-12', { token: otherToken });
    assert.equal(other.status, 200);
    assert.equal((other.body as any).reportId, null);
    assert.equal((other.body as any).sources[0].state, 'empty');
  });

  test('自动同步没跑过但库里有 Excel 科次，也算出 localRows', async () => {
    const token = await createUser('sources-local-only');
    const userId = userIdOf(token);
    const reportId = seedReport(userId, '2026-12');
    renewalDb
      .prepare(
        'INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject, subject_renewed) VALUES (?, ?, ?, ?, 1)',
      )
      .run(reportId, 'S001', '张三', '数学');
    renewalDb
      .prepare(
        "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, student, total_amount) VALUES (?, ?, '2026-12', '李四', 500)",
      )
      .run(reportId, userId);

    const state = renewalSources(userId, '2026-12');
    // 自动同步表是空的，状态仍是 empty；但库里有的数必须报出来
    assert.equal(state.sources[0].state, 'empty');
    assert.equal(state.sources[0].rows, 0);
    assert.equal(state.sources[0].localRows, 1);
    assert.equal(state.sources[1].localRows, 1);
    assert.equal(state.complete, false);
  });

  test('BI 授权过期单独一档，不混成普通失败', async () => {
    const token = await createUser('sources-expired');
    const userId = userIdOf(token);
    renewalDb
      .prepare(
        "INSERT INTO renewal_bi_sync (uploaded_by, stat_month, status, message) VALUES (?, '2026-11', 'auth_expired', 'BI 会话已过期，需要重新授权')",
      )
      .run(userId);
    const state = renewalSources(userId, '2026-11');
    assert.equal(state.sources[0].state, 'auth');
    assert.match(state.sources[0].detail, /过期/);
    assert.equal(state.sources[0].hasSession, false);
  });
});
