import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import { saveSessionFromCookieHeader } from '../renewal/biClient.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * GET /api/operations/plan 与 POST /plan/sync 的对外行为。
 *
 * 这里守的是三件事：
 *  1. 没同步过排课时 hasSnapshot=false，前端才能提示「去同步」而不是「0 人 0 课时」；
 *  2. BI 会话过期（401）要回 409 而不是 401——前端全局拦截器见 401 会清掉工作台登录态；
 *  3. 同步失败不能把已经拉下来的排课冲掉，看板还得能读上一版。
 */

const PLAN_USER = 641;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = PLAN_USER;
  next();
});
app.use('/api/operations', operationsRoutes);

let server: Server;
let baseUrl = '';
const realFetch = globalThis.fetch;
let mode: 'ok' | 'auth';

function planReport(name: string): number {
  const inserted = renewalDb.prepare(`
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-07 09:00:00')
  `).run(name, PLAN_USER);
  return Number(inserted.lastInsertRowid);
}

before(async () => {
  initRenewalDb();
  saveSessionFromCookieHeader('sessionac-prd=stub; session_ac_ex_prd=stub');
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseUrl = 'http://127.0.0.1:' + String(address.port);
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise<void>((resolve, reject) => { server.close(error => (error ? reject(error) : resolve())); });
});

beforeEach(() => {
  mode = 'ok';
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const target = String(input);
    if (target.startsWith(baseUrl)) return realFetch(input, init);
    if (mode === 'auth') {
      return new Response(JSON.stringify({ errorCode: 2, msg: 'Authorization Failed' }), {
        status: 401, headers: { 'content-type': 'application/json' },
      });
    }
    // select.dt 是数组（BI 要求 ['20261207$$20261213'] 这种形式）；课时那条报表走 sum_month，没有 dt
    const body = JSON.parse(String(init?.body ?? '{}')) as { select?: { dt?: unknown[]; sum_month?: unknown[] } };
    const dt = String(body.select?.dt?.[0] ?? '');
    if (!dt && body.select?.sum_month) {
      const rows = [
        { student_id: 'A', student_name: '王建颖', subject_name: '数学', subject_status: '在读', begin_remain_quantity: 0, consume_product_type_name: '1对1' },
        { student_id: 'B', student_name: '陈思源', subject_name: '英语', subject_status: '在读', begin_remain_quantity: 3, consume_product_type_name: '1对1' },
        { student_id: 'C', student_name: '唐语芊', subject_name: '物理', subject_status: '在读', begin_remain_quantity: 40, consume_product_type_name: '1对多' },
      ];
      return new Response(JSON.stringify({ msg: 'success', data: rows, total: rows.length }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    const rows = dt.startsWith('20261130')
      ? [{ student_id: 'A', student_name: '王建颖', grade_name: '初二', study_manager_name: '郑淼林', plan_subject_name: '数学', product_type_name: '1对1', ooo_student_status_name: '在读', plan_course_num: 2, plan_hours: 4 }]
      : dt.startsWith('20261207')
        ? [{ student_id: 'B', student_name: '陈思源', grade_name: '初三', study_manager_name: '林家琪', plan_subject_name: '英语', product_type_name: '1对1', ooo_student_status_name: '在读', plan_course_num: 1, plan_hours: 2 }]
        : [{ student_id: 'C', student_name: '唐语芊', grade_name: '高二', study_manager_name: '何欣渝', plan_subject_name: '物理', product_type_name: '1对多', otm_student_status_name: '在读', plan_course_num: 1, plan_hours: 1.5 }];
    return new Response(JSON.stringify({ msg: 'success', data: rows, total: rows.length }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };
});

test('GET /plan：没同步过时 hasSnapshot=false，前端据此提示去同步', async () => {
  const reportId = planReport('排课接口-空.xlsx');
  const res = await fetch(baseUrl + '/api/operations/plan?reportId=' + reportId);
  assert.equal(res.status, 200);
  const body = await res.json() as any;
  assert.equal(body.hasSnapshot, false);
  assert.equal(body.plan.summary.students, 0);
  assert.equal(body.plan.fetchedAt, null);
});

test('POST /plan/sync 拉三周落库，再 GET 就能读到本周排课与结课预警', async () => {
  const reportId = planReport('排课接口-同步.xlsx');
  renewalDb.prepare(`
    INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject, remaining_hours, last_month_subject_status, source_row)
    VALUES (?, 'B', '陈思源', '英语', 2, '在读', 2)
  `).run(reportId);

  const sync = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reportId }),
  });
  const syncText = await sync.text();
  assert.equal(sync.status, 200, syncText);
  const result = JSON.parse(syncText) as any;
  assert.equal(result.status, 'succeeded');
  const thisWindow = result.windows.find((w: any) => w.key === 'this');
  assert.equal(thisWindow.rows, 1, '本周一行落库');

  const res = await fetch(baseUrl + '/api/operations/plan?reportId=' + reportId);
  const body = await res.json() as any;
  assert.equal(body.hasSnapshot, true);
  assert.ok(body.plan.thisWeek.start <= body.plan.thisWeek.end);
  assert.equal(typeof body.plan.summary.students, 'number');
  assert.ok(Array.isArray(body.plan.gap) && Array.isArray(body.plan.finish));
  assert.equal(body.plan.remaining.source, 'bi', '同一趟同步就把 BI 本月课时一起拉回来了');
  assert.equal(body.plan.remaining.subjects, 3);
  assert.equal(result.remainingRows, 3);
});

test('同步时 BI 课时返回 0 行，沿用上次的课时不把断档全打回「未知」', async () => {
  const reportId = planReport('排课接口-课时空.xlsx');
  await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reportId }),
  });
  const before = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_plan_remaining WHERE report_id = ?').get(reportId) as { n: number };
  assert.ok(before.n > 0);

  // 第二次：排课照旧，但课时那条报表返回空
  const planFetch = (globalThis as any).fetch;
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const target = String(input);
    if (target.startsWith(baseUrl)) return planFetch(input, init);
    const body = JSON.parse(String(init?.body ?? '{}')) as { select?: { dt?: unknown[]; sum_month?: unknown[] } };
    if (!body.select?.dt && body.select?.sum_month) {
      return new Response(JSON.stringify({ msg: 'success', data: [], total: 0 }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return planFetch(input, init);
  };
  const again = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reportId }),
  });
  assert.equal(again.status, 200);
  const after = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_plan_remaining WHERE report_id = ?').get(reportId) as { n: number };
  assert.equal(after.n, before.n, '0 行不能把上次的课时删空');
  const board = await (await fetch(baseUrl + '/api/operations/plan?reportId=' + reportId)).json() as any;
  assert.equal(board.plan.remaining.source, 'bi');
  (globalThis as any).fetch = planFetch;
});

test('BI 会话过期回 409 而不是 401，避免前端把工作台登录态一起清掉', async () => {
  const reportId = planReport('排课接口-过期.xlsx');
  mode = 'auth';
  const res = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reportId }),
  });
  assert.equal(res.status, 409);
  const body = await res.json() as any;
  assert.equal(body.code, 'auth_expired');
  assert.match(body.message, /登录|授权|会话/);
});

test('同步失败不冲掉上一版排课，看板继续能读', async () => {
  const reportId = planReport('排课接口-保留.xlsx');
  const first = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reportId }),
  });
  assert.equal(first.status, 200);
  const firstCount = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_plan_course WHERE report_id = ?').get(reportId) as { n: number };
  assert.ok(firstCount.n > 0, '首次同步应有数据');

  mode = 'auth';
  await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reportId }),
  });
  const afterCount = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_plan_course WHERE report_id = ?').get(reportId) as { n: number };
  assert.equal(afterCount.n, firstCount.n, '失败的那次不能删掉已有数据');
});
