import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getBiOverview } from '../renewal/analytics.js';

/**
 * BI 大板一次拼四段（预存 → 续生 → 续科 → 现金流）。
 * 注意几张表的分工，测试要一起写，否则跨表对齐永远是 0：
 * - student_funnel         → getRateStudents / getBiOverview.funnel
 * - renewal_student_detail → getSubjectRenewal 里「该生是否续费」，绿标靠它
 * - renewal_subject_detail → 科次明细（紫 / 绿 / 未续）
 * - manager_perf           → 现金流、任务、带生数（人均单产分母）
 * - renewal_actual_perf    → 合同数（一人一行 = 一份合同）
 */

initRenewalDb();

let seq = 0;
function freshReport(): number {
  seq += 1;
  const r = renewalDb.prepare('INSERT INTO renewal_report (file_name) VALUES (?)').run('bi-' + seq);
  return Number(r.lastInsertRowid);
}

/** 同一份导出同时落两张学生表，模拟真实上传后的状态 */
function addStudent(reportId: number, studentId: string, renewed: number, grade = '初二'): void {
  renewalDb.prepare(`
    INSERT INTO student_funnel (
      report_id, manager_name, student_id, student_name, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, source_row
    ) VALUES (?, '李学管', ?, ?, ?, '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, 1)
  `).run(reportId, studentId, '学生' + studentId, grade, renewed);
  renewalDb.prepare(`
    INSERT INTO renewal_student_detail (
      report_id, student_id, student_name, manager, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row
    ) VALUES (?, ?, ?, '李学管', ?, '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, NULL, 1)
  `).run(reportId, studentId, '学生' + studentId, grade, renewed);
}

function addSubject(reportId: number, studentId: string, subject: string, renewed: number | null, sourceRow: number): void {
  renewalDb.prepare(`
    INSERT INTO renewal_subject_detail (
      report_id, student_id, student_name, teacher, teacher_no, manager, grade,
      subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
      course_product, subject_renewed, renew_product, renew_hours, source_row
    ) VALUES (?, ?, ?, '张老师', 'T1', '李学管', '初二', '数学组', ?, 10, '0-12', '在读', '1对1', ?, '未知', 0, ?)
  `).run(reportId, studentId, '学生' + studentId, subject, renewed, sourceRow);
}

/** 指定老师插一条科次：老师榜要按老师分组，默认张老师不够用 */
function addSubjectBy(reportId: number, teacher: string, teacherNo: string | null, studentId: string, subject: string, renewed: number | null, sourceRow: number): void {
  renewalDb.prepare(`
    INSERT INTO renewal_subject_detail (
      report_id, student_id, student_name, teacher, teacher_no, manager, grade,
      subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
      course_product, subject_renewed, renew_product, renew_hours, source_row
    ) VALUES (?, ?, ?, ?, ?, '李学管', '初二', '数学组', ?, 10, '0-12', '在读', '1对1', ?, '未知', 5, ?)
  `).run(reportId, studentId, '学生' + studentId, teacher, teacherNo, subject, renewed, sourceRow);
}

function addCoupon(reportId: number, row: { studentId: string; payStatus: string; amount?: number; sourceRow: number }): void {
  renewalDb.prepare(`
    INSERT INTO renewal_deposit_coupon (
      report_id, employee, amount, created_at, use_status, pay_status, student_id, student_name, grade, intended_grade, source_row
    ) VALUES (?, '王员工', ?, '2026-11-01', '正常', ?, ?, '学生甲', '初二', '初二', ?)
  `).run(reportId, row.amount ?? 500, row.payStatus, row.studentId, row.sourceRow);
}

function addManager(reportId: number, row: { manager: string; cashflow: number; task: number; renewed: number; tutored: number; sourceRow: number }): void {
  renewalDb.prepare(`
    INSERT INTO manager_perf (
      report_id, manager_name, renew_1v1, renew_1vN, renew_small, renew_other, renew_total,
      newsign_1v1, newsign_1vN, newsign_small, newsign_other, newsign_total,
      renewed_count, tutored_count, task_amount, cashflow_total, source_row
    ) VALUES (?, ?, ?, 0, 0, 0, ?, 0, 0, 0, 0, 0, ?, ?, ?, ?, ?)
  `).run(reportId, row.manager, row.cashflow, row.cashflow, row.renewed, row.tutored, row.task, row.cashflow, row.sourceRow);
}

function addActualPerf(reportId: number, row: { person: string; amount: number; sourceRow: number }): void {
  renewalDb.prepare(`
    INSERT INTO renewal_actual_perf (
      report_id, person, contract_type, student, contract_grade, product_type, new_amount, renew_amount, total_amount, source_row
    ) VALUES (?, ?, '续费合同', '学生甲', '初二', '一对一', 0, ?, ?, ?)
  `).run(reportId, row.person, row.amount, row.amount, row.sourceRow);
}

test('预存分期：已支付券覆盖的学生单独算一段，未支付券不进分母', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addStudent(id, 'S2', 0);
  addStudent(id, 'S3', 1);
  // S1 已支付且续费，S2 已支付没续，S3 只是未支付券（不算预存人群）
  addCoupon(id, { studentId: 'S1', payStatus: '已支付', sourceRow: 2 });
  addCoupon(id, { studentId: 'S2', payStatus: '已支付', sourceRow: 3 });
  addCoupon(id, { studentId: 'S3', payStatus: '未支付', sourceRow: 4 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.funnel.base, 3);
  assert.equal(bi.deposit.paidCount, 2);
  assert.equal(bi.deposit.matchedStudents, 2, '只有已支付券计入预存人群');
  assert.equal(bi.deposit.matchedRenewed, 1);
  assert.equal(bi.deposit.matchedRate, 50);
  // 未预存人群 = 全部学生 - 预存人群 = S3 一人
  assert.equal(bi.deposit.nonDepositBase, 1);
  assert.equal(bi.deposit.nonDepositRenewed, 1);
  assert.equal(bi.deposit.nonDepositRate, 100);
});

test('预存券的 student_id 多值字段按分隔符拆开逐个对齐', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addStudent(id, 'S2', 1);
  addCoupon(id, { studentId: 'S1,S2', payStatus: '已支付', sourceRow: 2 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.deposit.coupons, 1);
  assert.equal(bi.deposit.matchedStudents, 2);
  assert.equal(bi.deposit.matchedRenewed, 2);
  assert.equal(bi.deposit.matchedRate, 100);
});

test('续科紫 / 绿直接取染色的科次计数，不重算规则', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addSubject(id, 'S1', '数学', 1, 2);
  addSubject(id, 'S1', '英语', 0, 3);
  addStudent(id, 'S2', 0);
  addSubject(id, 'S2', '数学', 0, 4);

  const bi = getBiOverview(id, 1);
  assert.equal(bi.subject.courses, 3);
  assert.equal(bi.subject.students, 2);
  assert.equal(bi.subject.purple, 1);
  assert.equal(bi.subject.green, 1);
  assert.equal(bi.subject.none, 1);
  assert.equal(bi.subject.purpleStudents, 1);
  assert.equal(bi.subject.greenStudents, 0, '整生记紫：已紫的学生不再计绿');
});

test('老师个人续科率：绿不计分子、未知不进分母、样本不足的排后面', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  // 张老师：5 科次，4 紫 1 未续 → 80%
  addSubjectBy(id, '张老师', 'T1', 'S1', '数学', 1, 2);
  addSubjectBy(id, '张老师', 'T1', 'S1', '英语', 1, 3);
  addSubjectBy(id, '张老师', 'T1', 'S1', '物理', 1, 4);
  addSubjectBy(id, '张老师', 'T1', 'S1', '化学', 1, 5);
  addSubjectBy(id, '张老师', 'T1', 'S1', '语文', 0, 6);
  // 李老师：只有 1 科次但 100%，不能压在张老师上面
  addSubjectBy(id, '李老师', 'T2', 'S1', '历史', 1, 7);
  // 王老师：1 绿（本科没续、整生续）1 未知 → 分母只有绿那一条，0%
  addSubjectBy(id, '王老师', 'T3', 'S1', '数学', 0, 8);
  addStudent(id, 'S2', 0);
  addSubjectBy(id, '王老师', 'T3', 'S2', '数学', null, 9);

  const bi = getBiOverview(id, 1);
  const rows = bi.subject.byTeacher;
  assert.equal(rows.length, 3, '一个老师一行');
  assert.equal(rows[0].teacher, '张老师', '样本 ≥ 5 且率高的排第一，1 科次 100% 排后面');
  const zhang = rows.find((row) => row.teacher === '张老师');
  assert.ok(zhang);
  assert.equal(zhang.courses, 5);
  assert.equal(zhang.purple, 4);
  assert.equal(zhang.rate, 80);
  assert.equal(zhang.teacherNo, 'T1');
  const wang = rows.find((row) => row.teacher === '王老师');
  assert.ok(wang);
  assert.equal(wang.green, 1, '绿色单列，不能算成老师续科成功');
  assert.equal(wang.purple, 0);
  assert.equal(wang.unknown, 1);
  assert.equal(wang.rate, 0, '未知不进分母：0 / 1');
  // 老师榜和科目榜不能互相加总核对：合并后一个科次只有一种颜色（任一产品行续了就算紫），
  // 老师榜按产品行各自判定（同一科次 1对1 续了、1对多 没续，就一个老师紫一个老师绿）。
  // 还成立的关系只有科次：一位老师带一个科次计 1，合带的两位老师各计 1，
  // 于是 sum(courses) = 总科次 + 合带科次 = 7 + 1。抹平这条差额等于把合带的老师删掉一个。
  const sum = (key: 'courses' | 'purple' | 'green' | 'none' | 'unknown') => rows.reduce((acc, row) => acc + row[key], 0);
  assert.equal(sum('courses'), bi.subject.courses + 1, '合带科次两位老师各计一次');
  assert.equal(sum('unknown'), bi.subject.unknown);
  assert.equal(sum('none') + sum('unknown') + sum('green') + sum('purple'), sum('courses'), '老师行每一条都得落进某一档');
});

test('预存学生与非预存学生的续科率分开算', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addSubject(id, 'S1', '数学', 1, 2);
  addSubject(id, 'S1', '英语', 0, 3);
  addStudent(id, 'S2', 0);
  addSubject(id, 'S2', '数学', 0, 4);
  addCoupon(id, { studentId: 'S1', payStatus: '已支付', sourceRow: 2 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.subject.depositCourses, 2);
  assert.equal(bi.subject.depositRenewed, 1);
  assert.equal(bi.subject.depositRate, 50);
  assert.equal(bi.subject.otherCourses, 1);
  assert.equal(bi.subject.otherRenewed, 0);
  assert.equal(bi.subject.otherRate, 0);
});

test('现金流按续费合同累加，合同数一份一行', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addManager(id, { manager: '郑淼林(X49763)', cashflow: 50000, task: 100000, renewed: 2, tutored: 10, sourceRow: 2 });
  addManager(id, { manager: '林碧桃(X138492)', cashflow: 10000, task: 20000, renewed: 1, tutored: 5, sourceRow: 3 });
  addActualPerf(id, { person: '郑淼林(X49763)', amount: 30000, sourceRow: 2 });
  addActualPerf(id, { person: '郑淼林(X49763)', amount: 20000, sourceRow: 3 });
  addActualPerf(id, { person: '林碧桃(X138492)', amount: 10000, sourceRow: 4 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.cashflow.total, 60000);
  assert.equal(bi.cashflow.task, 120000);
  assert.equal(bi.cashflow.completion, 50);
  assert.equal(bi.cashflow.contracts, 3);
  assert.equal(bi.cashflow.avgOrder, 20000);
  assert.equal(bi.cashflow.perStudent, 4000, '人均单产分母取带生数 15，不是学生明细行数');
  const first = bi.cashflow.byManager.find((row) => row.manager === '郑淼林(X49763)');
  assert.ok(first);
  assert.equal(first.contracts, 2);
  assert.equal(first.cashflow, 50000);
});

test('个性化现金流只算 1对1 + 1对多，班课与其他不并进来', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  // 一行学管:1对1 30000 + 1对多 20000 + 小班 5000 + 其他 1000,现金合计 56100
  renewalDb.prepare(`
    INSERT INTO manager_perf (
      report_id, manager_name, renew_1v1, renew_1vN, renew_small, renew_other, renew_total,
      newsign_1v1, newsign_1vN, newsign_small, newsign_other, newsign_total,
      renewed_count, tutored_count, task_amount, cashflow_total, source_row
    ) VALUES (?, '郑淼林(X49763)', 30000, 20000, 5000, 1000, 56000, 0, 0, 0, 0, 0, 2, 10, 100000, 56100, 2)
  `).run(id);

  const bi = getBiOverview(id, 1);
  assert.equal(bi.cashflow.total, 56100);
  assert.equal(bi.cashflow.personalized, 50000, '个性化 = 1对1 + 1对多，不能用现金流合计代');
  assert.deepEqual(bi.cashflow.byProduct, [
    { product: '1 对 1', amount: 30000 },
    { product: '1 对多', amount: 20000 },
    { product: '班课', amount: 5000 },
    { product: '其他', amount: 1000 },
  ]);
});

test('没有任何数据时四段都返回 0 / null，不抛错', () => {
  const id = freshReport();
  const bi = getBiOverview(id, 1);
  assert.equal(bi.funnel.base, 0);
  assert.equal(bi.funnel.rate, null);
  assert.equal(bi.deposit.paidCount, 0);
  assert.equal(bi.deposit.matchedRate, null);
  assert.equal(bi.subject.courses, 0);
  assert.equal(bi.cashflow.total, 0);
  assert.equal(bi.cashflow.completion, null);
  assert.equal(bi.cashflow.perStudent, null);
});

test('年级 × 剩余课时按五档分桶，80 小时以上单独一档', () => {
  const id = freshReport();
  // 六档原始分段 → 五档：0-12 与 12-24 并成 0-24。
  // 分段列一律写 '0-12'：分桶必须按 remaining_hours 重算，不能被导出的旧标签带跑。
  const hours = [6, 20, 30, 50, 70, 90];
  hours.forEach((value, index) => {
    addStudent(id, 'S' + index, 1);
    renewalDb.prepare(`
      INSERT INTO renewal_subject_detail (
        report_id, student_id, student_name, teacher, teacher_no, manager, grade,
        subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
        course_product, subject_renewed, renew_product, renew_hours, source_row
      ) VALUES (?, ?, ?, '张老师', 'T1', '李学管', '初二', '数学组', '数学', ?, '0-12', '在读', '1对1', 1, '未知', 0, ?)
    `).run(id, 'S' + index, '学生S' + index, value, index + 2);
  });

  const heat = getBiOverview(id, 1).heatmap.subject;
  assert.deepEqual(heat.cols, ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上']);
  const baseOf = (col: string) => heat.cells.find((cell) => cell.row === '初二' && cell.col === col)?.base;
  assert.equal(baseOf('0-24 小时'), 2, '6h 与 20h 落在同一档');
  assert.equal(baseOf('24-40 小时'), 1);
  assert.equal(baseOf('40-60 小时'), 1);
  assert.equal(baseOf('60-80 小时'), 1);
  assert.equal(baseOf('80 小时以上'), 1, '90h 自己一档，不并进 60-80');
});
