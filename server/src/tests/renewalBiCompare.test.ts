import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getBiCompare, getBiOverview } from '../renewal/analytics.js';

/**
 * 环比：上一批（同用户、更早的 stat_month、优先同校区）跑同一套 getBiOverview。
 * 这里守三件事：口径与屏幕一致、选批次有优先级、空批次和缺月份不硬算。
 *
 * 用例之间共用同一个 sqlite 库，所以每个用例用自己的 uploaded_by：
 * 环比是「同用户的上一批」，换个 owner 就天然隔离，不靠清表。
 */

initRenewalDb();

let seq = 0;

function makeReport(row: { month?: string | null; center?: string | null; owner: number }): number {
  seq += 1;
  const r = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, stat_month, center_name, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('cmp-' + seq, row.month ?? null, row.center ?? null, row.owner);
  return Number(r.lastInsertRowid);
}

function addStudent(reportId: number, studentId: string, renewed: number): void {
  renewalDb
    .prepare(
      `
    INSERT INTO student_funnel (
      report_id, manager_name, student_id, student_name, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, source_row
    ) VALUES (?, '李学管', ?, ?, '初二', '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, 1)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, renewed);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_detail (
      report_id, student_id, student_name, manager, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row
    ) VALUES (?, ?, ?, '李学管', '初二', '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, NULL, 1)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, renewed);
}

function addSubject(reportId: number, studentId: string, subject: string, renewed: number | null): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_subject_detail (
      report_id, student_id, student_name, teacher, teacher_no, manager, grade,
      subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
      course_product, subject_renewed, renew_product, renew_hours, source_row
    ) VALUES (?, ?, ?, '张老师', 'T1', '李学管', '初二', '数学组', ?, 10, '0-12', '在读', '1对1', ?, '未知', 0, 1)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, subject, renewed);
}

function addManager(reportId: number, row: { manager: string; cashflow: number; task: number }): void {
  renewalDb
    .prepare(
      `INSERT OR REPLACE INTO renewal_manager_target (report_id, user_id, manager_name, target_amount)
    SELECT id, uploaded_by, ?, ? FROM renewal_report WHERE id = ?`,
    )
    .run(row.manager, row.task, reportId);
  renewalDb
    .prepare(
      `INSERT INTO renewal_live_perf
    (report_id, uploaded_by, person, student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount, total_amount, source_row)
    VALUES (?, 1, ?, '环比学生', '初二', '续费合同', '一对一', 0, ?, 0, ?, 1)`,
    )
    .run(reportId, row.manager, row.cashflow, row.cashflow);
}

/** 一批完整数据：4 个学生 3 个续费，4 个科次 2 个紫，现金流 4 万 × scale / 目标 8 万 */
function seedMonth(owner: number, month: string, center: string, scale: number): number {
  const id = makeReport({ month, center, owner });
  addStudent(id, 'S1', 1);
  addStudent(id, 'S2', 1);
  addStudent(id, 'S3', 1);
  addStudent(id, 'S4', 0);
  addSubject(id, 'S1', '数学', 1);
  addSubject(id, 'S2', '英语', 1);
  addSubject(id, 'S3', '数学', 0);
  addSubject(id, 'S4', '数学', null);
  addManager(id, { manager: '李学管', cashflow: 40000 * scale, task: 80000 });
  return id;
}

test('环比取上一批的同口径数：续生率、续科率、现金流都对得上', () => {
  const owner = 101;
  const prev = seedMonth(owner, '2026-10', '五山校区', 1);
  const cur = seedMonth(owner, '2026-11', '五山校区', 2);

  const cmp = getBiCompare(cur, owner);
  assert.ok(cmp);
  assert.equal(cmp.reportId, prev);
  assert.equal(cmp.statMonth, '2026-10');
  assert.equal(cmp.centerName, '五山校区');

  // 同一批数据的形状：4 人 / 3 续 / 4 科次 / 2 紫 / 4 万现金流
  assert.deepEqual(cmp.funnel, { base: 4, renewed: 3, rate: 75 });
  assert.deepEqual(cmp.subject, { courses: 4, purple: 2, rate: 50 });
  const prevOverview = getBiOverview(prev, owner);
  assert.equal(cmp.cashflow.total, 40000);
  assert.equal(cmp.cashflow.task, 80000);
  assert.equal(cmp.cashflow.completion, 50);
  assert.equal(cmp.cashflow.contracts, prevOverview.cashflow.contracts);
  assert.equal(cmp.cashflow.avgOrder, prevOverview.cashflow.avgOrder);
  // 当前这批现金流翻倍，差额由前端算：这里只保证两边同源
  assert.equal(getBiOverview(cur, owner).cashflow.total, 80000);
});

test('只跟更早的月份比，同月份的重传不会互相当环比', () => {
  const owner = 102;
  seedMonth(owner, '2026-10', '五山校区', 1);
  const again = seedMonth(owner, '2026-11', '五山校区', 2);
  const sameMonth = seedMonth(owner, '2026-11', '五山校区', 3);

  const cmp = getBiCompare(sameMonth, owner);
  assert.ok(cmp);
  assert.equal(cmp.statMonth, '2026-10', '同月的另一批不算上一期');
  assert.notEqual(cmp.reportId, again);
});

test('同校区优先：有更早的跨校区批次时也不拿它当环比', () => {
  const owner = 103;
  seedMonth(owner, '2026-09', '天河校区', 1);
  const prevSameCenter = seedMonth(owner, '2026-10', '五山校区', 2);
  const cur = seedMonth(owner, '2026-11', '五山校区', 3);

  const cmp = getBiCompare(cur, owner);
  assert.ok(cmp);
  assert.equal(cmp.reportId, prevSameCenter);
  assert.equal(cmp.centerName, '五山校区');
});

test('同校区没有更早批次时回落到跨校区，并如实写出对方校区', () => {
  const owner = 104;
  const prev = seedMonth(owner, '2026-10', '天河校区', 1);
  const cur = seedMonth(owner, '2026-11', '五山校区', 2);

  const cmp = getBiCompare(cur, owner);
  assert.ok(cmp);
  assert.equal(cmp.reportId, prev);
  assert.equal(cmp.centerName, '天河校区');
});

test('第一批没有上一期，环比为 null', () => {
  const owner = 105;
  const only = seedMonth(owner, '2026-11', '五山校区', 1);
  assert.equal(getBiCompare(only, owner), null);
});

test('批次没写统计月份时不猜环比', () => {
  const owner = 106;
  seedMonth(owner, '2026-10', '五山校区', 1);
  const id = makeReport({ month: null, center: '五山校区', owner });
  assert.equal(getBiCompare(id, owner), null);
});

test('上一批是空批次（没解析出任何行）时不给环比，避免画成 -100%', () => {
  const owner = 107;
  makeReport({ month: '2026-10', center: '五山校区', owner });
  const cur = seedMonth(owner, '2026-11', '五山校区', 1);
  assert.equal(getBiCompare(cur, owner), null);
});

test('别人的批次不算我的上一期', () => {
  const owner = 108;
  makeReport({ month: '2026-10', center: '五山校区', owner: 999 });
  const cur = seedMonth(owner, '2026-11', '五山校区', 1);
  assert.equal(getBiCompare(cur, owner), null);
});
