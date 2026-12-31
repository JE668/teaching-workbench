import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import {
  REPORT_MONTH_CONSUME,
  REPORT_REGISTER_STUDENT,
  REPORT_SUBJECT_STATUS_DETAIL,
  saveSessionFromCookieHeader,
} from '../renewal/biClient.js';
import { planWindows } from '../renewal/biPlan.js';
import { getDataSyncJob, startDataSync } from '../operations/dataSync.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * GET /api/operations/plan 与 POST /plan/sync 的对外行为。
 *
 * 这里守的是四件事：
 *  1. 没同步过排课时 hasSnapshot=false，前端才能提示「去同步」而不是「0 人 0 课时」；
 *  2. 一趟同步把三周排课 + 科目余额 + 在册学生（学校）+ 本月辅导一起拉回来，页面几个块不各用各的日期；
 *  3. BI 会话过期（401）要回 409 而不是 401——前端全局拦截器见 401 会清掉工作台登录态；
 *  4. 某张报表回 0 行时沿用上次的值，不能把已经拉下来的数据洗干净。
 */

const PLAN_USER = 641;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  const raw = req.headers['x-test-user-id'];
  (req as AuthenticatedRequest).userId = typeof raw === 'string' && raw.trim() ? Number(raw) : PLAN_USER;
  next();
});
app.use('/api/operations', operationsRoutes);

let server: Server;
let baseUrl = '';
const realFetch = globalThis.fetch;
let mode: 'ok' | 'auth';

/**
 * 测试里的「本月」取北京时间当前月。
 * plan/sync 不带 sumMonth 时消费行落在当月（currentSumMonth），写死 2026-12
 * 会在跨月后的任何一天（包括 UTC 与北京时间不同日时）整片失败。
 */
function beijingMonth(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7);
}
/** BI 报表的 month_name 格式：YYYY-MM月。 */
function beijingMonthLabel(): string {
  return beijingMonth() + '月';
}

function planReport(name: string, owner = PLAN_USER): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-07 09:00:00')
  `,
    )
    .run(name, owner);
  return Number(inserted.lastInsertRowid);
}

function biOk(rows: unknown[]): Response {
  return new Response(JSON.stringify({ msg: 'success', data: rows, total: rows.length }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** 三周排课：上周 A、本周 B、下周 C */
function planRows(dt: string): unknown[] {
  // 窗口跟着「今天」走，写死日期会在下一周悄悄失效
  const [last, current] = planWindows();
  if (dt.startsWith(last.start.replaceAll('-', ''))) {
    return [
      {
        dt: dt.slice(0, 8),
        student_id: 'A',
        student_name: '王建颖',
        grade_name: '初二',
        study_manager_name: '郑淼林',
        plan_subject_name: '数学',
        product_type_name: '1对1',
        ooo_student_status_name: '在读',
        plan_course_num: 2,
        plan_hours: 4,
      },
    ];
  }
  if (dt.startsWith(current.start.replaceAll('-', ''))) {
    return [
      {
        dt: dt.slice(0, 8),
        student_id: 'B',
        student_name: '陈思源',
        grade_name: '初三',
        study_manager_name: '林家琪',
        plan_subject_name: '英语',
        product_type_name: '1对1',
        ooo_student_status_name: '在读',
        plan_course_num: 1,
        plan_hours: 2,
      },
    ];
  }
  return [
    {
      dt: dt.slice(0, 8),
      student_id: 'C',
      student_name: '唐语芊',
      grade_name: '高二',
      study_manager_name: '何欣渝',
      plan_subject_name: '物理',
      product_type_name: '1对多',
      otm_student_status_name: '在读',
      plan_course_num: 1,
      plan_hours: 1.5,
    },
  ];
}

before(async () => {
  initRenewalDb();
  saveSessionFromCookieHeader('sessionac-prd=stub; session_ac_ex_prd=stub', undefined, PLAN_USER);
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseUrl = 'http://127.0.0.1:' + String(address.port);
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(() => {
  mode = 'ok';
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const target = String(input);
    if (target.startsWith(baseUrl)) return realFetch(input, init);
    if (mode === 'auth') {
      return new Response(JSON.stringify({ errorCode: 2, msg: 'Authorization Failed' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }
    const report = new URL(target).searchParams.get('reportID') ?? '';
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      select?: { dt?: unknown[]; sum_month?: unknown[] };
    };
    const dt = String(body.select?.dt?.[0] ?? '');

    if (report === REPORT_SUBJECT_STATUS_DETAIL) {
      return biOk([
        {
          dt_name: '2026/12/08',
          student_id: 'A',
          student_name: '王建颖',
          grade_name: '初二',
          study_manager_name: '郑淼林',
          subject_name: '数学',
          subject_status_name: '在读',
          rest_hours: 0,
          change_date: '20261020',
        },
        {
          dt_name: '2026/12/08',
          student_id: 'B',
          student_name: '陈思源',
          grade_name: '初三',
          study_manager_name: '林家琪',
          subject_name: '英语',
          subject_status_name: '在读',
          rest_hours: 3,
          change_date: '20261105',
        },
        {
          dt_name: '2026/12/08',
          student_id: 'C',
          student_name: '唐语芊',
          grade_name: '高二',
          study_manager_name: '何欣渝',
          subject_name: '物理',
          subject_status_name: '在读',
          rest_hours: 40,
          change_date: '20260901',
        },
        // 结课科次的余额是历史残留，别存进来把 SUM 弄脏
        {
          dt_name: '2026/12/08',
          student_id: 'D',
          student_name: '李伟豪',
          grade_name: '高一',
          study_manager_name: '郑淼林',
          subject_name: '化学',
          subject_status_name: '结课',
          rest_hours: 5,
          change_date: '20260601',
        },
      ]);
    }
    if (report === REPORT_REGISTER_STUDENT) {
      return biOk([
        {
          period_name: '2026/12/08',
          src_student_id: 'A',
          student_name: '王建颖',
          grade_name: '初二',
          staff_name: '郑淼林',
          school_name: '中山市三鑫学校',
          student_status_name: '在读',
          rest_quantity: 24,
        },
        {
          period_name: '2026/12/08',
          src_student_id: 'B',
          student_name: '陈思源',
          grade_name: '初三',
          staff_name: '林家琪',
          school_name: '华辰实验',
          student_status_name: '在读',
          rest_quantity: 3,
        },
      ]);
    }
    if (report === REPORT_MONTH_CONSUME) {
      return biOk([
        {
          student_id: 'A',
          student_name: '王建颖',
          subject_name: '数学',
          teacher_name: '许迪麟',
          consume_hours: 4,
          real_consume_amount: 800,
          month_name: beijingMonthLabel(),
        },
        {
          student_id: 'B',
          student_name: '陈思源',
          subject_name: '英语',
          teacher_name: '许迪麟',
          consume_hours: 2,
          real_consume_amount: 400,
          month_name: beijingMonthLabel(),
        },
      ]);
    }
    return biOk(planRows(dt));
  };
});

test('GET /plan：没同步过时 hasSnapshot=false，前端据此提示去同步', async () => {
  const reportId = planReport('排课接口-空.xlsx');
  const res = await fetch(baseUrl + '/api/operations/plan?reportId=' + reportId);
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.hasSnapshot, false);
  assert.equal(body.plan.summary.students, 0);
  assert.equal(body.plan.fetchedAt, null);
  assert.equal(body.plan.consume, null);
});

test('POST /plan/sync 一趟拉齐排课 + 余额 + 在册 + 本月辅导，再 GET 就能读到', async () => {
  const reportId = planReport('排课接口-同步.xlsx');

  const sync = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });
  const syncText = await sync.text();
  assert.equal(sync.status, 200, syncText);
  const result = JSON.parse(syncText) as any;
  assert.equal(result.status, 'succeeded');
  const thisWindow = result.windows.find((w: any) => w.key === 'this');
  assert.equal(thisWindow.rows, 1, '本周一行落库');
  assert.match(result.snapshot, /^\d{8}$/, 'dt 必须是 YYYYMMDD，否则 BI 会安静回 0 行');
  assert.equal(result.balanceRows, 3, '科目余额 3 个科次');
  assert.equal(result.registerRows, 2, '在册学生 2 人（带学校）');
  assert.equal(result.consumeRows, 2, '本月辅导 2 行');

  const res = await fetch(baseUrl + '/api/operations/plan?reportId=' + reportId);
  const body = (await res.json()) as any;
  assert.equal(body.hasSnapshot, true);
  assert.ok(body.plan.thisWeek.start <= body.plan.thisWeek.end);
  assert.equal(typeof body.plan.summary.students, 'number');
  assert.ok(Array.isArray(body.plan.gap) && Array.isArray(body.plan.finish));
  assert.equal(body.plan.remaining.source, 'bi');
  assert.equal(body.plan.remaining.subjects, 3);
  assert.match(body.plan.remaining.snapshot, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(body.plan.consume.month, beijingMonth());
  assert.equal(body.plan.consume.courseNum, 2);
  assert.equal(body.plan.consume.hours, 6);
  assert.equal(body.plan.consume.amount, 1200);
  assert.equal(body.plan.consume.byTeacher[0].label, '许迪麟', '老师维度来自报表原始列');
  assert.equal(body.plan.consume.byTeacher[0].courseNum, 2);
  assert.equal(body.plan.consume.bySubject.length, 2, '数学、英语各一行');
  assert.equal(body.plan.consume.byManager[0].courseNum, 2);

  const gapA = body.plan.gap.find((row: any) => row.studentId === 'A');
  assert.ok(gapA, '上周排了、本周没排的 A 要进断档');
  assert.equal(gapA.school, '中山市三鑫学校', '学校来自 BI 在册学生');
  assert.equal(gapA.bucket, 'exhausted');
});

test('同步时科目余额返回 0 行，沿用上次的余额不把断档全打回「未知」', async () => {
  const reportId = planReport('排课接口-余额空.xlsx');
  await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });
  const before = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_plan_balance WHERE report_id = ?')
    .get(reportId) as { n: number };
  assert.ok(before.n > 0);

  // 第二次：排课照旧，但科目余额那条报表返回空
  const planFetch = (globalThis as any).fetch;
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const target = String(input);
    if (target.startsWith(baseUrl)) return planFetch(input, init);
    const report = new URL(target).searchParams.get('reportID') ?? '';
    if (report === REPORT_SUBJECT_STATUS_DETAIL) return biOk([]);
    return planFetch(input, init);
  };
  const again = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });
  assert.equal(again.status, 200);
  const againBody = (await again.json()) as any;
  assert.equal(againBody.balanceRows, 0);
  assert.match(againBody.message, /沿用上次/);
  const after = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_plan_balance WHERE report_id = ?')
    .get(reportId) as { n: number };
  assert.equal(after.n, before.n, '0 行不能把上次的余额删空');
  const board = (await (await fetch(baseUrl + '/api/operations/plan?reportId=' + reportId)).json()) as any;
  assert.equal(board.plan.remaining.source, 'bi');
  (globalThis as any).fetch = planFetch;
});

test('BI 会话过期回 409 而不是 401，避免前端把工作台登录态一起清掉', async () => {
  const reportId = planReport('排课接口-过期.xlsx');
  mode = 'auth';
  const res = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });
  assert.equal(res.status, 409);
  const body = (await res.json()) as any;
  assert.equal(body.code, 'auth_expired');
  assert.match(body.message, /登录|授权|会话/);
});

test('同步失败不冲掉上一版排课，看板继续能读', async () => {
  const reportId = planReport('排课接口-保留.xlsx');
  const first = await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });
  assert.equal(first.status, 200);
  const firstCount = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_plan_course WHERE report_id = ?')
    .get(reportId) as { n: number };
  assert.ok(firstCount.n > 0, '首次同步应有数据');

  mode = 'auth';
  await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });
  const afterCount = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_plan_course WHERE report_id = ?')
    .get(reportId) as { n: number };
  assert.equal(afterCount.n, firstCount.n, '失败的那次不能删掉已有数据');
});

test('GET /plan/consume 按组下钻：all 给整月，group+key 只给这一组，key 缺失回 400', async () => {
  const reportId = planReport('排课接口-辅导明细.xlsx');
  await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });

  const all = await fetch(baseUrl + '/api/operations/plan/consume?reportId=' + reportId);
  assert.equal(all.status, 200);
  const allBody = (await all.json()) as any;
  assert.equal(allBody.rows.length, 2);
  assert.equal(allBody.truncated, false);
  assert.equal(allBody.rows[0].studentName, '王建颖', '课时大的在前');
  assert.equal(allBody.rows[0].school, '中山市三鑫学校');

  const teacher = await fetch(
    baseUrl +
      '/api/operations/plan/consume?reportId=' +
      reportId +
      '&group=teacher&key=' +
      encodeURIComponent('许迪麟'),
  );
  const teacherBody = (await teacher.json()) as any;
  assert.equal(teacherBody.rows.length, 2);

  const other = await fetch(
    baseUrl +
      '/api/operations/plan/consume?reportId=' +
      reportId +
      '&group=teacher&key=' +
      encodeURIComponent('没这个老师'),
  );
  assert.equal(((await other.json()) as any).rows.length, 0);

  const bad = await fetch(baseUrl + '/api/operations/plan/consume?reportId=' + reportId + '&group=subject');
  assert.equal(bad.status, 400, 'group 不是 all 却没给 key，说明调用方拼错了，直接拒');
});

test('GET /plan/consume：没传 reportId 又没有任何批次时回 404', async () => {
  const res = await fetch(baseUrl + '/api/operations/plan/consume?reportId=999999');
  assert.equal(res.status, 404);
});
test('GET /sources 一次给出月份轴与七张表的行数，缺表能被点名', async () => {
  const reportId = planReport('来源体检.xlsx');
  await fetch(baseUrl + '/api/operations/plan/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reportId }),
  });

  const res = await fetch(baseUrl + '/api/operations/sources?reportId=' + reportId);
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.reportId, reportId);
  assert.equal(body.report.statMonth, '2026-12');
  assert.equal(body.tables.length, 7, '七张表要全部列出来，空表也是信息');
  const consumeTable = body.tables.find((table: any) => table.table === 'renewal_month_consume');
  assert.equal(consumeTable.rows, 2);
  assert.deepEqual(consumeTable.months, [beijingMonth()]);
  const lessonTable = body.tables.find((table: any) => table.table === 'renewal_lesson_session');
  assert.equal(lessonTable.rows, 0, '这份批次没有 Excel 课次流水，要如实报 0');
  assert.match(lessonTable.note, /没有这张表|没有进库|缺/);

  // 月份轴把 BI 的当月快照算进来，但没有排课计划就不该编一个出来
  const month = body.months.find((item: any) => item.month === beijingMonth());
  assert.ok(month, '当月要出现在月份轴上');
  assert.equal(month.basis, 'bi');
  assert.ok(month.sessions >= 2);
});

test('GET /sources：批次不存在时回 404，给的是「还没有上传」而不是空表', async () => {
  const res = await fetch(baseUrl + '/api/operations/sources?reportId=999999');
  assert.equal(res.status, 404);
  const body = (await res.json()) as any;
  assert.match(body.error, /续费统计表/);
});

test('POST /plan/sync 只用当前账号的 BI 会话：没登录的账号不能借 1 号管理员的会话', async () => {
  const otherUser = PLAN_USER + 1;
  // 1 号账号（旧代码的默认回落）有可用会话。
  saveSessionFromCookieHeader('sessionac-prd=admin-only; session_ac_ex_prd=admin-only', undefined, 1);
  const reportId = planReport('排课接口-不能借管理员会话.xlsx', otherUser);
  let biCalled = false;
  const stub = globalThis.fetch;
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    if (!String(input).startsWith(baseUrl)) biCalled = true;
    return stub(input, init);
  };
  try {
    const res = await fetch(baseUrl + '/api/operations/plan/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user-id': String(otherUser) },
      body: JSON.stringify({ reportId }),
    });
    const body = (await res.json()) as any;
    assert.equal(res.status, 409, JSON.stringify(body));
    assert.equal(body.code, 'auth_expired');
    assert.equal(biCalled, false, '自己没登录 BI 时不能拿管理员的会话去取数');
  } finally {
    (globalThis as any).fetch = stub;
  }
});

test('数据接入的排课步骤也按发起同步的账号取 BI 会话，不回落 1 号账号', async () => {
  const otherUser = PLAN_USER + 2;
  saveSessionFromCookieHeader('sessionac-prd=admin-only; session_ac_ex_prd=admin-only', undefined, 1);
  planReport('排课接口-数据接入账号隔离.xlsx', otherUser);
  startDataSync(otherUser, { month: '2026-12', months: 1, steps: ['plan'] });
  let job = getDataSyncJob(otherUser);
  for (let i = 0; i < 100 && job?.status === 'running'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    job = getDataSyncJob(otherUser);
  }
  assert.equal(job?.status, 'done');
  const planStep = job!.steps.find((step) => step.key === 'plan')!;
  assert.equal(planStep.status, 'failed');
  assert.match(planStep.message, /还没有保存 BI 会话/);
});
