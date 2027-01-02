import { log } from '../utils/logger.js';
import { latestReportId } from '../renewal/renewalService.js';
import { runBiSync } from '../renewal/biSync.js';
import { runBossSync } from '../renewal/bossSync.js';
import { syncBossMiniClassStudents } from './schoolMiniClass.js';
import {
  fetchDimensionDefault,
  fetchDimensionOptions,
  fetchReportRows,
  fetchReportStruct,
  readSession,
} from '../renewal/biClient.js';
import { syncMetricReports } from './metricSync.js';
import { runPlanSync } from '../renewal/biPlan.js';
import { readTeachingSession, runTeachingSync, TeachingAuthError } from './teachingSync.js';
import { syncConsumeHistory, syncMonthlyFacts } from './monthlyFacts.js';
import { syncTeacherIncome } from './teacherIncome.js';
import { syncOpsLive } from './opsLive.js';
import { syncOpsDailyIncome } from './opsDailyIncome.js';
import { syncOpsCashflow } from './opsCashflow.js';
import { syncOpsTeaching } from './opsTeach.js';
import { syncOpsCapacity } from './opsCapacity.js';
import { syncWeeklyRisk } from './weeklyRisk.js';

/**
 * 一次登录之后要补的数：BI 底表、BOSS 业绩、教学平台 3S、月度矩阵、排课快照。
 *
 * 以前这五步散在五个按钮里，用户登录完仍看到「待同步」，以为登录没生效。
 * 这里按依赖顺序串成一条后台任务：BI 先落续科/续生底表，月度矩阵与排课才有 report 可挂；
 * 任一步失败只标那一步，不阻断后面的步骤（BOSS 与 teaching 本来就是独立来源）。
 */
export type DataSyncStepKey = 'bi' | 'boss' | 'metrics' | 'teaching' | 'monthly' | 'plan';
export type DataSyncStepStatus = 'pending' | 'running' | 'succeeded' | 'skipped' | 'failed';

export interface DataSyncStep {
  key: DataSyncStepKey;
  label: string;
  status: DataSyncStepStatus;
  message: string;
  rows: number;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface DataSyncJob {
  id: string;
  status: 'running' | 'done';
  reason: string;
  month: string;
  months: number;
  startedAt: string;
  finishedAt: string | null;
  steps: DataSyncStep[];
}

const STEPS: Array<{ key: DataSyncStepKey; label: string }> = [
  { key: 'bi', label: 'BI 续科率 / 续生率' },
  { key: 'boss', label: 'BOSS 个人业绩' },
  { key: 'metrics', label: 'BI 经营指标' },
  { key: 'teaching', label: '教学平台 3S' },
  { key: 'monthly', label: '月度矩阵与流失' },
  { key: 'plan', label: '排课与结课预警' },
];

/** 每个账号各自一条后台同步任务；A 在跑不能阻塞 B，也不能把 A 的进度/错误回给 B。 */
const currentJobs = new Map<number, DataSyncJob>();

function stamp(): string {
  return new Date().toISOString();
}

function monthOf(input: unknown): string {
  const text = typeof input === 'string' ? input.trim() : '';
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return text;
  return new Date().toISOString().slice(0, 7);
}

/** 以 selected 月结尾的最近 count 个月，倒序；月度矩阵的 sum_month 区间要用。 */
function monthsEndingAt(month: string, count: number): string[] {
  const [yearText, monthText] = month.split('-');
  let year = Number(yearText);
  let m = Number(monthText);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(year + '-' + String(m).padStart(2, '0'));
    m -= 1;
    if (m === 0) {
      m = 12;
      year -= 1;
    }
  }
  return out;
}

function failMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof TeachingAuthError) return message;
  return message.slice(0, 300);
}

export function getDataSyncJob(userId: number): DataSyncJob | null {
  return currentJobs.get(userId) ?? null;
}

/**
 * 启动一次全量同步。已有任务在跑时直接复用它，不排队、不重复打 BI。
 * 返回 { started, job }：started=false 表示「已经在跑」。
 */
export function startDataSync(
  userId: number,
  options: { month?: string; months?: number; steps?: DataSyncStepKey[]; reason?: string } = {},
): { started: boolean; job: DataSyncJob } {
  const previous = currentJobs.get(userId);
  if (previous && previous.status === 'running') return { started: false, job: previous };
  const month = monthOf(options.month);
  const months = Math.min(12, Math.max(1, Math.round(options.months ?? 3)));
  const wanted = options.steps && options.steps.length > 0 ? new Set(options.steps) : null;
  const job: DataSyncJob = {
    id: 'sync-' + Date.now().toString(36),
    status: 'running',
    reason: options.reason ?? '手动同步',
    month,
    months,
    startedAt: stamp(),
    finishedAt: null,
    steps: STEPS.map((step) => ({
      ...step,
      status: wanted && !wanted.has(step.key) ? ('skipped' as const) : ('pending' as const),
      message: wanted && !wanted.has(step.key) ? '本次不跑这一步' : '',
      rows: 0,
      startedAt: null,
      finishedAt: null,
    })),
  };
  currentJobs.set(userId, job);
  void runJob(job, userId).catch((error) => {
    log.error({ err: failMessage(error) }, '数据接入后台同步异常');
    job.status = 'done';
    job.finishedAt = stamp();
  });
  return { started: true, job };
}

async function runJob(job: DataSyncJob, userId: number): Promise<void> {
  for (const step of job.steps) {
    if (step.status !== 'pending') continue;
    step.status = 'running';
    step.startedAt = stamp();
    try {
      const result = await runStep(step.key, userId, job.month, job.months);
      step.status = result.status;
      step.rows = result.rows;
      step.message = result.message;
    } catch (error) {
      step.status = 'failed';
      step.message = failMessage(error);
      log.warn({ step: step.key, err: step.message }, '数据接入单步失败');
    } finally {
      step.finishedAt = stamp();
    }
  }
  job.status = 'done';
  job.finishedAt = stamp();
}

interface StepResult {
  status: DataSyncStepStatus;
  rows: number;
  message: string;
}

async function runStep(key: DataSyncStepKey, userId: number, month: string, months: number): Promise<StepResult> {
  if (key === 'bi') {
    const result = await runBiSync(userId, { sumMonth: Number(month.replace('-', '')) });
    const rows = result.subjectRows + result.studentRows;
    if (result.status === 'succeeded')
      return { status: 'succeeded', rows, message: result.subjectRows + ' 科次 / ' + result.studentRows + ' 名学生' };
    if (result.status === 'skipped') return { status: 'skipped', rows, message: result.message || 'BI 这个月没有数据' };
    return { status: 'failed', rows, message: result.message };
  }
  if (key === 'boss') {
    const result = await runBossSync(userId, { statMonth: month });
    // 业绩同步后顺带刷新小班在读学生名单（供在读学校分布按学生 ID 合并），失败不阻断业绩结果
    const mini = await syncBossMiniClassStudents(userId);
    if (result.status === 'succeeded') {
      return {
        status: 'succeeded',
        rows: result.perfRows + result.depositRows,
        message:
          result.perfRows +
          ' 条业绩 · ' +
          result.depositRows +
          ' 条预存券 · ¥' +
          Math.round(result.totalAmount).toLocaleString('zh-CN') +
          ' · 小班学生 ' +
          mini.rows,
      };
    }
    if (result.status === 'empty')
      return {
        status: 'skipped',
        rows: result.perfRows + result.depositRows,
        message: result.message || 'BOSS 这个月没有签约业绩',
      };
    return { status: 'failed', rows: result.perfRows, message: result.message };
  }
  if (key === 'metrics') {
    const session = readSession(userId);
    if (!session) return { status: 'skipped', rows: 0, message: 'BI 还没登录，登录后会自动补' };
    const list = monthsEndingAt(month, Math.min(Math.max(months, 1), 24));
    // 指标步骤里各来源互不阻断：一张报表失败不代表教师营收、专用快照或教学平台都要丢。
    const failures: string[] = [];
    let liveRows = 0;
    let liveNote = '';
    let financeRows = 0;
    let financeNote = '';
    let cashflowRows = 0;
    let cashflowNote = '';
    let teachRows = 0;
    let teachNote = '';
    let capacityRows = 0;
    let capacityNote = '';
    let weeklyRows = 0;
    let weeklyNote = '';
    try {
      // 先刷现金流月快照；下方通用指标里的现金流只读这份快照，避免重复请求不返回列定义的 BI 报表。
      const cashflow = await syncOpsCashflow(session, undefined, userId);
      cashflowRows = cashflow.rows;
      cashflowNote = ' · 现金流月表 ' + cashflow.rows + ' 月';
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ err: reason }, '月度现金流快照同步失败，保留原有快照');
      failures.push('月度现金流快照同步失败（' + reason + '），原有快照保留');
    }
    const results = await syncMetricReports(
      [],
      {
        orgId: session.orgId,
        struct: (code) => fetchReportStruct(session, code),
        rows: (code, select) => fetchReportRows(session, code, select),
        defaultPeriod: (tableId) => fetchDimensionDefault(session, tableId),
        dimensions: (tableId) => fetchDimensionOptions(session, tableId),
      },
      { months: list, ownerId: userId },
    );
    const ok = results.filter((item) => item.status === 'succeeded');
    const failed = results.filter((item) => item.status === 'failed' || item.status === 'auth_expired');
    if (failed.length > 0)
      failures.push(
        ok.length +
          ' 张成功 · ' +
          failed.length +
          ' 张失败：' +
          failed
            .slice(0, 3)
            .map((item) => item.title + '（' + (item.message || item.status) + '）')
            .join('、'),
      );
    const metricRows = ok.reduce((sum, item) => sum + item.rows, 0);
    let teacherRows = 0;
    let teacherNote = '';
    try {
      // 教师实时营收只补本次所选月：另取月汇总和逐日明细两张查询，不把历史 24 个月重复扫描。
      const teacher = await syncTeacherIncome(month, session, userId);
      teacherRows = teacher.monthRows + teacher.dayRows;
      teacherNote = ' · 教师营收 ' + teacher.monthRows + ' 位 / ' + teacher.dayRows + ' 条日记录';
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ err: reason, month }, '教师营收同步失败，保留原有快照');
      failures.push('教师营收同步失败（' + reason + '），原有教师营收快照保留');
    }
    try {
      // 目标达成取所选年及上一年；逐日授课合计只取所选月。两张源表独立于上方通用指标。
      const live = await syncOpsLive(month, session, undefined, userId);
      liveRows = live.targetRows + live.dayRows;
      liveNote = ' · 经营快照 目标 ' + live.targetRows + ' 月 / 逐日 ' + live.dayRows + ' 天';
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ err: reason, month }, '经营实时快照同步失败，保留原有目标与逐日课消快照');
      failures.push('经营实时快照同步失败（' + reason + '），原有目标与逐日课消快照保留');
    }
    try {
      // 财务类营业收入日表单独取数；它是财务确认口径，不与银行现金流或教师个人薪资混算。
      const finance = await syncOpsDailyIncome(month, session, undefined, userId);
      financeRows = finance.rows;
      financeNote = ' · 财务日收入 ' + finance.rows + ' 天';
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ err: reason, month }, '财务日营业收入同步失败，保留原有快照');
      failures.push('财务日营业收入同步失败（' + reason + '），原有财务日收入快照保留');
    }
    try {
      // 分科教学月报：取所选年及其上一年；实际/计划为经营总览口径，不能与上面目标达成报表直接对减。
      const teaching = await syncOpsTeaching(month, session, undefined, userId);
      teachRows = teaching.rows;
      teachNote = ' · 分科教学月报 ' + teaching.months + ' 月 / ' + teaching.rows + ' 行';
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ err: reason, month }, '分科教学月报同步失败，保留原有分科快照');
      failures.push('分科教学月报同步失败（' + reason + '），原有分科快照保留');
    }
    try {
      // 排课产能监控是今天起未来 30 天的排课计划，不随所选统计月回溯；失败保留上一张快照。
      const capacity = await syncOpsCapacity(session, undefined, undefined, userId);
      capacityRows = capacity.rows;
      capacityNote = ' · 排课产能 ' + capacity.rows + ' 天';
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ err: reason }, '排课产能快照同步失败，保留原有排课产能快照');
      failures.push('排课产能快照同步失败（' + reason + '），原有排课产能快照保留');
    }
    try {
      // 周均分母只取最近已结算周（BI 周一 0 点更新）；尚未结算按 empty 处理，不覆写已有该周快照。
      const weekly = await syncWeeklyRisk(session, { ownerId: userId });
      weeklyRows = weekly.studentRows + weekly.subjectRows;
      weeklyNote = weekly.status === 'succeeded' ? ' · ' + weekly.message : ' · ' + weekly.message;
      if (weekly.status === 'failed') failures.push(weekly.message);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ err: reason }, '周均分母同步失败，保留已有周快照');
      failures.push('周均分母同步失败（' + reason + '），已有周快照保留');
    }
    const totalRows =
      metricRows + teacherRows + liveRows + financeRows + cashflowRows + teachRows + capacityRows + weeklyRows;
    if (failures.length > 0) {
      return { status: 'failed', rows: totalRows, message: ok.length + ' 张报表已更新；' + failures.join('；') };
    }
    return {
      status: 'succeeded',
      rows: totalRows,
      message:
        ok.length +
        ' 张报表 · ' +
        list.length +
        ' 个月 · ' +
        ok.reduce((sum, item) => sum + item.facts, 0).toLocaleString('zh-CN') +
        ' 条指标事实' +
        teacherNote +
        liveNote +
        financeNote +
        cashflowNote +
        teachNote +
        capacityNote +
        weeklyNote,
    };
  }
  if (key === 'teaching') {
    if (!readTeachingSession(userId))
      return { status: 'skipped', rows: 0, message: '教学平台还没登录，登录后会自动补' };
    const result = await runTeachingSync(month, undefined, userId);
    const rows = result.models.reduce((sum, item) => sum + item.rows, 0);
    const failed = result.models.filter((item) => item.status === 'failed');
    const expired = result.models.filter((item) => item.status === 'auth_expired');
    return {
      status: failed.length > 0 || expired.length > 0 ? 'failed' : 'succeeded',
      rows,
      message:
        expired.length > 0
          ? '登录态失效，去「数据接入」页重新登录教学平台：' + expired.map((item) => item.message).filter(Boolean)[0]
          : failed.length > 0
            ? failed.length +
              ' 块失败：' +
              failed.map((item) => item.model + (item.message ? '（' + item.message + '）' : '')).join('、')
            : result.models.filter((item) => item.status === 'succeeded').length + ' 块完成 · ' + rows + ' 行',
    };
  }
  if (key === 'monthly') {
    const session = readSession(userId);
    if (!session) return { status: 'skipped', rows: 0, message: 'BI 还没登录，登录后会自动补' };
    const list = monthsEndingAt(month, months);
    const facts = await syncMonthlyFacts(session, list, { withSnapshots: true, ownerId: userId });
    const consume = await syncConsumeHistory(session, list, userId);
    const consumeRows = consume.reduce((sum, item) => sum + item.rows, 0);
    const rows = facts.reports.reduce((sum, item) => sum + item.rows, 0) + consumeRows;
    const errors = facts.reports.filter((item) => item.error);
    return {
      status: errors.length > 0 ? 'failed' : 'succeeded',
      rows,
      message:
        list[list.length - 1] +
        ' ~ ' +
        list[0] +
        ' · ' +
        facts.reports.length +
        ' 张报表 · ' +
        rows +
        ' 行' +
        (facts.snapshotRows ? ' · 快照 ' + facts.snapshotRows + ' 行' : '') +
        (errors.length > 0 ? ' · ' + errors.length + ' 张失败' : ''),
    };
  }
  const reportId = latestReportId(userId);
  if (!reportId) return { status: 'skipped', rows: 0, message: '还没有续费批次，先同步 BI 或上传 Excel' };
  const result = await runPlanSync(reportId, { sumMonth: Number(month.replace('-', '')), userId });
  if (result.status === 'succeeded') {
    const rows = result.windows.reduce((sum, item) => sum + item.rows, 0);
    return { status: 'succeeded', rows, message: result.message };
  }
  return { status: 'failed', rows: 0, message: result.message };
}
