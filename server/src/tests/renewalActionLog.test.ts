import './setup.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { initRenewalActions } from '../renewal/actionRoutes.js';
import { listActionLog, RenewalActionError, saveActionLog } from '../renewal/actionService.js';

const ME = 42;
const OTHER = 43;
const DATE = '2026-12-17';

initRenewalDb();
initRenewalActions();

let reportId = 0;
beforeEach(() => {
  renewalDb.exec('DELETE FROM renewal_action_log; DELETE FROM renewal_report;');
  const result = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by)
    VALUES ('r.xlsx', 100, '2026-12', '中心A', 1, 0, 'committed', ?)
  `,
    )
    .run(ME);
  reportId = Number(result.lastInsertRowid);
});

test('已催记录按天保存：勾上、可改备注、取消后删除', () => {
  const saved = saveActionLog(reportId, ME, {
    reportId,
    actionDate: DATE,
    actionKey: 'hours:id:S1:数学',
    done: true,
    studentId: 'S1',
    studentName: '张三',
    kind: 'hours',
    owner: '学管乙',
  });
  assert(saved);
  assert.equal(saved.studentName, '张三');
  assert.equal(saved.updatedBy, ME);
  assert.equal(listActionLog(reportId, ME, DATE).length, 1);

  const updated = saveActionLog(reportId, ME, {
    reportId,
    actionDate: DATE,
    actionKey: 'hours:id:S1:数学',
    done: true,
    studentName: '张三',
    channel: 'phone',
    note: '家长说周末来谈',
  });
  assert.equal(updated?.channel, 'phone');
  assert.equal(updated?.note, '家长说周末来谈');
  assert.equal(listActionLog(reportId, ME, DATE).length, 1, '同一件事重复勾只保留一条');

  const removed = saveActionLog(reportId, ME, {
    reportId,
    actionDate: DATE,
    actionKey: 'hours:id:S1:数学',
    done: false,
  });
  assert.equal(removed, null);
  assert.equal(listActionLog(reportId, ME, DATE).length, 0);
});

test('按日期隔离：昨天的已催不带进今天；换台设备（同一账号）能看到同一份记录', () => {
  saveActionLog(reportId, ME, {
    reportId,
    actionDate: '2026-12-16',
    actionKey: 'deposit:11',
    done: true,
    studentName: '张三',
  });
  saveActionLog(reportId, ME, { reportId, actionDate: DATE, actionKey: 'deposit:11', done: true, studentName: '张三' });
  assert.equal(listActionLog(reportId, ME, DATE).length, 1, '昨天的记录不该算进今天');
  assert.equal(listActionLog(reportId, ME, '2026-12-16').length, 1, '历史日期仍可追溯');
  assert.throws(
    () => listActionLog(reportId, OTHER, DATE),
    (error: unknown) => error instanceof RenewalActionError && error.statusCode === 404,
    '别的账号看不到这份报表的跟进记录',
  );
});

test('别人的报表不可写；非法日期、非布尔 done、空白 actionKey 被拒', () => {
  assert.throws(
    () => saveActionLog(reportId, OTHER, { reportId, actionDate: DATE, actionKey: 'x', done: true }),
    (error: unknown) => error instanceof RenewalActionError && error.statusCode === 404,
  );
  assert.throws(
    () => saveActionLog(reportId, ME, { reportId, actionDate: '2026-02-30', actionKey: 'x', done: true }),
    (error: unknown) => error instanceof RenewalActionError && /actionDate/.test(error.message),
  );
  assert.throws(
    () => saveActionLog(reportId, ME, { reportId, actionDate: DATE, actionKey: 'x', done: 'yes' }),
    (error: unknown) => error instanceof RenewalActionError && /done/.test(error.message),
  );
  assert.throws(
    () => saveActionLog(reportId, ME, { reportId, actionDate: DATE, actionKey: '   ', done: true }),
    (error: unknown) => error instanceof RenewalActionError && /actionKey/.test(error.message),
  );
});
