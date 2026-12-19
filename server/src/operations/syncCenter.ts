/**
 * 统一同步中心：把 BI / BOSS / 教学平台的同步拆成「数据类别 × 周期」的持久化任务。
 * 每个任务独立落状态、行数、尝试次数与结果；进程重启或请求中断后，已完成任务不重跑，
 * 未完成的继续，失败/跳过的按同一个月或周重试。旧 /operations/data/sync 保留不动。
 */
import { renewalDb } from '../renewal/db.js';
import { readSession, fetchReportStruct, fetchReportRows, fetchDimensionDefault, type BiSession } from '../renewal/biClient.js';
import { runBiSync } from '../renewal/biSync.js';
import { runBossSync } from '../renewal/bossSync.js';
import { runPlanSync } from '../renewal/biPlan.js';
import { syncMetricReports, type MetricReader } from './metricSync.js';
import { syncMonthlyFacts, syncConsumeHistory } from './monthlyFacts.js';
import { runTeachingSync, TeachingAuthError } from './teachingSync.js';
import { syncTeacherIncome } from './teacherIncome.js';
import { syncOpsLive } from './opsLive.js';
import { syncOpsDailyIncome } from './opsDailyIncome.js';
import { syncOpsTeaching } from './opsTeach.js';
import { syncOpsCapacity } from './opsCapacity.js';
import { syncOpsCashflow } from './opsCashflow.js';
import { syncWeeklyRiskWeek, recentSettledWeeks, settledWeekOf } from './weeklyRisk.js';

export type SyncRunMode = 'incremental' | 'backfill' | 'refresh';
export type SyncTaskStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type SyncRunStatus = 'running' | 'interrupted' | 'succeeded' | 'partial' | 'failed' | 'empty';
export type SyncSource = 'BI' | 'BOSS' | '教学平台';
export type SyncCadence = '月度' | '周度' | '实时快照';

export interface SyncCategoryDef {
  key: string;
  label: string;
  source: SyncSource;
  cadence: SyncCadence;
  description: string;
}

export const SYNC_CATEGORIES: SyncCategoryDef[] = [
  { key: 'renewal_rates', label: '续科率 / 续生率', source: 'BI', cadence: '月度', description: '续科科次明细与续生学生明细，合并进当月续费批次' },
  { key: 'personal_performance', label: '个人业绩与预存券', source: 'BOSS', cadence: '月度', description: '个人业绩统计明细、预存定金券' },
  { key: 'monthly_metrics', label: '3S 通用经营指标', source: 'BI', cadence: '月度', description: '所有 source=bi 的月度指标报表，逐张落指标与原始行' },
  { key: 'monthly_matrix', label: '月度事实矩阵与课消历史', source: 'BI', cadence: '月度', description: '月度事实、状态快照、停课事件与历史课消' },
  { key: 'teaching_3s', label: '教学平台 3S', source: '教学平台', cadence: '月度', description: '教学平台各模型指标与原始批次' },
  { key: 'teacher_income', label: '教师收入', source: 'BI', cadence: '月度', description: '教师月收入与逐日明细' },
  { key: 'ops_live', label: '经营实时目标与逐日课消', source: 'BI', cadence: '月度', description: '目标达成（含上年同比）与逐日课消' },
  { key: 'finance_daily', label: '财务日营业收入', source: 'BI', cadence: '月度', description: '所选月财务日营业收入快照' },
  { key: 'ops_teaching', label: '分科教学月报', source: 'BI', cadence: '月度', description: '所选年与上一年的分科教学月报' },
  { key: 'ops_cashflow', label: '月度现金流快照', source: 'BI', cadence: '实时快照', description: '当前组织完整月现金流快照' },
  { key: 'ops_capacity', label: '排课产能快照', source: 'BI', cadence: '实时快照', description: '今天起 31 天排课产能' },
  { key: 'plan_snapshot', label: '排课与余额快照', source: 'BI', cadence: '实时快照', description: '本周/下周排课、今日余额、在册学生与本月课消' },
  { key: 'weekly_avg', label: '单科周均分母', source: 'BI', cadence: '周度', description: '已结算周的单位/单科明细和汇总指标，按周整周替换' },
];

export const SNAPSHOT_CATEGORIES = SYNC_CATEGORIES.filter(item => item.cadence === '实时快照').map(item => item.key);
export const BACKFILL_CATEGORIES = SYNC_CATEGORIES.filter(item => item.cadence !== '实时快照').map(item => item.key);
const CATEGORY_MAP = new Map(SYNC_CATEGORIES.map(item => [item.key, item]));

export class SyncCenterError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

export interface SyncTaskRecord {
  id: number; run_id: number; seq: number; category: string; category_label: string; source: SyncSource;
  cadence: SyncCadence; period: string; status: SyncTaskStatus; attempts: number; rows: number;
  message: string; checkpoint_json: string; started_at: string | null; finished_at: string | null; updated_at: string;
}

export interface SyncTaskDto {
  id: number; seq: number; category: string; categoryLabel: string; source: SyncSource; cadence: SyncCadence;
  period: string; status: SyncTaskStatus; attempts: number; rows: number; message: string;
  checkpoint: unknown; startedAt: string | null; finishedAt: string | null; updatedAt: string;
}

export interface SyncRunDto {
  id: number; mode: SyncRunMode; status: SyncRunStatus; params: Record<string, unknown>;
  createdAt: string; startedAt: string | null; finishedAt: string | null; message: string;
  counts: { total: number; succeeded: number; failed: number; skipped: number; pending: number; running: number };
  tasks: SyncTaskDto[];
}

export interface SyncCenterStatus {
  activeRunId: number | null;
  categories: SyncCategoryDef[];
  runs: SyncRunDto[];
  generatedAt: string;
}

export interface SyncRunInput {
  mode?: SyncRunMode;
  categories?: string[];
  months?: string[];
  monthsBack?: number;
  weekStarts?: string[];
  weekCount?: number;
}

export interface SyncTaskOutcome {
  status: 'succeeded' | 'failed' | 'skipped';
  rows?: number;
  message?: string;
  checkpoint?: Record<string, unknown>;
}

export type SyncTaskExecutor = (task: SyncTaskRecord, context: { userId: number; runId: number }) => Promise<SyncTaskOutcome>;

let tablesReady = false;
let activeRunId: number | null = null;
let activePromise: Promise<void> | null = null;

function ensureTables(): void {
  if (tablesReady) return;
  renewalDb.exec([
    'CREATE TABLE IF NOT EXISTS data_sync_run (',
    '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
    '  user_id INTEGER NOT NULL,',
    '  mode TEXT NOT NULL,',
    '  params_json TEXT NOT NULL,',
    '  status TEXT NOT NULL,',
    '  message TEXT NOT NULL DEFAULT \'\',',
    '  created_at TEXT NOT NULL,',
    '  started_at TEXT,',
    '  finished_at TEXT',
    ');',
    'CREATE TABLE IF NOT EXISTS data_sync_task (',
    '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
    '  run_id INTEGER NOT NULL,',
    '  seq INTEGER NOT NULL,',
    '  category TEXT NOT NULL,',
    '  category_label TEXT NOT NULL,',
    '  source TEXT NOT NULL,',
    '  cadence TEXT NOT NULL,',
    '  period TEXT NOT NULL,',
    '  status TEXT NOT NULL DEFAULT \'pending\',',
    '  attempts INTEGER NOT NULL DEFAULT 0,',
    '  rows INTEGER NOT NULL DEFAULT 0,',
    '  message TEXT NOT NULL DEFAULT \'\',',
    '  checkpoint_json TEXT NOT NULL DEFAULT \'{}\',',
    '  started_at TEXT,',
    '  finished_at TEXT,',
    '  updated_at TEXT NOT NULL,',
    '  UNIQUE(run_id, category, period)',
    ');',
    'CREATE INDEX IF NOT EXISTS idx_data_sync_task_run ON data_sync_task(run_id, seq);',
  ].join('\n'));
  tablesReady = true;
}

function nowIso(): string { return new Date().toISOString(); }
function beijingMonth(now = new Date()): string { return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 7); }
function monthList(latestMonth: string, count: number): string[] {
  const [year, month] = latestMonth.split('-').map(Number);
  const list: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    list.push(d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'));
  }
  return list;
}
function parseJson(text: string): any { try { return JSON.parse(text); } catch { return {}; } }

function countsOf(tasks: Array<{ status: SyncTaskStatus }>) {
  const counts = { total: tasks.length, succeeded: 0, failed: 0, skipped: 0, pending: 0, running: 0 };
  for (const task of tasks) counts[task.status] += 1;
  return counts;
}

function taskDto(row: SyncTaskRecord): SyncTaskDto {
  return {
    id: row.id, seq: row.seq, category: row.category, categoryLabel: row.category_label, source: row.source,
    cadence: row.cadence, period: row.period, status: row.status, attempts: row.attempts, rows: row.rows,
    message: row.message, checkpoint: parseJson(row.checkpoint_json), startedAt: row.started_at,
    finishedAt: row.finished_at, updatedAt: row.updated_at,
  };
}

function runDto(row: any, tasks: SyncTaskRecord[]): SyncRunDto {
  return {
    id: row.id, mode: row.mode, status: row.status, params: parseJson(row.params_json),
    createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
    message: row.message, counts: countsOf(tasks), tasks: tasks.map(taskDto),
  };
}

function tasksOfRun(runId: number): SyncTaskRecord[] {
  return renewalDb.prepare('SELECT * FROM data_sync_task WHERE run_id = ? ORDER BY seq, id').all(runId) as SyncTaskRecord[];
}

function readRun(runId: number): SyncRunDto | null {
  const row = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId);
  return row ? runDto(row, tasksOfRun(runId)) : null;
}

/** 把进程重启前卡在 running 的任务放回待继续；有活跃任务时不碰。 */
function recoverInterrupted(): void {
  if (activeRunId !== null) return;
  const runningRuns = renewalDb.prepare('SELECT id FROM data_sync_run WHERE status = ?').all('running') as Array<{ id: number }>;
  if (runningRuns.length === 0) return;
  const stamp = nowIso();
  const recover = renewalDb.transaction(() => {
    renewalDb.prepare('UPDATE data_sync_task SET status = ?, message = ?, updated_at = ? WHERE status = ?')
      .run('pending', '上次同步中断，等待继续', stamp, 'running');
    for (const item of runningRuns) {
      const tasks = tasksOfRun(item.id);
      const counts = countsOf(tasks);
      if (counts.pending + counts.running > 0) {
        renewalDb.prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = NULL WHERE id = ? AND status = ?')
          .run('interrupted', '上次同步被中断，点「重试失败与中断项」从断点继续', item.id, 'running');
      } else {
        const final = finalRunStatus(tasks);
        renewalDb.prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = COALESCE(finished_at, ?) WHERE id = ? AND status = ?')
          .run(final.status, final.message, stamp, item.id, 'running');
      }
    }
  });
  recover();
}

export function getSyncCenterStatus(limit = 5, userId?: number): SyncCenterStatus {
  ensureTables();
  recoverInterrupted();
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
  const rows = (userId === undefined
    ? renewalDb.prepare('SELECT * FROM data_sync_run ORDER BY id DESC LIMIT ?').all(safeLimit)
    : renewalDb.prepare('SELECT * FROM data_sync_run WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, safeLimit)) as any[];
  // 活跃任务是全进程串行持有的资源：只有它属于当前用户时才把 ID 交给页面，避免别人的任务让自己的按钮一直转圈。
  // 系统忙时本用户启动会被 409 拒绝并拿到明确原因。
  let visibleActiveRunId: number | null = activeRunId;
  if (userId !== undefined && activeRunId !== null) {
    const active = renewalDb.prepare('SELECT user_id FROM data_sync_run WHERE id = ?').get(activeRunId) as { user_id: number } | undefined;
    if (!active || active.user_id !== userId) visibleActiveRunId = null;
  }
  return {
    activeRunId: visibleActiveRunId, categories: SYNC_CATEGORIES,
    runs: rows.map(row => runDto(row, tasksOfRun(row.id))), generatedAt: nowIso(),
  };
}

export function getSyncRun(runId: number, userId?: number): SyncRunDto | null {
  ensureTables();
  recoverInterrupted();
  const row = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId) as any;
  if (!row || (userId !== undefined && row.user_id !== userId)) return null;
  return runDto(row, tasksOfRun(runId));
}

function assertMode(value: unknown): SyncRunMode {
  if (value === undefined || value === null || value === '') return 'incremental';
  if (value === 'incremental' || value === 'backfill' || value === 'refresh') return value;
  throw new SyncCenterError('同步模式只能是 incremental / backfill / refresh');
}

function normalizedMonths(input: SyncRunInput, now: Date): string[] {
  const current = beijingMonth(now);
  if (Array.isArray(input.months) && input.months.length > 0) {
    const unique = [...new Set(input.months)];
    if (unique.length > 36) throw new SyncCenterError('一次最多回填 36 个月');
    for (const month of unique) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new SyncCenterError('月份格式应为 YYYY-MM：' + month);
    }
    return unique.sort().reverse();
  }
  const count = input.monthsBack === undefined ? 1 : Number(input.monthsBack);
  if (!Number.isInteger(count) || count < 1 || count > 36) throw new SyncCenterError('回填月数需为 1–36 的整数');
  return monthList(current, count);
}

function normalizedWeekStarts(input: SyncRunInput, now: Date): string[] {
  if (Array.isArray(input.weekStarts) && input.weekStarts.length > 0) {
    const unique = [...new Set(input.weekStarts)];
    if (unique.length > 52) throw new SyncCenterError('一次最多回填 52 周');
    const currentWeekStart = recentSettledWeeks(1, now)[0];
    const targets = unique.map(weekStart => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) throw new SyncCenterError('周起始日格式应为 YYYY-MM-DD：' + weekStart);
      let target;
      try { target = settledWeekOf(weekStart); } catch (error) { throw new SyncCenterError(error instanceof Error ? error.message : String(error)); }
      if (target.weekEnd >= currentWeekStart.weekStart) throw new SyncCenterError('这一周还没结算完：' + weekStart);
      return weekStart;
    });
    return targets.sort().reverse();
  }
  const count = input.weekCount === undefined ? 1 : Number(input.weekCount);
  if (!Number.isInteger(count) || count < 1 || count > 52) throw new SyncCenterError('回填周数需为 1–52 的整数');
  return recentSettledWeeks(count, now).map(item => item.weekStart);
}

export interface PlannedTask { seq: number; category: SyncCategoryDef; period: string; }

export function planSyncTasks(input: SyncRunInput, now: Date = new Date()): { mode: SyncRunMode; tasks: PlannedTask[]; params: Record<string, unknown> } {
  const mode = assertMode(input.mode);
  let requested = Array.isArray(input.categories) ? [...new Set(input.categories)] : [];
  for (const key of requested) if (!CATEGORY_MAP.has(key)) throw new SyncCenterError('未知同步类别：' + key);
  if (requested.length === 0) {
    requested = mode === 'refresh' ? [...SNAPSHOT_CATEGORIES] : mode === 'backfill' ? [...BACKFILL_CATEGORIES] : SYNC_CATEGORIES.map(item => item.key);
  }
  const chosen = requested.map(key => CATEGORY_MAP.get(key)!).sort((a, b) => SYNC_CATEGORIES.indexOf(a) - SYNC_CATEGORIES.indexOf(b));
  const hasSnapshot = chosen.some(item => item.cadence === '实时快照');
  const hasPeriodic = chosen.some(item => item.cadence !== '实时快照');
  if (mode === 'refresh' && !hasSnapshot) throw new SyncCenterError('快照刷新只接受实时快照类别');
  if (mode === 'refresh' && hasPeriodic) throw new SyncCenterError('快照刷新不能混入月度或周度类别，请改用增量或历史回填');
  if (mode === 'backfill' && !hasPeriodic) throw new SyncCenterError('历史回填只接受月度或周度类别');
  if (mode === 'backfill' && hasSnapshot) throw new SyncCenterError('实时快照没有历史可回填，请改用快照刷新');

  const months = chosen.some(item => item.cadence === '月度') ? normalizedMonths(input, now) : [];
  const weeks = chosen.some(item => item.cadence === '周度') ? normalizedWeekStarts(input, now) : [];
  const tasks: PlannedTask[] = [];
  for (const category of chosen) {
    if (category.cadence === '月度') {
      for (const month of months) tasks.push({ seq: tasks.length + 1, category, period: month });
    } else if (category.cadence === '周度') {
      for (const week of weeks) tasks.push({ seq: tasks.length + 1, category, period: week });
    } else {
      tasks.push({ seq: tasks.length + 1, category, period: 'latest' });
    }
  }
  if (tasks.length === 0) throw new SyncCenterError('没有可执行的同步任务');
  if (tasks.length > 240) throw new SyncCenterError('一次任务超过 240 项，请缩小月份或类别范围');
  return { mode, tasks, params: { months, weekStarts: weeks, categories: chosen.map(item => item.key) } };
}

function finalRunStatus(tasks: SyncTaskRecord[]): { status: SyncRunStatus; message: string } {
  const c = countsOf(tasks);
  const done = c.succeeded + c.failed + c.skipped;
  const summary = '共 ' + c.total + ' 项：成功 ' + c.succeeded + ' · 失败 ' + c.failed + ' · 跳过 ' + c.skipped + (c.pending + c.running > 0 ? ' · 待继续 ' + (c.pending + c.running) : '');
  if (c.failed > 0) return { status: c.succeeded > 0 || c.skipped > 0 ? 'partial' : 'failed', message: summary };
  if (c.succeeded > 0) return { status: c.succeeded === c.total ? 'succeeded' : 'partial', message: summary };
  return { status: done === c.total ? 'empty' : 'partial', message: summary };
}

function launchWorker(runId: number, userId: number, execute: SyncTaskExecutor): void {
  activeRunId = runId;
  activePromise = (async () => {
    try {
      const runRow = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId) as any;
      if (runRow && !runRow.started_at) renewalDb.prepare('UPDATE data_sync_run SET started_at = ? WHERE id = ?').run(nowIso(), runId);
      for (;;) {
        const task = renewalDb.prepare("SELECT * FROM data_sync_task WHERE run_id = ? AND status = 'pending' ORDER BY seq, id LIMIT 1").get(runId) as SyncTaskRecord | undefined;
        if (!task) break;
        const startedAt = nowIso();
        renewalDb.prepare("UPDATE data_sync_task SET status = 'running', attempts = attempts + 1, message = '', started_at = ?, finished_at = NULL, updated_at = ? WHERE id = ?").run(startedAt, startedAt, task.id);
        let outcome: SyncTaskOutcome;
        try {
          outcome = await execute(task, { userId, runId });
        } catch (error) {
          outcome = { status: 'failed', message: error instanceof Error ? error.message : String(error) };
        }
        const finishedAt = nowIso();
        renewalDb.prepare('UPDATE data_sync_task SET status = ?, rows = ?, message = ?, checkpoint_json = ?, finished_at = ?, updated_at = ? WHERE id = ?')
          .run(outcome.status, Math.max(0, Number(outcome.rows) || 0), outcome.message || '', JSON.stringify(outcome.checkpoint || {}), finishedAt, finishedAt, task.id);
      }
      const tasks = tasksOfRun(runId);
      const final = finalRunStatus(tasks);
      renewalDb.prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = ? WHERE id = ?').run(final.status, final.message, nowIso(), runId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      renewalDb.prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = ? WHERE id = ?').run('failed', '同步调度异常：' + message, nowIso(), runId);
    } finally {
      activeRunId = null;
      activePromise = null;
    }
  })();
}

/** 新建并启动一次同步；同一进程内串行执行，有运行中的任务时拒绝新任务。 */
export function startSyncRun(userId: number, input: SyncRunInput = {}, options: { execute?: SyncTaskExecutor; now?: Date } = {}): SyncRunDto {
  ensureTables();
  recoverInterrupted();
  if (activeRunId !== null) throw new SyncCenterError('已有同步任务在运行（#' + activeRunId + '），等它结束或先继续它', 409);
  const plan = planSyncTasks(input, options.now ?? new Date());
  const createdAt = nowIso();
  let runId = 0;
  const create = renewalDb.transaction(() => {
    const info = renewalDb.prepare("INSERT INTO data_sync_run (user_id, mode, params_json, status, message, created_at) VALUES (?, ?, ?, 'running', '', ?)")
      .run(userId, plan.mode, JSON.stringify(plan.params), createdAt);
    runId = Number(info.lastInsertRowid);
    const insert = renewalDb.prepare("INSERT INTO data_sync_task (run_id, seq, category, category_label, source, cadence, period, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)");
    for (const item of plan.tasks) insert.run(runId, item.seq, item.category.key, item.category.label, item.category.source, item.category.cadence, item.period, createdAt);
  });
  create();
  launchWorker(runId, userId, options.execute ?? executeSyncTask);
  return readRun(runId)!;
}

/** 继续一个被中断的任务，或重试其中失败/跳过的项；已完成项保持不动。 */
export function retrySyncRun(userId: number, runId: number, options: { execute?: SyncTaskExecutor; includeSkipped?: boolean } = {}): SyncRunDto {
  ensureTables();
  recoverInterrupted();
  if (activeRunId !== null) throw new SyncCenterError('已有同步任务在运行（#' + activeRunId + '），等它结束后再继续', 409);
  const row = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId) as any;
  if (!row) throw new SyncCenterError('同步任务不存在', 404);
  if (row.user_id !== userId) throw new SyncCenterError('只能继续自己的同步任务', 403);
  const reset = renewalDb.transaction(() => {
    const now = nowIso();
    const statuses = options.includeSkipped === false ? ['failed'] : ['failed', 'skipped'];
    const placeholders = statuses.map(() => '?').join(',');
    const info = renewalDb.prepare('UPDATE data_sync_task SET status = ?, message = ?, finished_at = NULL, updated_at = ? WHERE run_id = ? AND status IN (' + placeholders + ')')
      .run('pending', '等待重试', now, runId, ...statuses);
    const pending = renewalDb.prepare("SELECT COUNT(*) AS n FROM data_sync_task WHERE run_id = ? AND status = 'pending'").get(runId) as { n: number };
    if (pending.n === 0) throw new SyncCenterError('这次同步没有失败、跳过或待继续的项', 409);
    renewalDb.prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = NULL WHERE id = ?').run('running', '', runId);
    return Number(info.changes);
  });
  reset();
  launchWorker(runId, userId, options.execute ?? executeSyncTask);
  return readRun(runId)!;
}

/** 是否有同步中心任务正在执行（供旧同步入口互斥判断）。 */
export function hasActiveSyncRun(): boolean { return activeRunId !== null; }

/** 测试与诊断：等待当前活跃同步结束。 */
export async function waitForActiveSync(): Promise<void> {
  if (activePromise) await activePromise;
}

function readerFor(session: BiSession): MetricReader {
  return {
    orgId: session.orgId,
    struct: code => fetchReportStruct(session, code),
    rows: (code, select) => fetchReportRows(session, code, select),
    defaultPeriod: tableId => fetchDimensionDefault(session, tableId),
  };
}

export async function executeSyncTask(task: SyncTaskRecord, context: { userId: number; runId: number }): Promise<SyncTaskOutcome> {
  const { category, period } = task;
  const session = readSession();
  if (category === 'renewal_rates') {
    const result = await runBiSync(context.userId, { sumMonth: Number(period.replace('-', '')) });
    if (result.status === 'succeeded') return { status: 'succeeded', rows: result.subjectRows + result.studentRows, message: result.message, checkpoint: { reportId: result.reportId, subjectRows: result.subjectRows, studentRows: result.studentRows, fetchedAt: result.fetchedAt } };
    return { status: result.status === 'auth_expired' ? 'skipped' : 'failed', rows: result.subjectRows + result.studentRows, message: result.message };
  }
  if (category === 'personal_performance') {
    const result = await runBossSync(context.userId, { statMonth: period });
    if (result.status === 'succeeded') return { status: 'succeeded', rows: result.perfRows + result.depositRows, message: result.message, checkpoint: { reportId: result.reportId, perfRows: result.perfRows, depositRows: result.depositRows, totalAmount: result.totalAmount } };
    return { status: result.status === 'empty' || result.status === 'auth_expired' ? 'skipped' : 'failed', rows: result.perfRows + result.depositRows, message: result.message };
  }
  if (category === 'teaching_3s') {
    try {
      const result = await runTeachingSync(period, undefined, context.userId);
      const rows = result.models.reduce((sum, item) => sum + item.rows, 0);
      const failed = result.models.filter(item => item.status === 'failed' || item.status === 'auth_expired');
      const ok = result.models.filter(item => item.status === 'succeeded');
      if (failed.length > 0) return { status: ok.length > 0 ? 'failed' : (failed.every(item => item.status === 'auth_expired') ? 'skipped' : 'failed'), rows, message: failed.map(item => item.label + '：' + (item.message || item.status)).join('；'), checkpoint: { ok: ok.map(item => item.model), failed: failed.map(item => item.model) } };
      if (ok.length === 0) return { status: 'skipped', rows, message: '教学平台这个月没有数据' };
      return { status: 'succeeded', rows, message: '教学平台 ' + ok.length + ' 个模型同步完成，共 ' + rows + ' 行', checkpoint: { ok: ok.map(item => item.model), syncedAt: result.syncedAt } };
    } catch (error) {
      if (error instanceof TeachingAuthError) return { status: 'skipped', message: error.message };
      throw error;
    }
  }
  const needsBi = ['monthly_metrics', 'monthly_matrix', 'teacher_income', 'ops_live', 'finance_daily', 'ops_teaching', 'ops_cashflow', 'ops_capacity', 'plan_snapshot', 'weekly_avg'];
  if (needsBi.includes(category) && !session) return { status: 'skipped', message: '还没有保存 BI 会话，请先登录 BI' };
  if (category === 'monthly_metrics') {
    const results = await syncMetricReports([], readerFor(session!), { months: [period] });
    const ok = results.filter(item => item.status === 'succeeded');
    const failed = results.filter(item => item.status === 'failed' || item.status === 'auth_expired');
    const rows = ok.reduce((sum, item) => sum + item.rows, 0);
    if (failed.length > 0) return { status: 'failed', rows, message: ok.length + ' 张成功，' + failed.length + ' 张失败：' + failed.slice(0, 3).map(item => item.title + '（' + (item.message || item.status) + '）').join('、'), checkpoint: { ok: ok.map(item => item.code), failed: failed.map(item => item.code) } };
    if (ok.length === 0) return { status: 'skipped', rows, message: '这个月所有指标报表都为空' };
    return { status: 'succeeded', rows, message: ok.length + ' 张指标报表同步完成，共 ' + rows + ' 行', checkpoint: { ok: ok.map(item => item.code) } };
  }
  if (category === 'monthly_matrix') {
    const facts = await syncMonthlyFacts(session!, [period], { withSnapshots: true });
    const consume = await syncConsumeHistory(session!, [period], context.userId);
    const consumeRows = consume.reduce((sum, item) => sum + item.rows, 0);
    const rows = facts.reports.reduce((sum, item) => sum + item.rows, 0) + consumeRows;
    const errors = facts.reports.filter(item => item.error);
    if (errors.length > 0) return { status: 'failed', rows, message: errors.length + ' 张月报失败：' + errors.slice(0, 3).map(item => item.code + '（' + item.error + '）').join('、'), checkpoint: { reports: facts.reports.length, consumeRows } };
    return { status: 'succeeded', rows, message: facts.reports.length + ' 张月报与课消历史同步完成，共 ' + rows + ' 行' + (facts.snapshotRows ? '，快照 ' + facts.snapshotRows + ' 行' : ''), checkpoint: { reports: facts.reports.length, consumeRows, snapshotRows: facts.snapshotRows } };
  }
  if (category === 'teacher_income') {
    const result = await syncTeacherIncome(period, session!);
    return { status: 'succeeded', rows: result.monthRows + result.dayRows, message: '教师 ' + result.monthRows + ' 位，逐日 ' + result.dayRows + ' 条', checkpoint: { monthRows: result.monthRows, dayRows: result.dayRows } };
  }
  if (category === 'ops_live') {
    const result = await syncOpsLive(period, session!);
    return { status: 'succeeded', rows: result.targetRows + result.dayRows, message: '目标 ' + result.targetRows + ' 行，逐日课消 ' + result.dayRows + ' 行', checkpoint: { targetRows: result.targetRows, dayRows: result.dayRows } };
  }
  if (category === 'finance_daily') {
    const result = await syncOpsDailyIncome(period, session!);
    return { status: 'succeeded', rows: result.rows, message: period + ' 财务日营业收入 ' + result.rows + ' 行', checkpoint: { rows: result.rows, fetchedAt: result.fetchedAt } };
  }
  if (category === 'ops_teaching') {
    const result = await syncOpsTeaching(period, session!);
    return { status: 'succeeded', rows: result.rows, message: '分科教学月报 ' + result.months + ' 个月，共 ' + result.rows + ' 行', checkpoint: { rows: result.rows, months: result.months } };
  }
  if (category === 'ops_cashflow') {
    const result = await syncOpsCashflow(session!);
    return { status: 'succeeded', rows: result.rows, message: '完整月现金流快照 ' + result.rows + ' 行', checkpoint: { rows: result.rows, fetchedAt: result.fetchedAt } };
  }
  if (category === 'ops_capacity') {
    const result = await syncOpsCapacity(session!);
    return { status: 'succeeded', rows: result.rows, message: '排课产能快照 ' + result.rows + ' 行（' + result.rangeFrom + ' ~ ' + result.rangeTo + '）', checkpoint: { rows: result.rows, rangeFrom: result.rangeFrom, rangeTo: result.rangeTo } };
  }
  if (category === 'plan_snapshot') {
    // 快照没有历史周期：排课余额始终按今天的月份取最新一份
    const statMonth = beijingMonth();
    const row = (renewalDb.prepare('SELECT id FROM renewal_report WHERE uploaded_by = ? AND stat_month = ? ORDER BY id DESC LIMIT 1').get(context.userId, statMonth) ?? renewalDb.prepare('SELECT id FROM renewal_report WHERE uploaded_by = ? ORDER BY stat_month DESC, id DESC LIMIT 1').get(context.userId)) as { id: number } | undefined;
    if (!row) return { status: 'skipped', message: '还没有续费批次，先同步续科率 / 续生率或上传 Excel' };
    const result = await runPlanSync(row.id, { sumMonth: Number(statMonth.replace('-', '')) });
    if (result.status === 'auth_expired') return { status: 'skipped', message: result.message };
    const rows = result.windows.reduce((sum, item) => sum + item.rows, 0) + result.balanceRows + result.registerRows + result.consumeRows + result.dayRows;
    if (result.status === 'succeeded') return { status: 'succeeded', rows, message: result.message, checkpoint: { reportId: row.id, snapshot: result.snapshot, balanceRows: result.balanceRows, registerRows: result.registerRows, consumeRows: result.consumeRows } };
    return { status: 'failed', rows, message: result.message };
  }
  if (category === 'weekly_avg') {
    const result = await syncWeeklyRiskWeek(session!, period);
    if (result.status === 'succeeded') return { status: 'succeeded', rows: result.studentRows + result.subjectRows, message: result.message, checkpoint: { weekId: result.weekId, weekStart: result.weekStart, weekEnd: result.weekEnd, studentRows: result.studentRows, subjectRows: result.subjectRows, fetchedAt: result.fetchedAt } };
    return { status: result.status === 'empty' ? 'skipped' : 'failed', rows: result.studentRows + result.subjectRows, message: result.message };
  }
  return { status: 'failed', message: '未实现的同步类别：' + category };
}
