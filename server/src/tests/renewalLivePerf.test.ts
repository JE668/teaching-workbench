import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getBiOverview } from '../renewal/analytics.js';

/**
 * 现金流换源：有实时业绩快照（Boss 同步）时覆盖金额/合同/产品结构，
 * 任务额仍来自 Excel 批次。名册（manager_perf）决定谁进达成率：名册外的人
 * 只进 offRoster 说明，不补成没有目标额的学管行，否则明细加总与 KPI 对不上。
 */

initRenewalDb();

const USER = 401;

function newReport(): number {
  const inserted = renewalDb.prepare(`
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES ('实时业绩测试.xlsx', NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-06 10:00:00')
  `).run(USER);
  return Number(inserted.lastInsertRowid);
}

function insertLive(reportId: number, person: string, opts: { renew?: number; fresh?: number; product?: string } = {}): void {
  renewalDb.prepare(`
    INSERT INTO renewal_live_perf
      (report_id, uploaded_by, stat_month, person, person_no, campus, sign_staff, organization, student, grade,
       contract_type, product_type, new_amount, renew_amount, refund_amount, live_income_amount, live_refund_amount,
       total_amount, bonus_type, source_row)
    VALUES (?, ?, '2026-12', ?, 'X1', '小榄龙山学习中心', '黄汉浜', '小榄龙山学习中心', '学生甲', '初三',
       '续费合同', ?, ?, ?, 0, 0, 0, ?, 'USER_USER', 2)
  `).run(
    reportId, USER, person,
    opts.product ?? '一对一',
    opts.fresh ?? 0,
    opts.renew ?? 0,
    (opts.fresh ?? 0) + (opts.renew ?? 0),
  );
}

function insertManagerPerf(reportId: number, name: string, cashflow: number, task: number, renewed: number, tutored: number): void {
  renewalDb.prepare(`
    INSERT INTO manager_perf (report_id, manager_name, cashflow_total, task_amount, renewed_count, tutored_count)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(reportId, name, cashflow, task, renewed, tutored);
}

test('有实时快照时，现金流、合同数、产品结构都取实时口径', () => {
  const reportId = newReport();
  // 学管名册来自 Excel 批次；实时快照只覆盖金额
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertManagerPerf(reportId, '李四', 0, 0, 0, 0);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '李四', { fresh: 500, product: '小班' });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.perfSource, 'live');
  assert.ok(cash.perfSyncedAt, '实时口径必须带同步时刻');
  assert.equal(cash.total, 1500);
  assert.equal(cash.contracts, 1, '只有续费金额 > 0 的行才算续费合同');
  assert.equal(cash.avgOrder, 1500);
  assert.equal(cash.byProduct.find((p) => p.product === '1 对 1')?.amount, 1000);
  assert.equal(cash.byProduct.find((p) => p.product === '班课')?.amount, 500);
  assert.deepEqual(cash.byManager.map((m) => m.manager).sort(), ['张三', '李四']);
  const li = cash.byManager.find((m) => m.manager === '李四');
  assert.equal(li?.task, 0, '李四在名册里但没有目标额');
  assert.equal(li?.cashflow, 500);
  assert.deepEqual(cash.offRoster, { contracts: 0, amount: 0, persons: [] });
});

test('实时快照里名册外的人只进 offRoster，不进达成率', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { renew: 300 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.total, 1000, '名册外的钱不进现金流');
  assert.equal(cash.contracts, 1);
  assert.deepEqual(cash.byManager.map((m) => m.manager), ['张三'], '名册外的人不补成学管行');
  assert.deepEqual(cash.offRoster, { contracts: 1, amount: 300, persons: ['王五'] });
});

test('实时覆盖金额但不覆盖任务额与带生量', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.total, 1000, '总额用实时');
  assert.equal(cash.task, 2000, '任务额仍来自 Excel');
  assert.equal(cash.completion, 50);
  assert.equal(cash.renewedStudents, 10);
  assert.equal(cash.tutored, 20);
  const zhang = cash.byManager.find((m) => m.manager === '张三');
  assert.equal(zhang?.cashflow, 1000, '个人金额也换实时');
  assert.equal(zhang?.task, 2000);
  assert.equal(zhang?.contracts, 1);
  assert.equal(zhang?.rate, 50);
  assert.equal(zhang?.perStudent, 50);
  assert.equal(cash.byManager.length, 1, '已存在的人不重复补行');
});

test('没有实时快照时回落 Excel 口径', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.perfSource, 'excel');
  assert.equal(cash.perfSyncedAt, null);
  assert.equal(cash.total, 999);
  assert.equal(cash.task, 2000);
});

test('实时快照按 report 隔离，别月的数据不会串进来', () => {
  const reportA = newReport();
  insertManagerPerf(reportA, '张三', 0, 2000, 10, 20);
  insertLive(reportA, '张三', { renew: 1000 });
  const reportB = newReport();

  assert.equal(getBiOverview(reportA, USER).cashflow.total, 1000);
  assert.equal(getBiOverview(reportB, USER).cashflow.total, 0);
  assert.equal(getBiOverview(reportB, USER).cashflow.perfSource, 'excel');
});
function insertStudent(reportId: number, studentId: string, manager: string, renewed: number): void {
  renewalDb.prepare(`
    INSERT INTO renewal_student_detail (report_id, student_id, student_name, manager, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row)
    VALUES (?, ?, ?, ?, '初三', '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, NULL, 1)
  `).run(reportId, studentId, '学生' + studentId, manager, renewed);
}

test('整月没有 Excel 名册时，用 BI 学管兜底，现金流不再归零', () => {
  const reportId = newReport();
  // 只有 BI 续生明细，没有 manager_perf（Excel 已退役的月份）
  insertStudent(reportId, 'S1', '张三', 1);
  insertStudent(reportId, 'S2', '李四', 0);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { renew: 300 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.perfSource, 'live');
  assert.equal(cash.total, 1000, '名册来自 BI 学管，张三的续费要进 KPI');
  assert.deepEqual(cash.byManager.map((m) => m.manager).sort(), ['张三', '李四']);
  assert.equal(cash.byManager.find((m) => m.manager === '张三')?.cashflow, 1000);
  assert.equal(cash.byManager.find((m) => m.manager === '李四')?.tutored, 1, '带生量来自 BI 续生明细');
  assert.equal(cash.offRoster.amount, 300, '真正的名册外签单单独列');
});
