import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, createUser, userIdOf } from './helpers.js';
import { renewalDb } from '../renewal/db.js';
import { getSubjectTurnover } from '../renewal/subjectTurnover.js';

/**
 * 科目周转：锁住四件容易读错的事——
 *   1) 剩余课时按科目合计，停课课时是其中状态=停课的那部分，不重复扣减；
 *   2) 周转率 = 本月课消 ÷ 该科剩余课时，科目没有课消时是 0 而不是留空（有课消数据的前提下）；
 *   3) 没有课消数据时留空，不填 0，并在 note 里说明；
 *   4) 合计学生数按学生去重，不等于各行相加。
 */

before(async () => {
  await startServer();
});
after(async () => {
  await stopServer();
});

function seedReport(userId: number, month: string): number {
  const result = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('turnover ' + month, 'turnover:' + month.replace('-', ''), month, userId);
  return Number(result.lastInsertRowid);
}

describe('科目周转', () => {
  test('按科目拆剩余与课消，停课课时单独列，合计学生按人去重', async () => {
    const token = await createUser('turnover-basic');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const balance = renewalDb.prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    balance.run(reportId, '2026-12-18', 'S1', '张三', '高二', '学管乙', '数学', '在读', 100);
    balance.run(reportId, '2026-12-18', 'S1', '张三', '高二', '学管乙', '英语', '在读', 50);
    balance.run(reportId, '2026-12-18', 'S2', '李四', '初三', '学管乙', '数学', '停课', 30);
    const consume = renewalDb.prepare(
      'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, student_name, subject, consume_hours) VALUES (?, ?, ?, ?, ?, ?)',
    );
    consume.run(reportId, '2026-12', 'S1', '张三', '数学', 5);
    consume.run(reportId, '2026-12', 'S1', '张三', '英语', 3);

    const board = getSubjectTurnover(reportId);
    const math = board.rows.find((row) => row.subject === '数学');
    const english = board.rows.find((row) => row.subject === '英语');
    assert.ok(math);
    assert.ok(english);
    assert.equal(math.remainingHours, 130);
    assert.equal(math.pausedHours, 30);
    assert.equal(math.students, 2);
    assert.equal(math.consumeHours, 5);
    assert.equal(math.turnoverRate, 3.8);
    assert.equal(math.group, '数学组');
    assert.equal(english.remainingHours, 50);
    assert.equal(english.pausedHours, 0);
    assert.equal(english.turnoverRate, 6);
    assert.equal(board.totals.students, 2);
    assert.equal(board.totals.remainingHours, 180);
    assert.equal(board.totals.pausedHours, 30);
    assert.equal(board.totals.consumeHours, 8);
    assert.equal(board.totals.consumeStudents, 1);
    assert.equal(board.totals.turnoverRate, 4.4);
    assert.equal(board.meta.snapshotDate, '2026-12-18');
    assert.equal(board.meta.consumeMonth, '2026-12');
    assert.equal(board.meta.note, '');
  });

  test('这个批次没有课消数据：周转率留空而不是填 0，并在 note 里说明', async () => {
    const token = await createUser('turnover-noconsume');
    const reportId = seedReport(userIdOf(token), '2026-11');
    renewalDb
      .prepare(
        'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(reportId, '2026-11-18', 'S9', '赵六', '物理', '在读', 40);

    const board = getSubjectTurnover(reportId);
    assert.equal(board.rows.length, 1);
    assert.equal(board.rows[0].remainingHours, 40);
    assert.equal(board.rows[0].turnoverRate, null);
    assert.equal(board.meta.consumeMonth, null);
    assert.match(board.meta.note, /没有本月课消数据/);
  });

  test('一个批次都没有时给空结果，不编科目', async () => {
    const token = await createUser('turnover-empty');
    const reportId = seedReport(userIdOf(token), '2026-10');
    const board = getSubjectTurnover(reportId);
    assert.deepEqual(board.rows, []);
    assert.equal(board.totals.remainingHours, 0);
    assert.equal(board.meta.snapshotDate, null);
    assert.equal(board.meta.consumeMonth, null);
  });
});
