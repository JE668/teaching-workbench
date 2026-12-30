import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import workbenchRoutes from '../workbench/workbenchRoutes.js';
import { getWorkbench } from '../workbench/workbench.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * 首页「今日经营」这一块的数据。
 *
 * 守的是三件事：
 *  1. 一个批次都没有时给 no-report 提示，页面不显示一排「0」；
 *  2. 有批次时四块数各自来自自己的表，续生率 / 未续人数不能串；
 *  3. 某一块的表碎了（这里靠空表模拟）也不能把整个接口打成 500 —— 首页的主人是回访。
 */

const WB_USER = 733;

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = WB_USER;
  next();
});
app.use('/api/workbench', workbenchRoutes);

let wbServer: Server;
let wbBase = '';

function wbReport(month: string): number {
  const inserted = renewalDb
    .prepare(
      'INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at) ' +
        "VALUES (?, NULL, 1, ?, '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-07 09:00:00')",
    )
    .run('wb-' + month, month, WB_USER);
  return Number(inserted.lastInsertRowid);
}

function wbStudent(reportId: number, studentId: string, renewed: number): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_student_detail (report_id, student_id, student_name, manager, grade, renewed, source_row) VALUES (?, ?, ?, ?, ?, ?, 1)',
    )
    .run(reportId, studentId, '学生' + studentId, '郑淼林', '初二', renewed);
}

function wbSubject(reportId: number, studentId: string, subject: string, renewed: number | null): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_subject_detail (report_id, student_id, student_name, teacher, manager, grade, subject, subject_renewed, source_row) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
    )
    .run(reportId, studentId, '学生' + studentId, '刘永棒', '郑淼林', '初二', subject, renewed);
}

function wbManager(reportId: number, cashflow: number, task: number): void {
  renewalDb
    .prepare(
      'INSERT OR REPLACE INTO renewal_manager_target (report_id, user_id, manager_name, target_amount) VALUES (?, ?, ?, ?)',
    )
    .run(reportId, WB_USER, '郑淼林', task);
  renewalDb
    .prepare(
      `INSERT INTO renewal_live_perf
    (report_id, uploaded_by, person, student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount, total_amount, source_row)
    VALUES (?, ?, '郑淼林', '首页学生', '初二', '续费合同', '一对一', 0, ?, 0, ?, 1)`,
    )
    .run(reportId, WB_USER, cashflow, cashflow);
}

before(async () => {
  initRenewalDb();
  wbServer = createServer(app);
  wbServer.listen(0, '127.0.0.1');
  await once(wbServer, 'listening');
  const address = wbServer.address();
  assert(address && typeof address !== 'string');
  wbBase = 'http://127.0.0.1:' + String(address.port);
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    wbServer.close((error) => (error ? reject(error) : resolve()));
  });
});

test('一个批次都没有：首页给上传提示，不摆一排 0', () => {
  const digest = getWorkbench(WB_USER);
  assert.equal(digest.report, null);
  assert.equal(digest.renew, null);
  assert.equal(digest.todos.length, 0);
  assert.ok(digest.alerts.some((alert) => alert.key === 'no-report' && alert.href === '/operations'));
});

test('有批次：续生率、未续人数各算各的，待办指到对应页面', () => {
  const reportId = wbReport('2026-12');
  wbStudent(reportId, 'S1', 1);
  wbStudent(reportId, 'S2', 1);
  wbStudent(reportId, 'S3', 0);
  wbStudent(reportId, 'S4', 0);
  wbSubject(reportId, 'S1', '数学', 1);
  wbSubject(reportId, 'S3', '数学', null);
  wbManager(reportId, 50000, 80000);

  const digest = getWorkbench(WB_USER);
  assert.equal(digest.report?.statMonth, '2026-12');
  assert.equal(digest.renew?.base, 4);
  assert.equal(digest.renew?.renewed, 2);
  assert.equal(digest.renew?.rate, 50);
  assert.equal(digest.cash?.total, 50000);
  assert.equal(digest.cash?.task, 80000);

  const notRenewed = digest.todos.find((todo) => todo.key === 'not-renewed');
  assert.ok(notRenewed);
  assert.equal(notRenewed.count, 2);
  assert.equal(notRenewed.href, '/renewal?view=funnel');
  assert.ok(digest.todos.every((todo) => todo.count > 0));
});

test('GET /api/workbench 把 digest 原样交出去', async () => {
  const response = await fetch(wbBase + '/api/workbench');
  assert.equal(response.status, 200);
  const body = (await response.json()) as { workbench: { report: { statMonth: string } | null; today: string } };
  assert.equal(body.workbench.report?.statMonth, '2026-12');
  assert.match(body.workbench.today, /^\d{4}-\d{2}-\d{2}$/);
});
