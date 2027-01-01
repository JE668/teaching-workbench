import crypto from 'node:crypto';
import { log } from '../utils/logger.js';
import { DEFAULT_ORG_ID, saveSessionFromCookieArray, type BiCookie } from './biClient.js';
import { saveBossSessionFromCookieArray } from './bossClient.js';
import { saveTeachingSessionFromToken } from '../operations/teachingSync.js';
import {
  BI_BASE as PLATFORM_BI_BASE,
  BOSS_BASE as PLATFORM_BOSS_BASE,
  SSO_BASE as PLATFORM_LOGIN_BASE,
  TEACHING_BASE as PLATFORM_TEACHING_BASE,
  unconfiguredPlatformEnv,
} from '../config/platform.js';

/**
 * 统一 SSO 账号登录 → 同时换出 BI 与 Boss 的会话。
 *
 * 登录页本身是 Vue SPA：密码先用 RSA(PKCS#1 v1.5) 加密再 POST /v2/user/signin，
 * 拿到 SSO 侧 cookie 后分别走 oauth2 授权码换 BI 的 token、Boss 的 SPRING-SESSION-ID。
 * 这里不复刻浏览器行为，只复刻这三步网络调用，所以不依赖 Playwright。
 */
const LOGIN_BASE = PLATFORM_LOGIN_BASE;
/**
 * 复刻浏览器的请求头。SSO 前面挂着 openresty + 阿里云 WAF（acw_tc），
 * 少了 UA / Referer 时授权端点会安静地 200 回登录页，什么都不报，所以这几个头必须带。
 */
const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Referer: LOGIN_BASE + '/index/user/',
};
const BI_BASE = PLATFORM_BI_BASE;
const BOSS_BASE = PLATFORM_BOSS_BASE;
const TEACHING_BASE = PLATFORM_TEACHING_BASE;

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

/** 一次登录过程中的 cookie 罐：SSO 的会话 cookie 要一路带到 BI / Boss 的授权端点。
 *
 * 按「名字 + Path」存，而不是按名字写成 Map：SSO 会在不同 Path 上下发同名会话 cookie
 * （例如 /index 与 / 各一份），浏览器两份都留、按请求路径各带一份，只留最后一份就可能带错。
 */
interface JarEntry {
  name: string;
  value: string;
  path: string;
}

class CookieJar {
  private jar: JarEntry[] = [];

  private put(name: string, value: string, path: string): void {
    const idx = this.jar.findIndex((c) => c.name === name && c.path === path);
    if (idx >= 0) this.jar[idx] = { name, value, path };
    else this.jar.push({ name, value, path });
  }

  /** 吸收响应里的 Set-Cookie；requestPath 用来补默认 Path；返回「名字(值长度)」供诊断。 */
  absorb(res: Response, requestPath = '/'): string[] {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const seen: string[] = [];
    for (const raw of list) {
      const parts = raw.split(';');
      const pair = parts[0];
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      let path = '';
      for (const attr of parts.slice(1)) {
        const eq = attr.indexOf('=');
        if (eq <= 0) continue;
        if (attr.slice(0, eq).trim().toLowerCase() === 'path') path = attr.slice(eq + 1).trim();
      }
      if (!path) {
        const cut = requestPath.lastIndexOf('/');
        path = cut > 0 ? requestPath.slice(0, cut) : '/';
      }
      this.put(name, value, path);
      seen.push(name + '(' + value.length + ')' + (path !== '/' ? '@' + path : ''));
    }
    return seen;
  }

  /** 只带路径匹配的那些，和浏览器的规则一致。 */
  header(requestPath = '/'): string {
    return this.jar
      .filter((c) => {
        if (c.path === '/') return true;
        const base = c.path.endsWith('/') ? c.path.slice(0, -1) : c.path;
        return requestPath === base || requestPath.startsWith(base + '/');
      })
      .map((c) => c.name + '=' + c.value)
      .join('; ');
  }

  list(): BiCookie[] {
    return this.jar.map((c) => ({ name: c.name, value: c.value }));
  }

  has(name: string): boolean {
    return this.jar.some((c) => c.name === name);
  }

  /** 从人粘来的一整行 Cookie 里灌入（只要 SSO 那几个）。 */
  seed(header: string): void {
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name && value) this.put(name, value, '/');
    }
  }
}

export interface SsoLoginOk {
  ok: true;
  account: string;
  bi: { authorized: boolean; message?: string };
  boss: { authorized: boolean; message?: string };
  teaching: { authorized: boolean; message?: string };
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
  /** SSO 绑定手机号：短信验证码要发给它（页面上也是这么填的） */
  phone?: string;
  /** 发起这次登录的工作台账号：换出来的 BI / Boss 会话只能写到这个账号名下 */
  ownerId: number;
  createdAt: number;
  /** 双二次验证时，这条待验证会话只负责一个系统组：BI / BOSS 或教学平台 */
  scope?: SsoDualSystem;
}

const pending = new Map<string, PendingLogin>();
const PENDING_TTL_MS = 10 * 60 * 1000;

/** 一次账号登录要过两套互不相通的二次验证：BI / BOSS 一套，教学平台一套。 */
export type SsoDualSystem = 'bi_boss' | 'teaching';

interface DualLaneState {
  system: SsoDualSystem;
  status: 'pending' | 'done' | 'failed';
  twoStepId?: string;
  methods?: string[];
  phoneMask?: string;
  message?: string;
  bi?: { authorized: boolean; message?: string };
  boss?: { authorized: boolean; message?: string };
  teaching?: { authorized: boolean; message?: string };
}

interface DualTicket {
  id: string;
  ownerId: number;
  account: string;
  createdAt: number;
  lanes: DualLaneState[];
}

const dualTickets = new Map<string, DualTicket>();

/** 二次验证会话只属于发起它的账号；路由传入 userId 时校验，避免拿别人的 twoStepId 完成登录。 */
function ownPending(twoStepId: string, userId?: number): PendingLogin | undefined {
  const item = pending.get(twoStepId);
  if (!item) return undefined;
  if (userId !== undefined && item.ownerId !== userId) return undefined;
  return item;
}
/** 发码冷却按「登录系统 + 规范化账号」隔离：BI/Boss 共用 bi_boss 桶，教学平台另有自己的桶 */
const SEND_COOLDOWN_MS = 60 * 1000;
const sendCooldowns = new Map<string, number>();
let sendCooldownNow: () => number = () => Date.now();

export function resetSsoSendCooldownForTests(): void {
  sendCooldowns.clear();
  sendCooldownNow = () => Date.now();
}

/** 注入时钟，测试里无需真等 60 秒即可验证冷却到期 */
export function setSsoSendCooldownNowForTests(clock: (() => number) | null): void {
  sendCooldownNow = clock ?? (() => Date.now());
}

function sendCooldownKey(account: string, twoStepId: string, scope?: SsoDualSystem): string {
  const normalized = String(account ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase();
  // BI/Boss 共用一个桶，教学平台另一个桶：同一账号两条腿可以立刻各发一条验证码
  const lane = scope === 'teaching' ? 'teaching' : 'bi_boss';
  return normalized ? lane + ':' + normalized : lane + ':session:' + twoStepId;
}

function releaseSendCooldown(key: string, expiresAt: number): void {
  if (sendCooldowns.get(key) === expiresAt) sendCooldowns.delete(key);
}

function sweepPending(): void {
  const now = Date.now();
  for (const [key, item] of pending) if (now - item.createdAt > PENDING_TTL_MS) pending.delete(key);
  for (const [id, ticket] of dualTickets) {
    if (now - ticket.createdAt <= PENDING_TTL_MS) continue;
    dualTickets.delete(id);
    for (const lane of ticket.lanes) if (lane.twoStepId) pending.delete(lane.twoStepId);
  }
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

async function postSso(
  path: string,
  jar: CookieJar,
  body: unknown,
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const res = await fetch(LOGIN_BASE + path, {
    method: 'POST',
    headers: {
      ...BROWSER_HEADERS,
      'Content-Type': 'application/json',
      Origin: LOGIN_BASE,
      'X-Requested-With': 'XMLHttpRequest',
      Cookie: jar.header(path),
    },
    body: JSON.stringify(body),
  });
  jar.absorb(res, path);
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

/**
 * 半登录态的标志：密码过了，但 SSO 要求再做一次身份验证（短信 / 企业微信验证码）。
 * 这时 /oauth2/bi、/oauth2/boss 都会 302 到这个页面，而不是带 code 跳回业务系统。
 */
const MFA_LOCATION_HINT = '/user/info/authenticate';

function isMfaLocation(location: string): boolean {
  return location.includes(MFA_LOCATION_HINT);
}

/** 打码手机号：只用于界面提示，不参与任何请求。 */
function maskPhone(phone?: string): string | undefined {
  if (!phone) return undefined;
  return phone.length >= 7 ? phone.slice(0, 3) + '****' + phone.slice(-4) : phone;
}

/** 半登录态下拿用户名与手机号：/v2/user/data 在「身份验证」页面上就是这么取的。 */
async function ssoProfile(jar: CookieJar): Promise<{ name?: string; phone?: string }> {
  try {
    const res = await fetch(LOGIN_BASE + '/v2/user/data', {
      headers: { Cookie: jar.header('/v2/user/data'), Accept: 'application/json' },
    });
    jar.absorb(res, '/v2/user/data');
    const json = (await res.json()) as { data?: Record<string, unknown> };
    const data = (json?.data ?? {}) as Record<string, unknown>;
    return {
      name: pickString(data, ['name', 'username', 'user_name']),
      phone: pickString(data, ['phone', 'mobile', 'phone_number']),
    };
  } catch {
    return {};
  }
}

/** 最后一次兑换过程的现场：出问题时面板直接把这段贴出来，不用翻服务端日志。 */
interface ExchangeTrace {
  at: string;
  bi: string;
  boss: string;
  teaching: string;
  cookieNames: string[];
  /** 逐步记录：预热页、signin、会话确认页各自的状态与下发的 cookie，出问题时按行看 */
  steps: string[];
}

/** 最近一次兑换的现场按账号分开，避免一个账号看到另一个账号的登录诊断。 */
const lastTraces = new Map<number, ExchangeTrace>();

/** 一次登录的步骤记录，finish() 时整段落进 lastTrace。 */
let stepLog: string[] = [];

function note(step: string): void {
  stepLog.push(step);
}

export function getSsoTrace(userId = 1): ExchangeTrace | null {
  return lastTraces.get(userId) ?? null;
}

/** 上游（SSO / BI / Boss / 教学平台）网络失败时给出可读原因，不让裸 `fetch failed` 冒泡成 500。 */
function describeUpstreamError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { cause?: { code?: string } } | undefined)?.cause?.code;
  const missing = unconfiguredPlatformEnv();
  if (missing.length > 0) {
    return (
      '平台地址尚未配置（.env 缺少 ' +
      missing.join('、') +
      '，当前仍是占位地址，无法连接上游）。请在 .env 中填写后重启服务。原始错误：' +
      message
    );
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return '无法解析上游平台域名，请检查网络或 .env 里的平台地址。原始错误：' + message;
  }
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ETIMEDOUT') {
    return '无法连接上游平台，请稍后重试。原始错误：' + message;
  }
  return '请求上游平台失败：' + message;
}

interface ExchangeResult {
  authorized: boolean;
  message?: string;
  /** true = SSO 把授权请求打回「身份验证」页，必须先把二次验证做完 */
  needMfa?: boolean;
  /** 这一步看到的原始跳转/状态码，出问题时原样显示给人看 */
  raw?: string;
}

/** SSO 会话 → BI token（授权码换会话）。 */
async function exchangeBi(jar: CookieJar, ownerId: number): Promise<ExchangeResult> {
  const auth = await fetch(LOGIN_BASE + '/oauth2/bi', {
    redirect: 'manual',
    headers: {
      ...BROWSER_HEADERS,
      Referer: LOGIN_BASE + '/index/user/?next=%2Foauth2%2Fbi',
      Cookie: jar.header('/oauth2/bi'),
    },
  });
  const location = auth.headers.get('location') ?? '';
  const set = jar.absorb(auth, '/oauth2/bi');
  note(
    '/oauth2/bi → ' +
      auth.status +
      (location ? ' → ' + location : '') +
      (set.length ? '，Set-Cookie ' + set.join(',') : ''),
  );
  const code = (() => {
    try {
      return new URL(location).searchParams.get('code');
    } catch {
      return null;
    }
  })();
  if (!code) {
    if (isMfaLocation(location)) return { authorized: false, needMfa: true, message: 'SSO 要求二次身份验证' };
    return {
      authorized: false,
      message: 'SSO 没有下发 BI 授权码',
      raw: 'HTTP ' + auth.status + ' → ' + (location || '无跳转'),
    };
  }
  const res = await fetch(BI_BASE + '/api/v2.0/login?code=' + encodeURIComponent(code), {
    headers: { ...BROWSER_HEADERS, Cookie: jar.header('/api/v2.0/login') },
  });
  jar.absorb(res, '/api/v2.0/login');
  if (!jar.has('token')) return { authorized: false, message: 'BI 未返回 token', raw: 'login HTTP ' + res.status };
  const cookies = jar.list().filter((c) => c.name !== 'SPRING-SESSION-ID' && c.name !== 'acw_tc');
  saveSessionFromCookieArray(cookies, DEFAULT_ORG_ID, ownerId);
  return { authorized: true };
}

/** SSO 会话 → Boss 的 SPRING-SESSION-ID。 */
/**
 * Boss 的授权码回调：官方页面是 `/oauth2Callback?code=…`，SPA 启动后由前端调后端换会话；
 * 老的 HTTP 回调 `/eduboss/UserController/loginCallBackNew.do` 也还留着。两个都试，谁能下发
 * SPRING-SESSION-ID 就用谁，省得以后端侧改路由又挂一次。
 */
const BOSS_CALLBACKS = ['/oauth2Callback?code=', '/eduboss/UserController/loginCallBackNew.do?code='];

async function exchangeBoss(jar: CookieJar, ownerId: number): Promise<ExchangeResult> {
  const auth = await fetch(LOGIN_BASE + '/oauth2/boss', {
    redirect: 'manual',
    headers: {
      ...BROWSER_HEADERS,
      Referer: LOGIN_BASE + '/index/user/?next=%2Foauth2%2Fboss',
      Cookie: jar.header('/oauth2/boss'),
    },
  });
  const location = auth.headers.get('location') ?? '';
  const set = jar.absorb(auth, '/oauth2/boss');
  note(
    '/oauth2/boss → ' +
      auth.status +
      (location ? ' → ' + location : '') +
      (set.length ? '，Set-Cookie ' + set.join(',') : ''),
  );
  const code = (() => {
    try {
      return new URL(location).searchParams.get('code');
    } catch {
      return null;
    }
  })();
  if (!code) {
    if (isMfaLocation(location)) return { authorized: false, needMfa: true, message: 'SSO 要求二次身份验证' };
    return {
      authorized: false,
      message: 'SSO 没有下发 Boss 授权码',
      raw: 'HTTP ' + auth.status + ' → ' + (location || '无跳转'),
    };
  }
  let last = '';
  for (const callback of BOSS_CALLBACKS) {
    const callbackPath = callback.split('?')[0];
    const res = await fetch(BOSS_BASE + callback + encodeURIComponent(code), {
      redirect: 'manual',
      headers: { ...BROWSER_HEADERS, Cookie: jar.header(callbackPath) },
    });
    jar.absorb(res, callbackPath);
    last = 'HTTP ' + res.status + (res.headers.get('location') ? ' → ' + res.headers.get('location') : '');
    if (jar.has('SPRING-SESSION-ID')) {
      const cookies = jar.list().filter((c) => c.name !== 'token');
      saveBossSessionFromCookieArray(cookies, undefined, ownerId);
      return { authorized: true };
    }
  }
  return { authorized: false, message: 'Boss 未返回会话', raw: last };
}

/**
 * SSO 会话 → 教学平台的 access-token。
 * 和 BI/Boss 一样走授权码，只是回调地址在教学平台域名下，
 * 返回的是 JSON { data: { 'access-token': '…' } }，存进当前账号自己的会话文件。
 */
async function exchangeTeaching(jar: CookieJar, ownerId: number): Promise<ExchangeResult> {
  const auth = await fetch(LOGIN_BASE + '/oauth2/teaching', {
    redirect: 'manual',
    headers: {
      ...BROWSER_HEADERS,
      Referer: LOGIN_BASE + '/index/user/?next=%2Foauth2%2Fteaching',
      Cookie: jar.header('/oauth2/teaching'),
    },
  });
  const location = auth.headers.get('location') ?? '';
  const set = jar.absorb(auth, '/oauth2/teaching');
  note(
    '/oauth2/teaching → ' +
      auth.status +
      (location ? ' → ' + location : '') +
      (set.length ? '，Set-Cookie ' + set.join(',') : ''),
  );
  const code = (() => {
    try {
      return new URL(location).searchParams.get('code');
    } catch {
      return null;
    }
  })();
  if (!code) {
    if (isMfaLocation(location)) return { authorized: false, needMfa: true, message: 'SSO 要求二次身份验证' };
    return {
      authorized: false,
      message: 'SSO 没有下发教学平台授权码',
      raw: 'HTTP ' + auth.status + ' → ' + (location || '无跳转'),
    };
  }
  const callbackPath = '/tea_api/v1/oauth2/callback';
  const res = await fetch(TEACHING_BASE + callbackPath + '?code=' + encodeURIComponent(code), {
    headers: { ...BROWSER_HEADERS, Accept: 'application/json, text/plain, */*', Cookie: jar.header(callbackPath) },
  });
  jar.absorb(res, callbackPath);
  let token = '';
  try {
    const body = (await res.json()) as { data?: Record<string, unknown> | null };
    const value = body?.data?.['access-token'];
    if (typeof value === 'string') token = value.trim();
  } catch {
    // 回调没返回 JSON 时按未授权处理，诊断里带 HTTP 状态给面板排查
  }
  if (!token) return { authorized: false, message: '教学平台未返回 access-token', raw: 'callback HTTP ' + res.status };
  saveTeachingSessionFromToken(token, ownerId);
  return { authorized: true };
}

/** 把一次未完成的登录挂成待二次验证，并把手机号带出去给界面提示。 */
async function openTwoStep(
  jar: CookieJar,
  account: string,
  message: string,
  opts: { id?: string; methods?: string[]; phoneMask?: string; ownerId?: number; scope?: SsoDualSystem } = {},
): Promise<SsoLoginNeedTwoStep> {
  const profile = await ssoProfile(jar);
  const twoStepId = opts.id ?? crypto.randomUUID();
  pending.set(twoStepId, {
    jar,
    account,
    phone: profile.phone,
    ownerId: opts.ownerId ?? 1,
    createdAt: Date.now(),
    scope: opts.scope,
  });
  log.info({ account, masked: maskPhone(profile.phone) }, 'SSO 登录需要二次验证');
  return {
    ok: false,
    needTwoStep: true,
    twoStepId,
    methods: opts.methods ?? ['sms', 'wx'],
    phoneMask: maskPhone(profile.phone) ?? opts.phoneMask,
    message,
  };
}

/**
 * 先像浏览器一样把登录页拉一遍：WAF（acw_tc）与 SSO 自己的会话 cookie 都是页面下发的，
 * 空罐子直接 POST signin 虽然也能成功，但那次会话未必被授权端点认。
 */
async function ssoWarmup(jar: CookieJar): Promise<void> {
  try {
    const res = await fetch(LOGIN_BASE + '/index/user/', {
      redirect: 'follow',
      headers: { ...BROWSER_HEADERS, ...(jar.header('/index/user/') ? { Cookie: jar.header('/index/user/') } : {}) },
    });
    const set = jar.absorb(res, '/index/user/');
    note('GET /index/user/ → ' + res.status + (set.length ? '，Set-Cookie ' + set.join(',') : '，无 Set-Cookie'));
  } catch (err) {
    note('GET /index/user/ 失败：' + (err as Error).message);
  }
}

/**
 * 浏览器点「登录 BI」时，先访问 /oauth2/bi：SSO 在这次 302 里建会话并把 redirect_uri 记进去
 * （会话 cookie 解码出来就是这个字段）。之后 signin 把用户绑进同一个会话，再回 /oauth2/bi 才给 code。
 * 少了这一步，signin 建的会话没有授权上下文，回 /oauth2/bi 只会 302 回登录页。
 */
async function ssoPrimeAuthorize(jar: CookieJar, path: string): Promise<void> {
  try {
    const res = await fetch(LOGIN_BASE + path, {
      redirect: 'manual',
      headers: { ...BROWSER_HEADERS, ...(jar.header(path) ? { Cookie: jar.header(path) } : {}) },
    });
    const set = jar.absorb(res, path);
    note('预热授权 ' + path + ' → ' + res.status + (set.length ? '，Set-Cookie ' + set.join(',') : ''));
  } catch (err) {
    note('预热授权 ' + path + ' 失败：' + (err as Error).message);
  }
}
interface SessionProbe {
  ok: boolean;
  /** 一行现场：页面状态 + /v2/user/info 状态 */
  detail: string;
}

/**
 * 登录页跳转落点是 /index/user/info：那一次页面请求才是 SSO 应用建会话的地方
 * （浏览器拿到 session_ac_ex_prd 就是在这一步）。所以 signin 之后必须跟一次，
 * 否则 /oauth2/bi 会当成没登录、302 回登录页——这正是「登录成功但会话没换出来」。
 */
async function ssoSessionProbe(jar: CookieJar): Promise<SessionProbe> {
  const parts: string[] = [];
  try {
    const page = await fetch(LOGIN_BASE + '/index/user/info', {
      redirect: 'manual',
      headers: {
        ...BROWSER_HEADERS,
        ...(jar.header('/index/user/info') ? { Cookie: jar.header('/index/user/info') } : {}),
      },
    });
    const pageSet = jar.absorb(page, '/index/user/info');
    const loc = page.headers.get('location') ?? '';
    parts.push(
      '页面 ' + page.status + (loc ? ' → ' + loc : '') + (pageSet.length ? '，Set-Cookie ' + pageSet.join(',') : ''),
    );
    if (loc) {
      try {
        const followUrl = new URL(loc, LOGIN_BASE);
        const follow = await fetch(followUrl.toString(), {
          redirect: 'follow',
          headers: { ...BROWSER_HEADERS, Cookie: jar.header(followUrl.pathname) },
        });
        const followSet = jar.absorb(follow, followUrl.pathname);
        parts.push('跟随 ' + follow.status + (followSet.length ? '，Set-Cookie ' + followSet.join(',') : ''));
      } catch (err) {
        parts.push('跟随失败：' + (err as Error).message);
      }
    }
  } catch (err) {
    parts.push('页面请求失败：' + (err as Error).message);
  }

  let ok = false;
  try {
    const info = await fetch(LOGIN_BASE + '/v2/user/info', {
      redirect: 'manual',
      headers: { ...BROWSER_HEADERS, Accept: 'application/json', Cookie: jar.header('/v2/user/info') },
    });
    jar.absorb(info, '/v2/user/info');
    const text = await info.text();
    ok = info.status === 200;
    let name = '';
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      const data = (json.data ?? json) as Record<string, unknown>;
      name = pickString(data, ['name', 'username', 'user_name']) ?? '';
    } catch {
      name = '';
    }
    parts.push('/v2/user/info ' + info.status + (name ? '（' + name + '）' : ''));
  } catch (err) {
    parts.push('/v2/user/info 失败：' + (err as Error).message);
  }
  const detail = parts.join('｜');
  note(detail);
  return { ok, detail };
}

async function finish(
  jar: CookieJar,
  account: string,
  session: SessionProbe | undefined,
  ownerId: number,
): Promise<SsoLoginResult> {
  // 顺序而不是并发：三个授权共用同一个 SSO 会话，会话里只有一份 redirect_uri，
  // 先把 BI 换完，再让 Boss、教学平台的授权请求逐个覆盖它。
  const bi = await exchangeBi(jar, ownerId).catch((err: Error): ExchangeResult => ({
    authorized: false,
    message: err.message,
  }));
  const boss = await exchangeBoss(jar, ownerId).catch((err: Error): ExchangeResult => ({
    authorized: false,
    message: err.message,
  }));
  const teaching = await exchangeTeaching(jar, ownerId).catch((err: Error): ExchangeResult => ({
    authorized: false,
    message: err.message,
  }));
  const trace: ExchangeTrace = {
    at: new Date().toISOString(),
    bi: bi.raw ?? (bi.authorized ? 'ok' : 'unknown'),
    boss: boss.raw ?? (boss.authorized ? 'ok' : 'unknown'),
    teaching: teaching.raw ?? (teaching.authorized ? 'ok' : 'unknown'),
    cookieNames: jar.list().map((c) => c.name),
    steps: [...stepLog],
  };
  lastTraces.set(ownerId, trace);
  if (bi.needMfa || boss.needMfa || teaching.needMfa) {
    log.warn(trace, 'SSO 登录停在身份验证页');
    return openTwoStep(jar, account, '账号密码正确，但这次登录 SSO 要求再做一次身份验证', { ownerId });
  }
  // 会话没被 /v2/user/info 认下来时，两侧一定都拿不到授权码，把根因顶到话术最前面，
  // 否则界面只会看到「BI 没有下发授权码 / Boss 没有下发授权码」这种末端症状。
  const unauth = session && !session.ok;
  const prefix =
    unauth && session
      ? 'SSO 没有认可这次登录（' +
        session.detail +
        '）：可用「粘贴 SSO Cookie」应急——从浏览器 F12 复制 ' +
        new URL(LOGIN_BASE).hostname +
        ' 的 Cookie，会话同样是这套链路换出来的。原始报错：'
      : '';
  log.info(
    { account, bi: bi.authorized, boss: boss.authorized, teaching: teaching.authorized, trace },
    'SSO 账号登录完成',
  );
  return {
    ok: true,
    account,
    bi: { authorized: bi.authorized, message: bi.authorized ? undefined : prefix + (bi.message ?? 'BI 未授权') },
    boss: {
      authorized: boss.authorized,
      message: boss.authorized ? undefined : prefix + (boss.message ?? 'Boss 未授权'),
    },
    teaching: {
      authorized: teaching.authorized,
      message: teaching.authorized ? undefined : prefix + (teaching.message ?? '教学平台未授权'),
    },
  };
}

/** 账号 + 密码登录。成功即把 BI 与 Boss 会话一起写进本机。 */
export async function ssoAccountLogin(account: string, password: string, ownerId = 1): Promise<SsoLoginResult> {
  sweepPending();
  stepLog = [];
  const jar = new CookieJar();
  await ssoWarmup(jar);
  await ssoPrimeAuthorize(jar, '/oauth2/bi');
  let signin: Awaited<ReturnType<typeof postSso>>;
  try {
    signin = await postSso('/v2/user/signin', jar, {
      username: account,
      password: encryptPassword(password),
      remember_me: false,
      next: '',
    });
  } catch (err) {
    const message = '登录请求失败：' + describeUpstreamError(err);
    note(message);
    return { ok: false, message };
  }
  const body = signin.json ?? {};
  note(
    'POST /v2/user/signin → ' +
      signin.status +
      ' success=' +
      String(body.success) +
      (typeof body.msg === 'string' && body.msg ? '，' + body.msg : ''),
  );
  if (body.success === true) {
    note(
      'Cookie 罐：' +
        (jar
          .list()
          .map((c) => c.name + '(' + c.value.length + ')')
          .join(',') || '空'),
    );
    const session = await ssoSessionProbe(jar);
    return finish(jar, account, session, ownerId);
  }

  const two = readTwoStep(body);
  if (two) {
    // signin 自己给的 twoStepId 才是服务端认的，原样带着走
    return openTwoStep(jar, account, typeof body.msg === 'string' && body.msg ? body.msg : '需要二次验证', {
      id: two.id,
      methods: two.methods,
      phoneMask: two.phoneMask,
      ownerId,
    });
  }

  const message = typeof body.msg === 'string' && body.msg ? body.msg : '登录失败（HTTP ' + signin.status + '）';
  return { ok: false, message, shouldPassCaptcha: body.should_pass_captcha === true };
}

/**
 * 发送二次验证码。
 * SSO 的「身份验证」页是这么调的：短信 POST /v2/oauth2/2step/sms {phone}，
 * 企业微信 POST /v2/oauth2/2step/wxMs（无 body），语音 POST /v2/oauth2/2step/tts。
 */
export interface SsoSendCodeResult {
  ok: boolean;
  message: string;
  /** 冷却中或刚发送成功时返回，前端据此展示倒计时 */
  retryAfter?: number;
}

export async function ssoSendCode(
  twoStepId: string,
  method: 'sms' | 'wx' | 'tts' | string,
  phone?: string,
  userId?: number,
): Promise<SsoSendCodeResult> {
  const item = ownPending(twoStepId, userId);
  if (!item) return { ok: false, message: '二次验证已过期，请重新登录' };
  return sendPendingCode(twoStepId, item, method, phone);
}

async function sendPendingCode(
  twoStepId: string,
  item: PendingLogin,
  method: string,
  phone?: string,
): Promise<SsoSendCodeResult> {
  const target = item.phone ?? phone;
  if (method === 'sms' && !target) return { ok: false, message: '没取到 SSO 绑定的手机号，请改用企业微信验证码' };
  const path =
    method === 'wx' ? '/v2/oauth2/2step/wxMs' : method === 'tts' ? '/v2/oauth2/2step/tts' : '/v2/oauth2/2step/sms';
  const body: Record<string, unknown> = method === 'sms' ? { phone: target } : {};
  const now = sendCooldownNow();
  for (const [key, expiresAt] of sendCooldowns) if (expiresAt <= now) sendCooldowns.delete(key);
  const key = sendCooldownKey(item.account, twoStepId, item.scope);
  const existing = sendCooldowns.get(key);
  if (existing && existing > now) {
    const retryAfter = Math.max(1, Math.ceil((existing - now) / 1000));
    return { ok: false, message: '验证码发送过于频繁，请 ' + retryAfter + ' 秒后再试', retryAfter };
  }
  // 先占位再请求上游：并发点两次时只有第一次能发出去，失败再释放
  const reservedUntil = now + SEND_COOLDOWN_MS;
  sendCooldowns.set(key, reservedUntil);
  let res: Awaited<ReturnType<typeof postSso>>;
  try {
    res = await postSso(path, item.jar, body);
  } catch (err) {
    releaseSendCooldown(key, reservedUntil);
    return { ok: false, message: '验证码发送请求失败：' + describeUpstreamError(err) };
  }
  if (res.status >= 400) {
    releaseSendCooldown(key, reservedUntil);
    return { ok: false, message: (res.json?.msg as string) || '发送失败（HTTP ' + res.status + '）' };
  }
  const ok = res.json?.success !== false;
  if (!ok) {
    releaseSendCooldown(key, reservedUntil);
    return { ok: false, message: (res.json?.msg as string) || '发送失败' };
  }
  return { ok: true, message: (res.json?.msg as string) || '验证码已发送', retryAfter: SEND_COOLDOWN_MS / 1000 };
}

/**
 * 校验验证码；通过后继续换 BI / Boss 会话。
 * 短信：POST /v2/oauth2/2step {code}；企业微信：POST /v2/oauth2/2step/wxMsOAuth {code}。
 * 成功后 SSO 回 {success, redirect_uri}，浏览器就是跳 redirect_uri 才真正登录的，这里照做一次。
 */
export async function ssoVerifyCode(
  twoStepId: string,
  code: string,
  method: 'sms' | 'wx' | string,
  phone?: string,
  userId?: number,
): Promise<SsoLoginResult> {
  const item = ownPending(twoStepId, userId);
  if (!item) return { ok: false, message: '二次验证已过期，请重新登录' };
  if (item.scope) return { ok: false, message: '这次登录要分别完成两套二次验证，请回登录面板继续' };
  void phone;
  const path = method === 'wx' ? '/v2/oauth2/2step/wxMsOAuth' : '/v2/oauth2/2step';
  let res: Awaited<ReturnType<typeof postSso>>;
  try {
    res = await postSso(path, item.jar, { code });
  } catch (err) {
    return { ok: false, message: '验证码校验请求失败：' + describeUpstreamError(err) };
  }
  const body = res.json ?? {};
  if (body.success !== true) {
    return { ok: false, message: (body.msg as string) || '验证码校验失败（HTTP ' + res.status + '）' };
  }
  const redirectUri = pickString(body, ['redirect_uri', 'redirectUrl', 'next']);
  if (redirectUri) {
    try {
      const redirectUrl = new URL(redirectUri);
      const followed = await fetch(redirectUri, {
        redirect: 'follow',
        headers: { Cookie: item.jar.header(redirectUrl.pathname) },
      });
      item.jar.absorb(followed, redirectUrl.pathname);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'SSO 二次验证后的跳转失败，直接继续兑换会话');
    }
  }
  pending.delete(twoStepId);
  const session = await ssoSessionProbe(item.jar);
  return finish(item.jar, item.account, session, item.ownerId);
}

/**
 * 退路：如果人只想贴一次 Cookie，那就贴 SSO 的（见 .env 的 SSO_BASE_URL），
 * 由这里换出 BI 与 Boss 两个会话——比贴两遍更省事，也顺带验证两条兑换链。
 */
export async function ssoAdoptSsoCookie(cookie: string, ownerId = 1): Promise<SsoLoginResult> {
  const jar = new CookieJar();
  jar.seed(cookie);
  if (!jar.has('session_ac_ex_prd') && !jar.has('sessionac-prd')) {
    return {
      ok: false,
      message: '这条 Cookie 里没有 SSO 会话，请从 ' + new URL(LOGIN_BASE).hostname + ' 的请求头复制',
    };
  }
  stepLog = [];
  note(
    '手工 Cookie：' +
      jar
        .list()
        .map((c) => c.name)
        .join(','),
  );
  const session = await ssoSessionProbe(jar);
  return finish(jar, 'cookie', session, ownerId);
}
/** 二维码里要编码的内容：优先取长得像链接的字符串，其次取最长的那个串。 */
function deepFindQrPayload(node: unknown, depth = 0): string | undefined {
  if (depth > 6 || node == null) return undefined;
  if (typeof node === 'string') return node.trim().length >= 12 ? node.trim() : undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = deepFindQrPayload(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof node !== 'object') return undefined;
  const boxed = node as Record<string, unknown>;
  const preferred = [
    'qr_code_url',
    'qrCodeUrl',
    'qr_url',
    'qrcode_url',
    'qr_code',
    'qrCode',
    'qrcode',
    'qr',
    'url',
    'content',
  ];
  for (const key of preferred) {
    const found = deepFindQrPayload(boxed[key], depth + 1);
    if (found) return found;
  }
  for (const value of Object.values(boxed)) {
    const found = deepFindQrPayload(value, depth + 1);
    if (found) return found;
  }
  return undefined;
}

export interface SsoQrStart {
  ok: boolean;
  /** 二维码内容：企业微信扫码页链接或一次性票据，前端本地渲染成图 */
  payload?: string;
  /** SSO 直接把图片给我们时用它（data:image/... 或图片地址） */
  image?: string;
  message: string;
}

/**
 * 取企业微信扫码二维码。
 * SSO 的「身份验证」页在选企业微信时会先 GET /v2/oauth2/2step/wx 拿一张二维码，
 * 然后轮询 /v2/oauth2/2step/wxMs 等扫码结果——这里只搬第一步，轮询在 ssoPollQr。
 */
export async function ssoStartQr(twoStepId: string, userId?: number): Promise<SsoQrStart> {
  const item = ownPending(twoStepId, userId);
  if (!item) return { ok: false, message: '二次验证已过期，请重新登录' };
  if (item.scope) return { ok: false, message: '双二次验证不支持扫码，请使用短信或企业微信验证码' };
  let res: Response;
  try {
    res = await fetch(LOGIN_BASE + '/v2/oauth2/2step/wx', {
      headers: { ...BROWSER_HEADERS, Accept: 'application/json', Cookie: item.jar.header('/v2/oauth2/2step/wx') },
    });
  } catch (err) {
    return { ok: false, message: '取二维码失败：' + (err as Error).message };
  }
  const set = item.jar.absorb(res, '/v2/oauth2/2step/wx');
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  note('GET /v2/oauth2/2step/wx → ' + res.status + (set.length ? '，Set-Cookie ' + set.join(',') : ''));
  if (res.status === 401 || res.status === 419) {
    pending.delete(twoStepId);
    return { ok: false, message: 'SSO 会话已失效，请重新输入账号密码' };
  }
  const data = (json?.data ?? json) as Record<string, unknown> | null;
  const asImage = typeof data?.image === 'string' && /^data:image\//.test(data.image) ? data.image : undefined;
  const payload = deepFindQrPayload(data ?? text);
  if (!payload) {
    return { ok: false, message: 'SSO 没有返回二维码内容（HTTP ' + res.status + '）' };
  }
  return { ok: true, payload, image: asImage, message: '请用企业微信扫码' };
}

export type SsoQrState = 'pending' | 'scanned' | 'confirmed' | 'expired' | 'failed';

export interface SsoQrPoll {
  state: SsoQrState;
  message: string;
  /** state = confirmed 时就是最终登录结果 */
  result?: SsoLoginResult;
}

/** 从轮询响应里读状态：不同版本字段名不同，文字兜底。 */
function readQrState(json: Record<string, unknown> | null, status: number, text: string): SsoQrState {
  if (status === 401 || status === 419) return 'expired';
  if (status >= 500) return 'failed';
  const body = json ?? {};
  const data = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body;
  if (body.success === true || data.success === true) return 'confirmed';
  const scanned = data.scanned ?? data.is_scanned ?? data.isScanned ?? body.scanned;
  if (scanned === true) return 'scanned';
  const merged = [text, String(body.msg ?? ''), String(data.msg ?? ''), String(body.message ?? '')].join(' ');
  if (/过期|失效|超时|expired/i.test(merged)) return 'expired';
  if (/已扫码|扫码成功|待确认|scanned|请确认/i.test(merged)) return 'scanned';
  if (status >= 400) return 'failed';
  return 'pending';
}

/**
 * 轮询扫码结果。确认后接着换 BI / Boss 会话，返回完整登录结果。
 * 前端每 2 秒调一次；state=expired 时提示刷新二维码，state=confirmed 时关掉面板。
 */
export async function ssoPollQr(twoStepId: string, userId?: number): Promise<SsoQrPoll> {
  const item = ownPending(twoStepId, userId);
  if (!item) return { state: 'expired', message: '二次验证已过期，请重新登录' };
  if (item.scope) return { state: 'failed', message: '双二次验证不支持扫码，请使用短信或企业微信验证码' };
  if (Date.now() - item.createdAt > PENDING_TTL_MS) {
    pending.delete(twoStepId);
    return { state: 'expired', message: '二维码已过期，请刷新' };
  }
  let res: Awaited<ReturnType<typeof postSso>>;
  try {
    res = await postSso('/v2/oauth2/2step/wxMs', item.jar, {});
  } catch (err) {
    return { state: 'failed', message: '扫码状态读取失败：' + describeUpstreamError(err) };
  }
  const state = readQrState(res.json, res.status, res.text);
  note('POST /v2/oauth2/2step/wxMs → ' + res.status + '，' + state);
  if (state === 'confirmed') {
    const redirectUri = pickString(res.json ?? {}, ['redirect_uri', 'redirectUrl', 'next']);
    if (redirectUri) {
      try {
        const url = new URL(redirectUri);
        const followed = await fetch(redirectUri, {
          redirect: 'follow',
          headers: { Cookie: item.jar.header(url.pathname) },
        });
        item.jar.absorb(followed, url.pathname);
      } catch (err) {
        log.warn({ err: (err as Error).message }, '扫码确认后的跳转失败，直接继续兑换会话');
      }
    }
    pending.delete(twoStepId);
    const session = await ssoSessionProbe(item.jar);
    const result = await finish(item.jar, item.account, session, item.ownerId);
    return { state: 'confirmed', message: '扫码成功', result };
  }
  if (state === 'scanned') return { state, message: '已扫码，请在手机上确认登录' };
  if (state === 'expired') {
    pending.delete(twoStepId);
    return { state, message: '二维码已过期，请刷新' };
  }
  if (state === 'failed') return { state, message: '扫码状态读取失败，请重试' };
  return { state, message: '等待扫码' };
}

/* ====================================================================== *
 * 双二次验证登录：一次账号密码 → 两条隔离的验证 lane
 * BI / BOSS 是一条 SSO 会话，教学平台是另一条；两条各自触发、各自验证，
 * 都通过后才把三个系统的会话一起交回前端。
 * ====================================================================== */

export interface SsoDualLaneView {
  system: SsoDualSystem;
  label: string;
  status: 'pending' | 'done' | 'failed';
  twoStepId?: string;
  methods?: string[];
  phoneMask?: string;
  message?: string;
}

export interface SsoDualLoginView {
  ok: boolean;
  needTwoStep?: boolean;
  ticketId?: string;
  account?: string;
  lanes?: SsoDualLaneView[];
  bi?: { authorized: boolean; message?: string };
  boss?: { authorized: boolean; message?: string };
  teaching?: { authorized: boolean; message?: string };
  message?: string;
  shouldPassCaptcha?: boolean;
}

const DUAL_LABELS: Record<SsoDualSystem, string> = { bi_boss: 'BI / BOSS', teaching: '教学平台' };

function ownDualTicket(ticketId: string, userId?: number): DualTicket | undefined {
  const ticket = dualTickets.get(ticketId);
  if (!ticket) return undefined;
  if (userId !== undefined && ticket.ownerId !== userId) return undefined;
  return ticket;
}

function toDualLaneView(lane: DualLaneState): SsoDualLaneView {
  const view: SsoDualLaneView = { system: lane.system, label: DUAL_LABELS[lane.system], status: lane.status };
  if (lane.twoStepId) view.twoStepId = lane.twoStepId;
  if (lane.methods) view.methods = lane.methods;
  if (lane.phoneMask) view.phoneMask = lane.phoneMask;
  if (lane.message) view.message = lane.message;
  return view;
}

function dualChallengeLane(system: SsoDualSystem, challenge: SsoLoginNeedTwoStep): DualLaneState {
  return {
    system,
    status: 'pending',
    twoStepId: challenge.twoStepId,
    methods: challenge.methods,
    phoneMask: challenge.phoneMask,
    message: challenge.message,
  };
}

function exchangeFailure(err: unknown): ExchangeResult {
  return { authorized: false, message: describeUpstreamError(err) };
}

function dualAuthorized(part: ExchangeResult, fallback: string): { authorized: boolean; message?: string } {
  return { authorized: part.authorized, message: part.authorized ? undefined : (part.message ?? fallback) };
}

function dualTicketView(ticket: DualTicket): SsoDualLoginView {
  const lanes = ticket.lanes.map(toDualLaneView);
  if (ticket.lanes.some((lane) => lane.status === 'pending')) {
    return {
      ok: false,
      needTwoStep: true,
      ticketId: ticket.id,
      account: ticket.account,
      lanes,
      message: '两边都通过后一起完成登录',
    };
  }
  const biBoss = ticket.lanes.find((lane) => lane.system === 'bi_boss');
  const teaching = ticket.lanes.find((lane) => lane.system === 'teaching');
  return {
    ok: true,
    ticketId: ticket.id,
    account: ticket.account,
    lanes,
    bi: biBoss?.bi ?? { authorized: false, message: biBoss?.message ?? 'BI 未授权' },
    boss: biBoss?.boss ?? { authorized: false, message: biBoss?.message ?? 'Boss 未授权' },
    teaching: teaching?.teaching ?? { authorized: false, message: teaching?.message ?? '教学平台未授权' },
  };
}

function recordDualTrace(ownerId: number, ticket: DualTicket, prefixSteps: string[]): void {
  const biBoss = ticket.lanes.find((lane) => lane.system === 'bi_boss');
  const teaching = ticket.lanes.find((lane) => lane.system === 'teaching');
  const describe = (part: { authorized: boolean; message?: string } | undefined): string =>
    part ? (part.authorized ? 'ok' : (part.message ?? 'unknown')) : 'unknown';
  lastTraces.set(ownerId, {
    at: new Date().toISOString(),
    bi: describe(biBoss?.bi),
    boss: describe(biBoss?.boss),
    teaching: describe(teaching?.teaching),
    cookieNames: [],
    steps: [...prefixSteps, ...stepLog],
  });
}

interface DualLaneStart {
  lane?: DualLaneState;
  failure?: string;
  captcha?: boolean;
}

/** BI / BOSS 通道：signin(next='') → 会话确认 → BI、Boss 依次换会话；需要二次验证就停在一条待验证 lane 上。 */
async function beginDualBiBossLane(account: string, password: string, ownerId: number): Promise<DualLaneStart> {
  const jar = new CookieJar();
  await ssoWarmup(jar);
  await ssoPrimeAuthorize(jar, '/oauth2/bi');
  const signin = await postSso('/v2/user/signin', jar, {
    username: account,
    password: encryptPassword(password),
    remember_me: false,
    next: '',
  });
  const body = signin.json ?? {};
  note(
    'POST /v2/user/signin（BI / BOSS 通道）→ ' +
      signin.status +
      ' success=' +
      String(body.success) +
      (typeof body.msg === 'string' && body.msg ? '，' + body.msg : ''),
  );
  if (body.success === true) {
    await ssoSessionProbe(jar);
    const bi = await exchangeBi(jar, ownerId).catch(exchangeFailure);
    if (bi.needMfa) {
      const challenge = await openTwoStep(jar, account, '账号密码正确；BI / BOSS 还需要做一次二次验证', {
        ownerId,
        scope: 'bi_boss',
      });
      return { lane: dualChallengeLane('bi_boss', challenge) };
    }
    const boss = await exchangeBoss(jar, ownerId).catch(exchangeFailure);
    if (boss.needMfa) {
      const challenge = await openTwoStep(jar, account, '账号密码正确；BI / BOSS 还需要做一次二次验证', {
        ownerId,
        scope: 'bi_boss',
      });
      return { lane: dualChallengeLane('bi_boss', challenge) };
    }
    return {
      lane: {
        system: 'bi_boss',
        status: 'done',
        bi: dualAuthorized(bi, 'BI 未授权'),
        boss: dualAuthorized(boss, 'Boss 未授权'),
      },
    };
  }
  const two = readTwoStep(body);
  if (two) {
    // 双通道各自 pending：two_step_id 由本机生成，避免两条 lane 撞同一个本地 key
    const challenge = await openTwoStep(
      jar,
      account,
      typeof body.msg === 'string' && body.msg ? body.msg : 'BI / BOSS 需要二次验证',
      {
        methods: two.methods,
        phoneMask: two.phoneMask,
        ownerId,
        scope: 'bi_boss',
      },
    );
    return { lane: dualChallengeLane('bi_boss', challenge) };
  }
  return {
    failure: typeof body.msg === 'string' && body.msg ? body.msg : '登录失败（HTTP ' + signin.status + '）',
    captcha: body.should_pass_captcha === true,
  };
}

/** 教学通道：signin(next='/oauth2/teaching') → exchangeTeaching；单独一条 Cookie 罐，不受 BI/BOSS 是否已验证影响。 */
async function beginDualTeachingLane(account: string, password: string, ownerId: number): Promise<DualLaneState> {
  try {
    const jar = new CookieJar();
    await ssoWarmup(jar);
    const signin = await postSso('/v2/user/signin', jar, {
      username: account,
      password: encryptPassword(password),
      remember_me: false,
      next: '/oauth2/teaching',
    });
    const body = signin.json ?? {};
    note(
      'POST /v2/user/signin（教学平台通道，next=/oauth2/teaching）→ ' +
        signin.status +
        ' success=' +
        String(body.success) +
        (typeof body.msg === 'string' && body.msg ? '，' + body.msg : ''),
    );
    if (body.success === true) {
      const teaching = await exchangeTeaching(jar, ownerId).catch(exchangeFailure);
      if (teaching.needMfa) {
        const challenge = await openTwoStep(jar, account, '账号密码正确；教学平台还需要做一次二次验证', {
          ownerId,
          scope: 'teaching',
        });
        return dualChallengeLane('teaching', challenge);
      }
      const part = dualAuthorized(teaching, '教学平台未授权');
      return { system: 'teaching', status: 'done', teaching: part, message: part.message };
    }
    const two = readTwoStep(body);
    if (two) {
      const challenge = await openTwoStep(
        jar,
        account,
        typeof body.msg === 'string' && body.msg ? body.msg : '教学平台需要二次验证',
        {
          methods: two.methods,
          phoneMask: two.phoneMask,
          ownerId,
          scope: 'teaching',
        },
      );
      return dualChallengeLane('teaching', challenge);
    }
    const message =
      typeof body.msg === 'string' && body.msg ? body.msg : '教学平台登录失败（HTTP ' + signin.status + '）';
    return { system: 'teaching', status: 'failed', message, teaching: { authorized: false, message } };
  } catch (err) {
    const message = '教学平台登录请求失败：' + describeUpstreamError(err);
    return { system: 'teaching', status: 'failed', message, teaching: { authorized: false, message } };
  }
}

/**
 * 一次账号密码登录，起两条互相独立的二次验证。
 * 返回 pending lane（各自 twoStepId）；两边都过了之后才返回和三侧授权合并的完整结果。
 */
export async function ssoDualLogin(account: string, password: string, ownerId = 1): Promise<SsoDualLoginView> {
  sweepPending();
  stepLog = [];
  let laneA: DualLaneStart;
  try {
    laneA = await beginDualBiBossLane(account, password, ownerId);
  } catch (err) {
    const message = '登录请求失败：' + describeUpstreamError(err);
    note(message);
    return { ok: false, message };
  }
  if (!laneA.lane) {
    return { ok: false, message: laneA.failure ?? '登录失败', shouldPassCaptcha: laneA.captcha };
  }
  const notesA = [...stepLog];
  stepLog = [];
  const laneB = await beginDualTeachingLane(account, password, ownerId);
  const ticket: DualTicket = {
    id: crypto.randomUUID(),
    ownerId,
    account,
    createdAt: Date.now(),
    lanes: [laneA.lane, laneB],
  };
  dualTickets.set(ticket.id, ticket);
  recordDualTrace(ownerId, ticket, [...notesA, '— 教学平台通道 —']);
  stepLog = [];
  return dualTicketView(ticket);
}

/** 给某一条 lane 发验证码：两条 lane 各自 60 秒冷却，互不影响（可以一条短信、一条企业微信）。 */
export async function ssoDualSendCode(
  ticketId: string,
  system: SsoDualSystem,
  method: string,
  phone?: string,
  userId?: number,
): Promise<SsoSendCodeResult> {
  sweepPending();
  const ticket = ownDualTicket(ticketId, userId);
  if (!ticket) return { ok: false, message: '二次验证已过期，请重新登录' };
  const lane = ticket.lanes.find((item) => item.system === system);
  if (!lane) return { ok: false, message: '没有找到这个系统的二次验证' };
  if (lane.status !== 'pending' || !lane.twoStepId) {
    return { ok: false, message: lane.status === 'done' ? '这个系统已经验证过了' : '这个系统不需要二次验证' };
  }
  const item = ownPending(lane.twoStepId, userId);
  if (!item || item.scope !== system) return { ok: false, message: '二次验证已过期，请重新登录' };
  return sendPendingCode(lane.twoStepId, item, method, phone);
}

/** 校验某一条 lane 的验证码；这一条通过后换它自己的会话，两边都通过才 ok:true。 */
export async function ssoDualVerifyCode(
  ticketId: string,
  system: SsoDualSystem,
  code: string,
  method: string,
  userId?: number,
): Promise<SsoDualLoginView> {
  sweepPending();
  const ticket = ownDualTicket(ticketId, userId);
  if (!ticket) return { ok: false, message: '二次验证已过期，请重新登录' };
  const lane = ticket.lanes.find((item) => item.system === system);
  if (!lane) return { ok: false, message: '没有找到这个系统的二次验证' };
  if (lane.status !== 'pending' || !lane.twoStepId) {
    return {
      ...dualTicketView(ticket),
      message: lane.status === 'done' ? '这个系统已经验证过了' : '这个系统不需要二次验证',
    };
  }
  const item = ownPending(lane.twoStepId, userId);
  if (!item || item.scope !== system) return { ok: false, message: '二次验证已过期，请重新登录' };

  const path = method === 'wx' ? '/v2/oauth2/2step/wxMsOAuth' : '/v2/oauth2/2step';
  let res: Awaited<ReturnType<typeof postSso>>;
  try {
    res = await postSso(path, item.jar, { code });
  } catch (err) {
    return { ...dualTicketView(ticket), message: '验证码校验请求失败：' + describeUpstreamError(err) };
  }
  const body = res.json ?? {};
  if (body.success !== true) {
    const message = (body.msg as string) || '验证码校验失败（HTTP ' + res.status + '）';
    return { ok: false, needTwoStep: true, ticketId: ticket.id, lanes: ticket.lanes.map(toDualLaneView), message };
  }
  const redirectUri = pickString(body, ['redirect_uri', 'redirectUrl', 'next']);
  if (redirectUri) {
    try {
      const redirectUrl = new URL(redirectUri);
      const followed = await fetch(redirectUri, {
        redirect: 'follow',
        headers: { Cookie: item.jar.header(redirectUrl.pathname) },
      });
      item.jar.absorb(followed, redirectUrl.pathname);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'SSO 二次验证后的跳转失败，直接继续兑换会话');
    }
  }
  pending.delete(lane.twoStepId);
  stepLog = [];
  note('第 ' + (system === 'teaching' ? '二' : '一') + ' 套二次验证通过（' + DUAL_LABELS[system] + '）');
  await ssoSessionProbe(item.jar);

  if (system === 'teaching') {
    const teaching = await exchangeTeaching(item.jar, item.ownerId).catch(exchangeFailure);
    const part = dualAuthorized(teaching, '教学平台未授权');
    lane.teaching = part;
    lane.message = part.message;
  } else {
    const bi = await exchangeBi(item.jar, item.ownerId).catch(exchangeFailure);
    const boss = await exchangeBoss(item.jar, item.ownerId).catch(exchangeFailure);
    lane.bi = dualAuthorized(bi, 'BI 未授权');
    lane.boss = dualAuthorized(boss, 'Boss 未授权');
    lane.message = lane.bi.message ?? lane.boss.message;
  }
  lane.status = 'done';
  lane.twoStepId = undefined;
  recordDualTrace(ticket.ownerId, ticket, []);
  return dualTicketView(ticket);
}
