import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import type { BiSession } from '../renewal/biClient.js';
import { getOpsLive, mapDailyRows, mapTargetRows, OPS_TARGET_REPORT, syncOpsLive } from '../operations/opsLive.js';

initRenewalDb();
const session: BiSession = { cookies: [], savedAt: '', orgId: 'ORG-LIVE' };

test('经营实时快照只入库全中心目标汇总与教师日合计，并按范围替换', async () => {
  renewalDb.prepare('DELETE FROM renewal_ops_target').run();
  renewalDb.prepare('DELETE FROM renewal_ops_daily_consume').run();
  const calls: Array<{ code: string; select: Record<string, unknown> }> = [];
  const fetcher = async (_session: BiSession, code: string, select: Record<string, unknown>) => {
    calls.push({ code, select });
    if (code === OPS_TARGET_REPORT)
      return [
        // 全产品汇总行故意给错误的高数：取它会虚增达成率，映射必须忽略它。
        {
          sum_month: 202612,
          month_name: '2026-12',
          branch_tag_id: 'ALL_ID',
          product_type: 'ALL_ID',
          product_group_id: 'ALL_ID',
          consume_hours: 1395.72,
          target_value: 2509,
          finish_percent: 0.5563,
        },
        {
          sum_month: 202612,
          month_name: '2026-12',
          branch_tag_id: 'ALL_ID',
          product_type: 'ONE_ON_ONE_COURSE',
          product_group_id: 'ALL_ID',
          consume_hours: 1274.68,
          target_value: 2509,
          finish_percent: 0.508,
        },
        {
          sum_month: 202612,
          month_name: '2026-12',
          branch_tag_id: 'ALL_ID',
          product_type: 'ONE_ON_MANY',
          product_group_id: 'ALL_ID',
          consume_hours: 121.04,
          target_value: 0,
          finish_percent: null,
        },
        {
          sum_month: 202511,
          month_name: '2025-11',
          branch_tag_id: 'ALL_ID',
          product_type: 'ONE_ON_ONE_COURSE',
          product_group_id: 'ALL_ID',
          consume_hours: 100,
          target_value: 200,
          finish_percent: null,
        },
        {
          sum_month: 202612,
          month_name: '2026-12',
          branch_tag_id: 'ALL_ID',
          product_type: 'OTHER_PRODUCT',
          product_group_id: 'ALL_ID',
          consume_hours: 999,
          target_value: 999,
          finish_percent: 1,
        },
        {
          sum_month: 202401,
          month_name: '2024-01',
          branch_tag_id: 'ALL_ID',
          product_type: 'ONE_ON_ONE_COURSE',
          product_group_id: 'ALL_ID',
          consume_hours: 1,
          target_value: 1,
          finish_percent: 1,
        },
      ];
    return [
      {
        dt: 20261205,
        product_type: 'ALL_ID',
        staff_type: 'TEACHER',
        work_type: 'ALL_ID',
        consume_hours: 2020.68,
        consume_amount: 256019.81,
        student_count: 768,
        staff_count: 63,
      },
      {
        dt: 20261201,
        product_type: 'ALL_ID',
        staff_type: 'TEACHER',
        work_type: 'ALL_ID',
        consume_hours: 5.5,
        consume_amount: 1466.92,
        student_count: 3,
        staff_count: 3,
      },
      {
        dt: 20261201,
        product_type: 'ALL_ID',
        staff_type: 'STUDY_MANAGER',
        work_type: 'ALL_ID',
        consume_hours: 90,
        consume_amount: 90,
        student_count: 9,
        staff_count: 9,
      },
      {
        dt: 20261205,
        product_type: 'ONE_ON_ONE_COURSE',
        staff_type: 'TEACHER',
        work_type: 'FULL_TIME',
        consume_hours: 1800,
        consume_amount: 1800,
        student_count: 700,
        staff_count: 60,
      },
      {
        dt: 20261130,
        product_type: 'ALL_ID',
        staff_type: 'TEACHER',
        work_type: 'ALL_ID',
        consume_hours: 40,
        consume_amount: 40,
        student_count: 4,
        staff_count: 4,
      },
    ];
  };
  const result = await syncOpsLive('2026-12', session, fetcher);
  assert.deepEqual(result.targetRows, 2);
  assert.deepEqual(result.dayRows, 2);
  assert.equal(calls[0].code, OPS_TARGET_REPORT);
  assert.deepEqual(calls[0].select.sum_month, ['202501$$202612']);
  assert.deepEqual(calls[0].select.product_type, ['ONE_ON_ONE_COURSE', 'ONE_ON_MANY']);
  assert.deepEqual(calls[1].select.dt, ['20261201$$20261231']);
  const live = getOpsLive();
  assert.deepEqual(live.targets, [
    { month: '2025-11', actualHours: 100, targetHours: 200, finishPercent: 0.5, oneOnManyHours: 0 },
    { month: '2026-12', actualHours: 1274.68, targetHours: 2509, finishPercent: 0.508, oneOnManyHours: 121.04 },
  ]);
  assert.equal(live.dailyMonth, '2026-12');
  assert.deepEqual(live.daily, [
    { date: '2026-12-01', hours: 5.5, amount: 1466.92, students: 3, teachers: 3 },
    { date: '2026-12-05', hours: 2020.68, amount: 256019.81, students: 768, teachers: 63 },
  ]);
});

test('第二张报表失败时不覆盖已有快照', async () => {
  // 先用正常返回的两次调用写一份快照，再让下一轮第二张报表失败。
  await syncOpsLive('2026-12', session, async (_s, code) =>
    code === OPS_TARGET_REPORT
      ? [
          {
            sum_month: 202612,
            branch_tag_id: 'ALL_ID',
            product_type: 'ONE_ON_ONE_COURSE',
            product_group_id: 'ALL_ID',
            consume_hours: 7,
            target_value: 10,
            finish_percent: 0.7,
          },
        ]
      : [
          {
            dt: 20261205,
            product_type: 'ALL_ID',
            staff_type: 'TEACHER',
            work_type: 'ALL_ID',
            consume_hours: 6,
            consume_amount: 120,
            student_count: 2,
            staff_count: 1,
          },
        ],
  );
  await assert.rejects(
    () =>
      syncOpsLive('2026-12', session, async (_s, code) => {
        if (code === OPS_TARGET_REPORT) return [];
        throw new Error('日课消接口超时');
      }),
    /日课消接口超时/,
  );
  assert.deepEqual(getOpsLive().targets, [
    { month: '2026-12', actualHours: 7, targetHours: 10, finishPercent: 0.7, oneOnManyHours: 0 },
  ]);
  assert.deepEqual(getOpsLive().daily, [{ date: '2026-12-05', hours: 6, amount: 120, students: 2, teachers: 1 }]);
});

test('目标只取 1对1 明细；1对多单列保留，不让无目标课时虚增达成率', () => {
  const targets = mapTargetRows(
    [
      // 全产品汇总行若被采用，会得到 36/40 = 0.9，不能让它覆盖目标口径。
      {
        sum_month: 202612,
        branch_tag_id: 'ALL_ID',
        product_type: 'ALL_ID',
        product_group_id: 'ALL_ID',
        consume_hours: '36',
        target_value: '40',
      },
      {
        sum_month: 202612,
        branch_tag_id: 'ALL_ID',
        product_type: 'ONE_ON_ONE_COURSE',
        product_group_id: 'ALL_ID',
        consume_hours: '30',
        target_value: '40',
      },
      {
        sum_month: 202612,
        branch_tag_id: 'ALL_ID',
        product_type: 'ONE_ON_MANY',
        product_group_id: 'ALL_ID',
        consume_hours: '6.5',
        target_value: '0',
      },
      {
        sum_month: 202612,
        branch_tag_id: 'ALL_ID',
        product_type: 'ONE_ON_ONE_COURSE',
        product_group_id: 'ALL_ID',
        consume_hours: '50',
        target_value: '40',
      },
      {
        sum_month: 202612,
        branch_tag_id: 'ALL_ID',
        product_type: 'ONE_ON_MANY',
        product_group_id: 'ALL_ID',
        consume_hours: '7',
        target_value: '0',
      },
    ],
    '2025-01',
    '2026-12',
  );
  assert.deepEqual(
    targets,
    [{ month: '2026-12', actualHours: 30, targetHours: 40, finishPercent: 0.75, oneOnManyHours: 6.5 }],
    '应取各产品类型第一条并忽略全产品汇总',
  );
  const manyOnly = mapTargetRows(
    [
      {
        sum_month: 202611,
        branch_tag_id: 'ALL_ID',
        product_type: 'ONE_ON_MANY',
        product_group_id: 'ALL_ID',
        consume_hours: '9',
        target_value: '0',
      },
    ],
    '2025-01',
    '2026-12',
  );
  assert.deepEqual(
    manyOnly,
    [{ month: '2026-11', actualHours: 0, targetHours: 0, finishPercent: null, oneOnManyHours: 9 }],
    '只有 1对多时仍保留月份，但不计算达成率',
  );
  const daily = mapDailyRows(
    [
      { dt: 20261201, product_type: 'ALL_ID', staff_type: 'TEACHER', work_type: 'ALL_ID', consume_hours: 1 },
      { dt: 20261201, product_type: 'ALL_ID', staff_type: 'TEACHER', work_type: 'ALL_ID', consume_hours: 2 },
    ],
    '2026-12',
  );
  assert.equal(daily.length, 1);
  assert.equal(daily[0].hours, 3);
});
