import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import type { AuthenticatedRequest } from '../types/index.js';
import { getCapacityForecast } from '../operations/capacityForecast.js';
import { INCOME_REPORT } from '../operations/income.js';
import { ensureTeacherAttrTable, saveTeacherAttrAssignment } from '../operations/teacherIncome.js';

const USER = 7101;
const OTHER = 7102;
const MONTH = '2098-12';
const PREV = '2097-12';
const AS_OF = '2098-12-16';
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = USER;
  next();
});
app.use('/api/operations', operationsRoutes);
const server = createServer(app);
let baseUrl = '';
let curReport = 0;
let prevReport = 0;
function report(owner: number, month: string, name: string): number {
  return Number(
    renewalDb
      .prepare(
        "INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by, uploaded_at, status) VALUES (?, ?, ?, ?, ?, 'committed')",
      )
      .run(name, name, month, owner, `${month}-01 00:00:00`).lastInsertRowid,
  );
}
function live(
  reportId: number,
  owner: number,
  month: string,
  person: string,
  newAmount: number,
  renewAmount: number,
  refund: number,
  org = '测试学习中心',
) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, organization, campus, new_amount, renew_amount, refund_amount, total_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      reportId,
      owner,
      month,
      person,
      org,
      '测试学习中心',
      newAmount,
      renewAmount,
      refund,
      newAmount + renewAmount - refund,
    );
}
function consume(reportId: number, month: string, subject: string, product: string, hours: number, fetchedAt: string) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, student_name, subject, teacher, product_type, consume_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      reportId,
      month,
      'S-' + subject + product,
      '学生' + subject,
      subject,
      '授课' + subject,
      product,
      hours,
      fetchedAt,
    );
}
function incomeRaw(month: string, campus: string, actual: number, total: number) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_raw (owner_id, report_code, stat_month, payload, fetched_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(
      USER,
      INCOME_REPORT,
      month,
      JSON.stringify([
        {
          campus_name: campus,
          total_income: total,
          total_real_total_amount: actual,
          total_promotion_total_amount: total - actual,
          one_on_one_income_total: total,
          one_on_one_real_amount: actual,
          one_on_one_real_wash_amount: 0,
        },
      ]),
      `${month}-18T00:00:00.000Z`,
    );
}
function saturationRaw(month: string, campus: string, ooo: number, otm: number, range: string) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_metric_raw (owner_id, report_code, stat_month, payload, fetched_at) VALUES (?, 'subjectGroupSaturationMon', ?, ?, ?)",
    )
    .run(
      USER,
      month,
      JSON.stringify([
        {
          campus_name: campus,
          subject_name: '汇总',
          subject_group_name: '汇总',
          grade_name: '汇总',
          product_type_name: '汇总',
          ooo_consume_hours: ooo,
          otm_consume_hours: otm,
          consume_hours: ooo + otm,
          between_date: range,
        },
      ]),
      `${month}-18T00:00:00.000Z`,
    );
}
function fact(month: string, value: number) {
  for (const key of ['total_income', 'total_real_total_amount'])
    renewalDb
      .prepare(
        "INSERT INTO renewal_metric_fact (owner_id, report_code, stat_month, metric_key, unit, value, dim_type, dim_value) VALUES (?, ?, ?, ?, 'number', ?, 'total', '')",
      )
      .run(USER, INCOME_REPORT, month, key, value);
}
function teacher(month: string, id: string, name: string, total: number) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_teacher_income (owner_id, period_kind, period_key, stat_month, teacher_id, teacher_no, teacher_name, line_name, department_name, campus_name, one_on_one, otm_exam, otm_quality, small_exam, small_quality, elite, total, fetched_at) VALUES (?, 'month', ?, ?, ?, ?, ?, '个性化', '测试学习中心', ' campus甲 ', ?, 0, 0, 0, 0, 0, ?, ?)",
    )
    .run(USER, month, month, id, 'F-' + id, name, total, total, `${month}-20T00:00:00.000Z`);
}
function plan(weekStart: string, student: string, subject: string, hours: number, product = '1对1') {
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, subject, product_type, student_status, course_num, plan_hours) VALUES (?, ?, ?, ?, '计划学生', ?, ?, '在读', 1, ?)",
    )
    .run(curReport, weekStart, weekStart, student, subject, product, hours);
}
before(async () => {
  initRenewalDb();
  ensureTeacherAttrTable();
  curReport = report(USER, MONTH, 'forecast-current');
  prevReport = report(USER, PREV, 'forecast-prev');
  renewalDb
    .prepare(
      "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, manager, teacher, subject, subject_renewed) VALUES (?, 'S1', '甲', '学管乙', '教师乙', '数学', 0)",
    )
    .run(curReport);
  renewalDb
    .prepare(
      "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, manager, teacher, subject, subject_renewed) VALUES (?, 'S0', '去年学生', '学管乙', '教师乙', '数学', 0)",
    )
    .run(prevReport);
  renewalDb
    .prepare("INSERT INTO renewal_person_department (user_id, person, department) VALUES (?, '班主任丙', '精品课堂部')")
    .run(USER);
  live(curReport, USER, MONTH, '学管乙', 100, 300, 50);
  live(curReport, USER, MONTH, '教师乙', 0, 100, 0);
  live(curReport, USER, MONTH, '外援丁', 100, 0, 0, '外部合作部');
  live(curReport, USER, MONTH, '班主任丙', 0, 0, 0);
  live(prevReport, USER, PREV, '学管乙', 100, 200, 0);
  live(prevReport, USER, PREV, '教师乙', 0, 100, 0);
  renewalDb
    .prepare(
      "INSERT INTO renewal_manager_target (report_id, user_id, manager_name, target_amount) VALUES (?, ?, '学管乙', 500)",
    )
    .run(curReport, USER);
  renewalDb
    .prepare(
      "INSERT INTO renewal_manager_target (report_id, user_id, manager_name, target_amount) VALUES (?, ?, '教师乙', 100)",
    )
    .run(curReport, USER);
  incomeRaw(MONTH, '校区甲', 800, 900);
  incomeRaw(PREV, '校区甲', 400, 500);
  fact(MONTH, 800);
  fact(PREV, 400);
  saturationRaw(MONTH, '校区甲', 80, 20, '20981201~20981216');
  saturationRaw(PREV, '校区甲', 40, 0, '20971201~20971216');
  consume(curReport, MONTH, '数学', '1对1', 60, `${AS_OF}T04:00:00.000Z`);
  consume(curReport, MONTH, '英语', '1对多', 40, `${AS_OF}T04:00:00.000Z`);
  consume(curReport, MONTH, '数学', '小班', 10, `${AS_OF}T04:00:00.000Z`);
  consume(prevReport, PREV, '数学', '1对1', 50, `${PREV}-16T04:00:00.000Z`);
  teacher(MONTH, 'qa-f-math', '数学老师', 300);
  teacher(MONTH, 'qa-f-eng', '英语老师', 120);
  teacher(PREV, 'qa-f-math-prev', '去年数学老师', 150);
  saveTeacherAttrAssignment('qa-f-math', { subjectGroup: '数学组' }, USER);
  saveTeacherAttrAssignment('qa-f-eng', { subjectGroup: '文科组' }, USER);
  saveTeacherAttrAssignment('qa-f-math-prev', { subjectGroup: '数学组' }, USER);
  renewalDb
    .prepare('INSERT INTO renewal_ops_target (owner_id, stat_month, target_value) VALUES (?, ?, 240)')
    .run(USER, MONTH);
  plan('2098-12-15', 'S1', '数学', 5);
  plan('2098-12-15', 'S2', '英语', 4);
  plan('2098-12-08', 'S1', '数学', 4);
  plan('2098-12-22', 'S3', '物理', 6, '1对多');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});
after(async () => {
  server.close();
  await once(server, 'close');
});

test('产能预测：任务达成不减退费，部门占比和同比只在基期存在时计算', () => {
  const f = getCapacityForecast(USER, MONTH, { asOf: AS_OF })!;
  assert.deepEqual(
    {
      newAmount: f.taskAchievement.newAmount,
      renewAmount: f.taskAchievement.renewAmount,
      achievement: f.taskAchievement.achievement,
      refundAmount: f.taskAchievement.refundAmount,
      netAmount: f.taskAchievement.netAmount,
      targetAmount: f.taskAchievement.targetAmount,
      completionPct: f.taskAchievement.completionPct,
    },
    {
      newAmount: 200,
      renewAmount: 400,
      achievement: 600,
      refundAmount: 50,
      netAmount: 550,
      targetAmount: 600,
      completionPct: 100,
    },
  );
  const manager = f.byDepartment.find((d) => d.label === '学习管理部')!;
  assert.deepEqual(
    [
      manager.amount,
      manager.refundAmount,
      manager.netAmount,
      manager.sharePct,
      manager.lastYearAmount,
      manager.yoyPct,
      manager.classification,
    ],
    [400, 50, 350, 66.67, 300, 33.33, 'roster'],
  );
  assert.deepEqual(
    [
      f.byDepartment.find((d) => d.label === '个性化教学部')!.amount,
      f.byDepartment.find((d) => d.label === '外部合作部')!.lastYearAmount,
      f.byDepartment.find((d) => d.label === '外部合作部')!.yoyPct,
    ],
    [100, 0, null],
  );
  assert.equal(f.byDepartment.find((d) => d.label === '精品课堂部')!.amount, 0);
});
test('科组与校区营收、课时同比与现状分列，缺失基期不造零', () => {
  const f = getCapacityForecast(USER, MONTH, { asOf: AS_OF })!;
  const math = f.byGroup.find((g) => g.label === '数学组')!;
  const eng = f.byGroup.find((g) => g.label === '文科组')!;
  assert.deepEqual(
    [math.amount, math.lastYearAmount, math.yoyPct, math.hours, math.lastYearHours, math.hoursYoyPct],
    [300, 150, 100, 60, 50, 20],
  );
  assert.deepEqual(
    [eng.amount, eng.lastYearAmount, eng.yoyPct, eng.hours, eng.lastYearHours, eng.hoursYoyPct],
    [120, 0, null, 40, 0, null],
  );
  const campus = f.byCampus.find((c) => c.label === '校区甲')!;
  assert.deepEqual(
    [
      campus.amount,
      campus.lastYearAmount,
      campus.yoyPct,
      campus.hours,
      campus.lastYearHours,
      campus.hoursYoyPct,
      campus.hoursAsOf,
    ],
    [800, 400, 100, 100, 40, 150, '2098-12-01~2098-12-16'],
  );
});
test('月度课时预测按个性化实际与工作日进度，计划在读/新出现科次仅作前瞻', () => {
  const hours = getCapacityForecast(USER, MONTH, { asOf: AS_OF })!.hoursForecast;
  assert.deepEqual(
    [
      hours.actualHours,
      hours.targetHours,
      hours.elapsedWorkingDays,
      hours.totalWorkingDays,
      hours.workingProgressPct,
      hours.projectedHours,
      hours.completionPct,
      hours.projectedCompletionPct,
      hours.gapHours,
      hours.projectedGapHours,
      hours.activePlanPairs,
      hours.newPlanPairs,
      hours.thisWeekPlanHours,
      hours.nextWeekPlanHours,
    ],
    [100, 240, 12, 23, 52.17, 191.67, 41.67, 79.86, 140, -48.33, 2, 1, 9, 6],
  );
  assert.equal(hours.progressAsOf, AS_OF);
});
test('产能预测接口：默认最新月、非法月份 400，其他账号不读当前账号批次', async () => {
  const ok = await fetch(baseUrl + '/api/operations/capacity-forecast?month=' + MONTH + '&asOf=' + AS_OF);
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { forecast: { month: string; taskAchievement: { achievement: number } } };
  assert.equal(body.forecast.month, MONTH);
  assert.equal(body.forecast.taskAchievement.achievement, 600);
  const invalid = await fetch(baseUrl + '/api/operations/capacity-forecast?month=2098-13');
  assert.equal(invalid.status, 400);
  const other = getCapacityForecast(OTHER, MONTH, { asOf: AS_OF })!;
  assert.equal(other.reportId, null);
  assert.equal(other.taskAchievement.achievement, 0);
  assert.equal(other.hoursForecast.dataAsOf, null);
});
