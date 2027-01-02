import fs from 'fs';
import path from 'path';
import { env } from '../config/env.js';
import {
  DEFAULT_BRANCH_ID as PLATFORM_BRANCH_ID,
  DEFAULT_BRANCH_NAME as PLATFORM_BRANCH_NAME,
  DEFAULT_CAMPUS_NAME as PLATFORM_CAMPUS_NAME,
  DEFAULT_ORG_ID as PLATFORM_ORG_ID,
  TEACHING_BASE as PLATFORM_TEACHING_BASE,
} from '../config/platform.js';
import { log } from '../utils/logger.js';
import { renewalDb } from '../renewal/db.js';
import { writeFacts, type MetricFactDraft } from './metricSync.js';
import { recordTeachingBatch } from '../services/teachingData/persist.js';
import { userSessionFile } from '../utils/userSessionPaths.js';

/**
 * 教学平台（见 .env 的 TEACHING_BASE_URL）四张服务报表只读客户端。
 *
 * 为什么不走 microservices/teaching-data-tool：那个 Flask 服务要账号密码 + 短信二次验证，
 * 而这里只需要用户已登录浏览器的 access-token（请求头同名，36 字符），一次粘贴长期复用；
 * 落库仍由 node 写 renewal.db（Flask 与 node 同写会撞锁）。
 *
 * 接口事实（2026-12 实测）：
 *  - POST /tea_api/v1/mon/feedback/detail                课堂反馈
 *  - POST /tea_api/v1/mon/tutorplan/detail               个辅方案
 *  - POST /tea_api/v1/mon/evaluateanalysis/detail        阶段评估（按学期，无上课日期）
 *  - POST /tea_api/management/statistics/v2/1v1/prepare-leasons/details  课前备课
 * payload 必须带 baseCriteriaDto:{pageNum,pageSize}，且 sectionId/subjectId 传空串；
 * 少一个 subdivision 就回 {"code":10000010,"desc":"查询出错"}，看着像参数错、其实是登录态没带对。
 * pageSize 200 可用（默认 10，会在几百页上磨掉几分钟）。
 */

export const TEACHING_BASE = PLATFORM_TEACHING_BASE;

/** 学习中心：.env 的 CAMPUS_ID/CAMPUS_NAME/BRANCH_ID/BRANCH_NAME 可覆盖，默认中性占位。 */
export const DEFAULT_TEACHING_ORG = PLATFORM_ORG_ID;
export const DEFAULT_TEACHING_BRANCH = {
  id: PLATFORM_BRANCH_ID,
  name: PLATFORM_BRANCH_NAME,
  campus: PLATFORM_CAMPUS_NAME,
};

/** 旧版本单账号时代的全局 token 文件；只用于迁移给管理员，运行时不再读写它。 */
export const LEGACY_TEACHING_SESSION_FILE = path.join(env.DATA_DIR, 'teaching-access-token.json');

/** 每个账号自己的教学平台 token：DATA_DIR/sessions/<userId>/teaching-access-token.json。 */
function teachingSessionFile(userId: number): string {
  return userSessionFile(userId, 'teaching-access-token.json');
}

export class TeachingAuthError extends Error {}
export class TeachingQueryError extends Error {}

export interface TeachingSession {
  token: string;
  savedAt: string;
}

export type TeachingModel = 'feedback' | 'tutorplan' | 'evaluate_analysis' | 'prepare';

interface ModelDef {
  model: TeachingModel;
  label: string;
  path: string;
  columnType: string;
  /** 分母不清零时用哪一列求和 */
  mustKey?: string;
  uploadKey?: string;
  rateKey: string;
  rateLabel: string;
}

export const TEACHING_MODELS: ModelDef[] = [
  {
    model: 'feedback',
    label: '课堂反馈',
    path: '/tea_api/v1/mon/feedback/detail',
    columnType: 'course_num',
    rateKey: 'uploadRate',
    rateLabel: '完成率',
  },
  {
    model: 'tutorplan',
    label: '个辅方案',
    path: '/tea_api/v1/mon/tutorplan/detail',
    columnType: 'must_upload_num',
    mustKey: 'mustUploadNum',
    uploadKey: 'uploadNum',
    rateKey: 'tutorRate',
    rateLabel: '完成率',
  },
  {
    model: 'evaluate_analysis',
    label: '阶段评估',
    path: '/tea_api/v1/mon/evaluateanalysis/detail',
    columnType: 'must_upload_num',
    mustKey: 'mustUploadNum',
    uploadKey: 'uploadNum',
    rateKey: 'assessRate',
    rateLabel: '考核率',
  },
  {
    model: 'prepare',
    label: '课前备课',
    path: '/tea_api/management/statistics/v2/1v1/prepare-leasons/details',
    columnType: 'course_num',
    rateKey: 'uploadRate',
    rateLabel: '完成率',
  },
];

function readSessionFile(userId: number): TeachingSession | null {
  try {
    const file = teachingSessionFile(userId);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<TeachingSession>;
    const token = typeof raw.token === 'string' ? raw.token.trim() : '';
    if (token.length < 8) return null;
    return { token, savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '' };
  } catch (error) {
    log.warn({ err: (error as Error).message }, '读取教学平台会话失败，按未授权处理');
    return null;
  }
}

/** 会话文件优先，其次环境变量 TEACHING_ACCESS_TOKEN（容器里可以不动文件，只给旧单账号的 1 号管理员兜底）。 */
export function readTeachingSession(userId = 1): TeachingSession | null {
  const file = readSessionFile(userId);
  if (file) return file;
  const fromEnv = (process.env.TEACHING_ACCESS_TOKEN ?? '').trim();
  if (userId === 1 && fromEnv.length >= 8) return { token: fromEnv, savedAt: '' };
  return null;
}

export function saveTeachingSessionFromToken(token: string, userId = 1): TeachingSession {
  const clean = token
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^access-token[:=]\s*/i, '');
  if (clean.length < 8)
    throw new TeachingAuthError('没有拿到 access-token，请在 teaching 页面登录后从请求头里复制 access-token 的值');
  const session: TeachingSession = { token: clean, savedAt: new Date().toISOString() };
  const file = teachingSessionFile(userId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(session, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* 有的文件系统不支持 chmod */
  }
  log.info({ chars: clean.length, userId }, '已保存教学平台 access-token');
  return session;
}

export function clearTeachingSession(userId = 1): void {
  try {
    const file = teachingSessionFile(userId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch (error) {
    log.warn({ err: (error as Error).message }, '删除教学平台会话文件失败');
  }
}

export function monthRange(statMonth: string): { startDate: string; endDate: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(statMonth);
  if (!m) throw new TeachingQueryError('月份格式应为 YYYY-MM：' + statMonth);
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) throw new TeachingQueryError('月份超出 1–12：' + statMonth);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: statMonth + '-01',
    endDate: statMonth + '-' + String(lastDay).padStart(2, '0'),
  };
}

/** 学期：9 月–次年 1 月算第 1 学期，其余第 2 学期；学年用起始年。 */
export function schoolTermOf(statMonth: string): { schoolYear: string; term: string } {
  const [yearText, monthText] = statMonth.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const startYear = month >= 9 ? year : year - 1;
  return { schoolYear: startYear + '-' + (startYear + 1), term: month >= 9 || month === 1 ? '1' : '2' };
}

function basePayload(month: string): Record<string, unknown> {
  const { startDate, endDate } = monthRange(month);
  return {
    branchId: DEFAULT_TEACHING_BRANCH.id,
    branchName: DEFAULT_TEACHING_BRANCH.name,
    campusId: DEFAULT_TEACHING_ORG,
    campusName: DEFAULT_TEACHING_BRANCH.campus,
    sectionId: '',
    subjectId: '',
    departmentId: '',
    departmentName: '',
    startDate,
    endDate,
  };
}

const PAGE_SIZE = 200;
const MAX_PAGES = 60;

type Json = Record<string, unknown>;

async function postPage(
  handle: ModelDef,
  month: string,
  token: string,
  pageNum: number,
): Promise<{ totalPage: number; rows: Json[] }> {
  const payload: Record<string, unknown> = {
    ...basePayload(month),
    modelType: handle.model,
    columnType: handle.columnType,
    baseCriteriaDto: { pageNum, pageSize: PAGE_SIZE },
  };
  if (handle.model === 'evaluate_analysis') {
    const { schoolYear, term } = schoolTermOf(month);
    payload.schoolYear = schoolYear;
    payload.term = term;
    payload.examType = '';
  }
  let response: Response;
  try {
    response = await fetch(TEACHING_BASE + handle.path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'access-token': token },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    throw new TeachingQueryError('连不上教学平台：' + (error as Error).message);
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new TeachingAuthError('教学平台拒绝了这次请求（HTTP ' + response.status + '），access-token 多半过期了');
  }
  let body: { code?: number; desc?: string; data?: { criteria?: { totalPage?: number; result?: Json[] } } };
  try {
    body = JSON.parse(text);
  } catch {
    throw new TeachingQueryError(handle.label + ' 返回了非 JSON 内容（HTTP ' + response.status + '）');
  }
  if (body.code !== 200 && body.code !== 0) {
    const desc = body.desc ?? '未知错误';
    // 10000010「查询出错」在登录态失效时也会出现，所以带 token 的请求一律让它去重新授权，
    // 而不是提示用户改参数 —— 参数是我们自己拼的。
    if (body.code === 10000010)
      throw new TeachingAuthError('教学平台回了「' + desc + '」，通常是登录态失效，请重新粘贴 access-token');
    throw new TeachingQueryError(handle.label + ' 查询失败：' + desc);
  }
  const criteria = body.data?.criteria ?? {};
  return {
    totalPage: Number(criteria.totalPage ?? 1) || 1,
    rows: Array.isArray(criteria.result) ? criteria.result : [],
  };
}

/** 一页的身份：首页末行 + 行数。重复页的判据只能落在页上，行级去重会误杀真实的重复身份。 */
function pageSignature(rows: Json[]): string {
  if (rows.length === 0) return 'empty';
  return JSON.stringify(rows[0]) + '#' + JSON.stringify(rows[rows.length - 1]) + '#' + rows.length;
}

/**
 * 一个模型一个月的所有页。
 *
 * 两条教学平台的坑都要挡：
 *  1. totalPage 会少报 —— 2026-12 课前备课报 6 页，第 7 页还有 118 行；
 *  2. 页码超过最后一页不报错，而是把最后一页原样再回一遍 —— 照 totalPage 之外多翻就会重复。
 * 所以：翻到空页或「这一页没有一行是新的」为止，用 MAX_PAGES 兜底。
 */
export async function fetchTeachingRows(handle: ModelDef, month: string, token: string): Promise<Json[]> {
  const rows: Json[] = [];
  const seenPages = new Set<string>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const next = await postPage(handle, month, token, page);
    if (next.rows.length === 0) break;
    const signature = pageSignature(next.rows);
    if (seenPages.has(signature)) break;
    seenPages.add(signature);
    rows.push(...next.rows);
  }
  return rows;
}

function countOf(rows: Json[], key: string): number {
  let sum = 0;
  for (const row of rows) {
    const raw = row[key];
    const value =
      typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/[,\s]/g, '')) : Number.NaN;
    if (Number.isFinite(value)) sum += value;
  }
  return sum;
}

function textOf(row: Json, key: string): string {
  const raw = row[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

/** 已完成 / 已上传的状态词。教学平台用「按时完成」「线上按时备课」，逾期那档不算完成。 */
function isDone(text: string): boolean {
  return /按时|已完成|已上传|已备课/.test(text) && !/未|逾期|待/.test(text);
}

export interface TeachingMonthFacts {
  model: TeachingModel;
  label: string;
  rows: number;
  students: number;
  must: number | null;
  uploaded: number | null;
  rate: number | null;
  rateKey: string;
  rateLabel: string;
}

/** 一个月的行 → 指标。分母取不到就退回行数，并在 detail 里说清是哪一种。 */
export function teachingMonthFacts(handle: ModelDef, rows: Json[]): TeachingMonthFacts {
  const students = new Set<string>();
  for (const row of rows) {
    const name = textOf(row, 'studentName') || textOf(row, 'studentExtId');
    if (name) students.add(name);
  }
  let must: number | null = null;
  let uploaded: number | null = null;
  if (handle.mustKey && handle.uploadKey) {
    const mustSum = countOf(rows, handle.mustKey);
    must = mustSum > 0 ? mustSum : rows.length;
    uploaded = countOf(rows, handle.uploadKey);
  } else if (handle.model === 'prepare') {
    must = rows.length;
    uploaded = rows.filter((row) => isDone(textOf(row, 'prepareStateName'))).length;
  } else {
    // 课堂反馈：一行一节课，应上传 = 行数；已上传看 uploadNum
    must = rows.length;
    const uploadSum = countOf(rows, 'uploadNum');
    uploaded = uploadSum > 0 ? uploadSum : rows.filter((row) => isDone(textOf(row, 'stateName'))).length;
  }
  const rate = must && must > 0 && uploaded !== null ? uploaded / must : null;
  return {
    model: handle.model,
    label: handle.label,
    rows: rows.length,
    students: students.size,
    must,
    uploaded,
    rate,
    rateKey: handle.rateKey,
    rateLabel: handle.rateLabel,
  };
}

function writeSyncRow(
  handle: ModelDef,
  month: string,
  status: string,
  rows: number,
  message: string,
  ownerId = 1,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_metric_sync (owner_id, report_code, title, status, rows, months, columns_used, missing, message, fetched_at, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, '', '', ?, datetime('now','+8 hours'), 0)
    ON CONFLICT(owner_id, report_code) DO UPDATE SET title = excluded.title, status = excluded.status,
      rows = excluded.rows, months = excluded.months, message = excluded.message, fetched_at = excluded.fetched_at
  `,
    )
    .run(ownerId, 'teaching.' + handle.model, handle.label + '（教学平台）', status, rows, month, message);
}

export interface TeachingSyncModelResult extends TeachingMonthFacts {
  status: 'succeeded' | 'empty' | 'auth_expired' | 'failed';
  message: string;
}

export interface TeachingSyncResult {
  month: string;
  models: TeachingSyncModelResult[];
  syncedAt: string;
}

/**
 * 抓一个月四块 3S 并落库。单块失败不影响其它块，失败原因写进 message 给页面显示。
 * 同步完写 renewal_metric_sync，页脚能看出「为什么不显示数字」。
 */
export async function runTeachingSync(month: string, tokenInput?: string, ownerId = 1): Promise<TeachingSyncResult> {
  const token = (tokenInput ?? '').trim() || readTeachingSession(ownerId)?.token || '';
  if (!token)
    throw new TeachingAuthError(
      '还没有教学平台 access-token：在 teaching 页面登录后，把请求头里的 access-token 贴进来',
    );
  const results: TeachingSyncModelResult[] = [];
  for (const handle of TEACHING_MODELS) {
    try {
      const rows = await fetchTeachingRows(handle, month, token);
      const facts = teachingMonthFacts(handle, rows);
      const drafts: MetricFactDraft[] = [
        { key: 'rows', label: '明细行数', unit: 'count', value: facts.rows, rows: facts.rows },
        { key: 'students', label: '学生数', unit: 'count', value: facts.students, rows: facts.rows },
      ];
      const evaluate = handle.model === 'evaluate_analysis';
      if (facts.must !== null)
        drafts.push({
          key: 'mustUploadNum',
          label: evaluate ? '应考核科次' : '应完成',
          unit: 'count',
          value: facts.must,
          rows: facts.rows,
        });
      if (facts.uploaded !== null)
        drafts.push({
          key: 'uploadNum',
          label: evaluate ? '按时完成科次' : '已完成',
          unit: 'count',
          value: facts.uploaded,
          rows: facts.rows,
        });
      if (facts.rate !== null)
        drafts.push({
          key: facts.rateKey,
          label: facts.rateLabel,
          unit: 'pct',
          value: Math.round(facts.rate * 10000) / 100,
          rows: facts.rows,
        });
      if (rows.length === 0) {
        // 当前月（月初）教学平台通常还没出数；历史月 0 行才可能是口径或筛选问题。
        const emptyMessage =
          month === new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7)
            ? '这个月教学平台还没有数据（月初通常还没出数，稍后自动同步即可）'
            : '这个月教学平台没有数据';
        writeSyncRow(handle, month, 'empty', 0, emptyMessage, ownerId);
        results.push({ ...facts, status: 'empty', message: emptyMessage });
        continue;
      }
      // 原始全量行与批次一起归档，3S 看板以后可离线按周筛选、按科组/老师下钻。
      const range = monthRange(month);
      recordTeachingBatch(
        {
          ownerId,
          fetchId: 'auto-' + month + '-' + handle.model + '-' + Date.now(),
          modelType: handle.model,
          dept: '',
          startDate: range.startDate,
          endDate: range.endDate,
          schoolYear: '',
          term: '',
          examType: '',
          rows,
          warnings: [],
        },
        new Date().toISOString().slice(0, 10),
        { skipFacts: true },
      );
      writeFacts(null, 'teaching.' + handle.model, month, drafts, ownerId);
      writeSyncRow(
        handle,
        month,
        'succeeded',
        rows.length,
        (handle.model === 'evaluate_analysis' ? '按时完成 ' : '已完成 ') +
          (facts.uploaded ?? 0) +
          ' / ' +
          (handle.model === 'evaluate_analysis' ? '应考核 ' : '应完成 ') +
          (facts.must ?? 0),
        ownerId,
      );
      results.push({ ...facts, status: 'succeeded', message: '' });
    } catch (error) {
      const auth = error instanceof TeachingAuthError;
      const message = error instanceof Error ? error.message : String(error);
      writeSyncRow(handle, month, auth ? 'auth_expired' : 'failed', 0, message, ownerId);
      results.push({
        model: handle.model,
        label: handle.label,
        rows: 0,
        students: 0,
        must: null,
        uploaded: null,
        rate: null,
        rateKey: handle.rateKey,
        rateLabel: handle.rateLabel,
        status: auth ? 'auth_expired' : 'failed',
        message,
      });
      if (auth) break;
    }
  }
  if (results.some((item) => item.status === 'succeeded') && tokenInput)
    saveTeachingSessionFromToken(tokenInput, ownerId);
  log.info({ month, ok: results.filter((item) => item.status === 'succeeded').length }, '教学平台 3S 同步完成');
  return { month, models: results, syncedAt: new Date().toISOString() };
}

export interface TeachingServiceBlock {
  code: string;
  label: string;
  rate: number | null;
  uploaded: number | null;
  must: number | null;
  rows: number;
  rateLabel: string;
  /** 上一次同步的结果：succeeded / empty / auth_expired / failed，从没同步过是 null */
  status: string | null;
  message: string | null;
}

/** 页面上「3S 有没有数」的现状：读库里的率，不读 sync 表（率有数才算有数）。 */
export function teachingServiceBlocks(month: string, ownerId = 1): TeachingServiceBlock[] {
  const facts = renewalDb
    .prepare(
      "SELECT report_code, metric_key, value FROM renewal_metric_fact WHERE owner_id = ? AND stat_month = ? AND report_code LIKE 'teaching.%'",
    )
    .all(ownerId, month) as Array<{ report_code: string; metric_key: string; value: number }>;
  const sync = renewalDb
    .prepare(
      "SELECT report_code, status, message FROM renewal_metric_sync WHERE owner_id = ? AND report_code LIKE 'teaching.%'",
    )
    .all(ownerId) as Array<{ report_code: string; status: string; message: string | null }>;
  return TEACHING_MODELS.map((handle): TeachingServiceBlock => {
    const code = 'teaching.' + handle.model;
    const pick = (key: string): number | null => {
      const hit = facts.find((item) => item.report_code === code && item.metric_key === key);
      return hit && Number.isFinite(hit.value) ? hit.value : null;
    };
    const meta = sync.find((item) => item.report_code === code);
    return {
      code,
      label: handle.label,
      rate: pick(handle.rateKey),
      uploaded: pick('uploadNum'),
      must: pick('mustUploadNum'),
      rows: pick('rows') ?? 0,
      rateLabel: handle.rateLabel,
      status: meta?.status ?? null,
      message: meta?.message && meta.message.length > 0 ? meta.message : null,
    };
  });
}
