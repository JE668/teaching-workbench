/**
 * BI 同步的前端契约。
 *
 * 这里的每条规则都来自一个具体的失误场景：
 * - 只显示「已同步」不显示「多久以前」→ 人会把昨天的豆当成今天的；
 * - 把 BI 的 401 当普通失败弹出 → 用户以为要重新登录工作台，而实际上只需重新授权 BI；
 * - 同步按钮点完没有反馈 → 分不清是"还在跑"还是"没反应"，于是反复点。
 *
 * 所以状态一律收敛成 { text, tone } 三档，组件只负责画。
 */
import { api } from '../api/client';

export type BiSyncStatus = 'succeeded' | 'auth_expired' | 'failed' | 'skipped';

export interface BiSyncSummary {
  status: BiSyncStatus | null;
  message: string | null;
  statMonth: string | null;
  reportId: number | null;
  syncedAt: string | null;
  subjectRows: number;
  studentRows: number;
  durationMs: number | null;
  /** 距上次成功同步的分钟数；从未成功过为 null */
  ageMinutes: number | null;
  hasSession: boolean;
  sessionSavedAt: string | null;
  running: boolean;
  latestReportId?: number | null;
}

export interface BiSyncResult {
  status: BiSyncStatus;
  message: string;
  reportId: number | null;
  statMonth: string | null;
  subjectRows: number;
  studentRows: number;
  durationMs: number;
}

export type BiTone = 'ok' | 'warn' | 'idle';

/** 超过这个时间就把「同步于」降级成警告色：一天不回数，判断就该打折 */
const STALE_MINUTES = 24 * 60;

/** 分钟数 → 人话。null 表示从没同步成功过。 */
export function formatSyncAge(ageMinutes: number | null): string {
  if (ageMinutes === null || !Number.isFinite(ageMinutes)) return '未同步';
  if (ageMinutes < 1) return '刚刚';
  if (ageMinutes < 60) return Math.round(ageMinutes) + ' 分钟前';
  const hours = ageMinutes / 60;
  if (hours < 24) return (hours < 10 ? hours.toFixed(1) : String(Math.round(hours))) + ' 小时前';
  return Math.round(hours / 24) + ' 天前';
}

/** 同步状态 → 一句话 + 色档。优先级：没授权 > 正在跑 > 上次失败 > 太旧 > 正常。 */
export function describeSyncState(summary: BiSyncSummary | null): { text: string; tone: BiTone } {
  if (!summary) return { text: '同步状态未知', tone: 'idle' };
  if (!summary.hasSession) return { text: 'BI 未授权', tone: 'warn' };
  if (summary.running) return { text: '同步中…', tone: 'idle' };
  if (summary.status === 'auth_expired') return { text: 'BI 授权已过期', tone: 'warn' };
  if (summary.status === 'failed') return { text: '上次同步失败', tone: 'warn' };
  if (summary.ageMinutes === null) return { text: '续科/续生 未同步', tone: 'warn' };
  // 带上数据源名词：「同步于 刚刚 · 业绩 刚刚」右边有主语、左边没有，读起来像两个不同的东西
  const text = '续科/续生 ' + formatSyncAge(summary.ageMinutes);
  if (summary.ageMinutes > STALE_MINUTES) return { text, tone: 'warn' };
  return { text, tone: 'ok' };
}

/**
 * 三源状态。Excel 退场后，页面每个数字都得能追到 BI / BOSS / teaching 之一；
 * 这里只查库，不触发外呼，所以可以随页面一起刷新。
 */
export interface RenewalSourceState {
  key: 'bi' | 'boss' | 'teaching';
  label: string;
  state: 'ok' | 'stale' | 'empty' | 'auth' | 'failed';
  status: string | null;
  syncedAt: string | null;
  rows: number;
  /** 这个月库里实际有的行数（含 Excel 上传）；老接口没有这个字段时按 0 处理 */
  localRows?: number;
  detail: string;
  hasSession: boolean;
}

export interface RenewalSources {
  month: string;
  reportId: number | null;
  sources: RenewalSourceState[];
  complete: boolean;
}

export async function fetchRenewalSources(month?: string): Promise<RenewalSources> {
  return api.get<RenewalSources>('/renewal/sources' + (month ? '?month=' + encodeURIComponent(month) : ''));
}

export async function fetchBiSyncStatus(): Promise<BiSyncSummary> {
  return api.get<BiSyncSummary>('/renewal/bi/status');
}

/** 手动同步。失败时后端返回 409/502，api 层抛 Error（message 即后端话术）。 */
export async function triggerBiSync(sumMonth?: number): Promise<BiSyncResult> {
  return api.post<BiSyncResult>('/renewal/bi/sync', sumMonth ? { sumMonth } : {});
}

export async function saveBiSessionCookie(cookie: string): Promise<{ ok: boolean; probe?: { total?: number; error?: string }; summary: BiSyncSummary }> {
  return api.post('/renewal/bi/session', { cookie });
}

export async function clearBiSession(): Promise<{ ok: boolean; summary: BiSyncSummary }> {
  return api.delete('/renewal/bi/session');
}

/** 这句错误是不是「BI 会话过期」——决定要不要立刻把授权入口摆出来 */
export function isAuthExpiredError(message: string): boolean {
  return /过期|授权|401|403/.test(message);
}
// ------------------------------------------------------- Boss 实时业绩（xhboss）

export type BossSyncStatus = 'succeeded' | 'empty' | 'auth_expired' | 'failed' | 'never';

export interface BossSyncSummary {
  status: BossSyncStatus;
  message: string;
  statMonth: string | null;
  reportId: number | null;
  syncedAt: string | null;
  perfRows: number;
  totalAmount: number;
  /** 预存定金券张数 / 金额；老接口没有这两个字段时按 0 显示 */
  depositRows?: number;
  depositAmount?: number;
  durationMs: number | null;
  ageMinutes: number | null;
  hasSession: boolean;
  sessionSavedAt: string | null;
  running: boolean;
}

export interface BossSyncResult {
  status: 'succeeded' | 'empty' | 'auth_expired' | 'failed';
  message: string;
  reportId: number | null;
  statMonth: string | null;
  perfRows: number;
  totalAmount: number;
  depositRows?: number;
  depositAmount?: number;
  durationMs: number;
}

export async function fetchBossSyncStatus(): Promise<BossSyncSummary> {
  return api.get<BossSyncSummary>('/renewal/boss/status');
}

export async function triggerBossSync(statMonth?: string): Promise<BossSyncResult> {
  return api.post<BossSyncResult>('/renewal/boss/sync', statMonth ? { statMonth } : {});
}

export async function saveBossSessionCookie(cookie: string): Promise<{ ok: boolean; probe?: { records?: number; message?: string }; summary: BossSyncSummary }> {
  return api.post('/renewal/boss/session', { cookie });
}

export async function clearBossSession(): Promise<{ ok: boolean; summary: BossSyncSummary }> {
  return api.delete('/renewal/boss/session');
}

/** 业绩状态的文案：与 BI 同一套优先级，只是把名词换掉 */
export function describeBossSyncState(summary: BossSyncSummary | null): { text: string; tone: BiTone } {
  if (!summary) return { text: '业绩状态未知', tone: 'idle' };
  if (!summary.hasSession) return { text: '业绩未授权', tone: 'warn' };
  if (summary.running) return { text: '业绩同步中…', tone: 'idle' };
  if (summary.status === 'auth_expired') return { text: '业绩授权已过期', tone: 'warn' };
  if (summary.status === 'failed') return { text: '上次业绩同步失败', tone: 'warn' };
  // 0 行不是失败：早年月份没签约很正常，别用 warn 让人去重授权
  if (summary.status === 'empty') return { text: '该月没有签约业绩', tone: 'idle' };
  if (summary.status === 'never' || summary.ageMinutes === null) return { text: '业绩未同步', tone: 'warn' };
  const text = '业绩 ' + formatSyncAge(summary.ageMinutes);
  if (summary.ageMinutes > STALE_MINUTES) return { text, tone: 'warn' };
  return { text, tone: 'ok' };
}

/**
 * 账号直登：一次输入账号密码，服务端换出 BI 与 Boss 两个会话。
 *
 * 为什么仍然保留 Cookie 粘贴：SSO 可能要求短信/企业微信二次验证，
 * 那一步的字段名是逆向推断的，万一撞不上，贴 Cookie 是唯一不会把人卡死的退路。
 */
export interface SsoLoginResponse {
  ok: boolean;
  needTwoStep?: boolean;
  twoStepId?: string;
  methods?: string[];
  phoneMask?: string;
  message?: string;
  shouldPassCaptcha?: boolean;
  account?: string;
  bi?: { authorized: boolean; message?: string };
  boss?: { authorized: boolean; message?: string };
  teaching?: { authorized: boolean; message?: string };
  summary?: BiSyncSummary;
  bossSummary?: BossSyncSummary;
  /** 服务端最后一次兑换的现场（302 目标、状态码、罐里有哪些 cookie），失败时直接展示 */
  diagnostics?: SsoDiagnostics | null;
}

export interface SsoDiagnostics {
  at: string;
  bi: string;
  boss: string;
  teaching?: string;
  cookieNames: string[];
  /** 逐步现场：预热页、signin、会话确认页、/v2/user/info 各自的响应 */
  steps?: string[];
}

export async function ssoLogin(account: string, password: string, remember = true): Promise<SsoLoginResponse> {
  return api.post<SsoLoginResponse>('/renewal/sso/login', { account, password, remember });
}

export async function ssoSendCode(twoStepId: string, method: string, phone?: string): Promise<{ ok: boolean; message: string; retryAfter?: number }> {
  return api.post('/renewal/sso/2step/send', { twoStepId, method, phone });
}

export async function ssoVerifyCode(twoStepId: string, code: string, method: string, phone?: string): Promise<SsoLoginResponse> {
  return api.post<SsoLoginResponse>('/renewal/sso/2step/verify', { twoStepId, code, method, phone });
}


/**
 * 双二次验证：一次账号密码登录，BI / BOSS 与教学平台是两套彼此独立的验证。
 * 服务端返回 lanes（各自 twoStepId）；两边都通过后才给 ok:true 的三侧会话。
 */
export type SsoDualSystem = 'bi_boss' | 'teaching';

export interface SsoDualLaneView {
  system: SsoDualSystem;
  label: string;
  status: 'pending' | 'done' | 'failed';
  twoStepId?: string;
  methods?: string[];
  phoneMask?: string;
  message?: string;
}

export interface SsoDualResponse extends SsoLoginResponse {
  ticketId?: string;
  lanes?: SsoDualLaneView[];
}

export async function ssoDualLogin(account: string, password: string, remember = true): Promise<SsoDualResponse> {
  return api.post<SsoDualResponse>('/renewal/sso/dual/login', { account, password, remember });
}

export async function ssoDualSendCode(
  ticketId: string,
  system: SsoDualSystem,
  method: 'wx' | 'sms',
): Promise<{ ok: boolean; message: string; retryAfter?: number }> {
  return api.post('/renewal/sso/dual/send', { ticketId, system, method });
}

export async function ssoDualVerifyCode(
  ticketId: string,
  system: SsoDualSystem,
  code: string,
  method: 'wx' | 'sms',
): Promise<SsoDualResponse> {
  return api.post<SsoDualResponse>('/renewal/sso/dual/verify', { ticketId, system, code, method });
}



/**
 * 二次验证默认走企业微信二维码：服务端取二维码内容，前端本地画成图，
 * 人拿手机扫一下就行；短信/语音验证码留作备选（外出、手机没装企业微信时）。
 */
export interface SsoQrStart {
  ok: boolean;
  /** 二维码要编码的内容 */
  payload?: string;
  /** SSO 直接给图时用它 */
  image?: string;
  message: string;
}

export type SsoQrState = 'pending' | 'scanned' | 'confirmed' | 'expired' | 'failed';

export interface SsoQrPoll {
  state: SsoQrState;
  message: string;
  result?: SsoLoginResponse;
  summary?: BiSyncSummary;
  bossSummary?: BossSyncSummary;
}

export async function ssoStartQr(twoStepId: string): Promise<SsoQrStart> {
  return api.post<SsoQrStart>('/renewal/sso/qr/start', { twoStepId });
}

export async function ssoPollQr(twoStepId: string): Promise<SsoQrPoll> {
  return api.post<SsoQrPoll>('/renewal/sso/qr/poll', { twoStepId });
}

export interface SsoCredential {
  account: string;
  hasPassword: boolean;
  updatedAt: string | null;
}

/** 只回账号，密码永不回前端 */
export async function fetchSsoCredential(): Promise<SsoCredential | null> {
  const result = await api.get<{ credential: SsoCredential | null }>('/renewal/sso/credential');
  return result.credential;
}

export async function saveSsoCredential(account: string, password: string): Promise<SsoCredential> {
  const result = await api.put<{ credential: SsoCredential }>('/renewal/sso/credential', { account, password });
  return result.credential;
}

export async function deleteSsoCredential(): Promise<void> {
  await api.delete('/renewal/sso/credential');
}

/** 退路里的退路：贴一条 SSO Cookie，服务端换出 BI 与 Boss 两边会话。 */
export async function ssoAdoptCookie(cookie: string): Promise<SsoLoginResponse> {
  return api.post<SsoLoginResponse>('/renewal/sso/adopt', { cookie });
}

// ------------------------------------------------------- 历史回填（BI + Boss 按月补）

export type HistoryStepStatus = 'succeeded' | 'skipped' | 'empty' | 'auth_expired' | 'failed';

export interface HistoryStep {
  status: HistoryStepStatus;
  rows: number;
  message: string;
}

export interface HistoryMonthResult {
  statMonth: string;
  bi: HistoryStep;
  boss: HistoryStep;
}

export interface HistoryJob {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  total: number;
  done: number;
  intervalMs: number;
  months: HistoryMonthResult[];
  message: string;
  aborted: boolean;
}

export interface HistoryMonthRow {
  statMonth: string;
  bi: { status: string; at: string | null; rows: number } | null;
  boss: { status: string; at: string | null; rows: number } | null;
}

export interface HistoryStatus {
  job: HistoryJob;
  months: HistoryMonthRow[];
  /** BI 明细最早的一个月，后端探出来的（现在是 2022-09） */
  earliest?: string;
  /** Boss 业绩最早的一个月（现在是 2015-01）：比 BI 深 7 年，再往前系统里也没有 */
  bossEarliest?: string;
}

export async function fetchHistoryStatus(count = 12): Promise<HistoryStatus> {
  return api.get<HistoryStatus>('/renewal/history/status?count=' + count);
}

export async function triggerHistorySync(options: { months?: string[]; count?: number; all?: boolean; force?: boolean } = {}): Promise<{ started: boolean; message: string; job: HistoryJob }> {
  return api.post('/renewal/history/sync', options);
}
