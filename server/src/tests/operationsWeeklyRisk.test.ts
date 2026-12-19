import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import type { BiSession } from '../renewal/biClient.js';
import { getWeeklyRisk, previousSettledWeek, syncWeeklyRisk, WEEKLY_STUDENT_DETAIL, WEEKLY_STUDENT_SUMMARY, WEEKLY_SUBJECT_DETAIL, WEEKLY_SUBJECT_SUMMARY } from '../operations/weeklyRisk.js';

initRenewalDb();
const session: BiSession = { cookies: [], savedAt: '', orgId: 'ORG-WEEK' };
const saturday = new Date('2026-12-19T12:00:00+08:00');
const summaryStudent = [{ week_id: 2026122, week_name: '2026-12 第2周', week_duration: '20261207 ~ 20261213', total_student_count: 2 }];
const summarySubject = [{ week_id: 2026122, week_name: '2026-12 第2周', week_duration: '20261207 ~ 20261213', total_subject_count: 3 }];
const detailStudent = [
  { week_id: 2026122, student_id: 'S1', student_name: '甲', grade_name: '初二', product_type_name: '1对1', status_flag: '在读', study_manager_name: '学管A', study_manager_no: 'A1' },
  { week_id: 2026122, student_id: 'S1', student_name: '甲', grade_name: '初二', product_type_name: '1对多', status_flag: '在读', study_manager_name: '学管A', study_manager_no: 'A1' },
  { week_id: 2026122, student_id: 'S2', student_name: '乙', grade_name: '初三', product_type_name: '1对1', status_flag: '结课', study_manager_name: '学管B', study_manager_no: 'B1' },
];
const detailSubject = [
  { week_id: 2026122, student_id: 'S1', student_name: '甲', grade_name: '初二', subject_name: '数学', teacher_name: '张老师', product_type_name: '1对1', status_flag: '在读', study_manager_name: '学管A' },
  { week_id: 2026122, student_id: 'S2', student_name: '乙', grade_name: '初三', subject_name: '英语', teacher_name: '未知', product_type_name: '1对1', status_flag: '结课', study_manager_name: '学管B' },
];
function fakeFetcher(calls: Array<{ code: string; select: Record<string, unknown> }>, detail = detailStudent) {
  return async (_session: BiSession, code: string, select: Record<string, unknown>) => {
    calls.push({ code, select });
    if (code === WEEKLY_STUDENT_SUMMARY) return summaryStudent;
    if (code === WEEKLY_SUBJECT_SUMMARY) return summarySubject;
    if (code === WEEKLY_STUDENT_DETAIL) return detail;
    if (code === WEEKLY_SUBJECT_DETAIL) return detailSubject;
    throw new Error('unexpected ' + code);
  };
}

test('周号按周日所在的年月计算，北京时间周一 0 点后切到上一结算周', () => {
  assert.deepEqual(previousSettledWeek('2026-12-19'), { weekId: 2026122, weekStart: '2026-12-07', weekEnd: '2026-12-13' });
  assert.equal(previousSettledWeek('2026-12-20').weekId, 2026122);
  assert.deepEqual(previousSettledWeek('2026-12-21'), { weekId: 2026123, weekStart: '2026-12-14', weekEnd: '2026-12-20' });
  assert.deepEqual(previousSettledWeek('2027-01-04'), { weekId: 2027011, weekStart: '2026-12-28', weekEnd: '2027-01-03' });
});

test('同步两张周汇总+两张周明细，保留学生级与单科级，重复同步替换同一周', async () => {
  renewalDb.prepare('DELETE FROM renewal_weekly_avg_week').run();
  const calls: Array<{ code: string; select: Record<string, unknown> }> = [];
  const first = await syncWeeklyRisk(session, { now: saturday, fetcher: fakeFetcher(calls) as never });
  assert.equal(first.status, 'succeeded');
  assert.equal(first.weekId, 2026122);
  assert.equal(first.weekName, '2026-12 第2周');
  assert.equal(first.studentRows, 3);
  assert.equal(first.subjectRows, 2);
  assert.deepEqual(calls.map(c => c.code), [WEEKLY_STUDENT_SUMMARY, WEEKLY_SUBJECT_SUMMARY, WEEKLY_STUDENT_DETAIL, WEEKLY_SUBJECT_DETAIL]);
  for (const call of calls) {
    const select = call.select as { org_id?: string[]; week_id?: string[]; grade_id?: string[] };
    assert.equal(select.org_id?.[0], 'ORG-WEEK');
    assert.deepEqual(select.week_id, ['2026122$$2026122']);
    assert.equal(select.grade_id?.[0], 'GRADE_ALL_ID');
  }
  assert.equal('teacher_id' in calls[0].select, false);
  assert.deepEqual(calls[3].select.teacher_id, ['ALL_ID']);
  const stored = renewalDb.prepare('SELECT source, row_index, student_id, subject_name, teacher_name, payload FROM renewal_weekly_avg_row WHERE week_id = 2026122 ORDER BY source, row_index').all() as Array<{ source: string; student_id: string; subject_name: string; payload: string }>;
  assert.equal(stored.length, 5);
  assert.equal(stored[0].source, 'student');
  assert.equal(JSON.parse(stored[0].payload).product_type_name, '1对1');
  assert.equal(stored[3].source, 'subject');
  assert.equal(stored[3].subject_name, '数学');

  const second = await syncWeeklyRisk(session, { now: saturday, fetcher: fakeFetcher([], detailStudent.slice(0, 1)) as never });
  assert.equal(second.status, 'succeeded');
  assert.equal(second.studentRows, 1);
  assert.equal((renewalDb.prepare('SELECT COUNT(*) n FROM renewal_weekly_avg_row WHERE week_id = 2026122').get() as { n: number }).n, 3);
  assert.equal((renewalDb.prepare('SELECT student_rows FROM renewal_weekly_avg_week WHERE week_id = 2026122').get() as { student_rows: number }).student_rows, 1);
});

test('明细或汇总失败/尚未结算时保留已有周快照', async () => {
  renewalDb.prepare('DELETE FROM renewal_weekly_avg_week').run();
  await syncWeeklyRisk(session, { now: saturday, fetcher: fakeFetcher([]) as never });
  const before = JSON.stringify(renewalDb.prepare('SELECT * FROM renewal_weekly_avg_week').all());
  const failing = fakeFetcher([]);
  const failed = await syncWeeklyRisk(session, { now: saturday, fetcher: (async (s: BiSession, code: string, select: Record<string, unknown>) => {
    if (code === WEEKLY_SUBJECT_DETAIL) throw new Error('单科明细超时');
    return failing(s, code, select);
  }) as never });
  assert.equal(failed.status, 'failed');
  assert.match(failed.message, /单科明细超时/);
  assert.equal(JSON.stringify(renewalDb.prepare('SELECT * FROM renewal_weekly_avg_week').all()), before);
  const empty = await syncWeeklyRisk(session, { now: new Date('2026-12-26T12:00:00+08:00'), fetcher: (async () => []) as never });
  assert.equal(empty.status, 'empty');
  assert.match(empty.message, /周一 0 点更新/);
  assert.equal(JSON.stringify(renewalDb.prepare('SELECT * FROM renewal_weekly_avg_week').all()), before);
});

test('按学生 ID 取差集：两张分母合并去重，只认正课时排课，保留在读/结课与多产品', async () => {
  renewalDb.prepare('DELETE FROM renewal_weekly_avg_week').run();
  renewalDb.prepare('DELETE FROM renewal_plan_course').run();
  await syncWeeklyRisk(session, { now: saturday, fetcher: fakeFetcher([]) as never });
  const reportId = Number(renewalDb.prepare("INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES ('weekly.xlsx', 1, '2026-12', '中心A', 0, 0, 'committed', 521)").run().lastInsertRowid);
  const planInsert = renewalDb.prepare("INSERT INTO renewal_plan_course (report_id, week_start, week_end, student_id, student_name, plan_hours, course_num, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  planInsert.run(reportId, '2026-12-14', '2026-12-20', 'S1', '甲', 2, 1, '2026-12-18T01:00:00Z');
  planInsert.run(reportId, '2026-12-14', '2026-12-20', 'S2', '乙', 0, 0, '2026-12-18T01:00:00Z');
  planInsert.run(reportId, '2026-12-21', '2026-12-27', 'S3', '丙', 2, 1, '2026-12-18T01:00:00Z');

  const board = getWeeklyRisk('2026-12-19');
  assert.equal(board.status, 'ready');
  assert.equal(board.week?.weekName, '2026-12 第2周');
  assert.equal(board.denominatorStudents, 2);
  assert.equal(board.plannedStudents, 1);
  assert.equal(board.scheduledStudents, 1);
  assert.deepEqual(board.riskStudents.map(s => s.studentId), ['S2']);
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

  // 下周的周均明细尚未同步：绝不能拿这张过期名单继续当本周行动清单。
  const waiting = getWeeklyRisk('2026-12-26');
  assert.equal(waiting.status, 'waiting');
  assert.match(waiting.reason ?? '', /还没有上周/);
  assert.equal(waiting.riskStudents.length, 0);
  // 没有本周排课快照时（只有相邻周）不能把所有分母误报为无排课。
  renewalDb.prepare("DELETE FROM renewal_plan_course WHERE week_start = '2026-12-14'").run();
  renewalDb.prepare("DELETE FROM renewal_plan_course WHERE week_start = '2026-12-21'").run();
  const noPlan = getWeeklyRisk('2026-12-19');
  assert.equal(noPlan.status, 'waiting');
  assert.match(noPlan.reason ?? '', /排课快照还没有同步/);
  assert.equal(noPlan.riskStudents.length, 0);
});
