import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { mergeMonthReports, resolveMonthReport } from '../renewal/monthReport.js';

/**
 * 「一个统计月 = 一条报告」的归属规则。
 *
 * 起因：BI 与 Boss 各建一条报告（bi:202612 / boss:202612），Excel 又是第三条，
 * 于是经营看板的课时（Excel 课次）和营收（Boss 业绩）永远落在不同的 report_id 上。
 */

initRenewalDb();

// 账号用同一个起点顺序递增：原来按标签长度 + 随机数取，偶尔两个用例撞到同一个 owner，
// 后面的 COUNT(*) 就会把前面用例留下的报告也算进来（CI 曾因此偶发失败）。
let nextOwner = 7000 + Math.floor(Math.random() * 100000);

function newOwner(_tag: string): number {
  return nextOwner++;
}

function addReport(userId: number, statMonth: string, fileHash: string | null, fileName = 'seed'): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report
      (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note)
    VALUES (?, ?, 0, ?, '小榄龙山学习中心', ?, 0, 0, 'committed', 'seed')
  `,
    )
    .run(fileName, fileHash, statMonth, userId);
  return Number(inserted.lastInsertRowid);
}

function addPerf(reportId: number, person: string, student: string): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_actual_perf (report_id, person, student, contract_type, contract_grade, product_type, total_amount)
    VALUES (?, ?, ?, '续费合同', '高二', '一对一', 1000)
  `,
    )
    .run(reportId, person, student);
}

test('同一月份先有 BI 报告时，Boss 复用它而不是再开一条', () => {
  const owner = newOwner('reuse');
  const bi = addReport(owner, '2026-07', 'bi:202607', 'BI 实时同步 2026-07');

  const target = resolveMonthReport(owner, '2026-07', {
    fileName: 'Boss 业绩同步',
    fileHashPrefix: 'boss',
    note: 'seed',
  });

  assert.equal(target.reportId, bi);
  assert.equal(target.kind, 'synced');
  assert.equal(target.created, false);
  const total = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_report WHERE uploaded_by = ?').get(owner) as {
    n: number;
  };
  assert.equal(total.n, 1);
});

test('有 Excel 上传时，同步写进 Excel 那条并标成 excel', () => {
  const owner = newOwner('excel');
  const excel = addReport(owner, '2026-07', null, 'xuke.xlsx');
  addReport(owner, '2026-07', 'bi:202607', 'BI 实时同步 2026-07');

  const target = resolveMonthReport(owner, '2026-07', {
    fileName: 'Boss 业绩同步',
    fileHashPrefix: 'boss',
    note: 'seed',
  });

  assert.equal(target.reportId, excel);
  assert.equal(target.kind, 'excel');
});

test('一个月份完全没有报告时才新建，并记住 file_hash 前缀', () => {
  const owner = newOwner('create');
  const target = resolveMonthReport(owner, '2026-05', {
    fileName: 'BI 实时同步',
    fileHashPrefix: 'bi',
    note: 'seed',
  });

  assert.equal(target.kind, 'synced');
  assert.equal(target.created, true);
  const row = renewalDb
    .prepare('SELECT file_hash, stat_month FROM renewal_report WHERE id = ?')
    .get(target.reportId) as { file_hash: string; stat_month: string } | undefined;
  assert.equal(row?.file_hash, 'bi:202605');
  assert.equal(row?.stat_month, '2026-05');
});

test('老库合并：同月两条报告并成 Excel 那条，业绩行跟着搬过去', () => {
  const owner = newOwner('merge');
  const excel = addReport(owner, '2026-06', null, 'xuke.xlsx');
  const boss = addReport(owner, '2026-06', 'boss:202606', 'Boss 业绩同步 2026-06');
  addPerf(boss, '郑淼林', '张三');

  const result = mergeMonthReports();

  assert.ok(result.merged >= 1);
  assert.equal(renewalDb.prepare('SELECT id FROM renewal_report WHERE id = ?').get(boss), undefined);
  const left = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_report WHERE uploaded_by = ? AND stat_month = ?')
    .get(owner, '2026-06') as { n: number };
  assert.equal(left.n, 1);
  const perf = renewalDb.prepare('SELECT report_id FROM renewal_actual_perf WHERE person = ?').get('郑淼林') as
    { report_id: number } | undefined;
  assert.equal(Number(perf?.report_id), excel);
});

test('合并是幂等的：再跑一次不会动已经并好的月份', () => {
  const owner = newOwner('idempotent');
  addReport(owner, '2026-04', null, 'xuke.xlsx');
  addReport(owner, '2026-04', 'bi:202604', 'BI 实时同步 2026-04');
  mergeMonthReports();
  const first = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_report WHERE uploaded_by = ?').get(owner) as {
    n: number;
  };

  const again = mergeMonthReports();

  const second = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_report WHERE uploaded_by = ?').get(owner) as {
    n: number;
  };
  assert.equal(first.n, 1);
  assert.equal(second.n, 1);
  assert.equal(again.merged, 0);
});
