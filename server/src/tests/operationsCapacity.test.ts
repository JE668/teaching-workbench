import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import type { BiSession } from '../renewal/biClient.js';
import { getOpsCapacity, mapCapacityRows, OPS_CAPACITY_REPORT, syncOpsCapacity } from '../operations/opsCapacity.js';

initRenewalDb();
const session: BiSession = { cookies: [], savedAt: '', orgId: 'ORG-CAP' };
const clear = () => {
  renewalDb.prepare('DELETE FROM renewal_ops_capacity_day').run();
  renewalDb.prepare('DELETE FROM renewal_ops_capacity_snapshot').run();
};
const day = (
  dt: number,
  course: unknown,
  teachers: unknown,
  avg: unknown,
  total = 900,
  totalTeachers = 20,
  totalAvg = 45,
) => ({
  dt,
  course_minutes: course,
  teacher_num: teachers,
  avg_teacher_num: avg,
  total_course_minutes: total,
  total_teacher_num: totalTeachers,
  total_avg_teacher_num: totalAvg,
});

test('排课产能按日期区间与第一条去重，合计保留源表区间总计而不改用逐日求和', () => {
  const raw = [
    day(20261220, '255', 36, 7),
    day(20261219, 360, 36, 10),
    day(20261219, 999, 99, 99),
    day(20261218, 100, 2, 50),
    day(20270119, 100, 2, 50),
    day(20261221, 2, 1, 2),
    {
      dt: 20261222,
      course_minutes: 'bad',
      teacher_num: null,
      avg_teacher_num: undefined,
      total_course_minutes: 900,
      total_teacher_num: 20,
      total_avg_teacher_num: 45,
    },
  ];
  const mapped = mapCapacityRows(raw, '2026-12-19', '2027-01-18');
  assert.deepEqual(mapped.rows, [
    { date: '2026-12-19', scheduledHours: 360, scheduledTeachers: 36, avgTeacherHours: 10 },
    { date: '2026-12-20', scheduledHours: 255, scheduledTeachers: 36, avgTeacherHours: 7 },
    { date: '2026-12-21', scheduledHours: 2, scheduledTeachers: 1, avgTeacherHours: 2 },
    { date: '2026-12-22', scheduledHours: 0, scheduledTeachers: 0, avgTeacherHours: 0 },
  ]);
  // 逐日合计 617，但源表区间总计 900 必须原样保留。
  assert.equal(mapped.totalHours, 900);
  assert.equal(mapped.totalTeachers, 20);
  assert.equal(mapped.avgTeacherHours, 45);
  assert.deepEqual(mapCapacityRows([], '2026-12-19', '2027-01-18'), {
    rows: [],
    totalHours: 0,
    totalTeachers: 0,
    avgTeacherHours: 0,
  });
});

test('同步请求今天起 31 天并落库；失败与空结果都保留旧快照', async () => {
  clear();
  const calls: Array<{ code: string; select: Record<string, unknown>; orderBy: object[] }> = [];
  const now = new Date('2026-12-19T02:00:00.000Z'); // 北京时间 2026-12-19 10:00
  const first = await syncOpsCapacity(
    session,
    async (_session, code, select, orderBy) => {
      calls.push({ code, select, orderBy });
      return [day(20261219, 360, 36, 10, 2823, 38, 74), day(20270118, 0, 0, 0, 2823, 38, 74)];
    },
    now,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].code, OPS_CAPACITY_REPORT);
  assert.deepEqual(calls[0].select, { dt: ['20261219$$20270118'], org_id: ['ORG-CAP'], org_type: ['CAMPUS'] });
  assert.deepEqual(calls[0].orderBy, [{ key: 'dt', asc: true }]);
  assert.equal(first.rows, 2);
  assert.equal(first.totalHours, 2823);
  let live = getOpsCapacity();
  assert.equal(live.rangeFrom, '2026-12-19');
  assert.equal(live.rangeTo, '2027-01-18');
  assert.equal(live.rows.length, 2);
  assert.equal(live.rows[0].date, '2026-12-19');
  assert.equal(live.rows[0].scheduledHours, 360);
  assert.equal(live.totalTeachers, 38);
  assert.equal(live.avgTeacherHours, 74);
  assert.ok(live.fetchedAt);
  await assert.rejects(
    () =>
      syncOpsCapacity(
        session,
        async () => {
          throw new Error('排课产能接口超时');
        },
        now,
      ),
    /排课产能接口超时/,
  );
  live = getOpsCapacity();
  assert.equal(live.totalHours, 2823);
  assert.equal(live.rows.length, 2);
  const beforeEmpty = getOpsCapacity();
  const empty = await syncOpsCapacity(session, async () => [], new Date('2026-12-20T02:00:00.000Z'));
  assert.equal(empty.status, 'empty');
  assert.equal(empty.rows, 0);
  live = getOpsCapacity();
  // 空响应不覆盖：保留上次快照，范围、行数与合计都原样。
  assert.equal(live.rangeFrom, beforeEmpty.rangeFrom);
  assert.equal(live.rangeTo, beforeEmpty.rangeTo);
  assert.deepEqual(live.rows, beforeEmpty.rows);
  assert.equal(live.totalHours, beforeEmpty.totalHours);
  assert.equal(live.totalTeachers, beforeEmpty.totalTeachers);
  assert.equal(live.fetchedAt, beforeEmpty.fetchedAt);
});
