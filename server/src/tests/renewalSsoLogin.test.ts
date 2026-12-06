import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ssoAccountLogin,
  ssoAdoptSsoCookie,
} from '../renewal/ssoLogin.js';
import { initRenewalDb } from '../renewal/db.js';
import { getBiSyncSummary } from '../renewal/biSync.js';
import { getBossSyncSummary } from '../renewal/bossSync.js';

/**
 * SSO 账号直登的纯网络层测试：把 fetch 全替掉，不连真 SSO / BI / Boss。
 */

initRenewalDb();

const realFetch = globalThis.fetch;

function setCookies(res: any, list: string[]): any {
  res.headers = {
    get: (name: string) => {
      const key = name.toLowerCase();
      if (key === 'set-cookie') return list.length ? list.join(', ') : null;
      if (key === 'location') return res.location ?? null;
      return null;
    },
    getSetCookie: () => list,
  };
  return res;
}

function json(payload: unknown, cookies: string[] = []): any {
  const res: any = { status: 200, text: async () => JSON.stringify(payload) };
  return setCookies(res, cookies);
}

function redirect(location: string): any {
  const res: any = { status: 302, location, text: async () => '' };
  return setCookies(res, []);
}

function stubFetch(handler: (url: string, init?: RequestInit) => any): void {
  (globalThis as any).fetch = async (url: string, init?: RequestInit) => handler(String(url), init);
}

/** 覆盖三件事：密码不是明文、错误话术透传、成功时两边会话都写进本机。 */
test('账号登录把密码 RSA 加密后再发，明文不出本机', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  let sent = '';
  stubFetch((_url, init) => {
    sent = String(init?.body ?? '');
    return json({ success: false, msg: '用户不存在或密码不正确' });
  });
  const result = await ssoAccountLogin('X49763', 'plain-secret');
  assert.equal(result.ok, false);
  assert.ok(!sent.includes('plain-secret'), '请求体里不应出现明文密码');
  const parsed = JSON.parse(sent) as { password: string; username: string };
  assert.equal(parsed.username, 'X49763');
  // base64(2048 位 RSA) 长度远超明文，且能被 base64 解码
  assert.ok(Buffer.from(parsed.password, 'base64').length >= 256);
});

test('密码错时透传 SSO 的原话与滑块标记，而不是笼统的登录失败', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  stubFetch(() => json({ success: false, msg: '用户不存在或密码不正确', should_pass_captcha: true }));
  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, false);
  assert.match(result.message ?? '', /密码不正确/);
  assert.equal((result as { shouldPassCaptcha?: boolean }).shouldPassCaptcha, true);
});

test('登录成功后一路换出 BI token 与 Boss 会话，两侧 hasSession 都为真', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=abc; Path=/; Domain=.xiaojiaoyu100.com']);
    if (url.endsWith('/oauth2/bi')) return redirect('https://bi.xiaojiaoyu100.com/?code=BI1');
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t1; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirect('https://xhboss.xiaojiaoyu100.com/oauth2Callback?code=BO1');
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=s1; Path=/']);
    return json({});
  });

  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.bi.authorized, true);
  assert.equal(result.boss.authorized, true);
  assert.equal(getBiSyncSummary(1).hasSession, true);
  assert.equal(getBossSyncSummary(1).hasSession, true);
});

test('只有 BI 换成功时仍算登录成功，把 Boss 的失败原因带出来', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=abc']);
    if (url.endsWith('/oauth2/bi')) return redirect('https://bi.xiaojiaoyu100.com/?code=BI1');
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t2; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirect('https://login.xiaojiaoyu100.com/index/user/?next=%2Foauth2%2Fboss');
    return json({});
  });

  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.bi.authorized, true);
  assert.equal(result.boss.authorized, false);
  assert.match(result.boss.message ?? '', /授权码/);
});

test('需要二次验证时交出 twoStepId 与可选方式，而不是报失败', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  stubFetch(() => json({
    success: false,
    two_step: { two_step_id: 'ts-9', methods: ['sms', 'wx'], phone: '138****8000' },
  }));
  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.needTwoStep, true);
  if (!result.needTwoStep) return;
  assert.equal(result.twoStepId, 'ts-9');
  assert.deepEqual(result.methods, ['sms', 'wx']);
  assert.equal(result.phoneMask, '138****8000');
});

test('贴来的 Cookie 里没有 SSO 会话时直接说清楚，不去发无用的兑换请求', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  let touched = 0;
  stubFetch(() => { touched += 1; return json({}); });
  const result = await ssoAdoptSsoCookie('SPRING-SESSION-ID=x');
  assert.equal(result.ok, false);
  assert.equal(touched, 0);
});
