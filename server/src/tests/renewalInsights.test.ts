import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getInsights } from '../renewal/analytics.js';

/**
 * 五块洞察（流失预警 / 退费责任 / 教师产能 / 目标达成 / 预存账龄）：
 * 全部读库里已有的表，这里用最小夹具核对口径，防止公式漂移。
 */

initRenewalDb();

const USER = 777;

function newReport(): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES ('洞察测试.xlsx', NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-06 10:00:00')
  `,
    )
    .run(USER);
  return Number(inserted.lastInsertRowid);
}

function insertStudent(
  reportId: number,
  id: string,
  name: string,
  opts: { manager?: string; grade?: string; renewed?: number; classLast1?: number; classLast2?: number } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_detail
      (report_id, student_id, student_name, manager, grade, class_last1, class_last2, renewed, renew_time, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 2)
  `,
    )
    .run(
      reportId,
      id,
      name,
      opts.manager ?? '郑淼林',
      opts.grade ?? '初三',
      opts.classLast1 ?? 1,
      opts.classLast2 ?? 1,
      opts.renewed ?? 0,
    );
}

function insertSubject(
  reportId: number,
  id: string,
  name: string,
  opts: {
    subject?: string;
    teacher?: string;
    teacherNo?: string;
    hours?: number;
    renewed?: number | null;
    status?: string;
  } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_subject_detail
      (report_id, student_id, student_name, teacher, teacher_no, manager, grade, subject_group, subject, remaining_hours, last_month_subject_status, subject_renewed, source_row)
    VALUES (?, ?, ?, ?, ?, '郑淼林', '初三', '数学组', ?, ?, ?, ?, 2)
  `,
    )
    .run(
      reportId,
      id,
      name,
      opts.teacher ?? '张晋铭',
      opts.teacherNo ?? 'X1',
      opts.subject ?? '数学',
      opts.hours ?? 30,
      opts.status ?? '在读',
      opts.renewed === undefined ? 0 : opts.renewed,
    );
}

function insertLivePerf(
  reportId: number,
  person: string,
  opts: { renew?: number; refund?: number; student?: string; product?: string } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_live_perf
      (report_id, uploaded_by, stat_month, person, person_no, campus, sign_staff, organization, student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount, live_income_amount, live_refund_amount, total_amount, bonus_type, source_row)
    VALUES (?, ?, '2026-12', ?, 'X1', '小榄龙山学习中心', '黄汉浜', '小榄龙山学习中心', ?, '初三', '续费合同', ?, 0, ?, ?, 0, 0, ?, 'USER_USER', 2)
  `,
    )
    .run(
      reportId,
      USER,
      person,
      opts.student ?? '学生甲',
      opts.product ?? '一对一',
      opts.renew ?? 0,
      opts.refund ?? 0,
      (opts.renew ?? 0) - (opts.refund ?? 0),
    );
}

function insertConsumption(reportId: number, teacher: string, sessions: number, hours: number): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_consumption_monthly (report_id, month, teacher, sessions, scheduled_hours, actual_hours, unsettled, unsettled_hours)
    VALUES (?, '2026-12', ?, ?, ?, ?, 0, 0)
  `,
    )
    .run(reportId, teacher, sessions, hours, hours);
}

function insertCoupon(
  reportId: number,
  opts: { amount?: number; created?: string; pay?: string; use?: string; studentId?: string } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_deposit_coupon
      (report_id, employee, amount, created_at, use_status, pay_status, student_id, student_name, grade, intended_grade, source_row)
    VALUES (?, '郑淼林', ?, ?, ?, ?, ?, '学生甲', '初三', '初三', 2)
  `,
    )
    .run(
      reportId,
      opts.amount ?? 500,
      opts.created ?? '2026-12-05 10:00:00',
      opts.use ?? '未使用',
      opts.pay ?? '已支付',
      opts.studentId ?? 'stu-1',
    );
}

test('流失预警只把「明确未续」的科次算成待挽回，未知不算', () => {
  const reportId = newReport();
  insertStudent(reportId, 'stu-a', '甲同学');
  insertSubject(reportId, 'stu-a', '甲同学', { hours: 40, renewed: 0 });
  insertSubject(reportId, 'stu-a', '甲同学', { subject: '英语', hours: 10, renewed: null });
  insertCoupon(reportId, { studentId: 'stu-a' });

  const risk = getInsights(reportId, USER).risk;
  assert.equal(risk.summary.pendingStudents, 1);
  assert.equal(risk.summary.hours, 50, '课时合计是全部剩余课时');
  assert.equal(risk.summary.highHours, 1, '40h ≥ 24h 进大课时');
  assert.equal(risk.students[0].pendingCourses, 1, 'unknown 不算待挽回科次');
  assert.equal(risk.students[0].depositPaid, true);
  assert.equal(risk.summary.depositCovered, 1);
  assert.deepEqual(
    risk.bySubject.map((row) => row.subject),
    ['数学'],
  );
});

test('已续费学生不进流失清单；停课学生即使课时少也进大课时', () => {
  const reportId = newReport();
  insertStudent(reportId, 'stu-b', '乙同学', { renewed: 1 });
  insertSubject(reportId, 'stu-b', '乙同学', { hours: 60, renewed: 1 });
  insertStudent(reportId, 'stu-c', '丙同学');
  insertSubject(reportId, 'stu-c', '丙同学', { hours: 4, renewed: 0, status: '停课' });

  const risk = getInsights(reportId, USER).risk;
  assert.deepEqual(
    risk.students.map((row) => row.studentName),
    ['丙同学'],
  );
  assert.equal(risk.students[0].priority, 'high');
  assert.equal(risk.summary.stopped, 1);
});

test('退费责任按合同级退费金额算，率的分母是续费金额', () => {
  const reportId = newReport();
  insertLivePerf(reportId, '郑淼林', { renew: 10000 });
  insertLivePerf(reportId, '郑淼林', { renew: 0, refund: 500, student: '学生乙' });

  const refund = getInsights(reportId, USER).refund;
  assert.equal(refund.summary.contracts, 2);
  assert.equal(refund.summary.refundContracts, 1);
  assert.equal(refund.summary.renewAmount, 10000);
  assert.equal(refund.summary.refundAmount, 500);
  assert.equal(refund.summary.rate, 5);
  assert.equal(refund.summary.netAmount, 9500);
  assert.equal(refund.rows.length, 1);
  assert.equal(refund.rows[0].student, '学生乙');
});

test('个性化退费责任只用 1对1 / 1对多 作分母，班课不稀释也不冒充个性化', () => {
  const reportId = newReport();
  insertLivePerf(reportId, '郑淼林', { renew: 10000, product: '一对一' });
  insertLivePerf(reportId, '郑淼林', { renew: 0, refund: 500, product: '一对一', student: '学生乙' });
  insertLivePerf(reportId, '郑淼林', { renew: 9000, product: '小班' });
  insertLivePerf(reportId, '莫乔汐', { renew: 3000, refund: 1000, product: '小班' });
  const refund = getInsights(reportId, USER).refund;
  const zheng = refund.byManager.find((row) => row.manager === '郑淼林')!;
  assert.equal(zheng.renewAmount, 19000, '全产品续费额仍保留');
  assert.equal(zheng.personalizedRenewAmount, 10000, '个性化分母不含班课');
  assert.equal(zheng.personalizedRefundAmount, 500);
  assert.equal(zheng.personalizedRate, 5);
  assert.equal(refund.byManager.find((row) => row.manager === '莫乔汐')!.personalizedRenewAmount, 0);
  assert.equal(refund.byManager.find((row) => row.manager === '莫乔汐')!.personalizedRate, null);
});

test('没有实时快照时不回退 Excel 业绩表：合同与退费均为空，不伪造 0% 退费率', () => {
  const reportId = newReport();
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_actual_perf (report_id, person, contract_type, student, contract_grade, product_type, new_amount, renew_amount, total_amount, source_row)
    VALUES (?, '林碧桃', '续费合同', '学生丁', '高一', '一对多', 0, 8000, 8000, 2)
  `,
    )
    .run(reportId);

  const refund = getInsights(reportId, USER).refund;
  assert.equal(refund.summary.contracts, 0);
  assert.equal(refund.summary.refundAmount, 0);
  assert.equal(refund.summary.rate, null);
});

test('教师产能带上月度课耗，并按带生量排序', () => {
  const reportId = newReport();
  insertSubject(reportId, 'stu-d', '丁同学', { teacher: '张晋铭', teacherNo: 'X1', hours: 20, renewed: 1 });
  insertSubject(reportId, 'stu-e', '戊同学', { teacher: '张晋铭', teacherNo: 'X1', hours: 20, renewed: 0 });
  insertSubject(reportId, 'stu-f', '己同学', { teacher: '谢海军', teacherNo: 'X2', hours: 5, renewed: 0 });
  insertConsumption(reportId, '张晋铭', 12, 30);

  const teacher = getInsights(reportId, USER).teacher;
  assert.equal(teacher.summary.teachers, 2);
  assert.equal(teacher.summary.courses, 3);
  assert.equal(Math.round(teacher.summary.rate ?? 0), 33);
  const first = teacher.rows[0];
  assert.equal(first.teacher, '张晋铭');
  assert.equal(first.courses, 2);
  assert.equal(first.rate, 50);
  assert.equal(first.consumeHours, 30);
  assert.equal(first.sessions, 12);
  assert.equal(first.hoursPerStudent, 20);
  assert.equal(teacher.rows[1].consumeHours, 0, '没有课耗记录的教师记 0 而不是 NaN');
});

test('目标达成用业绩进度对时间进度，缺口是任务减已入账', () => {
  const reportId = newReport();
  insertStudent(reportId, 'forecast-s1', '目标学生', { manager: '郑淼林' });
  renewalDb
    .prepare('INSERT INTO renewal_manager_target (report_id, user_id, manager_name, target_amount) VALUES (?, ?, ?, ?)')
    .run(reportId, USER, '郑淼林', 1000000);
  insertLivePerf(reportId, '郑淼林', { renew: 500000, student: '目标学生' });

  const forecast = getInsights(reportId, USER).forecast;
  assert.equal(forecast.total, 500000);
  assert.equal(forecast.task, 1000000);
  assert.equal(forecast.completion, 50);
  assert.equal(forecast.gap, 500000, '缺口=任务−已入账，不用外推值');
  assert.ok(forecast.daysInMonth >= 28 && forecast.daysInMonth <= 31);
  assert.ok(forecast.timeProgress >= 0 && forecast.timeProgress <= 100);
  assert.equal(forecast.byManager[0].gap, 500000);
});

test('预存账龄把未支付与已付未用分开统计', () => {
  const reportId = newReport();
  insertCoupon(reportId, { amount: 500, pay: '已支付', use: '未使用' });
  insertCoupon(reportId, { amount: 300, pay: '未支付', use: '未使用' });
  insertCoupon(reportId, { amount: 200, pay: '已支付', use: '已使用' });

  const deposit = getInsights(reportId, USER).deposit;
  assert.equal(deposit.summary.unpaid, 1);
  assert.equal(deposit.summary.unpaidAmount, 300);
  assert.equal(deposit.summary.paidUnused, 1);
  assert.equal(deposit.summary.paidUnusedAmount, 500);
  assert.equal(deposit.months.length, 1);
  assert.equal(deposit.months[0].created, 3);
  assert.equal(deposit.months[0].paid, 2);
  assert.equal(deposit.months[0].used, 1);
});
