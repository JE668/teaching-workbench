import fs from 'fs';
import path from 'path';
import { env } from '../config/env.js';
import { log } from '../utils/logger.js';

/**
 * 晓教育 BI（bi.xiaojiaoyu100.com）只读客户端。
 *
 * 边界：BI 只在「同步」时被调用，看板永远读本地 SQLite。
 * 这样 BI 的 SSO 会话过期只影响下一次同步，不会让看板白屏 ——
 * 看板的数据可用性不能依赖一个会过期的第三方 cookie。
 *
 * 接口事实（2026-12 实测，改代码前先读这段）：
 *  - 明细走 POST /vodka/report?reportID=X，body 含 {start,size,orderBy,select}
 *  - orderBy 必须包含 {key:'org_order'}，否则后端 SQL 报
 *    "Column 'consume_product_type_name' cannot be resolved"，
 *    HTTP 200 但 data 为空、错误只在 msg 字段里（静默空表，最难查）
 *  - size 上限实际可用 5000，BI 自己的「导出」就是前端把 size 改成 5000 再拼 xlsx
 */

export const BI_BASE = 'https://bi.xiaojiaoyu100.com/api/v2.0';

/** 本账号所属组织：小榄龙山学习中心。换校区时改这里或走 session 文件里的 orgId。 */
export const DEFAULT_ORG_ID = 'ORG0000000706';

export const BI_SESSION_FILE = path.join(env.DATA_DIR, 'bi-session.json');

export interface BiCookie {
  name: string;
  value: string;
}

export interface BiSession {
  cookies: BiCookie[];
  savedAt: string;
  orgId: string;
}

/** BI 会话失效（cookie 过期 / 被踢）。与「网络错误」区分开，前端要给重新授权入口。 */
export class BiAuthError extends Error {
  constructor(message = 'BI 会话已过期，需要重新授权') {
    super(message);
    this.name = 'BiAuthError';
  }
}

/** BI 返回 200 但业务失败（SQL 报错、参数不对）。 */
export class BiQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BiQueryError';
  }
}

export function readSession(): BiSession | null {
  try {
    if (!fs.existsSync(BI_SESSION_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(BI_SESSION_FILE, 'utf8')) as Partial<BiSession>;
    if (!Array.isArray(raw.cookies) || raw.cookies.length === 0) return null;
    return {
      cookies: raw.cookies.filter((c): c is BiCookie => !!c && typeof c.name === 'string' && typeof c.value === 'string'),
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '',
      orgId: typeof raw.orgId === 'string' && raw.orgId ? raw.orgId : DEFAULT_ORG_ID,
    };
  } catch (error) {
    log.warn({ err: (error as Error).message }, '读取 BI 会话文件失败，按未授权处理');
    return null;
  }
}

function writeSessionFile(session: BiSession): void {
  fs.mkdirSync(path.dirname(BI_SESSION_FILE), { recursive: true });
  fs.writeFileSync(BI_SESSION_FILE, JSON.stringify(session, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(BI_SESSION_FILE, 0o600);
  } catch {
    // 部分文件系统不支持 chmod，忽略即可
  }
}

/**
 * 保存会话。入参是用户从浏览器 DevTools 复制的 Cookie 请求头原文
 * （形如 "a=b; c=d; XSRF-TOKEN=..."）。
 */
export function saveSessionFromCookieHeader(cookieHeader: string, orgId = DEFAULT_ORG_ID): BiSession {
  const cookies: BiCookie[] = cookieHeader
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
  if (cookies.length === 0) throw new BiAuthError('没有解析到任何 cookie，请复制完整的 Cookie 请求头');
  const session: BiSession = { cookies, savedAt: new Date().toISOString(), orgId };
  writeSessionFile(session);
  log.info({ cookies: cookies.length, orgId }, '已保存 BI 会话');
  return session;
}

/** 删掉本地保存的 BI 会话（用户主动解绑，或 cookie 确认失效时）。 */
export function clearSession(): void {
  try {
    if (fs.existsSync(BI_SESSION_FILE)) fs.unlinkSync(BI_SESSION_FILE);
  } catch (error) {
    log.warn({ err: (error as Error).message }, '删除 BI 会话文件失败');
  }
}

/** 兼容 Playwright 导出的 [{name,value,domain,...}] 数组。 */
export function saveSessionFromCookieArray(list: Array<{ name?: string; value?: string }>, orgId = DEFAULT_ORG_ID): BiSession {
  // name / value 为空串的项拼进请求头会得到「=; 」这种畸形 Cookie，直接丢掉
  const cookies = list
    .filter((c): c is { name: string; value: string } => typeof c?.name === 'string' && typeof c?.value === 'string')
    .map((c) => ({ name: c.name.trim(), value: c.value.trim() }))
    .filter((c) => c.name.length > 0 && c.value.length > 0);
  if (cookies.length === 0) throw new BiAuthError('cookie 数组为空');
  const session: BiSession = { cookies, savedAt: new Date().toISOString(), orgId };
  writeSessionFile(session);
  return session;
}

function cookieHeaderOf(session: BiSession): string {
  return session.cookies.map((c) => c.name + '=' + c.value).join('; ');
}

/** 从 cookie 里取 XSRF-TOKEN，POST 时需要同值回填到 X-XSRF-TOKEN 头。 */
function xsrfOf(session: BiSession): string | null {
  const hit = session.cookies.find((c) => c.name === 'XSRF-TOKEN');
  return hit ? decodeURIComponent(hit.value) : null;
}

export interface BiEnvelope<T> {
  code?: number;
  msg?: string;
  data?: T[];
  total?: number;
}

const REQUEST_TIMEOUT_MS = 25_000;

async function biRequest<T>(
  session: BiSession,
  pathAndQuery: string,
  body?: unknown,
): Promise<BiEnvelope<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    Cookie: cookieHeaderOf(session)
  };
  const xsrf = xsrfOf(session);
  if (xsrf) headers['X-XSRF-TOKEN'] = xsrf;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(BI_BASE + pathAndQuery, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    throw new BiQueryError('请求 BI 失败：' + ((error as Error).message || '网络错误'));
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new BiAuthError();
  let payload: BiEnvelope<T>;
  try {
    payload = JSON.parse(text) as BiEnvelope<T>;
  } catch {
    // 未登录时 BI 会回登录页 HTML，200 也会走到这里
    if (text.includes('<html') || text.includes('<!DOCTYPE')) throw new BiAuthError();
    throw new BiQueryError('BI 返回了非 JSON 内容：' + text.slice(0, 120));
  }
  if (payload.code === 401 || payload.code === 403) throw new BiAuthError();
  return payload;
}

/** 探活：拿一条明细，能取到就说明 cookie 还有效。 */
export async function probeSession(session: BiSession, month: number): Promise<{ ok: true; total: number }> {
  const probe = await biRequest<Record<string, unknown>>(session, '/vodka/count?reportID=rptRenewSubjectDetailRtMon', {
    start: 0,
    size: 1,
    select: subjectSelect(month, session.orgId),
    orderBy: [{ key: 'sum_month', asc: false }, { key: 'org_order', asc: false }],
  });
  if (probe.msg && probe.msg.trim() && !/^success$/i.test(probe.msg.trim())) {
    throw new BiQueryError('BI 探活失败：' + probe.msg);
  }
  return { ok: true, total: Number(probe.total ?? 0) };
}

// ------------------------------------------------------------------ 报表定义

export const REPORT_SUBJECT_DETAIL = 'rptRenewSubjectDetailRtMon';
export const REPORT_FUNNEL_DETAIL = 'oooRenewStudentDetailRtMon';
export const REPORT_SUBJECT_KPI = 'rptRenewSubjectRtMon';
export const REPORT_FUNNEL_KPI = 'oooRenewCampusRtMon';

function subjectSelect(month: number, orgId: string) {
  return {
    sum_month: [month],
    org_id: [orgId],
    branch_tag_id: ['ALL_ID'],
    subject_group_type: ['大科组'],
    subject_group_id: ['ALL_ID'],
    grade_id: ['GRADE_ALL_ID'],
  };
}

function funnelSelect(month: number, orgId: string) {
  return {
    sum_month: [month],
    org_id: [orgId],
    branch_tag_id: ['ALL_ID'],
    grade_id: ['GRADE_ALL_ID'],
    staff_account: ['ALL_ID'],
    lsm_consume_stage: ['ALL_ID'],
    renew_source_id: ['ALL_ID'],
  };
}

const SUBJECT_ORDER = [
  { key: 'sum_month', asc: false },
  { key: 'org_order', asc: false },
  { key: 'teacher_id', asc: false },
  { key: 'student_name', asc: false },
];

const FUNNEL_ORDER = [
  { key: 'sum_month', asc: false },
  { key: 'org_order', asc: true },
  { key: 'staff_account', asc: true },
];

/** 明细拉全量：BI 的导出就是 size=5000，超过就分页。 */
const DETAIL_PAGE_SIZE = 5000;

async function fetchAll(
  session: BiSession,
  reportId: string,
  select: object,
  orderBy: object[],
): Promise<Array<Record<string, unknown>>> {
  const first = await biRequest<Record<string, unknown>>(session, '/vodka/report?reportID=' + reportId, {
    start: 0,
    size: DETAIL_PAGE_SIZE,
    select,
    orderBy,
  });
  if (first.msg && first.msg.trim() && !/^success$/i.test(first.msg.trim())) {
    // 这条分支就是当初那个「HTTP 200 + data 为空 + SQL 报错在 msg」的坑
    throw new BiQueryError(reportId + '：' + first.msg);
  }
  const rows = Array.isArray(first.data) ? first.data : [];
  const total = Number(first.total ?? rows.length);
  if (total <= rows.length) return rows;

  const collected = rows.slice();
  for (let start = rows.length; start < total; start += DETAIL_PAGE_SIZE) {
    const page = await biRequest<Record<string, unknown>>(session, '/vodka/report?reportID=' + reportId, {
      start,
      size: DETAIL_PAGE_SIZE,
      select,
      orderBy,
    });
    const batch = Array.isArray(page.data) ? page.data : [];
    if (batch.length === 0) break;
    collected.push(...batch);
  }
  return collected;
}

// ------------------------------------------------------------------ 归一化

/** BI 的「是/否」→ 1/0，其余（空、未知、-）→ null。未知不等于否，这个区分必须留着。 */
export function biFlagToInt(value: unknown): number | null {
  if (value === true) return 1;
  if (value === false) return 0;
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '是') return 1;
  if (text === '否') return 0;
  return null;
}

/** BI 用 'NULL_ID' / '-' / '' / '未知' 表示空，统一成 null。 */
export function biText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || text === '-' || text === 'NULL_ID' || text === 'null' || text === '未知') return null;
  return text;
}

export function biNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim().replace(/,/g, ''));
  return Number.isFinite(num) ? num : null;
}

/** '2026-12月' 或 202612 → '2026-12' */
export function biMonthToStatMonth(value: unknown): string | null {
  const text = String(value ?? '').trim();
  const dash = text.match(/^(\d{4})-(\d{1,2})/);
  if (dash) return dash[1] + '-' + String(Number(dash[2])).padStart(2, '0');
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 6) return digits.slice(0, 4) + '-' + digits.slice(4, 6);
  return null;
}

/** 当前统计月（UTC+8），返回 202612 这种数值，供 BI 的 sum_month 用。 */
export function currentSumMonth(now = new Date()): number {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000);
  return shifted.getUTCFullYear() * 100 + shifted.getUTCMonth() + 1;
}

export function sumMonthToStatMonth(sumMonth: number): string {
  return String(Math.floor(sumMonth / 100)) + '-' + String(sumMonth % 100).padStart(2, '0');
}

// ------------------------------------------------------------------ 行映射

export interface BiSubjectRow {
  studentId: string;
  studentName: string;
  teacher: string | null;
  teacherNo: string | null;
  manager: string | null;
  grade: string | null;
  subjectGroup: string | null;
  /** 大科组：BI 明细第 13 列「大科组」，是科组的上层分组（大数/大理/大文） */
  bigSubjectGroup: string | null;
  subject: string | null;
  remainingHours: number | null;
  remainingSegment: string | null;
  lastMonthSubjectStatus: string | null;
  courseProduct: string | null;
  subjectRenewed: number | null;
  renewProduct: string | null;
  renewHours: number | null;
  sourceRow: number;
}

export interface BiStudentRow {
  studentId: string;
  studentName: string;
  manager: string | null;
  grade: string | null;
  firstEnrollDate: string | null;
  enrollDays: number | null;
  coef: number | null;
  type: string | null;
  courseProduct: string | null;
  classLast1: number | null;
  classLast2: number | null;
  renewed: number | null;
  renewTime: string | null;
  sourceRow: number;
}

export function mapSubjectRow(raw: Record<string, unknown>, index: number): BiSubjectRow {
  return {
    studentId: String(raw.student_id ?? '').trim(),
    studentName: String(raw.student_name ?? '').trim(),
    teacher: biText(raw.teacher_name),
    teacherNo: biText(raw.teacher_no),
    manager: biText(raw.study_manager_name),
    grade: biText(raw.grade_name),
    subjectGroup: biText(raw.subject_group_name),
    bigSubjectGroup: biText(raw.big_subject_group_name),
    subject: biText(raw.subject_name),
    remainingHours: biNumber(raw.begin_remain_quantity),
    remainingSegment: biText(raw.consume_stage_name),
    lastMonthSubjectStatus: biText(raw.subject_status),
    courseProduct: biText(raw.consume_product_type_name),
    subjectRenewed: biFlagToInt(raw.renew_flag),
    renewProduct: biText(raw.renew_product_type_name),
    renewHours: biNumber(raw.quantity),
    sourceRow: index + 2,
  };
}

export function mapStudentRow(raw: Record<string, unknown>, index: number): BiStudentRow {
  return {
    studentId: String(raw.student_id ?? '').trim(),
    studentName: String(raw.student_name ?? '').trim(),
    manager: biText(raw.staff_name),
    grade: biText(raw.grade_name),
    firstEnrollDate: biText(raw.first_time),
    enrollDays: biNumber(raw.between_day),
    coef: biNumber(raw.weight),
    type: biText(raw.consume_flag),
    courseProduct: biText(raw.product_type_name),
    classLast1: biFlagToInt(raw.consume_1_flag),
    classLast2: biFlagToInt(raw.consume_2_flag),
    renewed: biFlagToInt(raw.renew_flag),
    renewTime: biText(raw.renew_time),
    sourceRow: index + 2,
  };
}

export interface BiSnapshot {
  sumMonth: number;
  statMonth: string;
  orgId: string;
  fetchedAt: string;
  subjectRows: BiSubjectRow[];
  studentRows: BiStudentRow[];
}

/** 拉取一个月的续科率科次明细 + 续生率学生明细。 */
export async function fetchMonthSnapshot(session: BiSession, sumMonth: number): Promise<BiSnapshot> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const [subjectRaw, studentRaw] = await Promise.all([
    fetchAll(session, REPORT_SUBJECT_DETAIL, subjectSelect(sumMonth, orgId), SUBJECT_ORDER),
    fetchAll(session, REPORT_FUNNEL_DETAIL, funnelSelect(sumMonth, orgId), FUNNEL_ORDER),
  ]);

  const subjectRows = subjectRaw
    .map((row, index) => mapSubjectRow(row, index))
    .filter((row) => row.studentId && row.studentName);
  const studentRows = studentRaw
    .map((row, index) => mapStudentRow(row, index))
    .filter((row) => row.studentId && row.studentName);

  return {
    sumMonth,
    statMonth: sumMonthToStatMonth(sumMonth),
    orgId,
    fetchedAt: new Date().toISOString(),
    subjectRows,
    studentRows,
  };
}

// ------------------------------------------------------------------ 排课（未来课）

/**
 * 排课数据总览(实时) 的学生明细。
 *
 * 为什么单独一条链路：本地 Excel 只有「已发生」的课时，未来课完全不在导出里，
 * 所以「本周该排没排」「课时快用完」这类预警只能实时问 BI。
 */
export const REPORT_PLAN_DETAIL = 'rptXhPlanCourseStudent';

/** BI 的 dt 用 '20261201$$20261208' 这种起止串，不接受 YYYY-MM-DD。 */
function biDtRange(startIso: string, endIso: string): string {
  return startIso.replace(/-/g, '') + '$$' + endIso.replace(/-/g, '');
}

function planSelect(startIso: string, endIso: string, orgId: string) {
  return {
    org_id: [orgId],
    grade_id: ['ALL_ID'],
    product_type: ['ALL_ID'],
    subject_id: ['ALL_ID'],
    teacher_id: ['ALL_ID'],
    // 排课报表的 work_type 只有「汇总」有数，传 ALL_ID 直接空
    work_type: ['汇总'],
    station_id: ['ALL_ID'],
    category_id: ['ALL_ID'],
    charge_status: ['ALL_ID'],
    product_character_id: ['ALL_ID'],
    product_group_id: ['ALL_ID'],
    dt: [biDtRange(startIso, endIso)],
  };
}

const PLAN_ORDER = [
  { key: 'dt', asc: false },
  { key: 'org_order', asc: true },
  { key: 'grade_order', asc: true },
];

export interface BiPlanRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  teacher: string | null;
  subject: string | null;
  productType: string | null;
  /** 在读 / 结课 / 停课 / 待开课；1对1 与 1对多 各一列，取有值的那列 */
  studentStatus: string | null;
  chargeStatus: string | null;
  periodName: string | null;
  courseNum: number | null;
  planHours: number | null;
  sourceRow: number;
}

export function mapPlanRow(raw: Record<string, unknown>, index: number): BiPlanRow {
  return {
    studentId: String(raw.student_id ?? '').trim(),
    studentName: String(raw.student_name ?? '').trim(),
    grade: biText(raw.grade_name),
    manager: biText(raw.study_manager_name),
    teacher: biText(raw.teacher_name),
    subject: biText(raw.plan_subject_name),
    productType: biText(raw.product_type_name),
    studentStatus: biText(raw.ooo_student_status_name) ?? biText(raw.otm_student_status_name),
    chargeStatus: biText(raw.charge_status_name),
    periodName: biText(raw.period_name),
    courseNum: biNumber(raw.plan_course_num),
    planHours: biNumber(raw.plan_hours),
    sourceRow: index + 2,
  };
}

export interface BiRemainingRow {
  studentId: string;
  studentName: string;
  subject: string | null;
  subjectStatus: string | null;
  courseProduct: string | null;
  remainingHours: number | null;
  /** current = 报表直接给了当前余额；begin = 只有月初剩余，本月课消还没扣 */
  balanceKind: 'current' | 'begin';
  sourceRow: number;
}

/**
 * 报表里可能带「当前余额」的列名候选。
 *
 * BI 这张明细的主列是 begin_remain_quantity（月初剩余），但同一张报表在不同中心
 * 配置下还会带一个实时余额列，列名没有文档。这里按顺序取第一个有值的：
 * 有就直接用真余额，没有才退回月初剩余并由上层减掉本月已过去那几周的排课。
 */
const CURRENT_BALANCE_FIELDS = [
  'remain_quantity',
  'current_remain_quantity',
  'surplus_quantity',
  'rest_quantity',
  'end_remain_quantity',
  'remaining_quantity',
];

function pickCurrentBalance(raw: Record<string, unknown>): number | null {
  for (const field of CURRENT_BALANCE_FIELDS) {
    const value = biNumber(raw[field]);
    if (value !== null) return value;
  }
  return null;
}

/**
 * 拉一个统计月的在册科次课时（续科率明细里那列剩余小时）。
 *
 * Excel 里那列就是这份数据的导出，但导出是一次性快照：表停在 11-30，本地剩余课时就
 * 永远是 11-30 的数。排课断档 / 结课预警问的是「现在还剩多少」，所以这块单独实时取。
 * 优先用报表里的当前余额列；只有月初剩余时标 begin，由上层扣掉本月已过去那几周的排课。
 */
export async function fetchMonthRemaining(
  session: BiSession,
  sumMonth = currentSumMonth(),
): Promise<BiRemainingRow[]> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const raw = await fetchAll(session, REPORT_SUBJECT_DETAIL, subjectSelect(sumMonth, orgId), SUBJECT_ORDER);
  const rows: BiRemainingRow[] = [];
  raw.forEach((row, index) => {
    const mapped = mapSubjectRow(row, index);
    if (!mapped.studentId) return;
    const current = pickCurrentBalance(row);
    rows.push({
      studentId: mapped.studentId,
      studentName: mapped.studentName,
      subject: mapped.subject,
      subjectStatus: mapped.lastMonthSubjectStatus,
      courseProduct: mapped.courseProduct,
      remainingHours: current ?? mapped.remainingHours,
      balanceKind: current === null ? 'begin' : 'current',
      sourceRow: mapped.sourceRow,
    });
  });
  return rows;
}

/** 拉一个自然周的排课明细（BI 实时）。 */
export async function fetchPlanWindow(
  session: BiSession,
  startIso: string,
  endIso: string,
): Promise<BiPlanRow[]> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const raw = await fetchAll(session, REPORT_PLAN_DETAIL, planSelect(startIso, endIso, orgId), PLAN_ORDER);
  return raw
    .map((row, index) => mapPlanRow(row, index))
    .filter((row) => row.studentId && row.studentName);
}
