import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  getCellDetail,
  getDepositOverview,
  getMultiPeriodComparison,
  getRateOverview,
  getStudentStatusSummary,
} from '../renewal/analytics.js';

/**
 * 概览口径回归：
 *  - 学生状态分布必须按学生身份去重（同一份工作簿的 4 个 tab 会列同一批人）；
 *  - 顶层/学管/科组必须同一套口径，教师明细的科次合计只能单独字段暴露。
 */

initRenewalDb();

let seqNo = 0;
function freshReport(): number {
  seqNo += 1;
  const r = renewalDb.prepare('INSERT INTO renewal_report (file_name) VALUES (?)').run('ov-' + seqNo);
  return Number(r.lastInsertRowid);
}

function addTeacher(
  reportId: number,
  tab: string,
  name: string,
  group: string,
  base: number,
  prepaid: number,
  renewed: number,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO teacher_stats (report_id, tab, teacher_name, subject_group, base_count, prepaid_count, renewed_count)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(reportId, tab, name, group, base, prepaid, renewed);
}

function addGrid(
  reportId: number,
  tab: string,
  row: {
    teacher: string;
    group: string;
    studentId: string;
    student: string;
    status: string;
    slot: number;
    sourceRow: number;
  },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO grid_students (report_id, tab, teacher_name, subject_group, student_id, student_name, status, slot_index, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(reportId, tab, row.teacher, row.group, row.studentId, row.student, row.status, row.slot, row.sourceRow);
}

test('学生状态分布跨 tab 去重，带 tab 只算该 tab', () => {
  const id = freshReport();
  addGrid(id, 'incentive', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S1',
    student: '学生A',
    status: 'normal',
    slot: 1,
    sourceRow: 5,
  });
  // 同一学生在学管 tab 被标成已预存：去重后这个人算一次，状态取优先级更高的 prepaid
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S1',
    student: '学生A',
    status: 'prepaid',
    slot: 1,
    sourceRow: 5,
  });
  addGrid(id, 'stage', {
    teacher: '乙',
    group: '文科组',
    studentId: 'S2',
    student: '学生B',
    status: 'normal',
    slot: 1,
    sourceRow: 6,
  });

  const all = getStudentStatusSummary(id);
  assert.deepEqual(all, [
    { status: 'prepaid', count: 1 },
    { status: 'normal', count: 1 },
  ]);

  const mentor = getStudentStatusSummary(id, 'mentor');
  assert.deepEqual(mentor, [{ status: 'prepaid', count: 1 }]);
});

test('顶层/学管/科组同一口径，教师明细科次合计单独暴露', () => {
  const id = freshReport();
  addTeacher(id, 'mentor', '甲', '数学组', 6, 3, 4);
  addTeacher(id, 'mentor', '乙', '数学组', 4, 1, 2);
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S1',
    student: '学生A',
    status: 'prepaid',
    slot: 1,
    sourceRow: 5,
  });
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S2',
    student: '学生B',
    status: 'normal',
    slot: 2,
    sourceRow: 5,
  });
  addGrid(id, 'mentor', {
    teacher: '乙',
    group: '数学组',
    studentId: 'S3',
    student: '学生C',
    status: 'normal',
    slot: 1,
    sourceRow: 6,
  });

  const ov = getRateOverview(id, 'mentor');
  // 学生口径：3 个格子里只有 1 个预存，没有任何格子被标成已续科
  assert.equal(ov.total, 3);
  assert.equal(ov.prepaidCount, 1);
  assert.equal(ov.renewedCount, 0);
  // 科组维度必须和顶层一致（曾经这里 SUM(teacher_stats)，同屏显示 33 人续费）
  const groupBase = ov.byGroup.reduce((sum, g) => sum + g.baseCount, 0);
  const groupRenewed = ov.byGroup.reduce((sum, g) => sum + g.renewedCount, 0);
  assert.equal(groupBase, 3);
  assert.equal(groupRenewed, 0);
  // 教师明细的科次口径单独给出：10 人次、6 续生
  assert.equal(ov.teacherBaseCount, 10);
  assert.equal(ov.teacherRenewedCount, 6);
});
test('学管矩阵下钻不再引用不存在的列，能按学管过滤学生', () => {
  const id = freshReport();
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S1',
    student: '学生A',
    status: 'normal',
    slot: 1,
    sourceRow: 5,
  });
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S2',
    student: '学生B',
    status: 'normal',
    slot: 2,
    sourceRow: 5,
  });
  renewalDb
    .prepare(
      `
    INSERT INTO student_funnel (report_id, manager_name, student_id, student_name, grade, renewed, source_row)
    VALUES (?, '学管甲', 'S1', '学生A', '初二', 0, 2), (?, '学管乙', 'S2', '学生B', '初一', 0, 3)
  `,
    )
    .run(id, id);

  const page = getCellDetail({ reportId: id, type: 'mentor', rowKey: '甲', colKey: '学管甲', page: 1, pageSize: 50 });
  assert.equal(page.total, 1);
  assert.equal(page.rows[0].studentName, '学生A');
  assert.equal(page.rows[0].managerName, '学管甲');
});

test('定金券关联学生按逗号拆开去重，不把「空」和线索算成人', () => {
  const id = freshReport();
  const insert = renewalDb.prepare(`
    INSERT INTO renewal_deposit_coupon (report_id, employee, amount, use_status, pay_status, student_id, student_name, grade, source_row)
    VALUES (?, '何欣渝', 500, '未使用', '已支付', ?, ?, '初二', ?)
  `);
  insert.run(id, 'STU1,STU2,空,空', '张三,李四,家长(线索),未知(线索)', 2);
  insert.run(id, 'STU2,空,空,空', '李四,空,空,空', 3);

  const ov = getDepositOverview(id);
  assert.equal(ov.totalCoupons, 2);
  // STU1 / STU2 两个人，而不是 2 行或 6 个 token
  assert.equal(ov.linkedStudents, 2);
});

test('多期趋势按请求的 tab 取数，不拿学管表冒充学段', () => {
  const id = freshReport();
  renewalDb
    .prepare(
      "UPDATE renewal_report SET uploaded_by = 9001, stat_month = '2026-12', center_name = '小榄龙山学习中心' WHERE id = ?",
    )
    .run(id);
  addTeacher(id, 'stage', '甲', '数学组', 2, 1, 1);
  addTeacher(id, 'mentor', '甲', '数学组', 3, 1, 0);
  addGrid(id, 'stage', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S1',
    student: '学生A',
    status: 'prepaid',
    slot: 1,
    sourceRow: 5,
  });
  addGrid(id, 'stage', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S2',
    student: '学生B',
    status: 'normal',
    slot: 2,
    sourceRow: 5,
  });
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S1',
    student: '学生A',
    status: 'prepaid',
    slot: 1,
    sourceRow: 5,
  });
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S2',
    student: '学生B',
    status: 'normal',
    slot: 2,
    sourceRow: 5,
  });
  addGrid(id, 'mentor', {
    teacher: '甲',
    group: '数学组',
    studentId: 'S3',
    student: '学生C',
    status: 'normal',
    slot: 3,
    sourceRow: 5,
  });

  const stage = getMultiPeriodComparison({ userId: 9001, tab: 'stage' });
  assert.equal(stage.periods.length, 1);
  assert.equal(stage.periods[0].totalStudents, 2);

  const mentor = getMultiPeriodComparison({ userId: 9001 });
  assert.equal(mentor.periods[0].totalStudents, 3);

  assert.throws(() => getMultiPeriodComparison({ userId: 9001, tab: 'bogus' }), /未知的统计表 tab/);
});
