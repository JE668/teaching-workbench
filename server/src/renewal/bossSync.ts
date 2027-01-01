import { renewalDb, SQL_NOW } from './db.js';
import { archiveSourceRows } from '../operations/sourceArchive.js';
import { resolveMonthReport } from './monthReport.js';
import { log } from '../utils/logger.js';
import { BiAuthError, BiQueryError } from './biClient.js';
import {
  fetchBossDepositCoupons,
  fetchBossMonth,
  readBossSession,
  type BossDepositSnapshot,
  type BossPerfSnapshot,
} from './bossClient.js';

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

export type BossSyncStatus = 'succeeded' | 'empty' | 'auth_expired' | 'failed';

export interface BossSyncResult {
  status: BossSyncStatus;
  reportId: number | null;
  statMonth: string | null;
  perfRows: number;
  totalAmount: number;
  depositRows: number;
  depositAmount: number;
  fetchedAt: string | null;
  durationMs: number;
  message: string;
  mergedIntoExcel: boolean;
}

const ROW_SWING_LIMIT = 0.35;
/** 上次行数不超过这个数时，百分比波动没有意义（月初一两行变三行就是 200%）。 */
const ROW_SWING_MIN_BASE = 10;
const inFlight = new Map<string, Promise<BossSyncResult>>();

export function isBossSyncRunning(userId?: number): boolean {
  if (userId === undefined) return inFlight.size > 0;
  return [...inFlight.keys()].some((key) => key.startsWith(userId + ':'));
}

function localStamp(iso: string | null): string {
  const parsed = iso ? Date.parse(iso) : NaN;
  const ms = Number.isFinite(parsed) ? parsed : Date.now();
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function currentPerfCount(reportId: number): number {
  const row = renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_live_perf WHERE report_id = ?').get(reportId) as {
    n?: number;
  };
  return Number(row?.n ?? 0);
}

function currentDepositCount(reportId: number): number {
  const row = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_deposit_coupon WHERE report_id = ?')
    .get(reportId) as { n?: number };
  return Number(row?.n ?? 0);
}

function assertRowSwing(before: number, after: number, statMonth: string, now: string): void {
  if (before <= 0) return;
  // 增长且基数小/当月累积时放行：1 行 → 3 行是 200%，月初天天都在发生；
  // 只有行数骤降才可能是口径变窄或参数写错，始终拦截。
  if (after >= before && (before <= ROW_SWING_MIN_BASE || statMonth === now)) return;
  const delta = Math.abs(after - before) / before;
  if (delta > ROW_SWING_LIMIT) {
    throw new BiQueryError(
      '业绩行数从 ' +
        before +
        ' 变成 ' +
        after +
        '（波动 ' +
        Math.round(delta * 100) +
        '%），超过 ' +
        Math.round(ROW_SWING_LIMIT * 100) +
        '% 阈值，已拒绝覆盖。请先核对 Boss 侧数据是否正常。',
    );
  }
}

function pickTargetReport(userId: number, statMonth: string): { reportId: number; mergedIntoExcel: boolean } {
  // 同一月份只留一条报告：Boss 的合同业绩写进这一个月那条（有 Excel 就写 Excel 那条），
  // 否则会出现「BI 报告里有续科、业绩报告里有营收」两半数据。
  const target = resolveMonthReport(userId, statMonth, {
    fileName: 'Boss 业绩同步',
    fileHashPrefix: 'boss',
    note: '由 Boss 校长个人业绩接口同步',
  });
  return { reportId: target.reportId, mergedIntoExcel: target.kind === 'excel' };
}

function writeMonthData(
  reportId: number,
  userId: number,
  perf: BossPerfSnapshot,
  deposit: BossDepositSnapshot,
  mergedIntoExcel: boolean,
): void {
  const ins = renewalDb.prepare(`
    INSERT INTO renewal_live_perf
      (report_id, uploaded_by, stat_month, person, person_no, campus, sign_staff, organization,
       student, grade, contract_type, product_type, new_amount, renew_amount, refund_amount,
       live_income_amount, live_refund_amount, total_amount, bonus_type, source_row, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insDeposit = renewalDb.prepare(`
    INSERT INTO renewal_deposit_coupon
      (report_id, employee, amount, created_at, use_status, use_refund_at, contract_no,
       pay_status, student_id, student_name, grade, intended_grade, remark, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const run = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_live_perf WHERE report_id = ?').run(reportId);
    for (const r of perf.rows) {
      ins.run(
        reportId,
        userId,
        perf.statMonth,
        r.person,
        r.personNo,
        r.campus,
        r.signStaff,
        r.organization,
        r.student,
        r.grade,
        r.contractType,
        r.productType,
        r.newAmount,
        r.renewAmount,
        r.refundAmount,
        r.liveIncomeAmount,
        r.liveRefundAmount,
        r.totalAmount,
        r.bonusType,
        r.sourceRow,
        localStamp(perf.fetchedAt),
      );
    }
    // 预存定金券同源替换：Excel 上传的那批是历史快照，实时同步必须能把它换成本月真值，
    // 否则「同步数据」点完预存永远停在旧数（这正是用户看到 0 的原因）。
    renewalDb.prepare('DELETE FROM renewal_deposit_coupon WHERE report_id = ?').run(reportId);
    for (const r of deposit.rows) {
      insDeposit.run(
        reportId,
        r.employee,
        r.amount,
        r.createdAt,
        r.useStatus,
        r.useRefundAt,
        r.contractNo,
        r.payStatus,
        r.studentId,
        r.studentName,
        r.grade,
        r.intendedGrade,
        r.remark,
        r.sourceRow,
      );
    }
    const note =
      (mergedIntoExcel ? '续科/续生/其他 sheet 保留 Excel 原值；' : '') +
      '个人业绩明细已由 Boss 实时同步于 ' +
      localStamp(perf.fetchedAt) +
      '；预存定金券 ' +
      deposit.rows.length +
      ' 张（建券 ' +
      deposit.beginDate +
      '~' +
      deposit.endDate +
      '）';
    renewalDb
      .prepare(
        `
      UPDATE renewal_report
      SET status = 'committed', note = ?,
          row_count = CASE WHEN ? THEN row_count ELSE ? END,
          uploaded_at = CASE WHEN ? THEN uploaded_at ELSE (${SQL_NOW}) END
      WHERE id = ?
    `,
      )
      .run(note, mergedIntoExcel ? 1 : 0, perf.rows.length + deposit.rows.length, mergedIntoExcel ? 1 : 0, reportId);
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
  depositRows: number,
  depositAmount: number,
  durationMs: number,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_boss_sync
      (report_id, uploaded_by, stat_month, status, message, perf_rows, total_amount,
       deposit_rows, deposit_amount, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(reportId, userId, statMonth, status, message, rows, totalAmount, depositRows, depositAmount, durationMs);
}

function emptyResult(
  status: BossSyncStatus,
  statMonth: string | null,
  message: string,
  durationMs: number,
): BossSyncResult {
  return {
    status,
    reportId: null,
    statMonth,
    perfRows: 0,
    totalAmount: 0,
    depositRows: 0,
    depositAmount: 0,
    fetchedAt: null,
    durationMs,
    message,
    mergedIntoExcel: false,
  };
}

/** 执行一次业绩同步（幂等）。永不抛异常，登录钩子可以直接 fire-and-forget。 */
export async function runBossSync(userId: number, options: { statMonth?: string } = {}): Promise<BossSyncResult> {
  const statMonth = options.statMonth ?? currentStatMonth();
  // 同一用户同一月份合并；不同用户/月份并发互不复用结果。
  const flightKey = userId + ':' + statMonth;
  const existing = inFlight.get(flightKey);
  if (existing) return existing;
  const pending = (async (): Promise<BossSyncResult> => {
    const startedAt = Date.now();
    const session = readBossSession(userId);
    if (!session) {
      const message = '还没有保存 Boss 会话，请先在 Boss 校长登录后把 Cookie 粘进设置里';
      recordSync(userId, null, statMonth, 'auth_expired', message, 0, 0, 0, 0, Date.now() - startedAt);
      return emptyResult('auth_expired', statMonth, message, Date.now() - startedAt);
    }
    try {
      // 预存券走另一支接口（BOSS 优惠方案-定金券）。它和业绩同一次同步里取，
      // 因为用户心智里的「同步数据」就是这两个数一起刷新；任一支失败都要显式报出来，
      // 不能像以前那样业绩成功、预存静默 0。
      const perf = await fetchBossMonth(session, statMonth);
      const deposit = await fetchBossDepositCoupons(session, statMonth);
      // 行数波动拦截、金额过滤之前先完整留档：拿到什么就存什么，规则拒绝覆盖也不影响离线原始数据。
      archiveSourceRows(
        'boss',
        'performance',
        statMonth,
        perf.rawRows ?? (perf.rows as unknown as Array<Record<string, unknown>>),
        { records: perf.records, fetchedAt: perf.fetchedAt },
        userId,
      );
      archiveSourceRows(
        'boss',
        'deposit_coupon',
        statMonth,
        deposit.rawRows ?? (deposit.rows as unknown as Array<Record<string, unknown>>),
        { total: deposit.total, beginDate: deposit.beginDate, endDate: deposit.endDate, fetchedAt: deposit.fetchedAt },
        userId,
      );
      if (perf.rows.length === 0 && deposit.rows.length === 0) {
        // 0 行不是失败：2015-01 这种更早的月份 Boss 里本来就没签约。
        // 记成 failed 会在月份表里显示红「失败」，用户以为要重授权，实际是没业务。
        const durationMs = Date.now() - startedAt;
        const emptyMessage =
          'Boss 这个月没有签约业绩，也没有预存券（建券 ' + deposit.beginDate + '~' + deposit.endDate + '），不算失败';
        recordSync(userId, null, statMonth, 'empty', emptyMessage, 0, 0, 0, 0, durationMs);
        return emptyResult('empty', statMonth, emptyMessage, durationMs);
      }
      const target = pickTargetReport(userId, statMonth);
      if (perf.rows.length > 0) {
        assertRowSwing(currentPerfCount(target.reportId), perf.rows.length, statMonth, currentStatMonth());
      }
      // 预存券不做拦截式波动保护：Excel 批次里可能有手工补的券、也可能导了更宽的窗口，
      // BOSS 实时值才是真值；拦下来会让「同步数据」整次失败，比覆盖更糟。只在骤降时留痕。
      const depositBefore = currentDepositCount(target.reportId);
      if (depositBefore > 0) {
        const delta = Math.abs(deposit.rows.length - depositBefore) / depositBefore;
        if (delta > ROW_SWING_LIMIT) {
          log.warn(
            { userId, reportId: target.reportId, statMonth, before: depositBefore, after: deposit.rows.length },
            '预存券张数波动较大，按 Boss 实时值覆盖',
          );
        }
      }
      writeMonthData(target.reportId, userId, perf, deposit, target.mergedIntoExcel);

      const totalAmount = Math.round(perf.rows.reduce((sum, r) => sum + r.totalAmount, 0) * 100) / 100;
      const depositAmount = Math.round(deposit.rows.reduce((sum, r) => sum + r.amount, 0) * 100) / 100;
      const durationMs = Date.now() - startedAt;
      const message =
        '已同步 ' +
        statMonth +
        '：业绩 ' +
        perf.rows.length +
        ' 条 / 合计 ¥' +
        totalAmount.toLocaleString('zh-CN') +
        '；预存券 ' +
        deposit.rows.length +
        ' 张 / ¥' +
        depositAmount.toLocaleString('zh-CN') +
        '（建券 ' +
        deposit.beginDate +
        '~' +
        deposit.endDate +
        '）';
      recordSync(
        userId,
        target.reportId,
        statMonth,
        'succeeded',
        message,
        perf.rows.length,
        totalAmount,
        deposit.rows.length,
        depositAmount,
        durationMs,
      );
      log.info(
        {
          userId,
          reportId: target.reportId,
          statMonth,
          rows: perf.rows.length,
          totalAmount,
          depositRows: deposit.rows.length,
          depositAmount,
        },
        'Boss 业绩与预存券同步完成',
      );
      return {
        status: 'succeeded',
        reportId: target.reportId,
        statMonth,
        perfRows: perf.rows.length,
        totalAmount,
        depositRows: deposit.rows.length,
        depositAmount,
        fetchedAt: perf.fetchedAt,
        durationMs,
        message,
        mergedIntoExcel: target.mergedIntoExcel,
      };
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const status: BossSyncStatus = error instanceof BiAuthError ? 'auth_expired' : 'failed';
      const message = (error as Error).message || '同步失败';
      recordSync(userId, null, statMonth, status, message, 0, 0, 0, 0, durationMs);
      log.warn({ userId, statMonth, status, err: message }, 'Boss 业绩同步失败');
      return emptyResult(status, statMonth, message, durationMs);
    }
  })();
  inFlight.set(flightKey, pending);
  const reset = (): void => {
    if (inFlight.get(flightKey) === pending) inFlight.delete(flightKey);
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
  depositRows: number;
  depositAmount: number;
  durationMs: number;
  ageMinutes: number | null;
  hasSession: boolean;
  sessionSavedAt: string | null;
  running: boolean;
}

export function getBossSyncSummary(userId: number): BossSyncSummary {
  const last = renewalDb
    .prepare(
      `
    SELECT report_id, stat_month, status, message, fetched_at, perf_rows, total_amount,
           deposit_rows, deposit_amount, duration_ms
    FROM renewal_boss_sync WHERE uploaded_by = ? ORDER BY id DESC LIMIT 1
  `,
    )
    .get(userId) as any;
  const session = readBossSession(userId);
  const ageMinutes =
    last?.fetched_at && last.status === 'succeeded'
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
    depositRows: Number(last?.deposit_rows ?? 0),
    depositAmount: Number(last?.deposit_amount ?? 0),
    durationMs: Number(last?.duration_ms ?? 0),
    ageMinutes,
    hasSession: !!session,
    sessionSavedAt: session?.savedAt ?? null,
    running: isBossSyncRunning(userId),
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
  if (!readBossSession(userId)) return false;
  const last = renewalDb
    .prepare(
      `
    SELECT fetched_at FROM renewal_boss_sync
    WHERE uploaded_by = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1
  `,
    )
    .get(userId) as { fetched_at?: string } | undefined;
  if (!last?.fetched_at) return true;
  return Date.now() - parseLocalStamp(last.fetched_at) >= 30 * 60 * 1000;
}

export function triggerBossSyncOnLogin(userId: number): void {
  if (!shouldSyncBossOnLogin(userId)) return;
  void runBossSync(userId).catch((error) => {
    log.warn({ userId, err: (error as Error).message }, '登录后 Boss 业绩同步失败');
  });
}
