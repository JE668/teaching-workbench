import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { saveSessionFromCookieHeader, clearSession } from '../renewal/biClient.js';
import { saveBossSessionFromCookieHeader, clearBossSession } from '../renewal/bossClient.js';
import { executeSyncTask, type SyncTaskRecord } from '../operations/syncCenter.js';

initRenewalDb();
const realFetch = globalThis.fetch;

function task(category: string, period = '2027-01'): SyncTaskRecord {
  return {
    id: 1,
    run_id: 1,
    seq: 1,
    category,
    category_label: category,
    source: 'BI',
    cadence: '月度',
    period,
    status: 'pending',
    attempts: 0,
    rows: 0,
    message: '',
    checkpoint_json: '',
    started_at: null,
    finished_at: null,
    updated_at: '',
  };
}

function stubFetch(payload: unknown, status = 200) {
  (globalThis as any).fetch = async () => ({ status, text: async () => JSON.stringify(payload) });
}

test('BI 返回 0 行时保留上次快照并标记跳过', async () => {
  const userId = 2401;
  saveSessionFromCookieHeader('BI-SESSION=abc', 'ORG1', userId);
  renewalDb
    .prepare(
      "INSERT OR REPLACE INTO renewal_ops_cashflow_month (owner_id, stat_month, new_amount, renewal_amount, total_amount, target_amount, fetched_at) VALUES (?, '2027-01', 1000, 0, 1000, 0, '2026-12-31T00:00:00.000Z')",
    )
    .run(userId);
  try {
    stubFetch({ code: 0, data: [], total: 0 });
    const outcome = await executeSyncTask(task('ops_cashflow'), { userId, runId: 1, mode: 'incremental' });
    assert.equal(outcome.status, 'skipped');
    assert.equal(outcome.message ?? '', 'BI 本次返回 0 行，已保留上次快照');
    const row = renewalDb
      .prepare('SELECT total_amount FROM renewal_ops_cashflow_month WHERE owner_id = ?')
      .get(userId) as any;
    assert.equal(Number(row.total_amount), 1000, '空响应不应清掉旧快照');
  } finally {
    globalThis.fetch = realFetch;
    clearSession(userId);
  }
});

test('BI 会话过期归类为跳过并给出重新登录提示', async () => {
  const userId = 2402;
  saveSessionFromCookieHeader('BI-SESSION=abc', 'ORG1', userId);
  try {
    stubFetch({}, 401);
    const outcome = await executeSyncTask(task('ops_cashflow'), { userId, runId: 1, mode: 'incremental' });
    assert.equal(outcome.status, 'skipped');
    assert.match(String(outcome.message), /BI 会话已过期/);
  } finally {
    globalThis.fetch = realFetch;
    clearSession(userId);
  }
});

test('BOSS 学生名单同步失败时任务如实提示，不再只显示 0 行', async () => {
  const userId = 2403;
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, userId);
  try {
    (globalThis as any).fetch = async (url: string) => {
      const text = String(url);
      if (text.includes('getContractBonusStaff'))
        return {
          status: 200,
          text: async () =>
            JSON.stringify({
              resultCode: 0,
              records: 1,
              rows: [
                {
                  bonusStaffId: 'USE1(学管乙)',
                  campusId: 'DEMO',
                  signStaffName: '签约老师',
                  signStaffOrganization: '示例学习中心',
                  studentId: '学生甲',
                  gradeName: '初三',
                  contractType: 'RE_CONTRACT',
                  productType: 'ONE_ON_ONE_COURSE',
                  campusAmount_new: 0,
                  campusAmount_re: 12000,
                  refundAmount: 0,
                  sub_bonus_type: 'USER_USER',
                },
              ],
            }),
        };
      if (text.includes('pageDepositOnlyOrder'))
        return { status: 200, text: async () => JSON.stringify({ resultCode: 0, data: { list: [], total: 0 } }) };
      if (text.includes('getMiniClassStudents'))
        return { status: 200, text: async () => JSON.stringify({ rows: [], records: 0 }) };
      // 学生名单接口失败
      return { status: 500, text: async () => '服务暂时不可用' };
    };
    const outcome = await executeSyncTask(task('personal_performance'), { userId, runId: 1, mode: 'incremental' });
    assert.equal(outcome.status, 'succeeded');
    assert.match(String(outcome.message), /学生名单未同步/);
  } finally {
    globalThis.fetch = realFetch;
    clearBossSession(userId);
  }
});
