import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOSS_BASE,
  bossDepositWindow,
  clearBossSession,
  fetchBossDepositCoupons,
  fetchBossMonth,
  normalizeBonusRow,
  normalizeDepositRow,
  parseBonusStaff,
  probeBossSession,
  readBossSession,
  saveBossSessionFromCookieHeader,
  statMonthToRange,
} from '../renewal/bossClient.js';
import { BiAuthError, BiQueryError } from '../renewal/biClient.js';

/**
 * Boss 业绩客户端：参数拼装、翻页、鉴权空壳识别、字段归一化。
 * 全部 stub fetch —— 这里验证的是「我们怎么解读对方」，不是对方还活着。
 */

const realFetch = globalThis.fetch;

function response(text: string, status = 200) {
  return { status, text: async () => text } as any;
}

function json(payload: unknown, status = 200) {
  return response(JSON.stringify(payload), status);
}

function restoreFetch(): void {
  (globalThis as any).fetch = realFetch;
}

test('statMonthToRange：当月截到今天，历史月截到月末，格式错直接报错', () => {
  const now = new Date('2026-12-06T05:00:00Z'); // 北京时间 12-06 13:00
  assert.deepEqual(statMonthToRange('2026-12', now), { startDate: '2026-12-01', endDate: '2026-12-06' });
  assert.deepEqual(statMonthToRange('2026-11', now), { startDate: '2026-11-01', endDate: '2026-11-30' });
  assert.deepEqual(statMonthToRange('2024-02', now), { startDate: '2024-02-01', endDate: '2024-02-29' });
  assert.throws(() => statMonthToRange('2026/12'), /YYYY-MM/);
});

test('parseBonusStaff 从 bonusStaffId 里拆姓名与工号', () => {
  assert.deepEqual(parseBonusStaff('USE000000104838_莫乔汐(X103755)'), { name: '莫乔汐', no: 'X103755' });
  assert.deepEqual(parseBonusStaff('ORG0000000706_小榄龙山学习中心'), { name: null, no: null });
  assert.deepEqual(parseBonusStaff('USE000000104838_莫乔汐'), { name: '莫乔汐', no: null });
  assert.deepEqual(parseBonusStaff(null), { name: null, no: null });
});

test('normalizeBonusRow：金额、产品、合同类型与总业绩口径', () => {
  const row = normalizeBonusRow(
    {
      bonusStaffId: 'USE000000104838_莫乔汐(X103755)',
      campusId: 'ORG0000000706_小榄龙山学习中心',
      signStaffName: '黄汉浜',
      signStaffOrganization: '小榄龙山学习中心',
      studentId: '王雪晴',
      gradeName: '初三',
      contractType: 'RE_CONTRACT',
      productType: 'ONE_ON_ONE_COURSE',
      campusAmount_new: 0,
      campusAmount_re: '12000',
      refundAmount: 500,
      liveAmount_income_new: 100,
      liveAmount_income_renew: 200,
      liveAmount_refund_new: 50,
      liveAmount_refund_renew: 0,
      sub_bonus_type: 'USER_USER',
    },
    0,
  );
  assert.equal(row.person, '莫乔汐');
  assert.equal(row.personNo, 'X103755');
  assert.equal(row.campus, '小榄龙山学习中心');
  assert.equal(row.student, '王雪晴');
  assert.equal(row.contractType, '续费合同');
  assert.equal(row.productType, '一对一');
  assert.equal(row.newAmount, 0);
  assert.equal(row.renewAmount, 12000);
  assert.equal(row.liveIncomeAmount, 300);
  assert.equal(row.liveRefundAmount, 50);
  assert.equal(row.totalAmount, 11500, '总业绩 = 新签 + 续费 − 退费');
  assert.equal(row.sourceRow, 2, '第一行数据在源表第 2 行');
});

test('fetchBossMonth 分页取全量，并带上 USER/blCampusId 这两个必填参数', async () => {
  const seen: string[] = [];
  (globalThis as any).fetch = async (url: string) => {
    seen.push(url);
    if (seen.length === 1) {
      return json({
        resultCode: 0,
        records: 1200,
        rows: Array.from({ length: 999 }, () => ({ bonusStaffId: 'USE1_张三(X1)' })),
      });
    }
    return json({
      resultCode: 0,
      records: 1200,
      rows: Array.from({ length: 201 }, () => ({ bonusStaffId: 'USE1_张三(X1)' })),
    });
  };
  try {
    saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc; session_ac_ex_prd=xyz');
    const session = readBossSession();
    assert.ok(session);
    const snap = await fetchBossMonth(session!, '2026-12');
    assert.equal(snap.rows.length, 1200);
    assert.equal(snap.records, 1200);
    assert.equal(seen.length, 2, '999 + 201 两页');
    assert.ok(seen[0].startsWith(BOSS_BASE + '/ReportAction/getContractBonusStaff.do?'));
    assert.match(seen[0], /basicOperationQueryLevelType=USER/);
    assert.match(seen[0], /blCampusId=ORG0000000706/);
    assert.match(seen[0], /rows=999/);
    assert.match(seen[1], /page=2/);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('登录空壳 HTML 一律判为授权过期，业务报错判为查询失败', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  const session = readBossSession();
  try {
    (globalThis as any).fetch = async () => response('<!DOCTYPE html><html lang="en-us" id="extr-page"></html>');
    await assert.rejects(
      () => fetchBossMonth(session!, '2026-12'),
      (error: unknown) => error instanceof BiAuthError,
    );

    (globalThis as any).fetch = async () => response('', 401);
    await assert.rejects(
      () => fetchBossMonth(session!, '2026-12'),
      (error: unknown) => error instanceof BiAuthError,
    );

    (globalThis as any).fetch = async () =>
      json({ resultCode: 1, resultMessage: '发生系统错误，请联系管理员', rows: [] });
    await assert.rejects(
      () => fetchBossMonth(session!, '2026-12'),
      (error: unknown) => error instanceof BiQueryError,
    );
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('probeBossSession 能拿到 records 即视为授权有效', async () => {
  saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
  const session = readBossSession();
  try {
    (globalThis as any).fetch = async () =>
      json({ resultCode: 0, records: 188, rows: [{ bonusStaffId: 'USE1_张三(X1)' }] });
    const probe = await probeBossSession(session!, '2026-12');
    assert.deepEqual(probe, { ok: true, records: 188 });
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('bossDepositWindow：12 月报告取 10-01~11-30 建的券（北京时间边界）', () => {
  const w = bossDepositWindow('2026-12');
  assert.equal(w.beginDate, '2026-10-01');
  assert.equal(w.endDate, '2026-11-30');
  assert.equal(new Date(w.beginTime).toISOString(), '2026-09-30T16:00:00.000Z');
  assert.equal(new Date(w.endTime).toISOString(), '2026-11-30T15:59:59.000Z');
  const jan = bossDepositWindow('2026-01');
  assert.equal(jan.beginDate, '2025-11-01', '跨年往前推两个月');
  assert.equal(jan.endDate, '2025-12-31');
  assert.throws(() => bossDepositWindow('2026-13'), /YYYY-MM/);
  assert.throws(() => bossDepositWindow('2026/12'), /YYYY-MM/);
});

test('normalizeDepositRow：状态码翻译成中文，多值学生字段拆开去重', () => {
  const row = normalizeDepositRow(
    {
      createUserName: '郑淼林',
      purchaseOrderAmount: '500',
      purchaseOrderCreateTime: '2026-11-20 10:00:00',
      couponStatus: 1,
      payStatus: 1,
      finishedTime: '2026-12-03 09:12:00',
      contractId: 'HT20261120001',
      assocStudentIds: 'S001,S002,',
      assocStudentNames: '张三,李四',
      assocStudentGradeNames: '初三,初二',
      gradeName: '初三',
      purchaseOrderRemark: '双十一活动',
    },
    0,
  );
  assert.equal(row.employee, '郑淼林');
  assert.equal(row.amount, 500);
  assert.equal(row.createdAt, '2026-11-20 10:00:00');
  assert.equal(row.useStatus, '已使用', 'couponStatus=1 → 已使用');
  assert.equal(row.payStatus, '已支付', 'payStatus=1 → 已支付');
  assert.equal(row.studentId, 'S001,S002', '尾部逗号不能留');
  assert.equal(row.studentName, '张三,李四');
  assert.equal(row.grade, '初三,初二');
  assert.equal(row.intendedGrade, '初三');
  assert.equal(row.sourceRow, 2);
  const unknown = normalizeDepositRow({ couponStatus: 99, payStatus: -1, purchaseOrderAmount: 0 }, 4);
  assert.equal(unknown.useStatus, '99', '没登记过的码原样保留，别当空');
  assert.equal(unknown.payStatus, '已取消');
  assert.equal(unknown.amount, 0);
});

test('fetchBossDepositCoupons：POST 分页取定金券，带上建券窗口与 expositCoupon', async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const make = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      createUserName: '郑淼林',
      purchaseOrderAmount: 500,
      purchaseOrderCreateTime: '2026-11-01 10:00:00',
      couponStatus: 0,
      payStatus: 1,
      assocStudentIds: 'S' + i,
      assocStudentNames: '学生' + i,
    }));
  (globalThis as any).fetch = async (url: string, init: any) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const pageNum = JSON.parse(init.body).pageNum;
    return json({ resultCode: 0, data: { list: pageNum === 1 ? make(100) : make(50), total: 150 } });
  };
  try {
    saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
    const session = readBossSession();
    const snap = await fetchBossDepositCoupons(session!, '2026-12');
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.endsWith('/boss-xinghuo-api/depositCoupon/pageDepositOnlyOrder'));
    assert.equal(calls[0].body.pageNum, 1);
    assert.equal(calls[0].body.pageSize, 100);
    assert.equal(calls[0].body.resourceId, 'expositCoupon');
    assert.equal(calls[0].body.beginTime, bossDepositWindow('2026-12').beginTime);
    assert.equal(calls[0].body.endTime, bossDepositWindow('2026-12').endTime);
    assert.equal(calls[1].body.pageNum, 2);
    assert.equal(snap.rows.length, 150);
    assert.equal(snap.total, 150);
    assert.equal(snap.beginDate, '2026-10-01');
    assert.equal(snap.endDate, '2026-11-30');
    assert.equal(snap.rows[0].sourceRow, 2);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('fetchBossDepositCoupons：金额 <= 0 的占位券不入库', async () => {
  (globalThis as any).fetch = async () =>
    json({
      resultCode: 0,
      data: {
        list: [{ purchaseOrderAmount: 500 }, { purchaseOrderAmount: 0 }, { purchaseOrderAmount: -100 }],
        total: 3,
      },
    });
  try {
    saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
    const snap = await fetchBossDepositCoupons(readBossSession()!, '2026-12');
    assert.equal(snap.rows.length, 1);
  } finally {
    restoreFetch();
    clearBossSession();
  }
});

test('fetchBossDepositCoupons：空壳 HTML 也判授权过期', async () => {
  (globalThis as any).fetch = async () => response('<!DOCTYPE html><html></html>');
  try {
    saveBossSessionFromCookieHeader('SPRING-SESSION-ID=abc');
    await assert.rejects(
      () => fetchBossDepositCoupons(readBossSession()!, '2026-12'),
      (e: unknown) => e instanceof BiAuthError,
    );
  } finally {
    restoreFetch();
    clearBossSession();
  }
});
