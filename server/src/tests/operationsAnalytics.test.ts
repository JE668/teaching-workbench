import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getOperationsOverview, getOperationsTrend, schoolYearStartOf } from '../operations/analytics.js';

/**
 * 经营看板口径：课时消耗（执行率分母含未结算、进行中月份不参与环比与月均）
 * 与营业收入（合同确认口径、实时快照优先于 Excel 业绩表）。
 */

initRenewalDb();

const USER = 777;

function newReport(name = '经营看板测试.xlsx', owner = USER): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-06 10:00:00')
  `,
    )
    .run(name, owner);
  return Number(inserted.lastInsertRowid);
}

let consumeRow = 0;
function addConsumption(
  reportId: number,
  month: string,
  teacher: string,
  records: number,
  _scheduled: number,
  actual: number,
  _unsettledHours: number,
  product = '1对1',
): void {
  // 已退役的 Excel 月表不再读；每个科次明细一行，覆盖 1对1 / 1对多两种个性化产品。
  const insert = renewalDb.prepare(
    'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, subject, teacher, teacher_no, product_type, consume_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (let i = 0; i < records; i += 1) {
    insert.run(
      reportId,
      month,
      'S' + ++consumeRow,
      '数学',
      teacher,
      'X1',
      product,
      actual / records,
      '2026-12-20T08:00:00.000Z',
    );
  }
}

function addSubject(
  reportId: number,
  id: string,
  name: string,
  opts: { subject?: string; hours?: number; segment?: string; manager?: string; teacher?: string } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_subject_detail
      (report_id, student_id, student_name, teacher, teacher_no, manager, grade, subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status, subject_renewed, source_row)
    VALUES (?, ?, ?, ?, 'X1', ?, '初三', '数学组', ?, ?, ?, '在读', 0, 2)
  `,
    )
    .run(
      reportId,
      id,
      name,
      opts.teacher ?? '张晋铭',
      opts.manager ?? '郑淼林',
      opts.subject ?? '数学',
      opts.hours ?? 30,
      opts.segment ?? '24-40小时',
    );
}

function addLivePerf(
  reportId: number,
  person: string,
  opts: { student?: string; renew?: number; refund?: number; product?: string; grade?: string } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_live_perf
      (report_id, uploaded_by, stat_month, person, person_no, campus, sign_staff, organization, student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount, live_income_amount, live_refund_amount, total_amount, bonus_type, source_row)
    VALUES (?, ?, '2026-12', ?, 'X1', '小榄龙山学习中心', '黄汉浜', '小榄龙山学习中心', ?, ?, '续费合同', ?, 0, ?, ?, 0, 0, (? - ?), 'USER_USER', 2)
  `,
    )
    .run(
      reportId,
      USER,
      person,
      opts.student ?? '学生甲',
      opts.grade ?? '初三',
      opts.product ?? '一对一',
      opts.renew ?? 0,
      opts.refund ?? 0,
      opts.renew ?? 0,
      opts.refund ?? 0,
    );
}

test('课时只统计个性化：班课不计入，进行中月份不进环比也不进月均', () => {
  const reportId = newReport('经营看板-课时.xlsx');
  addConsumption(reportId, '2026-10', '张晋铭', 50, 110, 100, 10);
  addConsumption(reportId, '2026-10', '王班课', 5, 0, 999, 0, '班课');
  addConsumption(reportId, '2026-11', '张晋铭', 40, 80, 80, 0);
  addConsumption(reportId, '2026-12', '张晋铭', 3, 6, 6, 0);
  addSubject(reportId, 'stu-1', '学生甲', { hours: 90, segment: '24-40小时' });
  addSubject(reportId, 'stu-2', '学生乙', { hours: 90, segment: '80小时以上', subject: '英语' });

  const overview = getOperationsOverview(reportId);
  const consumption = overview.consumption;

  assert.equal(consumption.months.length, 3);
  assert.equal(consumption.months[2].partial, true, '3 条明细的当月应标进行中');
  assert.equal(consumption.months[1].partial, false);

  // BI 科次明细不含排课与结算字段，不造执行率；班课的 999h 不在任何个性化汇总里。
  assert.equal(consumption.months[0].execution, null);
  assert.equal(consumption.total.execution, null);
  assert.equal(consumption.total.actualHours, 186);
  assert.equal(consumption.byTeacher.length, 1, '只有班课课时的老师也不得进入个性化老师榜');

  // 环比只比完整月：80 vs 100 → −20%
  assert.equal(Math.round(consumption.total.mom ?? 0), -20);
  // 月均 = (100 + 80) / 2 = 90；库存 180 → 2 个月
  assert.equal(consumption.inventory.remainingHours, 180);
  assert.equal(consumption.inventory.students, 2);
  assert.equal(consumption.inventory.monthsCover, 2);
  assert.equal(consumption.inventory.segments.length, 2);
  assert.equal(consumption.bySubjectHours[0].subject, '数学');
  assert.equal(consumption.byTeacher.length, 1);
});

test('累计课时从每年 9 月 1 日起算，上一学年留在趋势轴但不进合计', () => {
  assert.equal(schoolYearStartOf('2026-12'), '2026-09');
  assert.equal(schoolYearStartOf('2026-03'), '2025-09');
  assert.equal(schoolYearStartOf('2026-09'), '2026-09');
  assert.equal(schoolYearStartOf('未识别'), null);

  const reportId = newReport('经营看板-学年.xlsx', 779);
  addConsumption(reportId, '2026-08', '张晋铭', 10, 20, 20, 0);
  addConsumption(reportId, '2026-09', '张晋铭', 20, 40, 40, 0);
  addConsumption(reportId, '2026-10', '张晋铭', 30, 60, 60, 0);
  addSubject(reportId, 'stu-1', '学生甲');

  const consumption = getOperationsOverview(reportId).consumption;
  assert.equal(consumption.months.length, 3, '趋势轴仍保留 8 月');
  assert.equal(consumption.schoolYearStart, '2026-09');
  assert.equal(consumption.total.actualHours, 100, '20 + 60 + 20 中的 8 月不计入');
  assert.equal(consumption.byTeacher[0].actualHours, 100);
  assert.equal(consumption.byTeacher[0].sessions, 50);
  assert.equal(consumption.byTeacher[0].actualHours, 100, '累计范围与上方本学年课时同口径，不出现两个合计');
});

test('营业收入走实时快照，金额按新签+续费，退费单列；合同按人+学生+年级+类型去重', () => {
  const reportId = newReport('经营看板-收入.xlsx');
  addSubject(reportId, 'stu-1', '学生甲');
  // 同一个学生一次续了 1对1 和 1对多：业绩表两行，合同只有一份
  addLivePerf(reportId, '郑淼林', { student: '学生甲', renew: 10000, product: '一对一' });
  addLivePerf(reportId, '郑淼林', { student: '学生甲', renew: 5000, product: '一对多' });
  addLivePerf(reportId, '外签老师', { student: '学生乙', renew: 2000, refund: 500 });
  addLivePerf(reportId, '外签老师', { student: '学生丙', renew: 0, refund: 300, product: '其他' });
  // 同一个学生换了年级再签一单：这是第二份合同，不能并进上一份
  addLivePerf(reportId, '外签老师', { student: '学生乙', renew: 4000, grade: '高一' });

  const revenue = getOperationsOverview(reportId).revenue;

  assert.equal(revenue.source, 'live');
  // 5 行明细 → 4 份合同：多产品拆行并掉一次，换年级保留
  assert.equal(revenue.detailRows, 5);
  assert.equal(revenue.contracts, 4);
  assert.equal(revenue.students, 3);
  assert.equal(revenue.total, 21000);
  assert.equal(revenue.renewAmount, 21000);
  assert.equal(revenue.refundAmount, 800);
  assert.equal(revenue.newAmount, 0);
  // 单均合同额的分母是合同，不是明细行：21000 / 4
  assert.equal(revenue.avgOrder, 5250);
  // 学生丙只有退费、没有新签/续费：收入为 0，仍占一份合同，单均分母里要数出来
  assert.equal(revenue.zeroContracts, 1);
  assert.equal(Math.round(revenue.refundRate ?? -1), 4);

  // TOP 表按「单笔合同金额」列，同一学生的两笔合同不合并（用于核对单笔大单）
  assert.equal(revenue.topStudents.length, 4);
  assert.equal(revenue.topStudents[0].student, '学生甲');
  assert.equal(revenue.topStudents[0].amount, 10000);
  assert.equal(revenue.topStudents[1].amount, 5000);

  // 产品结构按行统计：同一份合同在它涉及的每个产品里各算一次
  const one2one = revenue.byProduct.find((row) => row.label === '一对一');
  assert.equal(one2one?.amount, 16000);
  assert.equal(one2one?.contracts, 3);
  assert.equal(one2one?.detailRows, 3);
  const one2many = revenue.byProduct.find((row) => row.label === '一对多');
  assert.equal(one2many?.contracts, 1);

  // 学管名单来自科次明细：郑淼林算学管，其他签单人归「非学管」
  const zheng = revenue.byPerson.find((row) => row.person === '郑淼林');
  const outsider = revenue.byPerson.find((row) => row.person === '外签老师');
  assert.equal(zheng?.isManager, true);
  // 郑淼林两行并成一份合同，明细行仍是 2
  assert.equal(zheng?.contracts, 1);
  assert.equal(zheng?.detailRows, 2);
  assert.equal(outsider?.isManager, false);
  assert.equal(outsider?.contracts, 3);
  assert.equal(revenue.byManager.length, 1);
  assert.equal(revenue.byManager[0].contracts, 1);
  assert.equal(revenue.byManager[0].detailRows, 2);
});

test('零金额合同也占一份合同，单均分母里单独数出来', () => {
  const reportId = newReport('经营看板-零金额.xlsx');
  addLivePerf(reportId, '郑淼林', { student: '学生甲', renew: 10000 });
  // 赠送 / 未确认：合同额 0，但确实签了一份，单均合同额要按两份分摊
  addLivePerf(reportId, '郑淼林', { student: '学生丁', renew: 0 });

  const revenue = getOperationsOverview(reportId).revenue;

  assert.equal(revenue.detailRows, 2);
  assert.equal(revenue.contracts, 2);
  assert.equal(revenue.zeroContracts, 1);
  assert.equal(revenue.avgOrder, 5000);
});

test('没有实时快照时不回退 Excel 个人业绩表，source 标 none', () => {
  const reportId = newReport('经营看板-回落.xlsx');
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_actual_perf
      (report_id, person, person_no, contract_type, student, contract_grade, product_type, new_amount, renew_amount, total_amount, source_row)
    VALUES (?, '郑淼林', 'X49763', '续费合同', '学生甲', '初三', '一对一', 0, 8000, 8000, 2)
  `,
    )
    .run(reportId);

  const revenue = getOperationsOverview(reportId).revenue;
  assert.equal(revenue.source, 'none');
  assert.equal(revenue.total, 0);
  assert.equal(revenue.syncedAt, null);
});

test('空批次不炸：课时与收入都返回零值骨架', () => {
  const reportId = newReport('经营看板-空.xlsx', 780);
  const overview = getOperationsOverview(reportId);
  assert.equal(overview.consumption.months.length, 0);
  assert.equal(overview.consumption.total.execution, null);
  assert.equal(overview.consumption.inventory.monthsCover, null);
  assert.equal(overview.revenue.total, 0);
  assert.equal(overview.revenue.source, 'none');
  assert.equal(overview.revenue.topStudents.length, 0);
});

const TREND_USER = 778;

function newReportOn(name: string, month: string, status = 'committed', userId = TREND_USER): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, ?, '小榄龙山学习中心', ?, 0, 0, ?, '', ?)
  `,
    )
    .run(name, month, userId, status, '2026-12-0' + (Math.random() * 9 + 1).toFixed(0) + ' 10:00:00');
  return Number(inserted.lastInsertRowid);
}

test('跨批次趋势：同月只留最新一份、未提交批次剔除、按月份升序', () => {
  const sept = newReportOn('经营看板-9月.xlsx', '2026-09');
  addConsumption(sept, '2026-09', '张晋铭', 10, 20, 20, 0);

  const octOld = newReportOn('经营看板-10月旧.xlsx', '2026-10');
  addConsumption(octOld, '2026-10', '张晋铭', 10, 20, 20, 0);

  const octNew = newReportOn('经营看板-10月新.xlsx', '2026-10');
  addConsumption(octNew, '2026-10', '张晋铭', 30, 60, 60, 0);

  const draft = newReportOn('经营看板-11月草稿.xlsx', '2026-11', 'draft');
  addConsumption(draft, '2026-11', '张晋铭', 99, 198, 198, 0);

  const trend = getOperationsTrend(TREND_USER);

  assert.deepEqual(
    trend.points.map((point) => point.month),
    ['2026-09', '2026-10'],
    '未提交的 11 月批次不进趋势',
  );
  const october = trend.points[1];
  assert.equal(october.reportId, octNew, '同一统计月取最新一份');
  assert.equal(october.sessions, 30, '旧批次的 10 节不应混进来');
  assert.equal(october.actualHours, 60);
  assert.ok(trend.note.includes('只取最新一份'), '口径要在 note 里写清，页面直接展示');
});

test('跨批次趋势只含自己的批次', () => {
  const months = getOperationsTrend(USER).points.map((point) => point.month);
  assert.ok(!months.includes('2026-09') && !months.includes('2026-10'), '别人账号的批次不能进自己的趋势');
});
