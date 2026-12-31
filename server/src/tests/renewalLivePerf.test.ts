import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getBiOverview } from '../renewal/analytics.js';
import { savePersonDepartments } from '../renewal/personDepartment.js';

/**
 * 业绩只认 BOSS 实时快照。名册、带生量、已续人数都从 BI 明细派生，任务额来自手工目标表。
 * 旧 Excel 的 manager_perf 不参与；名册外签单单列，不补进达成率。
 */

initRenewalDb();

const USER = 401;

function newReport(): number {
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note, uploaded_at)
    VALUES ('实时业绩测试.xlsx', NULL, 1, '2026-12', '小榄龙山学习中心', ?, 0, 0, 'committed', '', '2026-12-06 10:00:00')
  `,
    )
    .run(USER);
  return Number(inserted.lastInsertRowid);
}

function insertLive(
  reportId: number,
  person: string,
  opts: { renew?: number; fresh?: number; refund?: number; product?: string; type?: string; student?: string } = {},
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_live_perf
      (report_id, uploaded_by, stat_month, person, person_no, campus, sign_staff, organization, student, grade,
       contract_type, product_type, new_amount, renew_amount, refund_amount, live_income_amount, live_refund_amount,
       total_amount, bonus_type, source_row)
    VALUES (?, ?, '2026-12', ?, 'X1', '小榄龙山学习中心', '黄汉浜', '小榄龙山学习中心', ?, '初三',
       ?, ?, ?, ?, ?, 0, ?, ?, 'USER_USER', 2)
  `,
    )
    .run(
      reportId,
      USER,
      person,
      opts.student ?? '学生甲',
      opts.type ?? '续费合同',
      opts.product ?? '一对一',
      opts.fresh ?? 0,
      opts.renew ?? 0,
      opts.refund ?? 0,
      opts.refund ?? 0,
      (opts.fresh ?? 0) + (opts.renew ?? 0) - (opts.refund ?? 0),
    );
}

function insertManagerPerf(
  reportId: number,
  name: string,
  cashflow: number,
  task: number,
  renewed: number,
  tutored: number,
): void {
  // Excel 名册退役后，用 BI 续生新生与手工目标造数；cashflow 是旧夹具参数，刻意不写入任何表。
  void cashflow;
  renewalDb
    .prepare(
      'INSERT OR REPLACE INTO renewal_manager_target (report_id, user_id, manager_name, target_amount) VALUES (?, ?, ?, ?)',
    )
    .run(reportId, USER, name, task);
  // BI 续科率里的学管师才是名册依据，不能把续生明细里所有人自动当成学管。
  renewalDb
    .prepare(
      `INSERT INTO renewal_subject_detail
    (report_id, student_id, student_name, manager, subject, subject_renewed, source_row)
    VALUES (?, ?, '名册学生', ?, '数学', 0, 1)`,
    )
    .run(reportId, 'roster-' + name, name);
  for (let i = 0; i < Math.max(1, tutored); i += 1) {
    insertStudent(reportId, name + '-S' + i, name, i < renewed ? 1 : 0);
  }
}

test('有实时快照时，现金流、合同数、产品结构都取实时口径', () => {
  const reportId = newReport();
  // 学管名册来自 Excel 批次；实时快照只覆盖金额
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertManagerPerf(reportId, '李四', 0, 0, 0, 0);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '李四', { fresh: 500, product: '小班' });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.perfSource, 'live');
  assert.ok(cash.perfSyncedAt, '实时口径必须带同步时刻');
  assert.equal(cash.total, 1500);
  assert.equal(cash.contracts, 1, '只有续费金额 > 0 的行才算续费合同');
  assert.equal(cash.avgOrder, 1500);
  assert.equal(cash.byProduct.find((p) => p.product === '1 对 1')?.amount, 1000);
  assert.equal(cash.byProduct.find((p) => p.product === '班课')?.amount, 500);
  assert.deepEqual(cash.byManager.map((m) => m.manager).sort(), ['张三', '李四']);
  const li = cash.byManager.find((m) => m.manager === '李四');
  assert.equal(li?.task, 0, '李四在名册里但没有目标额');
  assert.equal(li?.cashflow, 500);
  assert.deepEqual(cash.offRoster, { contracts: 0, amount: 0, persons: [] });
});

test('实时快照里名册外的人只进 offRoster，不进达成率', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { renew: 300 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.total, 1000, '名册外的钱不进现金流');
  assert.equal(cash.contracts, 1);
  assert.deepEqual(
    cash.byManager.map((m) => m.manager),
    ['张三'],
    '非学管不补成学管行',
  );
  assert.deepEqual(
    cash.offRoster,
    { contracts: 1, amount: 300, persons: ['王五'] },
    '身份未明、不在续科名册的签单人单列',
  );
  const planning = cash.departments?.find((d) => d.name === '学习规划部');
  assert.equal(planning?.cashflow, 300, '非学管部门单独成档，钱不丢');
});

test('学生明细里的非学管不进现金流：学管档按名册算钱，钱去 offRoster', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 0, 2000, 10, 20);
  // 续科率（BI）学管师名单只有张三；续生明细里虽出现王五，但他不在学管名册。
  renewalDb
    .prepare(
      `INSERT INTO renewal_subject_detail
    (report_id, student_id, student_name, manager, subject, subject_renewed, source_row)
    VALUES (?, 'R1', '学生R1', '张三', '数学', 0, 1)`,
    )
    .run(reportId);
  insertStudent(reportId, 'S1', '王五', 1);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { renew: 300 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.total, 1000, '非学管不进学管现金流');
  assert.deepEqual(
    cash.byManager.map((m) => m.manager),
    ['张三'],
  );
  assert.equal(cash.byProduct.find((p) => p.product === '1 对 1')?.amount, 1000);
  assert.equal(cash.personalized, 1000, '个性化也只算名册内的人');
  assert.equal(cash.offRoster.amount, 300, '王五的钱在名册外单列，不丢');
  const dept = cash.departments?.find((d) => d.name === '学习管理部');
  assert.equal(dept?.cashflow, 1000, '部门芯片与学管总业绩同一把尺，不把名册外的钱重复算进来');
  assert.equal(dept?.persons, 1, '芯片上的人头也只数名册内');
});

test('部门档的合同数含新签，学管档只数续费合同', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { fresh: 800, type: '新签合同', product: '小班', student: '学生乙' });

  // 学管档：只认续费合同，新签不进考核
  const manager = getBiOverview(reportId, USER, { department: '学习管理部' }).cashflow;
  assert.equal(manager.contracts, 1, '学管档续费合同 1 份');
  // 部门芯片：规划部只有新签，不能显示 0 份
  assert.equal(manager.departments?.find((d) => d.name === '学习规划部')?.contracts, 1, '部门合同数含新签');
  assert.equal(manager.departments?.find((d) => d.name === '学习管理部')?.contracts, 1);
  // 全部档：新签 + 续费都数
  const all = getBiOverview(reportId, USER, { department: '全部' }).cashflow;
  assert.equal(all.contracts, 2);
  assert.equal(all.avgOrder, 900);
  const planning = getBiOverview(reportId, USER, { department: '学习规划部' }).cashflow;
  assert.equal(planning.contracts, 1, '规划部档按新签算合同');
  assert.equal(planning.avgOrder, 800);
});

test('实时覆盖金额但不覆盖任务额与带生量', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.total, 1000, '总额用实时');
  assert.equal(cash.task, 2000, '任务额仍来自 Excel');
  assert.equal(cash.completion, 50);
  assert.equal(cash.renewedStudents, 10);
  assert.equal(cash.tutored, 20);
  const zhang = cash.byManager.find((m) => m.manager === '张三');
  assert.equal(zhang?.cashflow, 1000, '个人金额也换实时');
  assert.equal(zhang?.task, 2000);
  assert.equal(zhang?.contracts, 1);
  assert.equal(zhang?.rate, 50);
  assert.equal(zhang?.perStudent, 50);
  assert.equal(cash.byManager.length, 1, '已存在的人不重复补行');
});

test('没有实时快照时不回退 Excel：业绩为空，手工目标和 BI 带生仍可见', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.perfSource, 'none');
  assert.equal(cash.perfSyncedAt, null);
  assert.equal(cash.total, 0);
  assert.equal(cash.contracts, 0);
  assert.equal(cash.completion, null);
  assert.equal(cash.task, 2000);
  const zhang = cash.byManager.find((m) => m.manager === '张三');
  assert.equal(zhang?.cashflow, 0);
  assert.equal(zhang?.completion, null);
  assert.equal(zhang?.tutored, 20);

  const all = getBiOverview(reportId, USER, { department: '全部' }).cashflow;
  assert.equal(all.total, 0, '全部档没有 BOSS 快照不拿 Excel 旧金额填数');
  assert.equal(all.task, 0, '全部档不显示学管目标');
  assert.deepEqual(all.byManager, []);
});

test('退役的 Excel 个人业绩与粘贴分配即使还留在库里，也不充当当前业绩', () => {
  const reportId = newReport();
  insertStudent(reportId, 'legacy-1', '张三', 1);
  renewalDb
    .prepare(
      `INSERT INTO renewal_actual_perf
    (report_id, person, contract_type, student, contract_grade, product_type, new_amount, renew_amount, total_amount, source_row)
    VALUES (?, '张三', '续费合同', '旧学生', '初二', '一对一', 0, 999, 999, 1)`,
    )
    .run(reportId);
  renewalDb
    .prepare(
      `INSERT INTO manager_perf
    (report_id, manager_name, renew_1v1, renew_1vN, renew_small, renew_other, renew_total,
     newsign_1v1, newsign_1vN, newsign_small, newsign_other, newsign_total, renewed_count, tutored_count, task_amount, cashflow_total, source_row)
    VALUES (?, '张三', 0, 0, 0, 0, 999, 0, 0, 0, 0, 0, 0, 0, 5000, 999, 1)`,
    )
    .run(reportId);
  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.perfSource, 'none');
  assert.equal(cash.total, 0);
  assert.equal(cash.contracts, 0);
  assert.equal(cash.task, 0);
  assert.equal(cash.completion, null);
  assert.equal(cash.byManager.find((m) => m.manager === '张三')?.cashflow, 0);
});

test('现金流拆成毛额与净额：退费单列，达成率按未扣退费毛额算', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000, refund: 200 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.total, 800, '学管业绩是扣退费后的净额');
  assert.equal(cash.gross, 1000, '现金流入不扣退费（新签 + 续费）');
  assert.equal(cash.refund, 200, '退费取正数');
  assert.equal(cash.refundRate, 20, '退费率 = 退费 ÷ 现金流入');
  assert.equal(cash.completion, 50, '达成率按未扣退费毛额算：1000/2000');

  const row = cash.byManager.find((m) => m.manager === '张三');
  assert.equal(row?.cashflow, 800);
  assert.equal(row?.gross, 1000);
  assert.equal(row?.refund, 200);
  assert.equal(row?.refundRate, 20);
});

test('实时快照按 report 隔离，别月的数据不会串进来', () => {
  const reportA = newReport();
  insertManagerPerf(reportA, '张三', 0, 2000, 10, 20);
  insertLive(reportA, '张三', { renew: 1000 });
  const reportB = newReport();

  assert.equal(getBiOverview(reportA, USER).cashflow.total, 1000);
  assert.equal(getBiOverview(reportB, USER).cashflow.total, 0);
  assert.equal(getBiOverview(reportB, USER).cashflow.perfSource, 'none');
});
function insertStudent(reportId: number, studentId: string, manager: string, renewed: number): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_detail (report_id, student_id, student_name, manager, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row)
    VALUES (?, ?, ?, ?, '初三', '2025-09-01', 300, 1, '个性化', '1对1', 1, 1, ?, NULL, 1)
  `,
    )
    .run(reportId, studentId, '学生' + studentId, manager, renewed);
}

test('整月没有 Excel 名册时，用 BI 学管兜底，现金流不再归零', () => {
  const reportId = newReport();
  // 只有 BI 续生明细，没有 manager_perf（Excel 已退役的月份）
  insertStudent(reportId, 'S1', '张三', 1);
  insertStudent(reportId, 'S2', '李四', 0);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { renew: 300 });

  const cash = getBiOverview(reportId, USER).cashflow;
  assert.equal(cash.perfSource, 'live');
  assert.equal(cash.total, 1000, '名册来自 BI 学管，张三的续费要进 KPI');
  assert.deepEqual(cash.byManager.map((m) => m.manager).sort(), ['张三', '李四']);
  assert.equal(cash.byManager.find((m) => m.manager === '张三')?.cashflow, 1000);
  assert.equal(cash.byManager.find((m) => m.manager === '李四')?.tutored, 1, '带生量来自 BI 续生明细');
  assert.equal(cash.departments?.find((d) => d.name === '学习规划部')?.cashflow, 300, '非学管签单进部门档，不算名册外');
});
test('部门筛选：学管看名册，规划部与全部只数业绩', () => {
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { renew: 300 });

  const legacy = getBiOverview(reportId, USER).cashflow;
  assert.equal(legacy.department, '学习管理部', '不传 department 的老调用仍按学管口径');
  const manager = getBiOverview(reportId, USER, { department: '学习管理部' }).cashflow;
  assert.equal(manager.department, '学习管理部');
  assert.equal(manager.total, 1000, '学管档只算名册内的钱');
  assert.equal(manager.task, 2000);
  assert.equal(manager.completion, 50);
  assert.deepEqual(
    manager.byManager.map((m) => m.manager),
    ['张三'],
  );
  assert.equal(manager.departments?.find((d) => d.name === '学习规划部')?.cashflow, 300, '别部门的钱进芯片，不进 KPI');

  const planning = getBiOverview(reportId, USER, { department: '学习规划部' }).cashflow;
  assert.equal(planning.total, 300);
  assert.equal(planning.task, 0, '规划部没有业绩目标');
  assert.equal(planning.completion, null);
  assert.deepEqual(
    planning.byManager.map((m) => m.manager),
    ['王五'],
  );
  assert.equal(planning.byManager[0]?.rate, null, '规划部不在学管名册里，不硬凑续生率');

  const all = getBiOverview(reportId, USER, { department: '全部' }).cashflow;
  assert.equal(all.total, 1300, '全部档跨部门加总');
  assert.equal(all.contracts, 2);
  assert.equal(all.task, 0, '全部档不拿学管目标当分母');
  assert.equal(all.completion, null);
  assert.deepEqual(all.byManager.map((m) => m.manager).sort(), ['张三', '王五']);
});

test('人工把学管调到其他部门，学管档不再算进他和他的合同', () => {
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id = ?').run(USER);
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertManagerPerf(reportId, '李四', 0, 0, 0, 0);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '李四', { renew: 500 });
  savePersonDepartments(USER, [{ person: '张三', department: '学习规划部' }]);

  const manager = getBiOverview(reportId, USER, { department: '学习管理部' }).cashflow;
  assert.deepEqual(
    manager.byManager.map((m) => m.manager),
    ['李四'],
    '被调走的人不出现在学管拆解',
  );
  assert.equal(manager.total, 500, '学管档只算剩下在名册内的人');
  assert.equal(manager.contracts, 1);
  assert.equal(manager.departments?.find((d) => d.name === '学习规划部')?.cashflow, 1000, '他的业绩在规划部下仍然可见');
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id = ?').run(USER);
});

test('人工把顾问设成学习管理部，会补进学管名册', () => {
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id = ?').run(USER);
  const reportId = newReport();
  insertManagerPerf(reportId, '张三', 999, 2000, 10, 20);
  insertLive(reportId, '张三', { renew: 1000 });
  insertLive(reportId, '王五', { renew: 300 });
  savePersonDepartments(USER, [{ person: '王五', department: '学习管理部' }]);

  const cash = getBiOverview(reportId, USER, { department: '学习管理部' }).cashflow;
  assert.equal(cash.total, 1300, '人工设定后王五的钱进学管档');
  assert.deepEqual(cash.byManager.map((m) => m.manager).sort(), ['张三', '王五']);
  assert.equal(cash.byManager.find((m) => m.manager === '王五')?.task, 0, '补进来的人没有目标额');
  assert.equal(cash.departments?.find((d) => d.name === '学习管理部')?.persons, 2);
  assert.equal(
    cash.departments?.some((d) => d.name === '学习规划部'),
    false,
    '王五不再留在规划部',
  );
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id = ?').run(USER);
});
