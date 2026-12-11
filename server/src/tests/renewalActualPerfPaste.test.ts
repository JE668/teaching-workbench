import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { parseActualPerfGrid } from '../renewal/parser.js';
import { replaceActualPerfFromGrid } from '../renewal/renewalService.js';
import renewalRoutes from '../renewal/renewalRoutes.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * 个人业绩统计从网页复制粘贴：
 * 网页复制会把标题行、分组行（个人业绩 / 直播合作业绩 / 总业绩）一起带进来，
 * 还会带小计与分页脚注，行号不再是 Excel 的第 4 行表头。
 * 这里钉住三件事：表头靠「业绩人员」定位、重复的「总业绩」取个人业绩组那列、整块替换不翻倍。
 */

const USER_A = 81;
const USER_B = 82;

initRenewalDb();

function newReport(userId: number): number {
  const inserted = renewalDb.prepare(`
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES ('粘贴测试.xlsx', NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-10 10:00:00')
  `).run(userId);
  return Number(inserted.lastInsertRowid);
}

/** 网页复制出来的形态：标题行 + 分组行 + 基础列表头 + 金额表头 + 数据 + 小计 + 分页 */
function webGrid(): string[][] {
  return [
    ['个人业绩统计（2026-12）', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '个人业绩', '总业绩', '总业绩'],
    ['集团', '分公司', '学习中心', '业绩人员', '归属部门', '业绩来源', '签单人/操作人', '合同年级', '学生', '合同类型', '产品类型', '新签合同业绩', '续费合同业绩', '收款业绩', '退费责任业绩', '总业绩', '合作总业绩', '总业绩'],
    ['小榄龙山', '中山', '小榄龙山学习中心', '郑淼林(X49763)', '教学部', '线上', '黄汉浜', '初三', '陈致文', '续费合同', '一对一', '1,000.00', '10,560.00', '11,560.00', '-', '11,560.00', '0', '11,560.00'],
    ['小榄龙山', '中山', '小榄龙山学习中心', '郑淼林(X49763)', '教学部', '线上', '黄汉浜', '初三', '陈致文', '续费合同', '一对多', '0', '1,000.00', '1,000.00', '0', '1,000.00', '0', '1,000.00'],
    ['小榄龙山', '中山', '小榄龙山学习中心', '林碧桃（X138492）', '教学部', '线上', '黄汉浜', '高一', '梁恩旖', '续费合同', '一对一', '0', '9,000.00', '9,000.00元', '0', '9,000.00', '0', '9,000.00'],
    ['', '', '', '小计', '', '', '', '', '', '', '', '1,000.00', '20,560.00', '21,560.00', '0', '21,560.00', '0', '21,560.00'],
    ['共 7 条', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['第 1 页 / 2 页', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ];
}

test('网页粘贴的表格按「业绩人员」找表头，跳过小计与分页行', () => {
  const rows = parseActualPerfGrid(webGrid());
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.person), ['郑淼林', '郑淼林', '林碧桃']);
  // 全角括号也要拆出工号
  assert.equal(rows[2].personNo, 'X138492');
  assert.equal(rows[0].student, '陈致文');
  assert.equal(rows[0].contractGrade, '初三');
  assert.equal(rows[0].productType, '一对一');
});

test('重复的「总业绩」取个人业绩组那一列，不是全表总计', () => {
  const [first] = parseActualPerfGrid(webGrid());
  assert.equal(first.newAmount, 1000);
  assert.equal(first.renewAmount, 10560);
  assert.equal(first.totalAmount, 11560);
});

test('金额带千分位、带「元」、写「-」都能读', () => {
  const rows = parseActualPerfGrid(webGrid());
  assert.equal(rows[1].renewAmount, 1000);
  assert.equal(rows[0].renewAmount, 10560);
  assert.equal(rows[0].totalAmount, 11560);
  assert.equal(rows[1].newAmount, 0);
  assert.equal(rows[2].renewAmount, 9000, '「9,000.00元」要当成 9000');
});

test('没有「业绩人员」表头就返回空数组，不猜列号', () => {
  assert.deepEqual(parseActualPerfGrid([['学生', '金额'], ['陈致文', '100']]), []);
  assert.deepEqual(parseActualPerfGrid([]), []);
});

test('粘贴入库是整块替换：同一学生两行产品只算一份合同', () => {
  const reportId = newReport(USER_A);
  const first = replaceActualPerfFromGrid(reportId, USER_A, webGrid());
  assert.equal(first.rows, 3);
  assert.equal(first.contracts, 2, '陈致文两行（1对1 + 1对多）只签一份合同');
  assert.equal(first.amount, 21560);
  assert.equal(first.persons, 2);

  // 再粘一次同样的内容：不该翻倍
  const second = replaceActualPerfFromGrid(reportId, USER_A, webGrid());
  assert.equal(second.rows, 3);
  const stored = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_actual_perf WHERE report_id = ?').get(reportId) as { n: number };
  assert.equal(stored.n, 3);
});

test('别人的批次不许写，认不出业绩行时报可读错误', () => {
  const reportId = newReport(USER_A);
  assert.throws(() => replaceActualPerfFromGrid(reportId, USER_B, webGrid()), /批次不存在/);
  const empty: string[][] = [['个人业绩统计（2026-12）', ''], ['学生', '总业绩']];
  assert.throws(() => replaceActualPerfFromGrid(reportId, USER_A, empty), /没有从粘贴内容里认出业绩行/);
});

// ---- 路由 ----
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = Number(req.header('x-test-user-id') ?? USER_A);
  next();
});
app.use('/api/renewal', renewalRoutes);

let server: Server;
let baseUrl = '';

before(async () => {
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseUrl = 'http://127.0.0.1:' + address.port;
});

after(async () => {
  await new Promise<void>((resolve, reject) => { server.close(error => (error ? reject(error) : resolve())); });
});

test('POST /reports/:id/actual-perf/paste 接 TSV 文本，返回合同数与金额', async () => {
  const reportId = newReport(USER_A);
  const text = webGrid().map(line => line.join('\t')).join('\n');
  const response = await fetch(baseUrl + '/api/renewal/reports/' + reportId + '/actual-perf/paste', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user-id': String(USER_A) },
    body: JSON.stringify({ text }),
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { rows: number; contracts: number; amount: number; persons: number };
  assert.equal(body.rows, 3);
  assert.equal(body.contracts, 2);
  assert.equal(body.amount, 21560);
  assert.equal(body.persons, 2);
});

test('路由：别人的批次 404、空内容 400', async () => {
  const reportId = newReport(USER_A);
  const text = webGrid().map(line => line.join('\t')).join('\n');
  const denied = await fetch(baseUrl + '/api/renewal/reports/' + reportId + '/actual-perf/paste', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user-id': String(USER_B) },
    body: JSON.stringify({ text }),
  });
  assert.equal(denied.status, 404);

  const empty = await fetch(baseUrl + '/api/renewal/reports/' + reportId + '/actual-perf/paste', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user-id': String(USER_A) },
    body: JSON.stringify({ text: '   ' }),
  });
  assert.equal(empty.status, 400);
});
