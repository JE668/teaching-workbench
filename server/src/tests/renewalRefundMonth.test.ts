import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import renewalRoutes from '../renewal/renewalRoutes.js';
import { getRefundMonthContracts, getRefundTrend } from '../renewal/refundTrend.js';
import type { AuthenticatedRequest } from '../types/index.js';

const USER = 521;
const OTHER = 522;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = Number(req.header('x-test-user-id') ?? USER);
  next();
});
app.use('/api/renewal', renewalRoutes);

let server: Server;
let baseUrl: string;
initRenewalDb();

before(async () => {
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseUrl = 'http://127.0.0.1:' + address.port;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(() => {
  renewalDb.exec('DELETE FROM renewal_live_perf; DELETE FROM renewal_report;');
});

function newReport(month: string, center: string, user = USER): number {
  const result = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, file_size, stat_month, center_name, row_count, error_count, status, uploaded_by) VALUES ('refund-month.xlsx', 1, ?, ?, 0, 0, 'committed', ?)",
    )
    .run(month, center, user);
  return Number(result.lastInsertRowid);
}

type LiveInput = {
  month?: string | null;
  person?: string;
  personNo?: string | null;
  product?: string;
  student?: string;
  grade?: string | null;
  contract?: string | null;
  signStaff?: string | null;
  renew?: number;
  refund?: number;
  total?: number;
  user?: number;
};

function live(reportId: number, input: LiveInput = {}): void {
  renewalDb
    .prepare(
      'INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, person_no, student, grade, contract_type, product_type, sign_staff, new_amount, renew_amount, refund_amount, total_amount)' +
        ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)',
    )
    .run(
      reportId,
      input.user ?? USER,
      input.month === undefined ? '2026-12' : input.month,
      input.person ?? '',
      input.personNo ?? null,
      input.student ?? '',
      input.grade ?? null,
      input.contract ?? null,
      input.product ?? '一对一',
      input.signStaff ?? null,
      input.renew ?? 0,
      input.refund ?? 0,
      input.total ?? (input.renew ?? 0) - (input.refund ?? 0),
    );
}

/** 12 月：张退 300，李退 100（合同净额 -100、现金流入 0），另一批次里未标注学管退 -50（取绝对值 50），乙没退费 */
function seed(): { dec: number; dec2: number; nov: number; otherCenter: number; otherUser: number } {
  const dec = newReport('2026-12', '中心A');
  const dec2 = newReport('2026-12', '中心A');
  const nov = newReport('2026-11', '中心A');
  live(dec, {
    person: ' 张学管 ',
    personNo: 'T001',
    product: '一对一',
    student: ' 甲 ',
    grade: '初三',
    contract: '续费合同',
    signStaff: '签单人A',
    renew: 1000,
    refund: 300,
    total: 700,
  });
  live(dec, { person: '李学管', product: '一对一', student: '乙', grade: '高一', renew: 500, refund: 0, total: 500 });
  live(dec, { person: '李学管', product: '小班', student: '丙', renew: 0, refund: 100, total: -100 });
  live(dec2, { person: '', product: '一对一', student: '丁', refund: -50, total: 50 });
  live(nov, {
    month: '2026-11',
    person: '张学管',
    product: '一对一',
    student: '旧生',
    renew: 100,
    refund: 40,
    total: 60,
  });
  // 别的学习中心、别的账号即使同月同产品也不能混进来
  const otherCenter = newReport('2026-12', '中心B');
  live(otherCenter, { person: '张学管', product: '一对一', student: '外中心', refund: 9999, total: 0 });
  const otherUser = newReport('2026-12', '中心A', OTHER);
  live(otherUser, { user: OTHER, person: '张学管', product: '一对一', student: '别账号', refund: 8888, total: 0 });
  return { dec, dec2, nov, otherCenter, otherUser };
}

test('月度退费合同明细与趋势点同口径：同账号同中心跨批次合并，只列退过费的合同并按退费降序', () => {
  const { dec } = seed();
  const trend = getRefundTrend(dec, USER);
  const point = trend.totals.find((item) => item.month === '2026-12');
  assert(point, '趋势里应有 2026-12');

  const detail = getRefundMonthContracts(dec, USER, '2026-12');
  assert.equal(detail.month, '2026-12');
  assert.equal(detail.centerName, '中心A');
  // 与趋势点逐项对账：合同数、退费合计、现金流入、退费率
  assert.equal(detail.summary.monthContracts, point.contracts);
  assert.equal(detail.summary.refundTotal, point.refund);
  assert.equal(detail.summary.grossTotal, point.gross);
  assert.equal(detail.summary.refundRate, point.refundRate);
  assert.equal(detail.summary.refundContracts, 3);
  assert.equal(detail.summary.monthContracts, 4);
  assert.equal(detail.summary.refundTotal, 450);
  assert.equal(detail.summary.grossTotal, 1600);
  assert.equal(detail.summary.refundRate, 28.125);

  assert.deepEqual(
    detail.rows.map((row) => row.student),
    ['甲', '丙', '丁'],
  );
  const first = detail.rows[0];
  assert.equal(first.person, '张学管');
  assert.equal(first.personNo, 'T001');
  assert.equal(first.grade, '初三');
  assert.equal(first.contractType, '续费合同');
  assert.equal(first.productType, '1 对 1');
  assert.equal(first.signStaff, '签单人A');
  assert.equal(first.renewAmount, 1000);
  assert.equal(first.refundAmount, 300);
  assert.equal(first.totalAmount, 700);
  const negativeStored = detail.rows[2];
  assert.equal(negativeStored.person, '未标注学管');
  assert.equal(negativeStored.refundAmount, 50);
  assert.equal(negativeStored.totalAmount, 50);
  // 乙没退费：不进列表，但已计入上面的 summary.monthContracts / grossTotal
  assert.equal(
    detail.rows.some((row) => row.student === '乙'),
    false,
  );

  // 11 月的数据与别的中心 / 账号都不算进来
  const nov = getRefundMonthContracts(dec, USER, '2026-11');
  assert.deepEqual(
    nov.rows.map((row) => row.student),
    ['旧生'],
  );
  assert.equal(nov.summary.refundTotal, 40);
  assert.equal(getRefundMonthContracts(dec, OTHER, '2026-12').rows.length, 0);
  assert.equal(getRefundMonthContracts(dec, OTHER, '2026-12').centerName, null);
});

test('按学管 / 产品再筛：summary 只算筛中的合同，空口径返回空而不是全量', () => {
  const { dec } = seed();

  const zhang = getRefundMonthContracts(dec, USER, '2026-12', { person: '张学管' });
  assert.deepEqual(
    zhang.rows.map((row) => row.student),
    ['甲'],
  );
  assert.deepEqual(zhang.summary, {
    refundContracts: 1,
    monthContracts: 1,
    refundTotal: 300,
    grossTotal: 1000,
    refundRate: 30,
  });

  const one2one = getRefundMonthContracts(dec, USER, '2026-12', { product: '1 对 1' });
  assert.deepEqual(
    one2one.rows.map((row) => row.student),
    ['甲', '丁'],
  );
  assert.deepEqual(one2one.summary, {
    refundContracts: 2,
    monthContracts: 3,
    refundTotal: 350,
    grossTotal: 1600,
    refundRate: 21.875,
  });

  // 班课只有丙：退 100、现金流入 0 → 退费率缺数给 null，不硬算成 0% 或无穷大
  const small = getRefundMonthContracts(dec, USER, '2026-12', { product: '班课' });
  assert.deepEqual(
    small.rows.map((row) => row.student),
    ['丙'],
  );
  assert.deepEqual(small.summary, {
    refundContracts: 1,
    monthContracts: 1,
    refundTotal: 100,
    grossTotal: 0,
    refundRate: null,
  });

  const unassigned = getRefundMonthContracts(dec, USER, '2026-12', { person: '未标注学管' });
  assert.deepEqual(
    unassigned.rows.map((row) => row.student),
    ['丁'],
  );
  assert.equal(unassigned.summary.refundRate, 50);

  // 前端传来的原始写法「一对一」不是规范产品名，必须当空范围，不能回退成全部
  const wrongLabel = getRefundMonthContracts(dec, USER, '2026-12', { product: '一对一' });
  assert.equal(wrongLabel.rows.length, 0);
  assert.deepEqual(wrongLabel.summary, {
    refundContracts: 0,
    monthContracts: 0,
    refundTotal: 0,
    grossTotal: 0,
    refundRate: null,
  });

  const cross = getRefundMonthContracts(dec, USER, '2026-12', { person: '张学管', product: '班课' });
  assert.equal(cross.rows.length, 0);
  assert.equal(cross.summary.monthContracts, 0);
});

test('空月份 / 不存在的批次返回空明细；HTTP 路由校验月份并按账号隔离', async () => {
  const { dec, otherUser, otherCenter } = seed();
  const empty = getRefundMonthContracts(dec, USER, '2026-09');
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.summary, {
    refundContracts: 0,
    monthContracts: 0,
    refundTotal: 0,
    grossTotal: 0,
    refundRate: null,
  });
  assert.equal(getRefundMonthContracts(999999, USER, '2026-12').rows.length, 0);

  async function request(path: string, userId = USER): Promise<{ status: number; body: any }> {
    const response = await fetch(baseUrl + path, { headers: { 'x-test-user-id': String(userId) } });
    return { status: response.status, body: await response.json() };
  }
  const base = '/api/renewal/analytics/refund-trend/contracts';

  const all = await request(base + '?reportId=' + dec + '&month=2026-12');
  assert.equal(all.status, 200);
  assert.equal(all.body.detail.rows.length, 3);
  assert.equal(all.body.detail.summary.refundTotal, 450);
  assert.equal(all.body.detail.summary.refundRate, 28.125);

  const li = await request(base + '?reportId=' + dec + '&month=2026-12&person=' + encodeURIComponent('李学管'));
  assert.equal(li.status, 200);
  assert.deepEqual(
    li.body.detail.rows.map((row: any) => row.student),
    ['丙'],
  );
  assert.equal(li.body.detail.summary.refundTotal, 100);

  const small = await request(base + '?reportId=' + dec + '&month=2026-12&product=' + encodeURIComponent('班课'));
  assert.equal(small.status, 200);
  assert.deepEqual(
    small.body.detail.rows.map((row: any) => row.student),
    ['丙'],
  );
  assert.equal(small.body.detail.summary.refundRate, null);

  for (const month of ['', '2026-1', '2026/12', 'bad', '2026-12-01']) {
    const bad = await request(base + '?reportId=' + dec + (month === '' ? '' : '&month=' + encodeURIComponent(month)));
    assert.equal(bad.status, 400, 'month=' + month);
    assert.equal(bad.body.error, '月份格式应为 YYYY-MM');
  }
  const noMonth = await request(base + '?reportId=' + dec + '&month=2026-09');
  assert.equal(noMonth.status, 200);
  assert.deepEqual(noMonth.body.detail.rows, []);
  assert.equal(noMonth.body.detail.summary.refundRate, null);

  // 别的账号拿 A 的 reportId、或别的中心的批次都不能读到数据
  const peeking = await request(base + '?reportId=' + dec + '&month=2026-12', OTHER);
  assert.equal(peeking.status, 404);
  assert.equal(peeking.body.error, '还没有上传任何续费统计表');
  const otherOwn = await request(base + '?reportId=' + otherUser + '&month=2026-12', OTHER);
  assert.equal(otherOwn.status, 200);
  assert.deepEqual(
    otherOwn.body.detail.rows.map((row: any) => row.student),
    ['别账号'],
  );
  const centerB = await request(base + '?reportId=' + dec + '&month=2026-12');
  assert.equal(
    centerB.body.detail.rows.some((row: any) => row.student === '外中心'),
    false,
  );
  const centerBScope = getRefundMonthContracts(otherCenter, USER, '2026-12');
  assert.deepEqual(
    centerBScope.rows.map((row) => row.student),
    ['外中心'],
  );
  assert.equal(centerBScope.centerName, '中心B');
});
