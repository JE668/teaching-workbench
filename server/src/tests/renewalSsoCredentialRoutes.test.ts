import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { initRenewalDb } from '../renewal/db.js';
import renewalRoutes from '../renewal/renewalRoutes.js';
import type { AuthenticatedRequest } from '../types/index.js';
import { readTeachingSession } from '../operations/teachingSync.js';

/**
 * /api/renewal/sso/credential 与 /sso/login 的「用存好的密码」这条路。
 * 用户的前提：密码可以存，但每次登录仍要走一次企业微信扫码——所以这里只验证密码能被服务端补上。
 */
const USER_A = 71;
const USER_B = 72;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = Number(req.header('x-test-user-id') ?? USER_A);
  next();
});
app.use('/api/renewal', renewalRoutes);

let server: Server;
let baseUrl = '';
const realFetch = globalThis.fetch;
let signinCount = 0;
initRenewalDb();

before(async () => {
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(() => {
  signinCount = 0;
  // 只拦 SSO 域名；打本机被测服务的请求照常走真 fetch。
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const target = String(input);
    if (target.startsWith(baseUrl)) return realFetch(input, init);
    if (target.includes('/v2/user/signin')) {
      signinCount += 1;
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'set-cookie': 'sessionac-prd=rt; Path=/' },
      });
    }
    if (target.endsWith('/v2/user/info'))
      return new Response(JSON.stringify({ data: { name: '张三' } }), { status: 200 });
    if (target.endsWith('/oauth2/bi') || target.endsWith('/oauth2/boss')) {
      return new Response('', {
        status: 302,
        headers: { location: 'https://login.xiaojiaoyu100.com/index/user/info/authenticate?next=%2Foauth2%2Fbi' },
      });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };
});

async function api(method: string, path: string, body?: unknown, user = USER_A) {
  const res = await fetch(baseUrl + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-test-user-id': String(user) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

test('没存过密码时，只给账号会被明确要求补密码', async () => {
  await api('DELETE', '/api/renewal/sso/credential');
  const res = await api('POST', '/api/renewal/sso/login', { account: 'X49763', password: '' });
  assert.equal(res.status, 400);
  assert.match(String(res.body.error), /账号和密码/);
  assert.equal(signinCount, 0, '缺密码不该打到 SSO');
});

test('存过密码后，只给账号就能登录并直接进二次验证', async () => {
  await api('DELETE', '/api/renewal/sso/credential');
  await api('PUT', '/api/renewal/sso/credential', { account: 'X49763', password: 'pw-saved' });
  const res = await api('POST', '/api/renewal/sso/login', { account: 'X49763', password: '' });
  assert.equal(res.status, 200);
  assert.equal(signinCount, 1, '服务端应拿存好的密码去打 signin');
  assert.equal(res.body.needTwoStep, true);
  assert.ok(String(res.body.message ?? '').length > 0);
});

test('整份留空也走存好的账号密码，前端不用再回填', async () => {
  await api('DELETE', '/api/renewal/sso/credential');
  await api('PUT', '/api/renewal/sso/credential', { account: 'X138492', password: 'pw-2' });
  const res = await api('POST', '/api/renewal/sso/login', {});
  assert.equal(res.status, 200);
  assert.equal(signinCount, 1);
});

test('保存的凭据只回账号和标记，任何响应里都没有密码明文', async () => {
  await api('DELETE', '/api/renewal/sso/credential');
  const put = await api('PUT', '/api/renewal/sso/credential', { account: 'X49763', password: 'pw-plain-9' });
  assert.equal(put.body.credential.account, 'X49763');
  assert.equal(put.body.credential.hasPassword, true);
  assert.ok(!JSON.stringify(put.body).includes('pw-plain-9'));
  const get = await api('GET', '/api/renewal/sso/credential');
  assert.equal(get.body.credential.account, 'X49763');
  assert.ok(!JSON.stringify(get.body).includes('pw-plain-9'));
});

test('清掉之后读回 null，另一端用户看不到别人的凭据', async () => {
  await api('DELETE', '/api/renewal/sso/credential');
  await api('PUT', '/api/renewal/sso/credential', { account: 'X49763', password: 'pw-a' });
  const other = await api('GET', '/api/renewal/sso/credential', undefined, USER_B);
  assert.equal(other.body.credential, null);
  await api('DELETE', '/api/renewal/sso/credential');
  const mine = await api('GET', '/api/renewal/sso/credential');
  assert.equal(mine.body.credential, null);
});

test('保存接口缺字段时 400，不会存半条凭据', async () => {
  const res = await api('PUT', '/api/renewal/sso/credential', { account: 'X49763' });
  assert.equal(res.status, 400);
});

test('开启滑块时清掉旧密码：存着的密码已经没用了，别让人一直撞', async () => {
  await api('DELETE', '/api/renewal/sso/credential');
  await api('PUT', '/api/renewal/sso/credential', { account: 'X49763', password: 'stale' });
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const target = String(input);
    if (target.startsWith(baseUrl)) return realFetch(input, init);
    if (target.includes('/v2/user/signin')) {
      return new Response(
        JSON.stringify({ success: false, msg: '用户不存在或密码不正确', should_pass_captcha: true }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };
  const res = await api('POST', '/api/renewal/sso/login', {});
  assert.equal(res.body.ok, false);
  assert.equal(res.body.shouldPassCaptcha, true);
  const after = await api('GET', '/api/renewal/sso/credential');
  assert.equal(
    after.body.credential && after.body.credential.hasPassword ? 'kept' : 'cleared',
    'cleared',
    '滑块挡住时旧密码已失效，应清掉',
  );
});

test('双二次验证 /sso/dual/*：一次登录起两条 lane，两边各过各的码，都通过才返回三侧会话', async (t) => {
  const TEACHING_TOKEN = 'dual-route-token-' + '654321';
  const jsonRes = (payload: unknown, cookies: string[] = []): Response => {
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const c of cookies) headers.append('set-cookie', c);
    return new Response(JSON.stringify(payload), { status: 200, headers });
  };
  const redirectRes = (location: string, cookies: string[] = []): Response => {
    const headers = new Headers({ location });
    for (const c of cookies) headers.append('set-cookie', c);
    return new Response(null, { status: 302, headers });
  };
  let biVerified = false;
  let teachVerified = false;
  let signins = 0;
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(baseUrl)) return realFetch(input, init);
    if (url.includes('/v2/user/signin')) {
      signins += 1;
      return jsonRes({ success: true }, ['sessionac-prd=half; Path=/']);
    }
    if (url.includes('/v2/user/data')) return jsonRes({ data: { name: '张三', phone: '138' + '00138000' } });
    if (url.includes('/v2/user/info')) return jsonRes({ data: { name: '张三' } });
    if (url.endsWith('/v2/oauth2/2step/wxMsOAuth')) {
      teachVerified = true;
      return jsonRes({ success: true, redirect_uri: 'https://login.xiaojiaoyu100.com/oauth2/teaching' });
    }
    if (url.endsWith('/v2/oauth2/2step/wxMs')) return jsonRes({ success: true, msg: '验证码已发到企业微信' });
    if (url.endsWith('/v2/oauth2/2step/sms')) return jsonRes({ success: true, msg: '验证码已发送' });
    if (url.endsWith('/v2/oauth2/2step')) {
      biVerified = true;
      return jsonRes({ success: true, redirect_uri: 'https://login.xiaojiaoyu100.com/oauth2/bi' });
    }
    if (url.endsWith('/oauth2/bi')) {
      return biVerified
        ? redirectRes('https://bi.xiaojiaoyu100.com/?code=BI1')
        : redirectRes('https://login.xiaojiaoyu100.com/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    }
    if (url.includes('/api/v2.0/login')) return jsonRes({}, ['token=t1; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirectRes('https://xhboss.xiaojiaoyu100.com/oauth2Callback?code=BO1');
    if (url.includes('/oauth2Callback')) return jsonRes({}, ['SPRING-SESSION-ID=s1; Path=/']);
    if (url.includes('loginCallBackNew.do')) return jsonRes({}, ['SPRING-SESSION-ID=s1; Path=/']);
    if (url.endsWith('/oauth2/teaching')) {
      return teachVerified
        ? redirectRes('https://teaching.xiaojiaoyu100.com/tea_api/v1/oauth2/callback?code=TE1')
        : redirectRes('https://login.xiaojiaoyu100.com/index/user/info/authenticate?next=%2Foauth2%2Fteaching');
    }
    if (url.includes('/tea_api/v1/oauth2/callback')) return jsonRes({ data: { 'access-token': TEACHING_TOKEN } });
    return jsonRes({});
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  await api('DELETE', '/api/renewal/sso/credential');
  const login = await api('POST', '/api/renewal/sso/dual/login', {
    account: 'X49763',
    password: 'pw-a',
    remember: false,
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.needTwoStep, true);
  assert.equal(signins, 2, '两条登录通道各自 signin 一次');
  assert.equal(login.body.lanes.length, 2);
  const ticketId = String(login.body.ticketId);
  const biLane = login.body.lanes.find((l: any) => l.system === 'bi_boss');
  const teachLane = login.body.lanes.find((l: any) => l.system === 'teaching');
  assert.equal(biLane.status, 'pending');
  assert.equal(teachLane.status, 'pending');
  assert.notEqual(biLane.twoStepId, teachLane.twoStepId, '两套二次验证各自一个会话');

  // 缺参数 400；别人的票发不了码
  assert.equal((await api('POST', '/api/renewal/sso/dual/send', { ticketId })).status, 400);
  assert.equal((await api('POST', '/api/renewal/sso/dual/verify', { ticketId, system: 'teaching' })).status, 400);
  const stolen = await api('POST', '/api/renewal/sso/dual/send', { ticketId, system: 'bi_boss', method: 'wx' }, USER_B);
  assert.equal(stolen.body.ok, false, '别的账号拿不到这张票');

  assert.equal(
    (await api('POST', '/api/renewal/sso/dual/send', { ticketId, system: 'bi_boss', method: 'sms' })).body.ok,
    true,
  );
  assert.equal(
    (await api('POST', '/api/renewal/sso/dual/send', { ticketId, system: 'teaching', method: 'wx' })).body.ok,
    true,
  );

  const first = await api('POST', '/api/renewal/sso/dual/verify', {
    ticketId,
    system: 'bi_boss',
    code: '111111',
    method: 'sms',
  });
  assert.equal(first.body.ok, false);
  assert.equal(first.body.needTwoStep, true);
  assert.equal(first.body.lanes.find((l: any) => l.system === 'bi_boss').status, 'done');
  assert.equal(first.body.lanes.find((l: any) => l.system === 'teaching').status, 'pending');
  assert.equal(first.body.bi, undefined, '还有一张没通过，不能提前返回会话');
  assert.equal(readTeachingSession(USER_A), null, '教学平台还没过码，不能先写会话');

  const second = await api('POST', '/api/renewal/sso/dual/verify', {
    ticketId,
    system: 'teaching',
    code: '222222',
    method: 'wx',
  });
  assert.equal(second.body.ok, true);
  assert.equal(second.body.bi.authorized, true);
  assert.equal(second.body.boss.authorized, true);
  assert.equal(second.body.teaching.authorized, true);
  assert.equal(second.body.summary.hasSession, true);
  assert.equal(readTeachingSession(USER_A)?.token, TEACHING_TOKEN);
  assert.equal(readTeachingSession(USER_B), null, '会话只写给当前账号');
});
