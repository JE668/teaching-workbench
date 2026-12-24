import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, createUser, userIdOf } from './helpers.js';
import { renewalDb } from '../renewal/db.js';
import { getWindowList, getWindowResult } from '../renewal/analytics.js';

/**
 * 续费窗口的「首次报读日期」：窗口明细表本身没有这一列，是按学生 ID 去同月续生率明细取的。
 * 这里锁住三件事：取得到、没续生率批次时为 null、同一学生多条续生率记录不放大行数。
 */

before(async () => { await startServer(); });
after(async () => { await stopServer(); });

function seedReport(userId: number, month: string): number {
  const result = renewalDb.prepare(
    'INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)',
  ).run('window ' + month, 'window:' + month.replace('-', ''), month, userId);
  return Number(result.lastInsertRowid);
}

describe('续费窗口首次报读', () => {
  test('按学生 ID 对齐续生率明细，取不到的为 null', async () => {
    const token = await createUser('window-enroll');
    const userId = userIdOf(token);
    const reportId = seedReport(userId, '2026-12');

    const insertWindow = renewalDb.prepare(
      'INSERT INTO renewal_remaining_hours (report_id, student_name, student_id, grade, school, subject, student_status, subject_status, remaining_hours, manager, manager_no) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertWindow.run(reportId, '张三', 'S001', '初一', '一中', '数学', '在读', '在读', 12, '王学管', 'X001');
    insertWindow.run(reportId, '张三', 'S001', '初一', '一中', '英语', '在读', '在读', 4, '王学管', 'X001');
    insertWindow.run(reportId, '李四', 'S002', '初二', '二中', '数学', '在读', '在读', 8, '李学管', 'X002');

    const insertStudent = renewalDb.prepare(
      'INSERT INTO renewal_student_detail (report_id, student_id, student_name, first_enroll_date, enroll_days) VALUES (?, ?, ?, ?, ?)',
    );
    insertStudent.run(reportId, 'S001', '张三', '2025-03-01', 640);
    // 同一学生两条续生率记录（不同产品），窗口行数不能被放大
    insertStudent.run(reportId, 'S001', '张三', '2025-03-01', 640);

    const rows = getWindowList(reportId);
    assert.equal(rows.length, 3);
    assert.equal(rows.filter(r => r.studentId === 'S001').every(r => r.firstEnrollDate === '2025-03-01'), true);
    assert.equal(rows.find(r => r.studentId === 'S002')?.firstEnrollDate, null);
  });

  test('Excel 在册科次为空时回落到最新 BI 余额快照，按学生 ID 补学校与在读状态', async () => {
    const token = await createUser('window-bi-fallback');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const balance = renewalDb.prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, subject_status, remaining_hours, change_date, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    balance.run(reportId, '2026-12-17', 'S001', '张三', '初一', '旧学管', 'XOLD', '数学', '在读', 99, '2026-12-17', '2026-12-17T10:00:00Z');
    balance.run(reportId, '2026-12-18', 'S002', '李四', '初二', null, null, '英语', '停课', 2, '2026-12-10', '2026-12-18T10:54:48Z');
    balance.run(reportId, '2026-12-18', 'S001', '张三', '初一', null, null, '数学', '在读', 4, null, '2026-12-18T10:54:48Z');
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, student_status, manager, manager_no) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-17', 'S001', '张三', '旧学校', '停课', '旧学管', 'XOLD');
    register.run(reportId, '2026-12-18', 'S001', '张三', '新一中', '在读', '王学管', 'X001');
    register.run(reportId, '2026-12-18', 'S002', '李四', '二中', '停课', '李学管', 'X002');
    renewalDb.prepare(
      'INSERT INTO renewal_student_detail (report_id, student_id, student_name, first_enroll_date, enroll_days) VALUES (?, ?, ?, ?, ?)',
    ).run(reportId, 'S001', '张三', '2025-03-01', 640);

    const result = getWindowResult(reportId);
    assert.deepEqual(result.source, { kind: 'bi', snapshotDate: '2026-12-18', fetchedAt: '2026-12-18T10:54:48Z' });
    assert.deepEqual(result.rows.map(row => [row.studentId, row.subject, row.remainingHours]), [['S002', '英语', 2], ['S001', '数学', 4]]);
    const s1 = result.rows.find(row => row.studentId === 'S001')!;
    assert.equal(s1.school, '新一中');
    assert.equal(s1.studentStatus, '在读');
    assert.equal(s1.manager, '王学管');
    assert.equal(s1.managerNo, 'X001');
    assert.equal(s1.firstEnrollDate, '2025-03-01');
    assert.equal(s1.stopDate, null);
    const s2 = result.rows.find(row => row.studentId === 'S002')!;
    assert.equal(s2.studentStatus, '停课');
    assert.equal(s2.stopDate, null, '余额快照没有停课日期，不能拿科目变更日期冒充');
    assert.equal(s2.firstEnrollDate, null);
  });

  test('显式 Excel 在册科次优先，不把 BI 余额快照重复混进来', async () => {
    const token = await createUser('window-excel-priority');
    const reportId = seedReport(userIdOf(token), '2026-12');
    renewalDb.prepare(
      'INSERT INTO renewal_remaining_hours (report_id, student_name, student_id, subject, student_status, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(reportId, '张三', 'S001', '数学', '在读', '在读', 12);
    renewalDb.prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(reportId, '2026-12-18', 'S001', '张三', '数学', '在读', 4);
    const result = getWindowResult(reportId);
    assert.deepEqual(result.source, { kind: 'excel', snapshotDate: null, fetchedAt: null });
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].remainingHours, 12);
  });

  test('Excel 与 BI 快照都没有时明确返回 none，空态可区分于读取失败', async () => {
    const token = await createUser('window-empty');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const result = getWindowResult(reportId);
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.source, { kind: 'none', snapshotDate: null, fetchedAt: null });
    assert.equal(getWindowList(reportId).length, 0);
  });
});
