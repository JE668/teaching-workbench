import fs from 'fs';
import path from 'path';
import { env } from '../config/env.js';
import { BI_BASE as PLATFORM_BI_BASE, DEFAULT_ORG_ID as PLATFORM_ORG_ID } from '../config/platform.js';
import { archiveSourceRows, scopeOfSelect } from '../operations/sourceArchive.js';
import { log } from '../utils/logger.js';
import { userSessionFile } from '../utils/userSessionPaths.js';

/**
 * 数据平台 BI 只读客户端。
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

export const BI_BASE = PLATFORM_BI_BASE + '/api/v2.0';

/** 本账号所属组织（.env 的 CAMPUS_ID，默认中性占位）。换校区时改这里或走 session 文件里的 orgId。 */
export const DEFAULT_ORG_ID = PLATFORM_ORG_ID;

/** 旧版本单账号时代的全局会话文件；只用于迁移给管理员，运行时不再读写它。 */
export const LEGACY_BI_SESSION_FILE = path.join(env.DATA_DIR, 'bi-session.json');

/** 每个账号自己的 BI 会话文件：DATA_DIR/sessions/<userId>/bi-session.json。 */
function biSessionFile(userId: number): string {
  return userSessionFile(userId, 'bi-session.json');
}

export interface BiCookie {
  name: string;
  value: string;
}

export interface BiSession {
  cookies: BiCookie[];
  savedAt: string;
  orgId: string;
  /** 该会话所属账号；readSession 会带上，归档时据此归属，不跨账号混写。 */
  ownerId?: number;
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

export function readSession(userId = 1): BiSession | null {
  try {
    const file = biSessionFile(userId);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<BiSession>;
    if (!Array.isArray(raw.cookies) || raw.cookies.length === 0) return null;
    return {
      cookies: raw.cookies.filter(
        (c): c is BiCookie => !!c && typeof c.name === 'string' && typeof c.value === 'string',
      ),
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '',
      orgId: typeof raw.orgId === 'string' && raw.orgId ? raw.orgId : DEFAULT_ORG_ID,
      ownerId: userId,
    };
  } catch (error) {
    log.warn({ err: (error as Error).message }, '读取 BI 会话文件失败，按未授权处理');
    return null;
  }
}

function writeSessionFile(session: BiSession, userId: number): void {
  const file = biSessionFile(userId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(session, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // 部分文件系统不支持 chmod，忽略即可
  }
}

/**
 * 保存会话。入参是用户从浏览器 DevTools 复制的 Cookie 请求头原文
 * （形如 "a=b; c=d; XSRF-TOKEN=..."）。
 */
export function saveSessionFromCookieHeader(cookieHeader: string, orgId = DEFAULT_ORG_ID, userId = 1): BiSession {
  const cookies: BiCookie[] = cookieHeader
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const idx = part.indexOf('=');
      if (idx <= 0) return null;
      const name = part.slice(0, idx).trim();
      const value = part
        .slice(idx + 1)
        .trim()
        .replace(/^"(.*)"$/, '$1');
      if (!name || name.toLowerCase() === 'cookie') return null;
      return { name, value };
    })
    .filter((c): c is BiCookie => c !== null);
  if (cookies.length === 0) throw new BiAuthError('没有解析到任何 cookie，请复制完整的 Cookie 请求头');
  const session: BiSession = { cookies, savedAt: new Date().toISOString(), orgId, ownerId: userId };
  writeSessionFile(session, userId);
  log.info({ cookies: cookies.length, orgId, userId }, '已保存 BI 会话');
  return session;
}

/** 删掉本地保存的 BI 会话（用户主动解绑，或 cookie 确认失效时）。 */
export function clearSession(userId = 1): void {
  try {
    const file = biSessionFile(userId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch (error) {
    log.warn({ err: (error as Error).message }, '删除 BI 会话文件失败');
  }
}

/** 兼容 Playwright 导出的 [{name,value,domain,...}] 数组。 */
export function saveSessionFromCookieArray(
  list: Array<{ name?: string; value?: string }>,
  orgId = DEFAULT_ORG_ID,
  userId = 1,
): BiSession {
  // name / value 为空串的项拼进请求头会得到「=; 」这种畸形 Cookie，直接丢掉
  const cookies = list
    .filter((c): c is { name: string; value: string } => typeof c?.name === 'string' && typeof c?.value === 'string')
    .map((c) => ({ name: c.name.trim(), value: c.value.trim() }))
    .filter((c) => c.name.length > 0 && c.value.length > 0);
  if (cookies.length === 0) throw new BiAuthError('cookie 数组为空');
  const session: BiSession = { cookies, savedAt: new Date().toISOString(), orgId, ownerId: userId };
  writeSessionFile(session, userId);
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

async function biRequest<T>(session: BiSession, pathAndQuery: string, body?: unknown): Promise<BiEnvelope<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    Cookie: cookieHeaderOf(session),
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
    orderBy: [
      { key: 'sum_month', asc: false },
      { key: 'org_order', asc: false },
    ],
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

/** 明细报表最多翻 40 页（20 万行）。防止 total 不可信时死循环。 */
const DETAIL_MAX_PAGES = 40;

/**
 * 明细拉全量。
 *
 * 两种翻页判据都要认：
 *  - total 有值（大部分报表）：按 total 翻；
 *  - total 恒为 0、只回 data（rptOooStudentSubjectStatusDetail 就是这样，2026-12-08 实测
 *    8030 行、total 字段是 0）：按「短页即到底」翻，否则只会拿到第一页 5000 行，
 *    后面 3000 多行——其中就有在读学生的余额——会被静默丢掉。
 */
async function fetchAll(
  session: BiSession,
  reportId: string,
  select: object,
  orderBy: object[],
): Promise<Array<Record<string, unknown>>> {
  const collected: Array<Record<string, unknown>> = [];
  for (let page = 0; page < DETAIL_MAX_PAGES; page += 1) {
    const res = await biRequest<Record<string, unknown>>(session, '/vodka/report?reportID=' + reportId, {
      start: page * DETAIL_PAGE_SIZE,
      size: DETAIL_PAGE_SIZE,
      select,
      orderBy,
    });
    if (page === 0 && res.msg && res.msg.trim() && !/^success$/i.test(res.msg.trim())) {
      // 这条分支就是当初那个「HTTP 200 + data 为空 + SQL 报错在 msg」的坑
      throw new BiQueryError(reportId + '：' + res.msg);
    }
    const batch = Array.isArray(res.data) ? res.data : [];
    collected.push(...batch);
    if (batch.length === 0) break;
    const total = Number(res.total ?? 0);
    if (Number.isFinite(total) && total > 0) {
      if (collected.length >= total) break;
      continue;
    }
    // total 不可信（这条报表一直回 0）时只能按「短页即到底」判断
    if (batch.length < DETAIL_PAGE_SIZE) break;
  }
  // 全量行原样归档：这是所有 BI 报表（含旧快照/目标/周报）的共同出口。
  archiveSourceRows(
    'bi',
    reportId,
    scopeOfSelect(select as Record<string, unknown>),
    collected,
    {},
    session.ownerId ?? 1,
  );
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
  /** BI 返回的 dt（YYYYMMDD → YYYY-MM-DD）；单日快照必须以此为准，不能拿同步锚点冒充 */
  planDate: string | null;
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
  const digits = String(raw.dt ?? '').replace(/\D/g, '');
  const planDate = digits.length === 8 ? digits.slice(0, 4) + '-' + digits.slice(4, 6) + '-' + digits.slice(6) : null;
  return {
    planDate,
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

/** 北京时间当天 YYYY-MM-DD（dt 只认 YYYYMMDD，这里只留一份 ISO 源） */
export function biTodayIso(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** BI 的 dt 只认 '20261208'：传 '2026-12-08' 不报错，安静地回 0 行，最难查的那类坑。 */
export function biDt(iso = biTodayIso()): string {
  return iso.slice(0, 10).replace(/-/g, '');
}

/**
 * 「学生科目状态统计-学生科目明细」——科目状态 + 科目级实时剩余小时的真源。
 *
 * 用户指路：个性化 > 个性化运营 > 学生科目状态统计。一行 = 一名学生 × 一个科目，
 * 带 dt_name（快照日）、subject_status_name（在读/停课/结课/待开课/毕业）、rest_hours。
 * 之前那套「猜当前余额列 + 月初余额按已过去几周折算」全是在没有这张表时的补丁，
 * 这张表直接给今天的余额，补丁可以清掉。
 *
 * 这张明细的筛选项是成对的：<filter>_id0（数组）+ <filter>_id_list（数组），
 * 少一个就是 400「could not find name ... in map」。目前必需 subject_status_id 与
 * study_manager_id 两对，其余是单值过滤。
 */
export const REPORT_SUBJECT_STATUS_DETAIL = 'rptOooStudentSubjectStatusDetail';

function statusDetailSelect(dt: string, orgId: string) {
  return {
    dt: [dt],
    org_id: [orgId],
    product_type: ['ALL_ID'],
    grade_id: ['ALL_ID'],
    product_character_id: ['ALL_ID'],
    branch_tag_id: ['ALL_ID'],
    subject_status_id0: ['ALL_ID'],
    subject_status_id_list: ['ALL_ID'],
    study_manager_id0: ['ALL_ID'],
    study_manager_id_list: ['ALL_ID'],
  };
}

const STATUS_ORDER = [{ key: 'org_order', asc: true }];

export interface BiSubjectStatusRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  subject: string | null;
  /** 在读 / 停课 / 结课 / 待开课 / 毕业 */
  subjectStatus: string | null;
  courseProduct: string | null;
  remainingHours: number | null;
  /** 科目状态变化时间，BI 给 20261020 这种日期数字 */
  changeDate: string | null;
  /** 快照日 YYYY-MM-DD */
  dt: string | null;
  sourceRow: number;
}

export function mapSubjectStatusRow(raw: Record<string, unknown>, index: number): BiSubjectStatusRow {
  const dtText = String(raw.dt_name ?? '')
    .trim()
    .replace(/\//g, '-');
  return {
    studentId: String(raw.student_id ?? '').trim(),
    studentName: String(raw.student_name ?? '').trim(),
    grade: biText(raw.grade_name),
    manager: biText(raw.study_manager_name),
    managerNo: biText(raw.study_manager_no),
    subject: biText(raw.subject_name),
    subjectStatus: biText(raw.subject_status_name),
    courseProduct: biText(raw.product_type_name),
    remainingHours: biNumber(raw.rest_hours),
    changeDate: biText(raw.change_date),
    dt: /^\d{4}-\d{1,2}-\d{1,2}$/.test(dtText) ? dtText : null,
    sourceRow: index + 2,
  };
}

/** 拉某一天的科目级状态 + 当前剩余小时（整校区）。 */
export async function fetchSubjectStatusLive(session: BiSession, dt = biDt()): Promise<BiSubjectStatusRow[]> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const raw = await fetchAll(session, REPORT_SUBJECT_STATUS_DETAIL, statusDetailSelect(dt, orgId), STATUS_ORDER);
  return raw.map((row, index) => mapSubjectStatusRow(row, index)).filter((row) => row.studentId);
}

/**
 * 「在册学生明细」——学生级的学校信息与总剩余小时。
 *
 * 用户指路：学生类 > 1对1&1对多学生数 > 在册学生数。一行 = 一名在册学生，
 * 带 school_name（在读学校，取最新 period_name 那天）、rest_quantity（总剩余小时，
 * 1对1 / 1对多 / 1对2 分开给）。学校信息本地 Excel 里没有，跟进名单要显示它。
 */
export const REPORT_REGISTER_STUDENT = 'rptXhOneRegisterStudent';

function registerSelect(dt: string, orgId: string) {
  return {
    dt: [dt],
    org_id: [orgId],
    product_type: ['ALL_ID'],
    grade_id: ['ALL_ID'],
    product_character_id: ['ALL_ID'],
    branch_tag_id: ['ALL_ID'],
  };
}

export interface BiRegisterStudentRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  /** 在读学校 */
  school: string | null;
  /** 在读 / 停课 / 待开课 */
  studentStatus: string | null;
  oooStatus: string | null;
  otmStatus: string | null;
  /** 总剩余小时（1对1+1对多+1对2） */
  restQuantity: number | null;
  oooRest: number | null;
  otmRest: number | null;
  ottRest: number | null;
  periodName: string | null;
  sourceRow: number;
}

export function mapRegisterStudentRow(raw: Record<string, unknown>, index: number): BiRegisterStudentRow {
  const periodText = String(raw.period_name ?? '')
    .trim()
    .replace(/\//g, '-');
  return {
    studentId: String(raw.src_student_id ?? '').trim(),
    studentName: String(raw.student_name ?? '').trim(),
    grade: biText(raw.grade_name),
    manager: biText(raw.staff_name),
    managerNo: biText(raw.employee_no),
    school: biText(raw.school_name),
    studentStatus: biText(raw.student_status_name),
    oooStatus: biText(raw.ooo_student_status_name),
    otmStatus: biText(raw.otm_student_status_name),
    restQuantity: biNumber(raw.rest_quantity),
    oooRest: biNumber(raw.ooo_rest_quantity),
    otmRest: biNumber(raw.otm_rest_quantity),
    ottRest: biNumber(raw.ott_rest_quantity),
    periodName: /^\d{4}-\d{1,2}-\d{1,2}$/.test(periodText) ? periodText : null,
    sourceRow: index + 2,
  };
}

/** 拉某一天的在册学生（学校 + 学生级总余额）。 */
export async function fetchRegisterStudents(session: BiSession, dt = biDt()): Promise<BiRegisterStudentRow[]> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const raw = await fetchAll(session, REPORT_REGISTER_STUDENT, registerSelect(dt, orgId), STATUS_ORDER);
  return raw.map((row, index) => mapRegisterStudentRow(row, index)).filter((row) => row.studentId);
}

/**
 * 「个性化辅导科次明细」——统计月里每名学生每个科目实际上了多少。
 *
 * 用户指路：个性化 > 个性化运营 > 个性化辅导科次。Excel 的课次只到导出日，
 * 这张按月实时给，用来看「这个月到底有没有在上课」，和排课计划是两件事。
 */
export const REPORT_MONTH_CONSUME = 'rptXhPersonConsumeSubjectDetailMon';

function consumeSelect(sumMonth: number, orgId: string) {
  return {
    sum_month: [String(sumMonth)],
    org_id: [orgId],
    branch_tag_id: ['ALL_ID'],
    product_type: ['ALL_ID'],
    grade_id: ['ALL_ID'],
    product_character_id: ['ALL_ID'],
  };
}

/*
 * 这张报表没有班额，也没有教师课时。
 *
 * 2026-12-09 用真实会话把 25 列全导了一遍，按字母序：
 *   area_name branch_name branch_tag_name campus_id campus_name consume_hours grade_name
 *   month_name org_order product_character_name product_type_name product_type_order
 *   promotion_consume_amount real_consume_amount student_id student_name
 *   study_manager_job_name study_manager_name study_manager_no subject_name subject_order
 *   sum_month teacher_name teacher_no total_consume_amount
 * 一行就是「一个学生、一个科目、一个老师、这一个月」，consume_hours 是学生课时。
 * 教师课时只能按授课形式折：1对1 的学生课时就是教师课时（一对一，一节课一个学生），
 * 1对多 折不动（不知道这一节几个学生，报表不给班额）。折算在 biPlan 的 1对1 / 1对多
 * 两段 SQL 里做，不在这里猜列名——候选名一个都命中不了，只会把 null 一路带到页面上。
 */

export interface BiConsumeRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  subject: string | null;
  teacher: string | null;
  teacherNo: string | null;
  /** 常规课程 / 引流课程 */
  productCharacter: string | null;
  productType: string | null;
  /** 学生课时（这一行这个学生上了多少小时） */
  consumeHours: number | null;
  /** 实际课消金额（元） */
  realAmount: number | null;
  totalAmount: number | null;
  promotionAmount: number | null;
  monthName: string | null;
  sourceRow: number;
}

export function mapConsumeRow(raw: Record<string, unknown>, index: number): BiConsumeRow {
  return {
    studentId: String(raw.student_id ?? '').trim(),
    studentName: String(raw.student_name ?? '').trim(),
    grade: biText(raw.grade_name),
    manager: biText(raw.study_manager_name),
    managerNo: biText(raw.study_manager_no),
    subject: biText(raw.subject_name),
    teacher: biText(raw.teacher_name),
    teacherNo: biText(raw.teacher_no),
    productCharacter: biText(raw.product_character_name),
    productType: biText(raw.product_type_name),
    consumeHours: biNumber(raw.consume_hours),
    realAmount: biNumber(raw.real_consume_amount),
    totalAmount: biNumber(raw.total_consume_amount),
    promotionAmount: biNumber(raw.promotion_amount),
    monthName: biText(raw.month_name),
    sourceRow: index + 2,
  };
}

/** 拉一个统计月的辅导科次明细（学生×科目×老师）。 */
export async function fetchMonthConsume(session: BiSession, sumMonth = currentSumMonth()): Promise<BiConsumeRow[]> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const raw = await fetchAll(session, REPORT_MONTH_CONSUME, consumeSelect(sumMonth, orgId), STATUS_ORDER);
  return raw.map((row, index) => mapConsumeRow(row, index)).filter((row) => row.studentId);
}

// ------------------------------------------------------------------ 通用报表读取（3S 指标）

/**
 * 报表的列定义。BI 的 /api/v2.0/struct?reportID=X 只要 reportID，不需要任何筛选参数，
 * 所以「这张报表有哪些列」在没拿到数据前就能问清楚 —— 指标按中文 Label 认，不猜 Prop。
 */
export interface BiStructColumn {
  prop: string;
  label: string;
}

/** 读报表列定义。401/403 抛 BiAuthError，业务报错抛 BiQueryError。 */
export async function fetchReportStruct(session: BiSession, reportCode: string): Promise<BiStructColumn[]> {
  const payload = await biRequest<never>(session, '/struct?reportID=' + encodeURIComponent(reportCode));
  const raw = (payload as unknown as { struct?: unknown }).struct;
  if (!Array.isArray(raw)) return [];
  const columns: BiStructColumn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const prop = typeof entry.Prop === 'string' ? entry.Prop : typeof entry.prop === 'string' ? entry.prop : '';
    const label = typeof entry.Label === 'string' ? entry.Label : typeof entry.label === 'string' ? entry.label : prop;
    if (prop) columns.push({ prop, label });
  }
  return columns;
}

export interface BiDimensionOption {
  id: string;
  name: string;
  isDefault: boolean;
}

/** 读一个 BI 维度的全部选项（含默认标记）。周报需要逐科组查询，不能只取默认项。 */
export async function fetchDimensionOptions(session: BiSession, tableId: string): Promise<BiDimensionOption[]> {
  const query = '/common/dimension?orgID=xhBoss&tableID=' + encodeURIComponent(tableId);
  const payload = await biRequest<Record<string, unknown>>(session, query);
  const list = (payload as unknown as Record<string, unknown>)[tableId + 'List'];
  if (!Array.isArray(list)) {
    throw new BiQueryError('BI 没有返回 ' + tableId + ' 维度选项' + (payload.msg ? '：' + payload.msg : ''));
  }
  return list
    .map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>) : null))
    .filter(
      (item): item is Record<string, unknown> =>
        !!item && item.id !== undefined && item.id !== null && String(item.id).trim() !== '',
    )
    .map((item) => ({
      id: String(item.id).trim(),
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : String(item.id).trim(),
      isDefault: item.isdefault === true || item.isdefault === 'true',
    }));
}

/** 读 BI 维度选项里标了 isdefault 的那一项。返学率等报表按「统计期」筛选，期号不是自然月，不能硬猜。 */
export async function fetchDimensionDefault(
  session: BiSession,
  tableId: string,
): Promise<{ id: string; name: string }> {
  const options = await fetchDimensionOptions(session, tableId);
  const chosen = options.find((item) => item.isDefault) ?? options[0];
  if (!chosen) throw new BiQueryError('BI 的 ' + tableId + ' 维度没有可用选项');
  return { id: chosen.id, name: chosen.name };
}
/** 通用报表取数：select 由调用方给（各报表必填项不同）。 */
export async function fetchReportRows(
  session: BiSession,
  reportCode: string,
  select: Record<string, unknown>,
  orderBy: object[] = STATUS_ORDER,
): Promise<Array<Record<string, unknown>>> {
  return fetchAll(session, reportCode, select, orderBy);
}

/** 拉一个自然周的排课明细（BI 实时）。 */
export async function fetchPlanWindow(session: BiSession, startIso: string, endIso: string): Promise<BiPlanRow[]> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const raw = await fetchAll(session, REPORT_PLAN_DETAIL, planSelect(startIso, endIso, orgId), PLAN_ORDER);
  return raw.map((row, index) => mapPlanRow(row, index)).filter((row) => row.studentId && row.studentName);
}

// ------------------------------------------------------------------ 激停比明细（停课 / 停课激活事件）

/**
 * 「科组科次激停比（月）」的查看 / 导出明细。
 *
 * 用户指路：个性化 > 科组管理 > 科组科次激停比（月）> 查看 / 导出。
 * 明细里有一列「状态」，取值就是「本月新增停课」「停课激活」——
 * 这是 BI 唯一直接给出「激活」的地方，也是科次流失率分子两个数的权威来源。
 *
 * 在此之前，这两个数是拿相邻两月的科目状态快照相减出来的：快照是分公司级
 * （campus 为空）、只能认出「在读↔停课」，既漏产品维度也认不出同日反复。明细把这件事讲清楚了。
 *
 * 列（struct 实测 20 列）：month_name 年月 / between_date 月起止 / area_name 省区 /
 * branch_name 分公司 / campus_name 学习中心 / branch_tag_name 分公司类型 / product_type_name 产品类型 /
 * subject_group_name 科组 / subject_name 科目 / student_id 学生编号 / student_name 学生 /
 * student_status 状态 / biz_dt_name 发生日期 / biz_week_name 所属周 / grade_name 年级 /
 * weight 系数 / study_manager_no 学管工号 / study_manager_name 学管师 / teacher_no 老师工号 / teacher_name 老师。
 */
export const REPORT_ACTIVE_STOP_DETAIL = 'subjectGroupActiveStopDetailMon';

export interface BiActiveStopRow {
  studentId: string;
  studentName: string;
  subject: string | null;
  subjectGroup: string | null;
  productType: string | null;
  /** 状态原文：本月新增停课 / 停课激活 */
  status: string;
  /** 发生日期，统一成 YYYY-MM-DD；取不到时给空串 */
  bizDate: string;
  /** 事件所属月，YYYY-MM */
  month: string | null;
  grade: string | null;
  campus: string | null;
  manager: string | null;
  teacher: string | null;
}

/** '2026年12月' / '2026-12' / '202612' → '2026-12'。 */
function normalizeMonth(value: unknown): string | null {
  const text = String(value ?? '').trim();
  const hit = text.match(/(\d{4})\D{0,3}(\d{1,2})/);
  if (!hit) return null;
  const month = Number(hit[2]);
  if (!month || month > 12) return null;
  return hit[1] + '-' + String(month).padStart(2, '0');
}

/**
 * '20261205' / '2026/12/05' / '2026-12-05 00:00:00' → '2026-12-05'。
 * 只认「完整的年月日」：'2026-12' 这种只有年月的串不能猜成 1 月 2 日。
 */
function normalizeBizDate(value: unknown): string {
  const text = String(value ?? '').trim();
  const hit = text.match(/^(\d{4})(\d{2})(\d{2})/) ?? text.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (!hit) return '';
  const month = Number(hit[2]);
  const day = Number(hit[3]);
  if (!month || month > 12 || !day || day > 31) return '';
  return hit[1] + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

export function mapActiveStopRow(raw: Record<string, unknown>): BiActiveStopRow {
  const bizDate = normalizeBizDate(raw.biz_dt_name);
  const status = String(raw.student_status ?? '').trim();
  return {
    studentId: String(raw.student_id ?? '').trim(),
    studentName: String(raw.student_name ?? '').trim(),
    subject: biText(raw.subject_name),
    subjectGroup: biText(raw.subject_group_name),
    productType: biText(raw.product_type_name),
    status,
    bizDate,
    month: normalizeMonth(raw.month_name) ?? (bizDate ? bizDate.slice(0, 7) : null),
    grade: biText(raw.grade_name),
    campus: biText(raw.campus_name),
    manager: biText(raw.study_manager_name),
    teacher: biText(raw.teacher_name),
  };
}

/**
 * 按月拉激停比明细。months 是 ['2026-10','2026-11'] 这样的区间端点（含），
 * 月报表的 sum_month 只认 '202510$$202611' 这种区间串，传单月会被后端判 401/1002。
 */
export async function fetchActiveStopDetail(session: BiSession, months: string[]): Promise<BiActiveStopRow[]> {
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const out: BiActiveStopRow[] = [];
  const seen = new Set<string>();
  // 逐月拉，不能传区间串：这张明细的 sum_month 传 '202607$$202612' 只会回第一个月
  // （2026-12-12 用真实 BI 实测：区间 6 个月只回 177 行、全是 2026-07），
  // 和聚合报表（saturation / activeStopMon / income）一次回 6 行不同。
  for (const month of [...months].sort()) {
    // 必填筛选项一个都不能少：缺 branch_tag_id / product_type / grade_id / subject_group_id / subject_id
    // 时 BI 回 HTTP 401 {"errorCode":1002,"msg":"Access Denied"}，看起来像会话过期，其实是参数不全。
    const select = {
      sum_month: [month.replace('-', '')],
      org_id: [orgId],
      branch_tag_id: ['ALL_ID'],
      product_type: ['ALL_ID'],
      grade_id: ['ALL_ID'],
      subject_group_id: ['ALL_ID'],
      subject_id: ['ALL_ID'],
    };
    let raw: Array<Record<string, unknown>>;
    try {
      raw = await fetchAll(session, REPORT_ACTIVE_STOP_DETAIL, select, [{ key: 'biz_dt_name', asc: false }]);
    } catch (error) {
      // 排序键在报表里不存在时 BI 会回 HTTP 200 + msg 报错（静默空表那个坑）。
      // 明细本身不依赖顺序，去掉 orderBy 再试一次；会话过期（BiAuthError）不重试。
      if (!(error instanceof BiQueryError)) throw error;
      raw = await fetchAll(session, REPORT_ACTIVE_STOP_DETAIL, select, []);
    }
    for (const row of raw) {
      const mapped = mapActiveStopRow(row);
      if (!mapped.studentId || !mapped.status) continue;
      // 同一学生同一科次同一天同一状态只会是一条；带上产品与老师防误合。
      const key = [
        mapped.studentId,
        mapped.subject,
        mapped.productType,
        mapped.bizDate,
        mapped.status,
        mapped.teacher,
      ].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(mapped);
    }
  }
  return out.sort((a, b) => b.bizDate.localeCompare(a.bizDate));
}
