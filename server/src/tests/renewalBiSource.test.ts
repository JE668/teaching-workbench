import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getFunnel, getRateStudents, getRiskStudentsPage } from '../renewal/analytics.js';

/**
 * 学生粒度事实的来源切换。
 *
 * 线上真实事故：BI 同步只写 renewal_student_detail，而 /analytics/bi 的漏斗
 * 一直在读 student_funnel（Excel 人工总表）。同步成功后接口仍返回 232/129，
 * 用户以为同步没生效。这里把优先级钉死：有系统明细就用系统明细。
 */

initRenewalDb();

let seq2 = 0;
function newReport(name: string): number {
  seq2 += 1;
  const r = renewalDb.prepare('INSERT INTO renewal_report (file_name) VALUES (?)').run(name + '-' + seq2);
  return Number(r.lastInsertRowid);
}

function addFunnel(
  reportId: number,
  studentId: string,
  manager: string | null,
  renewed: number,
  classLast1: number,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO student_funnel (
      report_id, manager_name, student_id, student_name, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, source_row
    ) VALUES (?, ?, ?, ?, '初二', '2025-09-01', 300, 1, '个性化', '1对1', ?, 1, ?, 1)
  `,
    )
    .run(reportId, manager, studentId, '学生' + studentId, classLast1, renewed);
}

function addDetail(
  reportId: number,
  studentId: string,
  manager: string | null,
  renewed: number,
  classLast1: number,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_detail (
      report_id, student_id, student_name, manager, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row
    ) VALUES (?, ?, ?, ?, '初二', '2025-09-01', 300, 1, '个性化', '1对1', ?, 1, ?, NULL, 1)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, manager, classLast1, renewed);
}

test('有系统明细时，续生漏斗/名单/风险名单全部改读明细，不再读人工总表', () => {
  const reportId = newReport('bi-source');
  // 人工总表：2 人，1 人续费
  addFunnel(reportId, 'F1', '李学管', 1, 1);
  addFunnel(reportId, 'F2', '李学管', 0, 1);
  // 系统明细（BI 快照）：3 人，2 人续费
  addDetail(reportId, 'D1', '李学管', 1, 1);
  addDetail(reportId, 'D2', '李学管', 1, 1);
  addDetail(reportId, 'D3', '李学管', 0, 1);

  const funnel = getFunnel(reportId);
  assert.equal(funnel.length, 1);
  assert.equal(funnel[0].students, 3, '分母必须是系统明细的 3 人，而不是人工总表的 2 人');
  assert.equal(funnel[0].renewed, 2);
  assert.equal(Math.round(funnel[0].renewRate ?? 0), 67);

  const students = getRateStudents(reportId);
  assert.deepEqual(
    students.map((s) => s.studentId),
    ['D1', 'D2', 'D3'],
    '续费在前，未续在后',
  );
  assert.equal(students.filter((s) => s.renewed).length, 2);
});

test('没有系统明细时回落到人工总表，Excel 老批次照旧能看', () => {
  const reportId = newReport('funnel-only');
  addFunnel(reportId, 'F1', '王学管', 1, 1);
  addFunnel(reportId, 'F2', '王学管', 0, 1);

  const funnel = getFunnel(reportId);
  assert.equal(funnel[0].students, 2);
  assert.equal(funnel[0].renewed, 1);
  assert.equal(getRateStudents(reportId).length, 2);
});

test('风险名单（未续且上月无课消）跟着来源一起切换', () => {
  const reportId = newReport('risk-source');
  // 人工总表里 1 人符合风险条件
  addFunnel(reportId, 'F1', '李学管', 0, 0);
  // 系统明细里 2 人符合
  addDetail(reportId, 'D1', '李学管', 0, 0);
  addDetail(reportId, 'D2', '李学管', 0, 0);
  addDetail(reportId, 'D3', '李学管', 1, 1);

  const page = getRiskStudentsPage(reportId, 1, 20);
  assert.equal(page.total, 2);
  assert.deepEqual(page.rows.map((r) => r.studentId).sort(), ['D1', 'D2']);
});

test('明细里学管为空的人归到未分配，而不是被 SUM/GROUP BY 静默丢掉', () => {
  const reportId = newReport('null-manager');
  addDetail(reportId, 'D1', null, 1, 1);
  addDetail(reportId, 'D2', '李学管', 0, 1);

  const funnel = getFunnel(reportId);
  const byName = new Map(funnel.map((row) => [row.managerName, row.students]));
  assert.equal(byName.get('未分配'), 1);
  assert.equal(byName.get('李学管'), 1);
});
