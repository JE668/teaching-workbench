import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { clearBossSession, saveBossSessionFromCookieHeader } from '../renewal/bossClient.js';
import {
  currentStatMonth,
  getBossSyncSummary,
  runBossSync,
  shouldSyncBossOnLogin,
} from '../renewal/bossSync.js';

/**
 * 业绩同步：事务替换、行数波动保护、Excel 批次合并、幂等、登录节流。
 * 与 BI 同步同一套规则，但落表是 renewal_live_perf（不覆盖 Excel 的粘贴行）。
 */

initRenewalDb();

const realFetch = globalThis.fetch;

function json(payload: unknown, status = 200) {
  return { status, text: async () => JSON.stringify(payload) } as any;
}

function bonusRow(name: string, renewAmount: number, productType = 'ONE_ON_ONE_COURSE') {
  return {
    bonusStaffId: 'USE000000104838_' + name + '(X103755)',
    campusId: 'ORG0000000706_小榄龙山学习中心',
    signStaffName: '黄汉浜',
    signStaffOrganization: '小榄龙山学习中心',
    studentId: '学生' + name,
    gradeName: '初三',
    contractType: 'RE_CONTRACT',
    productType,
    campusAmount_new: 0,
    campusAmount_re: renewAmount,
    refundAmount: 0,
    sub_bonus_type: 'USER_USER',
  };
}

function stub(rows: unknown[], status = 200): void {
  (globalThis as any).fetch = async () => json({ resultCode: 0, records: rows.length, rows }, status);
}

function restoreFetch(): void {
  (globalThis as any).fetch = realFetch;
}

function liveCount(reportId: number): number {
  const row = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_live_perf WHERE report_id = ?').get(reportId) as { n: number };
  return Number(row.n);
}

test('没有会话时返回 auth_expired 并留日志', async () => {
  clearBossSession();
  const result = await runBossSync(201, { statMonth: '2026-12' });
  assert.equal(result.status, 'auth_expired');
  assert.equal(result.reportId, null);
  const summary = getBossSyncSummary(201);
  assert.equal(summary.status, 'auth_expired');
  assert.equal(summary.hasSession, false);
});

test('正常同步写入实时业绩，重复同步不产生重复行', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  try {
    stub([bonusRow('郑淼林', 12000), bonusRow('林碧桃', 8000, 'SMALL_CLASS')]);
    const first = await runBossSync(202, { statMonth: '2026-12' });
    assert.equal(first.status, 'succeeded');
    assert.equal(first.perfRows, 2);
    assert.equal(first.totalAmount, 20000);
    assert.ok(first.reportId);
    assert.equal(liveCount(first.reportId!), 2);

    const again = await runBossSync(202, { statMonth: '2026-12' });
    assert.equal(again.reportId, first.reportId, '同月复用同一条报告');
    assert.equal(liveCount(first.reportId!), 2, '删后插，不叠加');

    const note = renewalDb.prepare('SELECT note FROM renewal_report WHERE id = ?').get(first.reportId!) as { note: string };
    assert.match(note.note, /Boss 实时同步于/);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('行数波动超过阈值时拒绝覆盖，旧数据保持不动', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  try {
    stub([bonusRow('郑淼林', 1000), bonusRow('林碧桃', 1000), bonusRow('何欣渝', 1000), bonusRow('李厚旺', 1000)]);
    const first = await runBossSync(203, { statMonth: '2026-12' });
    assert.equal(first.status, 'succeeded');
    const reportId = first.reportId!;

    stub([bonusRow('郑淼林', 1000)]);
    const second = await runBossSync(203, { statMonth: '2026-12' });
    assert.equal(second.status, 'failed');
    assert.match(second.message, /波动|拒绝覆盖/);
    assert.equal(liveCount(reportId), 4, '旧的四行还在');
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('0 行记「无业绩」而不是失败，也不洗掉已有数据', async () => {
  // 早年月份（2015-01 这种）Boss 里本来没签约。记成 failed 的话月份表会显示红色「失败」，
  // 用户会去重授权，其实是没业务。
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  try {
    stub([]);
    const result = await runBossSync(204, { statMonth: '2015-01' });
    assert.equal(result.status, 'empty');
    assert.match(result.message, /没有签约业绩/);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('BI 401 映射成 auth_expired，本地会话保留', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  try {
    (globalThis as any).fetch = async () => ({ status: 401, text: async () => '' } as any);
    const result = await runBossSync(205, { statMonth: '2026-12' });
    assert.equal(result.status, 'auth_expired');
    assert.equal(getBossSyncSummary(205).hasSession, true);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('当月已有 Excel 报告时并入那份报告，且不改 row_count / uploaded_at', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  try {
    const inserted = renewalDb.prepare(`
      INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
      VALUES ('手工上传.xlsx', NULL, 1024, '2026-12', '小榄龙山学习中心', 206, 99, 0, 'committed', 'excel', '2026-12-01 09:00:00')
    `).run();
    const excelId = Number(inserted.lastInsertRowid);
    stub([bonusRow('郑淼林', 5000)]);
    const result = await runBossSync(206, { statMonth: '2026-12' });
    assert.equal(result.status, 'succeeded');
    assert.equal(result.reportId, excelId);
    assert.equal(result.mergedIntoExcel, true);
    const row = renewalDb.prepare('SELECT row_count, uploaded_at, note FROM renewal_report WHERE id = ?').get(excelId) as any;
    assert.equal(row.row_count, 99);
    assert.equal(row.uploaded_at, '2026-12-01 09:00:00');
    assert.match(row.note, /保留 Excel 原值/);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('登录节流：刚同步过不再自动跑，超过 30 分钟才允许', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  try {
    stub([bonusRow('郑淼林', 1000)]);
    await runBossSync(207, { statMonth: '2026-12' });
    assert.equal(shouldSyncBossOnLogin(207), false);
    renewalDb.prepare("UPDATE renewal_boss_sync SET fetched_at = '2026-01-01 00:00:00' WHERE uploaded_by = 207").run();
    assert.equal(shouldSyncBossOnLogin(207), true);
    clearBossSession();
    assert.equal(shouldSyncBossOnLogin(207), false);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('currentStatMonth 按北京时间取月，月末最后一小时不跨月', () => {
  assert.equal(currentStatMonth(new Date('2026-12-31T15:30:00Z')), '2026-12');
  assert.equal(currentStatMonth(new Date('2026-12-31T16:30:00Z')), '2027-01');
});
