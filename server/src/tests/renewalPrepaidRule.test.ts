import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import renewalRoutes from '../renewal/renewalRoutes.js';
import { getRenewalRecon } from '../renewal/analytics.js';
import { DEFAULT_PREPAID_AMOUNT, getPrepaidRule, parseFaceAmount, savePrepaidRule } from '../renewal/prepaidRule.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * 预存转化面额按月可配置：锁住四件事 —— 默认仍是 500（老口径不变）；
 * 改面额后识别结果随规则变；规则按「账号 + 统计月」隔离；非法输入被拒且不落库。
 */
const USER_A = 61;
const USER_B = 62;

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = Number(req.header('x-test-user-id') ?? USER_A);
  next();
});
app.use('/api/renewal', renewalRoutes);

let server: Server;
let baseUrl: string;
initRenewalDb();

before(async () => {
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(() => {
  renewalDb.exec(`
    DELETE FROM renewal_prepaid_rule;
    DELETE FROM renewal_recon_note;
    DELETE FROM renewal_actual_perf;
    DELETE FROM renewal_plan_allocation;
    DELETE FROM renewal_report;
  `);
});

async function request(
  method: string,
  path: string,
  body?: unknown,
  userId = USER_A,
): Promise<{ status: number; body: any }> {
  const response = await fetch(baseUrl + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-test-user-id': String(userId) },
    body: body === undefined ? null : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function seedReport(month: string | null = '2026-12', uploadedBy = USER_A): number {
  const result = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('prepaid-rule.xlsx', 'prepaid-rule:' + Math.random(), month, uploadedBy);
  return Number(result.lastInsertRowid);
}

/** 无计划、当月唯一一笔的续费：只需要看金额是否命中本月面额 */
function insertPerf(reportId: number, student: string, amount: number, productType = '一对一'): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_actual_perf (report_id, person, product_type, student, renew_amount, total_amount)
    VALUES (?, '王学管', ?, ?, ?, ?)
  `,
    )
    .run(reportId, productType, student, amount, amount);
}

function explainedAmount(reportId: number): number {
  return getRenewalRecon(reportId).lines.find((l) => l.tier === 'explained')?.amount ?? 0;
}

test('没配置过规则时沿用默认 500 元，只有 500 元那笔进可解释档', () => {
  const reportId = seedReport();
  insertPerf(reportId, '张三', 500);
  insertPerf(reportId, '李四', 800);
  const recon = getRenewalRecon(reportId);
  assert.deepEqual(recon.prepaidRule, { statMonth: '2026-12', faceAmount: 500, defaultAmount: 500, isDefault: true });
  assert.equal(recon.prepaidRule.faceAmount, DEFAULT_PREPAID_AMOUNT);
  const explained = recon.lines.find((l) => l.tier === 'explained');
  assert.equal(explained?.amount, 500);
  assert.equal(explained?.evidence[0], '上月预存转续费 1 笔 × 500 元');
  assert.equal(explained?.evidence.length, 2);
});

test('PUT 改面额为 800：识别结果立刻按新面额重算，传 null 恢复默认', async () => {
  const reportId = seedReport();
  insertPerf(reportId, '张三', 500);
  insertPerf(reportId, '李四', 800);

  const saved = await request('PUT', '/api/renewal/analytics/recon/prepaid-rule', { reportId, faceAmount: 800 });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.recon.prepaidRule, {
    statMonth: '2026-12',
    faceAmount: 800,
    defaultAmount: 500,
    isDefault: false,
  });
  // 800 的这笔进入可解释档，500 那笔不再算预存转化（但业绩合计仍是 1300，不扣减）
  const explained = saved.body.recon.lines.find((l: any) => l.tier === 'explained');
  assert.equal(explained.amount, 800);
  assert.equal(explained.evidence[0], '上月预存转续费 1 笔 × 800 元');
  assert.match(explained.evidence[2], /按 2026-12 自定义面额 800 元认定（默认 500 元）/);
  assert.equal(saved.body.recon.perfTotal, 1300);
  assert.equal(explainedAmount(reportId), 800);

  const reset = await request('PUT', '/api/renewal/analytics/recon/prepaid-rule', { reportId, faceAmount: null });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.recon.prepaidRule.isDefault, true);
  assert.equal(reset.body.recon.prepaidRule.faceAmount, 500);
  assert.equal(explainedAmount(reportId), 500);
});

test('规则按账号 + 统计月隔离：同月重导沿用，别的月份 / 别的账号仍是默认', () => {
  const decA = seedReport('2026-12', USER_A);
  insertPerf(decA, '张三', 800);
  savePrepaidRule(decA, 800, USER_A);
  assert.equal(getPrepaidRule(USER_A, '2026-12').faceAmount, 800);
  assert.equal(explainedAmount(decA), 800);

  // 同账号同月重新上传了一个新批次：规则沿用
  const decAReupload = seedReport('2026-12', USER_A);
  insertPerf(decAReupload, '张三', 800);
  assert.equal(getPrepaidRule(USER_A, '2026-12').isDefault, false);
  assert.equal(explainedAmount(decAReupload), 800);

  // 同账号下个月：仍默认 500（800 不命中）
  const janA = seedReport('2027-01', USER_A);
  insertPerf(janA, '李四', 500);
  insertPerf(janA, '王五', 800);
  assert.deepEqual(getRenewalRecon(janA).prepaidRule, {
    statMonth: '2027-01',
    faceAmount: 500,
    defaultAmount: 500,
    isDefault: true,
  });
  assert.equal(explainedAmount(janA), 500);

  // 别的账号同一个月：仍是默认 500
  const decB = seedReport('2026-12', USER_B);
  insertPerf(decB, '赵六', 500);
  assert.deepEqual(getRenewalRecon(decB).prepaidRule, {
    statMonth: '2026-12',
    faceAmount: 500,
    defaultAmount: 500,
    isDefault: true,
  });
  assert.equal(explainedAmount(decB), 500);
});

test('非法面额 / 别人的批次 / 没有统计月份的批次都被拒，且不落库', async () => {
  const reportId = seedReport();
  for (const [faceAmount, pattern] of [
    [0, /必须大于 0/],
    [-100, /必须大于 0/],
    ['abc', /请输入有效的预存面额/],
    ['', /请输入有效的预存面额/],
    [undefined, /请输入有效的预存面额/],
    [2_000_000, /上限/],
  ] as const) {
    const res = await request('PUT', '/api/renewal/analytics/recon/prepaid-rule', { reportId, faceAmount });
    assert.equal(res.status, 400);
    assert.match(res.body.error, pattern);
  }
  assert.equal(getPrepaidRule(USER_A, '2026-12').isDefault, true);

  // 账号 B 拿着 A 的 reportId 改规则：按「没有这个批次的权限」处理
  const foreign = await request(
    'PUT',
    '/api/renewal/analytics/recon/prepaid-rule',
    { reportId, faceAmount: 800 },
    USER_B,
  );
  assert.equal(foreign.status, 404);
  assert.equal(getPrepaidRule(USER_A, '2026-12').isDefault, true);

  const noMonth = seedReport(null);
  const res = await request('PUT', '/api/renewal/analytics/recon/prepaid-rule', { reportId: noMonth, faceAmount: 800 });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /没有统计月份/);
  assert.equal(getPrepaidRule(USER_A, '').isDefault, true);

  // 面额保留两位小数：799.999 存成 800，099 这类字符串数字也接受
  assert.equal(parseFaceAmount(799.999), 800);
  assert.equal(parseFaceAmount('800.50'), 800.5);
});
