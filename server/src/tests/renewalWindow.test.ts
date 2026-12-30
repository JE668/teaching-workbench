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

before(async () => {
  await startServer();
});
after(async () => {
  await stopServer();
});

function seedReport(userId: number, month: string): number {
  const result = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('window ' + month, 'window:' + month.replace('-', ''), month, userId);
  return Number(result.lastInsertRowid);
}

describe('续费窗口：只读最新 BI 余额快照', () => {
  test('按学生 ID 对齐续生率明细，取不到的为 null', async () => {
    const token = await createUser('window-enroll');
    const userId = userIdOf(token);
    const reportId = seedReport(userId, '2026-12');

    const insertBalance = renewalDb.prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_name, student_id, grade, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertBalance.run(reportId, '2026-12-18', '张三', 'S001', '初一', '数学', '在读', 12);
    insertBalance.run(reportId, '2026-12-18', '张三', 'S001', '初一', '英语', '在读', 4);
    insertBalance.run(reportId, '2026-12-18', '李四', 'S002', '初二', '数学', '在读', 8);

    const insertStudent = renewalDb.prepare(
      'INSERT INTO renewal_student_detail (report_id, student_id, student_name, first_enroll_date, enroll_days) VALUES (?, ?, ?, ?, ?)',
    );
    insertStudent.run(reportId, 'S001', '张三', '2025-03-01', 640);
    // 同一学生两条续生率记录（不同产品），窗口行数不能被放大
    insertStudent.run(reportId, 'S001', '张三', '2025-03-01', 640);

    const rows = getWindowList(reportId);
    assert.equal(rows.length, 3);
    assert.equal(
      rows.filter((r) => r.studentId === 'S001').every((r) => r.firstEnrollDate === '2025-03-01'),
      true,
    );
    assert.equal(rows.find((r) => r.studentId === 'S002')?.firstEnrollDate, null);
  });

  test('读取最新 BI 余额快照，按学生 ID 补学校与在读状态', async () => {
    const token = await createUser('window-bi-latest');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const balance = renewalDb.prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, manager, manager_no, subject, subject_status, remaining_hours, change_date, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    balance.run(
      reportId,
      '2026-12-17',
      'S001',
      '张三',
      '初一',
      '旧学管',
      'XOLD',
      '数学',
      '在读',
      99,
      '2026-12-17',
      '2026-12-17T10:00:00Z',
    );
    balance.run(
      reportId,
      '2026-12-18',
      'S002',
      '李四',
      '初二',
      null,
      null,
      '英语',
      '停课',
      2,
      '2026-12-10',
      '2026-12-18T10:54:48Z',
    );
    balance.run(
      reportId,
      '2026-12-18',
      'S001',
      '张三',
      '初一',
      null,
      null,
      '数学',
      '在读',
      4,
      null,
      '2026-12-18T10:54:48Z',
    );
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, student_status, manager, manager_no) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-17', 'S001', '张三', '旧学校', '停课', '旧学管', 'XOLD');
    register.run(reportId, '2026-12-18', 'S001', '张三', '新一中', '在读', '王学管', 'X001');
    register.run(reportId, '2026-12-18', 'S002', '李四', '二中', '停课', '李学管', 'X002');
    renewalDb
      .prepare(
        'INSERT INTO renewal_student_detail (report_id, student_id, student_name, first_enroll_date, enroll_days) VALUES (?, ?, ?, ?, ?)',
      )
      .run(reportId, 'S001', '张三', '2025-03-01', 640);

    const result = getWindowResult(reportId);
    assert.deepEqual(result.source, { kind: 'bi', snapshotDate: '2026-12-18', fetchedAt: '2026-12-18T10:54:48Z' });
    assert.deepEqual(
      result.rows.map((row) => [row.studentId, row.subject, row.remainingHours]),
      [
        ['S002', '英语', 2],
        ['S001', '数学', 4],
      ],
    );
    const s1 = result.rows.find((row) => row.studentId === 'S001')!;
    assert.equal(s1.school, '新一中');
    assert.equal(s1.studentStatus, '在读');
    assert.equal(s1.manager, '王学管');
    assert.equal(s1.managerNo, 'X001');
    assert.equal(s1.firstEnrollDate, '2025-03-01');
    assert.equal(s1.stopDate, null);
    const s2 = result.rows.find((row) => row.studentId === 'S002')!;
    assert.equal(s2.studentStatus, '停课');
    assert.equal(s2.stopDate, null, '余额快照没有停课日期，不能拿科目变更日期冒充');
    assert.equal(s2.firstEnrollDate, null);
  });

  test('旧 Excel 里仍有行也以 BI 为准，不读取、不合并已退役口径', async () => {
    const token = await createUser('window-excel-retired');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const legacy = renewalDb.prepare(
      'INSERT INTO renewal_remaining_hours (report_id, student_name, student_id, subject, student_status, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    legacy.run(reportId, '张三', 'S001', '数学', '在读', '在读', 12);
    legacy.run(reportId, '旧档案', 'S999', '英语', '在读', '在读', 99);
    renewalDb
      .prepare(
        'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, subject, subject_status, remaining_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(reportId, '2026-12-18', 'S001', '张三', '数学', '在读', 4, '2026-12-18T10:54:48Z');
    const result = getWindowResult(reportId);
    assert.deepEqual(result.source, { kind: 'bi', snapshotDate: '2026-12-18', fetchedAt: '2026-12-18T10:54:48Z' });
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].studentId, 'S001');
    assert.equal(result.rows[0].remainingHours, 4);
  });

  test('只有退役的 Excel 归档行、没有 BI 快照时返回 none，不再回退旧表', async () => {
    const token = await createUser('window-legacy-only');
    const reportId = seedReport(userIdOf(token), '2026-12');
    renewalDb
      .prepare(
        'INSERT INTO renewal_remaining_hours (report_id, student_name, student_id, subject, student_status, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(reportId, '张三', 'S001', '数学', '在读', '在读', 12);
    const result = getWindowResult(reportId);
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.source, { kind: 'none', snapshotDate: null, fetchedAt: null });
    assert.equal(getWindowList(reportId).length, 0);
  });

  test('BI 快照没有数据时明确返回 none，空态可区分于读取失败', async () => {
    const token = await createUser('window-empty');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const result = getWindowResult(reportId);
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.source, { kind: 'none', snapshotDate: null, fetchedAt: null });
    assert.equal(getWindowList(reportId).length, 0);
  });

  test('学生总课时取在册快照余额（含未分配合同），没有在册余额时退回各科合计', async () => {
    const token = await createUser('window-total-hours');
    const reportId = seedReport(userIdOf(token), '2026-12');
    const balance = renewalDb.prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, student_name, grade, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    balance.run(reportId, '2026-12-18', 'S001', '张三', '初一', '数学', '在读', 12);
    balance.run(reportId, '2026-12-18', 'S001', '张三', '初一', '英语', '待开课', 8);
    balance.run(reportId, '2026-12-18', 'S002', '李四', '初二', '数学', '在读', 4);
    // 旧快照的余额不计入学生合计
    balance.run(reportId, '2026-12-10', 'S001', '张三', '初一', '数学', '在读', 999);
    const register = renewalDb.prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, rest_quantity) VALUES (?, ?, ?, ?, ?)',
    );
    register.run(reportId, '2026-12-10', 'S001', '张三', 999);
    register.run(reportId, '2026-12-18', 'S001', '张三', 30);
    // S002 的在册记录有，但 rest_quantity 为空 —— 不能当成 0
    register.run(reportId, '2026-12-18', 'S002', '李四', null);

    const rows = getWindowResult(reportId).rows;
    const s1 = rows.filter((row) => row.studentId === 'S001');
    assert.equal(s1.length, 2);
    for (const row of s1) {
      assert.equal(row.remainingHours, row.subject === '数学' ? 12 : 8, '单科剩余课时仍只是这一科');
      assert.equal(row.studentRemainingHours, 30, '学生总课时来自最新在册快照，含未分配合同');
      assert.equal(row.studentRemainingSource, 'register');
      assert.equal(row.unallocatedHours, 10, '30 − (12 + 8) = 10 小时未分配');
      assert.equal(row.pendingContractHours, 8, '待开课合同单独标出');
      assert.equal(row.hasUnallocatedContract, true);
    }
    const s2 = rows.find((row) => row.studentId === 'S002')!;
    assert.equal(s2.studentRemainingHours, 4, 'rest_quantity 为空时退回当前各科余额合计');
    assert.equal(s2.studentRemainingSource, 'subject-sum');
    assert.equal(s2.unallocatedHours, null, '没有在册总课时就不能算未分配');
    assert.equal(s2.pendingContractHours, 0);
    assert.equal(s2.hasUnallocatedContract, false);
  });
});
