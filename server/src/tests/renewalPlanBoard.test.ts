import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  addDays,
  getPlanBoard,
  hasPlanSnapshot,
  isoToday,
  planWindows,
  weekStartOf,
} from '../renewal/biPlan.js';

/**
 * 排课实时板：
 *  - 周历用自然周（周一起），上/本/下三窗首尾相接不重叠；
 *  - 断档 = 上周排了、本周一行都没有，按「剩余课时」分四类，因为「课时用尽」要谈续费、「有课时没排」只是排课问题；
 *  - 结课预警 = 本周还排着、但剩余课时撑不过两周；
 *  - 同步失败不能把上一版数据冲掉（先拉齐再落库）。
 */

initRenewalDb();

const PLAN_USER = 977;

function planReport(name = '排课测试.xlsx'): number {
  const inserted = renewalDb.prepare(`
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES (?, NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-06 10:00:00')
  `).run(name, PLAN_USER);
  return Number(inserted.lastInsertRowid);
}

function addPlan(reportId: number, weekStart: string, opts: {
  student: string; studentId: string; subject?: string; product?: string;
  hours?: number; courseNum?: number; manager?: string; grade?: string; status?: string;
}): void {
  renewalDb.prepare(`
    INSERT INTO renewal_plan_course
      (report_id, week_start, week_end, student_id, student_name, grade, manager, teacher,
       subject, product_type, student_status, charge_status, period_name, course_num, plan_hours,
       fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, '许迪麟', ?, ?, ?, '已收费', '晚间', ?, ?, '2026-12-07T10:00:00.000Z', 2)
  `).run(
    reportId, weekStart, addDays(weekStart, 6), opts.studentId, opts.student,
    opts.grade ?? '初二', opts.manager ?? '郑淼林', opts.subject ?? '数学',
    opts.product ?? '1对1', opts.status ?? '在读', opts.courseNum ?? 1, opts.hours ?? 2,
  );
}

function addLive(
  reportId: number, studentId: string, student: string, hours: number,
  opts: { sumMonth?: number; status?: string; subject?: string; kind?: 'current' | 'begin' } = {},
): void {
  renewalDb.prepare(`
    INSERT INTO renewal_plan_remaining
      (report_id, sum_month, student_id, student_name, subject, subject_status, course_product,
       remaining_hours, balance_kind, fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, '一对一', ?, ?, '2026-12-07T10:00:00.000Z', 2)
  `).run(
    reportId, opts.sumMonth ?? 202612, studentId, student, opts.subject ?? '数学',
    opts.status ?? '在读', hours, opts.kind ?? 'current',
  );
}

function addStock(reportId: number, studentId: string, student: string, hours: number, status = '在读'): void {
  renewalDb.prepare(`
    INSERT INTO renewal_subject_detail
      (report_id, student_id, student_name, manager, subject, remaining_hours, last_month_subject_status, source_row)
    VALUES (?, ?, ?, '郑淼林', '数学', ?, ?, 2)
  `).run(reportId, studentId, student, hours, status);
}

test('周历按自然周切三窗：周一为界，上/本/下首尾相接', () => {
  // 2026-12-09 是周三
  assert.equal(weekStartOf('2026-12-09'), '2026-12-07');
  assert.equal(weekStartOf('2026-12-07'), '2026-12-07', '周一归自己这周');
  assert.equal(weekStartOf('2026-12-13'), '2026-12-07', '周日归上一周的周一');

  const wins = planWindows('2026-12-09');
  assert.deepEqual(wins.map(w => w.key), ['last', 'this', 'next']);
  assert.deepEqual(wins[1], { key: 'this', start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(wins[0], { key: 'last', start: '2026-11-30', end: '2026-12-06' });
  assert.deepEqual(wins[2], { key: 'next', start: '2026-12-14', end: '2026-12-20' });
  assert.equal(addDays(wins[0].end, 1), wins[1].start, '上周结束的次日就是本周开始，不留空档');
});

test('没有同步过排课时 hasSnapshot=false，看板不编造 0 人 0 课时', () => {
  const reportId = planReport('排课-空.xlsx');
  assert.equal(hasPlanSnapshot(reportId), false);
  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.summary.students, 0);
  assert.equal(board.gap.length, 0);
  assert.equal(board.finish.length, 0);
  assert.equal(board.fetchedAt, null);
});

test('断档按剩余课时分桶：用尽→谈续费、不足→催排课、有课时未排→排课问题、查不到→课时未知', () => {
  const reportId = planReport('排课-断档.xlsx');
  const lastWeek = '2026-11-30';
  const thisWeek = '2026-12-07';
  // 上周排了 4 个学生，本周一个都没排
  addPlan(reportId, lastWeek, { student: '学生甲', studentId: 'A', hours: 4 });
  addPlan(reportId, lastWeek, { student: '学生乙', studentId: 'B', hours: 4 });
  addPlan(reportId, lastWeek, { student: '学生丙', studentId: 'C', hours: 2 });
  addPlan(reportId, lastWeek, { student: '学生丁', studentId: 'D', hours: 2 });
  // 上周排了、本周也排了的学生不算断档
  addPlan(reportId, lastWeek, { student: '学生戊', studentId: 'E', hours: 2 });
  addPlan(reportId, thisWeek, { student: '学生戊', studentId: 'E', hours: 2 });

  addStock(reportId, 'A', '学生甲', 0, '在读');      // 课时用尽
  addStock(reportId, 'B', '学生乙', 3, '在读');      // ≤ max(4, 上周 4h) → 不足
  addStock(reportId, 'C', '学生丙', 20, '在读');     // 有课时没排
  // D 没有在册记录 → 未知
  addStock(reportId, 'A', '学生甲', 10, '停课');     // 停课科次不计入剩余课时

  const board = getPlanBoard(reportId, '2026-12-09');
  const byId = new Map(board.gap.map(row => [row.studentId, row]));
  assert.equal(byId.has('E'), false, '本周也排了的不进断档');
  assert.equal(byId.get('A')!.bucket, 'exhausted', '停课的 10h 不能把学生甲救回来');
  assert.equal(byId.get('A')!.remainingHours, 0);
  assert.equal(byId.get('B')!.bucket, 'low');
  assert.equal(byId.get('C')!.bucket, 'idle');
  assert.equal(byId.get('D')!.bucket, 'unknown');
  assert.equal(byId.get('D')!.remainingHours, null);

  assert.deepEqual(board.counts, { exhausted: 1, low: 1, idle: 1, unknown: 1, total: 4 });
  assert.equal(board.gap[0].studentId, 'A', '剩余课时少的排前面，先处理快断的');
  assert.equal(board.gap[3].studentId, 'D', '课时未知垫底，不当成 0 插到最前');
});

test('结课预警只报剩余课时撑不过两周的学生，并预测本周上完还剩多少', () => {
  const reportId = planReport('排课-结课.xlsx');
  const thisWeek = '2026-12-07';
  addPlan(reportId, thisWeek, { student: '学生甲', studentId: 'A', hours: 4 });   // 剩余 4 → 本周上完归零
  addPlan(reportId, thisWeek, { student: '学生乙', studentId: 'B', hours: 4 });   // 剩余 6 ≤ 两周 8h → 两周内用完
  addPlan(reportId, thisWeek, { student: '学生丙', studentId: 'C', hours: 2 });   // 剩余 60 → 不预警
  addPlan(reportId, thisWeek, { student: '学生丁', studentId: 'D', hours: 2 });   // 无在册记录 → 不算

  addStock(reportId, 'A', '学生甲', 4);
  addStock(reportId, 'B', '学生乙', 6);
  addStock(reportId, 'C', '学生丙', 60);

  const board = getPlanBoard(reportId, '2026-12-09');
  const byId = new Map(board.finish.map(row => [row.studentId, row]));
  assert.equal(byId.get('A')!.bucket, 'runout');
  assert.equal(byId.get('A')!.afterHours, 0);
  assert.equal(byId.get('B')!.bucket, 'soon');
  assert.equal(byId.get('B')!.afterHours, 2);
  assert.equal(byId.has('C'), false, '课时充裕的不进预警');
  assert.equal(byId.has('D'), false, '课时未知不猜');
  assert.equal(board.finish.length, 2);
});

test('同一学生多科目多科次先合并再判断，产品按 1对1/1对多/其他 归并', () => {
  const reportId = planReport('排课-合并.xlsx');
  const thisWeek = '2026-12-07';
  addPlan(reportId, thisWeek, { student: '学生甲', studentId: 'A', subject: '数学', hours: 2, courseNum: 1 });
  addPlan(reportId, thisWeek, { student: '学生甲', studentId: 'A', subject: '英语', hours: 2, courseNum: 1, product: '1对多' });
  addPlan(reportId, thisWeek, { student: '学生乙', studentId: 'B', subject: '物理', hours: 1.5, product: '小班' });
  addStock(reportId, 'A', '学生甲', 5);   // 合并后 4h → 5 ≤ 4*2+0.5 进预警，且 5 > 4+0.5 → soon
  addStock(reportId, 'B', '学生乙', 40);

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.summary.students, 2, '学生甲两科只算 1 人');
  assert.equal(board.summary.courseNum, 3);
  assert.equal(board.summary.hours, 5.5);

  const products = new Map(board.summary.byProduct.map(item => [item.key, item]));
  assert.equal(products.get('1对1')!.hours, 2);
  assert.equal(products.get('1对多')!.hours, 2);
  assert.equal(products.get('其他')!.hours, 1.5, '小班归到其他');

  const subjects = new Map(board.summary.bySubject.map(item => [item.subject, item]));
  assert.equal(subjects.get('数学')!.students, 1);
  assert.equal(subjects.size, 3);

  const finishA = board.finish.find(row => row.studentId === 'A')!;
  assert.equal(finishA.hours, 4);
  assert.equal(finishA.bucket, 'soon');
  assert.deepEqual(finishA.subjects.sort(), ['数学', '英语'].sort());
});
test('剩余课时优先用 BI 本月实时，不让 Excel 的旧余额压住它', () => {
  const reportId = planReport('排课-BI课时.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 4 });
  addPlan(reportId, '2026-11-30', { student: '学生乙', studentId: 'B', hours: 2 });
  // Excel 说 A 已经用完、B 还有 20h，但那是导出那一刻的余额
  addStock(reportId, 'A', '学生甲', 0);
  addStock(reportId, 'B', '学生乙', 20);
  // BI 本月说 A 早就充回来了、B 反而快用完
  addLive(reportId, 'A', '学生甲', 30);
  addLive(reportId, 'B', '学生乙', 1);

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.source, 'bi');
  assert.equal(board.remaining.month, '2026-12');
  const byId = new Map(board.gap.map(row => [row.studentId, row]));
  assert.equal(byId.get('A')!.bucket, 'idle', 'BI 说 A 还有 30h，Excel 那个 0 不能把人算成课时用尽');
  assert.equal(byId.get('A')!.remainingHours, 30);
  assert.equal(byId.get('B')!.bucket, 'low');
  assert.equal(byId.get('B')!.remainingHours, 1);
});

test('BI 课时跨月残留时只认最新月份，两个月不能相加', () => {
  const reportId = planReport('排课-BI跨月.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });
  addLive(reportId, 'A', '学生甲', 10, { sumMonth: 202611 });
  addLive(reportId, 'A', '学生甲', 6, { sumMonth: 202612 });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.month, '2026-12');
  assert.equal(board.gap[0].remainingHours, 6, '拿 12 月的 6h，不是 10+6');
});

test('BI 课时的停课科次同样不计入余额', () => {
  const reportId = planReport('排课-BI停课.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });
  addLive(reportId, 'A', '学生甲', 8, { status: '停课' });
  addLive(reportId, 'A', '学生甲', 0, { status: '在读' });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.subjects, 1, '停课那行不进余额');
  assert.equal(board.gap[0].remainingHours, 0);
  assert.equal(board.gap[0].bucket, 'exhausted');
});

test('BI 一个科次都没有时退回 Excel，并在看板上标出来源', () => {
  const reportId = planReport('排课-回退.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });
  addStock(reportId, 'A', '学生甲', 30);

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.source, 'excel');
  assert.equal(board.remaining.month, null);
  assert.equal(board.gap[0].remainingHours, 30);
  assert.match(board.note, /Excel 导出的月初剩余/);
});

test('两边都没有课时记录时标 none，不把未知当成 0', () => {
  const reportId = planReport('排课-无课时.xlsx');
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 2 });

  const board = getPlanBoard(reportId, '2026-12-09');
  assert.equal(board.remaining.source, 'none');
  assert.equal(board.remaining.subjects, 0);
  assert.equal(board.gap[0].bucket, 'unknown');
  assert.match(board.note, /还没有课时数据/);
});
test('BI 只给月初余额时，减掉本月已过去那几周的排课才是今天剩多少', () => {
  const reportId = planReport('排课-月初折算.xlsx');
  // 上周 12-07~12-13 整周在 12 月内，已上完；本周 12-14~12-20
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 3 });
  addPlan(reportId, '2026-12-07', { student: '学生乙', studentId: 'B', hours: 4 });
  addPlan(reportId, '2026-12-14', { student: '学生甲', studentId: 'A', hours: 1 });
  // 月初余额 5h：A 上周已经上掉 3h，现在只剩 2h
  addLive(reportId, 'A', '学生甲', 5, { kind: 'begin' });
  // B 月初就是 4h，上周上完 4h → 现在是 0
  addLive(reportId, 'B', '学生乙', 4, { kind: 'begin' });

  const board = getPlanBoard(reportId, '2026-12-16');
  assert.equal(board.remaining.source, 'bi');
  assert.equal(board.remaining.estimated, true, '月初余额折算出来的要标成估算');
  const finishA = board.finish.find(row => row.studentId === 'A')!;
  assert.equal(finishA.remainingHours, 2, '5h 月初 - 上周 3h = 2h，不是 5h');
  assert.equal(finishA.afterHours, 1);
  const gapB = board.gap.find(row => row.studentId === 'B')!;
  assert.equal(gapB.remainingHours, 0);
  assert.equal(gapB.bucket, 'exhausted', '月初 4h 已上完，不能还算「有课时未排」');
  assert.match(board.note, /按本月已过去几周的排课折算/);
});

test('BI 直接给当前余额时不再折算，标记为实时', () => {
  const reportId = planReport('排课-当前余额.xlsx');
  addPlan(reportId, '2026-12-07', { student: '学生甲', studentId: 'A', hours: 4 });
  addPlan(reportId, '2026-12-14', { student: '学生甲', studentId: 'A', hours: 1 });
  addLive(reportId, 'A', '学生甲', 2, { kind: 'current' });

  const board = getPlanBoard(reportId, '2026-12-16');
  assert.equal(board.remaining.estimated, false);
  const finishA = board.finish.find(row => row.studentId === 'A')!;
  assert.equal(finishA.remainingHours, 2, '当前余额不该再减上周，否则重复扣');
  assert.equal(finishA.afterHours, 1);
});

test('跨月的周按落在本月的天数折算，不整周都算本月', () => {
  const reportId = planReport('排课-跨月折算.xlsx');
  // 11-30 那周 7 天里只有 12-01~12-06 六天属于 12 月
  addPlan(reportId, '2026-11-30', { student: '学生甲', studentId: 'A', hours: 7 });
  addLive(reportId, 'A', '学生甲', 20, { kind: 'begin' });

  const board = getPlanBoard(reportId, '2026-12-09');
  const gapA = board.gap.find(row => row.studentId === 'A')!;
  assert.ok(Math.abs((gapA.remainingHours ?? 0) - 14) < 0.01, '7h × 6/7 = 6h，20-6=14，实际 ' + gapA.remainingHours);
});
