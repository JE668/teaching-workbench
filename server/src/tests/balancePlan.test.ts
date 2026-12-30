import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getBalanceGapBoard, balanceGapWeeks } from '../operations/balancePlan.js';
import operationsRoutes from '../operations/routes.js';
import type { AuthenticatedRequest } from '../types/index.js';

const USER = 9411;
const OTHER = 9412;
let reportId = 0;
let otherReportId = 0;
let baseUrl = '';
const server = createServer(
  (() => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as AuthenticatedRequest).userId = Number(req.headers['x-test-user'] ?? USER);
      next();
    });
    app.use('/api/operations', operationsRoutes);
    return app;
  })(),
);

function insertReport(userId: number, name: string): number {
  const info = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by, uploaded_at, status) VALUES (?, ?, '2026-12', ?, '2026-12-18 10:00:00', 'committed')",
    )
    .run(name, name, userId);
  return Number(info.lastInsertRowid);
}
function register(studentId: string, name: string, managerNo: string, manager: string, status: string, rest: number) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, student_status, rest_quantity) VALUES (?, '2026-12-18', ?, ?, '高一', ?, ?, ?, ?)",
    )
    .run(reportId, studentId, name, manager, managerNo, status, rest);
}
function balance(studentId: string, subject: string, status: string, rest: number) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, subject_status, course_product, remaining_hours, change_date) VALUES (?, '2026-12-18', ?, '测试', '高一', '张老师', 'T1', ?, ?, '1对1', ?, '20261201')",
    )
    .run(reportId, studentId, subject, status, rest);
}
function plan(studentId: string, subject: string, weekStart: string, hours: number, courses: number) {
  const weekEnd = weekStart === '2026-12-14' ? '2026-12-20' : '2026-12-27';
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, subject, plan_hours, course_num, fetched_at) VALUES (?, ?, ?, ?, '测试', ?, ?, ?, '2026-12-18T11:00:00.000Z')",
    )
    .run(reportId, weekStart, weekEnd, studentId, subject, hours, courses);
}

before(async () => {
  initRenewalDb();
  reportId = insertReport(USER, 'balance-plan-user');
  otherReportId = insertReport(OTHER, 'balance-plan-other');
  register('S1', '张三', 'T1', '张老师', '在读', 10);
  register('S2', '李四', 'T1', '张老师', '在读', 7);
  register('S3', '王五', 'T1', '张老师', '在读', 8);
  register('S4', '赵六', 'T2', '李老师', '停课', 6);
  register('S5', '钱七', 'T3', '陈老师', '待开课', 5);
  balance('S1', '数学', '在读', 8);
  balance('S1', '英语', '在读', 1);
  balance('S2', '数学', '在读', 5);
  balance('S2', '英语', '在读', 2);
  balance('S3', '数学', '在读', 3);
  balance('S3', '英语', '在读', 4);
  balance('S4', '数学', '停课', 6);
  balance('S5', '英语', '待开课', 5);
  plan('S1', '数学', '2026-12-14', 2, 1);
  plan('S1', '英语', '2026-12-14', 0, 0);
  plan('S2', '物理,数学', '2026-12-14', 4, 2);
  plan('S2', '数学,物理', '2026-12-21', 4, 2);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('排课周：周一为一周起点，周日仍属本周', () => {
  assert.deepEqual(balanceGapWeeks('2026-12-19'), {
    thisWeek: { weekStart: '2026-12-14', weekEnd: '2026-12-20' },
    nextWeek: { weekStart: '2026-12-21', weekEnd: '2026-12-27' },
  });
  assert.deepEqual(balanceGapWeeks('2026-12-20'), balanceGapWeeks('2026-12-19'));
  assert.deepEqual(balanceGapWeeks('2026-12-21'), {
    thisWeek: { weekStart: '2026-12-21', weekEnd: '2026-12-27' },
    nextWeek: { weekStart: '2026-12-28', weekEnd: '2027-01-03' },
  });
});

test('余额排课缺口：两周均未排的余额科次、多科合并排课与三类学生分组', () => {
  const board = getBalanceGapBoard(USER, reportId, '2026-12-19');
  assert.ok(board);
  assert.equal(board.status, 'ready');
  assert.equal(board.reportId, reportId);
  assert.deepEqual(board.missingWeeks, []);
  assert.equal(board.coverage.thisWeek.rows, 3);
  assert.equal(board.coverage.thisWeek.activeRows, 2);
  assert.equal(board.coverage.nextWeek.rows, 1);
  assert.equal(board.coverage.nextWeek.fetchedAt, '2026-12-18T11:00:00.000Z');
  assert.deepEqual(board.totals, {
    studentsWithPositiveBalance: 5,
    positiveSubjects: 8,
    inClassBalanceStudents: 3,
    stoppedBalanceStudents: 1,
    pendingBalanceStudents: 1,
    inClassMissingStudents: 3,
    inClassCompleteMissingStudents: 1,
    inClassMissingSubjects: 4,
    inClassMissingHours: 10,
    inClassCompleteMissingHours: 7,
    stoppedMissingStudents: 1,
    stoppedMissingSubjects: 1,
    stoppedMissingHours: 6,
    pendingMissingStudents: 1,
    pendingMissingSubjects: 1,
    pendingMissingHours: 5,
  });
  assert.deepEqual(
    board.students.map((item) => [item.studentId, item.missingSubjectCount, item.missingHours, item.completeMissing]),
    [
      ['S3', 2, 7, true],
      ['S2', 1, 2, false],
      ['S1', 1, 1, false],
      ['S4', 1, 6, true],
      ['S5', 1, 5, true],
    ],
  );

  const s1 = board.students.find((item) => item.studentId === 'S1')!;
  assert.deepEqual(
    s1.missingSubjects.map((item) => [item.subject, item.remainingHours]),
    [['英语', 1]],
  );
  assert.equal(s1.thisWeekPlanHours, 2);
  assert.equal(s1.nextWeekPlanHours, 0);

  // S2 的排课行把「物理,数学」合并：数学应判已排，整行 4h 只计一次，不能按两科各算 4h。
  const s2 = board.students.find((item) => item.studentId === 'S2')!;
  assert.equal(s2.completeMissing, false);
  assert.deepEqual(
    s2.missingSubjects.map((item) => item.subject),
    ['英语'],
  );
  assert.deepEqual([s2.positiveSubjectCount, s2.thisWeekPlanHours, s2.nextWeekPlanHours], [2, 4, 4]);

  assert.equal(board.managers.length, 3);
  assert.deepEqual(
    [
      board.managers[0].managerName,
      board.managers[0].inClassBalanceStudents,
      board.managers[0].inClassMissingStudents,
      board.managers[0].inClassCompleteMissingStudents,
      board.managers[0].inClassMissingSubjects,
      board.managers[0].inClassMissingHours,
    ],
    ['张老师', 3, 3, 1, 4, 10],
  );
  assert.deepEqual(
    [board.managers[1].managerName, board.managers[1].stoppedMissingSubjects, board.managers[1].stoppedMissingHours],
    ['李老师', 1, 6],
  );
  assert.deepEqual(
    [board.managers[2].managerName, board.managers[2].pendingMissingSubjects, board.managers[2].pendingMissingHours],
    ['陈老师', 1, 5],
  );
});

test('余额排课缺口：缺任一周快照时等待，不把没有快照误报成两周未排', () => {
  const board = getBalanceGapBoard(USER, reportId, '2026-12-28');
  assert.ok(board);
  assert.equal(board.status, 'waiting');
  assert.deepEqual(board.missingWeeks, ['2026-12-28', '2027-01-04']);
  assert.equal(board.students.length, 0);
  assert.equal(board.managers.length, 0);
  assert.equal(board.totals.inClassMissingSubjects, 0);
  assert.equal(board.coverage.thisWeek.ready, false);
});

test('余额排课接口：只能读自己的批次，非法 reportId 返回 400', async () => {
  assert.equal(getBalanceGapBoard(USER, otherReportId, '2026-12-19'), null);
  const ok = await fetch(baseUrl + '/api/operations/balance-plan');
  assert.equal(ok.status, 200);
  const payload = (await ok.json()) as { board: { reportId: number; status: string } };
  assert.equal(payload.board.reportId, reportId);
  assert.ok(payload.board.status === 'ready' || payload.board.status === 'waiting');
  const rejected = await fetch(baseUrl + '/api/operations/balance-plan?reportId=xyz');
  assert.equal(rejected.status, 400);
  const other = await fetch(baseUrl + '/api/operations/balance-plan?reportId=' + otherReportId);
  assert.equal(other.status, 200);
  assert.deepEqual(await other.json(), { board: null });
});
