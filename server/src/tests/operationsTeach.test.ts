import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import type { BiSession } from '../renewal/biClient.js';
import { getOpsTeach, mapTeachRows, OPS_TEACH_REPORT, syncOpsTeaching } from '../operations/opsTeach.js';

initRenewalDb();
const session: BiSession = { cookies: [], savedAt: '', orgId: 'ORG-TEACH' };

const summary = (month: number, actual: unknown, plan: unknown) => ({
  sum_month: month,
  subject_id: 'ALL_ID',
  subject_name: '汇总',
  consume_hours: actual,
  all_plan_hours: plan,
});
const subject = (month: number, id: string, name: string, actual: unknown, plan: unknown) => ({
  sum_month: month,
  subject_id: id,
  subject_name: name,
  consume_hours: actual,
  all_plan_hours: plan,
});

test('分科教学月报按月份范围入库，汇总与分科分开，重复汇总只保留一条', async () => {
  renewalDb.prepare('DELETE FROM renewal_ops_teach_month').run();
  const calls: Array<{ code: string; select: Record<string, unknown>; orderBy: object[] }> = [];
  const raw = [
    summary(202612, 1213, 2584.5),
    summary(202612, 1213, 2584.5),
    subject(202612, 'DAT_MATH', '数学', 570.5, 1258),
    subject(202612, 'DAT_EN', '英语', '325.5', '684.5'),
    subject(202612, 'DAT_HIS', '历史', 0, 0),
    subject(202612, 'DAT_MATH', '数学', 999, 999),
    summary(202512, 2219.24, 2439),
    subject(202512, 'DAT_MATH', '数学', 1076.74, 1210.5),
    {
      sum_month: null,
      month_name: '2026-11月',
      subject_id: 'ALL_ID',
      subject_name: '汇总',
      consume_hours: '2,487.5',
      all_plan_hours: '2830.5',
    },
    summary(202412, 100, 200),
    summary(202701, 0, 1545),
    subject(202612, '', '无ID科目', 10, 20),
    { sum_month: 202612, subject_id: 'DAT_EMPTY', subject_name: '  ', consume_hours: 1, all_plan_hours: 1 },
  ];
  const result = await syncOpsTeaching('2026-12', session, async (_s, code, select, orderBy) => {
    calls.push({ code, select, orderBy });
    return raw;
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].code, OPS_TEACH_REPORT);
  assert.deepEqual(calls[0].select, { org_id: ['ORG-TEACH'] });
  assert.deepEqual(calls[0].orderBy, [{ key: 'org_order', asc: true }]);
  assert.equal(result.rows, 7);
  assert.equal(result.months, 3);
  const live = getOpsTeach();
  assert.deepEqual(
    live.months.map((month) => month.month),
    ['2025-12', '2026-11', '2026-12'],
  );
  assert.equal(live.latestMonth, '2026-12');
  assert.ok(live.fetchedAt);
  const dec = live.months[2];
  assert.deepEqual(dec.summary, {
    subjectId: 'ALL_ID',
    subjectName: '汇总',
    summary: true,
    actualHours: 1213,
    planHours: 2584.5,
  });
  assert.deepEqual(
    dec.subjects.map((row) => [row.subjectName, row.actualHours, row.planHours]),
    [
      ['数学', 570.5, 1258],
      ['英语', 325.5, 684.5],
      ['历史', 0, 0],
    ],
  );
  assert.deepEqual(live.months[1].summary, {
    subjectId: 'ALL_ID',
    subjectName: '汇总',
    summary: true,
    actualHours: 2487.5,
    planHours: 2830.5,
  });
  assert.deepEqual(live.months[0].summary, {
    subjectId: 'ALL_ID',
    subjectName: '汇总',
    summary: true,
    actualHours: 2219.24,
    planHours: 2439,
  });
});

test('分科教学月报请求失败时保留已有快照，成功则整段替换原范围', async () => {
  renewalDb.prepare('DELETE FROM renewal_ops_teach_month').run();
  await syncOpsTeaching('2026-12', session, async () => [
    summary(202612, 7, 10),
    subject(202612, 'DAT_MATH', '数学', 6, 9),
    summary(202512, 100, 200),
  ]);
  await assert.rejects(
    () =>
      syncOpsTeaching('2026-12', session, async () => {
        throw new Error('分科月报接口超时');
      }),
    /分科月报接口超时/,
  );
  assert.equal(getOpsTeach().months.length, 2);
  assert.equal(getOpsTeach().months[1].summary?.actualHours, 7);
  await syncOpsTeaching('2026-12', session, async () => [summary(202611, 11, 22)]);
  const live = getOpsTeach();
  assert.deepEqual(
    live.months.map((month) => month.month),
    ['2026-11'],
  );
  assert.equal(live.months[0].summary?.planHours, 22);
});

test('映射函数按 月份+科目ID 去重，无汇总也可单独成行，非法值归零不改写计划', () => {
  const rows = mapTeachRows(
    [
      subject(202612, 'DAT_MATH', '数学', 'not-a-number', '1,250.5'),
      subject(202612, 'DAT_MATH', '数学', 900, 999),
      { sum_month: '2026-13', subject_id: 'DAT_EN', subject_name: '英语', consume_hours: 10, all_plan_hours: 20 },
      subject(202612, 'DAT_BAD', '', 10, 20),
    ],
    '2026-01',
    '2026-12',
  );
  assert.deepEqual(rows, [
    { month: '2026-12', subjectId: 'DAT_MATH', subjectName: '数学', summary: false, actualHours: 0, planHours: 1250.5 },
  ]);
});
