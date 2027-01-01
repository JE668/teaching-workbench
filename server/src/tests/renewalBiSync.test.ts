import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { clearSession, saveSessionFromCookieHeader } from '../renewal/biClient.js';
import {
  getBiSyncSummary,
  importCookieArray,
  isBiSyncRunning,
  runBiSync,
  shouldSyncOnLogin,
  triggerSyncOnLogin,
} from '../renewal/biSync.js';

/**
 * 同步管线：失败不覆盖成功、行数波动保护、幂等、Excel 批次合并、登录节流。
 * 全程 stub fetch，不连真 BI。
 */

initRenewalDb();

const realFetch = globalThis.fetch;
const COOKIE = 'XSRF-TOKEN=tok%3D1; session_ac_ex_prd=xyz';

function response(payload: unknown, status = 200) {
  return { status, text: async () => JSON.stringify(payload) } as any;
}

function subjectRow(id: string, renewed: '是' | '否') {
  return {
    student_id: id,
    student_name: '学生' + id,
    teacher_name: '赵老师',
    teacher_no: 'X1',
    study_manager_name: '学管乙',
    grade_name: '初三',
    subject_group_name: '理综组',
    subject_name: '化学',
    begin_remain_quantity: 16,
    consume_stage_name: '12-24小时',
    subject_status: '在读',
    consume_product_type_name: '1对1',
    renew_flag: renewed,
    renew_product_type_name: '一对一',
    quantity: '40',
  };
}

function studentRow(id: string, renewed: '是' | '否') {
  return {
    student_id: id,
    student_name: '学生' + id,
    staff_name: '沈老师',
    grade_name: '初一',
    first_time: '2026-05-14',
    between_day: 206,
    weight: '1',
    consume_flag: '个性化',
    product_type_name: '1对1',
    consume_1_flag: '是',
    consume_2_flag: '否',
    renew_flag: renewed,
    renew_time: '-',
  };
}

/** 每次同步都按这套行执行；传入 rejectStatus 可模拟授权失效 */
function stubReports(subjects: any[], students: any[], rejectStatus?: number): void {
  (globalThis as any).fetch = async (url: string) => {
    if (rejectStatus) return response({ code: rejectStatus }, rejectStatus);
    if (url.includes('rptRenewSubjectDetailRtMon')) {
      return response({ code: 0, msg: 'success', data: subjects, total: subjects.length });
    }
    return response({ code: 0, msg: 'success', data: students, total: students.length });
  };
}

function restoreFetch(): void {
  (globalThis as any).fetch = realFetch;
}

function detailCounts(reportId: number): { subject: number; student: number } {
  const subject = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_subject_detail WHERE report_id = ?')
    .get(reportId) as { n: number };
  const student = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_student_detail WHERE report_id = ?')
    .get(reportId) as { n: number };
  return { subject: Number(subject.n), student: Number(student.n) };
}

test('没有会话时同步返回 auth_expired，并留一条记录', async () => {
  clearSession(101);
  const result = await runBiSync(101, { sumMonth: 202612 });
  assert.equal(result.status, 'auth_expired');
  assert.equal(result.reportId, null);
  const summary = getBiSyncSummary(101);
  assert.equal(summary.status, 'auth_expired');
  assert.equal(summary.hasSession, false);
  assert.equal(summary.ageMinutes, null);
});

test('正常同步写入明细、状态与快照统计，重复同步不产生重复行', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 102);
  try {
    stubReports(
      [subjectRow('STU1', '是'), subjectRow('STU1', '否')],
      [studentRow('STU1', '是'), studentRow('STU2', '是'), studentRow('STU3', '否')],
    );
    const first = await runBiSync(102, { sumMonth: 202612 });
    assert.equal(first.status, 'succeeded');
    assert.equal(first.statMonth, '2026-12');
    assert.equal(first.subjectRows, 2);
    assert.equal(first.studentRows, 3);
    assert.equal(first.purpleRows, 1, '续科为是的科次');
    assert.equal(first.purpleStudents, 1);
    assert.equal(first.renewedStudents, 2, '续生为是的学生');
    assert.equal(first.greenStudents, 1, '续生为是但不在续科里的学生才标绿');
    assert.equal(first.mergedIntoExcel, false);
    assert.ok(first.reportId);

    const reportId = first.reportId!;
    assert.deepEqual(detailCounts(reportId), { subject: 2, student: 3 });
    const report = renewalDb
      .prepare('SELECT status, row_count, note FROM renewal_report WHERE id = ?')
      .get(reportId) as any;
    assert.equal(report.status, 'committed');
    assert.equal(report.row_count, 2);
    assert.match(report.note, /已由 BI 实时同步于/);

    const again = await runBiSync(102, { sumMonth: 202612 });
    assert.equal(again.status, 'succeeded');
    assert.equal(again.reportId, reportId, '同月复用同一条报告，看板 URL 不换');
    assert.deepEqual(detailCounts(reportId), { subject: 2, student: 3 }, '先删后插，不应重复');

    const summary = getBiSyncSummary(102);
    assert.equal(summary.status, 'succeeded');
    assert.equal(summary.subjectRows, 2);
    assert.equal(summary.studentRows, 3);
    assert.equal(summary.hasSession, true);
    assert.ok((summary.ageMinutes ?? 99) < 5);
  } finally {
    restoreFetch();
  }
});

test('行数波动超过 35% 拒绝覆盖，库里保留上一版好数据', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 103);
  try {
    stubReports(
      [subjectRow('STU1', '是'), subjectRow('STU2', '否'), subjectRow('STU3', '否'), subjectRow('STU4', '否')],
      [studentRow('STU1', '是')],
    );
    const ok = await runBiSync(103, { sumMonth: 202612 });
    assert.equal(ok.status, 'succeeded');
    const reportId = ok.reportId!;

    stubReports([subjectRow('STU1', '是')], [studentRow('STU1', '是')]);
    const shrunk = await runBiSync(103, { sumMonth: 202612 });
    assert.equal(shrunk.status, 'failed');
    assert.match(shrunk.message, /波动/);
    assert.match(shrunk.message, /已拒绝覆盖/);
    assert.deepEqual(detailCounts(reportId), { subject: 4, student: 1 }, '失败不能动已有明细');
  } finally {
    restoreFetch();
  }
});

test('月初小基数增长（4 行 → 10 行）放行，不再误拦', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 108);
  try {
    stubReports(
      [subjectRow('STU1', '是'), subjectRow('STU2', '否'), subjectRow('STU3', '否'), subjectRow('STU4', '否')],
      [studentRow('STU1', '是')],
    );
    const ok = await runBiSync(108, { sumMonth: 202701 });
    assert.equal(ok.status, 'succeeded');
    const reportId = ok.reportId!;

    const grown = Array.from({ length: 10 }, (_, i) => subjectRow('STU' + (i + 1), i === 0 ? '是' : '否'));
    stubReports(grown, [studentRow('STU1', '是')]);
    const second = await runBiSync(108, { sumMonth: 202701 });
    assert.equal(second.status, 'succeeded');
    assert.equal(second.subjectRows, 10);
    assert.deepEqual(detailCounts(reportId), { subject: 10, student: 1 });
  } finally {
    restoreFetch();
  }
});

test('BI 返回 0 行时判失败，不把上一版数据清空', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 104);
  try {
    stubReports([subjectRow('STU1', '是')], [studentRow('STU1', '是')]);
    const ok = await runBiSync(104, { sumMonth: 202612 });
    assert.equal(ok.status, 'succeeded');
    const reportId = ok.reportId!;

    stubReports([], []);
    const empty = await runBiSync(104, { sumMonth: 202612 });
    assert.equal(empty.status, 'failed');
    assert.match(empty.message, /0 行/);
    assert.deepEqual(detailCounts(reportId), { subject: 1, student: 1 });
  } finally {
    restoreFetch();
  }
});

test('BI 会话过期映射成本地授权过期，而不是普通失败', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 105);
  try {
    stubReports([], [], 401);
    const result = await runBiSync(105, { sumMonth: 202612 });
    assert.equal(result.status, 'auth_expired');
    const summary = getBiSyncSummary(105);
    assert.equal(summary.status, 'auth_expired');
    assert.equal(summary.hasSession, true, '本地会话文件还在，需要用户重新粘贴 Cookie');
  } finally {
    restoreFetch();
  }
});

test('该月已有 Excel 批次时合并进那一条，业绩与上传时刻不被覆盖', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 106);
  const excel = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_hash, stat_month, center_name, uploaded_by, row_count, status, note, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, 'committed', ?, ?)",
    )
    .run(
      '示例学习中心 2026-11',
      'excel-hash-11',
      '2026-11',
      '示例学习中心',
      106,
      99,
      'Excel 上传',
      '2026-11-05 09:00:00',
    );
  const reportId = Number(excel.lastInsertRowid);
  try {
    stubReports([subjectRow('STU1', '是')], [studentRow('STU1', '是'), studentRow('STU2', '否')]);
    const result = await runBiSync(106, { sumMonth: 202611 });
    assert.equal(result.status, 'succeeded');
    assert.equal(result.reportId, reportId);
    assert.equal(result.mergedIntoExcel, true);
    const report = renewalDb
      .prepare('SELECT row_count, uploaded_at, note FROM renewal_report WHERE id = ?')
      .get(reportId) as any;
    assert.equal(report.row_count, 99, 'Excel 的 row_count 是业绩口径，不能被科次行数覆盖');
    assert.equal(report.uploaded_at, '2026-11-05 09:00:00');
    assert.match(report.note, /业绩\/业绩明细保留 Excel 原值/);
    assert.deepEqual(detailCounts(reportId), { subject: 1, student: 2 });
  } finally {
    restoreFetch();
  }
});

test('登录节流：同步过就跳过，超过 30 分钟或没有会话时按需触发', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 107);
  try {
    stubReports([subjectRow('STU1', '是')], [studentRow('STU1', '是')]);
    await runBiSync(107, { sumMonth: 202612 });
    assert.equal(shouldSyncOnLogin(107), false, '刚同步过，登录不重复打 BI');

    renewalDb.prepare("UPDATE renewal_bi_sync SET fetched_at = '2026-01-01 00:00:00' WHERE uploaded_by = 107").run();
    assert.equal(shouldSyncOnLogin(107), true);

    clearSession(107);
    assert.equal(shouldSyncOnLogin(107), false, '没有会话时登录钩子什么都不做');
    triggerSyncOnLogin(107);
    assert.equal(isBiSyncRunning(), false);
  } finally {
    restoreFetch();
    clearSession(107);
  }
});

test('并发同步按账号与月份隔离：同键合并、不同键各取各的数据', async () => {
  saveSessionFromCookieHeader(COOKIE, undefined, 109);
  saveSessionFromCookieHeader(COOKIE, undefined, 110);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  (globalThis as any).fetch = async (url: string) => {
    calls += 1;
    await gate;
    if (url.includes('rptRenewSubjectDetailRtMon')) return response({ code: 0, data: [subjectRow('STU1', '是')] });
    return response({ code: 0, data: [studentRow('STU1', '是')] });
  };
  try {
    const nov = runBiSync(109, { sumMonth: 202611 });
    const dec = runBiSync(110, { sumMonth: 202612 });
    const sameKey = runBiSync(109, { sumMonth: 202611 });
    assert.equal(isBiSyncRunning(), true);
    release();
    const [a, b, c] = await Promise.all([nov, dec, sameKey]);
    assert.equal(calls, 4, '两个不同键各拉两张报表；同键的第三次只复用，不发请求');
    assert.equal(a.statMonth, '2026-11');
    assert.equal(b.statMonth, '2026-12');
    assert.strictEqual(a, c);
    assert.equal(isBiSyncRunning(), false);
  } finally {
    restoreFetch();
    clearSession(109);
    clearSession(110);
  }
});

test('importCookieArray 把 Playwright 导出的 cookie 数组灌进会话', () => {
  clearSession(108);
  importCookieArray(108, [{ name: 'a', value: '1' }, { value: 'no-name' } as any]);
  const summary = getBiSyncSummary(108);
  assert.equal(summary.hasSession, true);
  clearSession(108);
});
