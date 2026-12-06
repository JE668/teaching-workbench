import crypto from 'node:crypto';
import { log } from '../utils/logger.js';
import { DEFAULT_ORG_ID, saveSessionFromCookieArray, type BiCookie } from './biClient.js';
import { saveBossSessionFromCookieArray } from './bossClient.js';

/**
 * 晓教育 SSO 账号登录 → 同时换出 BI 与 Boss 的会话。
 *
 * 登录页本身是 Vue SPA：密码先用 RSA(PKCS#1 v1.5) 加密再 POST /v2/user/signin，
 * 拿到 SSO 侧 cookie 后分别走 oauth2 授权码换 BI 的 token、Boss 的 SPRING-SESSION-ID。
 * 这里不复刻浏览器行为，只复刻这三步网络调用，所以不依赖 Playwright。
 */
const LOGIN_BASE = 'https://login.xiaojiaoyu100.com';
const BI_BASE = 'https://bi.xiaojiaoyu100.com';
const BOSS_BASE = 'https://xhboss.xiaojiaoyu100.com';

/** 登录页里写死的 RSA 公钥（2048 位，JSEncrypt 语义 = PKCS#1 v1.5） */
const SSO_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwgYdR3wRh2U4cZ1wSO/p
aFGK/YvZIJL629GC6QG5UqiohU3ecMb04eJ7a3FeszVv+q0FXoVZgBhpSMGzwXsW
kwU8swM3SZ0MZdo40EiPgKvEguqB93KvHyNZm3LFFvQkLmFFSYrJFYJZo5aHadz2
l5XkIMjcd2SAeEQH1zOnpQe18saYFopCt4GGbKdKu82fdPxfolFXZrxThwGAe4xT
ZwGPJIlmG73pxot04ENhUctQY/uz7GbrsTpZ5KwqimvCuNxsJGSSOhaZ/UCoQjZ9
PtKiU8+UfkwECJctcAkagG2LXMcDMMo0/HrEVDbv0hmO5uNBow4RI+efzAZvJ4qS
OQIDAQAB
-----END PUBLIC KEY-----`;

function encryptPassword(password: string): string {
  return crypto
    .publicEncrypt({ key: SSO_PUBLIC_KEY, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(password, 'utf8'))
    .toString('base64');
}

/** 一次登录过程中的 cookie 罐：SSO 的会话 cookie 要一路带到 BI / Boss 的授权端点。 */
class CookieJar {
  private jar = new Map<string, string>();

  absorb(res: Response): void {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const pair = raw.split(';')[0];
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      this.jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
  }

  header(): string {
    return [...this.jar].map(([k, v]) => k + '=' + v).join('; ');
  }

  list(): BiCookie[] {
    return [...this.jar].map(([name, value]) => ({ name, value }));
  }

  has(name: string): boolean {
    return this.jar.has(name);
  }

  /** 从人粘来的一整行 Cookie 里灌入（只要 SSO 那几个）。 */
  seed(header: string): void {
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name && value) this.jar.set(name, value);
    }
  }
}

export interface SsoLoginOk {
  ok: true;
  account: string;
  bi: { authorized: boolean; message?: string };
  boss: { authorized: boolean; message?: string };
}

export interface SsoLoginNeedTwoStep {
  ok: false;
  needTwoStep: true;
  /** 后续 send / verify 要带上它 */
  twoStepId: string;
  methods: string[];
  /** 打码后的手机号，前端只用来提示，不参与登录 */
  phoneMask?: string;
  message: string;
}

export interface SsoLoginFail {
  ok: false;
  needTwoStep?: false;
  message: string;
  /** 服务端要求过滑块时给前端一个明确信号，而不是让它以为是密码错 */
  shouldPassCaptcha?: boolean;
}

export type SsoLoginResult = SsoLoginOk | SsoLoginNeedTwoStep | SsoLoginFail;

interface PendingLogin {
  jar: CookieJar;
  account: string;
  createdAt: number;
}

const pending = new Map<string, PendingLogin>();
const PENDING_TTL_MS = 10 * 60 * 1000;

function sweepPending(): void {
  const now = Date.now();
  for (const [key, item] of pending) if (now - item.createdAt > PENDING_TTL_MS) pending.delete(key);
}

function pickString(source: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

/** 从响应里认出「要二次验证」这件事，不同版本字段名不一样，三种都认。 */
function readTwoStep(body: Record<string, unknown>): { id: string; methods: string[]; phoneMask?: string } | null {
  const raw = body.two_step ?? body.twoStep ?? body.meta;
  const boxed = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : body;
  const flag = body.need_2step ?? body.two_step ?? body.should_use_2step ?? body.two_step_id;
  if (!flag) return null;
  const id = pickString(boxed, ['two_step_id', 'twoStepId', 'id', 'token']);
  if (!id) return null;
  const methods = Array.isArray(boxed.methods)
    ? (boxed.methods as unknown[]).filter((m): m is string => typeof m === 'string')
    : Array.isArray(boxed.ways)
      ? (boxed.ways as unknown[]).filter((m): m is string => typeof m === 'string')
      : ['sms', 'wx'];
  const phoneMask = pickString(boxed, ['phone', 'mobile', 'phone_mask']);
  return { id, methods, phoneMask };
}

async function postSso(path: string, jar: CookieJar, body: unknown): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const res = await fetch(LOGIN_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Cookie: jar.header() },
    body: JSON.stringify(body),
  });
  jar.absorb(res);
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { json = null; }
  return { status: res.status, json, text };
}

/** SSO 会话 → BI token（授权码换会话）。 */
async function exchangeBi(jar: CookieJar): Promise<{ authorized: boolean; message?: string }> {
  const auth = await fetch(LOGIN_BASE + '/oauth2/bi', { redirect: 'manual', headers: { Cookie: jar.header() } });
  const location = auth.headers.get('location') ?? '';
  const code = (() => {
    try { return new URL(location).searchParams.get('code'); } catch { return null; }
  })();
  if (!code) return { authorized: false, message: 'SSO 没有下发 BI 授权码（' + (location || 'no location') + '）' };
  const res = await fetch(BI_BASE + '/api/v2.0/login?code=' + encodeURIComponent(code), { headers: { Cookie: jar.header() } });
  jar.absorb(res);
  if (!jar.has('token')) return { authorized: false, message: 'BI 未返回 token（HTTP ' + res.status + '）' };
  const cookies = jar.list().filter((c) => c.name !== 'SPRING-SESSION-ID' && c.name !== 'acw_tc');
  saveSessionFromCookieArray(cookies, DEFAULT_ORG_ID);
  return { authorized: true };
}

/** SSO 会话 → Boss 的 SPRING-SESSION-ID。 */
async function exchangeBoss(jar: CookieJar): Promise<{ authorized: boolean; message?: string }> {
  const auth = await fetch(LOGIN_BASE + '/oauth2/boss', { redirect: 'manual', headers: { Cookie: jar.header() } });
  const location = auth.headers.get('location') ?? '';
  const code = (() => {
    try { return new URL(location).searchParams.get('code'); } catch { return null; }
  })();
  if (!code) return { authorized: false, message: 'SSO 没有下发 Boss 授权码（' + (location || 'no location') + '）' };
  const res = await fetch(BOSS_BASE + '/eduboss/UserController/loginCallBackNew.do?code=' + encodeURIComponent(code), {
    headers: { Cookie: jar.header() },
  });
  jar.absorb(res);
  if (!jar.has('SPRING-SESSION-ID')) return { authorized: false, message: 'Boss 未返回会话（HTTP ' + res.status + '）' };
  const cookies = jar.list().filter((c) => c.name !== 'token');
  saveBossSessionFromCookieArray(cookies);
  return { authorized: true };
}

async function finish(jar: CookieJar, account: string): Promise<SsoLoginOk> {
  const [bi, boss] = await Promise.all([exchangeBi(jar).catch((err: Error) => ({ authorized: false, message: err.message })), exchangeBoss(jar).catch((err: Error) => ({ authorized: false, message: err.message }))]);
  log.info({ account, bi: bi.authorized, boss: boss.authorized }, 'SSO 账号登录完成');
  return { ok: true, account, bi, boss };
}

/** 账号 + 密码登录。成功即把 BI 与 Boss 会话一起写进本机。 */
export async function ssoAccountLogin(account: string, password: string): Promise<SsoLoginResult> {
  sweepPending();
  const jar = new CookieJar();
  const signin = await postSso('/v2/user/signin', jar, {
    username: account,
    password: encryptPassword(password),
    remember_me: false,
    next: '',
  });
  const body = signin.json ?? {};
  if (body.success === true) return finish(jar, account);

  const two = readTwoStep(body);
  if (two) {
    pending.set(two.id, { jar, account, createdAt: Date.now() });
    return {
      ok: false,
      needTwoStep: true,
      twoStepId: two.id,
      methods: two.methods,
      phoneMask: two.phoneMask,
      message: typeof body.msg === 'string' ? body.msg : '需要二次验证',
    };
  }

  const message = typeof body.msg === 'string' && body.msg ? body.msg : '登录失败（HTTP ' + signin.status + '）';
  return { ok: false, message, shouldPassCaptcha: body.should_pass_captcha === true };
}

/** 发送二次验证码（短信 / 企业微信）。字段按 SSO 2step 组件的请求体拼，多余字段服务端会忽略。 */
export async function ssoSendCode(twoStepId: string, method: 'sms' | 'wx' | string, phone?: string): Promise<{ ok: boolean; message: string }> {
  const item = pending.get(twoStepId);
  if (!item) return { ok: false, message: '二次验证已过期，请重新登录' };
  const path = method === 'wx' ? '/v2/oauth2/2step/wxMs' : '/v2/oauth2/2step/sms';
  const body: Record<string, unknown> = { two_step_id: twoStepId, twoStepId };
  if (phone) { body.phone = phone; body.phone_number = phone; }
  const res = await postSso(path, item.jar, body);
  const ok = res.json?.success === true || res.status === 200;
  return { ok, message: (res.json?.msg as string) || (ok ? '验证码已发送' : '发送失败') };
}

/** 校验验证码；通过后继续换 BI / Boss 会话。 */
export async function ssoVerifyCode(twoStepId: string, code: string, method: 'sms' | 'wx' | string, phone?: string): Promise<SsoLoginResult> {
  const item = pending.get(twoStepId);
  if (!item) return { ok: false, message: '二次验证已过期，请重新登录' };
  const body: Record<string, unknown> = {
    two_step_id: twoStepId, twoStepId,
    code,
    type: method, way: method, method,
  };
  if (phone) { body.phone = phone; body.phone_number = phone; }
  const res = await postSso('/v2/oauth2/2step', item.jar, body);
  const success = res.json?.success === true;
  if (!success) return { ok: false, message: (res.json?.msg as string) || '验证码校验失败' };
  pending.delete(twoStepId);
  return finish(item.jar, item.account);
}

/**
 * 退路：如果人只想贴一次 Cookie，那就贴 SSO 的（login.xiaojiaoyu100.com），
 * 由这里换出 BI 与 Boss 两个会话——比贴两遍更省事，也顺带验证两条兑换链。
 */
export async function ssoAdoptSsoCookie(cookie: string): Promise<SsoLoginResult> {
  const jar = new CookieJar();
  jar.seed(cookie);
  if (!jar.has('session_ac_ex_prd') && !jar.has('sessionac-prd')) {
    return { ok: false, message: '这条 Cookie 里没有 SSO 会话，请从 login.xiaojiaoyu100.com 的请求头复制' };
  }
  return finish(jar, 'cookie');
}

