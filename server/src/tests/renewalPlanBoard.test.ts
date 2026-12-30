import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { addDays, getConsumeRows, getPlanBoard, hasPlanSnapshot, planWindows, weekStartOf } from '../renewal/biPlan.js';

/**
 * 排课实时板：
 *  - 周历用自然周（周一起），上/本/下三窗首尾相接不重叠；
 *  - 断档 = 上周排了、本周一行都没有，按「剩余课时」分四类，因为「课时用尽」要谈续费、「有课时没排」只是排课问题；
 *  - 结课预警 = 本周还排着、但剩余课时撑不过两周；
 *  - 剩余课时 / 学校 / 本月辅导都来自 BI 真源（科目状态明细、在册学生、辅导科次明细），
 *    BI 拿不到才退回 Excel，且必须在看板上标出来源。
 */

initRenewalDb();

const PLAN_USER = 977;

function planReport(name = '排课测试.xlsx'): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-06 10:00:00')
  `,
    )
    .run(name, PLAN_USER);
  return Number(inserted.lastInsertRowid);
}

function addPlan(
  reportId: number,
  weekStart: string,
  opts: {
    student: string;
    studentId: string;
    subject?: string;
    product?: string;
    hours?: number;
    courseNum?: number;
    manager?: string;
    grade?: string;
    status?: string;
  },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_plan_course
      (report_id, week_start, week_end, student_id, student_name, grade, manager, teacher,
       subject, product_type, student_status, charge_status, period_name, course_num, plan_hours,
       fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, '许迪麟', ?, ?, ?, '已收费', '晚间', ?, ?, '2026-12-07T10:00:00.000Z', 2)
  `,
    )
    .run(
      reportId,
      weekStart,
      addDays(weekStart, 6),
      opts.studentId,
      opts.student,
      opts.grade ?? '初二',
      opts.manager ?? '郑淼林',
      opts.subject ?? '数学',
      opts.product ?? '1对1',
      opts.status ?? '在读',
      opts.courseNum ?? 1,
      opts.hours ?? 2,
    );
}

/** 科目余额：BI「学生科目状态统计」按 dt 分日的一行（学生 × 科目 × 快照日） */
function addBalance(
  reportId: number,
  studentId: string,
  student: string,
  hours: number,
  opts: { dt?: string; status?: string; subject?: string } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_plan_balance
      (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject,
       subject_status, course_product, remaining_hours, change_date, fetched_at, source_row)
    VALUES (?, ?, ?, ?, '初二', '郑淼林', 'X49763', ?, ?, '一对一', ?, '20261201',
            '2026-12-08T10:00:00.000Z', 2)
  `,
    )
    .run(reportId, opts.dt ?? '2026-12-08', studentId, student, opts.subject ?? '数学', opts.status ?? '在读', hours);
}

/** 在册学生：BI「1对1&1对多学生数 > 在册学生数」的一行，带在读学校 */
function addRegister(
  reportId: number,
  studentId: string,
  student: string,
  school: string | null,
  restQuantity: number,
  opts: { dt?: string } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_register
      (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, school,
       student_status, ooo_status, otm_status, rest_quantity, ooo_rest, otm_rest, ott_rest,
       fetched_at, source_row)
    VALUES (?, ?, ?, ?, '初二', '郑淼林', 'X49763', ?, '在读', '在读', '未报', ?, ?, 0, 0,
            '2026-12-08T10:00:00.000Z', 2)
  `,
    )
    .run(reportId, opts.dt ?? '2026-12-08', studentId, student, school, restQuantity, restQuantity);
}

/** 本月辅导：BI「个性化辅导科次明细」的一行（学生 × 科目 × 老师） */
function addConsume(
  reportId: number,
  studentId: string,
  student: string,
  subject: string,
  hours: number,
  amount: number,
  opts: { month?: string; snapshot?: string; productType?: '1对1' | '1对多' } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_month_consume
      (report_id, stat_month, snapshot_dt, student_id, student_name, grade, manager, manager_no,
       subject, teacher, teacher_no, product_character, product_type, consume_hours,
       real_amount, total_amount, promotion_amount, fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, '初二', '郑淼林', 'X49763', ?, '许迪麟', 'T1', '常规课程', ?,
            ?, ?, ?, 0, '2026-12-08T10:00:00.000Z', 2)
  `,
    )
    .run(
      reportId,
      opts.month ?? '2026-12',
      opts.snapshot ?? '2026-12-08',
      studentId,
      student,
      subject,
      opts.productType ?? '1对1',
      hours,
      amount,
      amount,
    );
}

/** Excel 那版余额（续科率科次明细），只在 BI 取不到时兜底 */
function addStock(reportId: number, studentId: string, student: string, hours: number, status = '在读'): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_subject_detail
      (report_id, student_id, student_name, manager, subject, remaining_hours, last_month_subject_status, source_row)
    VALUES (?, ?, ?, '郑淼林', '数学', ?, ?, 2)
  `,
    )
    .run(reportId, studentId, student, hours, status);
}

test('周历按自然周切三窗：周一为界，上/本/下首尾相接', () => {
  // 2026-12-09 是周三
  assert.equal(weekStartOf('2026-12-09'), '2026-12-07');
  assert.equal(weekStartOf('2026-12-07'), '2026-12-07', '周一归自己这周');
  assert.equal(weekStartOf('2026-12-13'), '2026-12-07', '周日归上一周的周一');

  const wins = planWindows('2026-12-09');
  assert.deepEqual(
    wins.map((w) => w.key),
    ['last', 'this', 'next'],
  );
  assert.deepEqual(wins[1], { key: 'this', start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(wins[0], { key: 'last', start: '2026-11-30', end: '2026-12-06' });
  assert.deepEqual(wins[2], { key: 'next', start: '2026-12-14', end: '2026-12-20' });
  assert.equal(addDays(wins[0].end, 1), wins[1].start, '上周结束的次日就是本周开始，不留空档');
});

test('没有同步过排课时 hasSnapshot=false，看板不编造 0 人 0 课时', () => {
  const reportId = planReport('排课-空.xlsx');
  assert.equal(hasPlanSnapshot(reportId), false);
  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.summary.students, 0);
  assert.equal(board.gap.length, 0);
  assert.equal(board.finish.length, 0);
  assert.equal(board.fetchedAt, null);
  assert.equal(board.consume, null);
});

test('断档按剩余课时分桶：用尽→谈续费、不足→催排课、有课时未排→排课问题、查不到→课时未知', () => {
  const reportId = planReport('排课-断档.xlsx');
  const lastWeek = '2026-11-30';
  const thisWeek = '2026-12-07';
  // 上周排了 4 个学生，本周一个都没排
  addPlan(reportId, lastWeek, { student: '学生甲', studentId: 'A', hours: 4 });
  addPlan(reportId, lastWeek, { student: '学生乙', studentId: 'B', hours: 4 });
  addPlan(reportId, lastWeek, { student: '学生丙', studentId: 'C', hours: 2 });
  addPlan(reportId, lastWeek, { student: '学生丁', studentId: 'D', hours: 2 });
  // 上周排了、本周也排了的学生不算断档
  addPlan(reportId, lastWeek, { student: '学生戊', studentId: 'E', hours: 2 });
  addPlan(reportId, thisWeek, { student: '学生戊', studentId: 'E', hours: 2 });

  addBalance(reportId, 'A', '学生甲', 0); // 课时用尽
  addBalance(reportId, 'B', '学生乙', 3); // ≤ max(4, 上周 4h) → 不足
  addBalance(reportId, 'C', '学生丙', 20); // 有课时没排
  // D 没有余额记录 → 未知
  addBalance(reportId, 'A', '学生甲', 10, { status: '停课' }); // 停课科次不计入剩余课时

  const board = getPlanBoard(reportId, '2026-12-09');
  const byId = new Map(board.gap.map((row) => [row.studentId, row]));
  assert.equal(byId.has('E'), false, '本周也排了的不进断档');
  assert.equal(byId.get('A')!.bucket, 'exhausted', '停课的 10h 不能把学生甲救回来');
  assert.equal(byId.get('A')!.remainingHours, 0);
  assert.equal(byId.get('B')!.bucket, 'low');
  assert.equal(byId.get('C')!.bucket, 'idle');
  assert.equal(byId.get('D')!.bucket, 'unknown');
  assert.equal(byId.get('D')!.remainingHours, null);

  assert.deepEqual(board.counts, { exhausted: 1, low: 1, idle: 1, unknown: 1, total: 4 });
  assert.equal(board.gap[0].studentId, 'A', '剩余课时少的排前面，先处理快断的');
  assert.equal(board.gap[3].studentId, 'D', '课时未知垫底，不当成 0 插到最前');
  assert.equal(board.remaining.source, 'bi');
});

test('结课预警只报剩余课时撑不过两周的学生，并预测本周上完还剩多少', () => {
  const reportId = planReport('排课-结课.xlsx');
  const thisWeek = '2026-12-07';
  addPlan(reportId, thisWeek, { student: '学生甲', studentId: 'A', hours: 4 }); // 剩余 4 → 本周上完归零
  addPlan(reportId, thisWeek, { student: '学生乙', studentId: 'B', hours: 4 }); // 剩余 6 ≤ 两周 8h → 两周内用完
  addPlan(reportId, thisWeek, { student: '学生丙', studentId: 'C', hours: 2 }); // 剩余 60 → 不预警
  addPlan(reportId, thisWeek, { student: '学生丁', studentId: 'D', hours: 2 }); // 无余额记录 → 不算

  addBalance(reportId, 'A', '学生甲', 4);
  addBalance(reportId, 'B', '学生乙', 6);
  addBalance(reportId, 'C', '学生丙', 60);

  const board = getPlanBoard(reportId, '2026-12-09');
  const byId = new Map(board.finish.map((row) => [row.studentId, row]));
  assert.equal(byId.get('A')!.bucket, 'runout');
  assert.equal(byId.get('A')!.afterHours, 0);
  assert.equal(byId.get('B')!.bucket, 'soon');
  assert.equal(byId.get('B')!.afterHours, 2);
  assert.equal(byId.has('C'), false, '课时充裕的不进预警');
  assert.equal(byId.has('D'), false, '课时未知不猜');
  assert.equal(board.finish.length, 2);
});

test('同一学生多科目多科次先合并再判断，产品按 1对1/1对多/其他 归并', () => {
  const reportId = planReport('排课-合并.xlsx');
  const thisWeek = '2026-12-07';
  addPlan(reportId, thisWeek, { student: '学生甲', studentId: 'A', subject: '数学', hours: 2, courseNum: 1 });
  addPlan(reportId, thisWeek, {
    student: '学生甲',
    studentId: 'A',
    subject: '英语',
    hours: 2,
    courseNum: 1,
    product: '1对多',
  });
  addPlan(reportId, thisWeek, { student: '学生乙', studentId: 'B', subject: '物理', hours: 1.5, product: '小班' });
  addBalance(reportId, 'A', '学生甲', 2, { subject: '数学' }); // 合并后 4h → 2 ≤ 4*2+0.5 进预警，且 2 > 4+0.5? 否 → runout
  addBalance(reportId, 'A', '学生甲', 3, { subject: '英语' }); // 合计 5h → soon
  addBalance(reportId, 'B', '学生乙', 40, { subject: '物理' });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.summary.students, 2, '学生甲两科只算 1 人');
  assert.equal(board.summary.courseNum, 3);
  assert.equal(board.summary.hours, 5.5);

  // BI 排课报表的 product_type_name 恒为「汇总」，拆不出产品，改按学管师分组
  const managers = new Map(board.summary.byManager.map((item) => [item.key, item]));
  assert.equal(managers.size, 1, '三人同一学管，合成一行');
  assert.equal(managers.get('郑淼林')!.students, 2);
  assert.equal(managers.get('郑淼林')!.hours, 5.5);

  const subjects = new Map(board.summary.bySubject.map((item) => [item.subject, item]));
  assert.equal(subjects.get('数学')!.students, 1);
  assert.equal(subjects.size, 3);

  const finishA = board.finish.find((row) => row.studentId === 'A')!;
  assert.equal(finishA.hours, 4);
  assert.equal(finishA.remainingHours, 5, '多科目余额先合并再判断');
  assert.equal(finishA.bucket, 'soon');
  assert.deepEqual(finishA.subjects.sort(), ['数学', '英语'].sort());
});

test('剩余课时优先用 BI 科目余额，不让 Excel 的旧余额压住它', () => {
  const reportId = planReport('排课-BI课时.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 4 });
  addPlan(reportId, '2026-11-30', { student: '学生乙', studentId: 'B', hours: 2 });
  // Excel 说 A 已经用完、B 还有 20h，但那是导出那一刻的余额
  addStock(reportId, 'A', '学生甲', 0);
  addStock(reportId, 'B', '学生乙', 20);
  // BI 说 A 早就充回来了、B 反而快用完
  addBalance(reportId, 'A', '学生甲', 30);
  addBalance(reportId, 'B', '学生乙', 1);

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.source, 'bi');
  assert.equal(board.remaining.snapshot, '2026-12-08');
  const byId = new Map(board.gap.map((row) => [row.studentId, row]));
  assert.equal(byId.get('A')!.bucket, 'idle', 'BI 说 A 还有 30h，Excel 那个 0 不能把人算成课时用尽');
  assert.equal(byId.get('A')!.remainingHours, 30);
  assert.equal(byId.get('B')!.bucket, 'low');
  assert.equal(byId.get('B')!.remainingHours, 1);
});

test('BI 余额跨日残留时只认最新快照日，两天的数不能相加', () => {
  const reportId = planReport('排课-BI跨日.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });
  addBalance(reportId, 'A', '学生甲', 10, { dt: '2026-12-07' });
  addBalance(reportId, 'A', '学生甲', 6, { dt: '2026-12-08' });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.snapshot, '2026-12-08');
  assert.equal(board.gap[0].remainingHours, 6, '拿 12-08 的 6h，不是 10+6');
});

test('BI 余额里的停课科次同样不计入余额', () => {
  const reportId = planReport('排课-BI停课.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });
  addBalance(reportId, 'A', '学生甲', 8, { status: '停课' });
  addBalance(reportId, 'A', '学生甲', 0, { status: '在读' });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.subjects, 1, '停课那行不进余额');
  assert.equal(board.gap[0].remainingHours, 0);
  assert.equal(board.gap[0].bucket, 'exhausted');
});

test('BI 一个余额都没有时退回 Excel，并在看板上标出来源', () => {
  const reportId = planReport('排课-回退.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });
  addStock(reportId, 'A', '学生甲', 30);

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.source, 'excel');
  assert.equal(board.remaining.snapshot, null);
  assert.equal(board.gap[0].remainingHours, 30);
  assert.match(board.note, /Excel 导出的月初剩余/);
});

test('两边都没有课时记录时标 none，不把未知当成 0', () => {
  const reportId = planReport('排课-无课时.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.source, 'none');
  assert.equal(board.remaining.subjects, 0);
  assert.equal(board.gap[0].bucket, 'unknown');
  assert.match(board.note, /还没有课时数据/);
});

test('名单带在读学校：取 BI 在册学生最新快照，没记录就是 null', () => {
  const reportId = planReport('排课-学校.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });
  addPlan(reportId, '2026-11-30', { student: '学生乙', studentId: 'B', hours: 2 });
  addBalance(reportId, 'A', '学生甲', 4);
  addBalance(reportId, 'B', '学生乙', 4);
  // 12-07 那天还写的是旧学校，12-08 换成了新学校 → 只认 12-08
  addRegister(reportId, 'A', '学生甲', '旧学校', 20, { dt: '2026-12-07' });
  addRegister(reportId, 'A', '学生甲', '中山市三鑫学校', 24, { dt: '2026-12-08' });

  const board = getPlanBoard(reportId, '2026-12-09');
  const byId = new Map(board.gap.map((row) => [row.studentId, row]));
  assert.equal(byId.get('A')!.school, '中山市三鑫学校');
  assert.equal(byId.get('B')!.school, null, '在册学生里没有这个人就不猜学校');
  assert.match(board.note, /在读学校/);
});

test('本月已辅导取最新统计月，上月残留不叠加', () => {
  const reportId = planReport('排课-辅导.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  addConsume(reportId, 'A', '学生甲', '数学', 10, 2000, { month: '2026-11' });
  addConsume(reportId, 'A', '学生甲', '数学', 4, 800, { month: '2026-12' });
  addConsume(reportId, 'A', '学生甲', '英语', 2, 400, { month: '2026-12' });
  addConsume(reportId, 'B', '学生乙', '物理', 1.5, 300, { month: '2026-12' });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.consume!.month, '2026-12');
  assert.equal(board.consume!.courseNum, 3, '12 月 3 行辅导，11 月那行不算');
  assert.equal(board.consume!.students, 2, '学生甲两科只算 1 人');
  assert.equal(board.consume!.hours, 7.5);
  assert.equal(board.consume!.amount, 1500);
  assert.equal(board.consume!.snapshot, '2026-12-08');
});

test('本月辅导按老师/学管/科目拆：人数去重、科次按行数，金额跟着维度走', () => {
  const reportId = planReport('排课-辅导拆分.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  addConsume(reportId, 'A', '学生甲', '数学', 4, 800);
  addConsume(reportId, 'A', '学生甲', '英语', 2, 400);
  addConsume(reportId, 'B', '学生乙', '数学', 1.5, 300);
  addConsume(reportId, 'C', '学生丙', '数学', 1, 200);

  const consume = getPlanBoard(reportId, '2026-12-09').consume!;

  const subjects = new Map(consume.bySubject.map((item) => [item.key, item]));
  assert.equal(subjects.get('数学')!.courseNum, 3);
  assert.equal(subjects.get('数学')!.students, 3);
  assert.equal(subjects.get('数学')!.hours, 6.5);
  assert.equal(subjects.get('数学')!.amount, 1300);
  assert.equal(subjects.size, 2, '两个科目两行');

  assert.equal(consume.byTeacher[0].label, '许迪麟');
  assert.equal(consume.byManager[0].label, '郑淼林');
  assert.equal(consume.byTeacher[0].courseNum, 4, '四行辅导都是同一个老师');
  assert.equal(
    consume.bySubject.reduce((sum, item) => sum + item.courseNum, 0),
    consume.courseNum,
    '三个维度的科次合计都等于总科次',
  );
});

test('本月辅导分组按课时降序，科次多但课时少的排后面', () => {
  const reportId = planReport('排课-辅导排序.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  addConsume(reportId, 'A', '学生甲', '数学', 1, 200);
  addConsume(reportId, 'B', '学生乙', '数学', 1, 200);
  addConsume(reportId, 'C', '学生丙', '数学', 1, 200);
  addConsume(reportId, 'D', '学生丁', '英语', 5, 1000);

  const consume = getPlanBoard(reportId, '2026-12-09').consume!;
  assert.equal(consume.bySubject[0].key, '英语', '5 h 一节排在三个 1 h 前面：学管看的是课时，不是行数');
  assert.equal(consume.bySubject[0].hours, 5);
  assert.equal(consume.bySubject[1].courseNum, 3);
});

test('本月辅导分组优先按教师课时降序：1对多垫高学生课时也不抢排位', () => {
  const reportId = planReport('排课-辅导教师课时排序.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  // 数学：1对多 6h，全是未折算的学生课时，教师课时 0；英语：1对1 2h，教师课时 2h
  addConsume(reportId, 'A', '学生甲', '数学', 6, 1200, { productType: '1对多' });
  addConsume(reportId, 'B', '学生乙', '英语', 2, 400);

  const consume = getPlanBoard(reportId, '2026-12-09').consume!;
  assert.equal(consume.bySubject[0].key, '英语');
  assert.equal(consume.bySubject[0].teacherHours, 2);
  assert.equal(consume.bySubject[1].key, '数学');
  assert.equal(consume.bySubject[1].hours, 6);
  assert.equal(consume.bySubject[1].teacherHours, 0);
});

test('1对1 的学生课时就是教师课时（一节课一个学生）', () => {
  const reportId = planReport('排课-师生课时.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  addConsume(reportId, 'A', '学生甲', '数学', 2, 400);
  addConsume(reportId, 'A', '学生甲', '英语', 2, 400);

  const consume = getPlanBoard(reportId, '2026-12-09').consume!;
  assert.equal(consume.courseNum, 2);
  assert.equal(consume.hours, 4);
  assert.equal(consume.teacherHours, 4, '全是 1对1：老师上的就是学生上的');
  assert.equal(consume.teacherHoursPending, 0);
  assert.equal(consume.teacherHoursPendingCourses, 0);
  assert.equal(consume.byTeacher[0].teacherHours, 4);

  const rows = getConsumeRows(reportId).rows;
  assert.equal(rows[0].teacherHours, rows[0].hours, '单行 1对1 两边相等');
});

test('1对多 折不出教师课时：单列 pending，不混进教师课时', () => {
  const reportId = planReport('排课-一课多生.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  // 一节 1对2：两个学生各一行、各 2 小时；报表不给班额，老师那 2 小时折不出来
  addConsume(reportId, 'A', '学生甲', '数学', 2, 400, { productType: '1对多' });
  addConsume(reportId, 'B', '学生乙', '数学', 2, 400, { productType: '1对多' });
  addConsume(reportId, 'C', '学生丙', '英语', 2, 400);

  const consume = getPlanBoard(reportId, '2026-12-09').consume!;
  assert.equal(consume.courseNum, 3);
  assert.equal(consume.hours, 6);
  assert.equal(consume.teacherHours, 2, '只有 1对1 那 2 h 算得出来');
  assert.equal(consume.teacherHoursPendingCourses, 2, '1对多 两科次没折算');
  assert.equal(consume.teacherHoursPending, 4, '这四小时是 1对多 的学生课时');
  assert.equal(consume.byTeacher[0].teacherHours, 2);
  assert.equal(consume.byTeacher[0].multiCourses, 2);

  const rows = getConsumeRows(reportId).rows;
  const multi = rows.filter((row) => row.teacherHours === null);
  assert.equal(multi.length, 2, '1对多的行教师课时给 null，页面显示为空');
});

test('本月辅导明细按组下钻，行是学生×科目×老师，学校从在册学生补', () => {
  const reportId = planReport('排课-辅导明细.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  addRegister(reportId, 'A', '学生甲', '中山市三鑫学校', 24);
  addConsume(reportId, 'A', '学生甲', '数学', 4, 800);
  addConsume(reportId, 'B', '学生乙', '数学', 1.5, 300);
  addConsume(reportId, 'A', '学生甲', '英语', 2, 400);

  const all = getConsumeRows(reportId);
  assert.equal(all.rows.length, 3);
  assert.equal(all.truncated, false);
  assert.equal(all.rows[0].hours, 4, '按课时降序，最大的一节在前');
  const first = all.rows.find((row) => row.studentId === 'A' && row.subject === '数学')!;
  assert.equal(first.school, '中山市三鑫学校');
  assert.equal(first.teacher, '许迪麟');
  assert.equal(getConsumeRows(reportId).rows.find((row) => row.studentId === 'B')!.school, null);

  const math = getConsumeRows(reportId, { group: 'subject', key: '数学' });
  assert.equal(math.rows.length, 2, '数学两行');
  assert.equal(getConsumeRows(reportId, { group: 'teacher', key: '许迪麟' }).rows.length, 3);
  assert.equal(getConsumeRows(reportId, { group: 'teacher', key: '不存在' }).rows.length, 0);
});

test('没有本月辅导记录时 consume 为 null，明细也是空，不编造 0', () => {
  const reportId = planReport('排课-无辅导.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 2 });
  assert.equal(getPlanBoard(reportId, '2026-12-09').consume, null);
  assert.deepEqual(getConsumeRows(reportId), { rows: [], truncated: false });
});
