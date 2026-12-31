import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  getBiOverview,
  getDepositOverview,
  getRenewedWithoutSubjectRecord,
  getSubjectRenewal,
  withSubjectCampus,
} from '../renewal/analytics.js';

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
function addStudent(reportId: number, studentId: string, renewed: number, grade = '初二', manager = '李学管'): void {
  renewalDb
    .prepare(
      `
    INSERT INTO student_funnel (
      report_id, manager_name, student_id, student_name, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, source_row
    ) VALUES (?, ?, ?, ?, ?, '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, 1)
  `,
    )
    .run(reportId, manager, studentId, '学生' + studentId, grade, renewed);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_detail (
      report_id, student_id, student_name, manager, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row
    ) VALUES (?, ?, ?, ?, ?, '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, NULL, 1)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, manager, grade, renewed);
}

function addSubject(
  reportId: number,
  studentId: string,
  subject: string,
  renewed: number | null,
  sourceRow: number,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_subject_detail (
      report_id, student_id, student_name, teacher, teacher_no, manager, grade,
      subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
      course_product, subject_renewed, renew_product, renew_hours, source_row
    ) VALUES (?, ?, ?, '张老师', 'T1', '李学管', '初二', '数学组', ?, 10, '0-12', '在读', '1对1', ?, '未知', 0, ?)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, subject, renewed, sourceRow);
}

/** 指定老师插一条科次：老师榜要按老师分组，默认张老师不够用 */
function addSubjectBy(
  reportId: number,
  teacher: string,
  teacherNo: string | null,
  studentId: string,
  subject: string,
  renewed: number | null,
  sourceRow: number,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_subject_detail (
      report_id, student_id, student_name, teacher, teacher_no, manager, grade,
      subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
      course_product, subject_renewed, renew_product, renew_hours, source_row
    ) VALUES (?, ?, ?, ?, ?, '李学管', '初二', '数学组', ?, 10, '0-12', '在读', '1对1', ?, '未知', 5, ?)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, teacher, teacherNo, subject, renewed, sourceRow);
}

function addCoupon(
  reportId: number,
  row: { studentId: string; payStatus: string; amount?: number; sourceRow: number },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_deposit_coupon (
      report_id, employee, amount, created_at, use_status, pay_status, student_id, student_name, grade, intended_grade, source_row
    ) VALUES (?, '王员工', ?, '2026-11-01', '正常', ?, ?, '学生甲', '初二', '初二', ?)
  `,
    )
    .run(reportId, row.amount ?? 500, row.payStatus, row.studentId, row.sourceRow);
}

/** BI 续生名册与实际带生量；金额不从这里来（旧的 Excel manager_perf 已退役）。 */
function addManager(
  reportId: number,
  row: { manager: string; cashflow: number; task: number; renewed: number; tutored: number; sourceRow: number },
): void {
  void row.cashflow;
  renewalDb
    .prepare(
      'INSERT OR REPLACE INTO renewal_manager_target (report_id, user_id, manager_name, target_amount) VALUES (?, 1, ?, ?)',
    )
    .run(reportId, row.manager, row.task);
  // 续科率中的学管师是名册主来源；名单外但出现在续生明细的人不能自动混进学管档。
  renewalDb
    .prepare(
      `INSERT INTO renewal_subject_detail
    (report_id, student_id, student_name, manager, subject, subject_renewed, source_row)
    VALUES (?, ?, '带生0', ?, '数学', 0, 1)`,
    )
    .run(reportId, 'roster-subject-' + row.manager, row.manager);
  for (let i = 0; i < Math.max(1, row.tutored); i += 1) {
    renewalDb
      .prepare(
        `INSERT INTO renewal_student_detail
      (report_id, student_id, student_name, manager, grade, renewed, source_row)
      VALUES (?, ?, ?, ?, '初二', ?, 1)`,
      )
      .run(reportId, `roster-${row.manager}-${i}`, '带生' + i, row.manager, i < row.renewed ? 1 : 0);
  }
}

/** BOSS 同步后的合同级业绩快照（个人业绩粘贴表已退役）。 */
function addActualPerf(
  reportId: number,
  row: {
    person: string;
    amount: number;
    sourceRow: number;
    student?: string;
    grade?: string;
    product?: string;
    contractType?: string;
    refund?: number;
  },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_live_perf (
      report_id, uploaded_by, person, contract_type, student, grade, product_type,
      new_amount, renew_amount, refund_amount, total_amount, source_row
    ) VALUES (?, 1, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `,
    )
    .run(
      reportId,
      row.person,
      row.contractType ?? '续费合同',
      row.student ?? '学生甲',
      row.grade ?? '初二',
      row.product ?? '一对一',
      row.amount,
      row.refund ?? 0,
      row.amount,
      row.sourceRow,
    );
}

test('现金流完成率按未扣退费口径：退费不冲减完成率（gross 做分子）', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addManager(id, { manager: '郑淼林(X49763)', cashflow: 52500, task: 100000, renewed: 2, tutored: 10, sourceRow: 2 });
  // 同一笔续费有退费：total = 52500（BOSS 已扣退费），refund = 7500 → gross = 60000
  addActualPerf(id, {
    person: '郑淼林(X49763)',
    student: '学生甲',
    amount: 52500,
    refund: 7500,
    sourceRow: 2,
    product: '一对一',
  });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.cashflow.total, 52500, 'cash 仍是扣退费后的净额');
  assert.equal(bi.cashflow.gross, 60000, 'gross = cash + refund');
  assert.equal(bi.cashflow.refund, 7500);
  // 完成率用 gross：60000 / 100000 = 60%，而不是 52500 / 100000 = 52.5%
  assert.equal(Math.round((bi.cashflow.completion ?? 0) * 100) / 100, 60);
  const first = bi.cashflow.byManager.find((row) => row.manager === '郑淼林(X49763)');
  assert.ok(first);
  assert.equal(Math.round((first.completion ?? 0) * 100) / 100, 60);
});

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

test('续生榜名册只认续科率里的学管师，学生明细里的非学管混不进来', () => {
  const id = freshReport();
  // 学管名册来自续科率明细的「学管师」列
  addStudent(id, 'S1', 1);
  addSubject(id, 'S1', '数学', 1, 2);
  // 学生明细里出现的外部顾问：能进 byManager 的原始聚合，但不进 managerRoster
  addStudent(id, 'S2', 0, '初二', '外区顾问');

  const bi = getBiOverview(id, 1);
  assert.deepEqual(bi.funnel.managerRoster, ['李学管']);
  assert.ok(
    bi.funnel.byManager.some((row) => row.key === '外区顾问'),
    '原始聚合保留全量人员',
  );
  assert.ok(!bi.funnel.managerRoster.includes('外区顾问'));
});

test('旧批次没解析定金券时，从同月同中心的新批次补券，不跨月也不跨中心', () => {
  const oldReport = freshReport();
  renewalDb
    .prepare(
      "UPDATE renewal_report SET stat_month = '2026-12', center_name = '小榄龙山学习中心', status = 'committed' WHERE id = ?",
    )
    .run(oldReport);
  const donor = freshReport();
  renewalDb
    .prepare(
      "UPDATE renewal_report SET stat_month = '2026-12', center_name = '小榄龙山学习中心', status = 'committed' WHERE id = ?",
    )
    .run(donor);
  addCoupon(donor, { studentId: 'S1', payStatus: '已支付', sourceRow: 2 });
  addCoupon(donor, { studentId: 'S2', payStatus: '未支付', sourceRow: 3 });
  // 另一个中心的同月批次：不能当 donor
  const otherCenter = freshReport();
  renewalDb
    .prepare(
      "UPDATE renewal_report SET stat_month = '2026-12', center_name = '别的学习中心', status = 'committed' WHERE id = ?",
    )
    .run(otherCenter);
  addCoupon(otherCenter, { studentId: 'S3', payStatus: '已支付', sourceRow: 2 });

  const deposit = getDepositOverview(oldReport);
  assert.equal(deposit.fallbackFromReportId, donor);
  assert.equal(deposit.totalCoupons, 2, '只补同月同中心，不把别的中心券算进来');
  assert.equal(deposit.paid.count, 1);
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

test('老师个人续科率：绿不计分子、未知计入分母、样本不足的排后面', () => {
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
  // 王老师：1 绿（本科没续、整生续）1 未知 → 分母是 2 条，0%
  addSubjectBy(id, '王老师', 'T3', 'S1', '数学', 0, 8);
  addStudent(id, 'S2', 0);
  addSubjectBy(id, '王老师', 'T3', 'S2', '数学', null, 9);
  // 赵老师：1 紫 + 1 未知 → 续科率 = 1 / 2 = 50%，未知不再从分母里剔掉
  addSubjectBy(id, '赵老师', 'T4', 'S1', '物理', 1, 10);
  addSubjectBy(id, '赵老师', 'T4', 'S2', '物理', null, 11);

  const bi = getBiOverview(id, 1);
  const rows = bi.subject.byTeacher;
  assert.equal(rows.length, 4, '一个老师一行');
  // 学生口径：续科率 = 系统续科学生数 ÷ 去重学生数，样本数量不作弱化。
  // 张老师 1 个学生（S1 有科续）→ 100%；李老师 1 个学生（S1 有科续）→ 100%；同率按学生数、再按名字排。
  assert.equal(rows[0].studentRate, 100, '学生口径 100% 排第一（不看样本 ≥ 5）');
  assert.equal(rows[0].teacher, '李老师', '同 100% 按名字 zh 排序：李 < 张');
  const zhang = rows.find((row) => row.teacher === '张老师');
  assert.ok(zhang);
  assert.equal(zhang.courses, 5);
  assert.equal(zhang.purple, 4);
  assert.equal(zhang.rate, 80);
  assert.equal(zhang.students, 1, '5 科次都在同一个学生 S1 名下，去重 1 人');
  assert.equal(zhang.renewedStudents, 1);
  assert.equal(zhang.studentRate, 100, '学生口径 = 1/1 = 100%，不受科次样本影响');
  assert.equal(zhang.teacherNo, 'T1');
  const wang = rows.find((row) => row.teacher === '王老师');
  assert.ok(wang);
  assert.equal(wang.green, 1, '绿色单列，不能算成老师续科成功');
  assert.equal(wang.purple, 0);
  assert.equal(wang.unknown, 1);
  assert.equal(wang.rate, 0, '未知计入分母：0 / 2');
  const zhao = rows.find((row) => row.teacher === '赵老师');
  assert.ok(zhao);
  assert.equal(zhao.rate, 50, '1 紫 + 1 未知：1 / 2 = 50%');
  // 老师榜和科目榜不能互相加总核对：合并后一个科次只有一种颜色（任一产品行续了就算紫），
  // 老师榜按产品行各自判定（同一科次 1对1 续了、1对多 没续，就一个老师紫一个老师绿）。
  // 还成立的关系只有科次：一位老师带一个科次计 1，合带的两位老师各计 1。
  // 赵老师的物理与张老师、王老师与张老师各合带一条，所以 sum(courses) = 总科次 + 2。
  // 抹平这条差额等于把合带的老师删掉一个。
  const sum = (key: 'courses' | 'purple' | 'green' | 'none' | 'unknown') =>
    rows.reduce((acc, row) => acc + row[key], 0);
  assert.equal(sum('courses'), bi.subject.courses + 2, '合带科次两位老师各计一次');
  assert.equal(sum('unknown'), bi.subject.unknown);
  assert.equal(
    sum('none') + sum('unknown') + sum('green') + sum('purple'),
    sum('courses'),
    '老师行每一条都得落进某一档',
  );
});

test('续科率校区汇总按当前账号当前月的逐节考勤匹配，最新快照优先且缺失归未识别校区', () => {
  const id = freshReport();
  renewalDb.prepare("UPDATE renewal_report SET stat_month = '2026-11' WHERE id = ?").run(id);
  addStudent(id, 'S1', 1);
  addStudent(id, 'S2', 0);
  addStudent(id, 'S3', 0);
  addSubject(id, 'S1', '数学', 1, 1);
  addSubject(id, 'S1', '英语', 0, 2);
  addSubject(id, 'S2', '数学', null, 3);
  addSubject(id, 'S2', '物理', 0, 4);
  addSubject(id, 'S3', '化学', 0, 5);

  const addAttendance = (
    ownerId: number,
    month: string,
    snapshot: string,
    courseDate: string,
    studentId: string,
    subject: string,
    campus: string,
  ) => {
    renewalDb
      .prepare(
        `
      INSERT INTO renewal_personal_attendance
        (owner_id, stat_month, snapshot_dt, fetched_at, course_date, duration_hours, student_id, subject, campus)
      VALUES (?, ?, ?, '2026-11-30T00:00:00.000Z', ?, 1, ?, ?, ?)
    `,
      )
      .run(ownerId, month, snapshot, courseDate, studentId, subject, campus);
  };
  // 同一科次两条快照：旧快照西城、新快照东城，取新快照
  addAttendance(1, '2026-11', '2026-11-01', '2026-11-02', 'S1', '数学', '西城');
  addAttendance(1, '2026-11', '2026-11-30', '2026-11-20', 'S1', '数学', '东城');
  addAttendance(1, '2026-11', '2026-11-30', '2026-11-21', 'S2', '数学', '西城');
  // 其他账号、其他月份的同名学生不能串进当前账号的校区
  addAttendance(2, '2026-11', '2026-11-30', '2026-11-22', 'S2', '物理', '昌平');
  addAttendance(1, '2026-10', '2026-10-31', '2026-10-20', 'S3', '化学', '海淀');

  const bi = getBiOverview(id, 1);
  const byCampus = bi.subject.byCampus;
  const full = withSubjectCampus(getSubjectRenewal(id), 1, '2026-11');
  const east = byCampus.find((row) => row.campus === '东城');
  const west = byCampus.find((row) => row.campus === '西城');
  const unknown = byCampus.find((row) => row.campus === '未识别校区');
  assert.ok(east && west && unknown, '两个校区 + 未识别校区');
  assert.equal(east.rows, 2, 'S1 英语无同名科次，落到学生级东城归宿');
  assert.equal(east.purple, 1);
  assert.equal(east.green, 1);
  assert.equal(east.rate, 50);
  assert.equal(west.rows, 2);
  assert.equal(west.unknown, 1);
  assert.equal(west.none, 1);
  assert.equal(west.rate, 0);
  assert.equal(unknown.rows, 1, 'S3 当月无考勤，归未识别校区');
  assert.equal(
    byCampus.reduce((sum, row) => sum + row.rows, 0),
    full.rows.length,
  );
  assert.match(bi.subject.campusNote, /4 \/ 5/);
  assert.equal(full.rows.find((row) => row.studentId === 'S1' && row.subject === '数学')?.campus, '东城');
  assert.equal(full.rows.find((row) => row.studentId === 'S3')?.campus, null);
  assert.ok(
    byCampus.every((row) => row.campus !== '昌平'),
    '当前账号看不到其他账号的考勤校区',
  );

  const other = withSubjectCampus(getSubjectRenewal(id), 2, '2026-11');
  assert.ok(
    other.byCampus.some((row) => row.campus === '昌平'),
    'owner 2 看到自己的考勤校区',
  );
  assert.equal(
    other.rows.find((row) => row.studentId === 'S2' && row.subject === '物理')?.campus,
    '昌平',
    '同名学生按当前账号的考勤匹配',
  );
  assert.ok(
    other.byCampus.every((row) => row.campus !== '东城' && row.campus !== '西城'),
    'owner 2 看不到 owner 1 的校区',
  );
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

test('现金流按续费合同累加，同一学生的产品拆行只算一单', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addManager(id, { manager: '郑淼林(X49763)', cashflow: 52500, task: 100000, renewed: 2, tutored: 10, sourceRow: 2 });
  addManager(id, { manager: '林碧桃(X138492)', cashflow: 10000, task: 20000, renewed: 1, tutored: 5, sourceRow: 3 });
  // 郑淼林名下同一个学生一笔续费买了 1对1 + 小班 + 其他，业绩明细是 3 行
  addActualPerf(id, { person: '郑淼林(X49763)', student: '学生甲', amount: 30000, sourceRow: 2, product: '一对一' });
  addActualPerf(id, { person: '郑淼林(X49763)', student: '学生甲', amount: 20000, sourceRow: 3, product: '一对多' });
  addActualPerf(id, { person: '郑淼林(X49763)', student: '学生甲', amount: 2500, sourceRow: 4, product: '小班' });
  addActualPerf(id, { person: '林碧桃(X138492)', student: '学生乙', amount: 10000, sourceRow: 5 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.cashflow.total, 62500);
  assert.equal(bi.cashflow.task, 120000);
  assert.equal(Math.round((bi.cashflow.completion ?? 0) * 100) / 100, 52.08);
  assert.equal(bi.cashflow.contracts, 2, '4 行明细 · 2 份合同：同生同年级的多产品行合并');
  assert.equal(bi.cashflow.avgOrder, 31250, '单均按合同算，不按产品行算');
  assert.equal(bi.cashflow.perStudent, 4166.666666666667, '人均单产分母取带生数 15，不是学生明细行数');
  const first = bi.cashflow.byManager.find((row) => row.manager === '郑淼林(X49763)');
  assert.ok(first);
  assert.equal(first.contracts, 1);
  assert.equal(first.cashflow, 52500);
  assert.deepEqual(bi.cashflow.offRoster, { contracts: 0, amount: 0, persons: [] }, '名册内的人不算名册外');
});

test('同一学生换年级签第二单算两份合同', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addManager(id, { manager: '郑淼林(X49763)', cashflow: 30000, task: 40000, renewed: 1, tutored: 5, sourceRow: 2 });
  addActualPerf(id, { person: '郑淼林(X49763)', student: '学生甲', grade: '初二', amount: 10000, sourceRow: 2 });
  addActualPerf(id, { person: '郑淼林(X49763)', student: '学生甲', grade: '初三', amount: 20000, sourceRow: 3 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.cashflow.contracts, 2, '年级变了就是另一次签约，不能并成一单');
});

test('学管名册外的签单不进达成率，只在 offRoster 里说明', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addManager(id, { manager: '郑淼林(X49763)', cashflow: 30000, task: 40000, renewed: 1, tutored: 5, sourceRow: 2 });
  addActualPerf(id, { person: '郑淼林(X49763)', student: '学生甲', amount: 30000, sourceRow: 2 });
  // 包涵不是学管：签了 2 个学生，业绩明细里有、学管表里没有
  addActualPerf(id, { person: '包涵', student: '学生乙', amount: 6600, sourceRow: 3, product: '小班' });
  addActualPerf(id, { person: '包涵', student: '学生乙', amount: 200, sourceRow: 4, product: '其他' });
  addActualPerf(id, { person: '包涵', student: '学生丙', amount: 3000, sourceRow: 5 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.cashflow.contracts, 1, '合同数只数学管名册');
  assert.equal(bi.cashflow.total, 30000, '名册外的钱不进现金流');
  assert.equal(bi.cashflow.byManager.length, 1, '名册外的人不补成学管行');
  assert.deepEqual(bi.cashflow.offRoster, { contracts: 2, amount: 9800, persons: ['包涵'] });
  // 明细表加总必须等于卡片上的合同数
  const rowSum = bi.cashflow.byManager.reduce((acc, row) => acc + row.contracts, 0);
  assert.equal(rowSum, bi.cashflow.contracts, '学管明细加总 = KPI 合同数');
});

test('名册外说明段按金额从大到小列人，机构汇总行不算签单人', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addManager(id, { manager: '郑淼林(X49763)', cashflow: 30000, task: 40000, renewed: 1, tutored: 5, sourceRow: 2 });
  addActualPerf(id, { person: '郑淼林(X49763)', student: '学生甲', amount: 30000, sourceRow: 2 });
  addActualPerf(id, { person: '包涵', student: '学生乙', amount: 6600, sourceRow: 3, product: '小班' });
  addActualPerf(id, { person: '朱丽燕', student: '学生丙', amount: 35630, sourceRow: 4 });
  // 汇总行：业绩人员写的是学习中心，不是人
  addActualPerf(id, { person: '小榄龙山学习中心', student: '', amount: 1000, sourceRow: 5 });

  const bi = getBiOverview(id, 1);
  assert.deepEqual(bi.cashflow.offRoster?.persons, ['朱丽燕', '包涵'], '按金额排序，机构行剔掉');
  assert.equal(bi.cashflow.offRoster?.amount, 43230, '钱照算，只是不把它当签单人列出来');
});

test('个性化现金流只算 1对1 + 1对多，班课与其他不并进来', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addManager(id, { manager: '郑淼林(X49763)', cashflow: 56100, task: 100000, renewed: 2, tutored: 10, sourceRow: 2 });
  // BOSS 快照：1对1 30000 + 1对多 20000 + 小班 5000 + 其他 1000，现金合计 56000。
  addActualPerf(id, { person: '郑淼林(X49763)', amount: 30000, product: '一对一', sourceRow: 2 });
  addActualPerf(id, { person: '郑淼林(X49763)', amount: 20000, product: '一对多', sourceRow: 3 });
  addActualPerf(id, { person: '郑淼林(X49763)', amount: 5000, product: '小班', sourceRow: 4 });
  addActualPerf(id, { person: '郑淼林(X49763)', amount: 1000, product: '其他', sourceRow: 5 });

  const bi = getBiOverview(id, 1);
  assert.equal(bi.cashflow.total, 56000);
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

test('老师续生率：一位老师带同一个学生三科只算一个人，样本薄的排榜尾，合带老师各计一人', () => {
  const id = freshReport();
  addStudent(id, 'S1', 1);
  addStudent(id, 'S2', 0);
  addStudent(id, 'S3', 1);
  addStudent(id, 'S4', 0);
  addStudent(id, 'S5', 0);
  addStudent(id, 'S6', 1);
  // 张老师：6 个学生（S1 报了三科，只算一个人），其中 S1 / S3 / S6 续费 → 50%
  addSubjectBy(id, '张老师', 'T1', 'S1', '数学', 1, 2);
  addSubjectBy(id, '张老师', 'T1', 'S1', '英语', 1, 3);
  addSubjectBy(id, '张老师', 'T1', 'S1', '物理', 1, 4);
  addSubjectBy(id, '张老师', 'T1', 'S2', '数学', 0, 5);
  addSubjectBy(id, '张老师', 'T1', 'S3', '数学', 1, 6);
  addSubjectBy(id, '张老师', 'T1', 'S4', '数学', 0, 7);
  addSubjectBy(id, '张老师', 'T1', 'S5', '数学', 0, 8);
  // 合带：明细里写成「张老师 / 赵老师」，两位老师都要各记 S6 一个人
  addSubjectBy(id, '张老师 / 赵老师', 'T1', 'S6', '数学', 1, 9);
  // 李老师：只有 2 个学生但都是「本科没续、整生续」→ 100%，样本薄必须排在张老师后面
  addSubjectBy(id, '李老师', 'T2', 'S1', '语文', 0, 10);
  addSubjectBy(id, '李老师', 'T2', 'S3', '历史', 0, 11);

  const rows = getBiOverview(id, 1).funnel.byTeacher;
  assert.equal(rows[0].teacher, '张老师', '样本 ≥ 5 人的老师排在样本薄的前面，哪怕率低');
  const zhang = rows[0];
  assert.equal(zhang.students, 6, '同一位老师带同一个学生三科，分母只加一个人');
  assert.equal(zhang.renewed, 3);
  assert.equal(zhang.courses, 8, '科次数照样按行数记，用来看样本厚薄');
  assert.equal(zhang.rate, 50);
  assert.equal(zhang.pending, 3);

  const li = rows.find((row) => row.teacher === '李老师')!;
  assert.equal(li.students, 2);
  assert.equal(li.renewed, 2, '本科没续但整生续费，续生率算续');
  assert.equal(li.rate, 100);

  const zhao = rows.find((row) => row.teacher === '赵老师')!;
  assert.equal(zhao.students, 1, '合带的科次拆给每位老师，各自记一个人');
  assert.equal(zhao.rate, 100);
  assert.ok(rows.indexOf(li) < rows.indexOf(zhao), '同为样本薄时按人数排：2 人的李老师在前');
});

test('年级 × 剩余课时按五档分桶，80 小时以上单独一档', () => {
  const id = freshReport();
  // 六档原始分段 → 五档：0-12 与 12-24 并成 0-24。
  // 分段列一律写 '0-12'：分桶必须按 remaining_hours 重算，不能被导出的旧标签带跑。
  const hours = [6, 20, 30, 50, 70, 90];
  hours.forEach((value, index) => {
    addStudent(id, 'S' + index, 1);
    renewalDb
      .prepare(
        `
      INSERT INTO renewal_subject_detail (
        report_id, student_id, student_name, teacher, teacher_no, manager, grade,
        subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
        course_product, subject_renewed, renew_product, renew_hours, source_row
      ) VALUES (?, ?, ?, '张老师', 'T1', '李学管', '初二', '数学组', '数学', ?, '0-12', '在读', '1对1', 1, '未知', 0, ?)
    `,
      )
      .run(id, 'S' + index, '学生S' + index, value, index + 2);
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

test('续生已续但续科率表没有记录：按学生×科目列出，老师取当前账号当月考勤，无余额学生也保留', () => {
  const id = freshReport();
  renewalDb.prepare("UPDATE renewal_report SET stat_month = '2026-11' WHERE id = ?").run(id);
  addStudent(id, 'MR1', 1);
  addStudent(id, 'MR2', 1);
  addStudent(id, 'MR3', 0);
  addStudent(id, 'MR4', 1);
  // S1 数学已在续科率表；S2 英语已录；S2 数学 / 物理 缺记录；S3 没有续生，不是候选
  addSubject(id, 'MR1', '数学', 1, 1);
  addSubject(id, 'MR2', '英语', 1, 2);
  addSubject(id, 'MR3', '数学', 0, 3);
  const balance = renewalDb.prepare(
    'INSERT INTO renewal_plan_balance (report_id, snapshot_dt, student_name, student_id, grade, manager, subject, subject_status, remaining_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  balance.run(id, '2026-11-20', '学生S1', 'MR1', '初二', '李学管', '数学', '在读', 9);
  balance.run(id, '2026-11-20', '学生S2', 'MR2', '初二', '李学管', '数学', '在读', 12);
  balance.run(id, '2026-11-20', '学生S2', 'MR2', '初二', '李学管', '英语', '在读', 8);
  balance.run(id, '2026-11-20', '学生S2', 'MR2', '初二', '李学管', '物理', '待开课', 5);
  // 旧快照的余额不应再列（S2 化学 只在旧快照）——只看最新快照
  balance.run(id, '2026-11-10', '学生S2', 'MR2', '初二', '李学管', '化学', '在读', 99);
  const attendance = renewalDb.prepare(
    "INSERT INTO renewal_personal_attendance (owner_id, stat_month, snapshot_dt, fetched_at, course_date, duration_hours, student_id, subject, teacher_name, teacher_no, campus) VALUES (?, ?, ?, '2026-11-20T00:00:00.000Z', ?, 1, ?, ?, ?, ?, ?)",
  );
  // owner 1 当月：S2 数学 王老师 / 东城
  attendance.run(1, '2026-11', '2026-11-20', '2026-11-18', 'MR2', '数学', '王老师', 'T2', '东城');
  // owner 2 的考勤更新、老师不同，不能串进 owner 1 的清单
  attendance.run(2, '2026-11', '2026-11-30', '2026-11-29', 'MR2', '数学', '外区老师', 'T9', '昌平');
  // owner 1 但上个月的考勤不参与本月匹配
  attendance.run(1, '2026-10', '2026-10-31', '2026-10-30', 'MR2', '数学', '上月老师', 'T8', '东城');

  const missing = getRenewedWithoutSubjectRecord(id, 1);
  assert.deepEqual(
    missing.map((row) => [row.studentId, row.subject, row.teacher, row.remainingHours]),
    [
      ['MR2', '数学', '王老师', 12],
      ['MR2', '物理', '', 5],
      ['MR4', '', '', null],
    ],
    '只列续生已续且未录的科目；S1 已录、S3 未续不出；无余额的 S4 也保留一行',
  );
  const math = missing.find((row) => row.studentId === 'MR2' && row.subject === '数学')!;
  assert.equal(math.teacherNo, 'T2');
  assert.equal(math.campus, '东城');
  assert.equal(math.subjectStatus, '在读');
  const physics = missing.find((row) => row.subject === '物理')!;
  assert.equal(physics.subjectStatus, '待开课');
  assert.equal(physics.campus, '东城', '同生无该科考勤时沿用该生当月的校区，老师仍留空');
  const other = getRenewedWithoutSubjectRecord(id, 2);
  assert.equal(other.find((row) => row.studentId === 'MR2' && row.subject === '数学')?.teacher, '外区老师');
  assert.equal(other.find((row) => row.studentId === 'MR2' && row.subject === '物理')?.campus, '昌平');
  assert.ok(
    other.every((row) => row.studentId !== 'MR1'),
    '一盘 S2 的考勤不会改写其他账号的补录判断',
  );
});

test('科组续科率与页面整体、老师榜同一个分母：未知科次也算科次', () => {
  const id = freshReport();
  addStudent(id, 'G1', 0);
  addStudent(id, 'G2', 0);
  addSubject(id, 'G1', '数学', 1, 1);
  addSubject(id, 'G2', '数学', null, 2);
  const bi = getBiOverview(id, 1);
  const math = bi.subject.byGroup.find((group) => group.group === '数学组')!;
  assert.equal(math.rows, 2);
  assert.equal(math.unknown, 1);
  assert.equal(math.rate, 50, '1 紫 ÷ 2 科次（含 1 未知）= 50%，不再只除已知的 1 科次');
  assert.equal(math.rate, (bi.subject.purple / bi.subject.courses) * 100);
});
