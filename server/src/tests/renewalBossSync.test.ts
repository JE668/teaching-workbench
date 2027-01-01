import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { clearBossSession, saveBossSessionFromCookieHeader } from '../renewal/bossClient.js';
import {
  isBossSyncRunning,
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
    campusId: 'DEMO_示例学习中心',
    signStaffName: '签约老师',
    signStaffOrganization: '示例学习中心',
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
  stubBoth(rows, [], status);
}

/** 业绩与预存券是两个接口，stub 必须按 URL 分流；只给业绩时预存券默认空列表。 */
function stubBoth(perfRows: unknown[], depositRows: unknown[], status = 200): void {
  (globalThis as any).fetch = async (url: string) => {
    if (String(url).includes('pageDepositOnlyOrder')) {
      return json({ resultCode: 0, data: { list: depositRows, total: depositRows.length } }, status);
    }
    return json({ resultCode: 0, records: perfRows.length, rows: perfRows }, status);
  };
}

function depositRow(amount: number, name = '张三', id = 'S001') {
  return {
    createUserName: '学管乙',
    purchaseOrderAmount: amount,
    purchaseOrderCreateTime: '2026-11-10 10:00:00',
    couponStatus: 0,
    payStatus: 1,
    assocStudentIds: id,
    assocStudentNames: name,
    assocStudentGradeNames: '初三',
    gradeName: '初三',
  };
}

function restoreFetch(): void {
  (globalThis as any).fetch = realFetch;
}

function liveCount(reportId: number): number {
  const row = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_live_perf WHERE report_id = ?').get(reportId) as {
    n: number;
  };
  return Number(row.n);
}

function depositCount(reportId: number): number {
  const row = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_deposit_coupon WHERE report_id = ?')
    .get(reportId) as { n: number };
  return Number(row.n);
}

test('没有会话时返回 auth_expired 并留日志', async () => {
  clearBossSession(201);
  const result = await runBossSync(201, { statMonth: '2026-12' });
  assert.equal(result.status, 'auth_expired');
  assert.equal(result.reportId, null);
  const summary = getBossSyncSummary(201);
  assert.equal(summary.status, 'auth_expired');
  assert.equal(summary.hasSession, false);
});

test('正常同步写入实时业绩，重复同步不产生重复行', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 202);
  try {
    stub([bonusRow('学管乙', 12000), bonusRow('沈老师', 8000, 'SMALL_CLASS')]);
    const first = await runBossSync(202, { statMonth: '2026-12' });
    assert.equal(first.status, 'succeeded');
    assert.equal(first.perfRows, 2);
    assert.equal(first.totalAmount, 20000);
    assert.ok(first.reportId);
    assert.equal(liveCount(first.reportId!), 2);

    const again = await runBossSync(202, { statMonth: '2026-12' });
    assert.equal(again.reportId, first.reportId, '同月复用同一条报告');
    assert.equal(liveCount(first.reportId!), 2, '删后插，不叠加');

    const note = renewalDb.prepare('SELECT note FROM renewal_report WHERE id = ?').get(first.reportId!) as {
      note: string;
    };
    assert.match(note.note, /Boss 实时同步于/);
  } finally {
    restoreFetch();
    clearBossSession(202);
  }
});

test('行数波动超过阈值时拒绝覆盖，旧数据保持不动', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 203);
  try {
    stub([bonusRow('学管乙', 1000), bonusRow('沈老师', 1000), bonusRow('学管丙', 1000), bonusRow('卫老师', 1000)]);
    const first = await runBossSync(203, { statMonth: '2026-12' });
    assert.equal(first.status, 'succeeded');
    const reportId = first.reportId!;

    stub([bonusRow('学管乙', 1000)]);
    const second = await runBossSync(203, { statMonth: '2026-12' });
    assert.equal(second.status, 'failed');
    assert.match(second.message, /波动|拒绝覆盖/);
    assert.equal(liveCount(reportId), 4, '旧的四行还在');
  } finally {
    restoreFetch();
    clearBossSession(203);
  }
});

test('月初小基数增长（1 行 → 3 行）放行，不再误拦', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 206);
  try {
    stub([bonusRow('学管乙', 98)]);
    const first = await runBossSync(206, { statMonth: '2027-01' });
    assert.equal(first.status, 'succeeded');
    const reportId = first.reportId!;

    stub([bonusRow('学管乙', 98), bonusRow('沈老师', 2645), bonusRow('学管丙', 98)]);
    const second = await runBossSync(206, { statMonth: '2027-01' });
    assert.equal(second.status, 'succeeded');
    assert.equal(second.perfRows, 3);
    assert.equal(liveCount(reportId), 3);
  } finally {
    restoreFetch();
    clearBossSession(206);
  }
});

test('0 行记「无业绩」而不是失败，也不洗掉已有数据', async () => {
  // 早年月份（2015-01 这种）Boss 里本来没签约。记成 failed 的话月份表会显示红色「失败」，
  // 用户会去重授权，其实是没业务。
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 204);
  try {
    stub([]);
    const result = await runBossSync(204, { statMonth: '2015-01' });
    assert.equal(result.status, 'empty');
    assert.match(result.message, /没有签约业绩/);
  } finally {
    restoreFetch();
    clearBossSession(204);
  }
});

test('BI 401 映射成 auth_expired，本地会话保留', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 205);
  try {
    (globalThis as any).fetch = async () => ({ status: 401, text: async () => '' }) as any;
    const result = await runBossSync(205, { statMonth: '2026-12' });
    assert.equal(result.status, 'auth_expired');
    assert.equal(getBossSyncSummary(205).hasSession, true);
  } finally {
    restoreFetch();
    clearBossSession(205);
  }
});

test('当月已有 Excel 报告时并入那份报告，且不改 row_count / uploaded_at', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 206);
  try {
    const inserted = renewalDb
      .prepare(
        `
      INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
      VALUES ('手工上传.xlsx', NULL, 1024, '2026-12', '示例学习中心', 206, 99, 0, 'committed', 'excel', '2026-12-01 09:00:00')
    `,
      )
      .run();
    const excelId = Number(inserted.lastInsertRowid);
    stub([bonusRow('学管乙', 5000)]);
    const result = await runBossSync(206, { statMonth: '2026-12' });
    assert.equal(result.status, 'succeeded');
    assert.equal(result.reportId, excelId);
    assert.equal(result.mergedIntoExcel, true);
    const row = renewalDb
      .prepare('SELECT row_count, uploaded_at, note FROM renewal_report WHERE id = ?')
      .get(excelId) as any;
    assert.equal(row.row_count, 99);
    assert.equal(row.uploaded_at, '2026-12-01 09:00:00');
    assert.match(row.note, /保留 Excel 原值/);
  } finally {
    restoreFetch();
    clearBossSession(206);
  }
});

test('登录节流：刚同步过不再自动跑，超过 30 分钟才允许', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 207);
  try {
    stub([bonusRow('学管乙', 1000)]);
    await runBossSync(207, { statMonth: '2026-12' });
    assert.equal(shouldSyncBossOnLogin(207), false);
    renewalDb.prepare("UPDATE renewal_boss_sync SET fetched_at = '2026-01-01 00:00:00' WHERE uploaded_by = 207").run();
    assert.equal(shouldSyncBossOnLogin(207), true);
    clearBossSession(207);
    assert.equal(shouldSyncBossOnLogin(207), false);
  } finally {
    restoreFetch();
    clearBossSession(207);
  }
});

test('currentStatMonth 按北京时间取月，月末最后一小时不跨月', () => {
  assert.equal(currentStatMonth(new Date('2026-12-31T15:30:00Z')), '2026-12');
  assert.equal(currentStatMonth(new Date('2026-12-31T16:30:00Z')), '2027-01');
});

test('预存券随业绩一起落库，重复同步替换不叠加，摘要能看到张数与金额', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 208);
  try {
    stubBoth([bonusRow('学管乙', 12000)], [depositRow(500, '张三', 'S001'), depositRow(1000, '李四', 'S002')]);
    const first = await runBossSync(208, { statMonth: '2026-12' });
    assert.equal(first.status, 'succeeded');
    assert.equal(first.depositRows, 2);
    assert.equal(first.depositAmount, 1500);
    assert.match(first.message, /预存券 2 张 \/ ¥1,500/);
    assert.match(first.message, /建券 2026-10-01~2026-11-30/);
    assert.equal(depositCount(first.reportId!), 2);

    const again = await runBossSync(208, { statMonth: '2026-12' });
    assert.equal(again.reportId, first.reportId);
    assert.equal(depositCount(first.reportId!), 2, '删后插，不叠加');

    const summary = getBossSyncSummary(208);
    assert.equal(summary.depositRows, 2);
    assert.equal(summary.depositAmount, 1500);
    assert.equal(summary.perfRows, 1);
  } finally {
    restoreFetch();
    clearBossSession(208);
  }
});

test('只有预存券没有签约业绩时也要建报告并记成功，不能走进「无业绩」早退', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 209);
  try {
    stubBoth([], [depositRow(500)]);
    const result = await runBossSync(209, { statMonth: '2026-12' });
    assert.equal(result.status, 'succeeded');
    assert.ok(result.reportId);
    assert.equal(result.perfRows, 0);
    assert.equal(result.depositRows, 1);
    assert.equal(liveCount(result.reportId!), 0);
    assert.equal(depositCount(result.reportId!), 1);
  } finally {
    restoreFetch();
    clearBossSession(209);
  }
});

test('并发同步按账号与月份隔离：同键合并，不同键各自完成', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 221);
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 222);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  (globalThis as any).fetch = async (url: string) => {
    calls += 1;
    await gate;
    if (String(url).includes('pageDepositOnlyOrder')) {
      return json({ resultCode: 0, data: { list: [depositRow(100)], total: 1 } });
    }
    return json({ resultCode: 0, records: 1, rows: [bonusRow('并行学生', 500)] });
  };
  try {
    const nov = runBossSync(221, { statMonth: '2026-11' });
    const dec = runBossSync(222, { statMonth: '2026-12' });
    const duplicate = runBossSync(221, { statMonth: '2026-11' });
    assert.equal(isBossSyncRunning(), true);
    release();
    const [a, b, c] = await Promise.all([nov, dec, duplicate]);
    assert.equal(calls, 4, '每个不同键各拉业绩与预存券；同键不重复请求');
    assert.equal(a.statMonth, '2026-11');
    assert.equal(b.statMonth, '2026-12');
    assert.strictEqual(a, c);
    assert.equal(a.status, 'succeeded');
    assert.equal(b.status, 'succeeded');
    assert.equal(isBossSyncRunning(), false);
  } finally {
    restoreFetch();
    clearBossSession(221);
    clearBossSession(222);
  }
});

test('预存券接口报错时整次同步失败，不静默留 0', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, 210);
  try {
    (globalThis as any).fetch = async (url: string) => {
      if (String(url).includes('pageDepositOnlyOrder')) {
        return json({ resultCode: 1, resultMessage: '代金券查询异常' });
      }
      return json({ resultCode: 0, records: 1, rows: [bonusRow('学管乙', 1000)] });
    };
    const result = await runBossSync(210, { statMonth: '2026-12' });
    assert.equal(result.status, 'failed');
    assert.match(result.message, /定金券|代金券/);
    assert.equal(result.depositRows, 0);
    assert.equal(result.reportId, null, '失败时不能留下半份数据');
  } finally {
    restoreFetch();
    clearBossSession(210);
  }
});
