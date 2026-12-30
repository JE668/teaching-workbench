import assert from 'node:assert/strict';
import { describe, it, before } from 'node:test';
import { renewalDb, initRenewalDb } from '../renewal/db.js';
import { getPlanVsActual } from '../renewal/analytics.js';

function freshReport(): number {
  const info = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status) VALUES ('t.xlsx', ?, 1, '2026-12', 'c', 1, 0, 0, 'committed')",
    )
    .run('h' + Math.random());
  return Number(info.lastInsertRowid);
}

function addPlan(reportId: number, manager: string, student: string, amount: number, keci: number, keshi: number) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_allocation (report_id, student_name, manager, keci_count, keshi, amount) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, student, manager, keci, keshi, amount);
}

function addPerf(reportId: number, person: string, amount: number) {
  renewalDb
    .prepare('INSERT INTO renewal_actual_perf (report_id, person, renew_amount) VALUES (?, ?, ?)')
    .run(reportId, person, amount);
}

describe('计划 vs 实际', () => {
  before(() => initRenewalDb());

  it('按学管姓名聚合，业绩人员「姓名(工号)」自动剥工号', () => {
    const id = freshReport();
    addPlan(id, '郑淼林', '徐悦', 18840, 2, 64);
    addPlan(id, '郑淼林', '戴子晴', 10000, 2, 32);
    addPerf(id, '郑淼林(X49763)', 28840);
    const ov = getPlanVsActual(id);
    const row = ov.rows.find((r) => r.manager === '郑淼林');
    assert.ok(row);
    assert.equal(row.planAmount, 28840);
    assert.equal(row.planStudents, 2);
    assert.equal(row.planKeci, 4);
    assert.equal(row.planHours, 96);
    assert.equal(row.actualAmount, 28840);
    assert.equal(row.gap, 0);
    assert.equal(row.rate, 100);
  });

  it('计划为 0 时达成率返回 null，不编造 0%', () => {
    const id = freshReport();
    addPerf(id, '林碧桃(X138492)', 5000);
    const ov = getPlanVsActual(id);
    const row = ov.rows.find((r) => r.manager === '林碧桃');
    assert.ok(row);
    assert.equal(row.planAmount, 0);
    assert.equal(row.rate, null);
    assert.equal(row.gap, 5000);
    assert.equal(ov.unplannedActualAmount, 5000);
  });

  it('分配了但没签的量单列，不摊回学管', () => {
    const id = freshReport();
    addPlan(id, '林家琪', '李月', 16460, 1, 78);
    addPerf(id, '郑淼林(X49763)', 16460);
    const ov = getPlanVsActual(id);
    assert.equal(ov.unclaimedPlanAmount, 16460);
    assert.equal(ov.unplannedActualAmount, 16460);
    const ljq = ov.rows.find((r) => r.manager === '林家琪');
    assert.equal(ljq?.actualAmount, 0);
    assert.equal(ljq?.rate, 0);
  });

  it('学管名前后空格不会拆成两行', () => {
    const id = freshReport();
    addPlan(id, ' 何欣渝 ', '李月', 100, 1, 10);
    addPlan(id, '何欣渝', '徐悦', 200, 1, 20);
    const ov = getPlanVsActual(id);
    const rows = ov.rows.filter((r) => r.manager === '何欣渝');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].planAmount, 300);
  });

  it('学生去重计数，同一学生多科次只算一人', () => {
    const id = freshReport();
    addPlan(id, '李厚旺', '梁恩旖', 90000, 3, 300);
    addPlan(id, '李厚旺', '梁恩旖', 1000, 1, 20);
    const ov = getPlanVsActual(id);
    assert.equal(ov.totals.planStudents, 1);
    assert.equal(ov.totals.planAmount, 91000);
  });

  it('空报表返回全零结构而不是抛错', () => {
    const id = freshReport();
    const ov = getPlanVsActual(id);
    assert.deepEqual(ov.rows, []);
    assert.equal(ov.totals.planAmount, 0);
    assert.equal(ov.totals.rate, null);
  });
});
