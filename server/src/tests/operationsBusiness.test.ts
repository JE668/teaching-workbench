import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getBusiness, getBusinessLessons } from '../operations/analytics.js';

/**
 * 经营总览口径：
 *  - 课时/科次按月×产品拆，1对多按课程 ID 计节数，学生数跨产品去重；
 *  - 金额取业绩快照，和课次月份不同月时不能混成一个数；
 *  - 科次流失 = 续结比的新增结课 + 在册科次里本月被冻结的停课；
 *  - 排课断档只算「上周有已结算课、本周零课」，并按剩余课时分桶，因为「课时用尽」和「有课时没排」是两个动作。
 */

initRenewalDb();

const BIZ_USER = 881;

function bizReport(name = '经营总览测试.xlsx'): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-06 10:00:00')
  `,
    )
    .run(name, BIZ_USER);
  return Number(inserted.lastInsertRowid);
}

function addLesson(
  reportId: number,
  opts: {
    date: string;
    courseId?: string;
    student: string;
    studentId?: string;
    product?: string;
    actual?: number;
    scheduled?: number;
    status?: string;
    teacher?: string;
    manager?: string;
    grade?: string;
    subject?: string;
    month?: string;
  },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_lesson_session
      (report_id, course_id, lesson_date, lesson_month, student_id, student_name, grade, manager, teacher,
       subject_group, subject, product_type, scheduled_hours, actual_hours, status, attendance, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '数学组', ?, ?, ?, ?, ?, '准时上课', 2)
  `,
    )
    .run(
      reportId,
      opts.courseId ?? null,
      opts.date,
      opts.month ?? opts.date.slice(0, 7),
      opts.studentId ?? null,
      opts.student,
      opts.grade ?? '初二',
      opts.manager ?? '郑淼林',
      opts.teacher ?? '许迪麟',
      opts.subject ?? '数学',
      opts.product ?? '1对1',
      opts.scheduled ?? opts.actual ?? 2,
      opts.actual ?? 2,
      opts.status ?? '已结算',
    );
}

function addStock(
  reportId: number,
  student: string,
  studentId: string | null,
  hours: number,
  status = '在读',
  stopDate: string | null = null,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_remaining_hours
      (report_id, student_name, student_id, grade, school, subject, student_status, subject_status, remaining_hours, stop_date, source_row)
    VALUES (?, ?, ?, '初二', '小榄龙山学习中心', '数学', '在读', ?, ?, ?, 2)
  `,
    )
    .run(reportId, student, studentId, status, hours, stopDate);
}

test('课时按产品拆，1对多按课程 ID 计节数、学生数跨产品去重', () => {
  const reportId = bizReport('经营总览-产品.xlsx');
  // 1对1：学生甲两节，各 2 小时
  addLesson(reportId, {
    date: '2026-11-03',
    courseId: 'C1',
    student: '学生甲',
    studentId: 'A',
    product: '1对1',
    actual: 2,
  });
  addLesson(reportId, {
    date: '2026-11-10',
    courseId: 'C2',
    student: '学生甲',
    studentId: 'A',
    product: '1对1',
    actual: 2,
  });
  // 1对多：一节课两个学生（同课程 ID），只算 1 节
  addLesson(reportId, {
    date: '2026-11-11',
    courseId: 'C3',
    student: '学生甲',
    studentId: 'A',
    product: '1对多',
    actual: 1.5,
  });
  addLesson(reportId, {
    date: '2026-11-11',
    courseId: 'C3',
    student: '学生乙',
    studentId: 'B',
    product: '1对多',
    actual: 1.5,
  });
  // 未结算的课不进课时与节数
  addLesson(reportId, {
    date: '2026-11-12',
    courseId: 'C4',
    student: '学生丙',
    studentId: 'C',
    product: '1对1',
    actual: 2,
    status: '未结算',
  });

  const business = getBusiness(reportId, '2026-11');
  assert.equal(business.month, '2026-11');
  const one = business.lessons.byProduct.find((line) => line.key === '1v1')!;
  const many = business.lessons.byProduct.find((line) => line.key === '1vM')!;

  assert.equal(one.sessions, 2);
  assert.equal(one.actualHours, 4);
  assert.equal(many.sessions, 1, '同一课程 ID 下两个学生只算 1 节');
  assert.equal(many.students, 2, '但学生是 2 人');
  assert.equal(many.actualHours, 3);

  assert.equal(business.lessons.sessions, 3, '未结算的 C4 不计入科次');
  assert.equal(business.lessons.students, 2, '学生甲跨两个产品只算一次');
  assert.equal(business.lessons.actualHours, 7);
});

test('金额走业绩快照，课次月份和业绩月份不一样时各自报出来，不混成一个数', () => {
  const reportId = bizReport('经营总览-金额.xlsx');
  addLesson(reportId, { date: '2026-11-03', courseId: 'C1', student: '学生甲', product: '1对1' });
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_live_perf (report_id, uploaded_by, person, person_no, contract_type, student, grade, product_type, new_amount, renew_amount, refund_amount, total_amount, source_row)
    VALUES (?, 1, '郑淼林', 'X49763', '续费合同', '学生甲', '初二', ?, ?, ?, 0, ?, 2)
  `,
    )
    .run(reportId, '一对一', 3000, 20000, 23000);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_live_perf (report_id, uploaded_by, person, person_no, contract_type, student, grade, product_type, new_amount, renew_amount, refund_amount, total_amount, source_row)
    VALUES (?, 1, '郑淼林', 'X49763', '续费合同', '学生乙', '初二', ?, ?, ?, 0, ?, 3)
  `,
    )
    .run(reportId, '小班', 4000, 0, 4000);

  const business = getBusiness(reportId, '2026-11');
  assert.equal(business.revenue.source, 'live');
  assert.equal(business.revenue.newPersonal, 3000, '新签个性化只收 1对1/1对多，小班不进个性化现金流');
  assert.equal(business.revenue.newAmount, 7000);
  assert.equal(business.revenue.month, '2026-12', '业绩月份来自批次统计月，和课次月份 2026-11 分开报');
  // 产品表里金额挂在对应产品行
  assert.equal(business.lessons.byProduct.find((line) => line.key === '1v1')?.newAmount, 3000);
  assert.equal(business.lessons.byProduct.find((line) => line.key === 'other')?.newAmount, 4000);
});

test('科次流失 = 新增结课 + 本月冻结的停课，停课带走剩余课时', () => {
  const reportId = bizReport('经营总览-流失.xlsx');
  // 有课次，报表才有「本月」；流失口径跟着本月走
  addLesson(reportId, { date: '2026-11-03', courseId: 'H1', student: '学生甲', studentId: 'A' });
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_close_event (report_id, student_name, student_id, subject, manager, teacher, month, status, grade, source_row)
    VALUES (?, '学生甲', 'A', '数学', '郑淼林', '许迪麟', '2026-11月', '新增结课', '初二', 2)
  `,
    )
    .run(reportId);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_close_event (report_id, student_name, student_id, subject, manager, teacher, month, status, grade, source_row)
    VALUES (?, '学生乙', 'B', '英语', '林碧桃', '麦锦聪', '2026-10月', '新增结课', '初二', 3)
  `,
    )
    .run(reportId);
  addStock(reportId, '学生丙', 'C', 24, '停课', '2026-11-20');
  addStock(reportId, '学生丁', 'D', 30, '停课', '2026-10-20');
  addStock(reportId, '学生戊', 'E', 30, '在读');

  const churn = getBusiness(reportId, '2026-11').churn;
  assert.equal(churn.month, '2026-11');
  assert.equal(churn.finish, 1, '只有 2026-11 月的结课算本月');
  assert.equal(churn.stop, 1, '10 月停课的不能算进 11 月');
  assert.equal(churn.total, 2);
  assert.equal(churn.stopHours, 24);
  assert.equal(churn.items.length, 2);
});

test('排课断档：上周有已结算课、本周零课，按剩余课时分四桶', () => {
  const reportId = bizReport('经营总览-断档.xlsx');
  // 数据截至 2026-11-29（周日），本周 = 11-23~11-29，上周 = 11-16~11-22
  addLesson(reportId, { date: '2026-11-29', courseId: 'T0', student: '仍在上课', studentId: 'K0' });
  addLesson(reportId, { date: '2026-11-18', courseId: 'L1', student: '课时用尽', studentId: 'W1' });
  addLesson(reportId, { date: '2026-11-19', courseId: 'L2', student: '快用完', studentId: 'W2' });
  addLesson(reportId, { date: '2026-11-20', courseId: 'L3', student: '有课没排', studentId: 'W3' });
  addLesson(reportId, { date: '2026-11-21', courseId: 'L4', student: '没库存', studentId: 'W4' });
  // 两周都没课的已经断档更早，不进这份「上周还在上」的名单
  addLesson(reportId, { date: '2026-11-05', courseId: 'L5', student: '早就停了', studentId: 'W5' });
  // 上周的课没结算，不算「正常上课」
  addLesson(reportId, { date: '2026-11-17', courseId: 'L6', student: '未结算', studentId: 'W6', status: '未结算' });

  addStock(reportId, '课时用尽', 'W1', 0);
  addStock(reportId, '快用完', 'W2', 6);
  addStock(reportId, '有课没排', 'W3', 14);
  // 停课的课时已被冻结，不能算成「还有课可上」
  addStock(reportId, '有课没排', 'W3', 20, '停课');

  const warning = getBusiness(reportId, '2026-11').warning;
  assert.equal(warning.thisWeek.start, '2026-11-23');
  assert.equal(warning.thisWeek.end, '2026-11-29');
  assert.equal(warning.lastWeek.start, '2026-11-16');
  assert.equal(warning.thisWeekComplete, true);

  const names = warning.items.map((item) => item.studentName);
  assert.deepEqual(names.sort(), ['课时用尽', '快用完', '有课没排', '没库存'].sort());

  const bucketOf = (name: string) => warning.items.find((item) => item.studentName === name)?.bucket;
  assert.equal(bucketOf('课时用尽'), 'exhausted');
  assert.equal(bucketOf('快用完'), 'low');
  assert.equal(bucketOf('有课没排'), 'idle');
  assert.equal(bucketOf('没库存'), 'unknown');
  assert.equal(
    warning.items.find((item) => item.studentName === '有课没排')?.remainingHours,
    14,
    '停课科次不进剩余课时',
  );

  assert.deepEqual(warning.counts, { exhausted: 1, low: 1, idle: 1, unknown: 1, total: 4 });
  assert.ok(warning.note.includes('2026-11-29'), '口径里要写数据截至日');
});

test('数据停在周一这种半截周时，「本周」回退到上一个完整周，避免整周误判为断档', () => {
  const reportId = bizReport('经营总览-半截周.xlsx');
  addLesson(reportId, { date: '2026-11-30', courseId: 'M0', student: '本周有课', studentId: 'V0' });
  addLesson(reportId, { date: '2026-11-20', courseId: 'M1', student: '上周有课', studentId: 'V1' });
  addStock(reportId, '上周有课', 'V1', 12);

  const warning = getBusiness(reportId, '2026-11').warning;
  assert.equal(warning.dataThrough, '2026-11-30');
  assert.equal(warning.thisWeekComplete, false);
  assert.equal(warning.thisWeek.start, '2026-11-23', '11-30 是周一，本周只能是 11-23~11-29');
  assert.equal(warning.lastWeek.start, '2026-11-16');
  assert.deepEqual(
    warning.items.map((item) => item.studentName),
    ['上周有课'],
  );
});

test('默认月份跟批次统计月，跨月扣费的 2 节也照实显示，明细可按产品下钻', () => {
  const reportId = bizReport('经营总览-默认月.xlsx');
  for (let i = 0; i < 25; i += 1) {
    addLesson(reportId, {
      date: '2026-11-' + String((i % 28) + 1).padStart(2, '0'),
      courseId: 'N' + i,
      student: '学生' + (i % 5),
      studentId: 'S' + (i % 5),
      product: i % 4 === 0 ? '1对多' : '1对1',
    });
  }
  addLesson(reportId, {
    date: '2026-11-30',
    courseId: 'X1',
    student: '跨月',
    studentId: 'X',
    product: '1对1',
    month: '2026-12',
  });
  addLesson(reportId, {
    date: '2026-11-30',
    courseId: 'X2',
    student: '跨月',
    studentId: 'X',
    product: '1对1',
    month: '2026-12',
  });

  const business = getBusiness(reportId);
  // 批次统计月是 2026-12，页面就停在 12 月：不再偷偷换成有 25 节的 11 月，
  // 否则「右上选 12 月、页面全是 11 月的数」正是之前被投诉的那种错位。
  assert.equal(business.month, '2026-12');
  assert.equal(business.lessons.sessions, 2);
  assert.equal(business.months[0].month, '2026-12');
  assert.equal(business.months[0].sessions, 2);
  assert.equal(business.months[1].month, '2026-11');

  const all = getBusinessLessons(reportId, '2026-11');
  assert.equal(all.length, 25);
  const many = getBusinessLessons(reportId, '2026-11', '1对多');
  assert.equal(many.length, 7, '产品下钻收「1对多」这种中文标签，内部归一成 key');
  assert.ok(all.every((row) => row.studentName.startsWith('学生')));
});

test('空批次不炸：没有课次流水时返回零值骨架并说明原因', () => {
  const reportId = bizReport('经营总览-空.xlsx');
  const business = getBusiness(reportId);
  assert.equal(business.month, '');
  assert.equal(business.lessons.sessions, 0);
  assert.equal(business.lessons.execution, null);
  assert.equal(business.churn.total, 0);
  assert.equal(business.warning.items.length, 0);
  assert.ok(business.warning.note.includes('没有课次流水'));
});
