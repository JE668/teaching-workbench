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
  getOperatingIncome,
  INCOME_REPORT,
  listOperatingIncomeMonths,
  type OperatingIncome,
} from '../operations/income.js';

const MONTHS = ['2025-12', '2026-12', '2027-01'];
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = 1;
  next();
});
app.use('/api/operations', operationsRoutes);
let server: Server;
let baseUrl = '';

function insertFact(month: string, key: string, value: number) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_fact (report_code, stat_month, metric_key, unit, value, dim_type, dim_value) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(INCOME_REPORT, month, key, 'number', value, 'total', '');
}

before(async () => {
  initRenewalDb();
  for (const month of MONTHS)
    renewalDb
      .prepare('DELETE FROM renewal_metric_fact WHERE report_code = ? AND stat_month = ?')
      .run(INCOME_REPORT, month);
  const dec: Record<string, number> = {
    total_income: 495496.5,
    total_real_total_amount: 453986.16,
    total_promotion_total_amount: 41510.34,
    one_on_one_income_total: 180552,
    one_on_one_real_amount: 161950.95,
    one_on_one_real_wash_amount: -10180.97,
    one_on_one_promotion_amount: 9061.05,
    one_on_one_promotion_wash_amount: 640.97,
    otm_class_income_total: 10574.8,
    small_class_income_total: 240850,
    others_income_total: 6415.7,
    others_real_amount: 3925.7,
    others_real_wash_amount: -2490,
    is_normal_income_total: 57104,
    // 这两个字段与 product prefix 不同；不能用 0 补。
    total_real_amount: 330406.59,
    total_real_wash_amount: -123579.57,
  };
  for (const [key, value] of Object.entries(dec)) insertFact('2026-12', key, value);
  insertFact('2025-12', 'total_income', 100000);
  // 只有小计：实际营收/优惠仍为未知，且差额必须显式列成其他调整。
  insertFact('2027-01', 'total_income', 1100);
  insertFact('2027-01', 'one_on_one_income_total', 1000);
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});

after(async () => {
  server.close();
  await once(server, 'close');
  for (const month of MONTHS)
    renewalDb
      .prepare('DELETE FROM renewal_metric_fact WHERE report_code = ? AND stat_month = ?')
      .run(INCOME_REPORT, month);
});

test('财务营业收入以 BI 小计为准，实际+优惠等于合计，产品分项与划归收入对总账', () => {
  assert.deepEqual(listOperatingIncomeMonths(), ['2027-01', '2026-12', '2025-12']);
  const income = getOperatingIncome('2026-12')!;
  assert.equal(income.total, 495496.5);
  assert.equal(income.actualTotal, 453986.16);
  assert.equal(income.promotionTotal, 41510.34);
  assert.equal(Math.round((income.actualTotal! + income.promotionTotal!) * 100) / 100, income.total);
  assert.deepEqual(
    income.byProduct.map((row) => [row.label, row.total]),
    [
      ['1对1', 180552],
      ['1对多', 10574.8],
      ['小班', 240850],
      ['其他', 6415.7],
    ],
  );
  assert.equal(income.byProduct[0].actual, 172131.92);
  assert.equal(income.byProduct[0].promotion, 8420.08);
  assert.equal(income.byProduct[0].actual! + income.byProduct[0].promotion!, 180552);
  // 未提供的组成保持未知，不用猜测的 0 充数。
  assert.equal(income.byProduct[1].actual, null);
  assert.equal(income.byProduct[1].promotion, null);
  assert.equal(income.byProduct[3].actual, 6415.7);
  assert.deepEqual(income.otherAdjustments, [{ key: 'is_normal', label: '划归收入', value: 57104 }]);
  const detail =
    income.byProduct.reduce((sum, row) => sum + row.total, 0) +
    income.otherAdjustments.reduce((sum, row) => sum + row.value, 0);
  assert.equal(Math.round(detail * 100) / 100, income.total);
});

test('同比用去年同月的财务收入基期；没有基期为 null，小计与分项对不上显式列调整', () => {
  const income = getOperatingIncome('2026-12')!;
  assert.deepEqual(income.yoy, { month: '2025-12', value: 100000, growth: 395.5 });
  const jan = getOperatingIncome('2027-01')!;
  assert.equal(jan.yoy, null);
  assert.equal(jan.actualTotal, null);
  assert.equal(jan.promotionTotal, null);
  assert.deepEqual(jan.otherAdjustments, [{ key: 'other_adjustments', label: '其他调整', value: 100 }]);
  assert.equal(getOperatingIncome('2025-11'), null);
});

test('HTTP：默认最新月、指定月、非法参数 400、缺失月 404', async () => {
  let res = await fetch(baseUrl + '/api/operations/income');
  assert.equal(res.status, 200);
  let body = (await res.json()) as { income: OperatingIncome };
  assert.equal(body.income.month, '2027-01');
  res = await fetch(baseUrl + '/api/operations/income?month=2026-12');
  assert.equal(res.status, 200);
  body = (await res.json()) as { income: OperatingIncome };
  assert.equal(body.income.month, '2026-12');
  assert.equal(body.income.total, 495496.5);
  res = await fetch(baseUrl + '/api/operations/income?month=2026-13');
  assert.equal(res.status, 400);
  assert.match(((await res.json()) as { error: string }).error, /YYYY-MM/);
  res = await fetch(baseUrl + '/api/operations/income?month=2025-11');
  assert.equal(res.status, 404);
  assert.match(((await res.json()) as { error: string }).error, /没有财务营业收入数据/);
});
