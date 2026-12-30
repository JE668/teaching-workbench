import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { buildFocusPlan, getActionList, type ActionListItem } from '../renewal/actionList.js';
import { getPlanDaySnapshot, writePlanDay } from '../renewal/biPlan.js';

initRenewalDb();

const THIS_WEEK = '2026-12-14';
const LAST_WEEK = '2026-12-07';

function seedReport(fileName = 'actions.xlsx'): number {
  const report = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES (?, 1, '2026-12', '中心A', 0, 0, 'committed', 521)",
    )
    .run(fileName);
  return Number(report.lastInsertRowid);
}

function seed(): number {
  renewalDb.exec('DELETE FROM renewal_report;');
  const reportId = seedReport();

  const plan = renewalDb.prepare(
    'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, grade, manager, subject, student_status, course_num, plan_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const planRow = (
    which: 'this' | 'last',
    studentId: string,
    studentName: string,
    grade: string,
    manager: string,
    subject: string,
    hours: number,
  ) => {
    plan.run(
      reportId,
      which === 'this' ? THIS_WEEK : LAST_WEEK,
      which === 'this' ? '2026-12-20' : '2026-12-13',
      studentId,
      studentName,
      grade,
      manager,
      subject,
      '在读',
      1,
      hours,
      '2026-12-17T08:00:00Z',
    );
  };

  // 本周排课：张三本周排完归零；赵六两周内结课；王五余额充足不进结课预警
  planRow('this', 'S1', '张三', '初二', '李学管', '数学', 10);
  planRow('this', 'S3', '王五', '初一', '李学管', '物理', 4);
  planRow('this', 'S4', '赵六', '高一', '王学管', '数学', 2);
  // 上周有课、本周没排：李四有余额；周九余额偏低；钱七余额已耗尽；吴十余额未知
  planRow('last', 'S2', '李四', '初三', '王学管', '英语', 8);
  planRow('last', 'S5', '钱七', '初三', '李学管', '化学', 6);
  planRow('last', 'S7', '周九', '初二', '王学管', '数学', 2);
  planRow('last', 'S8', '吴十', '初三', '李学管', '物理', 3);

  const remaining = renewalDb.prepare(
    'INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject, remaining_hours, last_month_subject_status) VALUES (?, ?, ?, ?, ?, ?)',
  );
  remaining.run(reportId, 'S1', '张三', '数学', 6, '在读');
  remaining.run(reportId, 'S2', '李四', '英语', 12, '在读');
  remaining.run(reportId, 'S3', '王五', '物理', 30, '在读');
  remaining.run(reportId, 'S4', '赵六', '数学', 3, '在读');
  remaining.run(reportId, 'S5', '钱七', '化学', 0, '在读');
  remaining.run(reportId, 'S7', '周九', '数学', 1, '在读');
  // S8 吴十故意不写余额行 -> gap bucket unknown

  const rate = renewalDb.prepare(
    'INSERT INTO renewal_student_detail (report_id, student_id, student_name, manager, grade, enroll_days, course_product, class_last1, class_last2, renewed, source_row) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const rateRow = (
    studentId: string,
    studentName: string,
    manager: string,
    grade: string,
    enrollDays: number,
    courseProduct: string,
    class1: number,
    class2: number,
    renewed: number,
    sourceRow: number,
  ) => {
    rate.run(
      reportId,
      studentId,
      studentName,
      manager,
      grade,
      enrollDays,
      courseProduct,
      class1,
      class2,
      renewed,
      sourceRow,
    );
  };
  rateRow('S1', '张三', '李学管', '初二', 90, '数学', 2, 3, 0, 2);
  rateRow('S2', '李四', '王学管', '初三', 120, '英语', 4, 5, 1, 3);
  rateRow('S3', '王五', '李学管', '初一', 60, '物理', 5, 6, 1, 4);
  rateRow('S4', '赵六', '王学管', '高一', 40, '数学', 3, 4, 1, 5);
  rateRow('S5', '钱七', '李学管', '初三', 200, '化学', 2, 2, 1, 6);
  rateRow('S6', '孙八', '王学管', '高一', 20, '1对1', 0, 2, 0, 7);
  rateRow('S7', '周九', '王学管', '初二', 80, '数学', 3, 3, 0, 8);
  rateRow('S8', '吴十', '李学管', '初三', 150, '物理', 6, 6, 1, 9);

  // 未支付定金券仍在库中，但今日行动不应再把它当成经营动作
  const coupon = renewalDb.prepare(
    'INSERT INTO renewal_deposit_coupon (report_id, employee, amount, created_at, pay_status, student_id, student_name, grade, use_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  coupon.run(reportId, '李学管', 500, '2026-12-01T10:00:00+08:00', '未支付', 'S1', '张三', '初二', '未使用');
  return reportId;
}

test('今日行动：本周即将结课、未排课、续生未续合成名单，去掉定金券并按紧急度排序', () => {
  const reportId = seed();
  const payload = getActionList(reportId, '2026-12-17');
  assert.equal(payload.date, '2026-12-17');
  assert.deepEqual(
    payload.items.map((item) => item.key),
    [
      'hours:id:S1',
      'noPlan:id:S2',
      'hours:id:S4',
      'noPlan:id:S7',
      'unrenewed:id:S6',
      'noPlan:id:S8',
      'unrenewed:id:S1',
      'unrenewed:id:S7',
    ],
  );
  assert.ok(payload.items.every((item) => item.kind !== ('deposit' as string)));

  const byKey = new Map(payload.items.map((item) => [item.key, item]));

  const zhangHours = byKey.get('hours:id:S1')!;
  assert.equal(zhangHours.studentName, '张三');
  assert.equal(zhangHours.studentKey, 'id:S1');
  assert.equal(zhangHours.owner, '李学管');
  assert.equal(zhangHours.subject, '数学');
  assert.equal(zhangHours.remainingHours, 6);
  assert.equal(zhangHours.planHours, 10);
  assert.equal(zhangHours.afterHours, 0);
  assert.equal(zhangHours.rank, 0);
  assert.equal(zhangHours.alsoOther, true);
  assert.match(zhangHours.riskReason, /本周排完就归零/);
  assert.match(zhangHours.advice, /立即约谈续费/);

  const zhaoHours = byKey.get('hours:id:S4')!;
  assert.equal(zhaoHours.rank, 1);
  assert.equal(zhaoHours.remainingHours, 3);
  assert.equal(zhaoHours.planHours, 2);
  assert.equal(zhaoHours.afterHours, 1);
  assert.equal(zhaoHours.alsoOther, false);
  assert.match(zhaoHours.riskReason, /两周内结课/);

  const liNoPlan = byKey.get('noPlan:id:S2')!;
  assert.equal(liNoPlan.rank, 0);
  assert.equal(liNoPlan.subject, '英语');
  assert.equal(liNoPlan.remainingHours, 12);
  assert.equal(liNoPlan.planHours, 8);
  assert.match(liNoPlan.riskReason, /上周排课 8h，本周未排课/);
  assert.match(liNoPlan.riskReason, /仍有剩余 12h/);
  assert.match(liNoPlan.advice, /补上本周排课/);

  const zhouNoPlan = byKey.get('noPlan:id:S7')!;
  assert.equal(zhouNoPlan.rank, 1);
  assert.equal(zhouNoPlan.remainingHours, 1);
  assert.match(zhouNoPlan.riskReason, /剩余仅 1h/);
  assert.match(zhouNoPlan.advice, /补排时间/);

  const wuNoPlan = byKey.get('noPlan:id:S8')!;
  assert.equal(wuNoPlan.rank, 2);
  assert.equal(wuNoPlan.remainingHours, null);
  assert.equal(wuNoPlan.planHours, 3);
  assert.match(wuNoPlan.riskReason, /剩余课时未知/);

  const sunUnrenewed = byKey.get('unrenewed:id:S6')!;
  assert.equal(sunUnrenewed.rank, 1);
  assert.equal(sunUnrenewed.owner, '王学管');
  assert.equal(sunUnrenewed.subject, '1对1');
  assert.match(sunUnrenewed.riskReason, /续生率未续，上月课消 0 节，入学 20 天/);
  assert.match(sunUnrenewed.advice, /复课或续费/);

  const zhangUnrenewed = byKey.get('unrenewed:id:S1')!;
  assert.equal(zhangUnrenewed.rank, 2);
  assert.equal(zhangUnrenewed.alsoOther, true);
  assert.match(zhangUnrenewed.riskReason, /上月课消 2 节/);
  assert.match(zhangUnrenewed.advice, /确认续费意向/);
  assert.equal(byKey.get('unrenewed:id:S7')!.alsoOther, true);

  // 王五余额充足不进结课预警；钱七余额为 0 不作为「未排课」让学管去排课
  assert.equal(byKey.has('hours:id:S3'), false);
  assert.equal(byKey.has('noPlan:id:S5'), false);

  assert.deepEqual(
    { ...payload.stats },
    {
      total: 8,
      students: 6,
      urgent: 2,
      classToday: 0,
      hours: 2,
      hoursRunout: 1,
      unrenewed: 3,
      noPlan: 3,
      churn: 0,
      multiStudents: 2,
      multiItems: 4,
    },
  );
});

test('今日行动：只传 reportId 也兼容；日期非法回落今天且不报错', () => {
  const reportId = seed();
  const onlyReport = getActionList(reportId);
  assert.match(onlyReport.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Array.isArray(onlyReport.items));
  assert.equal(typeof onlyReport.stats.total, 'number');

  const fallback = getActionList(reportId, '2026-02-30');
  assert.match(fallback.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(fallback.date, '2026-02-30');
});

test('今日行动：没有排课或续生率数据时返回空清单而不是报错', () => {
  renewalDb.exec('DELETE FROM renewal_report;');
  const reportId = seedReport('empty.xlsx');
  const empty = getActionList(reportId, '2026-12-17');
  assert.deepEqual(empty.items, []);
  assert.deepEqual(
    { ...empty.stats },
    {
      total: 0,
      students: 0,
      urgent: 0,
      classToday: 0,
      hours: 0,
      hoursRunout: 0,
      unrenewed: 0,
      noPlan: 0,
      churn: 0,
      multiStudents: 0,
      multiItems: 0,
    },
  );
});

test('今日行动：BI 日快照按学生合并多科今日课程，零行快照和未同步分开', () => {
  const reportId = seed();
  const row = (studentId: string, studentName: string, subject: string, hours: number, courseNum = 1) => ({
    planDate: '2026-12-17',
    studentId,
    studentName,
    grade: '初二',
    manager: '李学管',
    teacher: null,
    subject,
    productType: '1对1',
    studentStatus: '在读',
    chargeStatus: '正常',
    periodName: '晚间',
    courseNum,
    planHours: hours,
    sourceRow: 2,
  });
  writePlanDay(reportId, '2026-12-17', [
    row('S1', '张三', '数学', 2),
    row('S1', '张三', '物理', 1.5),
    row('S6', '孙八', '英语', 2, 2),
  ]);
  const payload = getActionList(reportId, '2026-12-17');
  const classes = payload.items.filter((item) => item.kind === 'classToday');
  assert.deepEqual(classes.map((item) => item.key).sort(), ['classToday:id:S1', 'classToday:id:S6']);
  const zhang = classes.find((item) => item.key === 'classToday:id:S1')!;
  assert.equal(zhang.planHours, 3.5);
  assert.equal(zhang.subject, '数学、物理');
  assert.equal(zhang.rank, 1);
  assert.match(zhang.riskReason, /今天有 2 次课，共 3.5h/);
  assert.equal(payload.stats.classToday, 2);
  assert.ok(payload.items.some((item) => item.key === 'hours:id:S1'));

  assert.throws(() => writePlanDay(reportId, '2026-12-16', [row('S1', '张三', '数学', 2)]), /日期不符/);
  assert.equal(getPlanDaySnapshot(reportId, '2026-12-17')!.rows.length, 3);
  assert.equal(getPlanDaySnapshot(reportId, '2026-12-18'), null);
  assert.equal(getActionList(reportId, '2026-12-18').stats.classToday, 0);

  writePlanDay(reportId, '2026-12-17', []);
  const emptyDay = getPlanDaySnapshot(reportId, '2026-12-17')!;
  assert.equal(emptyDay.rows.length, 0);
  assert.equal(getActionList(reportId, '2026-12-17').stats.classToday, 0);
});

function focusItem(key: string, studentKey: string, owner: string, rank: number): ActionListItem {
  return {
    key,
    kind: 'unrenewed',
    studentKey,
    studentName: studentKey,
    studentId: studentKey.replace('id:', ''),
    owner,
    grade: null,
    subject: null,
    remainingHours: null,
    planHours: null,
    afterHours: null,
    studentStatus: null,
    alsoOther: false,
    rank,
    riskReason: '',
    advice: '',
  };
}

test('今日聚焦：每人配额内按紧急度挑，一个学生只推一条，其余留在本周池', () => {
  const items = [
    focusItem('hours:id:A', 'id:A', '郑淼林', 0),
    focusItem('noPlan:id:A', 'id:A', '郑淼林', 1),
    focusItem('unrenewed:id:B', 'id:B', '郑淼林', 2),
    focusItem('churn:id:C', 'id:C', '林碧桃', 0),
  ];
  const plan = buildFocusPlan(items, 1);
  assert.equal(plan.quotaPerOwner, 1);
  assert.deepEqual(
    plan.items.map((item) => item.key),
    ['hours:id:A', 'churn:id:C'],
  );
  assert.equal(plan.deferred, 2);
  assert.deepEqual(
    plan.byOwner.map((row) => [row.owner, row.total, row.picked, row.pending]),
    [
      ['郑淼林', 3, 1, 2],
      ['林碧桃', 1, 1, 0],
    ],
  );

  // 配额越界收敛到 1~20，别让页面传 0 或 999 把名单清零或铺满
  assert.equal(buildFocusPlan(items, 0).quotaPerOwner, 1);
  assert.equal(buildFocusPlan(items, 999).quotaPerOwner, 20);
  assert.equal(buildFocusPlan(items).quotaPerOwner, 5);
  assert.equal(buildFocusPlan(items, 5).items.length, 3, '张三的两条行动只推一条，配额再多也不重复推同一学生');
});

test('今日行动接口默认带今日聚焦，配额可由参数调整', () => {
  const reportId = seed();
  const payload = getActionList(reportId, '2026-12-18');
  assert.ok(payload.focus);
  assert.equal(payload.focus!.quotaPerOwner, 5);
  assert.equal(payload.focus!.items.length + payload.focus!.deferred, payload.items.length);
  const tight = getActionList(reportId, '2026-12-18', { focusQuota: 1 });
  assert.equal(tight.focus!.quotaPerOwner, 1);
  assert.ok(tight.focus!.items.length <= tight.items.length);
});
