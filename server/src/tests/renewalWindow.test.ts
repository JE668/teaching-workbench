import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, createUser, userIdOf } from './helpers.js';
import { renewalDb } from '../renewal/db.js';
import { getWindowList } from '../renewal/analytics.js';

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
});
