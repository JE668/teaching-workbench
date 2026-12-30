import { renewalDb } from './db.js';
import { log } from '../utils/logger.js';
import { runBiSync } from './biSync.js';
import { runBossSync, currentStatMonth } from './bossSync.js';

/**
 * 历史回填：把 BI 的续科/续生明细、Boss 的合同业绩按月补进库。
 *
 * 三条必须守住的边界（都是被风控和会话坑过之后的结论）：
 *  1. 一个月一次请求，中间必须停。BI 和 Boss 都是公司内网系统，连打会被踢会话，
 *     所以默认 2.6 秒 + 0~0.9 秒抖动；要更快只能改 BI_SYNC_MIN_INTERVAL_MS，不能写死 0。
 *  2. 会话一过期就整批停。401 之后继续打剩下的月份只会把账号打进风控，
 *     所以 auth_expired 立刻 aborted，把已完成/未完成如实回给前端。
 *  3. 已同步成功的月份默认跳过。回填的语义是「补齐」，不是「重洗」；
 *     要重洗得显式 force，否则每点一次就把整年的行全替换一遍。
 *
 * 每次写入都由 runBiSync / runBossSync 自己保证「同一 (用户, 月份) 复用同一条报告」，
 * 所以回填可以断点续跑：停在哪个月，下次从那个月接着补。
 */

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
  /** 两次请求之间的实际间隔（毫秒），前端据此说明「为什么不快」 */
  intervalMs: number;
  months: HistoryMonthResult[];
  message: string;
  /** true = 中途因为授权过期停下，后面的月份没发请求 */
  aborted: boolean;
}

/** 两次月度请求之间至少停这么久：BI/Boss 都是内网系统，连打会被风控踢会话 */
const DEFAULT_INTERVAL_MS = 2600;
/** 抖动上限，避免每次都在同一毫秒出手 */
const JITTER_MS = 900;
/** 一次最多补几个月（2015-01 → 当月 = 144 个月，留点余量） */
export const MAX_HISTORY_MONTHS = 180;
const MAX_MONTHS = MAX_HISTORY_MONTHS;

/**
 * BI 明细最早到 2022-09。2026-12-11 用真会话探过：2022-09 有 177 行，
 * 2022-08 起就是 0 行 —— 不是没权限，是系统里就没有更早的月。
 */
export const EARLIEST_STAT_MONTH = '2022-09';

/**
 * Boss 的合同业绩比 BI 深得多。同一天探到：2015 Q1 有 58 条，2014 Q1 起 0 条。
 * 所以 2022-09 之前只有业绩，没有续科/续生可以配对 —— 这不是缺数据。
 */
export const BOSS_EARLIEST_STAT_MONTH = '2015-01';
const DEFAULT_MONTHS = 12;

function intervalOf(): number {
  const raw = Number(process.env.BI_SYNC_MIN_INTERVAL_MS);
  if (Number.isFinite(raw) && raw >= 0) return raw;
  return DEFAULT_INTERVAL_MS;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stamp(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/** YYYY-MM 往前推 n 个月 */
function shiftMonth(statMonth: string, delta: number): string {
  const [y, m] = statMonth.split('-').map(Number);
  const index = y * 12 + (m - 1) + delta;
  return String(Math.floor(index / 12)) + '-' + String((index % 12) + 1).padStart(2, '0');
}

/** 最近 count 个月，从旧到新（回填按时间顺序走，进度条读起来是「往前补齐」） */
export function historyMonths(count = DEFAULT_MONTHS, endStatMonth = currentStatMonth()): string[] {
  const n = Math.max(1, Math.min(MAX_MONTHS, Math.floor(count)));
  const list: string[] = [];
  for (let i = n - 1; i >= 0; i--) list.push(shiftMonth(endStatMonth, -i));
  return list;
}

/** 从 start 拉到 end（含两端），最多 MAX_MONTHS 个月 */
function monthsBetween(start: string, end: string): string[] {
  if (end < start) return [];
  const list: string[] = [];
  let cursor = start;
  while (cursor <= end && list.length < MAX_MONTHS) {
    list.push(cursor);
    cursor = shiftMonth(cursor, 1);
  }
  return list;
}

/** 从 BI 明细最早的一个月拉到 endStatMonth */
export function monthsSinceEarliest(endStatMonth = currentStatMonth()): string[] {
  return monthsBetween(EARLIEST_STAT_MONTH, endStatMonth);
}

/** 从 Boss 业绩最早的一个月拉到 endStatMonth；「补齐」走这条，业绩能追到 2015 */
export function bossMonthsSinceEarliest(endStatMonth = currentStatMonth()): string[] {
  return monthsBetween(BOSS_EARLIEST_STAT_MONTH, endStatMonth);
}

/** 只认 YYYY-MM，别的写法一律当没填（避免把 2026/11 打成 401 再算到用户头上） */
export function normalizeMonths(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const list = raw.map((item) => String(item ?? '').trim()).filter((item) => /^\d{4}-\d{2}$/.test(item));
  if (list.length === 0) return null;
  return Array.from(new Set(list)).sort().slice(0, MAX_MONTHS);
}

interface SyncRecordRow {
  stat_month: string | null;
  status: string;
  fetched_at: string | null;
  rows: number | null;
}

export interface HistoryMonthRow {
  statMonth: string;
  bi: { status: string; at: string | null; rows: number } | null;
  boss: { status: string; at: string | null; rows: number } | null;
}

/**
 * 月份矩阵：每个月「拿到过什么」。
 * 前端画的就是这张表 —— 有数据/无数据/失败都要能一眼分开，不能只显示「已同步」。
 *
 * 取数优先级 成功 > 该月无数据 > 失败/需授权，再按 id 倒序。
 * 不能只取最后一次：某个月上午成功、下午 Cookie 过期又点了一次，库里最后一条是
 * auth_expired，但数据其实已经在库 —— 只取最后一条会把「有数据」的月报成「需重新授权」。
 */
export function historyMatrix(
  userId: number,
  count = DEFAULT_MONTHS,
  endStatMonth = currentStatMonth(),
): HistoryMonthRow[] {
  // 窗口不能早于业绩的起点：2012 年那种月份两套系统都没有，列出来只会一排「未同步」。
  const months = historyMonths(count, endStatMonth).filter((month) => month >= BOSS_EARLIEST_STAT_MONTH);
  const biStatement = renewalDb.prepare(`
    SELECT stat_month, status, fetched_at, rows FROM (
      SELECT stat_month, status, fetched_at, subject_rows AS rows,
             CASE status WHEN 'succeeded' THEN 0 WHEN 'empty' THEN 1 ELSE 2 END AS rank
      FROM renewal_bi_sync WHERE uploaded_by = ? AND stat_month = ?
      ORDER BY rank ASC, id DESC LIMIT 1
    )
  `);
  const bossStatement = renewalDb.prepare(`
    SELECT stat_month, status, fetched_at, rows FROM (
      SELECT stat_month, status, fetched_at, perf_rows AS rows,
             CASE status WHEN 'succeeded' THEN 0 WHEN 'empty' THEN 1 ELSE 2 END AS rank
      FROM renewal_boss_sync WHERE uploaded_by = ? AND stat_month = ?
      ORDER BY rank ASC, id DESC LIMIT 1
    )
  `);
  return months.map((statMonth) => {
    const bi = biStatement.get(userId, statMonth) as SyncRecordRow | undefined;
    const boss = bossStatement.get(userId, statMonth) as SyncRecordRow | undefined;
    return {
      statMonth,
      bi: bi ? { status: bi.status, at: bi.fetched_at, rows: Number(bi.rows ?? 0) } : null,
      boss: boss ? { status: boss.status, at: boss.fetched_at, rows: Number(boss.rows ?? 0) } : null,
    };
  });
}

/** 每个账号各自一份回填进度；A 的回填不能阻塞 B，更不能把 A 的进度/错误回给 B。 */
const historyJobs = new Map<number, HistoryJob>();

function idleHistoryJob(): HistoryJob {
  return {
    running: false,
    startedAt: null,
    finishedAt: null,
    total: 0,
    done: 0,
    intervalMs: 0,
    months: [],
    message: '',
    aborted: false,
  };
}

export function getHistoryJob(userId: number): HistoryJob {
  const job = historyJobs.get(userId) ?? idleHistoryJob();
  return { ...job, months: job.months.map((item) => ({ ...item })) };
}

/** 0 行不是失败，是「这个月 BI 还没开表」，回填里必须跟真失败分开 */
function stepOf(result: { status: string; message: string; rows: number }): HistoryStep {
  if (result.status === 'succeeded') return { status: 'succeeded', rows: result.rows, message: result.message };
  if (result.status === 'auth_expired') return { status: 'auth_expired', rows: 0, message: result.message };
  // Boss 确认该月无业绩时返回的是 empty（消息里是「没有签约业绩」，不带 0 行），
  // 不能掉进 failed：那是在说系统坏了/要重登，和「这个月本来就没业务」是两回事。
  if (result.status === 'empty' || /返回 0 行|0 行/.test(result.message))
    return { status: 'empty', rows: 0, message: result.message };
  return { status: 'failed', rows: 0, message: result.message };
}

function syncedBefore(userId: number, statMonth: string): { bi: boolean; boss: boolean } {
  const bi = renewalDb
    .prepare(
      "SELECT 1 AS hit FROM renewal_bi_sync WHERE uploaded_by = ? AND stat_month = ? AND status = 'succeeded' LIMIT 1",
    )
    .get(userId, statMonth) as { hit?: number } | undefined;
  const boss = renewalDb
    .prepare(
      "SELECT 1 AS hit FROM renewal_boss_sync WHERE uploaded_by = ? AND stat_month = ? AND status = 'succeeded' LIMIT 1",
    )
    .get(userId, statMonth) as { hit?: number } | undefined;
  return { bi: Boolean(bi), boss: Boolean(boss) };
}

export interface StartHistoryOptions {
  months?: string[] | null;
  count?: number;
  /** 一次性补齐：从 2022-09（BI 明细最早的月）一直拉到当月，受 MAX_HISTORY_MONTHS 限制 */
  all?: boolean;
  force?: boolean;
  /** 测试注入：默认真的等，测试传 no-op，免得 12 个月跑 40 秒 */
  wait?: (ms: number) => Promise<void>;
}

export interface StartHistoryResult {
  started: boolean;
  message: string;
  job: HistoryJob;
}

/**
 * 启动一次回填。立即返回，实际请求在后台按顺序跑，前端轮询 /renewal/history/status。
 * 不在请求里同步跑完的原因：12 个月 × 2 个系统 + 每次停 2.6 秒 = 一分钟以上，
 * 网关先超时，用户看到 502 会以为没跑。
 */
export function startHistorySync(userId: number, options: StartHistoryOptions = {}): StartHistoryResult {
  const existing = historyJobs.get(userId);
  if (existing?.running) return { started: false, message: '回填已经在跑，等这一批结束', job: getHistoryJob(userId) };
  const months =
    options.months && options.months.length > 0
      ? options.months.slice(0, MAX_MONTHS)
      : options.all === true
        ? // 补齐走 Boss 的起点：BI 2022-09 起才有明细，更早的月只有业绩，按月跳过 BI
          bossMonthsSinceEarliest()
        : historyMonths(options.count ?? DEFAULT_MONTHS);
  const intervalMs = intervalOf();
  const wait = options.wait ?? sleep;
  const force = options.force === true;

  const current: HistoryJob = {
    running: true,
    startedAt: stamp(),
    finishedAt: null,
    total: months.length,
    done: 0,
    intervalMs,
    months: [],
    message: '开始回填 ' + months.length + ' 个月',
    aborted: false,
  };
  historyJobs.set(userId, current);
  // BI 和 Boss 是两套会话，一个过期不该拖住另一个：Boss 过期只停 Boss，
  // BI 明细继续往前补（BI 是主数据源，它过期才整批停）。
  let bossBlocked = false;

  void (async () => {
    for (const statMonth of months) {
      const before = force ? { bi: false, boss: false } : syncedBefore(userId, statMonth);
      let bi: HistoryStep;
      let boss: HistoryStep;

      const biTooEarly = statMonth < EARLIEST_STAT_MONTH;
      if (biTooEarly) {
        // 2022-09 之前 BI 里没有续科/续生，硬查也是 0 行，还要白等一轮间隔
        bi = { status: 'skipped', rows: 0, message: '早于 BI 明细最早月（' + EARLIEST_STAT_MONTH + '），本月只有业绩' };
      } else if (before.bi) {
        bi = { status: 'skipped', rows: 0, message: '已有 BI 明细，跳过' };
      } else {
        const result = await runBiSync(userId, { sumMonth: Number(statMonth.replace('-', '')) });
        bi = stepOf({
          status: result.status,
          message: result.message,
          rows: result.subjectRows,
        });
        // 两次请求之间停一下：这里停的是「下一次外呼之前」，auth_expired 时后面不再外呼
        await wait(intervalMs + Math.floor(Math.random() * JITTER_MS));
      }

      if (bi.status === 'auth_expired') {
        boss = { status: 'skipped', rows: 0, message: 'BI 授权过期，本月业绩也没发请求' };
        current.months.push({ statMonth, bi, boss });
        current.done += 1;
        current.aborted = true;
        current.message = statMonth + ' 起 BI 授权过期，回填停下';
        break;
      }

      if (bossBlocked) {
        boss = { status: 'skipped', rows: 0, message: 'Boss 未授权，这次不补业绩' };
      } else if (before.boss) {
        boss = { status: 'skipped', rows: 0, message: '已有业绩明细，跳过' };
      } else {
        const result = await runBossSync(userId, { statMonth });
        boss = stepOf({ status: result.status, message: result.message, rows: result.perfRows });
        await wait(intervalMs + Math.floor(Math.random() * JITTER_MS));
      }

      if (boss.status === 'auth_expired') {
        bossBlocked = true;
        boss = { ...boss, message: 'Boss 授权过期，之后几个月不再补业绩（BI 明细照补）' };
      }

      current.months.push({ statMonth, bi, boss });
      current.done += 1;
      current.message = '已回填 ' + current.done + '/' + current.total + ' 个月';
    }
    current.running = false;
    current.finishedAt = stamp();
    if (!current.aborted) {
      const biOk = current.months.filter((m) => m.bi.status === 'succeeded').length;
      const bossOk = current.months.filter((m) => m.boss.status === 'succeeded').length;
      current.message = '回填完成：' + biOk + ' 个月拿到 BI 明细';
      if (bossBlocked) current.message += '；Boss 未授权，业绩 0 个月补进来';
      else current.message += '，' + bossOk + ' 个月拿到业绩';
    }
    log.info({ userId, months: current.months.length, aborted: current.aborted }, 'BI/Boss 历史回填结束');
  })();

  return { started: true, message: '开始回填 ' + months.length + ' 个月', job: getHistoryJob(userId) };
}
