/**
 * 今日工作台：把「续费 / 经营 / 教学 / 数据新鲜度」收成一份每天开一次就够用的摘要。
 *
 * 为什么要在服务端拼：这四块原本各有一个接口（续费分析、经营总览、排课计划、教学平台），
 * 工作台如果在前端分别拉四次，任何一块慢或过期都会让首页半张空白；这里一次拼好，
 * 每块单独 try 住 —— 某块取不到就只丢那块，别把整页拖死。
 */
import { getPlanBoard } from '../renewal/biPlan.js';
import { getBiOverview } from '../renewal/analytics.js';
import { listReports } from '../renewal/renewalService.js';
import { getBusiness } from '../operations/analytics.js';
import { getMetricBoard } from '../operations/metrics.js';
import { opsHealth, type OpsTableHealth } from '../operations/sources.js';
import { listTeachingBatches } from '../services/teachingData/persist.js';

/** 样本不足的学管 / 老师不下结论，与续费看板里的门槛保持一致 */
const THIN_STUDENTS = 5;

export interface WorkbenchTodo {
  key: string;
  title: string;
  detail: string;
  count: number;
  href: string;
  tone: 'danger' | 'warning' | 'info';
}

export interface WorkbenchAlert {
  key: string;
  text: string;
  tone: 'danger' | 'warning' | 'info';
  href?: string;
}

export interface WorkbenchTeacher {
  teacher: string;
  teacherNo: string | null;
  students: number;
  renewed: number;
  rate: number | null;
}

export interface WorkbenchBlock {
  modelType: string;
  rows: number;
  status: string;
  completion: number | null;
}

export interface WorkbenchDigest {
  today: string;
  report: {
    reportId: number;
    statMonth: string | null;
    centerName: string | null;
    uploadedAt: string;
    biSyncedAt: string | null;
  } | null;
  freshness: {
    latestSyncAt: string | null;
    tables: OpsTableHealth[];
    emptyTables: string[];
  };
  renew: {
    base: number;
    renewed: number;
    rate: number | null;
    purpleStudents: number;
    greenStudents: number;
  } | null;
  cash: {
    total: number;
    task: number;
    completion: number | null;
    renewedStudents: number;
    perfSource: 'live' | 'none';
  } | null;
  consume: { sessions: number; students: number; hours: number } | null;
  teaching: { ready: number; total: number; blocks: WorkbenchBlock[] } | null;
  teacherWatch: WorkbenchTeacher[];
  managerWatch: WorkbenchTeacher[];
  todos: WorkbenchTodo[];
  alerts: WorkbenchAlert[];
}

/** 每个块单独兜住：一块坏掉不该让首页整页空 */
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (err) {
    console.error('[workbench] 取数失败', err);
    return fallback;
  }
}

function isoToday(): string {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

/** 教学四块：完成率取报表里的「完成率 / 覆盖率」那一列，没有就 null */
const TEACHING_COMPLETION = /完成率|覆盖率|按时/;

export function getWorkbench(userId: number, requested?: string | number | null): WorkbenchDigest {
  const reports = safe(() => listReports(userId), []);
  const wanted = requested == null || String(requested).trim() === '' ? null : Number(requested);
  const report = (wanted != null && reports.find((item) => item.reportId === wanted)) || reports[0] || null;

  const digest: WorkbenchDigest = {
    today: isoToday(),
    report: report
      ? {
          reportId: report.reportId,
          statMonth: report.statMonth,
          centerName: report.centerName,
          uploadedAt: report.uploadedAt,
          biSyncedAt: report.biSyncedAt ?? null,
        }
      : null,
    freshness: { latestSyncAt: null, tables: [], emptyTables: [] },
    renew: null,
    cash: null,
    consume: null,
    teaching: null,
    teacherWatch: [],
    managerWatch: [],
    todos: [],
    alerts: [],
  };

  if (!report) {
    digest.alerts.push({
      key: 'no-report',
      text: '还没有这个月的续费数据：到「经营看板」同步 BI 续科率 / 续生率明细后会按自动同步批次出数。',
      tone: 'warning',
      href: '/operations',
    });
    return digest;
  }

  const month = report.statMonth;

  const bi = safe(() => getBiOverview(report.reportId, userId), null);
  if (bi) {
    digest.renew = {
      base: bi.funnel.base,
      renewed: bi.funnel.renewed,
      rate: bi.funnel.rate,
      purpleStudents: bi.subject.purpleStudents,
      greenStudents: bi.subject.greenStudents,
    };
    digest.cash = {
      total: bi.cashflow.total,
      task: bi.cashflow.task,
      completion: bi.cashflow.completion,
      renewedStudents: bi.cashflow.renewedStudents,
      perfSource: bi.cashflow.perfSource,
    };
    // 只留够样本、且率低于 60% 的老师：样本不足的排进去只会制造噪声
    digest.teacherWatch = bi.funnel.byTeacher
      .filter((row) => row.students >= THIN_STUDENTS && row.rate != null && row.rate < 60)
      .slice(-3)
      .reverse();
    digest.managerWatch = bi.funnel.byManager
      .filter((row) => row.base >= THIN_STUDENTS && row.rate != null && row.rate < 60)
      .slice(-2)
      .reverse()
      .map((row) => ({
        teacher: row.key,
        teacherNo: null,
        students: row.base,
        renewed: row.renewed,
        rate: row.rate,
      }));
  }

  const business = safe(() => getBusiness(report.reportId, month), null);
  if (business) {
    digest.consume = {
      sessions: business.lessons.sessions,
      students: business.lessons.students,
      hours: business.lessons.actualHours,
    };
  }

  const plan = safe(() => getPlanBoard(report.reportId), null);
  const health = safe(() => opsHealth(report.reportId), null);
  if (health) {
    digest.freshness.tables = health.tables;
    digest.freshness.emptyTables = health.tables.filter((t) => t.rows === 0).map((t) => t.label);
  }

  const board = safe(() => getMetricBoard(userId, month), null);
  if (board) {
    const teachingReports = board.groups.flatMap((group) => group.reports).filter((item) => item.source === 'teaching');
    digest.teaching = {
      ready: teachingReports.filter((item) => item.status === 'succeeded').length,
      total: teachingReports.length,
      blocks: teachingReports.map((item) => {
        const completion = item.metrics.find((metric) => TEACHING_COMPLETION.test(metric.label));
        return {
          modelType: item.code.replace('teaching.', ''),
          rows: item.rows,
          status: item.status,
          completion: completion?.value ?? null,
        };
      }),
    };
  }

  // 新鲜度取所有表里最近的那次 BI/Boss 同步：用户只关心「数是不是今天的」
  const syncStamps = [
    report.biSyncedAt ?? null,
    ...safe(() => listTeachingBatches(userId, 1).map((b) => b.createdAt), []),
  ].filter((item): item is string => Boolean(item));
  digest.freshness.latestSyncAt = syncStamps.sort().at(-1) ?? null;

  const renewLabel = month ? month + ' 续费' : '续费';
  if (digest.renew && digest.renew.base > 0) {
    const pending = digest.renew.base - digest.renew.renewed;
    if (pending > 0) {
      digest.todos.push({
        key: 'not-renewed',
        title: renewLabel + '还没续的学生',
        detail:
          '共 ' + digest.renew.base + ' 人，已续 ' + digest.renew.renewed + ' 人，剩下 ' + pending + ' 人还没动作',
        count: pending,
        href: '/renewal?view=funnel',
        tone: 'warning',
      });
    }
  }
  if (plan) {
    if (plan.counts.idle > 0) {
      digest.todos.push({
        key: 'idle',
        title: '排课断档的学生',
        detail: '本周有课时但没排课，' + plan.thisWeek.start + ' ~ ' + plan.thisWeek.end + ' 这一周',
        count: plan.counts.idle,
        href: '/operations?view=business#biz-plan',
        tone: 'danger',
      });
    }
    const finish = plan.finish.filter((row) => row.bucket === 'runout').length;
    if (plan.finish.length > 0) {
      digest.todos.push({
        key: 'finish',
        title: '课时要上完的学生',
        detail: '本周排完就归零 ' + finish + ' 人，共 ' + plan.finish.length + ' 人需要提前安排续费',
        count: plan.finish.length,
        href: '/operations?view=business#biz-plan',
        tone: finish > 0 ? 'danger' : 'warning',
      });
    }
  }
  if (digest.teacherWatch.length > 0) {
    digest.todos.push({
      key: 'teacher',
      title: '续生率偏低的老师',
      detail: digest.teacherWatch.map((row) => row.teacher + ' ' + Math.round(row.rate ?? 0) + '%').join(' · '),
      count: digest.teacherWatch.length,
      href: '/renewal?view=funnel',
      tone: 'info',
    });
  }
  if (digest.managerWatch.length > 0) {
    digest.todos.push({
      key: 'manager',
      title: '续生率偏低的学管',
      detail: digest.managerWatch.map((row) => row.teacher + ' ' + Math.round(row.rate ?? 0) + '%').join(' · '),
      count: digest.managerWatch.length,
      href: '/renewal?view=funnel',
      tone: 'info',
    });
  }

  if (bi && bi.funnel.base === 0 && bi.subject.courses === 0) {
    digest.alerts.push({
      key: 'bi-empty',
      text: (month ?? '这个月') + ' 没有续科 / 续生明细：BI 明细还没同步到这个批次。',
      tone: 'warning',
      href: '/operations',
    });
  }
  if (digest.freshness.emptyTables.length > 0) {
    digest.alerts.push({
      key: 'empty-tables',
      text: '空表：' + digest.freshness.emptyTables.join('、') + '。这些块缺数是没进库，不是算错。',
      tone: 'warning',
      href: '/operations?view=business#biz-sources',
    });
  }
  if (board && board.coverage.ready < board.coverage.total) {
    digest.alerts.push({
      key: 'metrics-pending',
      text:
        'BI 指标还有 ' +
        (board.coverage.total - board.coverage.ready) +
        ' / ' +
        board.coverage.total +
        ' 张没同步：BI 会话过期后点一次同步就补上。',
      tone: 'info',
      href: '/operations?view=business#biz-metrics',
    });
  }
  if (plan && !plan.fetchedAt) {
    digest.alerts.push({
      key: 'no-plan',
      text: '还没有排课快照：断档与结课预警要靠它，去经营总览点「同步排课」。',
      tone: 'info',
      href: '/operations?view=business#biz-plan',
    });
  }

  return digest;
}
