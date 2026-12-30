import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import type { BiSession } from '../renewal/biClient.js';
import {
  getOpsDailyIncome,
  mapDailyIncomeRows,
  OPS_DAILY_INCOME_REPORT,
  syncOpsDailyIncome,
} from '../operations/opsDailyIncome.js';

initRenewalDb();
const session: BiSession = { cookies: [], savedAt: '', orgId: 'ORG-FIN' };

test('财务日收入按日入库、保真保留冲销与营收字段，并只替换所选月', async () => {
  renewalDb.prepare('DELETE FROM renewal_ops_daily_income').run();
  const calls: Array<{ code: string; select: Record<string, unknown> }> = [];
  const fetcher = async (_session: BiSession, code: string, select: Record<string, unknown>) => {
    calls.push({ code, select });
    return [
      {
        dt: 20261202,
        total_real_amount: 100,
        total_real_wash_amount: 0,
        total_real_total_amount: 100,
        total_promotion_amount: 10,
        total_promotion_wash_amount: 0,
        total_promotion_total_amount: 10,
        total_income: 110,
      },
      {
        dt: 20261201,
        total_real_amount: '370.95',
        total_real_wash_amount: -174.58,
        total_real_total_amount: '545.53',
        total_promotion_amount: 18.75,
        total_promotion_wash_amount: 174.58,
        total_promotion_total_amount: '-155.83',
        total_income: '389.70',
      },
      { dt: 20261130, total_real_amount: 999, total_real_total_amount: 999, total_income: 999 },
    ];
  };
  // 另一个月的快照必须原样保留。
  renewalDb
    .prepare(
      `INSERT INTO renewal_ops_daily_income
    (stat_date, stat_month, cash_received, cash_reversal, actual_income, discount_received, discount_reversal, promotion_income, total_income, fetched_at)
    VALUES ('2026-11-30', '2026-11', 50, 0, 50, 0, 0, 0, 50, '2026-12-01T00:00:00.000Z')`,
    )
    .run();
  const result = await syncOpsDailyIncome('2026-12', session, fetcher);
  assert.equal(result.rows, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].code, OPS_DAILY_INCOME_REPORT);
  assert.deepEqual(calls[0].select.dt_f, ['20261201']);
  assert.deepEqual(calls[0].select.dt_t, ['20261231']);
  assert.deepEqual(calls[0].select.branch_tag_id0, ['ALL_ID']);
  assert.deepEqual(calls[0].select.grade_id0, ['ALL_ID']);
  assert.deepEqual(getOpsDailyIncome('2026-12').rows, [
    {
      date: '2026-12-01',
      cashReceived: 370.95,
      cashReversal: -174.58,
      actualIncome: 545.53,
      discountReceived: 18.75,
      discountReversal: 174.58,
      promotionIncome: -155.83,
      totalIncome: 389.7,
    },
    {
      date: '2026-12-02',
      cashReceived: 100,
      cashReversal: 0,
      actualIncome: 100,
      discountReceived: 10,
      discountReversal: 0,
      promotionIncome: 10,
      totalIncome: 110,
    },
  ]);
  assert.ok(getOpsDailyIncome('2026-12').fetchedAt);
  // 第二次只返回 12-03：旧的两天应被替换，11 月不动；默认月份取最新有数据的月份。
  await syncOpsDailyIncome('2026-12', session, async () => [
    {
      dt: 20261203,
      total_real_amount: 5,
      total_real_wash_amount: 0,
      total_real_total_amount: 5,
      total_promotion_amount: 0,
      total_promotion_wash_amount: 0,
      total_promotion_total_amount: 0,
      total_income: 5,
    },
  ]);
  assert.deepEqual(
    getOpsDailyIncome('2026-12').rows.map((row) => row.date),
    ['2026-12-03'],
  );
  assert.deepEqual(
    getOpsDailyIncome('2026-11').rows.map((row) => row.date),
    ['2026-11-30'],
  );
  assert.equal(getOpsDailyIncome().month, '2026-12');
});

test('财务日收入请求失败时保留该月已有快照', async () => {
  const before = getOpsDailyIncome('2026-12');
  await assert.rejects(
    () =>
      syncOpsDailyIncome('2026-12', session, async () => {
        throw new Error('财务日表接口超时');
      }),
    /财务日表接口超时/,
  );
  assert.deepEqual(getOpsDailyIncome('2026-12').rows, before.rows);
  assert.equal(getOpsDailyIncome('2026-12').fetchedAt, before.fetchedAt);
});

test('映射函数保真加减关系，同日多行相加，非法日期和别的月份丢弃', () => {
  const rows = mapDailyIncomeRows(
    [
      {
        dt: 20261205,
        total_real_amount: '10.10',
        total_real_wash_amount: -1.1,
        total_real_total_amount: 11.2,
        total_promotion_amount: 2.2,
        total_promotion_wash_amount: 0.5,
        total_promotion_total_amount: 1.7,
        total_income: 12.9,
      },
      {
        dt: '20261205',
        total_real_amount: 1,
        total_real_wash_amount: 0,
        total_real_total_amount: 1,
        total_promotion_amount: 0,
        total_promotion_wash_amount: 0,
        total_promotion_total_amount: 0,
        total_income: 1,
      },
      { dt: 20261340, total_income: 8 },
      { dt: 20261130, total_income: 9 },
    ],
    '2026-12',
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    date: '2026-12-05',
    cashReceived: 11.1,
    cashReversal: -1.1,
    actualIncome: 12.2,
    discountReceived: 2.2,
    discountReversal: 0.5,
    promotionIncome: 1.7,
    totalIncome: 13.9,
  });
  assert.equal(Math.round((rows[0].cashReceived - rows[0].cashReversal) * 100) / 100, rows[0].actualIncome);
  assert.equal(Math.round((rows[0].discountReceived - rows[0].discountReversal) * 100) / 100, rows[0].promotionIncome);
  assert.equal(Math.round((rows[0].actualIncome + rows[0].promotionIncome) * 100) / 100, rows[0].totalIncome);
});
