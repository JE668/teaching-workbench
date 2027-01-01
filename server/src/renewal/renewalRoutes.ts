import { Router, type Response } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { log } from '../utils/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireAdmin } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { renewalSources } from './sources.js';
import { getRefundMonthContracts, getRefundTrend } from './refundTrend.js';
import { getTeacherCommission, saveCommissionSplit, clearCommissionSplit } from './teacherCommission.js';
import {
  runWinterScheduleSync,
  getWinterSchedule,
  getWinterConfigs,
  saveWinterConfigs,
  getWinterStages,
  redactWinterConfigs,
  resolveFileIdFromUrl,
  fetchSheets,
  pickScheduleSheet,
} from './winterSchedule.js';
import type { WinterStageConfig } from './winterSchedule.js';
import { getActionList } from './actionList.js';
import { getManagerLedger } from './managerLedger.js';
import { getPausedStudents } from './pausedStudents.js';
import { getSubjectTurnover } from './subjectTurnover.js';
import {
  getSsoTrace,
  ssoAccountLogin,
  ssoAdoptSsoCookie,
  ssoDualLogin,
  ssoDualSendCode,
  ssoDualVerifyCode,
  ssoPollQr,
  ssoSendCode,
  ssoStartQr,
  ssoVerifyCode,
} from './ssoLogin.js';
import { clearCredential, readCredential, revealPassword, saveCredential } from './ssoCredential.js';
import { latestReportId, listReports, ownsReport } from './renewalService.js';
import {
  getTeacherStats,
  getGroupComparison,
  getManagerPerf,
  getFunnel,
  getRateStudents,
  getRiskStudentsPage,
  getStudentStatusSummary,
  getMentorMatrix,
  getTeacherGradeMatrix,
  getGroupGradeMatrix,
  getRateOverview,
  getDepositOverview,
  getBiOverview,
  getBiCompare,
  getInsights,
  getPerfDetail,
  getPanoramaOverview,
  getWindowResult,
  getSubjectRenewalWithCampus,
  getRenewedWithoutSubjectRecord,
  getRenewalRecon,
  setReconGapNote,
  type ReconGapStatus,
  getPlanVsActual,
  getMultiPeriodComparison,
  getAvailableStatMonths,
  getAvailableCenters,
  getCellDetail,
  TABS,
} from './analytics.js';
import type { ExportOptions } from './exportService.js';
import { generateExportBuffer } from './excelExport.js';
import { refreshManager } from './refreshManager.js';
import { ManagerTargetError, saveManagerTargets } from './managerTargetService.js';
import { savePersonDepartments } from './personDepartment.js';
import { savePrepaidRule } from './prepaidRule.js';
import { runBiSync, getBiSyncSummary } from './biSync.js';
import { getSubjectChurnWarnings } from '../operations/subjectChurnWarning.js';
import { runBossSync, getBossSyncSummary, currentStatMonth } from './bossSync.js';
import {
  BOSS_EARLIEST_STAT_MONTH,
  EARLIEST_STAT_MONTH,
  MAX_HISTORY_MONTHS,
  getHistoryJob,
  historyMatrix,
  normalizeMonths,
  startHistorySync,
} from './historySync.js';
import {
  readBossSession,
  probeBossSession,
  clearBossSession,
  saveBossSessionFromCookieHeader,
  saveBossSessionFromCookieArray,
} from './bossClient.js';
import {
  clearSession,
  currentSumMonth,
  probeSession,
  readSession,
  saveSessionFromCookieArray,
  saveSessionFromCookieHeader,
} from './biClient.js';

/** 续费看板路由。数据只由 BI / BOSS 同步写入；旧 Excel 上传和粘贴入口已退役。 */
const router = Router();

/** 看板月份/批次列表：Excel 接入退役后仍要列出 BI/BOSS 自动同步生成的报告。 */
router.get('/reports', (req: AuthenticatedRequest, res: Response) => {
  res.json({ reports: listReports(req.userId!) });
});

/**
 * 教师统计明细（含学生网格 + 颜色状态）。tab: incentive | stage | mentor | hours
 * 不传 reportId 时用最新一份。
 */
router.get('/dashboard/teacher-stats', (req: AuthenticatedRequest, res) => {
  const tab = String(req.query.tab || 'incentive');
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    const rows = getTeacherStats(reportId, tab);
    res.json({ tab, reportId, rows });
  } catch (err) {
    log.error({ err }, '续费教师统计读取失败');
    res.status(400).json({ error: '教师统计读取失败，请检查 tab 参数或稍后重试' });
  }
});

/** 学管矩阵（仅 mentor tab） */
router.get('/analytics/mentor-matrix', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    const matrix = getMentorMatrix(reportId);
    res.json({ matrix }); // 返回 { matrix: ... } 以兼容前端
  } catch (err) {
    log.error(
      { err: err instanceof Error ? err.message : String(err), stack: err instanceof Error ? err.stack : undefined },
      '续费学管矩阵读取失败',
    );
    res.status(400).json({ error: '学管矩阵读取失败: ' + (err instanceof Error ? err.message : String(err)) });
  }
});

/** 教师 × 年级 矩阵（仅 mentor tab） */
router.get(
  '/analytics/teacher-grade-matrix',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = Number(req.query.reportId);
    if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
    if (!ownsReport(reportId, req.userId!)) return res.status(404).json({ error: '报表不存在' });
    const matrix = getTeacherGradeMatrix(reportId);
    res.json({ matrix });
  }),
);

/** 科组 × 年级 矩阵（仅 mentor tab） */
router.get(
  '/analytics/group-grade-matrix',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = Number(req.query.reportId);
    if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
    if (!ownsReport(reportId, req.userId!)) return res.status(404).json({ error: '报表不存在' });
    const matrix = getGroupGradeMatrix(reportId);
    res.json({ matrix });
  }),
);

/** 整体续费概览（支持指定 tab，默认 mentor） */
router.get(
  '/analytics/rate-overview',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = Number(req.query.reportId);
    if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
    if (!ownsReport(reportId, req.userId!)) return res.status(404).json({ error: '报表不存在' });
    const tab = String(req.query.tab || 'mentor');
    const overview = getRateOverview(reportId, tab);
    res.json({ overview });
  }),
);

/** 定金券总览（漏斗聚合 + 意向年级分布 + 明细） */
router.get(
  '/analytics/deposit-overview',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json({ overview: getDepositOverview(reportId) });
  }),
);

/** BI 大板：续生 / 续科 / 现金流 + 预存交叉（统一从学生明细去重口径取数） */
router.get(
  '/analytics/bi',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const department = typeof req.query.department === 'string' ? req.query.department : undefined;
    // compare = 上一批的同口径数，没有更早的批次时为 null（前端只藏环比条，不报错）
    res.json({
      overview: getBiOverview(reportId, req.userId!, { department }),
      compare: getBiCompare(reportId, req.userId!, { department }),
    });
  }),
);

/**
 * 洞察五块（流失预警 / 退费 / 教师产能 / 目标预测 / 预存账龄）一次取齐。
 * 前端两页共用一份响应，避免同一天看板出现两套口径。
 */
router.get(
  '/analytics/insights',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (reportId === null) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json({ insights: getInsights(reportId, req.userId!) });
  }),
);

/** 科次级停课/结课预警：只读本账号归属批次的最新余额与排课快照。 */
router.get(
  '/analytics/subject-warnings',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const rawReport = typeof req.query.reportId === 'string' ? req.query.reportId.trim() : '';
    const requested = rawReport ? Number(rawReport) : null;
    if (requested !== null && (!Number.isInteger(requested) || requested <= 0)) {
      res.status(400).json({ error: 'reportId 必须是正整数' });
      return;
    }
    const rawAsOf = typeof req.query.asOf === 'string' ? req.query.asOf.trim() : '';
    if (rawAsOf && (!/^\d{4}-\d{2}-\d{2}$/.test(rawAsOf) || Number.isNaN(Date.parse(rawAsOf + 'T00:00:00Z')))) {
      res.status(400).json({ error: 'asOf 格式应为 YYYY-MM-DD' });
      return;
    }
    try {
      res.json({
        warnings: getSubjectChurnWarnings(req.userId!, { reportId: requested, ...(rawAsOf ? { asOf: rawAsOf } : {}) }),
      });
    } catch (err) {
      log.error({ err: err instanceof Error ? err.message : String(err) }, '科次预警读取失败');
      res.status(500).json({ error: '科次预警读取失败，请稍后重试' });
    }
  }),
);

// ---------------------------------------------------------------- BI 直连同步

// 同步会打 BI 四个接口并整月重写明细，按「重 I/O」限流
const biSyncLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 12,
  message: 'BI 同步过于频繁，请稍后再试',
});

/**
 * 手动同步：把当月「续科率(5分钟)」与「续生率-学生明细(实时)」拉到本地。
 * 幂等；失败不破坏上一版数据。
 */
router.post(
  '/bi/sync',
  biSyncLimiter,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const raw = (req.body ?? {}).sumMonth;
    const sumMonth = raw === undefined || raw === null || raw === '' ? undefined : Number(raw);
    if (sumMonth !== undefined && (!Number.isInteger(sumMonth) || sumMonth < 200001 || sumMonth > 299912)) {
      return res.status(400).json({ error: 'sumMonth 需形如 202612' });
    }
    const result = await runBiSync(req.userId!, { sumMonth });
    if (result.status === 'succeeded') return res.json(result);
    // 注意：BI 的 401 绝不能透成 HTTP 401 —— 前端全局拦截器会把工作台登录态一起清掉
    const status = result.status === 'auth_expired' ? 409 : 502;
    return res.status(status).json({ ...result, code: result.status });
  }),
);

/**
 * 三源状态：Excel 退场后，页头要能说清这个月的数来自哪、什么时候、缺哪块。
 * 只查库，不触发任何外呼。
 */
router.get(
  '/sources',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const raw = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    if (raw && !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
      return res.status(400).json({ error: 'month 需形如 2026-12' });
    }
    res.json(renewalSources(req.userId!, raw || undefined));
  }),
);

router.get(
  '/bi/status',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    const summary = getBiSyncSummary(userId);
    const latest = latestReportId(userId);
    res.json({ ...summary, latestReportId: latest });
  }),
);

/**
 * 保存 BI 会话。入参 cookie 可以是 DevTools 里复制的 Cookie 请求头原文，
 * 也可以是 Playwright 导出的 [{name,value}] 数组。
 */
router.post(
  '/bi/session',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    const body = (req.body ?? {}) as { cookie?: unknown; cookies?: unknown; orgId?: unknown };
    const orgId = typeof body.orgId === 'string' && body.orgId.trim() ? body.orgId.trim() : undefined;
    try {
      if (typeof body.cookie === 'string' && body.cookie.trim()) {
        saveSessionFromCookieHeader(body.cookie, orgId, userId);
      } else if (Array.isArray(body.cookies)) {
        saveSessionFromCookieArray(body.cookies as Array<{ name?: string; value?: string }>, orgId, userId);
      } else {
        return res.status(400).json({ error: '请提供 cookie 字符串或 cookies 数组' });
      }
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
    const probe = await probeBiSessionSafe(userId);
    res.json({ ok: true, probe, summary: getBiSyncSummary(req.userId!) });
  }),
);

router.delete(
  '/bi/session',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    clearSession(req.userId!);
    res.json({ ok: true, summary: getBiSyncSummary(req.userId!) });
  }),
);

// ------------------------------------------------------- Boss 个人业绩实时同步

const bossSyncLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 12,
  message: '业绩同步过于频繁，请稍后再试',
});

/** 手动同步当月实时业绩（写 renewal_live_perf，不碰 Excel 的个人业绩行）。 */
router.post(
  '/boss/sync',
  bossSyncLimiter,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const raw = (req.body ?? {}).statMonth;
    let statMonth: string | undefined;
    if (raw !== undefined && raw !== null && raw !== '') {
      if (typeof raw !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
        return res.status(400).json({ error: 'statMonth 需形如 2026-12' });
      }
      statMonth = raw;
    }
    const result = await runBossSync(req.userId!, { statMonth });
    if (result.status === 'succeeded') return res.json(result);
    const status = result.status === 'auth_expired' ? 409 : 502;
    return res.status(status).json({ ...result, code: result.status });
  }),
);

router.get(
  '/boss/status',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json(getBossSyncSummary(req.userId!));
  }),
);

// ---------------------------------------------------------------- 历史回填

/**
 * 把 BI 的续科/续生、Boss 的合同业绩按月补进库。
 *
 * 同步跑完要好几分钟（每次外呼之间必须停 2.6 秒以上，不然会被内网系统风控），
 * 所以这里只负责启动，进度走 GET /history/status 轮询，别让网关先超时。
 */
router.post(
  '/history/sync',
  biSyncLimiter,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { months?: unknown; count?: unknown; force?: unknown; all?: unknown };
    const months = normalizeMonths(body.months);
    if (body.months !== undefined && months === null) {
      return res.status(400).json({ error: 'months 需是 YYYY-MM 数组，例如 ["2026-09","2026-10"]' });
    }
    const rawCount = Number(body.count);
    const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.min(MAX_HISTORY_MONTHS, Math.floor(rawCount)) : 12;
    const result = startHistorySync(req.userId!, { months, count, all: body.all === true, force: body.force === true });
    return res.status(result.started ? 200 : 409).json(result);
  }),
);

/** 回填进度 + 12 个月的同步矩阵（矩阵读库，进程重启也不丢） */
router.get(
  '/history/status',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const count = Math.min(MAX_HISTORY_MONTHS, Math.max(1, Math.floor(Number(req.query.count)) || 12));
    res.json({
      job: getHistoryJob(req.userId!),
      months: historyMatrix(req.userId!, count),
      earliest: EARLIEST_STAT_MONTH,
      bossEarliest: BOSS_EARLIEST_STAT_MONTH,
    });
  }),
);

router.post(
  '/boss/session',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    const body = (req.body ?? {}) as { cookie?: unknown; cookies?: unknown; orgId?: unknown };
    const orgId = typeof body.orgId === 'string' && body.orgId.trim() ? body.orgId.trim() : undefined;
    try {
      if (typeof body.cookie === 'string' && body.cookie.trim()) {
        saveBossSessionFromCookieHeader(body.cookie, orgId, userId);
      } else if (Array.isArray(body.cookies)) {
        saveBossSessionFromCookieArray(body.cookies as Array<{ name?: string; value?: string }>, orgId, userId);
      } else {
        return res.status(400).json({ error: '请提供 cookie 字符串或 cookies 数组' });
      }
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
    const probe = await probeBossSessionSafe(userId);
    res.json({ ok: true, probe, summary: getBossSyncSummary(req.userId!) });
  }),
);

/**
 * SSO 账号登录：一次登录同时换出 BI 与 Boss 会话。
 * 和教学数据提取页面同一套体验——输账号密码，不再让人去 DevTools 复制 Cookie。
 */
/**
 * 账号密码没带全时用保存过的那份：SSO 每次登录都要过二次验证，密码只是第一段，
 * 能省掉的是重输密码这一步——所以「会话过期 → 一键出二维码」靠的就是这里。
 * remember=true 时把这次用的账号密码加密存起来（AES-256-GCM，见 ssoCredential.ts）。
 */
router.post(
  '/sso/login',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    let account = typeof req.body?.account === 'string' ? req.body.account.trim() : '';
    let password = typeof req.body?.password === 'string' ? req.body.password : '';
    const useSaved = req.body?.useSaved !== false;
    if ((!account || !password) && useSaved) {
      const saved = readCredential(userId);
      const secret = saved ? revealPassword(userId) : null;
      if (saved && secret) {
        account = account || saved.account;
        password = password || secret;
      }
    }
    if (!account || !password) return res.status(400).json({ error: '请填写账号和密码' });
    const result = await ssoAccountLogin(account, password, userId);
    const remember = req.body?.remember !== false;
    const captchaBlocked = !result.ok && !result.needTwoStep;
    if (remember && !captchaBlocked) saveCredential(userId, account, password);
    if (!result.ok && !result.needTwoStep && req.body?.remember !== false) clearCredential(userId);
    res.json({
      ...result,
      diagnostics: getSsoTrace(userId),
      summary: getBiSyncSummary(userId),
      bossSummary: getBossSyncSummary(userId),
    });
  }),
);

/**
 * 双二次验证登录：一次账号密码 → BI / BOSS 与教学平台各一条独立验证。
 * 两条都过了才返回三侧会话；否则回 { needTwoStep, ticketId, lanes } 让界面画两张验证码卡。
 */
router.post(
  '/sso/dual/login',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    let account = typeof req.body?.account === 'string' ? req.body.account.trim() : '';
    let password = typeof req.body?.password === 'string' ? req.body.password : '';
    const useSaved = req.body?.useSaved !== false;
    if ((!account || !password) && useSaved) {
      const saved = readCredential(userId);
      const secret = saved ? revealPassword(userId) : null;
      if (saved && secret) {
        account = account || saved.account;
        password = password || secret;
      }
    }
    if (!account || !password) return res.status(400).json({ error: '请填写账号和密码' });
    const result = await ssoDualLogin(account, password, userId);
    const remember = req.body?.remember !== false;
    const blocked = !result.ok && result.needTwoStep !== true;
    if (remember && !blocked) saveCredential(userId, account, password);
    if (blocked && remember) clearCredential(userId);
    res.json({
      ...result,
      diagnostics: getSsoTrace(userId),
      summary: getBiSyncSummary(userId),
      bossSummary: getBossSyncSummary(userId),
    });
  }),
);

/** 给其中一条验证 lane 发码：两条 lane 各自 60 秒冷却，可以一条短信、一条企业微信。 */
router.post(
  '/sso/dual/send',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId : '';
    const rawSystem = req.body?.system;
    const system = rawSystem === 'teaching' ? 'teaching' : rawSystem === 'bi_boss' ? 'bi_boss' : null;
    const method = typeof req.body?.method === 'string' ? req.body.method : 'sms';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : undefined;
    if (!ticketId || !system) return res.status(400).json({ error: '缺少二次验证会话' });
    const result = await ssoDualSendCode(ticketId, system, method, phone, req.userId!);
    if (!result.ok && result.retryAfter) {
      const message = result.message || `验证码发送过于频繁，请 ${result.retryAfter} 秒后再试`;
      res.setHeader('Retry-After', String(result.retryAfter));
      return res.status(429).json({ ...result, error: message, message, retryAfter: result.retryAfter });
    }
    res.json(result);
  }),
);

/** 校验其中一条验证 lane 的验证码；两边都通过才返回 ok:true 和完整的三侧会话。 */
router.post(
  '/sso/dual/verify',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId : '';
    const rawSystem = req.body?.system;
    const system = rawSystem === 'teaching' ? 'teaching' : rawSystem === 'bi_boss' ? 'bi_boss' : null;
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const method = typeof req.body?.method === 'string' ? req.body.method : 'sms';
    if (!ticketId || !system || !code) return res.status(400).json({ error: '请填写验证码' });
    const result = await ssoDualVerifyCode(ticketId, system, code, method, userId);
    res.json({
      ...result,
      diagnostics: getSsoTrace(userId),
      summary: getBiSyncSummary(userId),
      bossSummary: getBossSyncSummary(userId),
    });
  }),
);

/** 取企业微信二维码（默认的二次验证方式：手机扫一下，不用等短信）。 */
router.post(
  '/sso/qr/start',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
    if (!twoStepId) return res.status(400).json({ error: '缺少二次验证会话' });
    res.json(await ssoStartQr(twoStepId, req.userId!));
  }),
);

/** 轮询扫码结果；确认后一次性把 BI / Boss 会话都换出来。 */
router.post(
  '/sso/qr/poll',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
    if (!twoStepId) return res.status(400).json({ error: '缺少二次验证会话' });
    const poll = await ssoPollQr(twoStepId, userId);
    res.json({
      ...poll,
      diagnostics: poll.state === 'confirmed' ? getSsoTrace(userId) : undefined,
      summary: poll.state === 'confirmed' ? getBiSyncSummary(userId) : undefined,
      bossSummary: poll.state === 'confirmed' ? getBossSyncSummary(userId) : undefined,
    });
  }),
);

/** 保存的账号密码：只回账号与「有没有密码」，密码本身永远不回前端。 */
router.get(
  '/sso/credential',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json({ credential: readCredential(req.userId!) });
  }),
);

router.put(
  '/sso/credential',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const account = typeof req.body?.account === 'string' ? req.body.account.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!account || !password) return res.status(400).json({ error: '请填写账号和密码' });
    res.json({ credential: saveCredential(req.userId!, account, password) });
  }),
);

router.delete(
  '/sso/credential',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    clearCredential(req.userId!);
    res.json({ ok: true });
  }),
);

/** 退路：贴一条 SSO Cookie，同样换出两边会话。 */
router.post(
  '/sso/adopt',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie.trim() : '';
    if (!cookie) return res.status(400).json({ error: '请粘贴 SSO Cookie' });
    const result = await ssoAdoptSsoCookie(cookie, req.userId!);
    res.json({ ...result, summary: getBiSyncSummary(req.userId!), bossSummary: getBossSyncSummary(req.userId!) });
  }),
);

router.post(
  '/sso/2step/send',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
    const method = typeof req.body?.method === 'string' ? req.body.method : 'sms';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : undefined;
    if (!twoStepId) return res.status(400).json({ error: '缺少二次验证会话' });
    const result = await ssoSendCode(twoStepId, method, phone, req.userId!);
    if (!result.ok && result.retryAfter) {
      const message = result.message || `验证码发送过于频繁，请 ${result.retryAfter} 秒后再试`;
      res.setHeader('Retry-After', String(result.retryAfter));
      return res.status(429).json({ ...result, error: message, message, retryAfter: result.retryAfter });
    }
    res.json(result);
  }),
);

router.post(
  '/sso/2step/verify',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const method = typeof req.body?.method === 'string' ? req.body.method : 'sms';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : undefined;
    if (!twoStepId || !code) return res.status(400).json({ error: '请填写验证码' });
    const result = await ssoVerifyCode(twoStepId, code, method, phone, req.userId!);
    res.json({
      ...result,
      diagnostics: getSsoTrace(req.userId!),
      summary: getBiSyncSummary(req.userId!),
      bossSummary: getBossSyncSummary(req.userId!),
    });
  }),
);

/** 最后一次兑换的现场：出问题时直接看这里，不用翻日志。 */
router.get(
  '/sso/trace',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json({ trace: getSsoTrace(req.userId!) });
  }),
);

router.delete(
  '/boss/session',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    clearBossSession(req.userId!);
    res.json({ ok: true, summary: getBossSyncSummary(req.userId!) });
  }),
);

/** 学生级续费金额明细：现金流卡片点开的合同级证据（按 person / product / keyword 过滤） */
router.get(
  '/analytics/perf-detail',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json(
      getPerfDetail(reportId, {
        person: typeof req.query.person === 'string' ? req.query.person : null,
        product: typeof req.query.product === 'string' ? req.query.product : null,
        keyword: typeof req.query.keyword === 'string' ? req.query.keyword : null,
        department: typeof req.query.department === 'string' ? req.query.department : null,
        userId: req.userId,
      }),
    );
  }),
);

/** 业绩人员归属部门的人工覆盖：BOSS 只回学习中心时，按人事主岗位推断，再允许手改 */
router.put(
  '/analytics/person-departments',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId((req.body ?? {}).reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const raw = (req.body ?? {}).rows;
    if (!Array.isArray(raw)) return res.status(400).json({ error: 'rows 需要是数组' });
    const rows = raw.map((item: unknown) => {
      const row = (item ?? {}) as { person?: unknown; department?: unknown };
      return {
        person: typeof row.person === 'string' ? row.person : '',
        department: typeof row.department === 'string' ? row.department : null,
      };
    });
    try {
      const saved = savePersonDepartments(req.userId!, rows);
      res.json({ ok: true, saved });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  }),
);

/** 教师续费提成：BOSS 非电子个人续费业绩按授课老师分配，支持人工比例覆盖 */
router.get(
  '/analytics/teacher-commission',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const since = req.query.since === 'mar' ? 'mar' : 'sep';
    res.json({ board: getTeacherCommission(reportId, since) });
  }),
);

router.post(
  '/analytics/teacher-commission/split',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { reportId?: unknown; studentKey?: unknown; weights?: unknown; since?: unknown };
    const reportId = resolveReportId(body.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    if (typeof body.studentKey !== 'string' || !body.studentKey)
      return res.status(400).json({ error: '缺少 studentKey' });
    try {
      const board = saveCommissionSplit(reportId, req.userId!, body.studentKey, body.weights, body.since);
      res.json({ board });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  }),
);

router.delete(
  '/analytics/teacher-commission/split',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const studentKey = typeof req.query.studentKey === 'string' ? req.query.studentKey : '';
    if (!studentKey) return res.status(400).json({ error: '缺少 studentKey' });
    clearCommissionSplit(reportId, studentKey);
    res.json({ ok: true });
  }),
);

/** 续生率名单（每生一行，给「谁没续」下钻用） */
router.get(
  '/analytics/rate-students',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json({ rows: getRateStudents(reportId) });
  }),
);

/** 退费时间趋势：近 N 个月按学管 / 产品拆开，只看实时业绩快照 */
router.get(
  '/analytics/refund-trend',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const months = Number(req.query.months);
    res.json({
      trend: getRefundTrend(reportId, req.userId!, {
        months: Number.isFinite(months) ? months : undefined,
        department: typeof req.query.department === 'string' ? req.query.department : undefined,
      }),
    });
  }),
);

/** 退费趋势按月下钻：只列当月退过费的合同，合计口径与趋势点一致；person / product 对应点某条序列的圆点 */
router.get(
  '/analytics/refund-trend/contracts',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: '月份格式应为 YYYY-MM' });
    res.json({
      detail: getRefundMonthContracts(reportId, req.userId!, month, {
        person: typeof req.query.person === 'string' ? req.query.person : null,
        product: typeof req.query.product === 'string' ? req.query.product : null,
        department: typeof req.query.department === 'string' ? req.query.department : null,
      }),
    });
  }),
);

/** 今日该催名单：课时见底 + 未支付定金券合成一张清单，券龄按 date 的自然日算 */
router.get(
  '/analytics/action-list',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    // 今日聚焦的每人配额：页面可调（3/5/8 条），非法值交给服务端回落默认
    const quotaRaw = typeof req.query.focusQuota === 'string' ? Number(req.query.focusQuota) : undefined;
    const focusQuota = Number.isFinite(quotaRaw) ? quotaRaw : undefined;
    res.json(getActionList(reportId, date, { focusQuota }));
  }),
);

/** 学管综合管理台账：一位学管一行，续生率 / 在册课时 / 未支付待收 / 业绩 / 今日待办 */
router.get(
  '/analytics/manager-ledger',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const rawDepartment = typeof req.query.department === 'string' ? req.query.department.trim() : '';
    // 学管台账默认只看学习管理部；显式传「全部」才放开。人员归属仍走业绩人员部门归属（含人工设定）。
    const department = rawDepartment || '学习管理部';
    res.json(getManagerLedger(reportId, { userId: req.userId!, department }));
  }),
);

/** 停课复课清单：一个停课科目一行，带停课起点、停课天数与最近课消 */
router.get(
  '/analytics/paused-students',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json(getPausedStudents(reportId));
  }),
);

/** 科目周转：本月课消 ÷ 该科剩余课时，看课时压在哪个科目里 */
router.get(
  '/analytics/subject-turnover',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json(getSubjectTurnover(reportId));
  }),
);

/** 续费全景（计划vs实际 + 续结比 + 待续费窗口 + 课耗） */
router.get(
  '/analytics/panorama',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json({ overview: getPanoramaOverview(reportId) });
  }),
);

/** 续费窗口明细（学生×科目 剩余课时升序） */
router.get(
  '/analytics/window',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json(getWindowResult(reportId));
  }),
);

/** 续科率表格（学生×科目）+ 紫绿染色：紫=该科已续，绿=该科未续但整生已续 */
router.get(
  '/analytics/subject-renewal',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json({
      overview: getSubjectRenewalWithCampus(reportId, req.userId!),
      missingRenewed: getRenewedWithoutSubjectRecord(reportId, req.userId!),
    });
  }),
);

/** 业绩对账三档：strict 业绩合计 / explained 预存转化 / pending 待确认 */
router.get(
  '/analytics/recon',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json({ recon: getRenewalRecon(reportId) });
  }),
);

/**
 * 对账差额逐条核销：标为已解释 / 改回待确认，可附备注。
 * 只写核销记录表，不改业绩与计划金额；返回更新后的完整对账供前端整块替换。
 */
router.put(
  '/analytics/recon/gap-note',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { reportId?: unknown; key?: unknown; status?: unknown; note?: unknown };
    const reportId = resolveReportId(body.reportId as any, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    const status = body.status;
    if (status !== 'open' && status !== 'explained') {
      return res.status(400).json({ error: '无效的核销状态' });
    }
    if (typeof body.key !== 'string' || !body.key.trim()) {
      return res.status(400).json({ error: '缺少差额行标识' });
    }
    try {
      const recon = setReconGapNote(
        reportId,
        body.key,
        status as ReconGapStatus,
        typeof body.note === 'string' ? body.note : undefined,
        req.userId ?? null,
      );
      res.json({ recon });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || '保存核销状态失败' });
    }
  }),
);

/**
 * 预存转化面额规则：按「账号 + 统计月」覆盖默认 500 元；faceAmount 传 null 恢复默认。
 * 只改识别规则，不改业绩口径；保存后返回整份对账供前端整块替换。
 */
router.put(
  '/analytics/recon/prepaid-rule',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { reportId?: unknown; faceAmount?: unknown };
    const reportId = resolveReportId(body.reportId as any, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    try {
      savePrepaidRule(reportId, body.faceAmount, req.userId!);
      res.json({ recon: getRenewalRecon(reportId) });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || '保存预存转化规则失败' });
    }
  }),
);

/** 计划 vs 实际：续费分配（学管计划）↔ 个人业绩统计（实际签约） */
router.get(
  '/analytics/plan-vs-actual',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = resolveReportId(req.query.reportId, req.userId!);
    if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
    res.json({ overview: getPlanVsActual(reportId) });
  }),
);

/** 科组对比 */
router.get('/analytics/group-compare', (req: AuthenticatedRequest, res) => {
  const tab = String(req.query.tab || 'incentive');
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    const rows = getGroupComparison(reportId, tab);
    res.json({ tab, reportId, rows });
  } catch (err) {
    log.error({ err }, '续费科组对比读取失败');
    res.status(400).json({ error: '科组对比读取失败，请检查 tab 参数或稍后重试' });
  }
});

type ManagerTargetHandler = (req: AuthenticatedRequest, res: Response) => void;

/** 已知输入错误可读；数据库等未知异常只记录日志并返回固定文案。 */
function handleManagerTargets(publicError: string, handler: ManagerTargetHandler) {
  return (req: AuthenticatedRequest, res: Response) => {
    try {
      handler(req, res);
    } catch (error) {
      if (error instanceof ManagerTargetError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      log.error({ err: error, path: req.path, method: req.method }, publicError);
      res.status(500).json({ error: publicError });
    }
  };
}

function managerTargetUserId(req: AuthenticatedRequest): number {
  const userId = req.userId;
  if (typeof userId !== 'number' || !Number.isSafeInteger(userId) || userId <= 0) {
    throw new ManagerTargetError('用户身份无效', 401);
  }
  return userId;
}

function managerPerfResponse(req: AuthenticatedRequest, res: Response): void {
  const userId = managerTargetUserId(req);
  const reportId = resolveReportId(req.query.reportId, userId);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  res.json({ reportId, rows: getManagerPerf(reportId, userId) });
}

/** 学管业绩（含有效任务与四产品现金流） */
router.get('/analytics/manager-perf', handleManagerTargets('获取学管业绩失败', managerPerfResponse));

/** 读取目标任务时与学管业绩使用同一合并视图，避免两套 effective 口径。 */
router.get('/analytics/manager-targets', handleManagerTargets('获取学管任务失败', managerPerfResponse));

/** 批量按字段保存覆盖；null 清除覆盖，未传字段保持原值。 */
router.put(
  '/analytics/manager-targets',
  handleManagerTargets('保存学管任务失败', (req, res) => {
    const userId = managerTargetUserId(req);
    const reportId = saveManagerTargets(req.body, userId);
    res.json({ reportId, rows: getManagerPerf(reportId, userId) });
  }),
);

/** 续生漏斗 */
router.get('/analytics/funnel', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  res.json({ reportId, rows: getFunnel(reportId) });
});

/** 风险学生清单 */
router.get('/analytics/risk-list', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  const rawPage = Number(req.query.page);
  const rawPageSize = Number(req.query.pageSize || req.query.limit);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const pageSize = Number.isFinite(rawPageSize) && rawPageSize > 0 ? Math.min(200, Math.floor(rawPageSize)) : 50;
  res.json({ reportId, ...getRiskStudentsPage(reportId, page, pageSize) });
});

/** 矩阵单元格学生明细（分页、筛选、排序） */
router.get(
  '/analytics/cell-detail',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = Number(req.query.reportId);
    if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
    if (!ownsReport(reportId, req.userId!)) return res.status(404).json({ error: '报表不存在' });

    const type = String(req.query.type || '');
    if (!['mentor', 'grade', 'group'].includes(type)) {
      return res.status(400).json({ error: 'type 必须是 mentor、grade 或 group' });
    }

    const rowKey = String(req.query.rowKey || '');
    const colKey = String(req.query.colKey || '');
    if (!rowKey || !colKey) {
      return res.status(400).json({ error: 'rowKey 和 colKey 必填' });
    }

    const page = Number(req.query.page) || 1;
    const pageSize = Math.min(200, Number(req.query.pageSize) || 50);
    const sortBy = String(req.query.sortBy || 'name');
    const sortDir = String(req.query.sortDir || 'asc');
    const statusFilter = req.query.statusFilter ? String(req.query.statusFilter) : undefined;

    const result = getCellDetail({
      reportId,
      type: type as any,
      rowKey,
      colKey,
      page,
      pageSize,
      sortBy: sortBy as any,
      sortDir: sortDir as any,
      statusFilter,
    });
    res.json({ reportId, ...result });
  }),
);

/** 学生网格状态分布 */
router.get('/analytics/student-status', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  // tab 可选：不传则跨 tab 按学生去重（在读学生口径），传了则只看该 tab
  const tab = req.query.tab ? String(req.query.tab) : undefined;
  if (tab && !TABS.has(tab)) {
    res.status(400).json({ error: '未知的统计表类型' });
    return;
  }
  res.json({ reportId, tab: tab ?? null, rows: getStudentStatusSummary(reportId, tab) });
});

/** 多期对比：趋势数据（支持按校区、月份筛选） */
router.get(
  '/analytics/multi-period',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    const centerName = req.query.centerName ? String(req.query.centerName) : undefined;
    const limit = Number(req.query.limit) || 12;
    const months = req.query.months
      ? String(req.query.months)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const tab = req.query.tab ? String(req.query.tab) : undefined;
    if (tab && !TABS.has(tab)) {
      res.status(400).json({ error: '未知的统计表类型' });
      return;
    }

    try {
      const comparison = getMultiPeriodComparison({ userId, centerName, limit, months, tab });
      res.json({ comparison });
    } catch (err) {
      log.error({ err }, '多期对比读取失败');
      res.status(400).json({ error: '多期对比读取失败，请稍后重试' });
    }
  }),
);

/** 可用统计月份列表（供前端下拉选择） */
router.get('/analytics/stat-months', (req: AuthenticatedRequest, res) => {
  const months = getAvailableStatMonths(req.userId!);
  res.json({ months });
});

/** 可用校区列表（供前端下拉选择） */
router.get('/analytics/centers', (req: AuthenticatedRequest, res) => {
  const centers = getAvailableCenters(req.userId!);
  res.json({ centers });
});

/** 解析报表 id：显式传则用它，否则取最新一份 */
function resolveReportId(raw: unknown, userId: number): number | null {
  let reportId: number | null = null;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
    reportId = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw);
    reportId = Number.isInteger(n) && n > 0 ? n : null;
  } else {
    reportId = latestReportId(userId);
  }
  return reportId && ownsReport(reportId, userId) ? reportId : null;
}

/** 存完 cookie 立刻探一次（Boss 侧），返回该月可见的业绩条数。 */
async function probeBossSessionSafe(userId: number): Promise<{ ok: boolean; records?: number; message?: string }> {
  const session = readBossSession(userId);
  if (!session) return { ok: false, message: '还没有保存 Boss 会话' };
  try {
    const probe = await probeBossSession(session, currentStatMonth());
    return { ok: true, records: probe.records };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}

/** 存完 cookie 立刻探一次，让用户知道「这串 cookie 到底还能不能用」。 */
async function probeBiSessionSafe(userId: number): Promise<{ ok: boolean; total?: number; message?: string }> {
  const session = readSession(userId);
  if (!session) return { ok: false, message: '还没有保存 BI 会话' };
  try {
    const probe = await probeSession(session, currentSumMonth());
    return { ok: true, total: probe.total };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}

/**
 * 导出续费看板数据
 * 支持多种模板：standard、detailed、matrix、funnel、risk、executive、multi-period
 */
router.get(
  '/export',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;

    const template = String(req.query.template || 'standard');
    const reportId = Number(req.query.reportId);
    const centerName = req.query.centerName ? String(req.query.centerName) : undefined;
    const months = req.query.months
      ? String(req.query.months)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    // For multi-period, reportId is not required
    if (template !== 'multi-period') {
      if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
      if (!ownsReport(reportId, userId)) return res.status(404).json({ error: '报表不存在' });
    }

    const options: ExportOptions = {
      reportId: template === 'multi-period' ? 0 : reportId,
      userId,
      template: template as any,
      centerName,
      months,
    };

    try {
      const buffer = await generateExportBuffer(options);
      const fileName = `renewal-${template}-${reportId || 'multi'}-${new Date().toISOString().slice(0, 10)}.xlsx`;

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`);
      res.setHeader('Content-Length', buffer.length);
      res.send(buffer);
    } catch (error) {
      log.error({ err: error, template, reportId }, '导出失败');
      res.status(500).json({ error: '导出生成失败，请稍后重试' });
    }
  }),
);

/**
 * 获取可用的导出模板列表
 */

/**
 * 实时数据刷新 - SSE (Server-Sent Events) 端点
 * 前端通过 EventSource 连接获取实时更新
 */
router.get('/refresh/stream', (req: AuthenticatedRequest, res) => {
  const userId = req.userId!;
  const reportId = Number(req.query.reportId);

  if (!Number.isFinite(reportId)) {
    return res.status(400).json({ error: 'reportId 必填' });
  }

  if (!ownsReport(reportId, userId)) {
    return res.status(404).json({ error: '报表不存在' });
  }

  // 设置 SSE 头部
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  // 发送初始连接确认
  res.write('data: ' + JSON.stringify({ type: 'connected', reportId, timestamp: new Date().toISOString() }) + '\n\n');

  // 订阅刷新事件
  const unsubscribe = refreshManager.subscribe(reportId, (event) => {
    if (event.userId === userId || event.type === 'data_changed') {
      res.write('data: ' + JSON.stringify(event) + '\n\n');
    }
  });

  // 定期发送心跳保持连接
  const heartbeat = setInterval(() => {
    res.write('data: ' + JSON.stringify({ type: 'heartbeat', timestamp: new Date().toISOString() }) + '\n\n');
  }, 30000);

  // 客户端断开时清理
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

/**
 * 手动触发数据刷新（供导入完成后调用）
 */
router.post(
  '/refresh/trigger',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId!;
    const { reportId, type = 'data_changed' } = req.body as { reportId: number; type?: string };

    if (!Number.isFinite(reportId)) {
      return res.status(400).json({ error: 'reportId 必填' });
    }

    if (!ownsReport(reportId, userId)) {
      return res.status(404).json({ error: '报表不存在' });
    }

    refreshManager.triggerRefresh(reportId, userId, type as any);

    res.json({ success: true, message: '刷新已触发' });
  }),
);

/**
 * 获取刷新状态
 */
router.get('/refresh/status', (req: AuthenticatedRequest, res) => {
  const userId = req.userId!;
  const reportId = Number(req.query.reportId);

  if (!Number.isFinite(reportId)) {
    return res.status(400).json({ error: 'reportId 必填' });
  }

  if (!ownsReport(reportId, userId)) {
    return res.status(404).json({ error: '报表不存在' });
  }

  res.json({
    reportId,
    subscriberCount: refreshManager.getSubscriberCount(reportId),
    isPolling: false,
  });
});

router.get('/export/templates', (req: AuthenticatedRequest, res) => {
  res.json({
    templates: [
      { id: 'standard', name: '标准导出', description: '概览 + 4个Tab教师统计 + 科组对比 + 学管业绩 + 漏斗' },
      { id: 'detailed', name: '详细导出', description: '标准导出 + 所有学生明细 + 矩阵数据' },
      { id: 'matrix', name: '矩阵导出', description: '教师×学管、教师×年级、科组×年级 三种矩阵完整导出' },
      { id: 'funnel', name: '漏斗导出', description: '整体漏斗 + 学生状态分布' },
      { id: 'risk', name: '风险导出', description: '风险学生清单（含课消、在读天数、系数等）' },
      { id: 'executive', name: '高管视图', description: '精简版：概览 + 学管业绩 + 多期对比趋势' },
      { id: 'multi-period', name: '多期对比', description: '跨月份/校区的趋势对比（不需要 reportId）' },
    ],
  });
});

// ---------------------------------------------------------------- 课表（金山文档同步，多阶段配置）

/** 手动同步某阶段课表（写 winter_schedule，仅替换该阶段）。body: { stage? } 或 query: stage。 */
router.post(
  '/analytics/winter-schedule/sync',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { stage?: string };
    const stage = (body.stage ?? (req.query.stage as string | undefined)) || undefined;
    const result = await runWinterScheduleSync(req.userId!, stage);
    // 业务失败（kdocs 认证过期/文档读取失败/阶段未配置）返回 200 + status:failed，
    // 让前端读到真实 message；不要用 5xx（全局 sanitize 会抹掉 message，前端只见「请求失败」）。
    return res.json({ ...result, code: result.status });
  }),
);

/** 读取当前用户课表（query.stage 指定阶段，缺省全部）。 */
router.get(
  '/analytics/winter-schedule',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const stage = (req.query.stage as string | undefined) || undefined;
    res.json(getWinterSchedule(req.userId!, stage));
  }),
);

/** 读取阶段配置列表。 */
router.get(
  '/analytics/winter-schedule/config',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json({ configs: redactWinterConfigs(getWinterConfigs(req.userId!), req.userRole === 'admin') });
  }),
);

/** 保存阶段配置（整表替换）。仅管理员可改。 */
router.put(
  '/analytics/winter-schedule/config',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { configs?: WinterStageConfig[] };
    if (!Array.isArray(body.configs))
      return res.status(400).json({ code: 'bad_request', message: '缺少 configs 数组' });
    try {
      const configs = saveWinterConfigs(req.userId!, body.configs);
      res.json({ configs: redactWinterConfigs(configs, req.userRole === 'admin') });
    } catch (error) {
      res.status(400).json({ code: 'bad_request', message: (error as Error).message });
    }
  }),
);

/** 由文档链接解析 file_id（管理员填配置时用）。body: { url }。 */
router.post(
  '/analytics/winter-schedule/resolve-file-id',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { url?: string };
    const url = (body.url ?? '').trim();
    if (!url) return res.status(400).json({ code: 'bad_request', message: '缺少 url' });
    try {
      const fileId = await resolveFileIdFromUrl(url);
      return res.json({ fileId });
    } catch (error) {
      return res.status(400).json({ code: 'bad_request', message: (error as Error).message });
    }
  }),
);

/** 读取文档子表列表并自动识别课表子表（管理员配置时用）。query: fileId。 */
router.get(
  '/analytics/winter-schedule/sheets',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const fileId = String(req.query.fileId ?? '').trim();
    if (!fileId) return res.status(400).json({ code: 'bad_request', message: '缺少 fileId' });
    try {
      const sheets = await fetchSheets(fileId);
      return res.json({ sheets, suggestedSheetId: pickScheduleSheet(sheets) });
    } catch (error) {
      return res.status(400).json({ code: 'bad_request', message: (error as Error).message });
    }
  }),
);

/** 返回全部已配置阶段。 */
router.get(
  '/analytics/winter-schedule/stages',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json({ stages: getWinterStages(req.userId!) });
  }),
);

export default router;
