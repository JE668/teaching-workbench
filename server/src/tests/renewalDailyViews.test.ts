import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getBiOverview, getRateStudents } from '../renewal/analytics.js';

initRenewalDb();

function freshReport(month: string | null): number {
  const r = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, stat_month, uploaded_by) VALUES (?, ?, 1)')
    .run('daily-' + Math.random().toString(36).slice(2), month);
  return Number(r.lastInsertRowid);
}

test('续生率明细带出续费时间，逐日矩阵才能按天归到学管', () => {
  const reportId = freshReport('2026-12');
  const insert = renewalDb.prepare(`
    INSERT INTO renewal_student_detail
      (report_id, student_id, student_name, manager, grade, renewed, renew_time, source_row)
    VALUES (?, ?, ?, ?, '初二', ?, ?, ?)
  `);
  insert.run(reportId, 'S1', '已续有据', '学管乙', 1, '2026-12-01 09:10:00', 1);
  insert.run(reportId, 'S2', '已续无据', '学管乙', 1, null, 2);
  insert.run(reportId, 'S3', '未续', '沈老师', 0, null, 3);
  const rows = getRateStudents(reportId);
  const byId = new Map(rows.map((row) => [row.studentId, row]));
  assert.equal(byId.get('S1')?.renewTime, '2026-12-01 09:10:00');
  assert.equal(byId.get('S2')?.renewTime, null);
  assert.equal(byId.get('S3')?.renewTime, null);
});

test('经营大板带出统计月和当月逐日财务营业收入；没有月份的批次为空且不报错', () => {
  const reportId = freshReport('2026-12');
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_detail
      (report_id, student_id, student_name, manager, grade, renewed, renew_time, source_row)
    VALUES (?, 'S1', '甲', '学管乙', '初二', 1, '2026-12-02 10:00:00', 1)
  `,
    )
    .run(reportId);
  const insertIncome = renewalDb.prepare(`
    INSERT INTO renewal_ops_daily_income
      (stat_date, stat_month, cash_received, actual_income, total_income)
    VALUES (?, ?, ?, ?, ?)
  `);
  insertIncome.run('2026-12-01', '2026-12', 1000, 900, 950);
  insertIncome.run('2026-12-02', '2026-12', 500, 480, 500);
  // 另一个月的日表不能串进来。
  insertIncome.run('2026-11-30', '2026-11', 9999, 9999, 9999);

  const board = getBiOverview(reportId, 1);
  assert.equal(board.month, '2026-12');
  assert.equal(board.dailyIncome.month, '2026-12');
  assert.deepEqual(
    board.dailyIncome.rows.map((row) => row.date),
    ['2026-12-01', '2026-12-02'],
  );
  const total = board.dailyIncome.rows.reduce((sum, row) => sum + row.totalIncome, 0);
  assert.equal(total, 1450);
  assert.ok(board.funnel.base >= 1);

  const noMonth = freshReport(null);
  const emptyBoard = getBiOverview(noMonth, 1);
  assert.equal(emptyBoard.month, null);
  assert.equal(emptyBoard.dailyIncome.month, null);
  assert.deepEqual(emptyBoard.dailyIncome.rows, []);
  assert.equal(emptyBoard.dailyIncome.fetchedAt, null);
});
