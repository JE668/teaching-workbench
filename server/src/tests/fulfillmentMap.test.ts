import './setup.js';
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getFulfillmentMap, getFulfillmentMonths } from '../operations/fulfillmentMap.js';

const OWNER = 7901;
const OTHER = 7902;
const MONTH = '2026-12';
const SNAP = '2026-12-16';
type AddOpts = {
  snapshot?: string;
  time?: string | null;
  hours?: number | null;
  studentId?: string | null;
  studentName?: string;
  subject?: string;
  manager?: string | null;
  attended?: number;
  charged?: number;
  teacherAt?: string | null;
  paidAt?: string | null;
  product?: string;
};
const add = (date: string, opts: AddOpts = {}) => {
  const snapshot = opts.snapshot ?? SNAP;
  const hours = opts.hours === undefined ? 2 : opts.hours;
  const time = opts.time === undefined ? '09:00 - 11:00' : opts.time;
  renewalDb
    .prepare(
      'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_id, course_date, course_time, duration_hours, student_id, student_name, grade, subject, product_type, teacher_name, manager_name, teacher_attend_at, manager_audit_at, paid_at, attended, charged) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      OWNER,
      MONTH,
      snapshot,
      snapshot + 'T00:00:00.000Z',
      'C-' + date + '-' + (opts.studentName ?? '甲'),
      date,
      time,
      hours,
      opts.studentId === undefined ? 'S-' + (opts.studentName ?? '甲') : opts.studentId,
      opts.studentName ?? '学生甲',
      '高一',
      opts.subject ?? '数学',
      opts.product ?? '1对1',
      '老师甲',
      opts.manager === undefined ? '学管甲' : opts.manager,
      opts.teacherAt === undefined ? '2026-12-02 10:00:00' : opts.teacherAt,
      null,
      opts.paidAt === undefined ? null : opts.paidAt,
      opts.attended ?? 0,
      opts.charged ?? 0,
    );
};
const now = new Date('2026-12-16T09:00:00+08:00');
const pair = (map: NonNullable<ReturnType<typeof getFulfillmentMap>>, name: string, subject = '数学') =>
  map.rows.find((row) => row.studentName === name && row.subject === subject)!;

before(() => {
  initRenewalDb();
  renewalDb.prepare('DELETE FROM renewal_personal_attendance WHERE owner_id IN (?, ?)').run(OWNER, OTHER);
  // 完整履约：已提交、已确认且扣费日不晚于基准日。
  add('2026-12-01', { studentName: '全履约', paidAt: '2026-12-01 12:00:00', attended: 1, charged: 1 });
  // 各类未完成状态。S2 的已考勤但扣费日期晚于回看日，只能算已考勤待扣费。
  add('2026-12-08', { studentName: '状态生', subject: '数学', attended: 1, charged: 1, paidAt: '2026-12-09 12:00:00' });
  add('2026-12-09', {
    studentName: '状态生',
    subject: '数学',
    time: '09:00 - 10:30',
    hours: 1.5,
    attended: 1,
    charged: 0,
    paidAt: null,
  });
  add('2026-12-10', { studentName: '状态生', subject: '数学', teacherAt: null, attended: 0, charged: 0 });
  add('2026-12-11', { studentName: '状态生', subject: '数学', attended: 0, charged: 0 });
  add('2026-12-16', {
    studentName: '状态生',
    subject: '数学',
    teacherAt: null,
    attended: 0,
    charged: 0,
    manager: '学管乙',
    product: '1对多',
  });
  add('2026-12-20', { studentName: '状态生', subject: '数学', teacherAt: null, attended: 0, charged: 0 });
  add('2026-12-15', {
    studentName: '状态生',
    subject: '数学',
    time: '11:00 - 11:30',
    hours: 0.5,
    attended: 1,
    charged: 1,
    paidAt: '2026-12-20 10:00:00',
  });
  // 缺少课程时长：节次仍计入，不伪造 0 小时。
  add('2026-12-09', { studentName: '缺时长', subject: '英语', time: null, hours: null, teacherAt: null });
  // 旧快照中的已扣费记录不能覆盖最新快照。
  add('2026-12-08', {
    snapshot: '2026-12-09',
    studentName: '全履约',
    paidAt: '2026-12-08 12:00:00',
    attended: 1,
    charged: 1,
  });
  // 本月收尾：所有已排课已扣费；另有未来排课的对照，以及仍有今日待确认的对照。
  add('2026-12-01', {
    studentName: '本月收尾',
    subject: '物理',
    paidAt: '2026-12-01 12:00:00',
    attended: 1,
    charged: 1,
  });
  add('2026-12-02', {
    studentName: '本月收尾',
    subject: '物理',
    paidAt: '2026-12-02 12:00:00',
    attended: 1,
    charged: 1,
  });
  add('2026-12-01', {
    studentName: '未来仍有课',
    subject: '物理',
    paidAt: '2026-12-01 12:00:00',
    attended: 1,
    charged: 1,
  });
  add('2026-12-20', { studentName: '未来仍有课', subject: '物理', teacherAt: null });
  add('2026-12-01', {
    studentName: '今日待确认',
    subject: '化学',
    paidAt: '2026-12-01 12:00:00',
    attended: 1,
    charged: 1,
  });
  add('2026-12-16', { studentName: '今日待确认', subject: '化学', teacherAt: null });
});

test('履约地图按学生ID×科目×自然周汇总，逐节区分完成、待扣费、两类逾期、今日待确认与未来排课', () => {
  const map = getFulfillmentMap(OWNER, MONTH, { asOf: '2026-12-16', now })!;
  assert.equal(map.snapshotDate, SNAP);
  assert.equal(map.asOf, '2026-12-16');
  assert.deepEqual(
    map.weeks.map((week) => week.label),
    ['11-30–12-06', '12-07–12-13', '12-14–12-20', '12-21–12-27', '12-28–01-03'],
  );
  const row = pair(map, '状态生');
  assert.equal(row.status, 'overdue');
  assert.equal(row.manager, '学管甲');
  assert.deepEqual(row.productTypes, ['1对1', '1对多']);
  assert.equal(row.sessions.length, 7);
  const byDate = (date: string, time?: string) =>
    row.sessions.find((item) => item.date === date && (!time || item.time === time))!;
  assert.equal(byDate('2026-12-08').state, 'fulfilled');
  assert.equal(byDate('2026-12-09').state, 'pending_charge');
  assert.equal(byDate('2026-12-15').state, 'pending_charge', '扣费时间晚于回看日不算已扣费');
  assert.equal(byDate('2026-12-10').state, 'overdue_attendance');
  assert.equal(byDate('2026-12-11').state, 'overdue_confirm');
  assert.equal(byDate('2026-12-16').state, 'pending_today');
  assert.equal(byDate('2026-12-20').state, 'scheduled');
  assert.deepEqual(
    row.cells.map((cell) => cell.status),
    ['no_class', 'overdue', 'pending_charge', 'no_class', 'no_class'],
  );
  assert.deepEqual(
    {
      due: row.dueSessions,
      charged: row.chargedSessions,
      chargedHours: row.chargedHours,
      pending: row.pendingChargeSessions,
      pendingHours: row.pendingChargeHours,
      overdue: row.overdueSessions,
      overdueAttendance: row.overdueAttendanceSessions,
      overdueConfirm: row.overdueConfirmSessions,
      overdueHours: row.overdueHours,
      today: row.pendingTodaySessions,
      upcoming: row.upcomingSessions,
      upcomingHours: row.upcomingHours,
      scheduled: row.scheduledSessions,
      scheduledHours: row.scheduledHours,
      missing: row.missingDurationSessions,
    },
    {
      due: 6,
      charged: 1,
      chargedHours: 2,
      pending: 2,
      pendingHours: 2,
      overdue: 2,
      overdueAttendance: 1,
      overdueConfirm: 1,
      overdueHours: 4,
      today: 1,
      upcoming: 1,
      upcomingHours: 2,
      scheduled: 7,
      scheduledHours: 12,
      missing: 0,
    },
  );
  assert.equal(row.monthClosing, false);
  // 旧快照忽略：全履约的 12-08 已扣费不在最新快照，不能出现在逐节列表。
  const full = pair(map, '全履约');
  assert.deepEqual(
    full.sessions.map((item) => item.date),
    ['2026-12-01'],
  );
  assert.equal(full.status, 'fulfilled');
  assert.equal(full.monthClosing, true);
  const missing = pair(map, '缺时长', '英语');
  assert.equal(missing.sessions[0].hours, null);
  assert.equal(missing.overdueSessions, 1);
  assert.equal(missing.missingDurationSessions, 1);
  assert.equal(missing.overdueHours, 0);
  assert.equal(map.stats.missingDurationSessions, 1);
  assert.equal(map.stats.pairs, 6);
  assert.equal(map.stats.students, 6);
  assert.equal(map.stats.chargedRatePct, Math.round((map.stats.chargedHours / map.stats.dueHours) * 10000) / 100);
  assert.ok(map.notes.some((note) => note.includes('不等于') || note.includes('不等同')));
});

test('收尾标签只针对截至基准日已全部扣费且之后无排课的科次，不把未来课或今日待确认当作收尾', () => {
  const map = getFulfillmentMap(OWNER, MONTH, { asOf: '2026-12-16', now })!;
  assert.equal(pair(map, '本月收尾', '物理').monthClosing, true);
  assert.equal(pair(map, '全履约').monthClosing, true);
  assert.equal(pair(map, '未来仍有课', '物理').monthClosing, false);
  assert.equal(pair(map, '未来仍有课', '物理').status, 'in_progress');
  assert.equal(pair(map, '今日待确认', '化学').monthClosing, false);
  assert.equal(pair(map, '今日待确认', '化学').status, 'pending_today');
  assert.equal(map.stats.closingPairs, 2);
  // 回看 12-08：状态生的课尚未到，均不能提前算逾期；当日那节为今日待确认。
  const earlier = getFulfillmentMap(OWNER, MONTH, { asOf: '2026-12-08', now })!;
  const state = pair(earlier, '状态生');
  assert.deepEqual(
    state.sessions.map((item) => item.state),
    ['pending_charge', 'scheduled', 'scheduled', 'scheduled', 'scheduled', 'scheduled', 'scheduled'],
  );
  assert.equal(earlier.stats.overdueSessions, 0);
});

test('缺学生ID单独归组、空科目不丢行；基准日取回看日、当前日与快照日的较早者；跨账号隔离', () => {
  add('2026-12-10', { studentName: '无编号', studentId: null, subject: '  ', teacherAt: null });
  add('2026-12-10', { studentName: '无编号', studentId: null, subject: '', teacherAt: null });
  const map = getFulfillmentMap(OWNER, MONTH, { asOf: '2027-01-02', now: new Date('2026-12-25T09:00:00+08:00') })!;
  assert.equal(map.asOf, SNAP, '不能越过最新快照的日期宣称未来课已到');
  const orphan = map.rows.find((row) => row.studentName === '无编号' && row.subject === '（未填写科目）')!;
  assert.equal(orphan.studentId, null);
  assert.equal(orphan.scheduledSessions, 2);
  assert.equal(orphan.overdueSessions, 2);
  assert.equal(orphan.pendingTodaySessions, 0);
  assert.equal(getFulfillmentMap(OWNER, '2026-13', { now }), null);
  assert.equal(getFulfillmentMonths(OWNER).length, 1);
  assert.equal(getFulfillmentMonths(OWNER)[0].month, MONTH);
  assert.equal(getFulfillmentMonths(OWNER)[0].snapshotDate, SNAP);
  assert.equal(getFulfillmentMonths(OWNER)[0].rows, 17, '最新快照 17 行，较早快照 1 行仍留在库里但不进地图');
  assert.equal(getFulfillmentMap(OTHER, MONTH, { now }), null);
  assert.deepEqual(getFulfillmentMonths(OTHER), []);
});
