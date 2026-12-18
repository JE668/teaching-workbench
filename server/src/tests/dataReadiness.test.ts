import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getDataReadiness } from '../operations/dataReadiness.js';

initRenewalDb();
test('看板就绪按当前账号与月份核对，区分部分就绪、缺失与同步失败', () => {
  const uid = 91023; const month = '2031-01';
  const rid = Number(renewalDb.prepare("INSERT INTO renewal_report (file_name, stat_month, uploaded_by, status) VALUES ('r.xlsx', ?, ?, 'committed')").run(month, uid).lastInsertRowid);
  renewalDb.prepare("INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject) VALUES (?, 'S1', '甲', '数学')").run(rid);
  renewalDb.prepare("INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, total_amount) VALUES (?, ?, ?, '张老师', 1000)").run(rid, uid, month);
  renewalDb.prepare("INSERT INTO renewal_metric_sync (report_code, title, status, rows, months, missing, message, fetched_at) VALUES ('rptXhIncomeCampusMon', '营业收入', 'failed', 0, '[]', '[]', '上游超时', '2031-01-02 10:00:00')").run();
  renewalDb.prepare("INSERT INTO renewal_metric_sync (report_code, title, status, rows, months, missing, message, fetched_at) VALUES ('cashflowOrgViewMon', '现金流', 'succeeded', 99, '[]', '[]', 'ok', '2031-01-02 10:00:00')").run();
  for (const [rid2, m, key] of [[null, month, 'a'], [null, month, 'b'], [null, '2030-12', 'c']] as const) renewalDb.prepare("INSERT INTO renewal_metric_fact (report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows) VALUES (?, 'cashflowOrgViewMon', ?, ?, ?, 'money', 10, 'all', 'ALL', 1)").run(rid2, m, key, key);
  renewalDb.prepare("INSERT OR REPLACE INTO renewal_teacher_income (period_kind, period_key, stat_month, teacher_id, teacher_name, total) VALUES ('month', ?, ?, 'T-READY', '测试老师', 100)").run(month, month);
  const result = getDataReadiness(month, uid);
  const m = result.metrics.find(x => x.code === 'cashflowOrgViewMon')!;
  assert.equal(m.factRows, 2); assert.equal(m.metricCount, 2); assert.equal(m.lastSyncRows, 99); assert.deepEqual(m.coveredMonths, [month, '2030-12']);
  assert.equal(result.boards.find(x => x.id === 'subject_rate')!.state, 'ready');
  assert.equal(result.boards.find(x => x.id === 'cashflow')!.state, 'ready');
  assert.equal(result.boards.find(x => x.id === 'deposit')!.state, 'partial');
  assert.equal(result.boards.find(x => x.id === 'operating_income')!.state, 'failed');
  assert.equal(result.boards.find(x => x.id === 'teacher_income')!.state, 'ready');
  assert.equal(result.boards.find(x => x.id === 'teacher_income')!.required[0].rows, 1);
  const s = result.boards.find(x => x.id === 'service3s')!; assert.equal(s.state, 'failed'); assert.equal(s.required.find(x => x.key === 'rptXhIncomeCampusMon')!.message, '上游超时');
  assert.equal(s.required.find(x => x.key === 'cashflowOrgViewMon')!.status, 'ok');
  assert.equal(getDataReadiness(month, 999).boards.find(x => x.id === 'subject_rate')!.state, 'missing');
});
