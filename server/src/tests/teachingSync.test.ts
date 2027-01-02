import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import type { AuthenticatedRequest } from '../types/index.js';
import {
  fetchTeachingRows,
  monthRange,
  schoolTermOf,
  teachingMonthFacts,
  teachingServiceBlocks,
  TEACHING_MODELS,
  clearTeachingSession,
  readTeachingSession,
  runTeachingSync,
} from '../operations/teachingSync.js';

/**
 * 教学平台 3S。
 *
 * 守四件事：
 *  1. 月份区间 / 学期换算（阶段评估按学期，别把 12 月当成第 2 学期）；
 *  2. 四块的分子分母各自怎么来（课堂反馈按课次、个辅方案按计划数、备课按状态词）；
 *  3. 同步失败要写进 renewal_metric_sync，页面能看出「为什么没有数」；
 *  4. 没 token 时 409，不是 500，也不是静默空表。
 */

function handle(model: string) {
  const hit = TEACHING_MODELS.find((item) => item.model === model);
  if (!hit) throw new Error('没有这个模型：' + model);
  return hit;
}

test('月份区间取到最后一天，2 月按平年 28 天', () => {
  assert.deepEqual(monthRange('2026-02'), { startDate: '2026-02-01', endDate: '2026-02-28' });
  assert.deepEqual(monthRange('2026-12'), { startDate: '2026-12-01', endDate: '2026-12-31' });
  assert.throws(() => monthRange('2026-13'), /1–12/);
});

test('学期：9 月到次年 1 月算第 1 学期', () => {
  assert.deepEqual(schoolTermOf('2026-12'), { schoolYear: '2026-2027', term: '1' });
  assert.deepEqual(schoolTermOf('2027-01'), { schoolYear: '2026-2027', term: '1' });
  assert.deepEqual(schoolTermOf('2026-03'), { schoolYear: '2025-2026', term: '2' });
});

test('课堂反馈：一行一节课，应上传 = 行数，已上传 = uploadNum 之和', () => {
  const rows = [
    { studentName: '甲', uploadNum: 1, stateName: '按时完成' },
    { studentName: '乙', uploadNum: 0, stateName: '未按时完成' },
    { studentName: '甲', uploadNum: 1, stateName: '按时完成' },
  ];
  const facts = teachingMonthFacts(handle('feedback'), rows);
  assert.equal(facts.must, 3);
  assert.equal(facts.uploaded, 2);
  assert.equal(facts.rows, 3);
  assert.equal(facts.students, 2);
  assert.equal(facts.rate, 2 / 3);
});

test('课前备课：按期次统计，「线上按时备课」算完成、「逾期未备课」不算', () => {
  const rows = [
    { prepareStateName: '线上按时备课' },
    { prepareStateName: '线上按时备课' },
    { prepareStateName: '逾期未备课' },
    { prepareStateName: '待备课' },
  ];
  const facts = teachingMonthFacts(handle('prepare'), rows);
  assert.equal(facts.must, 4);
  assert.equal(facts.uploaded, 2);
  assert.equal(facts.rate, 0.5);
});

test('个辅方案与阶段评估：分母取计划数 / 应考核数，不取行数', () => {
  const tutor = teachingMonthFacts(handle('tutorplan'), [
    { mustUploadNum: 2, uploadNum: 2 },
    { mustUploadNum: 1, uploadNum: 0 },
  ]);
  assert.equal(tutor.must, 3);
  assert.equal(tutor.uploaded, 2);
  const evaluate = teachingMonthFacts(handle('evaluate_analysis'), [{ mustUploadNum: 4, uploadNum: 1 }]);
  assert.equal(evaluate.must, 4);
  assert.equal(evaluate.uploaded, 1);
  assert.equal(evaluate.rate, 0.25);
  assert.equal(evaluate.rateKey, 'assessRate');
  assert.equal(evaluate.rateLabel, '考核率');
});

test('分母为 0 时不出率，宁可「待同步」也不印 0%', () => {
  const facts = teachingMonthFacts(handle('tutorplan'), []);
  assert.equal(facts.rate, null);
});

test('翻页：totalPage 少报 + 超出页重复最后一页，靠页签名停而不是照页数停', async () => {
  const mkRows = (start: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      studentName: '学生' + (start + index),
      uploadNum: 1,
      stateName: '按时完成',
    }));
  const pages = [mkRows(0, 200), mkRows(200, 50), mkRows(200, 50)];
  globalThis.fetch = (async (_input: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { baseCriteriaDto?: { pageNum?: number } };
    const pageNum = body.baseCriteriaDto?.pageNum ?? 1;
    const result = pages[pageNum - 1] ?? [];
    // totalPage 故意只报 1 页
    return new Response(JSON.stringify({ code: 200, data: { criteria: { totalPage: 1, result } } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  const rows = await fetchTeachingRows(handle('feedback'), '2026-11', 'test-token-123456');
  assert.equal(rows.length, 250);
  assert.equal(new Set(rows.map((row) => row.studentName)).size, 250);
});
const USER = 9201;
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
  renewalDb.prepare("DELETE FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'").run();
  renewalDb.prepare("DELETE FROM renewal_metric_sync WHERE report_code LIKE 'teaching.%'").run();
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务器没起来');
  baseUrl = 'http://127.0.0.1:' + address.port;
});

after(async () => {
  globalThis.fetch = realFetch;
  server.close();
  await once(server, 'close');
});

test('3S 同步：四块落库，率按百分比存，board 里能读到分子分母', async () => {
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    const rows = url.includes('prepare-leasons')
      ? [{ prepareStateName: '线上按时备课' }, { prepareStateName: '逾期未备课' }]
      : url.includes('tutorplan')
        ? [{ mustUploadNum: 2, uploadNum: 1 }]
        : url.includes('evaluateanalysis')
          ? [{ mustUploadNum: 4, uploadNum: 3 }]
          : [
              { uploadNum: 1, stateName: '按时完成' },
              { uploadNum: 0, stateName: '未按时完成' },
            ];
    return new Response(JSON.stringify({ code: 200, data: { criteria: { totalPage: 1, result: rows } } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  const result = await runTeachingSync('2026-12', 'test-token-123456');
  assert.equal(result.models.filter((item) => item.status === 'succeeded').length, 4);
  const blocks = teachingServiceBlocks('2026-12');
  const feedback = blocks.find((item) => item.code === 'teaching.feedback');
  assert.equal(feedback?.uploaded, 1);
  assert.equal(feedback?.must, 2);
  assert.equal(feedback?.rate, 50);
  const prepare = blocks.find((item) => item.code === 'teaching.prepare');
  assert.equal(prepare?.rate, 50);
});

test('教学平台当前月 0 行提示月初未出数，历史月 0 行不提示', async () => {
  const emptyFetch = (async () =>
    new Response(JSON.stringify({ code: 200, data: { criteria: { totalPage: 1, result: [] } } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
  const currentMonth = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7);

  globalThis.fetch = emptyFetch;
  await runTeachingSync(currentMonth, 'test-token-123456');
  const current = renewalDb
    .prepare("SELECT status, message FROM renewal_metric_sync WHERE report_code = 'teaching.feedback'")
    .get() as { status: string; message: string };
  assert.equal(current.status, 'empty');
  assert.match(current.message, /月初通常还没出数/);

  globalThis.fetch = emptyFetch;
  await runTeachingSync('2026-10', 'test-token-123456');
  const history = renewalDb
    .prepare("SELECT status, message FROM renewal_metric_sync WHERE report_code = 'teaching.feedback'")
    .get() as { status: string; message: string };
  assert.equal(history.status, 'empty');
  assert.doesNotMatch(history.message, /月初通常还没出数/);
});

test('教学平台回 10000010 时判成登录态失效，并把原因写进 sync 表', async () => {
  renewalDb.prepare("DELETE FROM renewal_metric_fact WHERE report_code LIKE 'teaching.%'").run();
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: 10000010, desc: '查询出错' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
  const result = await runTeachingSync('2026-10', 'stale-token-123456');
  assert.equal(result.models[0].status, 'auth_expired');
  const hit = renewalDb
    .prepare("SELECT status, message FROM renewal_metric_sync WHERE report_code = 'teaching.feedback'")
    .get() as { status: string; message: string };
  assert.equal(hit.status, 'auth_expired');
  assert.match(hit.message, /access-token/);
});

test('没有 token 时 409 说清要贴什么，不是 500', async () => {
  renewalDb.prepare("DELETE FROM renewal_metric_sync WHERE report_code LIKE 'teaching.%'").run();
  const saved = process.env.TEACHING_ACCESS_TOKEN;
  delete process.env.TEACHING_ACCESS_TOKEN;
  clearTeachingSession();
  assert.equal(readTeachingSession(), null, 'token 没清掉');
  // 上一个用例把 fetch 换成了桩，这里请求自己的测试服务器要还原
  globalThis.fetch = realFetch;
  const response = await fetch(baseUrl + '/api/operations/teaching/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ month: '2026-12' }),
  });
  if (saved !== undefined) process.env.TEACHING_ACCESS_TOKEN = saved;
  const body = (await response.json()) as { code?: string; error?: string };
  assert.equal(response.status, 409, JSON.stringify(body));
  assert.equal(body.code, 'auth_expired');
});
