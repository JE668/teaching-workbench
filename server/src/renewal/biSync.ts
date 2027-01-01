import { renewalDb, SQL_NOW } from './db.js';
import { resolveMonthReport } from './monthReport.js';
import { log } from '../utils/logger.js';
import {
  BiAuthError,
  fetchMonthSnapshot,
  currentSumMonth,
  readSession,
  saveSessionFromCookieArray,
  sumMonthToStatMonth,
  type BiSnapshot,
} from './biClient.js';

/**
 * BI → 本地 SQLite 的同步器。
 *
 * 三条不可让步的规则（改代码前先读）：
 *  1. 整个替换在一个事务里：删旧明细 + 插新明细。任何一步失败就回滚，
 *     库里必须还是上一版好数据 —— 不能出现「删了旧的、新的没插进去」。
 *  2. 行数突变要拒绝：BI 侧改口径、参数写错（比如缺 org_order 会静默返回空表）
 *     都会表现为行数异常，宁可同步失败也不能把好数据洗干净。
 *  3. 报告 ID 必须稳定：同一 (用户, 月份) 复用同一条 renewal_report，
 *     否则看板的 reportId 会飘，用户收藏的链接会指向旧快照。
 *
 * 复用策略：该月已有 Excel 上传 → 往那份报告里补明细（保留业绩/现金流数据，
 * 因为那部分 BI 目前没接）；没有 Excel → 建一条 file_hash='bi:YYYYMM' 的报告。
 */

export type BiSyncStatus = 'succeeded' | 'auth_expired' | 'failed' | 'skipped';

export interface BiSyncResult {
  status: BiSyncStatus;
  reportId: number | null;
  statMonth: string | null;
  subjectRows: number;
  /** 科次数：(学生 ID, 科目) 去重，比 subjectRows 少掉同科多产品那几行 */
  courseCount: number;
  studentRows: number;
  purpleRows: number;
  purpleStudents: number;
  renewedStudents: number;
  greenStudents: number;
  fetchedAt: string | null;
  durationMs: number;
  message: string;
  /** true = 明细写进了当月已有的 Excel 报告 */
  mergedIntoExcel: boolean;
}

export class BiSyncError extends Error {
  readonly status: BiSyncStatus;
  constructor(status: BiSyncStatus, message: string) {
    super(message);
    this.name = 'BiSyncError';
    this.status = status;
  }
}

/** 单月行数相对上次波动超过这个比例就拒绝写入（判为口径/参数错误）。 */
const ROW_SWING_LIMIT = 0.35;
/** 上次行数不超过这个数时，百分比波动没有意义（月初一两行变三行就是 200%）。 */
const ROW_SWING_MIN_BASE = 10;

/** 同一进程内串行执行，避免「登录钩子 + 手动刷新」同时写同一个月份。 */
const inFlight = new Map<string, Promise<BiSyncResult>>();

export function isBiSyncRunning(userId?: number): boolean {
  if (userId === undefined) return inFlight.size > 0;
  return [...inFlight.keys()].some((key) => key.startsWith(userId + ':'));
}

/**
 * 科次 = (学生 ID, 科目) 去重后的一对，不是明细行数：
 * 同一科被 1对1 与 1对多 拆成两行时，续科率的分母只该 +1。
 */
function courseKey(row: { studentId: string; subject: string | null }): string {
  return row.studentId + '\u0000' + (row.subject ?? '');
}

function statOf(snapshot: BiSnapshot): {
  purpleRows: number;
  purpleStudents: number;
  renewedStudents: number;
  greenStudents: number;
  courseCount: number;
} {
  const purpleIds = new Set<string>();
  const purpleCourses = new Set<string>();
  const allCourses = new Set<string>();
  for (const row of snapshot.subjectRows) {
    allCourses.add(courseKey(row));
    if (row.subjectRenewed === 1) {
      purpleCourses.add(courseKey(row));
      purpleIds.add(row.studentId);
    }
  }
  const purpleRows = purpleCourses.size;
  const renewedIds = new Set<string>();
  for (const row of snapshot.studentRows) {
    if (row.renewed === 1) renewedIds.add(row.studentId);
  }
  let greenStudents = 0;
  renewedIds.forEach((id) => {
    if (!purpleIds.has(id)) greenStudents += 1;
  });
  return {
    purpleRows,
    purpleStudents: purpleIds.size,
    renewedStudents: renewedIds.size,
    greenStudents,
    courseCount: allCourses.size,
  };
}

function currentDetailCounts(reportId: number): { subject: number; student: number } {
  const subject = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_subject_detail WHERE report_id = ?')
    .get(reportId) as { n: number };
  const student = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_student_detail WHERE report_id = ?')
    .get(reportId) as { n: number };
  return { subject: Number(subject?.n ?? 0), student: Number(student?.n ?? 0) };
}

function assertRowSwing(
  prev: { subject: number; student: number },
  next: { subject: number; student: number },
  statMonth: string,
  now: string,
): void {
  const check = (label: string, before: number, after: number): void => {
    if (before <= 0) return; // 首月没有可比基数
    // 增长且基数小/当月累积时放行：月初一两行变三行就是 200%；
    // 只有行数骤降才可能是口径变窄或参数写错，始终拦截。
    if (after >= before && (before <= ROW_SWING_MIN_BASE || statMonth === now)) return;
    const delta = Math.abs(after - before) / before;
    if (delta > ROW_SWING_LIMIT) {
      throw new BiSyncError(
        'failed',
        label +
          '行数从 ' +
          before +
          ' 变成 ' +
          after +
          '（波动 ' +
          Math.round(delta * 100) +
          '%），超过 ' +
          Math.round(ROW_SWING_LIMIT * 100) +
          '% 阈值，已拒绝覆盖。请先核对 BI 侧数据是否正常。',
      );
    }
  };
  check('续科明细', prev.subject, next.subject);
  check('续生明细', prev.student, next.student);
}

function pickTargetReport(userId: number, statMonth: string): { reportId: number; mergedIntoExcel: boolean } {
  const target = resolveMonthReport(userId, statMonth, {
    fileName: 'BI 实时同步',
    fileHashPrefix: 'bi',
    note: '由数据平台 BI 明细接口同步',
  });
  // mergedIntoExcel 的真意是「要不要提醒这批会覆盖用户上传的表」，不是「是不是新建的」
  return { reportId: target.reportId, mergedIntoExcel: target.kind === 'excel' };
}

function writeSnapshot(reportId: number, snapshot: BiSnapshot, mergedIntoExcel: boolean): void {
  const insSubject = renewalDb.prepare(`
    INSERT INTO renewal_subject_detail
      (report_id, student_id, student_name, teacher, teacher_no, manager, grade, subject_group,
       big_subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
       course_product, subject_renewed, renew_product, renew_hours, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insStudent = renewalDb.prepare(`
    INSERT INTO renewal_student_detail
      (report_id, student_id, student_name, manager, grade, first_enroll_date, enroll_days,
       coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const run = renewalDb.transaction(() => {
    renewalDb.prepare('DELETE FROM renewal_subject_detail WHERE report_id = ?').run(reportId);
    renewalDb.prepare('DELETE FROM renewal_student_detail WHERE report_id = ?').run(reportId);

    for (const r of snapshot.subjectRows) {
      insSubject.run(
        reportId,
        r.studentId,
        r.studentName,
        r.teacher,
        r.teacherNo,
        r.manager,
        r.grade,
        r.subjectGroup,
        r.bigSubjectGroup,
        r.subject,
        r.remainingHours,
        r.remainingSegment,
        r.lastMonthSubjectStatus,
        r.courseProduct,
        r.subjectRenewed,
        r.renewProduct,
        r.renewHours,
        r.sourceRow,
      );
    }
    for (const r of snapshot.studentRows) {
      insStudent.run(
        reportId,
        r.studentId,
        r.studentName,
        r.manager,
        r.grade,
        r.firstEnrollDate,
        r.enrollDays,
        r.coef,
        r.type,
        r.courseProduct,
        r.classLast1,
        r.classLast2,
        r.renewed,
        r.renewTime,
        r.sourceRow,
      );
    }

    const note =
      (mergedIntoExcel ? '业绩/业绩明细保留 Excel 原值；' : '') +
      '续科率与续生率明细已由 BI 实时同步于 ' +
      localStamp(snapshot.fetchedAt);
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
      .run(note, mergedIntoExcel ? 1 : 0, snapshot.subjectRows.length, mergedIntoExcel ? 1 : 0, reportId);
  });

  run();
}

/** ISO（UTC）→ 库里统一的 UTC+8 文本；同一列不能出现两种时间基准 */
function localStamp(iso: string | null): string {
  const parsed = iso ? Date.parse(iso) : NaN;
  const ms = Number.isFinite(parsed) ? parsed : Date.now();
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function recordSync(
  userId: number,
  reportId: number | null,
  statMonth: string | null,
  status: BiSyncStatus,
  message: string,
  snapshot: BiSnapshot | null,
  durationMs: number,
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_bi_sync
      (report_id, uploaded_by, stat_month, status, message, subject_rows, student_rows, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      reportId,
      userId,
      statMonth,
      status,
      message,
      snapshot?.subjectRows.length ?? 0,
      snapshot?.studentRows.length ?? 0,
      durationMs,
    );
}

/** 执行一次同步（幂等）。失败不抛，统一返回带 status 的结果，便于登录钩子 fire-and-forget。 */
export async function runBiSync(
  userId: number,
  options: { sumMonth?: number; force?: boolean } = {},
): Promise<BiSyncResult> {
  const sumMonth = options.sumMonth ?? currentSumMonth();
  // 同一用户同一自然月只需合并一次请求；不同用户或不同月份必须各自运行，不能复用别人的返回。
  const flightKey = userId + ':' + sumMonth;
  const existing = inFlight.get(flightKey);
  if (existing) return existing;
  const pending = (async (): Promise<BiSyncResult> => {
    const startedAt = Date.now();
    const statMonth = sumMonthToStatMonth(sumMonth);
    const session = readSession(userId);
    if (!session) {
      const message = '还没有保存 BI 会话，请先在 BI 登录后把 Cookie 粘进设置里';
      recordSync(userId, null, statMonth, 'auth_expired', message, null, Date.now() - startedAt);
      return {
        status: 'auth_expired',
        reportId: null,
        statMonth,
        subjectRows: 0,
        courseCount: 0,
        studentRows: 0,
        purpleRows: 0,
        purpleStudents: 0,
        renewedStudents: 0,
        greenStudents: 0,
        fetchedAt: null,
        durationMs: Date.now() - startedAt,
        message,
        mergedIntoExcel: false,
      };
    }

    let snapshot: BiSnapshot | null = null;
    let reportId: number | null = null;
    try {
      snapshot = await fetchMonthSnapshot(session, sumMonth);
      if (snapshot.subjectRows.length === 0 && snapshot.studentRows.length === 0) {
        throw new BiSyncError(
          'failed',
          'BI 返回 0 行数据（' + statMonth + '）。请确认该月是否已开表，或 BI 侧是否改了口径。',
        );
      }

      const target = pickTargetReport(userId, statMonth);
      reportId = target.reportId;
      const prev = currentDetailCounts(reportId);
      assertRowSwing(
        prev,
        { subject: snapshot.subjectRows.length, student: snapshot.studentRows.length },
        statMonth,
        sumMonthToStatMonth(currentSumMonth()),
      );

      writeSnapshot(reportId, snapshot, target.mergedIntoExcel);

      const stat = statOf(snapshot);
      const durationMs = Date.now() - startedAt;
      const message =
        '已同步 ' +
        statMonth +
        '：续科 ' +
        stat.courseCount +
        ' 科次（' +
        snapshot.subjectRows.length +
        ' 行明细）/ 续生 ' +
        snapshot.studentRows.length +
        ' 人';
      recordSync(userId, reportId, statMonth, 'succeeded', message, snapshot, durationMs);
      log.info({ userId, reportId, statMonth, ...stat }, 'BI 同步完成');
      return {
        status: 'succeeded',
        reportId,
        statMonth,
        subjectRows: snapshot.subjectRows.length,
        studentRows: snapshot.studentRows.length,
        ...stat,
        fetchedAt: snapshot.fetchedAt,
        durationMs,
        message,
        mergedIntoExcel: target.mergedIntoExcel,
      } satisfies BiSyncResult;
    } catch (error) {
      const status: BiSyncStatus = error instanceof BiAuthError ? 'auth_expired' : 'failed';
      const message = error instanceof Error ? error.message : String(error);
      recordSync(userId, reportId, statMonth, status, message, snapshot, Date.now() - startedAt);
      log.warn({ err: message, status }, 'BI 同步失败');
      return {
        status,
        reportId,
        statMonth,
        subjectRows: snapshot?.subjectRows.length ?? 0,
        courseCount: 0,
        studentRows: snapshot?.studentRows.length ?? 0,
        purpleRows: 0,
        purpleStudents: 0,
        renewedStudents: 0,
        greenStudents: 0,
        fetchedAt: snapshot?.fetchedAt ?? null,
        durationMs: Date.now() - startedAt,
        message,
        mergedIntoExcel: false,
      };
    } finally {
      // 无会话分支在上面就 return 了，走不到这里；真正的复位统一由外层的 settled 回调做
    }
  })();
  inFlight.set(flightKey, pending);
  // 复位覆盖所有出口（含无会话的提前 return），并且只清自己这条，不影响并发中的别的用户/月份。
  const reset = () => {
    if (inFlight.get(flightKey) === pending) inFlight.delete(flightKey);
  };
  pending.then(reset, reset);
  return pending;
}

export interface BiSyncSummary {
  status: BiSyncStatus | null;
  message: string | null;
  statMonth: string | null;
  reportId: number | null;
  syncedAt: string | null;
  subjectRows: number;
  studentRows: number;
  durationMs: number;
  /** 距上次成功同步的分钟数；从未成功过为 null */
  ageMinutes: number | null;
  hasSession: boolean;
  sessionSavedAt: string | null;
  running: boolean;
}

export function getBiSyncSummary(userId: number): BiSyncSummary {
  const last = renewalDb
    .prepare(
      `
    SELECT * FROM renewal_bi_sync WHERE uploaded_by = ? ORDER BY id DESC LIMIT 1
  `,
    )
    .get(userId) as any;

  const lastOk = renewalDb
    .prepare(
      `
    SELECT * FROM renewal_bi_sync WHERE uploaded_by = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1
  `,
    )
    .get(userId) as any;

  const session = readSession(userId);
  let ageMinutes: number | null = null;
  if (lastOk?.fetched_at) {
    const at = new Date(String(lastOk.fetched_at).replace(' ', 'T') + '+08:00').getTime();
    if (Number.isFinite(at)) ageMinutes = Math.max(0, Math.round((Date.now() - at) / 60000));
  }

  return {
    status: last ? (String(last.status) as BiSyncStatus) : null,
    message: last?.message ?? null,
    statMonth: last?.stat_month ?? null,
    reportId: last?.report_id ?? null,
    syncedAt: lastOk?.fetched_at ?? null,
    subjectRows: Number(lastOk?.subject_rows ?? 0),
    studentRows: Number(lastOk?.student_rows ?? 0),
    durationMs: Number(last?.duration_ms ?? 0),
    ageMinutes,
    hasSession: !!session,
    sessionSavedAt: session?.savedAt ?? null,
    running: isBiSyncRunning(userId),
  };
}

/** 登录后自动同步：cookie 有效、上次成功同步超过 30 分钟才跑，避免反复登录刷 BI。 */
const LOGIN_SYNC_MIN_INTERVAL_MS = 30 * 60 * 1000;

export function shouldSyncOnLogin(userId: number): boolean {
  if (!readSession(userId)) return false;
  const lastOk = renewalDb
    .prepare(
      `
    SELECT fetched_at FROM renewal_bi_sync WHERE uploaded_by = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1
  `,
    )
    .get(userId) as { fetched_at?: string } | undefined;
  if (!lastOk?.fetched_at) return true;
  const at = new Date(String(lastOk.fetched_at).replace(' ', 'T') + '+08:00').getTime();
  if (!Number.isFinite(at)) return true;
  return Date.now() - at > LOGIN_SYNC_MIN_INTERVAL_MS;
}

/** 登录钩子用：不 await，失败只记日志。 */
export function triggerSyncOnLogin(userId: number): void {
  try {
    if (!shouldSyncOnLogin(userId)) return;
    void runBiSync(userId).catch((error) => {
      log.warn({ err: (error as Error).message, userId }, '登录后 BI 同步异常');
    });
  } catch (error) {
    log.warn({ err: (error as Error).message, userId }, '登录后 BI 同步调度失败');
  }
}

/** 仅供测试/迁移：把 Playwright 导出的 cookie 数组灌进会话文件。 */
export function importCookieArray(userId: number, list: Array<{ name?: string; value?: string }>): void {
  saveSessionFromCookieArray(list, undefined, userId);
}
