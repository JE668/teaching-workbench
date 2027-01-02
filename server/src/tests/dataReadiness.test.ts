import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getDataReadiness } from '../operations/dataReadiness.js';

initRenewalDb();
test('看板就绪按当前账号与月份核对，区分部分就绪、缺失与同步失败', () => {
  const uid = 91023;
  const month = '2031-01';
  const rid = Number(
    renewalDb
      .prepare(
        "INSERT INTO renewal_report (file_name, stat_month, uploaded_by, status) VALUES ('r.xlsx', ?, ?, 'committed')",
      )
      .run(month, uid).lastInsertRowid,
  );
  renewalDb
    .prepare(
      "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, subject) VALUES (?, 'S1', '甲', '数学')",
    )
    .run(rid);
  renewalDb
    .prepare(
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, total_amount) VALUES (?, ?, ?, '张老师', 1000)",
    )
    .run(rid, uid, month);
  renewalDb
    .prepare(
      "INSERT INTO renewal_metric_sync (owner_id, report_code, title, status, rows, months, missing, message, fetched_at) VALUES (?, 'rptXhIncomeCampusMon', '营业收入', 'failed', 0, '[]', '[]', '上游超时', '2031-01-02 10:00:00')",
    )
    .run(uid);
  renewalDb
    .prepare(
      "INSERT INTO renewal_metric_sync (owner_id, report_code, title, status, rows, months, missing, message, fetched_at) VALUES (?, 'cashflowOrgViewMon', '现金流', 'succeeded', 99, '[]', '[]', 'ok', '2031-01-02 10:00:00')",
    )
    .run(uid);
  for (const [rid2, m, key] of [
    [null, month, 'a'],
    [null, month, 'b'],
    [null, '2030-12', 'c'],
  ] as const)
    renewalDb
      .prepare(
        "INSERT INTO renewal_metric_fact (owner_id, report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows) VALUES (?, ?, 'cashflowOrgViewMon', ?, ?, ?, 'money', 10, 'all', 'ALL', 1)",
      )
      .run(uid, rid2, m, key, key);
  renewalDb
    .prepare(
      "INSERT OR REPLACE INTO renewal_teacher_income (owner_id, period_kind, period_key, stat_month, teacher_id, teacher_name, total) VALUES (?, 'month', ?, ?, 'T-READY', '测试老师', 100)",
    )
    .run(uid, month, month);
  const result = getDataReadiness(month, uid);
  const m = result.metrics.find((x) => x.code === 'cashflowOrgViewMon')!;
  assert.equal(m.factRows, 2);
  assert.equal(m.metricCount, 2);
  assert.equal(m.lastSyncRows, 99);
  assert.deepEqual(m.coveredMonths, [month, '2030-12']);
  assert.equal(result.boards.find((x) => x.id === 'subject_rate')!.state, 'ready');
  assert.equal(result.boards.find((x) => x.id === 'cashflow')!.state, 'ready');
  assert.equal(result.boards.find((x) => x.id === 'deposit')!.state, 'partial');
  assert.equal(result.boards.find((x) => x.id === 'operating_income')!.state, 'failed');
  assert.equal(result.boards.find((x) => x.id === 'teacher_income')!.state, 'ready');
  assert.equal(result.boards.find((x) => x.id === 'teacher_income')!.required[0].rows, 1);
  const s = result.boards.find((x) => x.id === 'service3s')!;
  assert.equal(s.state, 'failed');
  assert.equal(s.required.find((x) => x.key === 'rptXhIncomeCampusMon')!.message, '上游超时');
  assert.equal(s.required.find((x) => x.key === 'cashflowOrgViewMon')!.status, 'ok');
  assert.equal(getDataReadiness(month, 999).boards.find((x) => x.id === 'subject_rate')!.state, 'missing');
});

test('空月就绪项带出同步说明（月初未出数），不写死「该月无数据」', () => {
  const uid = 91026;
  const month = '2031-01';
  renewalDb
    .prepare(
      "INSERT INTO renewal_metric_sync (owner_id, report_code, title, status, rows, months, missing, message, fetched_at) VALUES (?, 'subjectGroupSaturationMon', '饱和度（科组·月）', 'empty', 0, '[\"2031-01\"]', '[]', 'subjectGroupSaturationMon：2031-01 是当前月，BI 月报还没出数（月初属正常，稍后自动同步即可）', '2031-01-02 09:00:00')",
    )
    .run(uid);
  const asset = getDataReadiness(month, uid)
    .boards.find((x) => x.id === 'service3s')!
    .required.find((x) => x.key === 'subjectGroupSaturationMon')!;
  assert.equal(asset.status, 'missing');
  assert.match(asset.message ?? '', /是当前月，BI 月报还没出数/);
});

test('经营看板教学课次读取当前账号与月份的最新 BI 逐节考勤，不再依赖已退役的 Excel 课次表', () => {
  const uid = 91024;
  const month = '2031-02';
  const rid = Number(
    renewalDb
      .prepare(
        "INSERT INTO renewal_report (file_name, stat_month, uploaded_by, status) VALUES ('attendance.xlsx', ?, ?, 'committed')",
      )
      .run(month, uid).lastInsertRowid,
  );
  // 历史 Excel 课次即使存在也不作为自动同步依赖；旧表行数不能替代考勤快照。
  renewalDb
    .prepare(
      "INSERT INTO renewal_lesson_session (report_id, lesson_date, student_id, student_name, subject, actual_hours, status) VALUES (?, '2031-02-01', 'OLD', '旧表学生', '数学', 2, '已结算')",
    )
    .run(rid);
  const insertAttendance = renewalDb.prepare(
    "INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_id, course_date, duration_hours, student_id, student_name, subject, charged) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, '数学', ?)",
  );
  // 旧快照三行不应混入；最新快照按 snapshot_dt 选，不按全月行数求和。
  for (const id of ['OLD-1', 'OLD-2', 'OLD-3'])
    insertAttendance.run(uid, month, '2031-02-18', '2031-02-18T10:00:00.000Z', id, '2031-02-10', id, '旧快照', 1);
  insertAttendance.run(uid, month, '2031-02-21', '2031-02-21T08:00:00.000Z', 'NEW-1', '2031-02-20', 'S1', '甲', 1);
  insertAttendance.run(uid, month, '2031-02-21', '2031-02-21T08:00:00.000Z', 'NEW-2', '2031-02-20', 'S2', '乙', 0);
  const asset = getDataReadiness(month, uid)
    .boards.find((x) => x.id === 'operations')!
    .required.find((x) => x.key === 'lesson_session')!;
  assert.deepEqual(asset, {
    key: 'lesson_session',
    label: '教学课次（逐节考勤）',
    source: 'BI',
    status: 'ok',
    rows: 2,
    message: null,
    snapshotDate: '2031-02-21',
    chargedRows: 1,
  });
  // 另一账号、另一月份均不能借用这份快照。
  assert.equal(
    getDataReadiness(month, 91025)
      .boards.find((x) => x.id === 'operations')!
      .required.find((x) => x.key === 'lesson_session')!.status,
    'missing',
  );
  assert.equal(
    getDataReadiness('2031-03', uid)
      .boards.find((x) => x.id === 'operations')!
      .required.find((x) => x.key === 'lesson_session')!.rows,
    0,
  );
});
