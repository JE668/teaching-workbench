import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import { getOpportunityWindows } from '../operations/opportunities.js';
import type { AuthenticatedRequest } from '../types/index.js';

const USER = 9301;
const NOW = new Date('2026-12-19T06:00:00Z');
const MONTH = '2026-12';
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
  const report = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by, status) VALUES (?, ?, ?, ?, 'committed')",
    )
    .run('经营窗口测试批次', 'window-test', MONTH, USER);
  const reportId = Number(report.lastInsertRowid);
  const subject = renewalDb.prepare(
    'INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject, remaining_hours, subject_renewed) VALUES (?, ?, ?, ?, ?, ?)',
  );
  subject.run(reportId, 'S-WINDOW-1', '测试甲', '数学', 8, 0);
  subject.run(reportId, 'S-WINDOW-2', '测试乙', '英语', 30, 1);

  // 上周（12-07~12-13）分母两名学生、两个科次；本周/下周只给测试甲排了数学 → A 只含测试乙英语 1 个科次。
  renewalDb
    .prepare(
      'INSERT INTO renewal_weekly_avg_week (owner_id, week_id, week_name, week_start, week_end, student_rows, subject_rows, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(USER, 2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', 2, 2, '2026-12-14T01:00:00Z');
  const avgRow = renewalDb.prepare(
    "INSERT INTO renewal_weekly_avg_row (owner_id, week_id, source, row_index, student_id, student_name, manager_name, payload) VALUES (?, 2026122, 'student', ?, ?, ?, ?, '{}')",
  );
  avgRow.run(USER, 1, 'S-WINDOW-1', '测试甲', '测试学管');
  avgRow.run(USER, 2, 'S-WINDOW-2', '测试乙', '测试学管');
  const subjectAvgRow = renewalDb.prepare(
    "INSERT INTO renewal_weekly_avg_row (owner_id, week_id, source, row_index, student_id, student_name, subject_name, manager_name, payload) VALUES (?, 2026122, 'subject', ?, ?, ?, ?, '测试学管', '{}')",
  );
  subjectAvgRow.run(USER, 3, 'S-WINDOW-1', '测试甲', '数学');
  subjectAvgRow.run(USER, 4, 'S-WINDOW-2', '测试乙', '英语');
  const planCourse = renewalDb.prepare(
    'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, subject, plan_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  planCourse.run(reportId, '2026-12-14', '2026-12-20', 'S-WINDOW-1', '测试甲', '数学', 2, '2026-12-19T02:00:00Z');
  planCourse.run(reportId, '2026-12-21', '2026-12-27', 'S-WINDOW-1', '测试甲', '数学', 2, '2026-12-19T02:00:00Z');

  // 3S 只造一块有分子分母：must 4 / uploaded 3 → 待补 1 项次；其余三块留待同步。
  const fact = renewalDb.prepare(
    "INSERT INTO renewal_metric_fact (owner_id, report_code, stat_month, metric_key, value, rows) VALUES (?, 'teaching.feedback', ?, ?, ?, 4)",
  );
  fact.run(USER, MONTH, 'uploadNum', 3);
  fact.run(USER, MONTH, 'mustUploadNum', 4);
  fact.run(USER, MONTH, 'uploadRate', 75);

  const stopEvent = renewalDb.prepare(
    'INSERT INTO renewal_active_stop_event (owner_id, stat_month, student_id, subject, status, biz_date) VALUES (?, ?, ?, ?, ?, ?)',
  );
  stopEvent.run(USER, MONTH, 'S-WINDOW-1', '数学', '本月新增停课', '2026-12-05');
  stopEvent.run(USER, MONTH, 'S-WINDOW-2', '英语', '停课激活', '2026-12-06');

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

test('经营窗口提醒：四个节点给出真实待办量、截止日和缺失状态', () => {
  const first = getOpportunityWindows(USER, NOW);
  assert.equal(first.today, '2026-12-19');
  assert.equal(first.month, MONTH);
  assert.deepEqual(
    first.hints.map((hint) => hint.key),
    ['weeklyPlan', 'renewTwelveHour', 'service3s', 'monthEnd'],
  );

  const weekly = first.hints[0];
  assert.equal(weekly.title, '单科周均调控');
  assert.equal(weekly.value, 1);
  assert.equal(weekly.unit, '个未排科次');
  assert.match(weekly.eyebrow, /周日 24:00 截止 · 还剩 1 天/);
  assert.match(
    weekly.summary,
    /上周单科周均分母 2 个科次：A 本周与下周都未排 1 个（1 人）；B 本周新排未在上周分母 0 个；C 连续两周低周均 待补数据；D 周均达标（良性对照）待补数据/,
  );
  assert.match(weekly.detail, /计划小时.*不是财务确认课消/);
  assert.equal(weekly.tone, 'urgent');
  assert.equal(weekly.view, 'weekly');
  assert.equal(weekly.actionLabel, '查看单科周均调控');

  const renew = first.hints[1];
  assert.equal(renew.value, 1);
  assert.match(renew.summary, /2 个科次中，1 个剩余 ≤12h；其中尚未回填续科 1 个（0h 0 个）/);
  assert.match(renew.summary, /已回填续科 1 条/);
  assert.equal(renew.to, '/renewal?view=window');

  const service = first.hints[2];
  assert.equal(service.value, 1);
  assert.match(service.eyebrow, /待补 1 项次/);
  assert.match(service.summary, /还有 1 项次待补/);
  assert.equal(service.view, 'service3s');

  const monthEnd = first.hints[3];
  assert.equal(monthEnd.value, 1);
  assert.match(monthEnd.eyebrow, /12-31 截止 · 还剩 12 天/);
  assert.match(monthEnd.summary, /新增停课 1 科次、停课激活 1 科次、新增结课 0 科次/);

  // 删掉批次以后，12h 提醒不再消失得无声无息：没有续科明细就不渲染那一条；
  // 周均没排课快照则明确给出「待同步」，不让 0 冒充已处理完。
  renewalDb
    .prepare('DELETE FROM renewal_report WHERE id = (SELECT MAX(id) FROM renewal_report WHERE uploaded_by = ?)')
    .run(USER);
  const second = getOpportunityWindows(USER, NOW);
  assert.equal(
    second.hints.some((hint) => hint.key === 'renewTwelveHour'),
    false,
  );
  const waiting = second.hints.find((hint) => hint.key === 'weeklyPlan')!;
  assert.equal(waiting.value, null);
  assert.equal(waiting.tone, 'muted');
  assert.match(waiting.summary, /排课快照还没有同步/);
});

test('经营窗口提醒路由：按登录账号返回提醒板', async () => {
  const res = await realFetch(baseUrl + '/api/operations/opportunity-windows');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { board: { today: string; month: string; hints: Array<{ key: string }> } };
  assert.match(body.board.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(body.board.month, /^\d{4}-\d{2}$/);
  assert.ok(body.board.hints.some((hint) => hint.key === 'weeklyPlan'));
});
