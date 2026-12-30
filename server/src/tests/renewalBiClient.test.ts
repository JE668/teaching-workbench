import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BI_BASE,
  BiAuthError,
  BiQueryError,
  biFlagToInt,
  biMonthToStatMonth,
  biNumber,
  biText,
  clearSession,
  currentSumMonth,
  fetchMonthSnapshot,
  fetchSubjectStatusLive,
  mapStudentRow,
  mapSubjectRow,
  probeSession,
  readSession,
  saveSessionFromCookieArray,
  saveSessionFromCookieHeader,
  sumMonthToStatMonth,
} from '../renewal/biClient.js';

/**
 * BI 客户端：会话落盘、错误的三种形态（会话过期 / 查询失败 / 非 JSON）、
 * 明细归一化与分页。这里不连真 BI，全程 stub 掉 global fetch。
 */

type FetchCall = { url: string; init: any };
type Handler = (call: FetchCall) => any;

const realFetch = globalThis.fetch;

function response(payload: unknown, status = 200) {
  return { status, text: async () => JSON.stringify(payload) } as any;
}

function rawResponse(body: string, status = 200) {
  return { status, text: async () => body } as any;
}

async function withFetch(handler: Handler, body: () => Promise<void>): Promise<FetchCall[]> {
  const calls: FetchCall[] = [];
  (globalThis as any).fetch = async (url: string, init: any) => {
    const call = { url, init };
    calls.push(call);
    const out = await handler(call);
    if (out instanceof Error) throw out;
    return out;
  };
  try {
    await body();
  } finally {
    (globalThis as any).fetch = realFetch;
  }
  return calls;
}

const okCookie = 'XSRF-TOKEN=tok%3D1; session_ac_ex_prd=xyz; ac-prd=abc123';

test('Cookie 请求头能解析成会话并落盘，能被重新读回', () => {
  clearSession();
  const session = saveSessionFromCookieHeader(okCookie, 'ORG0000000706');
  assert.equal(session.orgId, 'ORG0000000706');
  assert.equal(session.cookies.length, 3);
  const back = readSession();
  assert.deepEqual(back?.cookies, session.cookies);
  assert.ok(back?.savedAt);
  clearSession();
  assert.equal(readSession(), null);
});

test('Cookie 数组里残缺的项被丢掉，全空时报授权错误', () => {
  clearSession();
  const session = saveSessionFromCookieArray([{ name: 'a', value: '1' }, { name: '', value: '' }, {} as any]);
  assert.deepEqual(session.cookies, [{ name: 'a', value: '1' }]);
  assert.throws(
    () => saveSessionFromCookieArray([], 'ORG0000000706'),
    (error: unknown) => error instanceof BiAuthError,
  );
});

test('401、登录页 HTML、非 JSON 文本分别映射成授权错误与查询错误', async () => {
  const session = saveSessionFromCookieHeader(okCookie);
  await withFetch(
    () => response({ code: 401 }, 401),
    async () => {
      await assert.rejects(
        () => probeSession(session, 202612),
        (error: unknown) => error instanceof BiAuthError,
      );
    },
  );
  await withFetch(
    () => rawResponse('<html><body>login</body></html>'),
    async () => {
      await assert.rejects(
        () => probeSession(session, 202612),
        (error: unknown) => error instanceof BiAuthError,
      );
    },
  );
  await withFetch(
    () => rawResponse('gateway timeout'),
    async () => {
      await assert.rejects(
        () => probeSession(session, 202612),
        (error: unknown) => error instanceof BiQueryError,
      );
    },
  );
  await withFetch(
    () => response({ code: 403, msg: 'no access' }),
    async () => {
      await assert.rejects(
        () => probeSession(session, 202612),
        (error: unknown) => error instanceof BiAuthError,
      );
    },
  );
  await withFetch(
    () => new Error('ECONNRESET'),
    async () => {
      await assert.rejects(
        () => probeSession(session, 202612),
        (error: unknown) => error instanceof BiQueryError && /请求 BI 失败/.test((error as Error).message),
      );
    },
  );
});

test('请求带上 Cookie 与 X-XSRF-TOKEN（解码后），探活把 msg 非 success 判成查询错误', async () => {
  const session = saveSessionFromCookieHeader(okCookie);
  const calls = await withFetch(
    () => response({ code: 0, msg: 'success', data: [], total: 352 }),
    async () => {
      const probe = await probeSession(session, 202612);
      assert.equal(probe.total, 352);
    },
  );
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith(BI_BASE + '/vodka/count?reportID=rptRenewSubjectDetailRtMon'));
  assert.equal(calls[0].init.headers.Cookie, okCookie);
  assert.equal(calls[0].init.headers['X-XSRF-TOKEN'], 'tok=1', 'XSRF-TOKEN 需要 decodeURIComponent 后回填');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.select.sum_month, [202612]);
  assert.ok(
    body.orderBy.some((item: any) => item.key === 'org_order'),
    'orderBy 少 org_order 会让后端 SQL 报错',
  );

  await withFetch(
    () => response({ code: 0, msg: "Column 'consume_product_type_name' cannot be resolved", data: [] }),
    async () => {
      await assert.rejects(
        () => probeSession(session, 202612),
        (error: unknown) => error instanceof BiQueryError && /BI 探活失败/.test((error as Error).message),
      );
    },
  );
});

test('明细全量拉取：超过一页会继续请求，字段按 BI 列名映射，缺学生 ID 的行被丢掉', async () => {
  const session = saveSessionFromCookieHeader(okCookie);
  let subjectPage = 0;
  const calls = await withFetch(
    (call) => {
      const isSubject = call.url.includes('rptRenewSubjectDetailRtMon');
      const body = JSON.parse(call.init.body);
      if (isSubject) {
        subjectPage += 1;
        const rows =
          subjectPage === 1
            ? [
                {
                  student_id: 'STU210417014666',
                  student_name: '陈致文',
                  teacher_name: '丁玉敏',
                  teacher_no: 'X1',
                  study_manager_name: '郑淼林',
                  grade_name: '初三',
                  subject_group_name: '理综组',
                  subject_name: '化学',
                  begin_remain_quantity: 16,
                  consume_stage_name: '12-24小时',
                  subject_status: '在读',
                  consume_product_type_name: '1对1',
                  renew_flag: '是',
                  renew_product_type_name: '一对一',
                  quantity: '40',
                },
              ]
            : [{ student_id: '', student_name: '缺 ID 的行', renew_flag: '否' }];
        return response({ code: 0, msg: 'success', data: rows, total: 2 });
      }
      assert.equal(body.orderBy[1].key, 'org_order');
      return response({
        code: 0,
        msg: 'success',
        data: [
          {
            student_id: 'STU260514000346',
            student_name: '陈家颖',
            staff_name: '林碧桃',
            grade_name: '初一',
            first_time: '2026-05-14',
            between_day: 206,
            weight: '1.1',
            consume_flag: '个性化',
            product_type_name: '1对1',
            consume_1_flag: '是',
            consume_2_flag: '否',
            renew_flag: '否',
            renew_time: '-',
            consume_campus_name: '小榄龙山',
            renew_amount: 0,
          },
        ],
        total: 1,
      });
    },
    async () => {
      const snapshot = await fetchMonthSnapshot(session, 202612);
      assert.equal(snapshot.statMonth, '2026-12');
      assert.equal(snapshot.subjectRows.length, 1, '第二页只有缺 ID 的行，应被过滤');
      assert.equal(snapshot.studentRows.length, 1);

      const subject = snapshot.subjectRows[0];
      assert.equal(subject.studentId, 'STU210417014666');
      assert.equal(subject.teacher, '丁玉敏');
      assert.equal(subject.manager, '郑淼林');
      assert.equal(subject.remainingHours, 16);
      assert.equal(subject.remainingSegment, '12-24小时');
      assert.equal(subject.subjectRenewed, 1);
      assert.equal(subject.renewHours, 40);
      assert.equal(subject.sourceRow, 2);

      const student = snapshot.studentRows[0];
      assert.equal(student.manager, '林碧桃');
      assert.equal(student.coef, 1.1);
      assert.equal(student.classLast1, 1);
      assert.equal(student.classLast2, 0);
      assert.equal(student.renewed, 0);
      assert.equal(student.renewTime, null, 'BI 的空值 - 要归一成 null');
    },
  );
  assert.equal(calls.filter((call) => call.url.includes('rptRenewSubjectDetailRtMon')).length, 2);
  assert.equal(calls.filter((call) => call.url.includes('oooRenewStudentDetailRtMon')).length, 1);
});

test('明细接口把 SQL 错误放在 msg 里（HTTP 200 + data 空）时必须抛错，不能当成 0 行', async () => {
  const session = saveSessionFromCookieHeader(okCookie);
  await withFetch(
    (call) => {
      if (call.url.includes('rptRenewSubjectDetailRtMon')) {
        return response({ code: 0, msg: "Column 'consume_product_type_name' cannot be resolved", data: [], total: 0 });
      }
      return response({ code: 0, msg: 'success', data: [], total: 0 });
    },
    async () => {
      await assert.rejects(
        () => fetchMonthSnapshot(session, 202612),
        (error: unknown) => error instanceof BiQueryError && /cannot be resolved/.test((error as Error).message),
      );
    },
  );
});

test('total 恒为 0 的报表按「短页即到底」翻页，不能只拿第一页 5000 行', async () => {
  const session = saveSessionFromCookieHeader(okCookie);
  const starts: number[] = [];
  await withFetch(
    (call) => {
      const body = JSON.parse(call.init.body);
      starts.push(Number(body.start));
      const full = Array.from({ length: 5000 }, (_, i) => ({
        student_id: 'S' + String(body.start + i),
        subject_name: '数学',
        subject_status_name: '在读',
        rest_hours: 1,
      }));
      const rows =
        body.start === 0
          ? full
          : [{ student_id: 'S5000', subject_name: '数学', subject_status_name: '在读', rest_hours: 2 }];
      return response({ code: 0, msg: 'success', data: rows, total: 0 });
    },
    async () => {
      const rows = await fetchSubjectStatusLive(session, '20261208');
      assert.equal(rows.length, 5001, '第二页那 1 行不能丢');
    },
  );
  assert.deepEqual(starts, [0, 5000], '第一页满 5000 就要接着翻');
});

test('归一化：是/否/未知、空值、月份与统计月互转', () => {
  assert.equal(biFlagToInt('是'), 1);
  assert.equal(biFlagToInt('否'), 0);
  assert.equal(biFlagToInt('未知'), null);
  assert.equal(biFlagToInt(true), 1);
  assert.equal(biFlagToInt(''), null);

  assert.equal(biText(' 郑淼林 '), '郑淼林');
  assert.equal(biText('NULL_ID'), null);
  assert.equal(biText('未知'), null);
  assert.equal(biText(null), null);

  assert.equal(biNumber('1,234.5'), 1234.5);
  assert.equal(biNumber(''), null);
  assert.equal(biNumber('abc'), null);

  assert.equal(biMonthToStatMonth('2026-12月'), '2026-12');
  assert.equal(biMonthToStatMonth(202612), '2026-12');
  assert.equal(biMonthToStatMonth(''), null);

  assert.equal(sumMonthToStatMonth(202612), '2026-12');
  assert.equal(currentSumMonth(new Date('2026-12-31T17:30:00Z')), 202701, 'UTC+8 已进入 2027-01');
});

test('行映射把空学生 ID 保留为空串，由调用方决定丢弃', () => {
  const row = mapSubjectRow({ student_id: undefined, student_name: '甲' }, 3);
  assert.equal(row.studentId, '');
  assert.equal(row.sourceRow, 5);
  const student = mapStudentRow({ student_id: ' STU1 ', renew_flag: '是' }, 0);
  assert.equal(student.studentId, 'STU1');
  assert.equal(student.renewed, 1);
});
