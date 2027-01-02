import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { clearBossSession, saveBossSessionFromCookieHeader } from '../renewal/bossClient.js';
import { executeSyncTask } from '../operations/syncCenter.js';

initRenewalDb();

const realFetch = globalThis.fetch;

function json(payload: unknown, status = 200) {
  return { status, text: async () => JSON.stringify(payload) } as any;
}

function studentRow(id: string, name: string, status: string) {
  return {
    id,
    name,
    schoolName: '示例中学',
    gradeName: '初三',
    status,
    oneOnOneStatus: 'CLASSING',
    oneOnOneStatusName: '上课中',
    oneOnOneRemainingHour: 10,
    studentAccount: { otmRemainingHour: 0, miniRemainingHour: 0 },
  };
}

test('同步中心 BOSS 步骤会刷新 BOSS 全量学生名单', async () => {
  const userId = 2301;
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc', undefined, userId);
  try {
    (globalThis as any).fetch = async (url: string) => {
      const text = String(url);
      if (text.includes('getContractBonusStaff'))
        return json({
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
        });
      if (text.includes('pageDepositOnlyOrder')) return json({ resultCode: 0, data: { list: [], total: 0 } });
      if (text.includes('getMiniClassStudents')) return json({ rows: [], records: 0 });
      if (text.includes('getStudentList')) {
        const page = Number(new URL(text).searchParams.get('page'));
        const status = new URL(text).searchParams.get('status');
        if (status === 'CLASSING' && page === 1)
          return json({ rows: [studentRow('S1', '学生甲', 'CLASSING')], records: 1 });
        return json({ rows: [], records: 0 });
      }
      return json({ resultCode: 0, records: 0, rows: [] });
    };
    const outcome = await executeSyncTask(
      {
        id: 1,
        run_id: 1,
        seq: 1,
        category: 'personal_performance',
        category_label: '个人业绩与预存券',
        source: 'BOSS',
        cadence: '月度',
        period: '2027-01',
        status: 'pending',
        attempts: 0,
        rows: 0,
        message: '',
        checkpoint_json: '',
        started_at: null,
        finished_at: null,
        updated_at: '',
      },
      { userId, runId: 1 },
    );
    assert.equal(outcome.status, 'succeeded');
    assert.match(outcome.message ?? '', /学生名单/);
    const row = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_boss_student WHERE owner_id = ?').get(userId) as {
      n: number;
    };
    assert.equal(Number(row.n), 1);
  } finally {
    (globalThis as any).fetch = realFetch;
    clearBossSession(userId);
    renewalDb.prepare('DELETE FROM renewal_boss_student WHERE owner_id = ?').run(userId);
  }
});
