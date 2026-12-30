import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import type { BiSession } from '../renewal/biClient.js';
import { writeWindow } from '../renewal/biPlan.js';
import type { BiPlanRow } from '../renewal/biClient.js';
import {
  getWeeklyRisk,
  previousSettledWeek,
  syncWeeklyRisk,
  WEEKLY_STUDENT_DETAIL,
  WEEKLY_STUDENT_SUMMARY,
  WEEKLY_SUBJECT_DETAIL,
  WEEKLY_SUBJECT_SUMMARY,
} from '../operations/weeklyRisk.js';

initRenewalDb();
const session: BiSession = { cookies: [], savedAt: '', orgId: 'ORG-WEEK' };
const saturday = new Date('2026-12-19T12:00:00+08:00');
const summaryStudent = [
  { week_id: 2026122, week_name: '2026-12 第2周', week_duration: '20261207 ~ 20261213', total_student_count: 2 },
];
const summarySubject = [
  {
    week_id: 2026122,
    week_name: '2026-12 第2周',
    week_duration: '20261207 ~ 20261213',
    total_subject_count: 3,
    subject_avg_count: 1.69,
    consume_hours: 623.5,
  },
];
const summaryStudentPrior = [
  { week_id: 2026121, week_name: '2026-12 第1周', week_duration: '20261130 ~ 20261206', total_student_count: 2 },
];
const summarySubjectPrior = [
  {
    week_id: 2026121,
    week_name: '2026-12 第1周',
    week_duration: '20261130 ~ 20261206',
    total_subject_count: 2,
    subject_avg_count: 1.2,
    consume_hours: 400,
  },
];
const detailStudent = [
  {
    week_id: 2026122,
    student_id: 'S1',
    student_name: '甲',
    grade_name: '初二',
    product_type_name: '1对1',
    status_flag: '在读',
    study_manager_name: '学管A',
    study_manager_no: 'A1',
  },
  {
    week_id: 2026122,
    student_id: 'S1',
    student_name: '甲',
    grade_name: '初二',
    product_type_name: '1对多',
    status_flag: '在读',
    study_manager_name: '学管A',
    study_manager_no: 'A1',
  },
  {
    week_id: 2026122,
    student_id: 'S2',
    student_name: '乙',
    grade_name: '初三',
    product_type_name: '1对1',
    status_flag: '结课',
    study_manager_name: '学管B',
    study_manager_no: 'B1',
  },
];
const detailSubject = [
  {
    week_id: 2026122,
    student_id: 'S1',
    student_name: '甲',
    grade_name: '初二',
    subject_name: '数学',
    teacher_name: '张老师',
    product_type_name: '1对1',
    status_flag: '在读',
    study_manager_name: '学管A',
  },
  {
    week_id: 2026122,
    student_id: 'S2',
    student_name: '乙',
    grade_name: '初三',
    subject_name: '英语',
    teacher_name: '未知',
    product_type_name: '1对1',
    status_flag: '结课',
    study_manager_name: '学管B',
  },
];
const detailSubjectPrior = detailSubject.map((row) => ({ ...row, week_id: 2026121 }));
const detailStudentPrior = detailStudent.map((row) => ({ ...row, week_id: 2026121 }));

function fakeFetcher(calls: Array<{ code: string; select: Record<string, unknown> }>, detail = detailStudent) {
  return async (_session: BiSession, code: string, select: Record<string, unknown>) => {
    calls.push({ code, select });
    const week = String((select.week_id as string[] | undefined)?.[0] ?? '').split('$$')[0];
    if (week === '2026122') {
      if (code === WEEKLY_STUDENT_SUMMARY) return summaryStudent;
      if (code === WEEKLY_SUBJECT_SUMMARY) return summarySubject;
      if (code === WEEKLY_STUDENT_DETAIL) return detail;
      if (code === WEEKLY_SUBJECT_DETAIL) return detailSubject;
    }
    if (week === '2026121') {
      if (code === WEEKLY_STUDENT_SUMMARY) return summaryStudentPrior;
      if (code === WEEKLY_SUBJECT_SUMMARY) return summarySubjectPrior;
      if (code === WEEKLY_STUDENT_DETAIL) return detailStudentPrior;
      if (code === WEEKLY_SUBJECT_DETAIL) return detailSubjectPrior;
    }
    if (code === WEEKLY_STUDENT_SUMMARY) return summaryStudent;
    if (code === WEEKLY_SUBJECT_SUMMARY) return summarySubject;
    if (code === WEEKLY_STUDENT_DETAIL) return detail;
    if (code === WEEKLY_SUBJECT_DETAIL) return detailSubject;
    throw new Error('unexpected ' + code);
  };
}

function clearFixtures(): void {
  renewalDb.prepare('DELETE FROM renewal_weekly_avg_week').run();
  renewalDb.prepare('DELETE FROM renewal_plan_course').run();
  renewalDb.prepare('DELETE FROM renewal_plan_balance').run();
  renewalDb.prepare('DELETE FROM renewal_student_register').run();
  renewalDb.prepare('DELETE FROM renewal_personal_attendance').run();
  renewalDb.prepare('DELETE FROM renewal_report').run();
}

interface SubjectFixture {
  studentId: string;
  studentName: string;
  subject: string;
  manager?: string;
  teacher?: string;
  grade?: string;
  status?: string;
}

function seedSubjectWeek(weekId: number, name: string, start: string, end: string, rows: SubjectFixture[]): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_weekly_avg_week (week_id, week_name, week_start, week_end, student_rows, subject_rows, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(weekId, name, start, end, 0, rows.length, '2026-12-19T00:00:00.000Z');
  const insert = renewalDb.prepare(
    "INSERT INTO renewal_weekly_avg_row (week_id, source, row_index, student_id, student_name, grade_name, subject_name, teacher_name, manager_name, product_type_name, status_flag, payload) VALUES (?, 'subject', ?, ?, ?, ?, ?, ?, ?, '1对1', ?, '{}')",
  );
  rows.forEach((row, index) =>
    insert.run(
      weekId,
      index,
      row.studentId,
      row.studentName,
      row.grade ?? '初二',
      row.subject,
      row.teacher ?? '张老师',
      row.manager ?? '学管A',
      row.status ?? '在读',
    ),
  );
}

function newReport(): number {
  return Number(
    renewalDb
      .prepare(
        "INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES ('weekly.xlsx', 1, '2026-12', '中心A', 0, 0, 'committed', 1)",
      )
      .run().lastInsertRowid,
  );
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function seedPlan(
  reportId: number,
  weekStart: string,
  studentId: string,
  subject: string,
  planHours: number,
  courseNum: number,
  overrides: { manager?: string; teacher?: string; studentName?: string; fetchedAt?: string } = {},
): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, grade, manager, teacher, subject, product_type, course_num, plan_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      reportId,
      weekStart,
      addDays(weekStart, 6),
      studentId,
      overrides.studentName ?? studentId,
      '初二',
      overrides.manager ?? '学管A',
      overrides.teacher ?? '张老师',
      subject,
      '1对1',
      courseNum,
      planHours,
      overrides.fetchedAt ?? '2026-12-18T01:00:00Z',
    );
}

test('周号按周日所在的年月计算，北京时间周一 0 点后切到上一结算周', () => {
  assert.deepEqual(previousSettledWeek('2026-12-19'), {
    weekId: 2026122,
    weekStart: '2026-12-07',
    weekEnd: '2026-12-13',
  });
  assert.equal(previousSettledWeek('2026-12-20').weekId, 2026122);
  assert.deepEqual(previousSettledWeek('2026-12-21'), {
    weekId: 2026123,
    weekStart: '2026-12-14',
    weekEnd: '2026-12-20',
  });
  assert.deepEqual(previousSettledWeek('2027-01-04'), {
    weekId: 2027011,
    weekStart: '2026-12-28',
    weekEnd: '2027-01-03',
  });
});

test('同步最近两个已结算周的四张表，保留中心周均汇总，重复同步替换同一周', async () => {
  clearFixtures();
  const calls: Array<{ code: string; select: Record<string, unknown> }> = [];
  const first = await syncWeeklyRisk(session, { now: saturday, fetcher: fakeFetcher(calls) as never });
  assert.equal(first.status, 'succeeded');
  assert.equal(first.weekId, 2026122);
  assert.equal(first.weekName, '2026-12 第2周');
  assert.equal(first.studentRows, 3);
  assert.equal(first.subjectRows, 2);
  assert.equal(first.priorWeek?.status, 'succeeded');
  assert.equal(first.priorWeek?.weekId, 2026121);
  assert.equal(first.priorWeek?.weekEnd, '2026-12-06');
  assert.deepEqual(
    calls.map((c) => c.code),
    [
      WEEKLY_STUDENT_SUMMARY,
      WEEKLY_SUBJECT_SUMMARY,
      WEEKLY_STUDENT_DETAIL,
      WEEKLY_SUBJECT_DETAIL,
      WEEKLY_STUDENT_SUMMARY,
      WEEKLY_SUBJECT_SUMMARY,
      WEEKLY_STUDENT_DETAIL,
      WEEKLY_SUBJECT_DETAIL,
    ],
  );
  for (const [index, call] of calls.entries()) {
    const select = call.select as { org_id?: string[]; week_id?: string[]; grade_id?: string[] };
    assert.equal(select.org_id?.[0], 'ORG-WEEK');
    assert.deepEqual(select.week_id, [index < 4 ? '2026122$$2026122' : '2026121$$2026121']);
    assert.equal(select.grade_id?.[0], 'GRADE_ALL_ID');
  }
  assert.equal('teacher_id' in calls[0].select, false);
  assert.deepEqual(calls[3].select.teacher_id, ['ALL_ID']);
  const stored = renewalDb
    .prepare(
      'SELECT source, row_index, student_id, subject_name, payload FROM renewal_weekly_avg_row WHERE week_id = 2026122 ORDER BY source, row_index',
    )
    .all() as Array<{ source: string; student_id: string; subject_name: string; payload: string }>;
  assert.equal(stored.length, 5);
  assert.equal(stored[0].source, 'student');
  assert.equal(JSON.parse(stored[0].payload).product_type_name, '1对1');
  assert.equal(stored[3].source, 'subject');
  assert.equal(stored[3].subject_name, '数学');
  const week = renewalDb
    .prepare(
      'SELECT subject_avg_count, total_subject_count, consume_hours FROM renewal_weekly_avg_week WHERE week_id = 2026122',
    )
    .get() as { subject_avg_count: number; total_subject_count: number; consume_hours: number };
  assert.equal(week.subject_avg_count, 1.69);
  assert.equal(week.total_subject_count, 3);
  assert.equal(week.consume_hours, 623.5);

  const second = await syncWeeklyRisk(session, {
    now: saturday,
    fetcher: fakeFetcher([], detailStudent.slice(0, 1)) as never,
  });
  assert.equal(second.status, 'succeeded');
  assert.equal(second.studentRows, 1);
  assert.equal(
    (renewalDb.prepare('SELECT COUNT(*) n FROM renewal_weekly_avg_row WHERE week_id = 2026122').get() as { n: number })
      .n,
    3,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT student_rows FROM renewal_weekly_avg_week WHERE week_id = 2026122').get() as {
        student_rows: number;
      }
    ).student_rows,
    1,
  );
});

test('明细或汇总失败/尚未结算时保留已有周快照', async () => {
  clearFixtures();
  await syncWeeklyRisk(session, { now: saturday, fetcher: fakeFetcher([]) as never });
  const before = JSON.stringify(renewalDb.prepare('SELECT * FROM renewal_weekly_avg_week ORDER BY week_id').all());
  const failing = fakeFetcher([]);
  const failed = await syncWeeklyRisk(session, {
    now: saturday,
    fetcher: (async (s: BiSession, code: string, select: Record<string, unknown>) => {
      const week = String((select.week_id as string[] | undefined)?.[0] ?? '');
      if (code === WEEKLY_SUBJECT_DETAIL && week.startsWith('2026122')) throw new Error('单科明细超时');
      return failing(s, code, select);
    }) as never,
  });
  assert.equal(failed.status, 'failed');
  assert.match(failed.message, /单科明细超时/);
  assert.equal(
    JSON.stringify(renewalDb.prepare('SELECT * FROM renewal_weekly_avg_week ORDER BY week_id').all()),
    before,
  );
  const empty = await syncWeeklyRisk(session, {
    now: new Date('2026-12-26T12:00:00+08:00'),
    fetcher: (async () => []) as never,
  });
  assert.equal(empty.status, 'empty');
  assert.match(empty.message, /周一 0 点更新/);
  assert.equal(
    JSON.stringify(renewalDb.prepare('SELECT * FROM renewal_weekly_avg_week ORDER BY week_id').all()),
    before,
  );
});

test('上上周同步失败不阻断最新周；单科明细为空按失败处理', async () => {
  clearFixtures();
  const priorFails = await syncWeeklyRisk(session, {
    now: saturday,
    fetcher: (async (s: BiSession, code: string, select: Record<string, unknown>) => {
      const week = String((select.week_id as string[] | undefined)?.[0] ?? '');
      if (code === WEEKLY_SUBJECT_SUMMARY && week.startsWith('2026121')) throw new Error('BI 繁忙');
      return fakeFetcher([])(s, code, select);
    }) as never,
  });
  assert.equal(priorFails.status, 'succeeded');
  assert.equal(priorFails.priorWeek?.status, 'failed');
  assert.match(priorFails.message, /BI 繁忙/);
  assert.equal((renewalDb.prepare('SELECT COUNT(*) n FROM renewal_weekly_avg_week').get() as { n: number }).n, 1);
  const emptySubject = await syncWeeklyRisk(session, {
    now: saturday,
    fetcher: (async (s: BiSession, code: string, select: Record<string, unknown>) => {
      if (code === WEEKLY_SUBJECT_DETAIL) return [];
      return fakeFetcher([])(s, code, select);
    }) as never,
  });
  assert.equal(emptySubject.status, 'failed');
  assert.match(emptySubject.message, /周均明细为空/);
});

test('按学生 ID 取差集：保留旧学生口径，缺下周快照时不把分母误报为无排课', async () => {
  clearFixtures();
  await syncWeeklyRisk(session, { now: saturday, fetcher: fakeFetcher([]) as never });
  const reportId = newReport();
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, subject, plan_hours, course_num, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-14', '2026-12-20', 'S1', '甲', '数学', 2, 1, '2026-12-18T01:00:00Z');
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, subject, plan_hours, course_num, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-14', '2026-12-20', 'S2', '乙', '数学', 0, 0, '2026-12-18T01:00:00Z');
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, subject, plan_hours, course_num, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-14', '2026-12-20', 'S4', '丁', '数学', 1, 1, '2026-12-18T01:00:00Z');
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, subject, plan_hours, course_num, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-21', '2026-12-27', 'S3', '丙', '数学', 2, 1, '2026-12-18T01:00:00Z');

  const board = getWeeklyRisk('2026-12-19');
  assert.equal(board.status, 'ready');
  assert.equal(board.week?.weekName, '2026-12 第2周');
  assert.equal(board.denominatorStudents, 2);
  assert.equal(board.plannedStudents, 2);
  assert.equal(board.scheduledStudents, 1);
  assert.deepEqual(
    board.riskStudents.map((s) => s.studentId),
    ['S2'],
  );
  const risk = board.riskStudents[0];
  assert.equal(risk.statusFlag, '结课');
  assert.deepEqual(risk.sources, ['student', 'subject']);
  assert.deepEqual(risk.productTypes, ['1对1']);
  assert.deepEqual(risk.subjects, ['英语']);
  assert.deepEqual(risk.teachers, []);
  assert.deepEqual(board.byManager, [
    { manager: '学管B', denominatorStudents: 1, riskCount: 1 },
    { manager: '学管A', denominatorStudents: 1, riskCount: 0 },
  ]);
  // A 单科视角：S2 英语本周/下周都没排；S1 数学本周有排，不能算未排。
  assert.deepEqual(
    board.subjectPlan.unplanned.rows.map((row) => row.studentId + row.subject),
    ['S2英语'],
  );
  assert.equal(board.subjectPlan.unplanned.denominatorPairs, 2);
  // B：S4 数学本周有排、上周单科明细没有；S3 数学只排在下周，不算本周新增。
  assert.deepEqual(
    board.subjectPlan.unlisted.rows.map((row) => row.studentId + row.subject + ':' + row.reason),
    ['S4数学:student'],
  );

  // 下周的周均明细尚未同步：绝不能拿这张过期名单继续当本周行动清单。
  const waiting = getWeeklyRisk('2026-12-26');
  assert.equal(waiting.status, 'waiting');
  assert.match(waiting.reason ?? '', /还没有上周/);
  assert.equal(waiting.riskStudents.length, 0);
  // 只有本周、缺下周时不能出 A/B 名单。
  renewalDb.prepare("DELETE FROM renewal_plan_course WHERE week_start = '2026-12-21'").run();
  const noNext = getWeeklyRisk('2026-12-19');
  assert.equal(noNext.status, 'waiting');
  assert.match(noNext.reason ?? '', /排课快照还没有同步/);
  assert.equal(noNext.subjectPlan.unplanned.rows.length, 0);
  // 没有本周排课快照时（只有相邻周）不能把所有分母误报为无排课。
  renewalDb.prepare("DELETE FROM renewal_plan_course WHERE week_start = '2026-12-14'").run();
  const noPlan = getWeeklyRisk('2026-12-19');
  assert.equal(noPlan.status, 'waiting');
  assert.equal(noPlan.subjectPlan.unplanned.rows.length, 0);
});

test('A 上周科次本周下周均未排：按学生×科目，不误伤仅排下周；余额标明来源与未分配合同', () => {
  clearFixtures();
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学', teacher: '张老师' },
    { studentId: 'S1', studentName: '甲', subject: '英语' },
    { studentId: 'S2', studentName: '乙', subject: '物理', manager: '学管B', teacher: '李老师', status: '结课' },
    { studentId: 'S3', studentName: '丙', subject: '化学' },
    { studentId: 'S4', studentName: '丁', subject: '语文' },
    { studentId: 'S5', studentName: '戊', subject: '数学' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-12-14', 'S1', '数学', 2, 1);
  seedPlan(reportId, '2026-12-14', 'S1', '物理', 1, 1);
  seedPlan(reportId, '2026-12-14', 'S2', '数学', 0, 1); // 只有课次数也算已排
  seedPlan(reportId, '2026-12-14', 'S6', '数学', 1, 1, { studentName: '己' });
  seedPlan(reportId, '2026-12-14', 'S6', '数学', 1.5, 2, { studentName: '己' }); // 同科次两行合并 → 2.5h / 3 课次
  seedPlan(reportId, '2026-12-14', 'S5', '数学', 0, 0); // 零课时零课次不算排课
  seedPlan(reportId, '2026-12-21', 'S1', '英语', 1, 1); // 只排了下一周，不是两周都没排
  seedPlan(reportId, '2026-12-21', 'S6', '英语', 1, 1, { studentName: '己' });
  const balance = renewalDb.prepare(
    'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?)',
  );
  balance.run(reportId, '2026-12-18', 'S2', '数学', '在读', 5);
  balance.run(reportId, '2026-12-18', 'S2', '物理', '在读', 6);
  balance.run(reportId, '2026-12-18', 'S1', '化学', '在读', 2);
  balance.run(reportId, '2026-12-18', 'S4', '语文', '待开课', 3);
  renewalDb
    .prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, rest_quantity) VALUES (?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-18', 'S2', 15);
  renewalDb
    .prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, rest_quantity) VALUES (?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-18', 'S3', 10);

  const board = getWeeklyRisk('2026-12-19');
  const a = board.subjectPlan.unplanned;
  assert.equal(board.week?.subjectAvgCount, null);
  assert.deepEqual(
    a.rows.map((row) => row.studentId + row.subject),
    ['S3化学', 'S4语文', 'S5数学', 'S2物理'],
  );
  assert.equal(a.pairCount, 4);
  assert.equal(a.studentCount, 4);
  assert.equal(a.denominatorPairs, 6);
  assert.equal(a.denominatorStudents, 5);
  const byKey = new Map(a.rows.map((row) => [row.studentId + row.subject, row]));
  const s2 = byKey.get('S2物理')!;
  assert.equal(s2.grade, '初二');
  assert.equal(s2.manager, '学管B');
  assert.equal(s2.statusFlag, '结课');
  assert.deepEqual(s2.teachers, ['李老师']);
  assert.equal(s2.remainingHours, 6);
  assert.equal(s2.studentRemainingHours, 15);
  assert.equal(s2.studentRemainingSource, 'register');
  assert.equal(s2.unallocatedHours, 4);
  assert.equal(s2.pendingContractHours, 0);
  assert.equal(s2.hasUnallocatedContract, true);
  const s3 = byKey.get('S3化学')!;
  assert.equal(s3.remainingHours, null);
  assert.equal(s3.studentRemainingSource, 'register');
  assert.equal(s3.unallocatedHours, 10);
  assert.equal(s3.hasUnallocatedContract, true);
  const s4 = byKey.get('S4语文')!;
  assert.equal(s4.remainingHours, 3);
  assert.equal(s4.studentRemainingHours, 3);
  assert.equal(s4.studentRemainingSource, 'subject-sum');
  assert.equal(s4.unallocatedHours, null);
  assert.equal(s4.pendingContractHours, 3);
  assert.equal(s4.hasUnallocatedContract, true);
  const s5 = byKey.get('S5数学')!;
  assert.equal(s5.remainingHours, null);
  assert.equal(s5.studentRemainingSource, 'none');
  assert.equal(s5.hasUnallocatedContract, false);

  const b = board.subjectPlan.unlisted;
  assert.equal(b.scheduledPairs, 4);
  assert.deepEqual(
    b.rows.map((row) => row.studentId + row.subject + ':' + row.reason),
    ['S6数学:student', 'S1物理:subject', 'S2数学:subject'],
  );
  const s6 = b.rows.find((row) => row.studentId === 'S6')!;
  assert.equal(s6.studentName, '己');
  assert.equal(s6.planHours, 2.5);
  assert.equal(s6.courseNum, 3);
  assert.equal(b.pairCount, 3);
});

test('A 的最近排课周取自预排课程明细；科组按科目归并；D 与 C 同批交集科次但平均达标', () => {
  clearFixtures();
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
  ]);
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-11-30', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-12-07', 'S1', '数学', 0.5, 1);
  seedPlan(reportId, '2026-11-30', 'S2', '英语', 3, 2);
  seedPlan(reportId, '2026-12-07', 'S2', '英语', 4, 2);
  // 让 A/B 所需的本周 + 下周快照成立（S9 不参与比较）。
  seedPlan(reportId, '2026-12-14', 'S9', '数学', 1, 1);
  seedPlan(reportId, '2026-12-21', 'S9', '数学', 1, 1);

  const board = getWeeklyRisk('2026-12-19');
  const a = board.subjectPlan.unplanned.rows.find((row) => row.studentId === 'S1')!;
  assert.equal(a.subject, '数学');
  assert.equal(a.group, '数学组', '科目名归并到科组，供按科组筛选');
  // 本周（12-14）与下周（12-21）都没有 S1 数学的排课，最近一次有排课的是 12-07 那一周。
  assert.equal(a.lastPlanWeekStart, '2026-12-07');
  assert.equal(a.lastPlanWeekEnd, '2026-12-13');
  assert.equal(a.lastPlanHours, 0.5);
  assert.equal(a.lastPlanCourseNum, 1);

  const c = board.subjectPlan.lowAverage;
  assert.deepEqual(
    c.rows.map((row) => [row.studentId, row.subject, row.group]),
    [['S1', '数学', '数学组']],
  );
  assert.equal(c.zeroBothWeeks, 0);
  const d = board.subjectPlan.healthy;
  assert.equal(d?.status, 'ready');
  assert.deepEqual(
    d?.rows.map((row) => [row.studentId, row.subject, row.group, row.twoWeekAvg]),
    [['S2', '英语', '文科组', 3.5]],
  );
  assert.equal(d?.threshold, 2);
});

test('单科周均日期：上次预排取周表/日表里最晚的具体排课日，B 也有上次已结算与余额状态', () => {
  clearFixtures();
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
  ]);
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S3', studentName: '丙', subject: '化学' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-11-30', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-12-07', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-12-14', 'S1', '数学', 2, 1);
  seedPlan(reportId, '2026-12-14', 'S2', '英语', 2, 1);
  seedPlan(reportId, '2026-12-14', 'S9', '数学', 1, 1);
  seedPlan(reportId, '2026-12-21', 'S1', '数学', 2, 1);
  seedPlan(reportId, '2026-12-21', 'S2', '英语', 1, 1);
  seedPlan(reportId, '2026-12-21', 'S9', '数学', 1, 1);
  seedPlan(reportId, '2026-12-07', 'S3', '化学', 1, 1);
  // A 的 S3 化学：周表排课日 12-08，日表 12-10 更晚 → 取 12-10。
  renewalDb
    .prepare(
      "UPDATE renewal_plan_course SET plan_date = '2026-12-08' WHERE report_id = ? AND student_id = 'S3' AND subject = '化学'",
    )
    .run(reportId);
  renewalDb
    .prepare(
      "INSERT INTO renewal_plan_day (report_id, plan_date, student_id, student_name, subject, plan_hours, course_num) VALUES (?, '2026-12-10', 'S3', '丙', '化学', 1, 1)",
    )
    .run(reportId);
  // B 的 S2 英语：本周排课行有具体排课日，计划学年状态与余额快照状态同时返回。
  renewalDb
    .prepare(
      "UPDATE renewal_plan_course SET plan_date = '2026-12-17', student_status = '在读' WHERE report_id = ? AND student_id = 'S2' AND subject = '英语' AND week_start = '2026-12-14'",
    )
    .run(reportId);
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-18', 'S2', '英语', '停课', 3);
  const lesson = renewalDb.prepare(
    "INSERT INTO renewal_lesson_session (report_id, lesson_date, student_id, subject, actual_hours, status) VALUES (?, ?, ?, ?, ?, '已结算')",
  );
  lesson.run(reportId, '2026-12-04', 'S3', '化学', 1);
  lesson.run(reportId, '2026-12-05', 'S3', '化学', 1);
  lesson.run(reportId, '2026-12-06', 'S2', '英语', 1);

  const board = getWeeklyRisk('2026-12-19');
  const a = board.subjectPlan.unplanned.rows.find((row) => row.studentId === 'S3')!;
  assert.equal(a.subject, '化学');
  assert.equal(a.lastPlanDate, '2026-12-10');
  assert.equal(a.lastSettledDate, '2026-12-05');
  const b = board.subjectPlan.unlisted.rows.find((row) => row.studentId === 'S2' && row.subject === '英语')!;
  assert.equal(b.lastPlanDate, '2026-12-17');
  assert.equal(b.lastSettledDate, '2026-12-06');
  assert.equal(b.statusFlag, '在读');
  assert.deepEqual(b.balanceStatuses, ['停课']);
});

test('上次已结算日期取逐节考勤最新快照的已扣费记录，没有旧课次表也能显示', () => {
  clearFixtures();
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
  ]);
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-12-14', 'S3', '物理', 1, 1);
  seedPlan(reportId, '2026-12-21', 'S3', '物理', 1, 1);
  // 不存在 renewal_lesson_session 已结算行，只有逐节考勤的已扣费记录。
  const attendance = renewalDb.prepare(
    'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, duration_hours, student_id, subject, charged, paid_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
  );
  attendance.run(
    '2026-12',
    '2026-12-18',
    '2026-12-18T10:00:00.000Z',
    '2026-12-10',
    1,
    'S1',
    '数学',
    '2026-12-10 10:00:00',
  );
  attendance.run(
    '2026-12',
    '2026-12-18',
    '2026-12-18T10:00:00.000Z',
    '2026-12-11',
    1,
    'S3',
    '物理',
    '2026-12-11 10:00:00',
  );

  const board = getWeeklyRisk('2026-12-19');
  assert.equal(board.status, 'ready');
  const a = board.subjectPlan.unplanned.rows.find((row) => row.studentId === 'S1' && row.subject === '数学')!;
  assert.equal(a.lastSettledDate, '2026-12-10');
  const b = board.subjectPlan.unlisted.rows.find((row) => row.studentId === 'S3' && row.subject === '物理')!;
  assert.equal(b.lastSettledDate, '2026-12-11');
});
test('排课窗口入库保留窗口内的具体排课日，越界或空日期不冒充上次预排', () => {
  clearFixtures();
  const reportId = newReport();
  const base: BiPlanRow = {
    planDate: null,
    studentId: 'S1',
    studentName: '甲',
    grade: '初二',
    manager: '学管A',
    teacher: '张老师',
    subject: '数学',
    productType: '1对1',
    studentStatus: '在读',
    chargeStatus: null,
    periodName: null,
    courseNum: 1,
    planHours: 2,
    sourceRow: 1,
  };
  writeWindow(reportId, { key: 'this', start: '2026-12-14', end: '2026-12-20' }, [
    { ...base, planDate: '2026-12-16', studentId: 'S1' },
    { ...base, planDate: '2026-12-21', studentId: 'S2' },
    { ...base, planDate: null, studentId: 'S3' },
    { ...base, planDate: '2026-12-13', studentId: 'S4' },
  ]);
  const rows = renewalDb
    .prepare('SELECT student_id, plan_date FROM renewal_plan_course WHERE report_id = ? ORDER BY id')
    .all(reportId) as Array<{ student_id: string; plan_date: string | null }>;
  assert.deepEqual(rows, [
    { student_id: 'S1', plan_date: '2026-12-16' },
    { student_id: 'S2', plan_date: null },
    { student_id: 'S3', plan_date: null },
    { student_id: 'S4', plan_date: null },
  ]);
});

test('同一学生上周排数学和英语、本周只排数学：未排名单只显示英语科次', () => {
  clearFixtures();
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S1', studentName: '甲', subject: '英语' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-12-14', 'S1', '数学', 2, 1);
  seedPlan(reportId, '2026-12-21', 'S1', '数学', 2, 1);
  const board = getWeeklyRisk('2026-12-19');
  assert.deepEqual(
    board.subjectPlan.unplanned.rows.map((row) => row.studentId + ':' + row.subject),
    ['S1:英语'],
  );
  assert.equal(board.subjectPlan.unlisted.rows.length, 0);
});

test('C 连续两周单科明细都在且两周计划小时严格低于 2h；双周快照缺失只让 C 等待', () => {
  clearFixtures();
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
    { studentId: 'S3', studentName: '丙', subject: '化学' },
    { studentId: 'S5', studentName: '戊', subject: '数学' },
  ]);
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
    { studentId: 'S3', studentName: '丙', subject: '化学' },
    { studentId: 'S4', studentName: '丁', subject: '物理' },
  ]);
  const reportId = newReport();
  // 连续两周：S1 1h + 1.5h → 1.25 入选；S2 2h + 0h → 刚好到阈值不入选；S3 两周都是 0 → 归 A，不进 C。
  seedPlan(reportId, '2026-11-30', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-11-30', 'S2', '英语', 2, 1);
  seedPlan(reportId, '2026-12-07', 'S1', '数学', 1.5, 1);
  seedPlan(reportId, '2026-12-07', 'S2', '英语', 0, 0);
  // 让 A/B 视图的本周+下周快照成立。
  seedPlan(reportId, '2026-12-14', 'S9', '数学', 1, 1);
  seedPlan(reportId, '2026-12-21', 'S9', '数学', 1, 1);
  renewalDb
    .prepare(
      'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_id, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-18', 'S1', '数学', '在读', 5);

  const board = getWeeklyRisk('2026-12-19');
  const c = board.subjectPlan.lowAverage;
  assert.equal(c.status, 'ready');
  assert.equal(c.threshold, 2);
  assert.equal(c.previousWeek?.weekStart, '2026-11-30');
  assert.equal(c.lastWeek?.weekStart, '2026-12-07');
  assert.deepEqual(
    c.rows.map((row) => [row.studentId, row.beforeWeekHours, row.lastWeekHours, row.twoWeekAvg]),
    [['S1', 1, 1.5, 1.25]],
  );
  assert.equal(c.zeroBothWeeks, 1, '两周都是 0 的 S3 化学只计数，不重复出现在 C');
  assert.ok(
    board.subjectPlan.unplanned.rows.some((row) => row.studentId === 'S3' && row.subject === '化学'),
    '两周都是 0 的科次在 A 名单里能找到，不在 C 重复',
  );
  assert.deepEqual(
    c.snapshots.map((row) => row.weekStart),
    ['2026-11-30', '2026-12-07'],
  );
  assert.equal(c.rows.find((row) => row.studentId === 'S1')?.remainingHours, 5);

  renewalDb.prepare('DELETE FROM renewal_weekly_avg_week WHERE week_id = 2026121').run();
  const missing = getWeeklyRisk('2026-12-19');
  assert.equal(missing.status, 'ready');
  assert.equal(missing.subjectPlan.lowAverage.status, 'waiting');
  assert.match(missing.subjectPlan.lowAverage.reason ?? '', /上上周/);
  assert.equal(missing.subjectPlan.lowAverage.rows.length, 0);
});

test('排课多科合计行：拆分科目算已排，但小时/课次不摊到单科，C 不据合计行判低周均', () => {
  clearFixtures();
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S1', studentName: '甲', subject: '英语' },
    { studentId: 'S2', studentName: '乙', subject: '物理' },
  ]);
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S1', studentName: '甲', subject: '英语' },
    { studentId: 'S2', studentName: '乙', subject: '物理' },
  ]);
  const reportId = newReport();
  // 上上周正常单科计划：S1 数学 1h、S1 英语 0.5h、S2 物理未排；若上周仍是单科小计划都会落入 C。
  seedPlan(reportId, '2026-11-30', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-11-30', 'S1', '英语', 0.5, 1);
  // 上周这两行是多科合计：不能把合计 6h/4h 摊给所列单科，也不能当作单科 0h 判低周均。
  seedPlan(reportId, '2026-12-07', 'S1', '数学,英语', 6, 3);
  seedPlan(reportId, '2026-12-07', 'S2', '物理,化学', 4, 2);
  // 本周是「数学,英语」多科合计行：两科都算本周已排，但 6h/3 课次是合计，不是各科 6h。
  seedPlan(reportId, '2026-12-14', 'S1', '数学,英语', 6, 3);
  // S2 物理 本周也是多科合计行（含物理但另有未在单科分母的数学）→ 物理算已排；数学进 B 并标多科合计。
  seedPlan(reportId, '2026-12-14', 'S2', '数学,物理', 4, 2);
  // 下周有正常单科计划，保证 A/B 的本周+下周快照齐全。
  seedPlan(reportId, '2026-12-21', 'S1', '数学', 2, 1);
  seedPlan(reportId, '2026-12-21', 'S2', '物理', 2, 1);

  const board = getWeeklyRisk('2026-12-19');
  assert.equal(board.status, 'ready');
  const p = board.subjectPlan;
  assert.equal(p.unplanned.pairCount, 0, '多科合计行列出的科目都应命中为本周已排');
  assert.deepEqual(p.unlisted.rows.map((row) => row.studentId + row.subject).sort(), ['S2数学']);
  const math = p.unlisted.rows[0];
  assert.equal(math.hasMultiSubjectPlan, true);
  assert.equal(math.planHours, 0, '多科合计行小时不能算作单科排课小时');
  assert.equal(math.courseNum, 0, 'S2 数学没有单科排课行，课次也不应从合计行摊入');
  assert.equal(math.multiSubjectPlanHours, 4);
  assert.equal(math.multiSubjectCourseNum, 2);

  assert.equal(p.lowAverage.status, 'ready');
  assert.equal(p.lowAverage.rows.length, 0);
  assert.equal(p.lowAverage.multiSubjectUnknown, 3, 'S1数学/S1英语/S2物理 上周只命中多科合计行，不判定低周均');
});

function seedAttendance(
  statMonth: string,
  snapshotDt: string,
  courseDate: string,
  studentId: string,
  subject: string,
  durationHours: number | null,
  charged = 1,
): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, duration_hours, student_id, subject, charged) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(statMonth, snapshotDt, snapshotDt + 'T10:00:00.000Z', courseDate, durationHours, studentId, subject, charged);
}

test('C 两周逐节考勤完整时按已扣费实际小时判定：能拆开多科合计行，阈值用实际小时而不是排课计划', () => {
  clearFixtures();
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S1', studentName: '甲', subject: '英语' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
    { studentId: 'S3', studentName: '丙', subject: '物理' },
    { studentId: 'S4', studentName: '丁', subject: '化学' },
  ]);
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S1', studentName: '甲', subject: '英语' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
    { studentId: 'S3', studentName: '丙', subject: '物理' },
    { studentId: 'S4', studentName: '丁', subject: '化学' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-11-30', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-11-30', 'S2', '英语', 2, 1);
  seedPlan(reportId, '2026-12-07', 'S1', '数学,英语', 6, 3);
  seedPlan(reportId, '2026-12-07', 'S2', '英语', 2, 1);
  seedPlan(reportId, '2026-12-07', 'S3', '物理', 0, 0);
  seedPlan(reportId, '2026-12-07', 'S4', '化学', 0, 0);
  seedPlan(reportId, '2026-12-14', 'S9', '数学', 1, 1);
  seedPlan(reportId, '2026-12-21', 'S9', '数学', 1, 1);
  // 上上周跨 11/12 月：11 月分区与 12 月分区的快照都晚于各自覆盖末日。
  seedAttendance('2026-11', '2026-12-07', '2026-11-30', 'S1', '数学', 0.5);
  seedAttendance('2026-11', '2026-12-07', '2026-11-30', 'S2', '英语', 0.5);
  seedAttendance('2026-11', '2026-12-07', '2026-11-30', 'S3', '物理', 2);
  seedAttendance('2026-12', '2026-12-21', '2026-12-01', 'S1', '英语', 0.5);
  seedAttendance('2026-12', '2026-12-21', '2026-12-07', 'S1', '数学', 1);
  seedAttendance('2026-12', '2026-12-21', '2026-12-07', 'S1', '英语', 3);
  seedAttendance('2026-12', '2026-12-21', '2026-12-07', 'S2', '英语', 1.25);
  seedAttendance('2026-12', '2026-12-21', '2026-12-07', 'S3', '物理', 0.5);
  renewalDb
    .prepare(
      'INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, duration_hours, student_id, subject, charged) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('2026-12', '2026-12-21', '2026-12-21T10:00:00.000Z', '2026-12-08', 1, 'S3', '物理', 0);
  const board = getWeeklyRisk('2026-12-19');
  const c = board.subjectPlan.lowAverage;
  assert.equal(c.status, 'ready');
  assert.equal(c.hoursSource, 'actual_charged');
  assert.equal(c.multiSubjectUnknown, 0, '有逐节实际小时后不再因多科合计排课行漏判');
  assert.deepEqual(c.attendanceSnapshots, [
    { weekStart: '2026-11-30', snapshotDate: '2026-12-21' },
    { weekStart: '2026-12-07', snapshotDate: '2026-12-21' },
  ]);
  assert.deepEqual(c.snapshots, []);
  // 两周都是 0h 的 S4 化学不再进 C（已在 A 名单里），只计数，避免同一科次重复出现。
  assert.equal(c.zeroBothWeeks, 1);
  assert.deepEqual(
    c.rows.map((row) => [
      row.studentId,
      row.subject,
      row.beforeWeekHours,
      row.lastWeekHours,
      row.twoWeekAvg,
      row.hoursSource,
    ]),
    [
      ['S1', '数学', 0.5, 1, 0.75, 'actual_charged'],
      ['S2', '英语', 0.5, 1.25, 0.88, 'actual_charged'],
    ],
  );
});

test('C 考勤只覆盖一周、缺时长或快照未晚于覆盖末日时回退排课计划口径，不把不完整考勤当 0h', () => {
  clearFixtures();
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
  ]);
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-11-30', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-12-07', 'S1', '数学', 1, 1);
  seedPlan(reportId, '2026-11-30', 'S2', '英语', 4, 2);
  seedPlan(reportId, '2026-12-07', 'S2', '英语', 4, 2);
  seedPlan(reportId, '2026-12-14', 'S9', '数学', 1, 1);
  seedPlan(reportId, '2026-12-21', 'S9', '数学', 1, 1);
  // 只有上周有考勤 → 回退两周计划口径。
  seedAttendance('2026-12', '2026-12-21', '2026-12-07', 'S1', '数学', 0.5);
  let c = getWeeklyRisk('2026-12-19').subjectPlan.lowAverage;
  assert.equal(c.status, 'ready');
  assert.equal(c.hoursSource, 'plan');
  assert.deepEqual(c.attendanceSnapshots, []);
  assert.deepEqual(
    c.rows.map((row) => [row.studentId, row.beforeWeekHours, row.lastWeekHours, row.hoursSource]),
    [['S1', 1, 1, 'plan']],
  );
  // 补齐上上周，但已扣费行缺时长 → 仍回退，不把 null 当时长 0。
  renewalDb
    .prepare(
      `INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, duration_hours, student_id, subject, charged) VALUES (1, '2026-11', '2026-12-07', '2026-12-07T10:00:00.000Z', '2026-11-30', NULL, 'S1', '数学', 1)`,
    )
    .run();
  seedAttendance('2026-12', '2026-12-21', '2026-12-01', 'S1', '数学', 0.5);
  c = getWeeklyRisk('2026-12-19').subjectPlan.lowAverage;
  assert.equal(c.hoursSource, 'plan');
  // 时长补齐，但 11 月快照日期与覆盖末日相同（要求严格晚于）→ 仍回退。
  renewalDb
    .prepare(
      "UPDATE renewal_personal_attendance SET duration_hours = 0.5, snapshot_dt = '2026-11-30' WHERE stat_month = '2026-11'",
    )
    .run();
  c = getWeeklyRisk('2026-12-19').subjectPlan.lowAverage;
  assert.equal(c.hoursSource, 'plan');
  assert.deepEqual(
    c.rows.map((row) => [row.studentId, row.beforeWeekHours, row.lastWeekHours]),
    [['S1', 1, 1]],
  );
});
test('缺最新周时返回可回看的历史周；按回看锚点能复原上一期名单，且不再把自己列为历史', () => {
  clearFixtures();
  seedSubjectWeek(2026122, '2026-12 第2周', '2026-12-07', '2026-12-13', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
    { studentId: 'S2', studentName: '乙', subject: '英语' },
    { studentId: 'S3', studentName: '丙', subject: '物理' },
  ]);
  seedSubjectWeek(2026121, '2026-12 第1周', '2026-11-30', '2026-12-06', [
    { studentId: 'S1', studentName: '甲', subject: '数学' },
  ]);
  const reportId = newReport();
  seedPlan(reportId, '2026-12-14', 'S1', '数学', 1.5, 1);
  seedPlan(reportId, '2026-12-21', 'S2', '英语', 2, 1);

  // 2026-12-21 这一期的周均（截至 12-20）还没同步：本周名单 waiting，但上一期可回看。
  const current = getWeeklyRisk('2026-12-22');
  assert.equal(current.status, 'waiting');
  assert.equal(current.archiveWeeks[0].weekId, 2026122);
  assert.equal(current.archiveWeeks[0].viewAnchor, '2026-12-14');
  assert.equal(current.archiveWeeks[1].weekId, 2026121);
  assert.equal(current.archiveWeeks[1].viewAnchor, '2026-12-07');

  const archived = getWeeklyRisk(current.archiveWeeks[0].viewAnchor);
  assert.equal(archived.status, 'ready');
  assert.equal(archived.week?.weekId, 2026122);
  assert.equal(archived.thisWeek.start, '2026-12-14');
  assert.equal(archived.thisWeek.end, '2026-12-20');
  assert.deepEqual(
    archived.subjectPlan.unplanned.rows.map((row) => row.studentId + row.subject),
    ['S3物理'],
  );
  // 已经回看到 12-14 这一期时，12-07~13 的基线就是本期，不再列为历史选项；更早的 2026121 仍可回看。
  assert.deepEqual(
    archived.archiveWeeks.map((item) => item.weekId),
    [2026121],
  );
});
