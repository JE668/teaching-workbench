import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSession,
  fetchActiveStopDetail,
  mapActiveStopRow,
  REPORT_ACTIVE_STOP_DETAIL,
  saveSessionFromCookieHeader,
} from '../renewal/biClient.js';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { syncActiveStopEvents } from '../operations/monthlyFacts.js';

/**
 * 激停比明细（BI「科组科次激停比（月）」的查看/导出）。
 * 它是流失率里「新增停课 / 停课激活」两个数的权威来源，字段名以 /struct 实测的 20 列为准。
 */

const realFetch = globalThis.fetch;

function response(payload: unknown, status = 200) {
  return { status, text: async () => JSON.stringify(payload) } as any;
}

test('列名按 struct 映射：学生/状态/发生日期/科组/学管/老师', () => {
  const row = mapActiveStopRow({
    month_name: '2026-12',
    between_date: '2026-12-01~2026-12-31',
    area_name: '广东',
    branch_name: '中山',
    campus_name: '示例学习中心',
    product_type_name: '1对1',
    subject_group_name: '数学组',
    subject_name: '数学',
    student_id: 'S1',
    student_name: '甲',
    student_status: '本月新增停课',
    biz_dt_name: '2026-12-05',
    biz_week_name: '第 1 周',
    grade_name: '高一',
    study_manager_name: '郑老师',
    teacher_name: '王老师',
  });
  assert.equal(row.studentId, 'S1');
  assert.equal(row.studentName, '甲');
  assert.equal(row.status, '本月新增停课');
  assert.equal(row.month, '2026-12');
  assert.equal(row.bizDate, '2026-12-05');
  assert.equal(row.subjectGroup, '数学组');
  assert.equal(row.productType, '1对1');
  assert.equal(row.manager, '郑老师');
  assert.equal(row.teacher, '王老师');
  assert.equal(row.campus, '示例学习中心');
});

test('发生日期容错：20261205 / 2026/12/05 / 带时间戳都归一成 YYYY-MM-DD', () => {
  const base = { student_id: 'S1', student_status: '停课激活', month_name: '2026-12' };
  assert.equal(mapActiveStopRow({ ...base, biz_dt_name: '20261205' }).bizDate, '2026-12-05');
  assert.equal(mapActiveStopRow({ ...base, biz_dt_name: '2026/12/05' }).bizDate, '2026-12-05');
  assert.equal(mapActiveStopRow({ ...base, biz_dt_name: '2026-12-05 00:00:00' }).bizDate, '2026-12-05');
  assert.equal(mapActiveStopRow({ ...base, biz_dt_name: '' }).bizDate, '', '只有年月时不猜日期');
});

test('逐月取数：明细报表的 sum_month 不认区间串，必填筛选项要带齐', async () => {
  clearSession();
  const session = saveSessionFromCookieHeader('XSRF-TOKEN=tok%3D1; session_ac_ex_prd=xyz');
  const calls: Array<{ url: string; body: any }> = [];
  (globalThis as any).fetch = async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    const month = String(body.select.sum_month[0]);
    const label = month.slice(0, 4) + '-' + month.slice(4, 6);
    return response({
      code: 0,
      msg: 'success',
      total: 1,
      data: [
        {
          month_name: label,
          student_id: 'S-' + month,
          student_name: '甲',
          student_status: '本月新增停课',
          biz_dt_name: month + '05',
          subject_name: '数学',
          subject_group_name: '数学组',
        },
      ],
    });
  };
  try {
    const rows = await fetchActiveStopDetail(session, ['2026-11', '2026-12']);
    assert.deepEqual(rows.map((row) => row.month).sort(), ['2026-11', '2026-12']);
    assert.equal(calls.length, 2, '一个月一次请求：区间串在明细报表上只会回第一个月');
    for (const call of calls) {
      assert.match(call.url, new RegExp('reportID=' + REPORT_ACTIVE_STOP_DETAIL));
      assert.equal(call.body.select.sum_month.length, 1, '必须是单月');
      assert.match(String(call.body.select.sum_month[0]), /^\d{6}$/);
      assert.deepEqual(call.body.select.org_id, [session.orgId]);
      // 缺任何一项 BI 都回 HTTP 401 {"errorCode":1002,"msg":"Access Denied"}
      for (const key of ['branch_tag_id', 'product_type', 'grade_id', 'subject_group_id', 'subject_id']) {
        assert.deepEqual(call.body.select[key], ['ALL_ID'], '缺 ' + key + ' 会 401');
      }
    }
  } finally {
    (globalThis as any).fetch = realFetch;
    clearSession();
  }
});

test('同步落库：按月先清后写，重复同步不翻倍', async () => {
  initRenewalDb();
  clearSession();
  const session = saveSessionFromCookieHeader('XSRF-TOKEN=tok%3D1; session_ac_ex_prd=xyz');
  const payload = {
    code: 0,
    msg: 'success',
    data: [
      {
        month_name: '2026-12',
        student_id: 'S1',
        student_name: '甲',
        student_status: '本月新增停课',
        biz_dt_name: '20261205',
        subject_name: '数学',
        subject_group_name: '数学组',
        product_type_name: '1对1',
        study_manager_name: '郑老师',
        teacher_name: '王老师',
      },
      {
        month_name: '2026-12',
        student_id: 'S3',
        student_name: '丙',
        student_status: '停课激活',
        biz_dt_name: '2026-12-07',
        subject_name: '英语',
        subject_group_name: '文科组',
        product_type_name: '1对1',
      },
    ],
  };
  (globalThis as any).fetch = async () => response(payload);
  try {
    const first = await syncActiveStopEvents(session, ['2026-12']);
    assert.equal(first.rows, 2);
    const second = await syncActiveStopEvents(session, ['2026-12']);
    assert.equal(second.rows, 2, '同一月重跑是清空重写，不是追加');
    const rows = renewalDb
      .prepare(
        "SELECT student_id, subject, subject_group, status, biz_date, manager FROM renewal_active_stop_event WHERE stat_month = '2026-12' ORDER BY student_id",
      )
      .all() as Array<Record<string, string>>;
    assert.deepEqual(
      rows.map((row) => row.student_id),
      ['S1', 'S3'],
    );
    assert.equal(rows[0].subject_group, '数学组');
    assert.equal(rows[0].biz_date, '2026-12-05');
    assert.equal(rows[0].manager, '郑老师');
    assert.equal(rows[1].status, '停课激活');
    const sync = renewalDb
      .prepare("SELECT status, rows FROM renewal_metric_sync WHERE report_code = 'subjectGroupActiveStopDetailMon'")
      .get() as { status: string; rows: number };
    assert.deepEqual(sync, { status: 'ok', rows: 2 });
  } finally {
    renewalDb.prepare("DELETE FROM renewal_active_stop_event WHERE stat_month = '2026-12'").run();
    renewalDb.prepare("DELETE FROM renewal_metric_sync WHERE report_code = 'subjectGroupActiveStopDetailMon'").run();
    (globalThis as any).fetch = realFetch;
    clearSession();
  }
});

test('同一天同一科次停 1对1 与 1对多 是两条，不被主键吃掉', async () => {
  initRenewalDb();
  clearSession();
  const session = saveSessionFromCookieHeader('XSRF-TOKEN=tok%3D1; session_ac_ex_prd=xyz');
  const base = {
    month_name: '2026-12',
    student_id: 'S9',
    student_name: '壬',
    student_status: '停课激活',
    biz_dt_name: '20261204',
    subject_name: '物理',
    subject_group_name: '理综组',
  };
  (globalThis as any).fetch = async () =>
    response({
      code: 0,
      msg: 'success',
      data: [
        { ...base, product_type_name: '1对1' },
        { ...base, product_type_name: '1对多' },
      ],
    });
  try {
    const result = await syncActiveStopEvents(session, ['2026-12']);
    assert.equal(result.rows, 2);
    const rows = renewalDb
      .prepare(
        "SELECT product_type FROM renewal_active_stop_event WHERE stat_month = '2026-12' AND student_id = 'S9' ORDER BY product_type",
      )
      .all() as Array<{ product_type: string }>;
    assert.deepEqual(
      rows.map((row) => row.product_type),
      ['1对1', '1对多'],
    );
  } finally {
    renewalDb.prepare("DELETE FROM renewal_active_stop_event WHERE stat_month = '2026-12'").run();
    renewalDb.prepare("DELETE FROM renewal_metric_sync WHERE report_code = 'subjectGroupActiveStopDetailMon'").run();
    (globalThis as any).fetch = realFetch;
    clearSession();
  }
});

test('缺学生编号或状态的行被丢掉，不写半条事件', async () => {
  clearSession();
  const session = saveSessionFromCookieHeader('XSRF-TOKEN=tok%3D1; session_ac_ex_prd=xyz');
  (globalThis as any).fetch = async () =>
    response({
      code: 0,
      msg: 'success',
      data: [
        { month_name: '2026-12', student_id: '', student_status: '本月新增停课' },
        { month_name: '2026-12', student_id: 'S2', student_status: '' },
        { month_name: '2026-12', student_id: 'S3', student_status: '停课激活' },
      ],
    });
  try {
    const rows = await fetchActiveStopDetail(session, ['2026-12']);
    assert.deepEqual(
      rows.map((row) => row.studentId),
      ['S3'],
    );
  } finally {
    (globalThis as any).fetch = realFetch;
    clearSession();
  }
});
