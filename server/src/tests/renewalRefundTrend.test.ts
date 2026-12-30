import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getRefundMonthContracts, getRefundTrend } from '../renewal/refundTrend.js';
import { savePersonDepartments } from '../renewal/personDepartment.js';
import { getPerfDetail } from '../renewal/analytics.js';

initRenewalDb();
const USER = 513;
const OTHER = 514;

function newReport(month: string, center: string, user = USER): number {
  const result = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES ('trend.xlsx', 1, ?, ?, 0, 0, 'committed', ?)",
    )
    .run(month, center, user);
  return Number(result.lastInsertRowid);
}

function live(
  reportId: number,
  month: string,
  person: string,
  product: string,
  renew: number,
  refund: number,
  user = USER,
): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, product_type, new_amount, renew_amount, refund_amount, total_amount) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
    )
    .run(reportId, user, month, person, product, renew, refund, renew - refund);
}

test('退费趋势：按月份正序拆到学管和产品，退费率分母是未扣退费的现金流入', () => {
  renewalDb.exec('DELETE FROM renewal_report;');
  const oct = newReport('2026-10', '中心A');
  const nov = newReport('2026-11', '中心A');
  const dec = newReport('2026-12', '中心A');
  live(oct, '2026-10', '张学管', '一对一', 1000, 100);
  live(nov, '2026-11', '张学管', '一对一', 500, 200);
  live(nov, '2026-11', '李学管', '小班', 1000, 50);
  live(dec, '2026-12', '张学管', '一对一', 300, 300);
  live(dec, '2026-12', '李学管', '一对一', 0, 100);
  // 同月但别的学习中心、别的账号，都不该混进当前批次的趋势
  const otherCenter = newReport('2026-12', '中心B');
  live(otherCenter, '2026-12', '张学管', '一对一', 9999, 9999);
  const otherUser = newReport('2026-12', '中心A', OTHER);
  live(otherUser, '2026-12', '张学管', '一对一', 8888, 8888, OTHER);

  const trend = getRefundTrend(dec, USER);
  assert.deepEqual(trend.months, ['2026-10', '2026-11', '2026-12']);
  assert.equal(trend.totals[0].refund, 100);
  assert.equal(trend.totals[0].gross, 1000);
  assert.equal(trend.totals[0].refundRate, 10);
  assert.equal(trend.totals[1].refund, 250);
  assert.equal(trend.totals[1].gross, 1500);
  assert.ok(Math.abs((trend.totals[1].refundRate ?? 0) - 16.6667) < 0.01);
  assert.equal(trend.totals[2].refund, 400);
  assert.equal(trend.totals[2].gross, 300);
  assert.ok(Math.abs((trend.totals[2].refundRate ?? 0) - 133.3333) < 0.01);
  assert.deepEqual(
    trend.byManager.map((s) => s.key),
    ['张学管', '李学管'],
  );
  const zhang = trend.byManager[0];
  assert.equal(zhang.totalRefund, 600);
  assert.deepEqual(
    zhang.points.map((p) => p.refund),
    [100, 200, 300],
  );
  const li = trend.byManager[1];
  assert.deepEqual(
    li.points.map((p) => p.refund),
    [0, 50, 100],
  );
  assert.deepEqual(trend.byProduct.map((s) => s.key).sort(), ['1 对 1', '班课']);
  assert.equal(trend.byProduct.find((s) => s.key === '班课')?.totalRefund, 50);
});

test('退费趋势：months 限制只取最近 N 个月；越权 / 不存在的批次返回空', () => {
  const dec = renewalDb
    .prepare("SELECT id FROM renewal_report WHERE stat_month = '2026-12' AND center_name = '中心A' AND uploaded_by = ?")
    .get(USER) as { id: number };
  const trend = getRefundTrend(dec.id, USER, { months: 2 });
  assert.deepEqual(trend.months, ['2026-11', '2026-12']);
  assert.deepEqual(getRefundTrend(dec.id, OTHER).months, []);
  assert.deepEqual(getRefundTrend(999999, USER).months, []);
});

test('退费趋势与月合同按部门归属筛选，人员档保留零退费业绩人员，人工调岗立即生效', () => {
  renewalDb.exec('DELETE FROM renewal_report;');
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id = ?').run(USER);
  const dec = newReport('2026-12', '中心A');
  for (const [i, manager] of ['张学管', '李学管', '赵新'].entries()) {
    renewalDb
      .prepare(
        "INSERT INTO student_funnel (report_id, manager_name, student_id, student_name, grade, renewed, source_row) VALUES (?, ?, ?, '测试生', '初二', 0, ?)",
      )
      .run(dec, manager, 'S' + i, i + 1);
  }
  renewalDb
    .prepare(
      "INSERT INTO renewal_subject_detail (report_id, student_id, student_name, teacher, manager, grade, subject, subject_renewed, source_row) VALUES (?, 'S0', '测试生', '王老师', '李学管', '初二', '数学', 0, 1)",
    )
    .run(dec);
  live(dec, '2026-12', '张学管', '一对一', 1000, 100);
  live(dec, '2026-12', '李学管', '一对一', 1000, 50);
  live(dec, '2026-12', '王老师', '一对一', 1000, 200);
  live(dec, '2026-12', '赵新', '一对一', 500, 0);

  const all = getRefundTrend(dec, USER);
  assert.deepEqual(
    all.byManager.map((s) => s.key).sort(),
    ['张学管', '李学管', '王老师', '赵新'].sort(),
    '人员档含零退费的业绩人员',
  );
  assert.equal(all.byManager.find((s) => s.key === '赵新')?.totalRefund, 0);
  const managers = getRefundTrend(dec, USER, { department: '学习管理部' });
  assert.deepEqual(
    managers.byManager.map((s) => s.key),
    ['张学管', '李学管', '赵新'],
    '学管档只含学管部人员，零退费的赵新也在',
  );
  assert.equal(managers.totals[0]?.refund, 150);
  assert.equal(managers.totals[0]?.gross, 2500);
  assert.deepEqual(
    getRefundTrend(dec, USER, { department: '个性化教学部' }).byManager.map((s) => s.key),
    ['王老师'],
  );

  savePersonDepartments(USER, [{ person: '张学管', department: '学习规划部' }]);
  const planning = getRefundTrend(dec, USER, { department: '学习规划部' });
  assert.deepEqual(
    planning.byManager.map((s) => s.key),
    ['张学管'],
    '人工把学管调到规划部后按规划部统计',
  );
  assert.equal(getRefundMonthContracts(dec, USER, '2026-12', { department: '学习规划部' }).summary.refundTotal, 100);
  assert.deepEqual(
    getRefundMonthContracts(dec, USER, '2026-12', { department: '学习管理部' }).rows.map((r) => r.person),
    ['李学管'],
  );
  assert.equal(getRefundMonthContracts(dec, USER, '2026-12', { department: '全部' }).summary.monthContracts, 4);
  assert.deepEqual(
    getRefundTrend(dec, USER, { department: '学习管理部' }).byManager.map((s) => s.key),
    ['李学管', '赵新'],
  );
  assert.deepEqual(
    getPerfDetail(dec, { department: '学习规划部', userId: USER }).rows.map((r) => r.person),
    ['张学管'],
  );
  assert.deepEqual(
    getPerfDetail(dec, { department: '个性化教学部', userId: USER }).rows.map((r) => r.person),
    ['王老师'],
  );
  assert.equal(getPerfDetail(dec, { department: '学习管理部', userId: USER }).rows.length, 2);
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id = ?').run(USER);
});
