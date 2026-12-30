import './setup.js';
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  getSubjectChurnWarnings,
  subjectChurnWeeks,
  daysBetweenIso,
  STOP_DAYS,
} from '../operations/subjectChurnWarning.js';

const USER = 9421;
const OTHER = 9422;
const AS_OF = '2026-12-20';
let reportId = 0;
let emptyReportId = 0;
let otherReportId = 0;

function insertReport(userId: number, name: string, uploadedAt: string): number {
  const info = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by, uploaded_at, status) VALUES (?, ?, '2026-12', ?, ?, 'committed')",
    )
    .run(name, name, userId, uploadedAt);
  return Number(info.lastInsertRowid);
}

function balance(
  rid: number,
  studentId: string,
  name: string,
  manager: string,
  subject: string,
  status: string,
  rest: number,
  product = '1对1',
) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, subject_status, course_product, remaining_hours, change_date) VALUES (?, '2026-12-18', ?, ?, '高一', ?, 'T1', ?, ?, ?, ?, '20261101')",
    )
    .run(rid, studentId, name, manager, subject, status, product, rest);
}

function plan(
  rid: number,
  studentId: string,
  name: string,
  manager: string,
  subject: string,
  weekStart: string,
  weekEnd: string,
  opts: { hours?: number; courses?: number; status?: string; teacher?: string | null; product?: string } = {},
) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, grade, manager, teacher, subject, product_type, student_status, plan_hours, course_num, fetched_at) VALUES (?, ?, ?, ?, ?, '高一', ?, ?, ?, ?, ?, ?, ?, '2026-12-18T11:00:00.000Z')",
    )
    .run(
      rid,
      weekStart,
      weekEnd,
      studentId,
      name,
      manager,
      opts.teacher ?? null,
      subject,
      opts.product ?? '汇总',
      opts.status ?? '在读',
      opts.hours ?? 0,
      opts.courses ?? 0,
    );
}

function lesson(rid: number, studentId: string, subject: string, date: string, status = '已结算', actual = 2) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_lesson_session (report_id, lesson_date, student_id, student_name, subject, actual_hours, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(rid, date, studentId, studentId, subject, actual, status);
}

before(() => {
  initRenewalDb();
  reportId = insertReport(USER, 'subject-warning-user', '2026-12-18 10:00:00');
  // 比 reportId 更新、但没有 plan_balance：默认选批应跳过它。
  emptyReportId = insertReport(USER, 'subject-warning-empty', '2026-12-19 10:00:00');
  otherReportId = insertReport(OTHER, 'subject-warning-other', '2026-12-18 10:00:00');

  // 停课候选 fixture
  balance(reportId, 'S1', '张三', '张老师', '数学', '在读', 10); // 8 天前结算 + 无排课 → 入
  balance(reportId, 'S1', '张三', '张老师', '英语', '在读', 8); // 恰好 7 天 → 不入
  balance(reportId, 'S1', '张三', '张老师', '物理', '在读', 5); // 19 天但下周有活跃排课 → 排除
  balance(reportId, 'S2', '李四', '李老师', '数学', '停课', 6); // 仅停课 → 排除
  balance(reportId, 'S2', '李四', '李老师', '英语', '在读', 0); // 0 课时 → 排除
  balance(reportId, 'S3', '王五', '张老师', '语文', '在读', 9); // 30 天，只有过去周排课 → 入
  balance(reportId, 'S3', '王五', '张老师', '数学', '在读', 12); // 无已结算记录 → missingSettlement
  balance(reportId, 'S4', '赵六', '李老师', '化学', '在读', 7); // 多产品合并 + 「物理,化学」合并排课命中 → 排除
  balance(reportId, 'S4', '赵六', '李老师', '化学', '停课', 3, '1对多');
  balance(reportId, 'S5', '钱七', '陈老师', '生物', '在读', 4); // 本周仍有活跃排课 → 排除
  balance(reportId, 'S6', '孙八', '陈老师', '历史', '在读', 3); // 20 天，排课行 hours/courses 均为 0 → 入
  balance(reportId, 'S7', '周九', '陈老师', '地理', '在读', 6); // 下周活跃排课 → 排除

  lesson(reportId, 'S1', '数学', '2026-12-12');
  lesson(reportId, 'S1', '数学', '2026-12-19', '未结算'); // 未结算不算
  lesson(reportId, 'S1', '数学', '2026-12-18', '已结算', 0); // 实际课消 0 不算
  lesson(reportId, 'S1', '英语', '2026-12-13');
  lesson(reportId, 'S1', '物理', '2026-12-01');
  lesson(reportId, 'S2', '英语', '2026-11-01');
  lesson(reportId, 'S3', '语文', '2026-11-20');
  lesson(reportId, 'S4', '化学', '2026-12-10');
  lesson(reportId, 'S5', '生物', '2026-12-11');
  lesson(reportId, 'S6', '历史', '2026-11-30');
  lesson(reportId, 'S7', '地理', '2026-12-05');

  // 排课 fixture（用于停课排除）
  plan(reportId, 'S1', '张三', '张老师', '物理', '2026-12-21', '2026-12-27', { hours: 2, courses: 1, status: '在读' });
  plan(reportId, 'S3', '王五', '张老师', '语文', '2026-12-07', '2026-12-13', { hours: 2, courses: 1, status: '在读' }); // 过去周不算活跃
  plan(reportId, 'S4', '赵六', '李老师', '物理,化学', '2026-12-21', '2026-12-27', {
    hours: 4,
    courses: 2,
    status: '在读',
  });
  plan(reportId, 'S5', '钱七', '陈老师', '生物', '2026-12-14', '2026-12-20', { hours: 2, courses: 1, status: '在读' }); // 当周 week_end = asOf 仍算活跃
  plan(reportId, 'S6', '孙八', '陈老师', '历史', '2026-12-21', '2026-12-27', { hours: 0, courses: 0, status: '在读' }); // 非活跃排课
  plan(reportId, 'S7', '周九', '陈老师', '地理', '2026-12-21', '2026-12-27', {
    hours: 2,
    courses: 1,
    status: '待开课',
  });

  // 结课计划 fixture
  // S8 无余额记录，只用于验证结课计划按学生×科目周内合并
  plan(reportId, 'S8', '孙八', '张老师', '数学', '2026-12-14', '2026-12-20', {
    hours: 2,
    courses: 1,
    status: '结课',
    teacher: '张老师',
    product: '1对1',
  });
  plan(reportId, 'S8', '孙八', '张老师', '数学', '2026-12-14', '2026-12-20', {
    hours: 1,
    courses: 1,
    status: '结课',
    teacher: '李老师',
    product: '1对多',
  });
  plan(reportId, 'S2', '李四', '李老师', '语文,数学', '2026-12-14', '2026-12-20', {
    hours: 4,
    courses: 2,
    status: '结课',
  });
  plan(reportId, 'S3', '王五', '张老师', '英语', '2026-12-14', '2026-12-20', { hours: 2, courses: 1, status: '在读' });
  plan(reportId, 'S2', '李四', '李老师', '英语', '2026-12-21', '2026-12-27', {
    hours: 2,
    courses: 1,
    status: '结课',
    teacher: '王老师',
    product: '1对1',
  });
  plan(reportId, 'S4', '赵六', '李老师', '数学', '2026-12-07', '2026-12-13', { hours: 2, courses: 1, status: '结课' });
  plan(reportId, 'S4', '赵六', '李老师', '数学', '2026-12-28', '2027-01-03', { hours: 2, courses: 1, status: '结课' });

  // 其他账号自己的批次：验证归属隔离
  balance(otherReportId, 'O1', '别家学生', '别家学管', '数学', '在读', 5);
  plan(otherReportId, 'O1', '别家学生', '别家学管', '数学', '2026-12-21', '2026-12-27', {
    hours: 2,
    courses: 1,
    status: '结课',
    teacher: '别家老师',
  });
  lesson(otherReportId, 'O1', '数学', '2026-11-01');
});

test('日期纯函数：UTC 自然日差、周一为一周起点、严格超过 7 天的边界', () => {
  assert.equal(STOP_DAYS, 7);
  assert.equal(daysBetweenIso('2026-12-12', '2026-12-20'), 8);
  assert.equal(daysBetweenIso('2026-12-13', '2026-12-20'), 7);
  assert.deepEqual(subjectChurnWeeks('2026-12-20'), {
    thisWeek: { weekStart: '2026-12-14', weekEnd: '2026-12-20' },
    nextWeek: { weekStart: '2026-12-21', weekEnd: '2026-12-27' },
  });
  assert.deepEqual(subjectChurnWeeks('2026-12-21'), {
    thisWeek: { weekStart: '2026-12-21', weekEnd: '2026-12-27' },
    nextWeek: { weekStart: '2026-12-28', weekEnd: '2027-01-03' },
  });
  // 周日与周一跨周
  assert.notDeepEqual(subjectChurnWeeks('2026-12-20'), subjectChurnWeeks('2026-12-21'));
});

test('停课名单：在读且余额>0、已结算实际课消>0、严格超过7天且无当前/未来活跃排课', () => {
  const board = getSubjectChurnWarnings(USER, { reportId, asOf: AS_OF });
  assert.ok(board);
  assert.equal(board.reportId, reportId);
  assert.equal(board.asOf, AS_OF);
  assert.equal(board.stopDays, 7);
  assert.deepEqual(board.thisWeek, { weekStart: '2026-12-14', weekEnd: '2026-12-20' });
  assert.deepEqual(board.nextWeek, { weekStart: '2026-12-21', weekEnd: '2026-12-27' });
  assert.deepEqual(
    board.stop.map((row) => [row.studentId, row.subject, row.daysSinceSettled, row.remainingHours]),
    [
      ['S3', '语文', 30, 9],
      ['S6', '历史', 20, 3],
      ['S1', '数学', 8, 10],
    ],
  );
  const s1 = board.stop.find((row) => row.studentId === 'S1')!;
  assert.equal(s1.lastSettledDate, '2026-12-12');
  assert.equal(s1.status, '在读');
  assert.equal(s1.manager, '张老师');
  assert.equal(s1.grade, '高一');
  assert.equal(s1.snapshotAt, '2026-12-18');
  // S1 英语恰好 7 天、S2 停课/0 课时、S1 物理与 S5 生物有活跃排课、S4 化学被合并科目排课命中、S7 地理下周有排课
  for (const [id, subject] of [
    ['S1', '英语'],
    ['S1', '物理'],
    ['S2', '数学'],
    ['S2', '英语'],
    ['S4', '化学'],
    ['S5', '生物'],
    ['S7', '地理'],
  ]) {
    assert.equal(
      board.stop.some((row) => row.studentId === id && row.subject === subject),
      false,
      id + ' ' + subject + ' 不应入停课名单',
    );
  }
  // S3 数学无已结算记录：不能推断，单独计数
  assert.equal(board.stats.missingSettlement, 1);
  assert.equal(board.stats.stopPairs, 3);
  assert.equal(board.stats.stopHours, 22);
});

test('结课计划：本周/下周 student_status=结课 分组、按学生×科目周内合并，并注明仅是计划提示', () => {
  const board = getSubjectChurnWarnings(USER, { reportId, asOf: AS_OF });
  assert.ok(board);
  assert.equal(board.finish.length, 3);
  assert.equal(board.stats.finishPairs, 3);
  assert.equal(board.stats.finishHours, 9);
  assert.deepEqual(
    board.finish.map((row) => [row.finishWeek, row.weekStart, row.studentId, row.subject, row.planHours, row.status]),
    [
      ['this', '2026-12-14', 'S2', '语文,数学', 4, '结课'],
      ['this', '2026-12-14', 'S8', '数学', 3, '结课'],
      ['next', '2026-12-21', 'S2', '英语', 2, '结课'],
    ],
  );
  const merged = board.finish[1];
  assert.equal(merged.teacher, '李老师 / 张老师');
  assert.equal(merged.productType, '1对1 / 1对多');
  assert.equal(merged.courseNum, 2);
  assert.equal(merged.weekEnd, '2026-12-20');
  const next = board.finish[2];
  assert.equal(next.teacher, '王老师');
  assert.equal(next.productType, '1对1');
  assert.equal(next.weekEnd, '2026-12-27');
  // 覆盖范围与透明口径
  assert.equal(board.coverage.balanceSnapshotAt, '2026-12-18');
  assert.equal(board.coverage.planWeekEnd, '2027-01-03');
  assert.ok(board.notes.some((note) => note.includes('计划/状态提示') && note.includes('复核')));
  assert.ok(board.notes.some((note) => note.includes('严格大于 7 天')));
  assert.ok(board.notes.some((note) => note.includes('missingSettlement=1')));
});

test('批次归属：默认取本账号最新有 plan_balance 的批次，指定他账号/无余额批次返回 null', () => {
  const latest = getSubjectChurnWarnings(USER, { asOf: AS_OF });
  assert.ok(latest);
  assert.equal(latest.reportId, reportId, '应跳过没有 plan_balance 的更新批次');
  assert.equal(getSubjectChurnWarnings(USER, { reportId: otherReportId, asOf: AS_OF }), null);
  assert.equal(getSubjectChurnWarnings(USER, { reportId: emptyReportId, asOf: AS_OF }), null);
  assert.equal(getSubjectChurnWarnings(USER, { reportId: 999999, asOf: AS_OF }), null);
  assert.equal(getSubjectChurnWarnings(999999, { asOf: AS_OF }), null);

  const other = getSubjectChurnWarnings(OTHER, { reportId: otherReportId, asOf: AS_OF });
  assert.ok(other);
  assert.equal(other.reportId, otherReportId);
  // O1 下周有活跃排课（结课计划行仍属活跃排课），因此不进出停课名单，只进结课计划
  assert.deepEqual(other.stop, []);
  assert.equal(other.stats.missingSettlement, 0);
  assert.deepEqual(
    other.finish.map((row) => [row.studentId, row.subject, row.finishWeek, row.teacher]),
    [['O1', '数学', 'next', '别家老师']],
  );
  assert.equal(other.finish.length, 1);
  // 用户批次里不混入其他账号数据
  assert.equal(
    latest.stop.some((row) => row.studentId === 'O1'),
    false,
  );
  assert.equal(
    latest.finish.some((row) => row.studentId === 'O1'),
    false,
  );
});
