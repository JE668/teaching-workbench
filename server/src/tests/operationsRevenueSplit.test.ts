import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import operationsRoutes from '../operations/routes.js';
import type { AuthenticatedRequest } from '../types/index.js';
import { getOperatingIncome, INCOME_REPORT } from '../operations/income.js';
import {
  ensureTeacherAttrTable,
  getTeacherIncomeOverview,
  saveTeacherAttrAssignment,
} from '../operations/teacherIncome.js';

const MONTH = '2098-12';
const TEACHER = 'qa-attr-teacher-1';
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = 1;
  next();
});
app.use('/api/operations', operationsRoutes);
const server = createServer(app);
let baseUrl = '';
function addFact(key: string, value: number) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_fact (report_code, stat_month, metric_key, unit, value, dim_type, dim_value) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(INCOME_REPORT, MONTH, key, 'number', value, 'total', '');
}
before(async () => {
  initRenewalDb();
  ensureTeacherAttrTable();
  renewalDb
    .prepare('DELETE FROM renewal_metric_fact WHERE report_code = ? AND stat_month = ?')
    .run(INCOME_REPORT, MONTH);
  renewalDb
    .prepare('DELETE FROM renewal_metric_raw WHERE report_code = ? AND stat_month = ?')
    .run(INCOME_REPORT, MONTH);
  renewalDb.prepare('DELETE FROM renewal_teacher_income WHERE teacher_id = ?').run(TEACHER);
  renewalDb.prepare('DELETE FROM teacher_attr_assignment WHERE teacher_id = ?').run(TEACHER);
  for (const [key, value] of Object.entries({
    total_income: 1000,
    total_real_total_amount: 700,
    total_promotion_total_amount: 300,
    one_on_one_income_total: 600,
    otm_class_income_total: 100,
    small_class_income_total: 150,
    others_income_total: 150,
  }))
    addFact(key, value);
  const payload = [
    {
      campus_name: '校区甲',
      total_income: 600,
      total_real_total_amount: 410,
      total_promotion_total_amount: 190,
      one_on_one_income_total: 600,
      one_on_one_real_amount: 400,
      one_on_one_real_wash_amount: -10,
      otm_class_income_total: 0,
      otm_class_real_amount: 0,
      otm_class_real_wash_amount: 0,
      small_class_income_total: 0,
      small_class_real_amount: 0,
      small_class_real_wash_amount: 0,
      others_income_total: 0,
      others_real_amount: 0,
      others_real_wash_amount: 0,
    },
    {
      campus_name: '校区乙',
      total_income: 400,
      total_real_total_amount: 290,
      total_promotion_total_amount: 110,
      one_on_one_income_total: 0,
      one_on_one_real_amount: 0,
      one_on_one_real_wash_amount: 0,
      otm_class_income_total: 100,
      otm_class_real_amount: 100,
      otm_class_real_wash_amount: 0,
      small_class_income_total: 150,
      small_class_real_amount: 150,
      small_class_real_wash_amount: 0,
      others_income_total: 150,
      others_real_amount: 50,
      others_real_wash_amount: -10,
    },
  ];
  renewalDb
    .prepare('INSERT INTO renewal_metric_raw (report_code, stat_month, payload, fetched_at) VALUES (?, ?, ?, ?)')
    .run(INCOME_REPORT, MONTH, JSON.stringify(payload), '2098-12-20T00:00:00.000Z');
  renewalDb
    .prepare(
      `INSERT INTO renewal_teacher_income (period_kind, period_key, stat_month, teacher_id, teacher_no, teacher_name, line_name, department_name, campus_name, one_on_one, otm_exam, otm_quality, small_exam, small_quality, elite, total, fetched_at) VALUES ('month', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      MONTH,
      MONTH,
      TEACHER,
      'QA-ATTR-1',
      '属性测试老师',
      '个性化',
      '测试学习中心',
      '校区甲',
      100,
      20,
      10,
      30,
      10,
      5,
      175,
      '2098-12-20T00:00:00.000Z',
    );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});
after(async () => {
  server.close();
  await once(server, 'close');
  renewalDb
    .prepare('DELETE FROM renewal_metric_fact WHERE report_code = ? AND stat_month = ?')
    .run(INCOME_REPORT, MONTH);
  renewalDb
    .prepare('DELETE FROM renewal_metric_raw WHERE report_code = ? AND stat_month = ?')
    .run(INCOME_REPORT, MONTH);
  renewalDb.prepare('DELETE FROM renewal_teacher_income WHERE teacher_id = ?').run(TEACHER);
  renewalDb.prepare('DELETE FROM teacher_attr_assignment WHERE teacher_id = ?').run(TEACHER);
});

test('财务实际营收按校区、个性化/班课拆分，业务线外差额单列不摊派', () => {
  const income = getOperatingIncome(MONTH)!;
  assert.deepEqual(
    income.byCampus?.map((row) => [row.label, row.actual, row.promotion, row.total, row.share]),
    [
      ['校区甲', 410, 190, 600, 60],
      ['校区乙', 290, 110, 400, 40],
    ],
  );
  assert.deepEqual(
    income.byBusiness?.map((row) => [row.label, row.actual, row.promotion, row.total]),
    [
      ['个性化', 510, 190, 700],
      ['班课', 150, 0, 150],
      ['其他', 60, 90, 150],
    ],
  );
  assert.deepEqual(income.actualAdjustments, [
    { key: 'business_adjustment', label: '业务线外调整（如划归收入）', value: -20 },
  ]);
});

test('教师营收拆分个性化与班课，人工属性覆盖归科组并保留来源，可恢复自动', async () => {
  const initial = getTeacherIncomeOverview(MONTH)!.rows.find((row) => row.teacherId === TEACHER)!;
  assert.equal(initial.businessDepartment, '个性化教学部');
  assert.equal(initial.businessDepartmentSource, 'line');
  assert.equal(initial.personalizedRevenue, 130);
  assert.equal(initial.classRevenue, 45);
  assert.equal(initial.otherRevenue, 0);
  assert.equal(initial.groupSource, 'unclassified');
  saveTeacherAttrAssignment(TEACHER, { department: '班课教学部', subjectGroup: '物理组' });
  const manual = getTeacherIncomeOverview(MONTH)!;
  const row = manual.rows.find((item) => item.teacherId === TEACHER)!;
  assert.equal(row.businessDepartment, '班课教学部');
  assert.equal(row.businessDepartmentSource, 'manual');
  assert.equal(row.group, '物理组');
  assert.equal(row.groupSource, 'manual');
  assert.equal(manual.byGroup.find((group) => group.group === '物理组')?.total, 175);
  let response = await fetch(baseUrl + '/api/operations/teacher-income/attributes/' + TEACHER, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ department: '不存在的部门', subjectGroup: '' }),
  });
  assert.equal(response.status, 400);
  response = await fetch(baseUrl + '/api/operations/teacher-income/attributes/' + TEACHER, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ department: '班课教学部', subjectGroup: '英语组' }),
  });
  assert.equal(response.status, 200);
  assert.equal(getTeacherIncomeOverview(MONTH)!.rows.find((item) => item.teacherId === TEACHER)?.group, '英语组');
  response = await fetch(baseUrl + '/api/operations/teacher-income/attributes/' + TEACHER, { method: 'DELETE' });
  assert.equal(response.status, 200);
  const reset = getTeacherIncomeOverview(MONTH)!.rows.find((item) => item.teacherId === TEACHER)!;
  assert.equal(reset.businessDepartment, '个性化教学部');
  assert.equal(reset.groupSource, 'unclassified');
});
