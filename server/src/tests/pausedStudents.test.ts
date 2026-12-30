import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, createUser, userIdOf } from './helpers.js';
import { renewalDb } from '../renewal/db.js';
import { getPausedStudents, PAUSED_SUBJECT_UNKNOWN } from '../renewal/pausedStudents.js';

/**
 * 停课复课清单：锁住四件容易读错的事——
 *   1) 停课科次只认余额快照里科目状态=停课，学生还在上别的科目不算整生停课；
 *   2) 整生停课但余额里一个停课科目都没有的学生，要单独补一行，不能从名单里消失；
 *   3) 停课天数只认停课事件的最早业务日期，查不到就留空，不按快照日期倒推；
 *   4) 近两周还有课消或还有排课的，标成「先核对」而不是直接催家长。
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
    .run('paused ' + month, 'paused:' + month.replace('-', ''), month, userId);
  return Number(result.lastInsertRowid);
}

describe('停课复课清单', () => {
  test('停课科次按余额快照列，停课天数只认事件，近两周有课消或排课标先核对', async () => {
    const token = await createUser('paused-basic');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, student_status, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-18', 'S1', '张三', '高二', '郑淼林', 'X1', '停课', 100);
    register.run(reportId, '2026-12-18', 'S2', '李四', '初三', '郑淼林', 'X1', '在读', 50);
    register.run(reportId, '2026-12-18', 'S3', '王五', '高一', '林碧桃', 'X2', '停课', 1.5);

    const balance = renewalDb.prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, subject_status, course_product, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    balance.run(reportId, '2026-12-18', 'S1', '张三', '高二', '郑淼林', 'X1', '数学', '停课', '一对一', 259.6);
    balance.run(reportId, '2026-12-18', 'S1', '张三', '高二', '郑淼林', 'X1', '语文', '在读', '一对一', 10);
    balance.run(reportId, '2026-12-18', 'S2', '李四', '初三', '郑淼林', 'X1', '数学', '停课', '一对一', 77);
    balance.run(reportId, '2026-12-18', 'S2', '李四', '初三', '郑淼林', 'X1', '英语', '停课', '一对多', 5);

    const event = renewalDb.prepare(
      'INSERT INTO renewal_active_stop_event (owner_id, stat_month, student_id, subject, product_type, status, biz_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const ownerId = userIdOf(token);
    event.run(ownerId, '2026-08', 'S1', '数学', '一对一', '停课激活', '2026-08-17');
    event.run(ownerId, '2026-12', 'S2', '数学', '一对一', '新增停课', '2026-12-10');

    renewalDb
      .prepare(
        'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, student_id, subject, charged) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      )
      .run(userIdOf(token), '2026-12', '2026-12-18', '2026-12-18T10:00:00Z', '2026-12-13', 'S2', '数学');

    renewalDb
      .prepare(
        'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, subject, plan_hours) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(reportId, '2026-12-07', '2026-12-13', 'S2', '数学', 2);

    const board = getPausedStudents(reportId);
    assert.equal(board.rows.length, 4);
    assert.equal(board.totals.students, 3);
    assert.equal(board.totals.hours, 343.1);
    assert.equal(board.totals.withStopDate, 2);
    assert.equal(board.totals.over30Days, 1);
    assert.equal(board.totals.over30Hours, 259.6);

    const s1 = board.rows.find((row) => row.studentId === 'S1');
    assert.ok(s1);
    assert.equal(s1.pausedDays, 123);
    assert.equal(s1.tier, 'high');
    // 学生还在上语文，学生总剩余要包含那一科，不能只算停课科目
    assert.equal(s1.studentRemainingHours, 269.6);
    assert.equal(s1.lastChargedDate, null);
    assert.equal(s1.conflict, false);
    assert.equal(s1.group, '数学组');

    const s2Math = board.rows.find((row) => row.studentId === 'S2' && row.subject === '数学');
    assert.ok(s2Math);
    assert.equal(s2Math.pausedDays, 8);
    assert.equal(s2Math.tier, 'watch');
    assert.equal(s2Math.lastChargedDate, '2026-12-13');
    assert.equal(s2Math.idleDays, 5);
    assert.equal(s2Math.lastPlanWeekStart, '2026-12-07');
    assert.equal(s2Math.lastPlanHours, 2);
    assert.equal(s2Math.conflict, true);

    const s2English = board.rows.find((row) => row.studentId === 'S2' && row.subject === '英语');
    assert.ok(s2English);
    // 英语没有停课事件：天数留空，不按快照日期倒推
    assert.equal(s2English.pausedDays, null);
    assert.equal(s2English.tier, 'unknown');
    assert.equal(s2English.stopStartDate, null);

    const s3 = board.rows.find((row) => row.studentId === 'S3');
    assert.ok(s3);
    assert.equal(s3.pausedSource, 'student');
    assert.equal(s3.subject, PAUSED_SUBJECT_UNKNOWN);
    assert.equal(s3.remainingHours, 1.5);
    assert.equal(s3.manager, '林碧桃');

    assert.equal(board.meta.snapshotDate, '2026-12-18');
    assert.equal(board.meta.balanceSnapshot, '2026-12-18');
    assert.equal(board.meta.stopEvents, 2);
    assert.equal(board.meta.registerPausedStudents, 2);
    assert.equal(board.meta.registerPausedHours, 101.5);
    assert.match(board.meta.note, /有 2 个停课科次查不到停课事件/);
  });

  test('停课天数相对最新一条证据算，快照之后才发生的课消不会被算成负数天', async () => {
    const token = await createUser('paused-fresh');
    const reportId = seedReport(userIdOf(token), '2026-12');
    renewalDb
      .prepare(
        'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, grade, manager, student_status, rest_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(reportId, '2026-12-18', 'P1', '张三', '高二', '郑淼林', '停课', 30);
    renewalDb
      .prepare(
        'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(reportId, '2026-12-18', 'P1', '张三', '高二', '郑淼林', '数学', '停课', 30);
    renewalDb
      .prepare(
        'INSERT INTO renewal_active_stop_event (owner_id, stat_month, student_id, subject, product_type, status, biz_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(userIdOf(token), '2026-08', 'P1', '数学', '一对一', '停课激活', '2026-08-17');
    // 余额快照是 12-18，但考勤里已经有 12-20 的课：相对日期要按 12-20 算
    renewalDb
      .prepare(
        'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, student_id, subject, charged) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      )
      .run(userIdOf(token), '2026-12', '2026-12-20', '2026-12-21T10:00:00Z', '2026-12-20', 'P1', '数学');

    const row = getPausedStudents(reportId).rows[0];
    assert.ok(row);
    assert.equal(row.pausedDays, 125);
    assert.equal(row.idleDays, 0);
    assert.equal(row.conflict, true);
  });

  test('没有余额快照时给空名单而不是编数据', async () => {
    const token = await createUser('paused-empty');
    const reportId = seedReport(userIdOf(token), '2026-11');
    const board = getPausedStudents(reportId);
    assert.deepEqual(board.rows, []);
    assert.equal(board.totals.units, 0);
    assert.equal(board.totals.hours, 0);
    assert.equal(board.meta.balanceSnapshot, null);
    assert.equal(board.meta.note, '');
  });
});
