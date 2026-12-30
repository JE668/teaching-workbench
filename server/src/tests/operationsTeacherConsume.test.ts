import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  aggregateTeacherConsumeMonth,
  getOpsTeacherConsume,
  teacherConsumeGroupOf,
} from '../operations/teacherConsume.js';

initRenewalDb();
const raw = (over: Record<string, unknown> = {}) => ({
  stat_month: '2026-12',
  teacher: '张老师',
  teacher_no: 'T1',
  subject: '数学',
  product_type: '1对1',
  student_id: 'S1',
  consume_hours: 2,
  fetched_at: '2026-12-18T10:00:00.000Z',
  ...over,
});

test('教师课消只保留个性化：班课/其他整行排除，按姓名+工号聚合、学生去重、科目归组', () => {
  const month = aggregateTeacherConsumeMonth('2026-12', [
    raw(),
    raw({ student_id: 'S1', subject: '数学', consume_hours: '3.5' }),
    raw({ student_id: 'S2', subject: '英语', product_type: '1对多', consume_hours: 4 }),
    raw({ student_id: 'S2', subject: '体育', product_type: '其他', consume_hours: 1 }),
    raw({
      student_id: 'S3',
      teacher: '李老师',
      teacher_no: 'T2',
      subject: '物理',
      product_type: '1对多',
      consume_hours: 3,
      fetched_at: '2026-12-19T08:00:00.000Z',
    }),
    raw({
      student_id: 'S4',
      teacher: '李老师',
      teacher_no: 'T3',
      subject: '化学',
      product_type: '1对1',
      consume_hours: 1,
    }),
    raw({ teacher: '  ', consume_hours: 99 }),
  ] as never)!;
  assert.equal(month.hours, 13.5, '体育其他产品 1h 不进合计');
  assert.equal(month.oneOnOneHours, 6.5, '张老师 5.5 + 李老师化学 1');
  assert.equal(month.oneToManyHours, 7, '张老师英语 4 + 李老师物理 3');
  assert.equal(month.teachers, 3);
  assert.equal(month.students, 4);
  assert.equal(month.records, 5, '只计纳入的 1对1 / 1对多明细，排除其他产品与空教师');
  assert.equal(month.fetchedAt, '2026-12-19T08:00:00.000Z');
  const zhang = month.rows.find((row) => row.teacher === '张老师')!;
  assert.deepEqual(zhang, {
    teacher: '张老师',
    teacherNo: 'T1',
    groups: ['数学组', '文科组'],
    subjects: ['数学', '英语'],
    hours: 9.5,
    oneOnOneHours: 5.5,
    oneToManyHours: 4,
    otherHours: 0,
    students: 2,
  });
  // 同名但不同工号不能直接并成一个人。
  assert.equal(month.rows.filter((row) => row.teacher === '李老师').length, 2);
  const groups = Object.fromEntries(month.byGroup.map((group) => [group.group, group]));
  assert.deepEqual(Object.keys(groups), ['数学组', '理综组', '文科组']);
  assert.equal(groups['数学组'].hours, 5.5);
  assert.equal(groups['数学组'].oneOnOneHours, 5.5);
  assert.equal(groups['数学组'].share, 40.7);
  assert.equal(groups['理综组'].hours, 4);
  assert.equal(groups['理综组'].teachers, 2);
  assert.equal(groups['文科组'].oneToManyHours, 4);
  assert.equal(groups['其他/未归类'], undefined, '只有其他产品的科目组不得出现在结果中');
  assert.equal(aggregateTeacherConsumeMonth('2026-12', [raw({ teacher: null })] as never), null);
  assert.equal(teacherConsumeGroupOf('政治'), '文科组');
  assert.equal(teacherConsumeGroupOf(null), '其他/未归类');
});

test('月度明细同月多份报告只取最新一份，并跳过没有教师姓名的月份', async () => {
  const ids: number[] = [];
  const addReport = (month: string, fileName: string) => {
    const info = renewalDb
      .prepare("INSERT INTO renewal_report (file_name, stat_month, status, uploaded_by) VALUES (?, ?, 'committed', 1)")
      .run(fileName, month);
    const id = Number(info.lastInsertRowid);
    ids.push(id);
    return id;
  };
  const oldId = addReport('2026-11', 'old-consume');
  const newId = addReport('2026-11', 'new-consume');
  const decId = addReport('2026-12', 'dec-consume');
  const emptyId = addReport('2026-10', 'empty-teacher');
  try {
    const insert = renewalDb.prepare(
      'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, subject, teacher, teacher_no, product_type, consume_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insert.run(oldId, '2026-11', 'S1', '数学', '旧老师', 'OLD', '1对1', 100, '2026-12-01T00:00:00.000Z');
    insert.run(newId, '2026-11', 'S1', '数学', '新老师', 'NEW', '1对1', 8, '2026-12-12T00:00:00.000Z');
    insert.run(newId, '2026-11', 'S2', '英语', '新老师', 'NEW', '1对多', 2, '2026-12-12T00:00:00.000Z');
    insert.run(decId, '2026-12', 'S1', '数学', '张老师', 'T1', '1对1', 5, '2026-12-18T00:00:00.000Z');
    insert.run(emptyId, '2026-10', 'S1', '数学', null, null, '1对1', 9, '2026-12-18T00:00:00.000Z');
    const live = getOpsTeacherConsume();
    const targetMonths = live.months.filter((month) => ['2026-10', '2026-11', '2026-12'].includes(month.month));
    assert.deepEqual(
      targetMonths.map((month) => month.month),
      ['2026-12', '2026-11'],
    );
    assert.equal(live.latestMonth, '2026-12');
    assert.equal(targetMonths[1].hours, 10);
    assert.deepEqual(
      targetMonths[1].rows.map((row) => row.teacher),
      ['新老师'],
    );
    assert.equal(targetMonths[0].rows[0].hours, 5);
    assert.match(live.note, /1对多未提供班额，不能折算教师课时/);
  } finally {
    for (const id of ids) {
      renewalDb.prepare('DELETE FROM renewal_month_consume WHERE report_id = ?').run(id);
      renewalDb.prepare('DELETE FROM renewal_report WHERE id = ?').run(id);
    }
  }
});
