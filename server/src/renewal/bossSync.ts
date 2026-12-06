import { renewalDb, SQL_NOW } from './db.js';
import { log } from '../utils/logger.js';
import { BiAuthError, BiQueryError } from './biClient.js';
import { fetchBossMonth, readBossSession, type BossPerfSnapshot } from './bossClient.js';

/**
 * Boss 校长 → 本地 SQLite 的业绩同步器。
 *
 * 与 BI 同步同构，但落表不同：BI 写续科/续生明细，这里写 renewal_live_perf。
 * 三条规则照抄（别在这里另发明一套）：
 *  1. 删除 + 插入在同一事务，失败回滚，库里永远留上一版好数据；
 *  2. 行数相对上一次波动 > 35% 拒绝覆盖（口径变化或参数写错的典型症状）；
 *  3. 同一 (用户, 月份) 复用同一条 renewal_report，reportId 不能飘。
 *
 * 刻意不写 renewal_actual_perf：那是 Excel 粘贴进来的那一刻真值，
 * 实时快照覆盖上去就再也对不回原表；分析层按「有实时优先」自己选。
 */

export type BossSyncStatus = 'succeeded' | 'auth_expired' | 'failed';

export interface BossSyncResult {
  status: BossSyncStatus;
  reportId: number | null;
  statMonth: string | null;
  perfRows: number;
  totalAmount: number;
  fetchedAt: string | null;
  durationMs: number;
  message: string;
  mergedIntoExcel: boolean;
}

const ROW_SWING_LIMIT = 0.35;
let inFlight: Promise<BossSyncResult> | null = null;

export function isBossSyncRunning(): boolean {
  return inFlight !== null;
}

function localStamp(iso: string | null): string {
  const parsed = iso ? Date.parse(iso) : NaN;
  const ms = Number.isFinite(parsed) ? parsed : Date.now();
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function currentPerfCount(reportId: number): number {
  const row = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_live_perf WHERE report_id = ?').get(reportId) as { n?: number };
  return Number(row?.n ?? 0);
}

function assertRowSwing(before: number, after: number): void {
  if (before <= 0) return;
  const delta = Math.abs(after - before) / before;
  if (delta > ROW_SWING_LIMIT) {
    throw new BiQueryError(
      '业绩行数从 ' + before + ' 变成 ' + after + '（波动 ' + Math.round(delta * 100) + '%），超过 ' +
        Math.round(ROW_SWING_LIMIT * 100) + '% 阈值，已拒绝覆盖。请先核对 Boss 侧数据是否正常。',
    );
  }
}

function pickTargetReport(userId: number, statMonth: string): { reportId: number; mergedIntoExcel: boolean } {
  const excel = renewalDb.prepare(`
    SELECT id FROM renewal_report
    WHERE uploaded_by = ? AND stat_month = ?
      AND (file_hash IS NULL OR (file_hash NOT LIKE 'bi:%' AND file_hash NOT LIKE 'boss:%'))
    ORDER BY uploaded_at DESC, id DESC LIMIT 1
  `).get(userId, statMonth) as { id: number } | undefined;
  if (excel) return { reportId: Number(excel.id), mergedIntoExcel: true };

  const fileHash = 'boss:' + statMonth.replace('-', '');
  const existing = renewalDb.prepare(
    'SELECT id FROM renewal_report WHERE uploaded_by = ? AND file_hash = ? LIMIT 1',
  ).get(userId, fileHash) as { id: number } | undefined;
  if (existing) return { reportId: Number(existing.id), mergedIntoExcel: false };

  const inserted = renewalDb.prepare(`
    INSERT INTO renewal_report
      (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note)
    VALUES (?, ?, 0, ?, ?, ?, 0, 0, 'processing', ?)
  `).run('Boss 业绩同步 ' + statMonth, fileHash, statMonth, '小榄龙山学习中心', userId, '由 Boss 校长个人业绩接口同步');
  return { reportId: Number(inserted.lastInsertRowid), mergedIntoExcel: false };
}

function writeSnapshot(reportId: number, userId: number, snapshot: BossPerfSnapshot, mergedIntoExcel: boolean): void {
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_live_perf
      (report_id, uploaded_by, stat_month, person, person_no, campus, sign_staff, organization,
       student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount,
       live_income_amount, live_refund_amount, total_amount, bonus_type, source_row, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const run = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_live_perf WHERE report_id = ?').run(reportId);
    for (const r of snapshot.rows) {
      ins.run(
        reportId, userId, snapshot.statMonth, r.person, r.personNo, r.campus, r.signStaff, r.organization,
        r.student, r.grade, r.contractType, r.productType, r.newAmount, r.renewAmount, r.refundAmount,
        r.liveIncomeAmount, r.liveRefundAmount, r.totalAmount, r.bonusType, r.sourceRow,
        localStamp(snapshot.fetchedAt),
      );
    }
    const note = (mergedIntoExcel ? '续科/续生/其他 sheet 保留 Excel 原值；' : '') +
      '个人业绩明细已由 Boss 实时同步于 ' + localStamp(snapshot.fetchedAt);
    renewalDb.prepare(`
      UPDATE renewal_report
      SET status = 'committed', note = ?,
          row_count = CASE WHEN ? THEN row_count ELSE ? END,
          uploaded_at = CASE WHEN ? THEN uploaded_at ELSE (${SQL_NOW}) END
      WHERE id = ?
    `).run(note, mergedIntoExcel ? 1 : 0, snapshot.rows.length, mergedIntoExcel ? 1 : 0, reportId);
  });
  run();
}

function recordSync(
  userId: number,
  reportId: number | null,
  statMonth: string | null,
  status: BossSyncStatus,
  message: string,
  rows: number,
  totalAmount: number,
  durationMs: number,
): void {
  renewalDb.prepare(`
    INSERT INTO renewal_boss_sync
      (report_id, uploaded_by, stat_month, status, message, perf_rows, total_amount, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(reportId, userId, statMonth, status, message, rows, totalAmount, durationMs);
}

function emptyResult(status: BossSyncStatus, statMonth: string | null, message: string, durationMs: number): BossSyncResult {
  return {
    status, reportId: null, statMonth, perfRows: 0, totalAmount: 0,
    fetchedAt: null, durationMs, message, mergedIntoExcel: false,
  };
}

/** 执行一次业绩同步（幂等）。永不抛异常，登录钩子可以直接 fire-and-forget。 */
export async function runBossSync(userId: number, options: { statMonth?: string } = {}): Promise<BossSyncResult> {
  if (inFlight) return inFlight;
  const pending = (async (): Promise<BossSyncResult> => {
    const startedAt = Date.now();
    const statMonth = options.statMonth ?? currentStatMonth();
    const session = readBossSession();
    if (!session) {
      const message = '还没有保存 Boss 会话，请先在 Boss 校长登录后把 Cookie 粘进设置里';
      recordSync(userId, null, statMonth, 'auth_expired', message, 0, 0, Date.now() - startedAt);
      return emptyResult('auth_expired', statMonth, message, Date.now() - startedAt);
    }
    try {
      const snapshot = await fetchBossMonth(session, statMonth);
      if (snapshot.rows.length === 0) {
        throw new BiQueryError('Boss 返回 0 行业绩（' + statMonth + '）。请确认该月是否已有签约，或接口参数是否变化。');
      }
      const target = pickTargetReport(userId, statMonth);
      assertRowSwing(currentPerfCount(target.reportId), snapshot.rows.length);
      writeSnapshot(target.reportId, userId, snapshot, target.mergedIntoExcel);

      const totalAmount = Math.round(snapshot.rows.reduce((sum, r) => sum + r.totalAmount, 0) * 100) / 100;
      const durationMs = Date.now() - startedAt;
      const message = '已同步 ' + statMonth + '：业绩 ' + snapshot.rows.length + ' 条 / 合计 ¥' +
        totalAmount.toLocaleString('zh-CN');
      recordSync(userId, target.reportId, statMonth, 'succeeded', message, snapshot.rows.length, totalAmount, durationMs);
      log.info({ userId, reportId: target.reportId, statMonth, rows: snapshot.rows.length, totalAmount }, 'Boss 业绩同步完成');
      return {
        status: 'succeeded', reportId: target.reportId, statMonth, perfRows: snapshot.rows.length,
        totalAmount, fetchedAt: snapshot.fetchedAt, durationMs, message, mergedIntoExcel: target.mergedIntoExcel,
      };
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const status: BossSyncStatus = error instanceof BiAuthError ? 'auth_expired' : 'failed';
      const message = (error as Error).message || '同步失败';
      recordSync(userId, null, statMonth, status, message, 0, 0, durationMs);
      log.warn({ userId, statMonth, status, err: message }, 'Boss 业绩同步失败');
      return emptyResult(status, statMonth, message, durationMs);
    }
  })();
  inFlight = pending;
  const reset = (): void => {
    if (inFlight === pending) inFlight = null;
  };
  pending.then(reset, reset);
  return pending;
}

export interface BossSyncSummary {
  status: BossSyncStatus | 'never';
  message: string;
  statMonth: string | null;
  reportId: number | null;
  syncedAt: string | null;
  perfRows: number;
  totalAmount: number;
  durationMs: number;
  ageMinutes: number | null;
  hasSession: boolean;
  sessionSavedAt: string | null;
  running: boolean;
}

export function getBossSyncSummary(userId: number): BossSyncSummary {
  const last = renewalDb.prepare(`
    SELECT report_id, stat_month, status, message, fetched_at, perf_rows, total_amount, duration_ms
    FROM renewal_boss_sync WHERE uploaded_by = ? ORDER BY id DESC LIMIT 1
  `).get(userId) as any;
  const session = readBossSession();
  const ageMinutes = last?.fetched_at && last.status === 'succeeded'
    ? Math.max(0, Math.round((Date.now() - parseLocalStamp(last.fetched_at)) / 60000))
    : null;
  return {
    status: (last?.status as BossSyncStatus) ?? 'never',
    message: last?.message ?? '尚未同步过实时业绩',
    statMonth: last?.stat_month ?? null,
    reportId: last?.report_id != null ? Number(last.report_id) : null,
    syncedAt: last?.fetched_at ?? null,
    perfRows: Number(last?.perf_rows ?? 0),
    totalAmount: Number(last?.total_amount ?? 0),
    durationMs: Number(last?.duration_ms ?? 0),
    ageMinutes,
    hasSession: !!session,
    sessionSavedAt: session?.savedAt ?? null,
    running: inFlight !== null,
  };
}

/** 库里存的是 UTC+8 文本，直接 Date.parse 会被当成本地时间，必须显式补 +08:00。 */
function parseLocalStamp(text: string): number {
  const normalized = text.includes('T') ? text : text.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : normalized + '+08:00';
  const ms = Date.parse(withZone);
  return Number.isFinite(ms) ? ms : Date.now();
}

/** 当前月份（UTC+8）：与 BI 同步用的 currentSumMonth 同源，避免跨时区月初错位。 */
export function currentStatMonth(now = new Date()): string {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  return bj.getUTCFullYear() + '-' + String(bj.getUTCMonth() + 1).padStart(2, '0');
}

/** 登录后自动同步：有会话 + 距上次成功 ≥ 30 分钟才跑。 */
export function shouldSyncBossOnLogin(userId: number): boolean {
  if (!readBossSession()) return false;
  const last = renewalDb.prepare(`
    SELECT fetched_at FROM renewal_boss_sync
    WHERE uploaded_by = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1
  `).get(userId) as { fetched_at?: string } | undefined;
  if (!last?.fetched_at) return true;
  return Date.now() - parseLocalStamp(last.fetched_at) >= 30 * 60 * 1000;
}

export function triggerBossSyncOnLogin(userId: number): void {
  if (!shouldSyncBossOnLogin(userId)) return;
  void runBossSync(userId).catch((error) => {
    log.warn({ userId, err: (error as Error).message }, '登录后 Boss 业绩同步失败');
  });
}
