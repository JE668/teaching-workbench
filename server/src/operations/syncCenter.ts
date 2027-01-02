/**
 * 统一同步中心：把 BI / BOSS / 教学平台的同步拆成「数据类别 × 周期」的持久化任务。
 * 每个任务独立落状态、行数、尝试次数与结果；进程重启或请求中断后，已完成任务不重跑，
 * 未完成的继续，失败/跳过的按同一个月或周重试。旧 /operations/data/sync 保留不动。
 */
import { renewalDb } from '../renewal/db.js';
import {
  BiAuthError,
  readSession,
  fetchReportStruct,
  fetchReportRows,
  fetchDimensionDefault,
  fetchDimensionOptions,
  type BiSession,
} from '../renewal/biClient.js';
import { runBiSync } from '../renewal/biSync.js';
import { runBossSync } from '../renewal/bossSync.js';
import { runPlanSync } from '../renewal/biPlan.js';
import { syncMetricReports, syncWeeklyGroupArchive, WEEKLY_GROUP_CODES, type MetricReader } from './metricSync.js';
import { ALL_METRIC_REPORTS } from './metricCatalog.js';
import { syncMonthlyFacts, syncConsumeHistory } from './monthlyFacts.js';
import { runTeachingSync, TeachingAuthError } from './teachingSync.js';
import { syncTeacherIncome } from './teacherIncome.js';
import { syncOpsLive } from './opsLive.js';
import { syncOpsDailyIncome } from './opsDailyIncome.js';
import { syncOpsTeaching } from './opsTeach.js';
import { syncOpsCapacity } from './opsCapacity.js';
import { syncOpsCashflow } from './opsCashflow.js';
import { syncWeeklyRiskWeek, recentSettledWeeks, settledWeekOf, previousSettledWeek } from './weeklyRisk.js';
import { syncPersonalAttendance } from './personalAttendance.js';
import { syncBossStudents } from './schoolBossStudent.js';
import { getDataInventory } from './dataInventory.js';

export type SyncRunMode = 'incremental' | 'backfill' | 'refresh' | 'overwrite';
export type SyncBackupStatus = 'none' | 'ready' | 'restored' | 'failed' | 'expired';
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
  {
    key: 'renewal_rates',
    label: '续科率 / 续生率',
    source: 'BI',
    cadence: '月度',
    description: '续科科次明细与续生学生明细，合并进当月续费批次',
  },
  {
    key: 'personal_performance',
    label: '个人业绩与预存券',
    source: 'BOSS',
    cadence: '月度',
    description: '个人业绩统计明细、预存定金券；学生名单已独立为「BOSS 学生名单」快照',
  },
  {
    key: 'monthly_metrics',
    label: '3S 通用经营指标',
    source: 'BI',
    cadence: '月度',
    description: '通用月度指标报表；两张课消/收入报表归月矩阵，周报归周均，跨类别不重复抓取',
  },
  {
    key: 'monthly_matrix',
    label: '月度事实矩阵与课消历史',
    source: 'BI',
    cadence: '月度',
    description: '月度事实、状态快照、停课事件与历史课消',
  },
  {
    key: 'teaching_3s',
    label: '教学平台 3S',
    source: '教学平台',
    cadence: '月度',
    description: '教学平台各模型指标与原始批次',
  },
  { key: 'teacher_income', label: '教师营收', source: 'BI', cadence: '月度', description: '教师月营收与逐日明细' },
  {
    key: 'ops_live',
    label: '经营实时目标与逐日课消',
    source: 'BI',
    cadence: '月度',
    description: '目标达成（含上年同比）与逐日课消',
  },
  {
    key: 'finance_daily',
    label: '财务日营业收入',
    source: 'BI',
    cadence: '月度',
    description: '所选月财务日营业收入快照',
  },
  {
    key: 'ops_teaching',
    label: '分科教学月报',
    source: 'BI',
    cadence: '月度',
    description: '所选年与上一年的分科教学月报',
  },
  {
    key: 'personal_attendance',
    label: '个性化逐节考勤',
    source: 'BI',
    cadence: '月度',
    description:
      '按月完整抓取学生×课程的逐节计划、考勤确认与扣费时间，原子替换当月快照；驱动当前周逐日课消节奏预测与停课预警',
  },
  {
    key: 'ops_cashflow',
    label: '月度现金流快照',
    source: 'BI',
    cadence: '实时快照',
    description: '当前组织完整月现金流快照',
  },
  {
    key: 'ops_capacity',
    label: '排课产能快照',
    source: 'BI',
    cadence: '实时快照',
    description: '今天起 31 天排课产能',
  },
  {
    key: 'plan_snapshot',
    label: '排课与余额快照',
    source: 'BI',
    cadence: '实时快照',
    description: '本周/下周排课、今日余额、在册学生与本月课消',
  },
  {
    key: 'boss_students',
    label: 'BOSS 学生名单',
    source: 'BOSS',
    cadence: '实时快照',
    description: 'BOSS 全量学生名单（在读学生分布的唯一学生来源），每次整体替换；不依赖月度业绩是否有数据',
  },
  {
    key: 'weekly_avg',
    label: '单科周均与科组周报',
    source: 'BI',
    cadence: '周度',
    description: '已结算周的单位/单科明细、中心汇总与逐科组原始汇总，按周整周替换',
  },
];

export const SNAPSHOT_CATEGORIES = SYNC_CATEGORIES.filter((item) => item.cadence === '实时快照').map(
  (item) => item.key,
);
export const BACKFILL_CATEGORIES = SYNC_CATEGORIES.filter((item) => item.cadence !== '实时快照').map(
  (item) => item.key,
);
const CATEGORY_MAP = new Map(SYNC_CATEGORIES.map((item) => [item.key, item]));

/** 月报任务与月矩阵/周报任务的报表归属边界：跨类别不重复抓同一张报表。 */
const MATRIX_OWNED_METRIC_CODES = new Set([
  'subjectGroupSaturationMon',
  'subjectGroupRenewFinishMon',
  'subjectGroupActiveStopMon',
  'rptXhPersonConsumeSubjectMon',
  'rptXhIncomeCampusMon',
]);
export const monthlyMetricCodes = () =>
  ALL_METRIC_REPORTS.filter(
    (item) => item.source === 'bi' && !item.weeklyLatest && !MATRIX_OWNED_METRIC_CODES.has(item.code),
  ).map((item) => item.code);
const MAX_MONTHS_PER_RUN = 600;
const MAX_WEEKS_PER_RUN = 1040;
const MAX_TASKS_PER_RUN = 10000;
/** 同步类别 → 数据目录条目：本周期没有同步记录时，用目录判断本地是否已有历史数据。 */
const FRESHNESS_INVENTORY_KEYS: Record<string, string[]> = {
  renewal_rates: ['subject_detail', 'student_detail'],
  personal_performance: ['live_perf', 'deposit_coupon'],
  boss_students: ['boss_student'],
  monthly_metrics: ['metric_fact'],
  monthly_matrix: ['metric_fact', 'status_month', 'stop_event', 'month_consume'],
  teaching_3s: ['teaching_fact', 'teaching_batch', 'teaching_row'],
  teacher_income: ['teacher_income'],
  ops_live: ['ops_target', 'ops_daily_consume'],
  finance_daily: ['ops_daily_income'],
  ops_teaching: ['ops_teach_month'],
  personal_attendance: ['personal_attendance'],
  ops_cashflow: ['ops_cashflow_month'],
  ops_capacity: ['ops_capacity_snapshot', 'ops_capacity_day'],
  plan_snapshot: ['plan_course', 'plan_day', 'plan_balance', 'student_register', 'month_consume'],
  weekly_avg: ['weekly_avg_week', 'weekly_avg_row', 'weekly_group_metric'],
};

export class SyncCenterError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface SyncTaskRecord {
  id: number;
  run_id: number;
  seq: number;
  category: string;
  category_label: string;
  source: SyncSource;
  cadence: SyncCadence;
  period: string;
  status: SyncTaskStatus;
  attempts: number;
  rows: number;
  message: string;
  checkpoint_json: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

export interface SyncTaskDto {
  id: number;
  seq: number;
  category: string;
  categoryLabel: string;
  source: SyncSource;
  cadence: SyncCadence;
  period: string;
  status: SyncTaskStatus;
  attempts: number;
  rows: number;
  message: string;
  checkpoint: unknown;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface SyncRunDto {
  id: number;
  mode: SyncRunMode;
  status: SyncRunStatus;
  params: Record<string, unknown>;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  message: string;
  backupStatus: SyncBackupStatus;
  backedUpAt: string | null;
  rolledBackAt: string | null;
  backupRows: number;
  backupTables: Array<{ table: string; rows: number }>;
  counts: { total: number; succeeded: number; failed: number; skipped: number; pending: number; running: number };
  tasks: SyncTaskDto[];
}

export type SyncFreshnessState = 'ok' | 'missing' | 'failed' | 'running';
export interface SyncFreshnessItem {
  category: string;
  categoryLabel: string;
  source: SyncSource;
  cadence: SyncCadence;
  period: string;
  state: SyncFreshnessState;
  lastRunId: number | null;
  lastStatus: SyncTaskStatus | null;
  lastAttemptAt: string | null;
  lastSucceededAt: string | null;
  rows: number;
  message: string;
  /** 本次周期没有同步记录、但本地目录里已有历史数据时的回退信息 */
  localRows?: number;
  localLatest?: string | null;
}
export interface SyncFreshness {
  items: SyncFreshnessItem[];
  counts: { ok: number; missing: number; failed: number; running: number };
  missingCategories: string[];
  generatedAt: string;
}

export interface SyncCenterStatus {
  activeRunId: number | null;
  categories: SyncCategoryDef[];
  runs: SyncRunDto[];
  freshness: SyncFreshness;
  generatedAt: string;
}

export interface SyncBackupTable {
  table: string;
  rows: number;
}

export interface SyncRunInput {
  mode?: SyncRunMode;
  categories?: string[];
  months?: string[];
  monthsBack?: number;
  weekStarts?: string[];
  weekCount?: number;
  /** 覆盖模式必须显式确认；确认后先备份旧分区，再全量重拉替换。 */
  confirmOverwrite?: boolean;
}

export interface SyncTaskOutcome {
  status: 'succeeded' | 'failed' | 'skipped';
  rows?: number;
  message?: string;
  checkpoint?: Record<string, unknown>;
}

export type SyncTaskExecutor = (
  task: SyncTaskRecord,
  context: { userId: number; runId: number; mode: SyncRunMode },
) => Promise<SyncTaskOutcome>;

let tablesReady = false;
let activeRunId: number | null = null;
let activePromise: Promise<void> | null = null;

function ensureTables(): void {
  if (tablesReady) return;
  renewalDb.exec(
    [
      'CREATE TABLE IF NOT EXISTS data_sync_run (',
      '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
      '  user_id INTEGER NOT NULL,',
      '  mode TEXT NOT NULL,',
      '  params_json TEXT NOT NULL,',
      '  status TEXT NOT NULL,',
      "  message TEXT NOT NULL DEFAULT '',",
      '  created_at TEXT NOT NULL,',
      '  started_at TEXT,',
      '  finished_at TEXT,',
      '  backup_status TEXT NOT NULL DEFAULT "none",',
      '  backed_up_at TEXT,',
      '  rolled_back_at TEXT,',
      '  backup_rows INTEGER NOT NULL DEFAULT 0,',
      '  updated_at TEXT',
      ');',
      'CREATE TABLE IF NOT EXISTS data_sync_backup (',
      '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
      '  run_id INTEGER NOT NULL,',
      '  seq INTEGER NOT NULL,',
      '  table_name TEXT NOT NULL,',
      '  backup_table TEXT NOT NULL,',
      '  where_sql TEXT NOT NULL,',
      '  where_params_json TEXT NOT NULL,',
      '  columns_json TEXT NOT NULL,',
      '  rows INTEGER NOT NULL DEFAULT 0,',
      '  created_at TEXT NOT NULL,',
      '  UNIQUE(run_id, seq, table_name)',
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
      "  status TEXT NOT NULL DEFAULT 'pending',",
      '  attempts INTEGER NOT NULL DEFAULT 0,',
      '  rows INTEGER NOT NULL DEFAULT 0,',
      "  message TEXT NOT NULL DEFAULT '',",
      "  checkpoint_json TEXT NOT NULL DEFAULT '{}',",
      '  started_at TEXT,',
      '  finished_at TEXT,',
      '  updated_at TEXT NOT NULL,',
      '  UNIQUE(run_id, category, period)',
      ');',
      'CREATE INDEX IF NOT EXISTS idx_data_sync_task_run ON data_sync_task(run_id, seq);',
    ].join('\n'),
  );
  const runColumns = new Set(
    (renewalDb.prepare('PRAGMA table_info(data_sync_run)').all() as Array<{ name: string }>).map((item) => item.name),
  );
  if (!runColumns.has('backup_status'))
    renewalDb.exec("ALTER TABLE data_sync_run ADD COLUMN backup_status TEXT NOT NULL DEFAULT 'none'");
  if (!runColumns.has('backed_up_at')) renewalDb.exec('ALTER TABLE data_sync_run ADD COLUMN backed_up_at TEXT');
  if (!runColumns.has('rolled_back_at')) renewalDb.exec('ALTER TABLE data_sync_run ADD COLUMN rolled_back_at TEXT');
  if (!runColumns.has('backup_rows'))
    renewalDb.exec('ALTER TABLE data_sync_run ADD COLUMN backup_rows INTEGER NOT NULL DEFAULT 0');
  if (!runColumns.has('updated_at')) renewalDb.exec('ALTER TABLE data_sync_run ADD COLUMN updated_at TEXT');
  tablesReady = true;
}

function nowIso(): string {
  return new Date().toISOString();
}
function beijingMonth(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 7);
}
function beijingDate(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function monthList(latestMonth: string, count: number): string[] {
  const [year, month] = latestMonth.split('-').map(Number);
  const list: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    list.push(d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'));
  }
  return list;
}
function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function countsOf(tasks: Array<{ status: SyncTaskStatus }>) {
  const counts = { total: tasks.length, succeeded: 0, failed: 0, skipped: 0, pending: 0, running: 0 };
  for (const task of tasks) counts[task.status] += 1;
  return counts;
}

function taskDto(row: SyncTaskRecord): SyncTaskDto {
  return {
    id: row.id,
    seq: row.seq,
    category: row.category,
    categoryLabel: row.category_label,
    source: row.source,
    cadence: row.cadence,
    period: row.period,
    status: row.status,
    attempts: row.attempts,
    rows: row.rows,
    message: row.message,
    checkpoint: parseJson(row.checkpoint_json),
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    updatedAt: row.updated_at,
  };
}

function runDto(row: any, tasks: SyncTaskRecord[]): SyncRunDto {
  return {
    id: row.id,
    mode: row.mode,
    status: row.status,
    params: parseJson(row.params_json),
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    message: row.message,
    backupStatus: row.backup_status ?? 'none',
    backedUpAt: row.backed_up_at ?? null,
    rolledBackAt: row.rolled_back_at ?? null,
    backupRows: Number(row.backup_rows ?? 0),
    backupTables: (
      renewalDb
        .prepare('SELECT table_name, rows FROM data_sync_backup WHERE run_id = ? ORDER BY seq')
        .all(row.id) as Array<{ table_name: string; rows: number }>
    ).map((item) => ({ table: item.table_name, rows: Number(item.rows) })),
    counts: countsOf(tasks),
    tasks: tasks.map(taskDto),
  };
}

function tasksOfRun(runId: number): SyncTaskRecord[] {
  return renewalDb
    .prepare('SELECT * FROM data_sync_task WHERE run_id = ? ORDER BY seq, id')
    .all(runId) as SyncTaskRecord[];
}

function readRun(runId: number): SyncRunDto | null {
  const row = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId);
  return row ? runDto(row, tasksOfRun(runId)) : null;
}

/**
 * 心跳超时阈值：运行中的 run 每隔 HEARTBEAT_MS 刷新 updated_at；
 * 超过 STALE_RUN_MS 没有任何心跳，就认为持有它的进程已经不在了。
 */
const HEARTBEAT_MS = 20_000;
const STALE_RUN_MS = 3 * 60_000;

/**
 * 把遗留的 running 任务放回待继续。
 * 本进程正在跑的 run 不会被动；其它 run 只有在最后一次心跳超过 STALE_RUN_MS 时才回收，
 * 这样同一进程内不会误伤刚启动的任务，多实例部署下也能识别另一个实例崩溃留下的任务。
 */
function recoverInterrupted(): void {
  const stamp = nowIso();
  const runningRuns = renewalDb
    .prepare('SELECT id, updated_at FROM data_sync_run WHERE status = ?')
    .all('running') as Array<{
    id: number;
    updated_at: string | null;
  }>;
  const stale = runningRuns.filter((item) => {
    if (item.id === activeRunId) return false;
    const updated = item.updated_at ? Date.parse(item.updated_at) : 0;
    return !Number.isFinite(updated) || Date.now() - updated > STALE_RUN_MS;
  });
  if (stale.length === 0) return;
  const recover = renewalDb.transaction(() => {
    for (const item of stale) {
      renewalDb
        .prepare('UPDATE data_sync_task SET status = ?, message = ?, updated_at = ? WHERE run_id = ? AND status = ?')
        .run('pending', '上次同步中断，等待继续', stamp, item.id, 'running');
    }
    for (const item of stale) {
      const tasks = tasksOfRun(item.id);
      const counts = countsOf(tasks);
      if (counts.pending + counts.running > 0) {
        renewalDb
          .prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = NULL WHERE id = ? AND status = ?')
          .run('interrupted', '上次同步被中断，点「重试失败与中断项」从断点继续', item.id, 'running');
      } else {
        const final = finalRunStatus(tasks);
        renewalDb
          .prepare(
            'UPDATE data_sync_run SET status = ?, message = ?, finished_at = COALESCE(finished_at, ?) WHERE id = ? AND status = ?',
          )
          .run(final.status, final.message, stamp, item.id, 'running');
      }
    }
  });
  recover();
}

/** 以统一同步中心的持久化记录为准，巡检每个类别「当前应存在的周期」是否已成功落库。 */
export function getSyncFreshness(userId?: number, now: Date = new Date()): SyncFreshness {
  ensureTables();
  const expected = planSyncTasks({ mode: 'incremental' }, now).tasks;
  const inventory = getDataInventory(now.getTime(), userId ?? 1).items;
  const localByCategory = (category: string): { rows: number; latest: string | null } => {
    const keys = FRESHNESS_INVENTORY_KEYS[category] ?? [];
    const items = inventory.filter((item) => keys.includes(item.key) && !item.retired && item.rows > 0);
    const latest = items
      .map((item) => item.latest)
      .filter((value): value is string => !!value)
      .sort()
      .at(-1);
    return { rows: items.reduce((sum, item) => sum + item.rows, 0), latest: latest ?? null };
  };
  const items = expected.map((task) => {
    const ownerSql = userId === undefined ? '' : ' AND r.user_id = ?';
    const args = userId === undefined ? [task.category.key, task.period] : [task.category.key, task.period, userId];
    const latest = renewalDb
      .prepare(
        'SELECT t.*, r.created_at AS run_created_at FROM data_sync_task t JOIN data_sync_run r ON r.id = t.run_id WHERE t.category = ? AND t.period = ?' +
          ownerSql +
          ' ORDER BY t.id DESC LIMIT 1',
      )
      .get(...args) as any;
    const succeeded = renewalDb
      .prepare(
        "SELECT t.finished_at FROM data_sync_task t JOIN data_sync_run r ON r.id = t.run_id WHERE t.category = ? AND t.period = ? AND t.status = 'succeeded'" +
          ownerSql +
          ' ORDER BY t.id DESC LIMIT 1',
      )
      .get(...args) as any;
    const state: SyncFreshnessState = !latest
      ? 'missing'
      : latest.status === 'succeeded'
        ? 'ok'
        : latest.status === 'pending' || latest.status === 'running'
          ? 'running'
          : 'failed';
    const local = !latest ? localByCategory(task.category.key) : { rows: 0, latest: null };
    return {
      category: task.category.key,
      categoryLabel: task.category.label,
      source: task.category.source,
      cadence: task.category.cadence,
      period: task.period,
      state,
      lastRunId: latest ? Number(latest.run_id) : null,
      lastStatus: latest ? (latest.status as SyncTaskStatus) : null,
      lastAttemptAt: latest ? String(latest.updated_at ?? latest.run_created_at ?? '') : null,
      lastSucceededAt: succeeded ? String(succeeded.finished_at ?? '') : null,
      rows: latest ? Number(latest.rows ?? 0) : 0,
      message: latest
        ? String(latest.message ?? '')
        : local.rows > 0
          ? '历史同步已有数据（' +
            local.rows +
            ' 行' +
            (local.latest ? '，最近写入 ' + local.latest : '') +
            '），本次周期未记录'
          : '尚未执行过这个周期的同步',
      ...(local.rows > 0 ? { localRows: local.rows, localLatest: local.latest } : {}),
    };
  });
  const counts = { ok: 0, missing: 0, failed: 0, running: 0 };
  for (const item of items) counts[item.state] += 1;
  return {
    items,
    counts,
    missingCategories: items.filter((item) => item.state === 'missing').map((item) => item.category),
    generatedAt: nowIso(),
  };
}

export function getSyncCenterStatus(limit = 5, userId?: number): SyncCenterStatus {
  ensureTables();
  recoverInterrupted();
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
  const rows = (
    userId === undefined
      ? renewalDb.prepare('SELECT * FROM data_sync_run ORDER BY id DESC LIMIT ?').all(safeLimit)
      : renewalDb
          .prepare('SELECT * FROM data_sync_run WHERE user_id = ? ORDER BY id DESC LIMIT ?')
          .all(userId, safeLimit)
  ) as any[];
  // 活跃任务是全进程串行持有的资源：只有它属于当前用户时才把 ID 交给页面，避免别人的任务让自己的按钮一直转圈。
  // 系统忙时本用户启动会被 409 拒绝并拿到明确原因。
  let visibleActiveRunId: number | null = activeRunId;
  if (userId !== undefined && activeRunId !== null) {
    const active = renewalDb.prepare('SELECT user_id FROM data_sync_run WHERE id = ?').get(activeRunId) as
      { user_id: number } | undefined;
    if (!active || active.user_id !== userId) visibleActiveRunId = null;
  }
  return {
    activeRunId: visibleActiveRunId,
    categories: SYNC_CATEGORIES,
    runs: rows.map((row) => runDto(row, tasksOfRun(row.id))),
    freshness: getSyncFreshness(userId),
    generatedAt: nowIso(),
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
  if (value === 'incremental' || value === 'backfill' || value === 'refresh' || value === 'overwrite') return value;
  throw new SyncCenterError('同步模式只能是 incremental / backfill / refresh / overwrite');
}

function normalizedMonths(input: SyncRunInput, now: Date): string[] {
  const current = beijingMonth(now);
  if (Array.isArray(input.months) && input.months.length > 0) {
    const unique = [...new Set(input.months)];
    if (unique.length > MAX_MONTHS_PER_RUN)
      throw new SyncCenterError('一次最多回填 ' + MAX_MONTHS_PER_RUN + ' 个月，请缩小时间范围');
    for (const month of unique) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new SyncCenterError('月份格式应为 YYYY-MM：' + month);
      if (month > current) throw new SyncCenterError('月份不能晚于当前月：' + month);
    }
    return unique.sort().reverse();
  }
  const count = input.monthsBack === undefined ? 1 : Number(input.monthsBack);
  if (!Number.isInteger(count) || count < 1 || count > MAX_MONTHS_PER_RUN)
    throw new SyncCenterError('回填月数需为 1–' + MAX_MONTHS_PER_RUN + ' 的整数');
  return monthList(current, count);
}

function normalizedWeekStarts(input: SyncRunInput, now: Date): string[] {
  if (Array.isArray(input.weekStarts) && input.weekStarts.length > 0) {
    const unique = [...new Set(input.weekStarts)];
    if (unique.length > MAX_WEEKS_PER_RUN)
      throw new SyncCenterError('一次最多回填 ' + MAX_WEEKS_PER_RUN + ' 周，请缩小时间范围');
    const currentWeekStart = recentSettledWeeks(1, now)[0];
    const targets = unique.map((weekStart) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart))
        throw new SyncCenterError('周起始日格式应为 YYYY-MM-DD：' + weekStart);
      let target;
      try {
        target = settledWeekOf(weekStart);
      } catch (error) {
        throw new SyncCenterError(error instanceof Error ? error.message : String(error));
      }
      // 可选的最新一周就是最近已结算周本身；只拒绝本周（尚未结算）及未来周。
      if (target.weekStart > currentWeekStart.weekStart) throw new SyncCenterError('这一周还没结算完：' + weekStart);
      return weekStart;
    });
    return targets.sort().reverse();
  }
  const count = input.weekCount === undefined ? 1 : Number(input.weekCount);
  if (!Number.isInteger(count) || count < 1 || count > MAX_WEEKS_PER_RUN)
    throw new SyncCenterError('回填周数需为 1–' + MAX_WEEKS_PER_RUN + ' 的整数');
  return recentSettledWeeks(count, now).map((item) => item.weekStart);
}

export interface PlannedTask {
  seq: number;
  category: SyncCategoryDef;
  period: string;
}

export function planSyncTasks(
  input: SyncRunInput,
  now: Date = new Date(),
): { mode: SyncRunMode; tasks: PlannedTask[]; params: Record<string, unknown> } {
  const mode = assertMode(input.mode);
  let requested = Array.isArray(input.categories) ? [...new Set(input.categories)] : [];
  for (const key of requested) if (!CATEGORY_MAP.has(key)) throw new SyncCenterError('未知同步类别：' + key);
  if (requested.length === 0) {
    requested =
      mode === 'refresh'
        ? [...SNAPSHOT_CATEGORIES]
        : mode === 'backfill'
          ? [...BACKFILL_CATEGORIES]
          : SYNC_CATEGORIES.map((item) => item.key);
  }
  const chosen = requested
    .map((key) => CATEGORY_MAP.get(key)!)
    .sort((a, b) => SYNC_CATEGORIES.indexOf(a) - SYNC_CATEGORIES.indexOf(b));
  const hasSnapshot = chosen.some((item) => item.cadence === '实时快照');
  const hasPeriodic = chosen.some((item) => item.cadence !== '实时快照');
  if (mode === 'refresh' && !hasSnapshot) throw new SyncCenterError('快照刷新只接受实时快照类别');
  if (mode === 'refresh' && hasPeriodic)
    throw new SyncCenterError('快照刷新不能混入月度或周度类别，请改用增量或历史回填');
  if (mode === 'backfill' && !hasPeriodic) throw new SyncCenterError('历史回填只接受月度或周度类别');
  if (mode === 'backfill' && hasSnapshot) throw new SyncCenterError('实时快照没有历史可回填，请改用快照刷新');
  if (mode === 'overwrite' && input.confirmOverwrite !== true)
    throw new SyncCenterError('全量重拉并覆盖必须先确认：会按所选类别与周期备份后替换本地数据', 400);

  const months = chosen.some((item) => item.cadence === '月度') ? normalizedMonths(input, now) : [];
  const weeks = chosen.some((item) => item.cadence === '周度') ? normalizedWeekStarts(input, now) : [];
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
  if (tasks.length > MAX_TASKS_PER_RUN)
    throw new SyncCenterError('一次任务超过 ' + MAX_TASKS_PER_RUN + ' 项，请缩小月份或类别范围');
  return { mode, tasks, params: { months, weekStarts: weeks, categories: chosen.map((item) => item.key) } };
}

function finalRunStatus(tasks: SyncTaskRecord[]): { status: SyncRunStatus; message: string } {
  const c = countsOf(tasks);
  const done = c.succeeded + c.failed + c.skipped;
  const summary =
    '共 ' +
    c.total +
    ' 项：成功 ' +
    c.succeeded +
    ' · 失败 ' +
    c.failed +
    ' · 跳过 ' +
    c.skipped +
    (c.pending + c.running > 0 ? ' · 待继续 ' + (c.pending + c.running) : '');
  if (c.failed > 0) return { status: c.succeeded > 0 || c.skipped > 0 ? 'partial' : 'failed', message: summary };
  if (c.succeeded > 0) return { status: c.succeeded === c.total ? 'succeeded' : 'partial', message: summary };
  return { status: done === c.total ? 'empty' : 'partial', message: summary };
}

interface BackupScope {
  table: string;
  where: string;
  params: unknown[];
}
interface BackupMeta {
  id: number;
  run_id: number;
  seq: number;
  table_name: string;
  backup_table: string;
  where_sql: string;
  where_params_json: string;
  columns_json: string;
  rows: number;
}

function quoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}
function tableExists(table: string): boolean {
  return Boolean(renewalDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function reportScopes(userId: number, month: string, tables: string[]): BackupScope[] {
  const sub = 'report_id IN (SELECT id FROM renewal_report WHERE uploaded_by = ? AND stat_month = ?)';
  return [
    ...tables.map((table) => ({ table, where: sub, params: [userId, month] })),
    { table: 'renewal_report', where: 'uploaded_by = ? AND stat_month = ?', params: [userId, month] },
  ];
}

function planReportForUser(userId: number): number | null {
  const statMonth = beijingMonth();
  const row = (renewalDb
    .prepare('SELECT id FROM renewal_report WHERE uploaded_by = ? AND stat_month = ? ORDER BY id DESC LIMIT 1')
    .get(userId, statMonth) ??
    renewalDb
      .prepare('SELECT id FROM renewal_report WHERE uploaded_by = ? ORDER BY stat_month DESC, id DESC LIMIT 1')
      .get(userId)) as { id: number } | undefined;
  return row ? Number(row.id) : null;
}

/** 每个任务执行前要备份的本地分区：where 与原同步函数实际替换的周期一致。 */
function backupScopesFor(task: SyncTaskRecord, userId: number): BackupScope[] {
  const month = task.period;
  const [year] = month.split('-').map(Number);
  switch (task.category) {
    case 'renewal_rates':
      return reportScopes(userId, month, ['renewal_subject_detail', 'renewal_student_detail']);
    case 'personal_performance':
      return [
        ...reportScopes(userId, month, ['renewal_live_perf', 'renewal_deposit_coupon']),
        { table: 'renewal_boss_sync', where: 'uploaded_by = ?', params: [userId] },
      ];
    case 'boss_students':
      return [{ table: 'renewal_boss_student', where: 'owner_id = ?', params: [userId] }];
    case 'monthly_metrics': {
      const codes = monthlyMetricCodes();
      if (codes.length === 0) return [];
      // 周报归 weekly_avg，两张复用报表归 monthly_matrix；这里只备份本类别实际替换的月度事实与原始行。
      return [
        {
          table: 'renewal_metric_fact',
          where: 'owner_id = ? AND stat_month = ? AND report_code IN (' + codes.map(() => '?').join(',') + ')',
          params: [userId, month, ...codes],
        },
        {
          table: 'renewal_metric_raw',
          where: 'owner_id = ? AND stat_month = ? AND report_code IN (' + codes.map(() => '?').join(',') + ')',
          params: [userId, month, ...codes],
        },
      ];
    }
    case 'monthly_matrix': {
      const codes = ALL_METRIC_REPORTS.filter((item) => item.source === 'bi').map((item) => item.code);
      const codeFilter = codes.length > 0 ? ' AND report_code IN (' + codes.map(() => '?').join(',') + ')' : '';
      return [
        {
          table: 'renewal_metric_fact',
          where: 'owner_id = ? AND stat_month = ?' + codeFilter,
          params: [userId, month, ...codes],
        },
        { table: 'renewal_active_stop_event', where: 'owner_id = ? AND stat_month = ?', params: [userId, month] },
        { table: 'renewal_subject_status_month', where: 'owner_id = ? AND stat_month = ?', params: [userId, month] },
        {
          table: 'renewal_month_consume',
          where: 'report_id IN (SELECT id FROM renewal_report WHERE uploaded_by = ? AND stat_month = ?)',
          params: [userId, month],
        },
      ];
    }
    case 'teaching_3s': {
      const start = month + '-01';
      const end = new Date(Date.UTC(year, Number(month.slice(5)), 0)).toISOString().slice(0, 10);
      return [
        {
          table: 'teaching_fetch_row',
          where:
            'batch_id IN (SELECT id FROM teaching_fetch_batch WHERE owner_id = ? AND start_date = ? AND end_date = ?)',
          params: [userId, start, end],
        },
        {
          table: 'teaching_fetch_batch',
          where: 'owner_id = ? AND start_date = ? AND end_date = ?',
          params: [userId, start, end],
        },
        {
          table: 'renewal_metric_fact',
          where: "owner_id = ? AND stat_month = ? AND report_code LIKE 'teaching.%'",
          params: [userId, month],
        },
      ];
    }
    case 'teacher_income':
      return [{ table: 'renewal_teacher_income', where: 'owner_id = ? AND stat_month = ?', params: [userId, month] }];
    case 'ops_live':
      return [
        {
          table: 'renewal_ops_target',
          where: 'owner_id = ? AND stat_month BETWEEN ? AND ?',
          params: [userId, year - 1 + '-01', year + '-12'],
        },
        { table: 'renewal_ops_daily_consume', where: 'owner_id = ? AND stat_month = ?', params: [userId, month] },
      ];
    case 'finance_daily':
      return [{ table: 'renewal_ops_daily_income', where: 'owner_id = ? AND stat_month = ?', params: [userId, month] }];
    case 'ops_teaching':
      return [
        {
          table: 'renewal_ops_teach_month',
          where: 'owner_id = ? AND stat_month BETWEEN ? AND ?',
          params: [userId, year - 1 + '-01', year + '-12'],
        },
      ];
    case 'personal_attendance':
      return [
        { table: 'renewal_personal_attendance', where: 'owner_id = ? AND stat_month = ?', params: [userId, month] },
      ];
    case 'ops_cashflow':
      return [{ table: 'renewal_ops_cashflow_month', where: 'owner_id = ?', params: [userId] }];
    case 'ops_capacity':
      return [
        { table: 'renewal_ops_capacity_day', where: 'owner_id = ?', params: [userId] },
        { table: 'renewal_ops_capacity_snapshot', where: 'owner_id = ?', params: [userId] },
      ];
    case 'plan_snapshot': {
      const reportId = planReportForUser(userId);
      if (reportId === null) return [];
      const tables = [
        'renewal_plan_course',
        'renewal_plan_day',
        'renewal_plan_day_sync',
        'renewal_plan_balance',
        'renewal_student_register',
        'renewal_month_consume',
      ];
      return tables.map((table) => ({ table, where: 'report_id = ?', params: [reportId] }));
    }
    case 'weekly_avg': {
      const target = settledWeekOf(task.period);
      // 只有最近已结算周会把科组周报刷进当月经营事实与原始行，备份范围要覆盖它们；历史周只归档。
      const latestWeek = previousSettledWeek(beijingDate());
      const factMonth = target.weekId === latestWeek.weekId ? beijingMonth() : null;
      return [
        { table: 'renewal_weekly_avg_row', where: 'owner_id = ? AND week_id = ?', params: [userId, target.weekId] },
        { table: 'renewal_weekly_avg_week', where: 'owner_id = ? AND week_id = ?', params: [userId, target.weekId] },
        {
          table: 'renewal_weekly_group_metric',
          where: 'owner_id = ? AND week_id = ? AND report_code IN (?, ?)',
          params: [userId, target.weekId, ...WEEKLY_GROUP_CODES],
        },
        ...(factMonth
          ? [
              {
                table: 'renewal_metric_fact',
                where: 'owner_id = ? AND stat_month = ? AND report_code IN (?, ?)',
                params: [userId, factMonth, ...WEEKLY_GROUP_CODES],
              },
              {
                table: 'renewal_metric_raw',
                where: 'owner_id = ? AND stat_month = ? AND report_code IN (?, ?)',
                params: [userId, factMonth, ...WEEKLY_GROUP_CODES],
              },
            ]
          : []),
      ];
    }
    default:
      return [];
  }
}

/** 覆盖前的前置校验：所有将替换的分区必须可读、参数与列可用，任何一项不通过就不创建任务。 */
function validateOverwritePlan(tasks: PlannedTask[], userId: number): void {
  for (const planned of tasks) {
    const pseudo = { category: planned.category.key, period: planned.period } as SyncTaskRecord;
    for (const scope of backupScopesFor(pseudo, userId)) {
      if (!tableExists(scope.table)) throw new SyncCenterError('覆盖前置校验失败：本地缺少数据表 ' + scope.table, 400);
      try {
        renewalDb
          .prepare('SELECT 1 FROM ' + quoteIdent(scope.table) + ' WHERE ' + scope.where + ' LIMIT 0')
          .all(...scope.params);
      } catch (error) {
        throw new SyncCenterError(
          '覆盖前置校验失败：' + scope.table + '（' + (error instanceof Error ? error.message : String(error)) + '）',
          400,
        );
      }
    }
  }
}

function backupsFor(runId: number, seq?: number): BackupMeta[] {
  if (seq === undefined)
    return renewalDb
      .prepare('SELECT * FROM data_sync_backup WHERE run_id = ? ORDER BY seq, id')
      .all(runId) as BackupMeta[];
  return renewalDb
    .prepare('SELECT * FROM data_sync_backup WHERE run_id = ? AND seq = ? ORDER BY id')
    .all(runId, seq) as BackupMeta[];
}

/** 在任务写库前，把任务将替换的分区复制到独立备份表。备份失败就不执行写入。 */
function backupTaskPartition(runId: number, task: SyncTaskRecord, userId: number): void {
  if (backupsFor(runId, task.seq).length > 0) return; // 重试沿用第一次执行前的备份，避免把失败重试前已改动的值当旧值
  const scopes = backupScopesFor(task, userId).filter((scope) => tableExists(scope.table));
  const created: string[] = [];
  const stamp = nowIso();
  try {
    renewalDb.transaction(() => {
      scopes.forEach((scope, index) => {
        const backupTable = 'data_sync_bak_' + runId + '_' + task.seq + '_' + index;
        created.push(backupTable);
        renewalDb
          .prepare(
            'CREATE TABLE ' +
              quoteIdent(backupTable) +
              ' AS SELECT * FROM ' +
              quoteIdent(scope.table) +
              ' WHERE ' +
              scope.where,
          )
          .run(...scope.params);
        const rows = Number(
          (renewalDb.prepare('SELECT COUNT(*) AS n FROM ' + quoteIdent(backupTable)).get() as { n: number }).n,
        );
        const columns = (
          renewalDb.prepare('PRAGMA table_info(' + quoteIdent(scope.table) + ')').all() as Array<{ name: string }>
        ).map((item) => item.name);
        renewalDb
          .prepare(
            'INSERT INTO data_sync_backup (run_id, seq, table_name, backup_table, where_sql, where_params_json, columns_json, rows, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            runId,
            task.seq,
            scope.table,
            backupTable,
            scope.where,
            JSON.stringify(scope.params),
            JSON.stringify(columns),
            rows,
            stamp,
          );
      });
      if (scopes.length > 0)
        renewalDb
          .prepare(
            "UPDATE data_sync_run SET backup_status = 'ready', backed_up_at = COALESCE(backed_up_at, ?), backup_rows = backup_rows + (SELECT COALESCE(SUM(rows), 0) FROM data_sync_backup WHERE run_id = ?) WHERE id = ?",
          )
          .run(stamp, runId, runId);
    })();
  } catch (error) {
    for (const name of created) {
      try {
        renewalDb.exec('DROP TABLE IF EXISTS ' + quoteIdent(name));
      } catch {
        /* 回滚时忽略清理失败 */
      }
    }
    throw error;
  }
}

/** 用备份覆盖回原表。先恢复引用方（明细/行），最后恢复报告头或批次头。 */
function restoreBackups(runId: number, seq?: number): void {
  const metas = backupsFor(runId, seq);
  if (metas.length === 0) return;
  const ordered = [...metas].sort((a, b) => {
    const rank = (table: string) =>
      table === 'renewal_report' || table === 'teaching_fetch_batch' || table === 'renewal_weekly_avg_week' ? 1 : 0;
    return rank(a.table_name) - rank(b.table_name) || a.seq - b.seq || a.id - b.id;
  });
  renewalDb.transaction(() => {
    for (const meta of metas) {
      if (!tableExists(meta.table_name) || !tableExists(meta.backup_table))
        throw new SyncCenterError('备份已失效：' + meta.table_name, 409);
      const params = JSON.parse(meta.where_params_json) as unknown[];
      // 先清当前受影响分区（父表可能级联删子表）；待全部清完后先插父表再插子表，避免刚恢复的明细被级联删除。
      renewalDb.prepare('DELETE FROM ' + quoteIdent(meta.table_name) + ' WHERE ' + meta.where_sql).run(...params);
    }
    for (const meta of [...ordered].reverse()) {
      const columns = (JSON.parse(meta.columns_json) as string[]).map(quoteIdent).join(', ');
      renewalDb
        .prepare(
          'INSERT INTO ' +
            quoteIdent(meta.table_name) +
            ' (' +
            columns +
            ') SELECT ' +
            columns +
            ' FROM ' +
            quoteIdent(meta.backup_table),
        )
        .run();
    }
    for (const meta of metas) renewalDb.exec('DROP TABLE IF EXISTS ' + quoteIdent(meta.backup_table));
    renewalDb
      .prepare('DELETE FROM data_sync_backup WHERE run_id = ?' + (seq === undefined ? '' : ' AND seq = ?'))
      .run(...(seq === undefined ? [runId] : [runId, seq]));
  })();
}

/** 手动回滚一次覆盖任务：只有成功执行且尚未回滚的 overwrite 任务可用。 */
export function rollbackSyncRun(userId: number, runId: number): SyncRunDto {
  ensureTables();
  recoverInterrupted();
  if (activeRunId !== null)
    throw new SyncCenterError('已有同步任务在运行（#' + activeRunId + '），等它结束后再回滚', 409);
  const row = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId) as any;
  if (!row) throw new SyncCenterError('同步任务不存在', 404);
  if (row.user_id !== userId) throw new SyncCenterError('只能回滚自己的同步任务', 403);
  if (row.mode !== 'overwrite') throw new SyncCenterError('只有「全量重拉并覆盖」任务可以回滚', 409);
  if (row.rolled_back_at) throw new SyncCenterError('这次覆盖任务已经回滚过了', 409);
  if (row.backup_status !== 'ready') throw new SyncCenterError('这次任务没有可用的覆盖前备份', 409);
  restoreBackups(runId);
  const stamp = nowIso();
  renewalDb
    .prepare(
      "UPDATE data_sync_run SET backup_status = 'restored', rolled_back_at = ?, message = message || ' · 已回滚到覆盖前备份' WHERE id = ?",
    )
    .run(stamp, runId);
  return readRun(runId)!;
}

function launchWorker(runId: number, userId: number, execute: SyncTaskExecutor): void {
  activeRunId = runId;
  activePromise = (async () => {
    // 心跳：运行中定期刷新 data_sync_run.updated_at，让其它实例/崩溃恢复知道这个 run 还活着。
    const heartbeat = setInterval(() => {
      try {
        renewalDb
          .prepare("UPDATE data_sync_run SET updated_at = ? WHERE id = ? AND status = 'running'")
          .run(nowIso(), runId);
      } catch {
        /* 心跳失败不影响同步本身 */
      }
    }, HEARTBEAT_MS);
    try {
      const runRow = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId) as any;
      const mode = (runRow?.mode ?? 'incremental') as SyncRunMode;
      if (runRow && !runRow.started_at)
        renewalDb.prepare('UPDATE data_sync_run SET started_at = ? WHERE id = ?').run(nowIso(), runId);
      for (;;) {
        const task = renewalDb
          .prepare("SELECT * FROM data_sync_task WHERE run_id = ? AND status = 'pending' ORDER BY seq, id LIMIT 1")
          .get(runId) as SyncTaskRecord | undefined;
        if (!task) break;
        const startedAt = nowIso();
        renewalDb
          .prepare(
            "UPDATE data_sync_task SET status = 'running', attempts = attempts + 1, message = '', started_at = ?, finished_at = NULL, updated_at = ? WHERE id = ?",
          )
          .run(startedAt, startedAt, task.id);
        let outcome: SyncTaskOutcome | undefined;
        let backedUp = false;
        if (mode === 'overwrite') {
          try {
            backupTaskPartition(runId, task, userId);
            backedUp = true;
          } catch (error) {
            outcome = {
              status: 'failed',
              message: '覆盖前备份失败，未执行写入：' + (error instanceof Error ? error.message : String(error)),
            };
          }
        }
        if (!outcome!) {
          try {
            outcome = await execute(task, { userId, runId, mode });
          } catch (error) {
            outcome = { status: 'failed', message: error instanceof Error ? error.message : String(error) };
          }
          if (mode === 'overwrite' && outcome.status !== 'succeeded' && backedUp) {
            try {
              restoreBackups(runId, task.seq);
              outcome = { ...outcome, message: (outcome.message || '未完成') + '；已自动恢复该分区覆盖前备份' };
            } catch (error) {
              outcome = {
                ...outcome,
                message:
                  (outcome.message || '未完成') +
                  '；自动恢复失败：' +
                  (error instanceof Error ? error.message : String(error)),
              };
            }
          }
        }
        const finishedAt = nowIso();
        renewalDb
          .prepare(
            'UPDATE data_sync_task SET status = ?, rows = ?, message = ?, checkpoint_json = ?, finished_at = ?, updated_at = ? WHERE id = ?',
          )
          .run(
            outcome.status,
            Math.max(0, Number(outcome.rows) || 0),
            outcome.message || '',
            JSON.stringify(outcome.checkpoint || {}),
            finishedAt,
            finishedAt,
            task.id,
          );
      }
      const tasks = tasksOfRun(runId);
      const final = finalRunStatus(tasks);
      if (mode === 'overwrite' && backupsFor(runId).length === 0) {
        renewalDb.prepare("UPDATE data_sync_run SET backup_status = 'none' WHERE id = ?").run(runId);
      }
      renewalDb
        .prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = ? WHERE id = ?')
        .run(final.status, final.message, nowIso(), runId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      renewalDb
        .prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = ? WHERE id = ?')
        .run('failed', '同步调度异常：' + message, nowIso(), runId);
    } finally {
      clearInterval(heartbeat);
      activeRunId = null;
      activePromise = null;
    }
  })();
}

/** 新建并启动一次同步；同一进程内串行执行，有运行中的任务时拒绝新任务。 */
export function startSyncRun(
  userId: number,
  input: SyncRunInput = {},
  options: { execute?: SyncTaskExecutor; now?: Date } = {},
): SyncRunDto {
  ensureTables();
  recoverInterrupted();
  if (activeRunId !== null)
    throw new SyncCenterError('已有同步任务在运行（#' + activeRunId + '），等它结束或先继续它', 409);
  const plan = planSyncTasks(input, options.now ?? new Date());
  if (plan.mode === 'overwrite') validateOverwritePlan(plan.tasks, userId);
  const createdAt = nowIso();
  let runId = 0;
  const create = renewalDb.transaction(() => {
    const info = renewalDb
      .prepare(
        "INSERT INTO data_sync_run (user_id, mode, params_json, status, message, created_at, updated_at) VALUES (?, ?, ?, 'running', '', ?, ?)",
      )
      .run(userId, plan.mode, JSON.stringify(plan.params), createdAt, createdAt);
    runId = Number(info.lastInsertRowid);
    const insert = renewalDb.prepare(
      "INSERT INTO data_sync_task (run_id, seq, category, category_label, source, cadence, period, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
    );
    for (const item of plan.tasks)
      insert.run(
        runId,
        item.seq,
        item.category.key,
        item.category.label,
        item.category.source,
        item.category.cadence,
        item.period,
        createdAt,
      );
  });
  create();
  launchWorker(runId, userId, options.execute ?? executeSyncTask);
  return readRun(runId)!;
}

/** 继续一个被中断的任务，或重试其中失败/跳过的项；已完成项保持不动。 */
export function retrySyncRun(
  userId: number,
  runId: number,
  options: { execute?: SyncTaskExecutor; includeSkipped?: boolean } = {},
): SyncRunDto {
  ensureTables();
  recoverInterrupted();
  if (activeRunId !== null)
    throw new SyncCenterError('已有同步任务在运行（#' + activeRunId + '），等它结束后再继续', 409);
  const row = renewalDb.prepare('SELECT * FROM data_sync_run WHERE id = ?').get(runId) as any;
  if (!row) throw new SyncCenterError('同步任务不存在', 404);
  if (row.user_id !== userId) throw new SyncCenterError('只能继续自己的同步任务', 403);
  if (row.rolled_back_at) throw new SyncCenterError('这次覆盖任务已经回滚，请新建一次任务', 409);
  const reset = renewalDb.transaction(() => {
    const now = nowIso();
    // 跳过项（无登录态 / 来源返回 0 行）重试多半还是跳过；默认只重跑真正的失败项，显式要求才带上跳过项。
    const statuses = options.includeSkipped === true ? ['failed', 'skipped'] : ['failed'];
    const placeholders = statuses.map(() => '?').join(',');
    const info = renewalDb
      .prepare(
        'UPDATE data_sync_task SET status = ?, message = ?, finished_at = NULL, updated_at = ? WHERE run_id = ? AND status IN (' +
          placeholders +
          ')',
      )
      .run('pending', '等待重试', now, runId, ...statuses);
    const pending = renewalDb
      .prepare("SELECT COUNT(*) AS n FROM data_sync_task WHERE run_id = ? AND status = 'pending'")
      .get(runId) as { n: number };
    if (pending.n === 0) throw new SyncCenterError('这次同步没有失败、跳过或待继续的项', 409);
    renewalDb
      .prepare('UPDATE data_sync_run SET status = ?, message = ?, finished_at = NULL, updated_at = ? WHERE id = ?')
      .run('running', '', now, runId);
    return Number(info.changes);
  });
  reset();
  launchWorker(runId, userId, options.execute ?? executeSyncTask);
  return readRun(runId)!;
}

/** 是否有同步中心任务正在执行（供旧同步入口互斥判断）。 */
export function hasActiveSyncRun(): boolean {
  return activeRunId !== null;
}

/** 测试与诊断：等待当前活跃同步结束。 */
export async function waitForActiveSync(): Promise<void> {
  if (activePromise) await activePromise;
}

function readerFor(session: BiSession): MetricReader {
  return {
    orgId: session.orgId,
    struct: (code) => fetchReportStruct(session, code),
    rows: (code, select) => fetchReportRows(session, code, select),
    defaultPeriod: (tableId) => fetchDimensionDefault(session, tableId),
    dimensions: (tableId) => fetchDimensionOptions(session, tableId),
  };
}

export async function executeSyncTask(
  task: SyncTaskRecord,
  context: { userId: number; runId: number; mode?: SyncRunMode },
): Promise<SyncTaskOutcome> {
  const { category, period } = task;
  const session = readSession(context.userId);
  if (category === 'renewal_rates') {
    const result = await runBiSync(context.userId, { sumMonth: Number(period.replace('-', '')) });
    if (result.status === 'succeeded')
      return {
        status: 'succeeded',
        rows: result.subjectRows + result.studentRows,
        message: result.message,
        checkpoint: {
          reportId: result.reportId,
          subjectRows: result.subjectRows,
          studentRows: result.studentRows,
          fetchedAt: result.fetchedAt,
        },
      };
    return {
      status: result.status === 'auth_expired' ? 'skipped' : 'failed',
      rows: result.subjectRows + result.studentRows,
      message: result.message,
    };
  }
  if (category === 'personal_performance') {
    const result = await runBossSync(context.userId, { statMonth: period });
    if (result.status === 'succeeded')
      return {
        status: 'succeeded',
        rows: result.perfRows + result.depositRows,
        message: result.message,
        checkpoint: {
          reportId: result.reportId,
          perfRows: result.perfRows,
          depositRows: result.depositRows,
          totalAmount: result.totalAmount,
        },
      };
    return {
      status: result.status === 'empty' || result.status === 'auth_expired' ? 'skipped' : 'failed',
      rows: result.perfRows + result.depositRows,
      message: result.message,
    };
  }
  if (category === 'boss_students') {
    // 学生名单是全量快照：不依赖月度业绩是否有数据，可单独刷新、单独失败与重试。
    const students = await syncBossStudents(context.userId);
    if (students.status === 'succeeded') return { status: 'succeeded', rows: students.rows, message: students.message };
    if (students.status === 'skipped') return { status: 'skipped', rows: 0, message: students.message };
    return { status: 'failed', rows: 0, message: students.message };
  }
  if (category === 'teaching_3s') {
    try {
      const result = await runTeachingSync(period, undefined, context.userId);
      const rows = result.models.reduce((sum, item) => sum + item.rows, 0);
      const failed = result.models.filter((item) => item.status === 'failed' || item.status === 'auth_expired');
      const ok = result.models.filter((item) => item.status === 'succeeded');
      if (failed.length > 0)
        return {
          status:
            ok.length > 0 ? 'failed' : failed.every((item) => item.status === 'auth_expired') ? 'skipped' : 'failed',
          rows,
          message: failed.map((item) => item.label + '：' + (item.message || item.status)).join('；'),
          checkpoint: { ok: ok.map((item) => item.model), failed: failed.map((item) => item.model) },
        };
      if (ok.length === 0) return { status: 'skipped', rows, message: '教学平台这个月没有数据' };
      return {
        status: 'succeeded',
        rows,
        message: '教学平台 ' + ok.length + ' 个模型同步完成，共 ' + rows + ' 行',
        checkpoint: { ok: ok.map((item) => item.model), syncedAt: result.syncedAt },
      };
    } catch (error) {
      if (error instanceof TeachingAuthError) return { status: 'skipped', message: error.message };
      throw error;
    }
  }
  const needsBi = [
    'monthly_metrics',
    'monthly_matrix',
    'teacher_income',
    'ops_live',
    'finance_daily',
    'ops_teaching',
    'ops_cashflow',
    'ops_capacity',
    'plan_snapshot',
    'weekly_avg',
    'personal_attendance',
  ];
  if (needsBi.includes(category) && !session) return { status: 'skipped', message: '还没有保存 BI 会话，请先登录 BI' };
  try {
    if (category === 'monthly_metrics') {
      const results = await syncMetricReports(monthlyMetricCodes(), readerFor(session!), {
        months: [period],
        ownerId: context.userId,
      });
      const ok = results.filter((item) => item.status === 'succeeded');
      const failed = results.filter((item) => item.status === 'failed' || item.status === 'auth_expired');
      const rows = ok.reduce((sum, item) => sum + item.rows, 0);
      if (failed.length > 0)
        return {
          status: failed.every((item) => item.status === 'auth_expired') ? 'skipped' : 'failed',
          rows,
          message: failed.every((item) => item.status === 'auth_expired')
            ? 'BI 会话已过期，需要重新登录 BI（' + failed.length + ' 张报表未同步）'
            : ok.length +
              ' 张成功，' +
              failed.length +
              ' 张失败：' +
              failed
                .slice(0, 3)
                .map((item) => item.title + '（' + (item.message || item.status) + '）')
                .join('、'),
          checkpoint: { ok: ok.map((item) => item.code), failed: failed.map((item) => item.code) },
        };
      if (ok.length === 0) return { status: 'skipped', rows, message: '这个月所有指标报表都为空' };
      return {
        status: 'succeeded',
        rows,
        message: ok.length + ' 张指标报表同步完成，共 ' + rows + ' 行',
        checkpoint: { ok: ok.map((item) => item.code) },
      };
    }
    if (category === 'monthly_matrix') {
      const facts = await syncMonthlyFacts(session!, [period], { withSnapshots: true, ownerId: context.userId });
      const consume = await syncConsumeHistory(session!, [period], context.userId, {
        force: context.mode === 'overwrite',
      });
      const consumeRows = consume.reduce((sum, item) => sum + item.rows, 0);
      const consumeSkipped = consume.filter((item) => item.skipped).length;
      const rows = facts.reports.reduce((sum, item) => sum + item.rows, 0) + consumeRows;
      const errors = facts.reports.filter((item) => item.error);
      if (errors.length > 0)
        return {
          status: 'failed',
          rows,
          message:
            errors.length +
            ' 张月报失败：' +
            errors
              .slice(0, 3)
              .map((item) => item.code + '（' + item.error + '）')
              .join('、'),
          checkpoint: { reports: facts.reports.length, consumeRows },
        };
      return {
        status: 'succeeded',
        rows,
        message:
          facts.reports.length +
          ' 张月报同步完成（' +
          facts.reports.reduce((sum, item) => sum + item.rows, 0) +
          ' 行）' +
          (consumeSkipped > 0 ? '；课消历史跳过（已有快照，本次未重拉）' : '；课消历史 ' + consumeRows + ' 行') +
          (facts.snapshotRows ? '，快照 ' + facts.snapshotRows + ' 行' : ''),
        checkpoint: { reports: facts.reports.length, consumeRows, consumeSkipped, snapshotRows: facts.snapshotRows },
      };
    }
    if (category === 'teacher_income') {
      const result = await syncTeacherIncome(period, session!, context.userId);
      return {
        status: result.status === 'empty' ? 'skipped' : 'succeeded',
        rows: result.monthRows + result.dayRows,
        message:
          result.status === 'empty'
            ? 'BI 本次返回 0 行，已保留上次快照'
            : '教师 ' + result.monthRows + ' 位，逐日 ' + result.dayRows + ' 条',
        checkpoint: { monthRows: result.monthRows, dayRows: result.dayRows },
      };
    }
    if (category === 'personal_attendance') {
      const result = await syncPersonalAttendance(context.userId, period, session!);
      if (result.status === 'empty') return { status: 'skipped', rows: 0, message: result.message };
      return {
        status: 'succeeded',
        rows: result.rows,
        message: result.message,
        checkpoint: {
          attendedRows: result.attendedRows,
          chargedRows: result.chargedRows,
          chargedHours: result.chargedHours,
          snapshotDate: result.snapshotDate,
          skippedRows: result.skippedRows,
        },
      };
    }
    if (category === 'ops_live') {
      const result = await syncOpsLive(period, session!, undefined, context.userId);
      return {
        status: result.status === 'empty' ? 'skipped' : 'succeeded',
        rows: result.targetRows + result.dayRows,
        message:
          result.status === 'empty'
            ? 'BI 本次返回 0 行，已保留上次快照'
            : '目标 ' + result.targetRows + ' 行，逐日课消 ' + result.dayRows + ' 行',
        checkpoint: { targetRows: result.targetRows, dayRows: result.dayRows },
      };
    }
    if (category === 'finance_daily') {
      const result = await syncOpsDailyIncome(period, session!, undefined, context.userId);
      return {
        status: 'succeeded',
        rows: result.rows,
        message:
          period +
          ' 财务日营业收入 ' +
          result.rows +
          ' 行' +
          (result.rows === 0 ? '（BI 本次返回 0 行，已如实清空该月，不用旧数字冒充本次快照）' : ''),
        checkpoint: { rows: result.rows, fetchedAt: result.fetchedAt },
      };
    }
    if (category === 'ops_teaching') {
      const result = await syncOpsTeaching(period, session!, undefined, context.userId);
      return {
        status: result.status === 'empty' ? 'skipped' : 'succeeded',
        rows: result.rows,
        message:
          result.status === 'empty'
            ? 'BI 本次返回 0 行，已保留上次快照'
            : '分科教学月报 ' + result.months + ' 个月，共 ' + result.rows + ' 行',
        checkpoint: { rows: result.rows, months: result.months },
      };
    }
    if (category === 'ops_cashflow') {
      const result = await syncOpsCashflow(session!, undefined, context.userId);
      return {
        status: result.status === 'empty' ? 'skipped' : 'succeeded',
        rows: result.rows,
        message:
          result.status === 'empty' ? 'BI 本次返回 0 行，已保留上次快照' : '完整月现金流快照 ' + result.rows + ' 行',
        checkpoint: { rows: result.rows, fetchedAt: result.fetchedAt },
      };
    }
    if (category === 'ops_capacity') {
      const result = await syncOpsCapacity(session!, undefined, undefined, context.userId);
      return {
        status: result.status === 'empty' ? 'skipped' : 'succeeded',
        rows: result.rows,
        message:
          result.status === 'empty'
            ? 'BI 本次返回 0 行，已保留上次快照'
            : '排课产能快照 ' + result.rows + ' 行（' + result.rangeFrom + ' ~ ' + result.rangeTo + '）',
        checkpoint: { rows: result.rows, rangeFrom: result.rangeFrom, rangeTo: result.rangeTo },
      };
    }
    if (category === 'plan_snapshot') {
      // 快照没有历史周期：排课余额始终按今天的月份取最新一份
      const statMonth = beijingMonth();
      const row = (renewalDb
        .prepare('SELECT id FROM renewal_report WHERE uploaded_by = ? AND stat_month = ? ORDER BY id DESC LIMIT 1')
        .get(context.userId, statMonth) ??
        renewalDb
          .prepare('SELECT id FROM renewal_report WHERE uploaded_by = ? ORDER BY stat_month DESC, id DESC LIMIT 1')
          .get(context.userId)) as { id: number } | undefined;
      if (!row) return { status: 'skipped', message: '还没有续费批次，请先同步续科率 / 续生率' };
      const result = await runPlanSync(row.id, {
        sumMonth: Number(statMonth.replace('-', '')),
        userId: context.userId,
      });
      if (result.status === 'auth_expired') return { status: 'skipped', message: result.message };
      const rows =
        result.windows.reduce((sum, item) => sum + item.rows, 0) +
        result.balanceRows +
        result.registerRows +
        result.consumeRows +
        result.dayRows;
      if (result.status === 'succeeded')
        return {
          status: 'succeeded',
          rows,
          message: result.message,
          checkpoint: {
            reportId: row.id,
            snapshot: result.snapshot,
            balanceRows: result.balanceRows,
            registerRows: result.registerRows,
            consumeRows: result.consumeRows,
          },
        };
      return { status: 'failed', rows, message: result.message };
    }
    if (category === 'weekly_avg') {
      const result = await syncWeeklyRiskWeek(session!, period, { ownerId: context.userId });
      if (result.status === 'succeeded') {
        // 只有最近已结算周更新经营总览事实；历史回填仅归档各科组原始汇总，不动当前月份。
        const latest = previousSettledWeek(beijingDate());
        const factMonth = settledWeekOf(period).weekId === latest.weekId ? beijingMonth() : null;
        let archive;
        try {
          archive = await syncWeeklyGroupArchive(readerFor(session!), {
            weekStart: period,
            factMonth,
            ownerId: context.userId,
          });
        } catch (error) {
          // 周均快照已经写入；科组周报失败时恢复该任务的分区，避免留下半套数据。
          const hasBackup = backupsFor(context.runId, task.seq).length > 0;
          if (hasBackup) restoreBackups(context.runId, task.seq);
          return {
            status: 'failed',
            rows: result.studentRows + result.subjectRows,
            message:
              result.message +
              '；科组周报归档失败：' +
              (error instanceof Error ? error.message : String(error)) +
              (hasBackup ? '，已恢复该分区同步前备份' : '（周均快照已写入，科组周报未更新）'),
          };
        }
        const groups = archive.reports.reduce((sum, item) => sum + item.groups, 0);
        return {
          status: 'succeeded',
          rows: result.studentRows + result.subjectRows + archive.rows,
          message:
            result.message +
            '；科组周报中心与 ' +
            groups +
            ' 个科组共归档 ' +
            archive.rows +
            ' 行' +
            (factMonth ? '（已刷新 ' + factMonth + ' 事实）' : '（历史周，只归档）'),
          checkpoint: {
            weekId: result.weekId,
            weekStart: result.weekStart,
            weekEnd: result.weekEnd,
            studentRows: result.studentRows,
            subjectRows: result.subjectRows,
            fetchedAt: result.fetchedAt,
            archiveRows: archive.rows,
            archiveEntries: archive.archiveRows,
            archiveGroups: groups,
            factMonth,
            weeklyReports: archive.reports,
          },
        };
      }
      return {
        status: result.status === 'empty' ? 'skipped' : 'failed',
        rows: result.studentRows + result.subjectRows,
        message: result.message,
      };
    }
    return { status: 'failed', message: '未实现的同步类别：' + category };
  } catch (error) {
    if (error instanceof BiAuthError) {
      return { status: 'skipped', message: 'BI 会话已过期，需要重新登录 BI：' + error.message };
    }
    throw error;
  }
}
