import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getManagerLedger } from '../operations/managerLedger.js';
import operationsRoutes from '../operations/routes.js';
import type { AuthenticatedRequest } from '../types/index.js';

const USER = 9401;
const OTHER = 9402;
let reportId = 0;
let otherReportId = 0;
let baseUrl = '';
const server = createServer((() => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as AuthenticatedRequest).userId = Number(req.headers['x-test-user'] ?? USER); next(); });
  app.use('/api/operations', operationsRoutes);
  return app;
})());

function insertReport(userId: number, name: string, uploadedAt: string): number {
  const info = renewalDb.prepare("INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by, uploaded_at, status) VALUES (?, ?, '2026-12', ?, ?, 'committed')").run(name, name, userId, uploadedAt);
  return Number(info.lastInsertRowid);
}
function register(studentId: string, name: string, managerNo: string, manager: string, status: string, rest: number) {
  renewalDb.prepare("INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, student_status, rest_quantity) VALUES (?, '2026-12-18', ?, ?, '高一', ?, ?, ?, ?)").run(reportId, studentId, name, manager, managerNo, status, rest);
}
function balance(studentId: string, subject: string, status: string, product: string, rest: number, changed: string) {
  renewalDb.prepare("INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, subject_status, course_product, remaining_hours, change_date) VALUES (?, '2026-12-18', ?, '测试', '高一', '测试学管', 'ZZ', ?, ?, ?, ?, ?)").run(reportId, studentId, subject, status, product, rest, changed);
}
function consume(studentId: string, subject: string, hours: number, month = '2026-12', managerNo = 'T1', manager = '张老师') {
  renewalDb.prepare("INSERT INTO renewal_month_consume (report_id, stat_month, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, consume_hours) VALUES (?, ?, '2026-12-18', ?, '测试', '高一', ?, ?, ?, ?)").run(reportId, month, studentId, manager, managerNo, subject, hours);
}

before(async () => {
  initRenewalDb();
  reportId = insertReport(USER, 'ledger-user', '2026-12-18 10:00:00');
  otherReportId = insertReport(OTHER, 'ledger-other-newer', '2026-12-19 10:00:00');
  register('S1', '张三', 'T1', '张老师', '在读', 10);
  register('S2', '李四', 'T1', '张老师', '停课', 5);
  register('S3', '王五', 'T2', '李老师', '待开课', 8);
  // 同科两种产品分别占余额；T1 的张老师写了两遍，展示名以在册快照优先。
  balance('S1', '数学', '在读', '1对1', 6, '20261025');
  balance('S1', '数学', '停课', '1对多', 2, '20261201');
  balance('S1', '英语', '在读', '1对1', 1, '20261001');
  balance('S2', '数学', '停课', '1对1', 5, '20261101');
  balance('S3', '英语', '待开课', '1对1', 8, '20261102');
  // 只有余额、没有在册行：剩余课时退回科目余额合计。
  balance('S6', '化学', '待开课', '1对1', 4, '20261202');
  renewalDb.prepare("UPDATE renewal_plan_balance SET manager_no = 'T2', manager = '李老师' WHERE report_id = ? AND student_id = 'S6'").run(reportId);
  consume('S1', '数学', 3);
  consume('S1', '数学', 1);
  consume('S2', '物理', 2, '2026-12', 'T1', '张老师');
  consume('S9', '英语', 1.5, '2026-12', 'T1', '张老师');
  // 上 months 的课消不混入本月，即使在同一批次里。
  consume('S1', '数学', 99, '2026-11');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});
after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

test('学管台账：学管→学生→学生×科目，不把同科产品余额或课消重复加总', () => {
  const ledger = getManagerLedger(USER);
  assert.ok(ledger);
  assert.equal(ledger.reportId, reportId);
  assert.equal(ledger.month, '2026-12');
  assert.equal(ledger.snapshotAt, '2026-12-18');
  assert.deepEqual(ledger.totals, { students: 5, registerStudents: 3, balanceStudents: 4, consumeStudents: 3, subjectCount: 5, balanceRows: 6, consumeRows: 4, pendingSubjects: 2, restHours: 27, subjectRestHours: 26, unallocatedHours: 1, consumeHours: 7.5 });
  assert.equal(ledger.managers.length, 2);
  const [t1, t2] = ledger.managers;
  assert.equal(t1.managerName, '张老师');
  assert.deepEqual([t1.students, t1.inClassStudents, t1.stopStudents, t1.pendingStudents, t1.unknownStatusStudents], [3, 1, 1, 0, 1]);
  assert.deepEqual([t1.subjectCount, t1.pendingSubjects, t1.restHours, t1.subjectRestHours, t1.unallocatedHours], [3, 0, 15, 14, 1]);
  assert.deepEqual([t1.consumeHours, t1.consumeStudents, t1.consumeSubjectCount, t1.avgConsumeHours], [7.5, 3, 3, 2.5]);
  assert.equal(t2.managerName, '李老师');
  assert.deepEqual([t2.students, t2.pendingStudents, t2.pendingSubjects, t2.restHours, t2.subjectRestHours, t2.consumeHours, t2.avgConsumeHours], [2, 1, 2, 12, 12, 0, null]);

  const s1 = ledger.students.find(s => s.studentId === 'S1')!;
  assert.deepEqual([s1.status, s1.restHours, s1.subjectCount, s1.subjectRestHours, s1.unallocatedHours, s1.consumeHours, s1.consumeSubjectCount], ['在读', 10, 2, 9, 1, 4, 1]);
  const math = s1.subjects.find(s => s.subject === '数学')!;
  assert.equal(math.remainingHours, 8);
  assert.deepEqual(math.statuses, ['停课', '在读']);
  assert.deepEqual(math.productTypes, ['1对1', '1对多']);
  assert.equal(math.lastChangeDate, '20261201');
  assert.equal(math.consumeHours, 4);

  const s2 = ledger.students.find(s => s.studentId === 'S2')!;
  assert.equal(s2.subjects.find(s => s.subject === '物理')?.consumeHours, 2);
  assert.equal(s2.subjects.find(s => s.subject === '物理')?.remainingHours, null);
  assert.equal(s2.consumeSubjectCount, 1);
  const s6 = ledger.students.find(s => s.studentId === 'S6')!;
  assert.equal(s6.restHoursSource, 'subject-sum');
  assert.equal(s6.restHours, 4);
  assert.equal(s6.unallocatedHours, 0);
  const s9 = ledger.students.find(s => s.studentId === 'S9')!;
  assert.deepEqual([s9.status, s9.restHours, s9.restHoursSource, s9.subjectCount, s9.consumeHours], ['未知', null, 'none', 0, 1.5]);
});

test('学管台账：只能读自己的批次，指定别人的批次返回空', () => {
  assert.equal(getManagerLedger(USER, otherReportId), null);
  assert.equal(getManagerLedger(USER, reportId)?.reportId, reportId);
});

test('学管台账接口：返回 ledger，非法 reportId 返回 400', async () => {
  const ok = await fetch(baseUrl + '/api/operations/manager-ledger');
  assert.equal(ok.status, 200);
  const payload = await ok.json() as { ledger: { reportId: number; totals: { students: number } } };
  assert.equal(payload.ledger.reportId, reportId);
  assert.equal(payload.ledger.totals.students, 5);
  const rejected = await fetch(baseUrl + '/api/operations/manager-ledger?reportId=abc');
  assert.equal(rejected.status, 400);
  const other = await fetch(baseUrl + '/api/operations/manager-ledger?reportId=' + otherReportId);
  assert.equal(other.status, 200);
  assert.deepEqual(await other.json(), { ledger: null });
});
