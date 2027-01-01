import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import type { BiSession } from '../renewal/biClient.js';
import {
  forecastCashflow,
  getOpsCashflow,
  mapCashflowRows,
  OPS_CASHFLOW_REPORT,
  syncOpsCashflow,
} from '../operations/opsCashflow.js';

initRenewalDb();
const session: BiSession = { cookies: [], savedAt: '', orgId: 'ORG-CASH' };

test('月度现金流同步落库并整表替换，保留新签/续费/实际/目标', async () => {
  renewalDb.prepare('DELETE FROM renewal_ops_cashflow_month').run();
  const calls: Array<{ code: string; select: Record<string, unknown>; order: object[] }> = [];
  const fetcher = async (_session: BiSession, code: string, select: Record<string, unknown>, order: object[]) => {
    calls.push({ code, select, order });
    return [
      {
        sum_month: 202611,
        funds_amount_new: '100.10',
        funds_amount_re: '200.20',
        funds_amount_real: '300.30',
        target_value: 400,
      },
      { sum_month: 202612, funds_amount_new: 300, funds_amount_re: 500, funds_amount_real: 800, target_value: 600 },
      { sum_month: 202612, funds_amount_new: 100, funds_amount_re: 200, funds_amount_real: 300, target_value: 120 },
      { sum_month: 202613, funds_amount_real: 999 },
    ];
  };
  const result = await syncOpsCashflow(session, fetcher);
  assert.equal(result.rows, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].code, OPS_CASHFLOW_REPORT);
  assert.deepEqual(calls[0].select, { org_id: ['ORG-CASH'] });
  assert.deepEqual(calls[0].order, []);
  assert.deepEqual(getOpsCashflow().rows, [
    { month: '2026-11', newAmount: 100.1, renewalAmount: 200.2, totalAmount: 300.3, targetAmount: 400 },
    { month: '2026-12', newAmount: 400, renewalAmount: 700, totalAmount: 1100, targetAmount: 720 },
  ]);
  assert.ok(getOpsCashflow().fetchedAt);

  await syncOpsCashflow(session, async () => [
    { sum_month: 202701, funds_amount_new: 10, funds_amount_re: 20, funds_amount_real: 30, target_value: 50 },
  ]);
  assert.deepEqual(getOpsCashflow().rows, [
    { month: '2027-01', newAmount: 10, renewalAmount: 20, totalAmount: 30, targetAmount: 50 },
  ]);
});

test('现金流月报请求失败保留旧快照', async () => {
  const before = getOpsCashflow();
  await assert.rejects(
    () =>
      syncOpsCashflow(session, async () => {
        throw new Error('现金流月表超时');
      }),
    /现金流月表超时/,
  );
  assert.deepEqual(getOpsCashflow(), before);
});

test('现金流映射兼容数值文本，非法月份丢弃，缺目标保留为零', () => {
  const rows = mapCashflowRows([
    {
      sum_month: '202610',
      funds_amount_new: '1,000.10',
      funds_amount_re: '2,000.20',
      funds_amount_real: '3,000.30',
      target_value: '4,500',
    },
    { sum_month: 202610, funds_amount_new: 0.05, funds_amount_re: null, funds_amount_real: 0.05 },
    { sum_month: '', funds_amount_real: 8 },
  ]);
  assert.deepEqual(rows, [
    { month: '2026-10', newAmount: 1000.15, renewalAmount: 2000.2, totalAmount: 3000.35, targetAmount: 4500 },
  ]);
});

test('现金流预测：不足 3 个月不外推，3 个月以上按线性趋势给出未来 3 个月与区间', () => {
  const insufficient = forecastCashflow([
    { month: '2026-10', newAmount: 0, renewalAmount: 0, totalAmount: 100, targetAmount: 0 },
    { month: '2026-11', newAmount: 0, renewalAmount: 0, totalAmount: 120, targetAmount: 0 },
  ]);
  assert.equal(insufficient.method, 'insufficient');
  assert.deepEqual(insufficient.points, []);
  assert.deepEqual(insufficient.basisMonths, ['2026-10', '2026-11']);

  const rows = [
    { month: '2026-10', newAmount: 0, renewalAmount: 0, totalAmount: 100, targetAmount: 0 },
    { month: '2026-11', newAmount: 0, renewalAmount: 0, totalAmount: 200, targetAmount: 0 },
    { month: '2026-12', newAmount: 0, renewalAmount: 0, totalAmount: 300, targetAmount: 0 },
  ];
  const forecast = forecastCashflow(rows);
  assert.equal(forecast.method, 'linear');
  assert.equal(forecast.slope, 100);
  assert.deepEqual(
    forecast.points.map((point) => [point.month, point.totalAmount]),
    [
      ['2027-01', 400],
      ['2027-02', 500],
      ['2027-03', 600],
    ],
  );
  // 完美线性时残差为 0，区间上下沿等于预测值
  assert.equal(forecast.points[0].low, 400);
  assert.equal(forecast.points[0].high, 400);
  assert.match(forecast.note, /线性外推/);

  const declining = forecastCashflow([
    { month: '2026-10', newAmount: 0, renewalAmount: 0, totalAmount: 100, targetAmount: 0 },
    { month: '2026-11', newAmount: 0, renewalAmount: 0, totalAmount: 100, targetAmount: 0 },
    { month: '2026-12', newAmount: 0, renewalAmount: 0, totalAmount: 40, targetAmount: 0 },
  ]);
  // 下沿不低于 0
  assert.ok(declining.points.every((point) => point.low >= 0 && point.high >= point.low));
});
