import './setup.js';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ssoAccountLogin,
  ssoAdoptSsoCookie,
  ssoPollQr,
  ssoSendCode,
  ssoStartQr,
  ssoVerifyCode,
  ssoDualLogin,
  ssoDualSendCode,
  ssoDualVerifyCode,
  resetSsoSendCooldownForTests,
  setSsoSendCooldownNowForTests,
} from '../renewal/ssoLogin.js';
import { initRenewalDb } from '../renewal/db.js';
import { getBiSyncSummary } from '../renewal/biSync.js';
import { getBossSyncSummary } from '../renewal/bossSync.js';
import { getSsoTrace } from '../renewal/ssoLogin.js';
import { readTeachingSession } from '../operations/teachingSync.js';

/**
 * SSO 账号直登的纯网络层测试：把 fetch 全替掉，不连真 SSO / BI / Boss。
 */

initRenewalDb();
beforeEach(() => resetSsoSendCooldownForTests());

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
  const res: any = { status: 200, text: async () => JSON.stringify(payload), json: async () => payload };
  return setCookies(res, cookies);
}

function redirect(location: string): any {
  const res: any = { status: 302, location, text: async () => '' };
  return setCookies(res, []);
}

function stubFetch(handler: (url: string, init?: RequestInit) => any): void {
  (globalThis as any).fetch = async (url: string, init?: RequestInit) => handler(String(url), init);
}

async function openPending(account: string): Promise<string> {
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=half; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三', phone: '13812341111' } });
    if (url.endsWith('/oauth2/bi'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    return json({});
  });
  const login = await ssoAccountLogin(account, 'pw');
  if (login.ok || !login.needTwoStep || !login.twoStepId) throw new Error('expected pending two-step session');
  return login.twoStepId;
}

/** 覆盖三件事：密码不是明文、错误话术透传、成功时两边会话都写进本机。 */
test('账号登录把密码 RSA 加密后再发，明文不出本机', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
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
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch(() => json({ success: false, msg: '用户不存在或密码不正确', should_pass_captcha: true }));
  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, false);
  assert.match(result.message ?? '', /密码不正确/);
  assert.equal((result as { shouldPassCaptcha?: boolean }).shouldPassCaptcha, true);
});

test('登录成功后一路换出 BI token 与 Boss 会话，两侧 hasSession 都为真', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin'))
      return json({ success: true }, ['sessionac-prd=abc; Path=/; Domain=.example.test']);
    if (url.endsWith('/oauth2/bi')) return redirect('https://bi.example.test/?code=BI1');
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t1; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirect('https://boss.example.test/oauth2Callback?code=BO1');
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

test('同一套账号登录也换出教学平台 access-token，并只写进当前账号的会话', async (t) => {
  const TEACHING_TOKEN = 'teach-' + 'token-' + '123456';
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  let callback = '';
  stubFetch((url) => {
    if (url.includes('/v2/user/signin'))
      return json({ success: true }, ['sessionac-prd=abc; Path=/; Domain=.example.test']);
    if (url.endsWith('/oauth2/bi')) return redirect('https://bi.example.test/?code=BI1');
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t1; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirect('https://boss.example.test/oauth2Callback?code=BO1');
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=s1; Path=/']);
    if (url.endsWith('/oauth2/teaching'))
      return redirect('https://teaching.example.test/tea_api/v1/oauth2/callback?code=TE1');
    if (url.includes('/tea_api/v1/oauth2/callback')) {
      callback = url;
      return json({ data: { 'access-token': TEACHING_TOKEN } });
    }
    return json({});
  });
  const result = await ssoAccountLogin('X49763', 'pw', 7);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.teaching.authorized, true);
  assert.match(callback, /[?&]code=TE1/);
  assert.equal(readTeachingSession(7)?.token, TEACHING_TOKEN);
  assert.equal(readTeachingSession(8), null, '不能把会话写给其他账号');
  assert.equal(getSsoTrace(7)?.teaching, 'ok');
});

test('教学平台没换出授权时给出原因，但不能影响已经拿到的 BI / Boss 会话', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin'))
      return json({ success: true }, ['sessionac-prd=abc; Path=/; Domain=.example.test']);
    if (url.endsWith('/oauth2/bi')) return redirect('https://bi.example.test/?code=BI1');
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t1; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirect('https://boss.example.test/oauth2Callback?code=BO1');
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=s1; Path=/']);
    if (url.endsWith('/oauth2/teaching'))
      return redirect('https://login.example.test/index/user/?next=%2Foauth2%2Fteaching');
    return json({});
  });
  const result = await ssoAccountLogin('X49763', 'pw', 6);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.bi.authorized, true);
  assert.equal(result.boss.authorized, true);
  assert.equal(result.teaching.authorized, false);
  assert.match(result.teaching.message ?? '', /授权码/);
  assert.equal(readTeachingSession(6), null);
});

test('只有 BI 换成功时仍算登录成功，把 Boss 的失败原因带出来', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=abc']);
    if (url.endsWith('/oauth2/bi')) return redirect('https://bi.example.test/?code=BI1');
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t2; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirect('https://login.example.test/index/user/?next=%2Foauth2%2Fboss');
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
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch(() =>
    json({
      success: false,
      two_step: { two_step_id: 'ts-9', methods: ['sms', 'wx'], phone: '138****8000' },
    }),
  );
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
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  let touched = 0;
  stubFetch(() => {
    touched += 1;
    return json({});
  });
  const result = await ssoAdoptSsoCookie('SPRING-SESSION-ID=x');
  assert.equal(result.ok, false);
  assert.equal(touched, 0);
});

/** SSO 打回「身份验证」页时不能报成「没下发授权码」：这是半登录态，要接着做二次验证。 */
test('密码对了但 SSO 要求身份验证时，转成需要二次验证并带上打码手机号', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=half; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三', phone: '13812341111' } });
    if (url.endsWith('/oauth2/bi'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    return json({});
  });

  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.needTwoStep, true);
  if (!result.needTwoStep) return;
  assert.equal(result.phoneMask, '138****1111');
  assert.ok(result.methods.includes('sms'));
  assert.match(result.message, /身份验证/);
});

test('半登录态：短信码用 SSO 绑定手机号发送，验证通过后两侧会话都换出来', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const calls: { url: string; body: string }[] = [];
  let verified = false;
  stubFetch((url, init) => {
    calls.push({ url, body: String(init?.body ?? '') });
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=half; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三', phone: '13812341111' } });
    if (url.endsWith('/oauth2/bi')) {
      if (!verified) return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
      return redirect('https://bi.example.test/?code=BI1');
    }
    if (url.endsWith('/oauth2/boss')) {
      if (!verified) return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
      return redirect('https://boss.example.test/oauth2Callback?code=BO1');
    }
    if (url.includes('/v2/oauth2/2step/sms')) return json({ success: true, msg: '验证码已发送' });
    if (url.endsWith('/v2/oauth2/2step')) {
      verified = true;
      return json({ success: true, redirect_uri: 'https://login.example.test/oauth2/bi' });
    }
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t9; Path=/']);
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=s9; Path=/']);
    return json({});
  });

  const login = await ssoAccountLogin('X49763', 'pw');
  assert.equal(login.ok, false);
  if (login.ok || !login.needTwoStep) return;

  const sent = await ssoSendCode(login.twoStepId, 'sms');
  assert.equal(sent.ok, true);
  const smsCall = calls.find((c) => c.url.includes('/v2/oauth2/2step/sms'));
  assert.ok(smsCall, '应该打到短信发送端点');
  assert.deepEqual(JSON.parse(smsCall!.body), { phone: '13812341111' });

  const done = await ssoVerifyCode(login.twoStepId, '123456', 'sms');
  assert.equal(done.ok, true);
  if (!done.ok) return;
  assert.equal(done.bi.authorized, true);
  assert.equal(done.boss.authorized, true);
  assert.equal(getBiSyncSummary(1).hasSession, true);
  assert.equal(getBossSyncSummary(1).hasSession, true);
  const verifyCall = calls.find((c) => c.url.endsWith('/v2/oauth2/2step'));
  assert.deepEqual(JSON.parse(verifyCall!.body), { code: '123456' });
});

/** 浏览器登录成功后会跳到 /index/user/info：那一次页面请求（连同 /v2/user/info）才是会话成立的地方。 */
test('登录成功后先确认 SSO 会话再兑换：预热页 → signin → 会话页 → /v2/user/info', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const urls: string[] = [];
  stubFetch((url) => {
    urls.push(url);
    if (url.endsWith('/index/user/')) return json('', ['acw_tc=w1; Path=/']);
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=abc; Path=/']);
    if (url.endsWith('/index/user/info')) return json('', ['session_ac_ex_prd=se1; Path=/; Domain=.example.test']);
    if (url.endsWith('/v2/user/info')) return json({ data: { name: '张三' } });
    if (url.endsWith('/oauth2/bi')) return redirect('https://bi.example.test/?code=BI1');
    if (url.includes('/api/v2.0/login')) return json({}, ['token=tA; Path=/']);
    if (url.endsWith('/oauth2/boss')) return redirect('https://boss.example.test/oauth2Callback?code=BO1');
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=sA; Path=/']);
    return json({});
  });

  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, true);
  const order = urls.map((u) => u.replace('https://login.example.test', ''));
  assert.equal(order[0], '/index/user/', '先拉一次登录页拿 WAF / 会话 cookie');
  assert.ok(order.indexOf('/v2/user/signin') > 0);
  assert.ok(order.indexOf('/index/user/info') > order.indexOf('/v2/user/signin'), 'signin 之后要跟一次会话页');
  assert.ok(order.indexOf('/v2/user/info') > order.indexOf('/index/user/info'), '再用 /v2/user/info 确认会话');
  const trace = getSsoTrace();
  assert.ok(trace && trace.steps.some((s) => s.includes('/v2/user/info 200')), '诊断里应记下会话确认结果');
});

test('会话没被认下来时，把根因写在话术最前面而不是只说没授权码', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=abc; Path=/']);
    if (url.endsWith('/v2/user/info'))
      return { status: 401, text: async () => '', headers: { get: () => null, getSetCookie: () => [] } } as any;
    if (url.endsWith('/oauth2/bi')) return redirect('https://login.example.test/index/user/?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss')) return redirect('https://login.example.test/index/user/?next=%2Foauth2%2Fboss');
    return json({});
  });

  const result = await ssoAccountLogin('X49763', 'pw');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.bi.authorized, false);
  assert.match(result.bi.message ?? '', /SSO 没有认可这次登录/);
  assert.match(result.bi.message ?? '', /401/);
});

/** 企微扫码：取码端点只负责给一张码，确认与否要看轮询端点。 */
test('取企业微信二维码时从嵌套结构里挖出扫码内容，而不是把整个响应当字符串', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=qr; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三', phone: '13812341111' } });
    if (url.endsWith('/oauth2/bi'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    if (url.endsWith('/v2/oauth2/2step/wx'))
      return json({ success: true, data: { qr_code_url: 'https://open.weixin.qq.com/connect/qrconnect?code=Q1' } });
    return json({});
  });
  const login = await ssoAccountLogin('X49763', 'pw');
  assert.equal(login.ok, false);
  if (login.ok || !login.needTwoStep) return;
  const started = await ssoStartQr(login.twoStepId);
  assert.equal(started.ok, true);
  assert.match(started.payload ?? '', /qrconnect\?code=Q1/);
});

test('扫码没确认时轮询返回 pending，不会提前宣告登录成功', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=qr2; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三' } });
    if (url.endsWith('/oauth2/bi'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    if (url.endsWith('/v2/oauth2/2step/wx')) return json({ data: { qr_code: 'QR2' } });
    if (url.endsWith('/v2/oauth2/2step/wxMs')) return json({ success: false, msg: '已扫码，等待确认' });
    return json({});
  });
  const login = await ssoAccountLogin('X49763', 'pw');
  assert.equal(login.ok, false);
  if (login.ok || !login.needTwoStep) return;
  const poll = await ssoPollQr(login.twoStepId);
  assert.equal(poll.state, 'scanned');
  assert.equal(poll.result, undefined);
});

test('扫码确认后同一次轮询就把 BI token 与 Boss 会话换出来', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  let scanned = false;
  stubFetch((url, init) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=qr3; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三' } });
    if (url.endsWith('/oauth2/bi')) {
      return scanned
        ? redirect('https://bi.example.test/?code=BI9')
        : redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    }
    if (url.endsWith('/oauth2/boss')) {
      return scanned
        ? redirect('https://boss.example.test/oauth2Callback?code=BO9')
        : redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    }
    if (url.endsWith('/v2/oauth2/2step/wx'))
      return json({ data: { qrcode: 'https://open.weixin.qq.com/connect/qrconnect?code=QR3' } });
    if (url.endsWith('/v2/oauth2/2step/wxMs')) {
      scanned = true;
      return json({ success: true, redirect_uri: 'https://login.example.test/oauth2/bi' });
    }
    if (url.includes('/api/v2.0/login')) return json({}, ['token=tQ; Path=/']);
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=sQ; Path=/']);
    return json({});
  });
  const login = await ssoAccountLogin('X49763', 'pw');
  assert.equal(login.ok, false);
  if (login.ok || !login.needTwoStep) return;
  const started = await ssoStartQr(login.twoStepId);
  assert.match(started.payload ?? '', /qrconnect\?code=QR3/);
  const poll = await ssoPollQr(login.twoStepId);
  assert.equal(poll.state, 'confirmed');
  assert.equal(poll.result?.ok, true);
  assert.equal(poll.result?.bi.authorized, true);
  assert.equal(poll.result?.boss.authorized, true);
});

test('二维码请求被 401 拒掉时清掉待验证会话，让人重新登录而不是一直轮询', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  stubFetch((url) => {
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=qr4; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三' } });
    if (url.endsWith('/oauth2/bi'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    if (url.endsWith('/v2/oauth2/2step/wx'))
      return { status: 401, text: async () => '', headers: { get: () => null, getSetCookie: () => [] } } as any;
    return json({});
  });
  const login = await ssoAccountLogin('X49763', 'pw');
  assert.equal(login.ok, false);
  if (login.ok || !login.needTwoStep) return;
  const started = await ssoStartQr(login.twoStepId);
  assert.equal(started.ok, false);
  const again = await ssoPollQr(login.twoStepId);
  assert.equal(again.state, 'expired');
});
/**
 * 企业微信验证码：发送走 /2step/wxMs、校验走 /2step/wxMsOAuth，别落回短信端点。
 * 这三种二次验证是平台并行给的三条路（企微验证码 / 企微扫码 / 短信），
 * 用户日常走企微验证码，走错端点就会变成「点了没收到码」。
 */
test('企业微信验证码：发送与校验各走自己的端点，不落回短信', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const calls: { url: string; body: string }[] = [];
  let verified = false;
  stubFetch((url, init) => {
    calls.push({ url, body: String(init?.body ?? '') });
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=half; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三', phone: '13812341111' } });
    if (url.endsWith('/oauth2/bi')) {
      if (!verified) return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
      return redirect('https://bi.example.test/?code=BI1');
    }
    if (url.endsWith('/oauth2/boss')) {
      if (!verified) return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
      return redirect('https://boss.example.test/oauth2Callback?code=BO1');
    }
    if (url.endsWith('/v2/oauth2/2step/wxMsOAuth')) {
      verified = true;
      return json({ success: true, redirect_uri: 'https://login.example.test/oauth2/bi' });
    }
    if (url.endsWith('/v2/oauth2/2step/wxMs')) return json({ success: true, msg: '验证码已发送到企业微信' });
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t9; Path=/']);
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=s9; Path=/']);
    return json({});
  });

  const login = await ssoAccountLogin('X49763', 'pw');
  assert.equal(login.ok, false);
  if (login.ok || !login.needTwoStep) return;

  const sent = await ssoSendCode(login.twoStepId, 'wx');
  assert.equal(sent.ok, true);
  assert.match(sent.message, /企业微信/);
  const sendCall = calls.find((c) => c.url.endsWith('/v2/oauth2/2step/wxMs'));
  assert.ok(sendCall, '应该打到企业微信发码端点');
  assert.deepEqual(JSON.parse(sendCall.body), {});
  assert.equal(
    calls.some((c) => c.url.includes('/2step/sms')),
    false,
    '企微验证码不该顺带发短信',
  );

  const done = await ssoVerifyCode(login.twoStepId, '654321', 'wx');
  assert.equal(done.ok, true);
  const verifyCall = calls.find((c) => c.url.endsWith('/v2/oauth2/2step/wxMsOAuth'));
  assert.ok(verifyCall, '校验该走 wxMsOAuth');
  assert.deepEqual(JSON.parse(verifyCall.body), { code: '654321' });
});

test('BI/Boss 发码冷却按规范化账号共享：同账号不同 twoStepId/方式被拦，60 秒后放行', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
    resetSsoSendCooldownForTests();
  });
  resetSsoSendCooldownForTests();
  let now = 1_700_000_000_000;
  setSsoSendCooldownNowForTests(() => now);
  const id1 = await openPending(' Student-A ');
  const id2 = await openPending('student-a');
  const idOther = await openPending('student-b');
  const sends: string[] = [];
  stubFetch((url) => {
    if (url.includes('/2step/')) sends.push(url);
    return json({ success: true, msg: '验证码已发送' });
  });

  const first = await ssoSendCode(id1, 'sms');
  assert.equal(first.ok, true);
  assert.equal(first.retryAfter, 60);
  assert.equal(sends.length, 1);

  // 同一登录系统（bi_boss）+ 同一规范化账号，换两次验证或换发送方式都不能绕开冷却。
  const blocked = await ssoSendCode(id2, 'wx');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.retryAfter, 60);
  assert.match(blocked.message, /60 秒/);
  assert.equal(sends.length, 1, '被冷却拦截时不应再请求上游');

  // 不同账号互不阻塞。
  const other = await ssoSendCode(idOther, 'wx');
  assert.equal(other.ok, true);
  assert.equal(other.retryAfter, 60);
  assert.equal(sends.length, 2);

  now += 59_999;
  const remaining = await ssoSendCode(id2, 'sms');
  assert.equal(remaining.ok, false);
  assert.equal(remaining.retryAfter, 1);
  assert.equal(sends.length, 2);

  now += 1;
  const again = await ssoSendCode(id2, 'sms');
  assert.equal(again.ok, true);
  assert.equal(again.retryAfter, 60);
  assert.equal(sends.length, 3);
});

test('BI/Boss 发码上游失败时释放占位，可立即重发', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  resetSsoSendCooldownForTests();
  const id = await openPending('student-retry');
  let fail = true;
  let count = 0;
  stubFetch((url) => {
    if (url.includes('/2step/')) {
      count++;
      return json(fail ? { success: false, msg: '平台繁忙' } : { success: true, msg: '验证码已发送' });
    }
    return json({});
  });
  const failed = await ssoSendCode(id, 'wx');
  assert.equal(failed.ok, false);
  assert.equal(failed.retryAfter, undefined);
  fail = false;
  const retry = await ssoSendCode(id, 'wx');
  assert.equal(retry.ok, true);
  assert.equal(count, 2);
});

// ── 双二次验证：一次账号密码，分别起 BI / BOSS 与教学平台两条独立的二次验证通道 ──

test('双二次验证：一次账号密码起两条独立验证，两边都通过才一起登录三个系统', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const TEACHING_TOKEN = 'teach-' + 'dual-' + '123456';
  const calls: { url: string; body: string }[] = [];
  let biVerified = false;
  let teachVerified = false;
  stubFetch((url, init) => {
    calls.push({ url, body: String(init?.body ?? '') });
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=half; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三', phone: '13800138000' } });
    if (url.endsWith('/oauth2/bi'))
      return biVerified
        ? redirect('https://bi.example.test/?code=BI1')
        : redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss'))
      return biVerified
        ? redirect('https://boss.example.test/oauth2Callback?code=BO1')
        : redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    if (url.endsWith('/oauth2/teaching'))
      return teachVerified
        ? redirect('https://teaching.example.test/tea_api/v1/oauth2/callback?code=TE1')
        : redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fteaching');
    if (url.includes('/tea_api/v1/oauth2/callback')) return json({ data: { 'access-token': TEACHING_TOKEN } });
    if (url.includes('/api/v2.0/login')) return json({}, ['token=t1; Path=/']);
    if (url.includes('loginCallBackNew.do')) return json({}, ['SPRING-SESSION-ID=s1; Path=/']);
    if (url.includes('/v2/oauth2/2step/sms')) return json({ success: true, msg: '验证码已发送' });
    if (url.includes('/v2/oauth2/2step/wxMsOAuth')) {
      teachVerified = true;
      return json({ success: true, redirect_uri: 'https://login.example.test/oauth2/teaching' });
    }
    if (url.includes('/v2/oauth2/2step/wxMs')) return json({ success: true, msg: '验证码已发送' });
    if (url.endsWith('/v2/oauth2/2step')) {
      biVerified = true;
      return json({ success: true, redirect_uri: 'https://login.example.test/oauth2/bi' });
    }
    return json({});
  });

  const OWNER = 21;
  const login = await ssoDualLogin('X49763', 'pw', OWNER);
  assert.equal(login.ok, false);
  assert.equal(login.needTwoStep, true);
  const ticketId = login.ticketId;
  assert.ok(ticketId);
  const lanes = login.lanes ?? [];
  assert.equal(lanes.length, 2);
  const biLane = lanes.find((l) => l.system === 'bi_boss');
  const teachLane = lanes.find((l) => l.system === 'teaching');
  assert.ok(biLane && teachLane);
  assert.equal(biLane.status, 'pending');
  assert.equal(teachLane.status, 'pending');
  assert.ok(biLane.twoStepId && teachLane.twoStepId);
  assert.notEqual(biLane.twoStepId, teachLane.twoStepId, '两条通道要各有一个待验证会话');
  assert.ok(biLane.phoneMask);
  // 教学通道的 signin 带 next=/oauth2/teaching，BI / BOSS 通道不带 next
  const signins = calls
    .filter((c) => c.url.includes('/v2/user/signin'))
    .map((c) => JSON.parse(c.body) as { next?: string });
  assert.equal(signins.length, 2);
  assert.deepEqual(signins.map((s) => s.next ?? '').sort(), ['', '/oauth2/teaching']);
  assert.equal(getBiSyncSummary(OWNER).hasSession, false, '还没过二次验证，不能提前拿到 BI 会话');
  assert.equal(readTeachingSession(OWNER), null);

  // 双二次验证期间旧的单码入口不能绕过两套验证。
  const legacy = await ssoVerifyCode(biLane.twoStepId, '111111', 'sms', undefined, OWNER);
  assert.equal(legacy.ok, false);
  assert.match(legacy.message, /两套二次验证/);
  const qr = await ssoStartQr(biLane.twoStepId, OWNER);
  assert.equal(qr.ok, false);

  // 别人的账号不能拿这张票继续。
  const foreign = await ssoDualSendCode(ticketId, 'bi_boss', 'sms', undefined, OWNER + 1);
  assert.equal(foreign.ok, false);
  assert.match(foreign.message, /过期/);

  // 两边各发各的：BI / BOSS 走短信，教学平台走企业微信，互不占 60 秒冷却。
  const sendBi = await ssoDualSendCode(ticketId, 'bi_boss', 'sms', undefined, OWNER);
  assert.equal(sendBi.ok, true);
  const sendTeach = await ssoDualSendCode(ticketId, 'teaching', 'wx', undefined, OWNER);
  assert.equal(sendTeach.ok, true, '一边发过码不应拦住另一边的发送');
  assert.ok(
    calls.some((c) => c.url.includes('/v2/oauth2/2step/sms')) &&
      calls.some((c) => c.url.includes('/v2/oauth2/2step/wxMs')),
  );

  const afterBi = await ssoDualVerifyCode(ticketId, 'bi_boss', '111111', 'sms', OWNER);
  assert.equal(afterBi.ok, false);
  assert.equal(afterBi.needTwoStep, true);
  assert.equal(afterBi.lanes?.find((l) => l.system === 'bi_boss')?.status, 'done');
  assert.equal(afterBi.lanes?.find((l) => l.system === 'teaching')?.status, 'pending');
  assert.equal(getBiSyncSummary(OWNER).hasSession, true);
  assert.equal(getBossSyncSummary(OWNER).hasSession, true);
  assert.equal(readTeachingSession(OWNER), null, '教学平台还没验证，不能提前写它的会话');

  const afterTeach = await ssoDualVerifyCode(ticketId, 'teaching', '222222', 'wx', OWNER);
  assert.equal(afterTeach.ok, true);
  assert.equal(afterTeach.bi?.authorized, true);
  assert.equal(afterTeach.boss?.authorized, true);
  assert.equal(afterTeach.teaching?.authorized, true);
  assert.ok(afterTeach.lanes?.every((l) => l.status === 'done'));
  assert.equal(readTeachingSession(OWNER)?.token, TEACHING_TOKEN);
  assert.equal(readTeachingSession(OWNER + 1), null, '不能把会话写给其他账号');

  const smsVerify = calls.find((c) => c.url.endsWith('/v2/oauth2/2step'));
  assert.deepEqual(JSON.parse(smsVerify!.body), { code: '111111' });
  const wxVerify = calls.find((c) => c.url.endsWith('/v2/oauth2/2step/wxMsOAuth'));
  assert.deepEqual(JSON.parse(wxVerify!.body), { code: '222222' });
});

test('双二次验证：一张卡验证码填错只标那一张，仍可重试，另一张通过也不会提前登录', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const calls: string[] = [];
  let teachVerified = false;
  stubFetch((url, init) => {
    calls.push(url);
    if (url.includes('/v2/user/signin')) return json({ success: true }, ['sessionac-prd=half; Path=/']);
    if (url.includes('/v2/user/data')) return json({ data: { name: '张三', phone: '13800138000' } });
    if (url.endsWith('/oauth2/bi'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fbi');
    if (url.endsWith('/oauth2/boss'))
      return redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fboss');
    if (url.endsWith('/oauth2/teaching'))
      return teachVerified
        ? redirect('https://teaching.example.test/tea_api/v1/oauth2/callback?code=TE2')
        : redirect('https://login.example.test/index/user/info/authenticate?next=%2Foauth2%2Fteaching');
    if (url.includes('/tea_api/v1/oauth2/callback'))
      return json({ data: { 'access-token': 'teach-' + 'retry-' + '1' } });
    if (url.endsWith('/v2/oauth2/2step/wxMsOAuth')) {
      const code = JSON.parse(String(init?.body ?? '{}')).code;
      if (code !== '654321') return json({ success: false, msg: '验证码错误或已过期' });
      teachVerified = true;
      return json({ success: true, redirect_uri: 'https://login.example.test/oauth2/teaching' });
    }
    return json({});
  });

  const OWNER = 22;
  const login = await ssoDualLogin('X49763', 'pw', OWNER);
  assert.equal(login.ok, false);
  const ticketId = login.ticketId!;
  assert.ok(ticketId);

  const wrong = await ssoDualVerifyCode(ticketId, 'teaching', '000000', 'wx', OWNER);
  assert.equal(wrong.ok, false);
  assert.equal(wrong.needTwoStep, true);
  assert.match(wrong.message ?? '', /验证码错误/);
  assert.equal(wrong.lanes?.find((l) => l.system === 'teaching')?.status, 'pending');
  assert.equal(readTeachingSession(OWNER), null);

  const right = await ssoDualVerifyCode(ticketId, 'teaching', '654321', 'wx', OWNER);
  assert.equal(right.ok, false, '教学平台通过后 BI / BOSS 还没过，仍不能算完成登录');
  assert.equal(right.needTwoStep, true);
  assert.equal(right.lanes?.find((l) => l.system === 'teaching')?.status, 'done');
  assert.equal(right.lanes?.find((l) => l.system === 'bi_boss')?.status, 'pending');
  assert.equal(readTeachingSession(OWNER)?.token, 'teach-' + 'retry-' + '1');
  assert.equal(getBiSyncSummary(OWNER).hasSession, false);
});

test('上游网络失败时登录返回可读错误而不是抛出 500', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  (globalThis as any).fetch = async () => {
    const err = new TypeError('fetch failed');
    (err as any).cause = { code: 'ENOTFOUND' };
    throw err;
  };
  const result = await ssoDualLogin('X49763', 'pw', 31);
  assert.equal(result.ok, false);
  assert.match(result.message ?? '', /登录请求失败/);
  assert.match(result.message ?? '', /无法解析上游平台域名|平台地址尚未配置/);

  const single = await ssoAccountLogin('X49763', 'pw', 31);
  assert.equal(single.ok, false);
  assert.match(single.message, /登录请求失败/);
});

test('发码上游失败时释放冷却并返回可读错误', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const twoStepId = await openPending('X49763');
  (globalThis as any).fetch = async () => {
    throw new TypeError('fetch failed');
  };
  const sent = await ssoSendCode(twoStepId, 'sms');
  assert.equal(sent.ok, false);
  assert.match(sent.message, /验证码发送请求失败/);
});
