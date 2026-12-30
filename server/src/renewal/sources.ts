import { renewalDb } from './db.js';
import { getBiSyncSummary } from './biSync.js';
import { getBossSyncSummary } from './bossSync.js';
import { readTeachingSession } from '../operations/teachingSync.js';

/**
 * 三源数据状态：这个月的数是谁给的、什么时候给的、少了哪块。
 *
 * Excel 退场后，页面上的每个数字都必须能追到 BI / BOSS / teaching 之一，
 * 否则用户看到的只是「有一堆数」，不知道缺口在哪。这里只读库，不发外呼。
 */
export type SourceKey = 'bi' | 'boss' | 'teaching';

export interface SourceState {
  key: SourceKey;
  label: string;
  /** ok=有数；stale=有数但过期；empty=这个月还没同步；auth=登录态失效；failed=同步失败 */
  state: 'ok' | 'stale' | 'empty' | 'auth' | 'failed';
  status: string | null;
  syncedAt: string | null;
  /** 这个月自动同步拿到的行数；没跑过同步就是 0 */
  rows: number;
  /** 这个月库里实际有的行数，包含 Excel 上传与历史批次；用来区分「没同步」和「没数据」 */
  localRows: number;
  /** 一句话说明这块数是什么，或为什么没有 */
  detail: string;
  /** 登录态是否还在（teaching 看 token 文件） */
  hasSession: boolean;
}

export interface RenewalSources {
  month: string;
  reportId: number | null;
  sources: SourceState[];
  /** 三源是否都齐（看板可以照常算） */
  complete: boolean;
}

// 月度表本来就一天至多同步一次，3 小时太紧；超过一天没动才算旧
const STALE_MINUTES = 24 * 60;

function ageMinutesOf(stamp: string | null): number | null {
  if (!stamp) return null;
  const normalized = stamp.includes('T') ? stamp : stamp.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : normalized + '+08:00';
  const ms = Date.parse(withZone);
  return Number.isFinite(ms) ? Math.max(0, Math.round((Date.now() - ms) / 60000)) : null;
}

function freshness(state: 'ok' | 'stale', syncedAt: string | null): 'ok' | 'stale' {
  const age = ageMinutesOf(syncedAt);
  return state === 'ok' && age !== null && age > STALE_MINUTES ? 'stale' : state;
}

/** 只读库的计数，表还没建时按 0 处理，不影响状态条本身 */
function countLocal(sql: string, ...args: unknown[]): number {
  try {
    const row = renewalDb.prepare(sql).get(...args) as { n?: number } | undefined;
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}

export function currentStatMonth(now = new Date()): string {
  return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

export function renewalSources(userId: number, monthInput?: string): RenewalSources {
  const month = monthInput && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthInput) ? monthInput : currentStatMonth();

  const report = renewalDb
    .prepare('SELECT id FROM renewal_report WHERE uploaded_by = ? AND stat_month = ? ORDER BY id DESC LIMIT 1')
    .get(userId, month) as { id: number } | undefined;

  // 自动同步表只记「这个月跑没跑过」，Excel 上传与更早批次的数只落在明细表里，两边要分开报
  const biLocal = countLocal(
    `SELECT COUNT(*) AS n FROM renewal_subject_detail d
       JOIN renewal_report r ON r.id = d.report_id
      WHERE r.uploaded_by = ? AND r.stat_month = ?`,
    userId,
    month,
  );
  const bossLocal = countLocal(
    `SELECT COUNT(*) AS n FROM renewal_live_perf p
       JOIN renewal_report r ON r.id = p.report_id
      WHERE r.uploaded_by = ? AND p.stat_month = ?`,
    userId,
    month,
  );

  // 有成功过就以成功那一次为准：之后再失败一次不该把已有数字说成「没有」
  const biOk = renewalDb
    .prepare(
      "SELECT status, message, fetched_at, subject_rows, student_rows FROM renewal_bi_sync WHERE uploaded_by = ? AND stat_month = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1",
    )
    .get(userId, month) as any;
  const biLast = renewalDb
    .prepare(
      'SELECT status, message, fetched_at, subject_rows, student_rows FROM renewal_bi_sync WHERE uploaded_by = ? AND stat_month = ? ORDER BY id DESC LIMIT 1',
    )
    .get(userId, month) as any;
  const bi = biOk ?? biLast;
  const biSummary = getBiSyncSummary(userId);
  const biState: SourceState = bi
    ? {
        key: 'bi',
        label: 'BI 续费底表',
        state:
          bi.status === 'succeeded' ? freshness('ok', bi.fetched_at) : bi.status === 'auth_expired' ? 'auth' : 'failed',
        status: bi.status ?? null,
        syncedAt: bi.fetched_at ?? null,
        rows: Number(bi.subject_rows ?? 0),
        localRows: biLocal,
        detail:
          bi.status === 'succeeded'
            ? `${Number(bi.subject_rows ?? 0)} 科次 / ${Number(bi.student_rows ?? 0)} 名学生`
            : String(bi.message ?? '同步失败'),
        hasSession: biSummary.hasSession,
      }
    : {
        key: 'bi',
        label: 'BI 续费底表',
        state: 'empty',
        status: null,
        syncedAt: null,
        rows: 0,
        localRows: biLocal,
        detail: biSummary.hasSession ? '这个月还没同步' : 'BI 登录态已失效，需要在经营看板重新授权',
        hasSession: biSummary.hasSession,
      };

  const bossOk = renewalDb
    .prepare(
      "SELECT status, message, fetched_at, perf_rows, total_amount, deposit_rows, deposit_amount FROM renewal_boss_sync WHERE uploaded_by = ? AND stat_month = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1",
    )
    .get(userId, month) as any;
  const bossLast = renewalDb
    .prepare(
      'SELECT status, message, fetched_at, perf_rows, total_amount, deposit_rows, deposit_amount FROM renewal_boss_sync WHERE uploaded_by = ? AND stat_month = ? ORDER BY id DESC LIMIT 1',
    )
    .get(userId, month) as any;
  const boss = bossOk ?? bossLast;
  const bossSummary = getBossSyncSummary(userId);
  const bossState: SourceState = boss
    ? {
        key: 'boss',
        label: 'BOSS 个人业绩',
        state:
          boss.status === 'succeeded'
            ? freshness('ok', boss.fetched_at)
            : boss.status === 'auth_expired'
              ? 'auth'
              : 'failed',
        status: boss.status ?? null,
        syncedAt: boss.fetched_at ?? null,
        rows: Number(boss.perf_rows ?? 0),
        localRows: bossLocal,
        detail:
          boss.status === 'succeeded'
            ? `${Number(boss.perf_rows ?? 0)} 条 · ¥${Math.round(Number(boss.total_amount ?? 0)).toLocaleString('zh-CN')}` +
              (Number(boss.deposit_rows ?? 0) > 0 ? ` · 预存 ${Number(boss.deposit_rows)} 张` : '')
            : String(boss.message ?? '同步失败'),
        hasSession: bossSummary.hasSession,
      }
    : {
        key: 'boss',
        label: 'BOSS 个人业绩',
        state: 'empty',
        status: null,
        syncedAt: null,
        rows: 0,
        localRows: bossLocal,
        detail: bossSummary.hasSession ? '这个月还没同步' : 'BOSS 登录态已失效，需要在经营看板重新授权',
        hasSession: bossSummary.hasSession,
      };

  // teaching 按月落在 renewal_metric_fact（四块 fact 各自带 fetched_at），sync 表只留最后一次，不能拿来判月份
  const teaching = renewalDb
    .prepare(
      "SELECT COUNT(DISTINCT report_code) AS blocks, MAX(fetched_at) AS synced_at, SUM(rows) AS rows FROM renewal_metric_fact WHERE owner_id = ? AND stat_month = ? AND report_code LIKE 'teaching.%'",
    )
    .get(userId, month) as any;
  const teachingBlocks = Number(teaching?.blocks ?? 0);
  const teachingRows = Number(teaching?.rows ?? 0);
  const teachingState: SourceState = {
    key: 'teaching',
    label: '教学平台 3S',
    state: teachingBlocks > 0 ? freshness('ok', teaching?.synced_at ?? null) : 'empty',
    status: teachingBlocks > 0 ? 'succeeded' : null,
    syncedAt: teaching?.synced_at ?? null,
    rows: teachingRows,
    localRows: teachingRows,
    detail:
      teachingBlocks > 0
        ? teachingBlocks + ' 块（课堂反馈 / 个辅方案 / 课前备课 / 阶段评估）'
        : '这个月还没同步，去经营看板点「从教学平台同步」',
    hasSession: !!readTeachingSession(userId),
  };

  const sources = [biState, bossState, teachingState];
  return {
    month,
    reportId: report?.id ?? null,
    sources,
    complete: sources.every((s) => s.state === 'ok' || s.state === 'stale'),
  };
}
