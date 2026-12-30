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
  getTeacherIncomeOverview,
  listTeacherIncomeMonths,
  type TeacherIncomeOverview,
} from '../operations/teacherIncome.js';

const MONTH = '2099-12';
const REPORT = 987654321;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = 9876;
  next();
});
app.use('/api/operations', operationsRoutes);
let server: Server;
let baseUrl = '';

interface Fixture {
  id: string;
  no: string;
  name: string;
  dept: string;
  kind: 'month' | 'day';
  day?: string;
  total: number;
  one?: number;
}
function add(f: Fixture) {
  renewalDb
    .prepare(
      `INSERT OR REPLACE INTO renewal_teacher_income
    (owner_id, period_kind, period_key, stat_month, teacher_id, teacher_no, teacher_name, line_name, department_name, campus_name,
     one_on_one, otm_exam, otm_quality, small_exam, small_quality, elite, total, fetched_at)
    VALUES (9876, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      f.kind,
      f.kind === 'month' ? MONTH : f.day,
      MONTH,
      f.id,
      f.no,
      f.name,
      '测试岗位',
      f.dept,
      '测试学习中心',
      f.one ?? 0,
      0,
      0,
      0,
      0,
      Math.max(0, f.total - (f.one ?? 0)),
      f.total,
      '2099-12-18T00:00:00.000Z',
    );
}
before(async () => {
  initRenewalDb();
  renewalDb.prepare("DELETE FROM renewal_teacher_income WHERE teacher_id LIKE 'ti-test-%'").run();
  renewalDb.prepare('DELETE FROM renewal_subject_detail WHERE report_id = ?').run(REPORT);
  renewalDb
    .prepare(
      "INSERT OR IGNORE INTO renewal_report (id, file_name, stat_month, uploaded_by, status) VALUES (?, 'test-teacher-income.xlsx', ?, 9876, 'completed')",
    )
    .run(REPORT, MONTH);
  const subject = renewalDb.prepare(
    'INSERT INTO renewal_subject_detail (report_id, student_id, student_name, teacher, teacher_no, subject_group) VALUES (?, ?, ?, ?, ?, ?)',
  );
  subject.run(REPORT, 'student-a', '测试甲', '数学张老师', 'TI-T1', '数学组');
  subject.run(REPORT, 'student-a', '测试甲', '冲突赵老师', 'TI-T4', '数学组');
  subject.run(REPORT, 'student-b', '测试乙', '冲突赵老师', 'TI-T4', '理综组');
  add({
    id: 'ti-test-1',
    no: 'TI-T1',
    name: '数学张老师',
    dept: '小榄龙山学习中心',
    kind: 'month',
    total: 100,
    one: 70,
  });
  add({ id: 'ti-test-2', no: 'TI-T2', name: '英语李老师', dept: '初中英语产品部', kind: 'month', total: 200, one: 90 });
  add({
    id: 'ti-test-3',
    no: 'TI-T3',
    name: '待归类王老师',
    dept: '小榄龙山学习中心',
    kind: 'month',
    total: 50,
    one: 10,
  });
  add({ id: 'ti-test-4', no: 'TI-T4', name: '冲突赵老师', dept: '高中数学产品部', kind: 'month', total: 0 });
  add({
    id: 'ti-test-1',
    no: 'TI-T1',
    name: '数学张老师',
    dept: '小榄龙山学习中心',
    kind: 'day',
    day: MONTH + '-01',
    total: 70,
    one: 50,
  });
  add({
    id: 'ti-test-1',
    no: 'TI-T1',
    name: '数学张老师',
    dept: '小榄龙山学习中心',
    kind: 'day',
    day: MONTH + '-02',
    total: 30,
    one: 20,
  });
  add({
    id: 'ti-test-2',
    no: 'TI-T2',
    name: '英语李老师',
    dept: '初中英语产品部',
    kind: 'day',
    day: MONTH + '-01',
    total: 200,
    one: 90,
  });
  add({
    id: 'ti-test-3',
    no: 'TI-T3',
    name: '待归类王老师',
    dept: '小榄龙山学习中心',
    kind: 'day',
    day: MONTH + '-02',
    total: 50,
    one: 10,
  });
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});
after(async () => {
  server.close();
  await once(server, 'close');
  renewalDb.prepare("DELETE FROM renewal_teacher_income WHERE teacher_id LIKE 'ti-test-%'").run();
  renewalDb.prepare('DELETE FROM renewal_subject_detail WHERE report_id = ?').run(REPORT);
  renewalDb.prepare('DELETE FROM renewal_report WHERE id = ?').run(REPORT);
});

test('教师营收科组分档：明细唯一归属优先，部门名称兜底，冲突/缺档透明保留', () => {
  assert.ok(listTeacherIncomeMonths(9876).includes(MONTH));
  const overview = getTeacherIncomeOverview(MONTH, undefined, 9876)!;
  assert.equal(overview.total, 350);
  assert.equal(overview.teacherCount, 4);
  assert.match(overview.scopeNote, /不是教师个人薪资/);
  assert.deepEqual(
    overview.rows.map((r) => [r.teacherName, r.total, r.group, r.groupSource]),
    [
      ['英语李老师', 200, '文科组', 'department'],
      ['数学张老师', 100, '数学组', 'subject_detail'],
      ['待归类王老师', 50, '未归类', 'unclassified'],
      ['冲突赵老师', 0, '归属待确认', 'ambiguous'],
    ],
  );
  assert.deepEqual(
    overview.byGroup.map((g) => [g.group, g.total, g.teachers, g.share]),
    [
      ['数学组', 100, 1, 28.57],
      ['文科组', 200, 1, 57.14],
      ['归属待确认', 0, 1, 0],
      ['未归类', 50, 1, 14.29],
    ],
  );
  assert.equal(
    overview.byGroup.reduce((s, g) => s + g.total, 0),
    overview.total,
  );
  assert.deepEqual(
    overview.rows.reduce((sums, r) => [sums[0] + r.oneOnOne, sums[1] + r.eliteClass, sums[2] + r.total], [0, 0, 0]),
    [170, 180, 350],
  );
  assert.equal(getTeacherIncomeOverview('2099-11', undefined, 9876), null);
});

test('教师营收按日与按月互不混算：同日汇总，月合计等于逐日合计', () => {
  const monthly = getTeacherIncomeOverview(MONTH, undefined, 9876)!;
  assert.deepEqual(monthly.dates, [MONTH + '-02', MONTH + '-01']);
  const day = getTeacherIncomeOverview(MONTH, MONTH + '-01', 9876)!;
  assert.equal(day.date, MONTH + '-01');
  assert.equal(day.total, 270);
  assert.deepEqual(
    day.rows.map((r) => [r.teacherName, r.total]),
    [
      ['英语李老师', 200],
      ['数学张老师', 70],
    ],
  );
  const dayTwo = getTeacherIncomeOverview(MONTH, MONTH + '-02', 9876)!;
  assert.equal(dayTwo.total, 80);
  assert.equal(
    dayTwo.rows.reduce((s, r) => s + r.total, 0),
    80,
  );
  assert.equal(day.total + dayTwo.total, monthly.total);
});

test('教师营收 HTTP：月、日、日期跨月 400、缺数据 404', async () => {
  let res = await fetch(baseUrl + '/api/operations/teacher-income?month=' + MONTH);
  assert.equal(res.status, 200);
  let body = (await res.json()) as { overview: TeacherIncomeOverview };
  assert.equal(body.overview.total, 350);
  assert.equal(body.overview.byGroup.length, 4);
  res = await fetch(baseUrl + '/api/operations/teacher-income?month=' + MONTH + '&date=' + MONTH + '-01');
  assert.equal(res.status, 200);
  body = (await res.json()) as { overview: TeacherIncomeOverview };
  assert.equal(body.overview.total, 270);
  assert.equal(body.overview.rows.length, 2);
  for (const q of ['month=bad', 'month=' + MONTH + '&date=2026-02-30x', 'month=' + MONTH + '&date=2099-11-01']) {
    res = await fetch(baseUrl + '/api/operations/teacher-income?' + q);
    assert.equal(res.status, 400);
  }
  for (const q of ['month=2099-11', 'month=' + MONTH + '&date=' + MONTH + '-03']) {
    res = await fetch(baseUrl + '/api/operations/teacher-income?' + q);
    assert.equal(res.status, 404);
  }
});
