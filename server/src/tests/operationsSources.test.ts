import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { biMonthReport, opsHealth, opsMonthKey, opsMonths } from '../operations/sources.js';
import { getBusiness } from '../operations/analytics.js';

/**
 * 月份轴与数据来源。
 *
 * 用户报的三个症状——「12 月没有选项」「合计 0 课时」「累计 7,688h」——都是同一件事：
 * 月份只认 Excel 的 lesson_month，而 12 月真上了多少课只在 BI 快照里。
 * 这里锁住：三处来源要并起来、口径要标出来、换批次时能跨批次找到那个月的 BI。
 */

initRenewalDb();

let ownerSeq = 0;

/**
 * 每份批次默认给一个独立上传者：月份轴是按「同一上传者的所有批次」跨批次汇总的，
 * 同一个 owner 会让上一个用例的 BI 月份漏到下一个用例里（真机上这正是想要的行为）。
 */
function makeReport(name: string, statMonth: string, owner?: number): number {
  const useOwner = owner ?? 910 + ownerSeq++;
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, ?, '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-08 10:00:00')
  `,
    )
    .run(name, statMonth, useOwner);
  return Number(inserted.lastInsertRowid);
}

function addLesson(
  reportId: number,
  opts: {
    date: string;
    student: string;
    studentId: string;
    product?: string;
    actual?: number;
    month?: string | null;
    status?: string;
  },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_lesson_session
      (report_id, course_id, lesson_date, lesson_month, student_id, student_name, grade, manager, teacher,
       subject_group, subject, product_type, scheduled_hours, actual_hours, status, attendance, source_row)
    VALUES (?, ?, ?, ?, ?, ?, '初二', '郑淼林', '许迪麟', '数学组', '数学', ?, ?, ?, ?, '准时上课', 2)
  `,
    )
    .run(
      reportId,
      'C-' + opts.studentId + '-' + opts.date,
      opts.date,
      opts.month === undefined ? opts.date.slice(0, 7) : opts.month,
      opts.studentId,
      opts.student,
      opts.product ?? '1对1',
      opts.actual ?? 2,
      opts.actual ?? 2,
      opts.status ?? '已结算',
    );
}

function addBi(
  reportId: number,
  month: string,
  opts: { students: number; hours: number; product?: string; snapshot?: string },
): void {
  const insert = renewalDb.prepare(`
    INSERT INTO renewal_month_consume
      (report_id, stat_month, snapshot_dt, student_id, student_name, grade, manager, manager_no,
       subject, teacher, teacher_no, product_character, product_type, consume_hours, real_amount, total_amount,
       promotion_amount, fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, '初二', '郑淼林', 'X49763', '数学', '许迪麟', 'X80468', '常驻', ?, ?, 600, 620, 20, '2026-12-08 11:00:00', ?)
  `);
  for (let i = 0; i < opts.students; i += 1) {
    insert.run(
      reportId,
      month,
      opts.snapshot ?? '2026-12-08',
      'S' + i,
      '学生' + i,
      opts.product ?? '1对1',
      opts.hours,
      i + 2,
    );
  }
}

function addMonthly(reportId: number, month: string, sessions: number, actual: number): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_consumption_monthly (report_id, month, teacher, sessions, scheduled_hours, actual_hours, unsettled, unsettled_hours)
    VALUES (?, ?, '许迪麟', ?, ?, ?, 0, 0)
  `,
    )
    .run(reportId, month, sessions, actual, actual);
}

test('月份轴把课次流水、月×老师汇总、BI 已辅导三处并起来，各自标口径', () => {
  const reportId = makeReport('来源-并集.xlsx', '2026-12');
  addLesson(reportId, { date: '2026-11-05', student: '学生甲', studentId: 'A' });
  addMonthly(reportId, '2026-10', 40, 80);
  addBi(reportId, '2026-12', { students: 3, hours: 2 });

  const months = opsMonths(reportId);
  assert.deepEqual(
    months.map((item) => item.month),
    ['2026-12', '2026-11', '2026-10'],
  );
  assert.equal(months[0].basis, 'bi');
  assert.equal(months[0].sessions, 3, 'BI 一条学生×科目算一科次');
  assert.equal(months[0].actualHours, 6);
  assert.equal(months[1].basis, 'lesson');
  assert.equal(months[2].basis, 'monthly');
});

test('同一个月两处都有时用 BI 当口径，Excel 留在 sources 里说明它也有数', () => {
  const reportId = makeReport('来源-同月.xlsx', '2026-11');
  addLesson(reportId, { date: '2026-11-05', student: '学生甲', studentId: 'A' });
  addLesson(reportId, { date: '2026-11-06', student: '学生乙', studentId: 'B' });
  addBi(reportId, '2026-11', { students: 5, hours: 1.9 });

  const [month] = opsMonths(reportId);
  assert.equal(month.basis, 'bi', 'BI 是当月真值，Excel 只结算到报账日');
  assert.deepEqual(month.sources, ['bi', 'lesson']);
  assert.equal(month.sessions, 5);
  assert.equal(month.actualHours, 9.5);
});

test('课次流水的月份写法不统一时归一到同一个 YYYY-MM', () => {
  assert.equal(opsMonthKey('2026/11'), '2026-11');
  assert.equal(opsMonthKey('2026-11月'), '2026-11');
  assert.equal(opsMonthKey('2026-11-01'), '2026-11');
  assert.equal(opsMonthKey('2026年11月'), '2026-11');
  assert.equal(opsMonthKey(''), null);
  assert.equal(opsMonthKey('汇总'), null);

  const reportId = makeReport('来源-写法.xlsx', '2026-11');
  addLesson(reportId, { date: '2026-11-05', student: '学生甲', studentId: 'A', month: '2026/11' });
  addLesson(reportId, { date: '2026-11-06', student: '学生乙', studentId: 'B', month: '2026-11月' });
  const months = opsMonths(reportId);
  assert.equal(months.length, 1, '两种写法合成一个月，不能出现两个 2026-11');
  assert.equal(months[0].sessions, 2);
});

test('12 月只有 BI 时经营总览直接报 BI 的科次与课时，排课与执行率留空', () => {
  const reportId = makeReport('来源-BI月.xlsx', '2026-12');
  addBi(reportId, '2026-12', { students: 25, hours: 2 });

  const business = getBusiness(reportId);
  assert.equal(business.month, '2026-12', '默认月份要能落到 12 月，而不是跳过只剩 11 月');
  assert.equal(business.lessons.basis, 'bi');
  assert.equal(business.lessons.sessions, 25);
  assert.equal(business.lessons.actualHours, 50);
  assert.equal(business.lessons.scheduledHours, 0);
  assert.equal(business.lessons.execution, null, 'BI 不回收排课小时，执行率不能编一个 100%');
  assert.equal(business.dataThrough, '2026-12-08', '数据截至取 BI 快照日');
  assert.equal(business.months[0].snapshotAt, '2026-12-08');
});

test('本月批次只有月×老师汇总时，跨批次找同上传者的 BI 快照兜底', () => {
  const SAME_OWNER = 977;
  const excelReport = makeReport('来源-Excel批.xlsx', '2026-12', SAME_OWNER);
  addMonthly(excelReport, '2026-12', 3, 6);
  const biReport = makeReport('来源-BI批.xlsx', '2026-12', SAME_OWNER);
  addBi(biReport, '2026-12', { students: 30, hours: 2, snapshot: '2026-12-09' });

  assert.deepEqual(biMonthReport(excelReport, '2026-12'), { reportId: biReport, snapshotAt: '2026-12-09' });

  const business = getBusiness(excelReport, '2026-12');
  assert.equal(business.lessons.basis, 'bi', '汇总表只有 3 节，BI 有 30 科次，取 BI');
  assert.equal(business.lessons.sessions, 30);
  assert.equal(business.dataThrough, '2026-12-09');
});

test('数据来源体检点名空表，也点名「有行但没有月份」这种最坑的情况', () => {
  const reportId = makeReport('来源-体检.xlsx', '2026-12');
  addLesson(reportId, { date: '2026-11-05', student: '学生甲', studentId: 'A', month: '' });
  const health = opsHealth(reportId);
  const lesson = health.tables.find((table) => table.table === 'renewal_lesson_session')!;
  assert.equal(lesson.rows, 1);
  assert.deepEqual(lesson.months, []);
  assert.match(lesson.note, /1 行没有月份/);
  const bi = health.tables.find((table) => table.table === 'renewal_month_consume')!;
  assert.equal(bi.rows, 0);
  assert.match(bi.note, /没同步过 BI 已辅导/);
  assert.equal(health.report.statMonth, '2026-12');
});
test('本月还没有结课事件时，churn.latestMonth 说出最近有数的是哪个月', () => {
  const reportId = makeReport('来源-流失滞后.xlsx', '2026-12');
  addBi(reportId, '2026-12', { students: 2, hours: 1 });
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_close_event (report_id, student_name, student_id, subject, manager, teacher, month, status, grade, source_row)
    VALUES (?, '陈嘉莹', 'S1', '数学', '郑淼林', '许迪麟', '2026-11', '结课', '初二', 3)
  `,
    )
    .run(reportId);

  const business = getBusiness(reportId, '2026-12');
  assert.equal(business.churn.total, 0, '12 月还没有结课事件');
  assert.equal(business.churn.month, '2026-12');
  assert.equal(business.churn.latestMonth, '2026-11', '结课表滞后一个月，要能说出来');
});
