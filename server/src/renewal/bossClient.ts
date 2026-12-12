import fs from 'fs';
import path from 'path';
import { env } from '../config/env.js';
import { log } from '../utils/logger.js';
import { BiAuthError, BiQueryError, type BiCookie } from './biClient.js';

/**
 * Boss 校长（xhboss.xiaojiaoyu100.com）个人业绩统计只读客户端。
 *
 * 与 BI 是两套站点、两套 cookie，但同一套 SSO：登录其中一个，另一个也能用；
 * 差别在于 Boss 的会话一定带 SPRING-SESSION-ID，而 Playwright 的 cookies() 恰好漏这一个，
 * 少它服务端只回 60 字节空壳 HTML —— 所以授权一律走「粘贴 Cookie 请求头原文」。
 *
 * 接口事实（2026-12 实测）：
 *  - GET /eduboss/ReportAction/getContractBonusStaff.do
 *  - basicOperationQueryLevelType 必填，USER + blCampusId 才出明细；
 *    GROUNP/BRENCH/CAMPUS 要么只回汇总，要么直接报「系统错误」
 *  - 日期区间最多 3 个月；rows=999 一次取全，records 才是总数
 *  - 行的 studentId 字段里装的是学生姓名，不是学号；bonusStaffId 形如
 *    "USE000000104838_莫乔汐(X103755)"，姓名与工号都在里面
 */

export const BOSS_BASE = 'https://xhboss.xiaojiaoyu100.com/eduboss';

/** 本账号所属校区：小榄龙山学习中心。换校区改这里或改会话文件里的 orgId。 */
export const DEFAULT_ORG_ID = 'ORG0000000706';

export const BOSS_SESSION_FILE = path.join(env.DATA_DIR, 'boss-session.json');

export interface BossSession {
  cookies: BiCookie[];
  savedAt: string;
  orgId: string;
}

/** 明细行的归一化结果，字段名与 renewal_live_perf 表列一一对应。 */
export interface BossPerfRow {
  person: string | null;
  personNo: string | null;
  campus: string | null;
  signStaff: string | null;
  organization: string | null;
  student: string | null;
  grade: string | null;
  contractType: string | null;
  productType: string | null;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  liveIncomeAmount: number;
  liveRefundAmount: number;
  totalAmount: number;
  bonusType: string | null;
  sourceRow: number;
}

export interface BossPerfSnapshot {
  statMonth: string;
  orgId: string;
  fetchedAt: string;
  records: number;
  rows: BossPerfRow[];
}

function readSessionFile(): BossSession | null {
  try {
    if (!fs.existsSync(BOSS_SESSION_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(BOSS_SESSION_FILE, 'utf8')) as Partial<BossSession>;
    if (!Array.isArray(raw.cookies) || raw.cookies.length === 0) return null;
    return {
      cookies: raw.cookies.filter((c): c is BiCookie => !!c && typeof c.name === 'string' && typeof c.value === 'string'),
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '',
      orgId: typeof raw.orgId === 'string' && raw.orgId ? raw.orgId : DEFAULT_ORG_ID,
    };
  } catch (error) {
    log.warn({ err: (error as Error).message }, '读取 Boss 会话文件失败，按未授权处理');
    return null;
  }
}

function writeSessionFile(session: BossSession): void {
  fs.mkdirSync(path.dirname(BOSS_SESSION_FILE), { recursive: true });
  fs.writeFileSync(BOSS_SESSION_FILE, JSON.stringify(session, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(BOSS_SESSION_FILE, 0o600);
  } catch {
    // 部分文件系统不支持 chmod，忽略即可
  }
}

export function readBossSession(): BossSession | null {
  return readSessionFile();
}

function parseCookiePairs(input: string): BiCookie[] {
  return input
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const idx = part.indexOf('=');
      if (idx <= 0) return null;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim().replace(/^"(.*)"$/, '$1');
      if (!name || name.toLowerCase() === 'cookie') return null;
      return { name, value };
    })
    .filter((c): c is BiCookie => c !== null);
}

/** 保存用户从 DevTools 复制的 Cookie 请求头原文。 */
export function saveBossSessionFromCookieHeader(cookieHeader: string, orgId = DEFAULT_ORG_ID): BossSession {
  const cookies = parseCookiePairs(cookieHeader);
  if (cookies.length === 0) throw new BiAuthError('没有解析到任何 cookie，请复制完整的 Cookie 请求头');
  const session: BossSession = { cookies, savedAt: new Date().toISOString(), orgId };
  writeSessionFile(session);
  log.info({ cookies: cookies.length, orgId }, '已保存 Boss 会话');
  return session;
}

export function saveBossSessionFromCookieArray(
  list: Array<{ name?: string; value?: string }>,
  orgId = DEFAULT_ORG_ID,
): BossSession {
  const cookies = list
    .filter((c): c is { name: string; value: string } => typeof c?.name === 'string' && typeof c?.value === 'string')
    .map((c) => ({ name: c.name.trim(), value: c.value.trim() }))
    .filter((c) => c.name.length > 0 && c.value.length > 0);
  if (cookies.length === 0) throw new BiAuthError('cookie 数组为空');
  const session: BossSession = { cookies, savedAt: new Date().toISOString(), orgId };
  writeSessionFile(session);
  return session;
}

export function clearBossSession(): void {
  try {
    if (fs.existsSync(BOSS_SESSION_FILE)) fs.unlinkSync(BOSS_SESSION_FILE);
  } catch (error) {
    log.warn({ err: (error as Error).message }, '删除 Boss 会话文件失败');
  }
}

function cookieHeaderOf(session: BossSession): string {
  return session.cookies.map((c) => c.name + '=' + c.value).join('; ');
}

export function statMonthToRange(statMonth: string, now = new Date()): { startDate: string; endDate: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(statMonth);
  if (!m) throw new BiQueryError('月份格式应为 YYYY-MM：' + statMonth);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // 服务端按北京时间判定「今天」，当月区间截止到当天，否则能取到未来日期空窗
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const isCurrent = bj.getUTCFullYear() === year && bj.getUTCMonth() + 1 === month;
  const endDay = isCurrent ? bj.getUTCDate() : lastDay;
  return {
    startDate: year + '-' + pad(month) + '-01',
    endDate: year + '-' + pad(month) + '-' + pad(Math.min(endDay, lastDay)),
  };
}

function textOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || text === 'null' || text === '-' || text === '未知') return null;
  return text;
}

function numOf(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function namePartOf(value: string | null): string | null {
  if (!value) return null;
  const idx = value.indexOf('_');
  return idx >= 0 ? value.slice(idx + 1) : value;
}

const PRODUCT_LABEL: Record<string, string> = {
  ONE_ON_ONE_COURSE: '一对一',
  ONE_ON_MANY: '一对多',
  SMALL_CLASS: '小班',
  OTHERS: '其他',
};

const CONTRACT_LABEL: Record<string, string> = {
  RE_CONTRACT: '续费合同',
  NEW_CONTRACT: '新签合同',
};

/** "USE000000104838_莫乔汐(X103755)" → { name: '莫乔汐', no: 'X103755' } */
export function parseBonusStaff(raw: unknown): { name: string | null; no: string | null } {
  const text = textOf(raw);
  if (!text) return { name: null, no: null };
  const hit = /^.*?_(.*?)\(([^()]*)\)\s*$/.exec(text);
  if (hit) return { name: hit[1].trim() || null, no: hit[2].trim() || null };
  const name = namePartOf(text) ?? '';
  // 退费行常缺业绩人员，bonusStaffId 只剩组织：`ORG0000000706_小榄龙山学习中心`。
  // 把校区名当成人会把钱记到一个不存在的学管头上，宁可留空进「未归属业绩」。
  if (/(学习中心|校区|分公司|事业部)$/.test(name)) return { name: null, no: null };
  return { name: name || null, no: null };
}

export function normalizeBonusRow(raw: Record<string, unknown>, index: number): BossPerfRow {
  const staff = parseBonusStaff(raw.bonusStaffId);
  const newAmount = numOf(raw.campusAmount_new);
  const renewAmount = numOf(raw.campusAmount_re);
  const refundAmount = numOf(raw.refundAmount);
  const liveNew = numOf(raw.liveAmount_income_new) + numOf(raw.liveAmount_income_renew);
  const liveRefund = numOf(raw.liveAmount_refund_new) + numOf(raw.liveAmount_refund_renew);
  return {
    person: staff.name,
    personNo: staff.no,
    campus: namePartOf(textOf(raw.campusId)),
    signStaff: textOf(raw.signStaffName),
    organization: textOf(raw.signStaffOrganization),
    student: textOf(raw.studentId),
    grade: textOf(raw.gradeName),
    contractType: CONTRACT_LABEL[String(raw.contractType ?? '')] ?? null,
    productType: PRODUCT_LABEL[String(raw.productType ?? '')] ?? null,
    newAmount,
    renewAmount,
    refundAmount,
    liveIncomeAmount: liveNew,
    liveRefundAmount: liveRefund,
    // 合同业绩口径：新签 + 续费 − 退费；直播合作业绩单列，不并进来（与 Excel 总表一致）
    totalAmount: Math.round((newAmount + renewAmount - refundAmount) * 100) / 100,
    bonusType: textOf(raw.sub_bonus_type),
    sourceRow: index + 2,
  };
}

const REQUEST_TIMEOUT_MS = 25_000;
const PAGE_SIZE = 999;
const MAX_PAGES = 20;

interface BossEnvelope {
  resultCode?: number;
  resultMessage?: string;
  total?: number;
  page?: number;
  records?: number;
  rows?: Array<Record<string, unknown>>;
}

async function bossRequest(session: BossSession, query: string): Promise<BossEnvelope> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const headers = new Headers();
  headers.set('Accept', 'application/json, text/javascript, */*; q=0.01');
  headers.set('X-Requested-With', 'XMLHttpRequest');
  headers.set('Referer', BOSS_BASE + '/iframeTemplate.html');
  headers.append('Cookie', cookieHeaderOf(session));
  let res: Response;
  try {
    res = await fetch(BOSS_BASE + '/ReportAction/getContractBonusStaff.do?' + query, { headers, signal: controller.signal });
  } catch (error) {
    throw new BiQueryError('请求 Boss 业绩接口失败：' + ((error as Error).message || '网络错误'));
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new BiAuthError('Boss 会话已过期，需要重新授权');
  // 未登录时 Boss 回的是 60 字节空壳 HTML，status 仍是 200
  if (/^\s*</.test(text)) throw new BiAuthError('Boss 会话已过期，需要重新授权');
  let payload: BossEnvelope;
  try {
    payload = JSON.parse(text) as BossEnvelope;
  } catch {
    throw new BiQueryError('Boss 返回了非 JSON 内容：' + text.slice(0, 120));
  }
  if (payload.resultCode !== undefined && payload.resultCode !== 0) {
    throw new BiQueryError('Boss 接口报错：' + (payload.resultMessage || '未知错误'));
  }
  return payload;
}

function buildQuery(params: Record<string, string>): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => search.set(key, value));
  return search.toString();
}

/** 探活：拉当天 1 行，能拿到 rows 且 resultCode=0 即视为会话有效。 */
export async function probeBossSession(session: BossSession, statMonth: string): Promise<{ ok: true; records: number }> {
  const range = statMonthToRange(statMonth);
  const payload = await bossRequest(session, buildQuery({
    startDate: range.startDate,
    endDate: range.endDate,
    page: '1',
    rows: '1',
    sidx: 'countTotal',
    sord: 'desc',
    basicOperationQueryLevelType: 'USER',
    blCampusId: session.orgId,
    contractType: '',
    productType: '',
    conTypeOrProType: '1',
    bonusStaffId: '',
    contractSignStaffId: '',
  }));
  return { ok: true, records: payload.records ?? 0 };
}

/** 拉整月明细（自动翻页，rows=999/页）。 */
export async function fetchBossMonth(session: BossSession, statMonth: string): Promise<BossPerfSnapshot> {
  const range = statMonthToRange(statMonth);
  const collected: Array<Record<string, unknown>> = [];
  let records = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload = await bossRequest(session, buildQuery({
      startDate: range.startDate,
      endDate: range.endDate,
      page: String(page),
      rows: String(PAGE_SIZE),
      sidx: 'countTotal',
      sord: 'desc',
      basicOperationQueryLevelType: 'USER',
      blCampusId: session.orgId,
      contractType: '',
      productType: '',
      conTypeOrProType: '1',
      bonusStaffId: '',
      contractSignStaffId: '',
    }));
    const rows = payload.rows ?? [];
    records = payload.records ?? rows.length;
    collected.push(...rows);
    if (collected.length >= records || rows.length === 0) break;
  }
  const rows = collected.map((raw, index) => normalizeBonusRow(raw, index));
  return {
    statMonth,
    orgId: session.orgId,
    fetchedAt: new Date().toISOString(),
    records,
    rows,
  };
}
