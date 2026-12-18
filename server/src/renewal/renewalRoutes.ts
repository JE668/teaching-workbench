import { Router, type Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { AuthenticatedRequest } from '../types/index.js';
import { log } from '../utils/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { renewalDb, RENEWAL_UPLOAD_DIR } from './db.js';
import { renewalSources } from './sources.js';
import { getRefundMonthContracts, getRefundTrend } from './refundTrend.js';
import { getActionList } from './actionList.js';
import { getSsoTrace, ssoAccountLogin, ssoAdoptSsoCookie, ssoPollQr, ssoSendCode, ssoStartQr, ssoVerifyCode } from './ssoLogin.js';
import { clearCredential, readCredential, revealPassword, saveCredential } from './ssoCredential.js';
import {
  importRenewalFile,
  listReports,
  deleteReport,
  latestReportId,
  ownsReport,
  replaceActualPerfFromGrid,
} from './renewalService.js';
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
  getWindowList,
  getSubjectRenewal,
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

/**
 * 续费看板路由。
 *
 * 上传只收一份 xlsx（用户在 Excel 里已做好的续费统计表），解析入库后
 * 看板页按 tab / 指标取数出图。
 */
const router = Router();

// 上传是重 I/O：15 分钟窗口内最多 10 次
const renewalUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: '报表上传过于频繁，请稍后再试',
});

const renewalStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, RENEWAL_UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    // multer 1.x 的 originalname 按 latin-1 解码，中文文件名会变 mojibake，统一转回 utf8
    const originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    file.originalname = originalname;
    cb(null, `renewal-${unique}${path.extname(originalname)}`);
  },
});

const renewalUpload = multer({
  storage: renewalStorage,
  limits: { fileSize: 60 * 1024 * 1024 },   // 60MB（汇总表 16 sheet 约 1.5MB，留足余量）
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.xlsx', '.xls'].includes(ext)) cb(null, true);
    else cb(new Error('仅支持 xlsx / xls 格式'));
  },
});

/** 拼出 multer 落地文件的绝对路径：优先用 file.path，否则按目录 + 文件名拼。 */
function fileAbsolutePath(file: Express.Multer.File): string {
  return file.path || path.join(RENEWAL_UPLOAD_DIR, file.filename);
}

/** 上传并解析续费统计表 */
router.post('/upload', renewalUploadLimiter, (req: AuthenticatedRequest, res, next) => {
  renewalUpload.single('file')(req, res, async (err) => {
    const uploadedPath = req.file ? fileAbsolutePath(req.file) : null;
    const cleanup = () => { if (uploadedPath) { try { fs.rmSync(uploadedPath, { force: true }); } catch { /* 忽略清理失败 */ } } };

    try {
      // multer 自身的错误（扩展名不过滤、超过体积上限、磁盘写入失败）统一转 400。
      // 不能交给 errorHandler：那会变成一个 500，用户只能看到「服务器内部错误」。
      if (err) {
        const message = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
          ? '文件超过 60MB 上限'
          : err.message === '仅支持 xlsx / xls 格式' ? err.message : '文件读取失败，请检查文件格式后重试';
        return res.status(400).json({ error: message });
      }
      if (!req.file) return res.status(400).json({ error: '未收到文件（表单字段名应为 file）' });

      const file = req.file;
      // 上传文件入库成功后即删：数据已在库里，磁盘不留副本
      const report = await importRenewalFile(file.path, file.originalname, file.size, req.userId!);
      cleanup();
      const deduplicated = report.deduplicated === true;
      const httpStatus = report.status === 'rejected'
        ? 422
        : report.status === 'failed' ? 400 : deduplicated ? 200 : 201;
      res.status(httpStatus).json({
        report,
        deduplicated,
        ...(report.status === 'rejected'
          ? { error: '导入数据存在阻断性质量问题，请查看错误明细' }
          : report.status === 'failed' ? { error: 'xlsx 解析失败' } : {}),
      });
    } catch (e) {
      cleanup();
      const msg = e instanceof Error ? e.message : String(e);
      log.error({ err: msg }, '续费统计表上传失败');
      res.status(400).json({ error: '解析失败，请确认文件为有效的 xlsx 工作簿后重试' });
    }
  });
});

/** 报表批次列表 */
router.get('/reports', (req: AuthenticatedRequest, res) => {
  res.json({ reports: listReports(req.userId!) });
});

/** 删除一批（整批回滚） */
router.delete('/reports/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: '无效的报表 id' });
    return;
  }
  const ok = deleteReport(id, req.userId!);
  if (!ok) {
    res.status(404).json({ error: '报表不存在' });
    return;
  }
  res.json({ deleted: id });
});

/** 个人业绩统计从网页粘贴入库：整批替换这批的业绩行 */
router.post('/reports/:id/actual-perf/paste', renewalUploadLimiter, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: '无效的报表 id' });
    return;
  }
  const body = req.body as { text?: unknown; grid?: unknown } | undefined;
  let grid: string[][] = [];
  if (Array.isArray(body?.grid)) {
    grid = (body!.grid as unknown[]).map(line => (Array.isArray(line) ? line.map(cell => String(cell ?? '')) : []));
  } else if (typeof body?.text === 'string') {
    grid = body.text.split(/\r?\n/).map(line => line.split('\t'));
  }
  if (grid.length === 0) {
    res.status(400).json({ error: '粘贴内容为空：请从网页表格连表头一起复制' });
    return;
  }
  if (grid.length > 5000) {
    res.status(400).json({ error: '粘贴内容过大（超过 5000 行）：请缩小表格范围后再试' });
    return;
  }
  try {
    const result = replaceActualPerfFromGrid(id, req.userId!, grid);
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : '粘贴解析失败';
    const status = message.startsWith('批次不存在') ? 404 : 400;
    res.status(status).json({ error: message });
  }
});
/** 解析错误明细 */
router.get('/reports/:id/errors', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0 || !ownsReport(id, req.userId!)) {
    return res.status(404).json({ error: '报表不存在' });
  }
  const rows = renewalDb.prepare(`
    SELECT sheet_name, row_number, column_number, field_name,
           error_type, severity, error_message, details_json
    FROM renewal_import_error
    WHERE report_id = ?
    ORDER BY COALESCE(row_number, 0), COALESCE(column_number, 0), id
  `).all(id) as Array<{ severity: 'error' | 'warning'; error_type: string }>;
  const groupMap = new Map<string, { severity: string; errorType: string; count: number }>();
  let errorCount = 0;
  let warningCount = 0;
  for (const row of rows) {
    if (row.severity === 'error') errorCount += 1;
    if (row.severity === 'warning') warningCount += 1;
    const key = `${row.severity}\0${row.error_type}`;
    const group = groupMap.get(key);
    if (group) group.count += 1;
    else groupMap.set(key, { severity: row.severity, errorType: row.error_type, count: 1 });
  }
  const groups = [...groupMap.values()].sort((a, b) => {
    if (a.severity !== b.severity) {
      if (a.severity === 'error') return -1;
      if (b.severity === 'error') return 1;
    }
    return b.count - a.count
      || a.errorType.localeCompare(b.errorType)
      || a.severity.localeCompare(b.severity);
  });
  res.json({
    summary: { total: rows.length, errorCount, warningCount, groups },
    errors: rows,
  });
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
    log.error({ err: err instanceof Error ? err.message : String(err), stack: err instanceof Error ? err.stack : undefined }, '续费学管矩阵读取失败');
    res.status(400).json({ error: '学管矩阵读取失败: ' + (err instanceof Error ? err.message : String(err)) });
  }
});

/** 教师 × 年级 矩阵（仅 mentor tab） */
router.get('/analytics/teacher-grade-matrix', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = Number(req.query.reportId);
  if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
  if (!ownsReport(reportId, req.userId!)) return res.status(404).json({ error: '报表不存在' });
  const matrix = getTeacherGradeMatrix(reportId);
  res.json({ matrix });
}));

/** 科组 × 年级 矩阵（仅 mentor tab） */
router.get('/analytics/group-grade-matrix', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = Number(req.query.reportId);
  if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
  if (!ownsReport(reportId, req.userId!)) return res.status(404).json({ error: '报表不存在' });
  const matrix = getGroupGradeMatrix(reportId);
  res.json({ matrix });
}));

/** 整体续费概览（支持指定 tab，默认 mentor） */
router.get('/analytics/rate-overview', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = Number(req.query.reportId);
  if (!Number.isFinite(reportId)) return res.status(400).json({ error: 'reportId 必填' });
  if (!ownsReport(reportId, req.userId!)) return res.status(404).json({ error: '报表不存在' });
  const tab = String(req.query.tab || 'mentor');
  const overview = getRateOverview(reportId, tab);
  res.json({ overview });
}));

/** 定金券总览（漏斗聚合 + 意向年级分布 + 明细） */
router.get('/analytics/deposit-overview', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ overview: getDepositOverview(reportId) });
}));

/** BI 大板：续生 / 续科 / 现金流 + 预存交叉（统一从学生明细去重口径取数） */
router.get('/analytics/bi', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  const department = typeof req.query.department === 'string' ? req.query.department : undefined;
  // compare = 上一批的同口径数，没有更早的批次时为 null（前端只藏环比条，不报错）
  res.json({
    overview: getBiOverview(reportId, req.userId!, { department }),
    compare: getBiCompare(reportId, req.userId!, { department }),
  });
}));

/**
 * 洞察五块（流失预警 / 退费 / 教师产能 / 目标预测 / 预存账龄）一次取齐。
 * 前端两页共用一份响应，避免同一天看板出现两套口径。
 */
router.get('/analytics/insights', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (reportId === null) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ insights: getInsights(reportId, req.userId!) });
}));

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
router.post('/bi/sync', biSyncLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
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
}));

/**
 * 三源状态：Excel 退场后，页头要能说清这个月的数来自哪、什么时候、缺哪块。
 * 只查库，不触发任何外呼。
 */
router.get('/sources', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const raw = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  if (raw && !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    return res.status(400).json({ error: 'month 需形如 2026-12' });
  }
  res.json(renewalSources(req.userId!, raw || undefined));
}));

router.get('/bi/status', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.userId!;
  const summary = getBiSyncSummary(userId);
  const latest = latestReportId(userId);
  res.json({ ...summary, latestReportId: latest });
}));

/**
 * 保存 BI 会话。入参 cookie 可以是 DevTools 里复制的 Cookie 请求头原文，
 * 也可以是 Playwright 导出的 [{name,value}] 数组。
 */
router.post('/bi/session', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const body = (req.body ?? {}) as { cookie?: unknown; cookies?: unknown; orgId?: unknown };
  const orgId = typeof body.orgId === 'string' && body.orgId.trim() ? body.orgId.trim() : undefined;
  try {
    if (typeof body.cookie === 'string' && body.cookie.trim()) {
      saveSessionFromCookieHeader(body.cookie, orgId);
    } else if (Array.isArray(body.cookies)) {
      saveSessionFromCookieArray(body.cookies as Array<{ name?: string; value?: string }>, orgId);
    } else {
      return res.status(400).json({ error: '请提供 cookie 字符串或 cookies 数组' });
    }
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  const probe = await probeBiSessionSafe();
  res.json({ ok: true, probe, summary: getBiSyncSummary(req.userId!) });
}));

router.delete('/bi/session', asyncHandler(async (req: AuthenticatedRequest, res) => {
  clearSession();
  res.json({ ok: true, summary: getBiSyncSummary(req.userId!) });
}));

// ------------------------------------------------------- Boss 个人业绩实时同步

const bossSyncLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 12,
  message: '业绩同步过于频繁，请稍后再试',
});

/** 手动同步当月实时业绩（写 renewal_live_perf，不碰 Excel 的个人业绩行）。 */
router.post('/boss/sync', bossSyncLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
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
}));

router.get('/boss/status', asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json(getBossSyncSummary(req.userId!));
}));

// ---------------------------------------------------------------- 历史回填

/**
 * 把 BI 的续科/续生、Boss 的合同业绩按月补进库。
 *
 * 同步跑完要好几分钟（每次外呼之间必须停 2.6 秒以上，不然会被内网系统风控），
 * 所以这里只负责启动，进度走 GET /history/status 轮询，别让网关先超时。
 */
router.post('/history/sync', biSyncLimiter, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const body = (req.body ?? {}) as { months?: unknown; count?: unknown; force?: unknown; all?: unknown };
  const months = normalizeMonths(body.months);
  if (body.months !== undefined && months === null) {
    return res.status(400).json({ error: 'months 需是 YYYY-MM 数组，例如 ["2026-09","2026-10"]' });
  }
  const rawCount = Number(body.count);
  const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.min(MAX_HISTORY_MONTHS, Math.floor(rawCount)) : 12;
  const result = startHistorySync(req.userId!, { months, count, all: body.all === true, force: body.force === true });
  return res.status(result.started ? 200 : 409).json(result);
}));

/** 回填进度 + 12 个月的同步矩阵（矩阵读库，进程重启也不丢） */
router.get('/history/status', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const count = Math.min(MAX_HISTORY_MONTHS, Math.max(1, Math.floor(Number(req.query.count)) || 12));
  res.json({
    job: getHistoryJob(),
    months: historyMatrix(req.userId!, count),
    earliest: EARLIEST_STAT_MONTH,
    bossEarliest: BOSS_EARLIEST_STAT_MONTH,
  });
}));

router.post('/boss/session', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const body = (req.body ?? {}) as { cookie?: unknown; cookies?: unknown; orgId?: unknown };
  const orgId = typeof body.orgId === 'string' && body.orgId.trim() ? body.orgId.trim() : undefined;
  try {
    if (typeof body.cookie === 'string' && body.cookie.trim()) {
      saveBossSessionFromCookieHeader(body.cookie, orgId);
    } else if (Array.isArray(body.cookies)) {
      saveBossSessionFromCookieArray(body.cookies as Array<{ name?: string; value?: string }>, orgId);
    } else {
      return res.status(400).json({ error: '请提供 cookie 字符串或 cookies 数组' });
    }
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  const probe = await probeBossSessionSafe();
  res.json({ ok: true, probe, summary: getBossSyncSummary(req.userId!) });
}));

/**
 * SSO 账号登录：一次登录同时换出 BI 与 Boss 会话。
 * 和教学数据提取页面同一套体验——输账号密码，不再让人去 DevTools 复制 Cookie。
 */
/**
 * 账号密码没带全时用保存过的那份：SSO 每次登录都要过二次验证，密码只是第一段，
 * 能省掉的是重输密码这一步——所以「会话过期 → 一键出二维码」靠的就是这里。
 * remember=true 时把这次用的账号密码加密存起来（AES-256-GCM，见 ssoCredential.ts）。
 */
router.post('/sso/login', asyncHandler(async (req: AuthenticatedRequest, res) => {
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
  const result = await ssoAccountLogin(account, password);
  const remember = req.body?.remember !== false;
  const captchaBlocked = !result.ok && !result.needTwoStep;
  if (remember && !captchaBlocked) saveCredential(userId, account, password);
  if (!result.ok && !result.needTwoStep && req.body?.remember !== false) clearCredential(userId);
  res.json({ ...result, diagnostics: getSsoTrace(), summary: getBiSyncSummary(userId), bossSummary: getBossSyncSummary(userId) });
}));

/** 取企业微信二维码（默认的二次验证方式：手机扫一下，不用等短信）。 */
router.post('/sso/qr/start', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
  if (!twoStepId) return res.status(400).json({ error: '缺少二次验证会话' });
  res.json(await ssoStartQr(twoStepId));
}));

/** 轮询扫码结果；确认后一次性把 BI / Boss 会话都换出来。 */
router.post('/sso/qr/poll', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.userId!;
  const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
  if (!twoStepId) return res.status(400).json({ error: '缺少二次验证会话' });
  const poll = await ssoPollQr(twoStepId);
  res.json({
    ...poll,
    diagnostics: poll.state === 'confirmed' ? getSsoTrace() : undefined,
    summary: poll.state === 'confirmed' ? getBiSyncSummary(userId) : undefined,
    bossSummary: poll.state === 'confirmed' ? getBossSyncSummary(userId) : undefined,
  });
}));

/** 保存的账号密码：只回账号与「有没有密码」，密码本身永远不回前端。 */
router.get('/sso/credential', asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json({ credential: readCredential(req.userId!) });
}));

router.put('/sso/credential', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const account = typeof req.body?.account === 'string' ? req.body.account.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!account || !password) return res.status(400).json({ error: '请填写账号和密码' });
  res.json({ credential: saveCredential(req.userId!, account, password) });
}));

router.delete('/sso/credential', asyncHandler(async (req: AuthenticatedRequest, res) => {
  clearCredential(req.userId!);
  res.json({ ok: true });
}));

/** 退路：贴一条 SSO Cookie，同样换出两边会话。 */
router.post('/sso/adopt', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie.trim() : '';
  if (!cookie) return res.status(400).json({ error: '请粘贴 SSO Cookie' });
  const result = await ssoAdoptSsoCookie(cookie);
  res.json({ ...result, summary: getBiSyncSummary(req.userId!), bossSummary: getBossSyncSummary(req.userId!) });
}));

router.post('/sso/2step/send', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
  const method = typeof req.body?.method === 'string' ? req.body.method : 'sms';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone : undefined;
  if (!twoStepId) return res.status(400).json({ error: '缺少二次验证会话' });
  const result = await ssoSendCode(twoStepId, method, phone);
  if (!result.ok && result.retryAfter) {
    const message = result.message || `验证码发送过于频繁，请 ${result.retryAfter} 秒后再试`;
    res.setHeader('Retry-After', String(result.retryAfter));
    return res.status(429).json({ ...result, error: message, message, retryAfter: result.retryAfter });
  }
  res.json(result);
}));

router.post('/sso/2step/verify', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const twoStepId = typeof req.body?.twoStepId === 'string' ? req.body.twoStepId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const method = typeof req.body?.method === 'string' ? req.body.method : 'sms';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone : undefined;
  if (!twoStepId || !code) return res.status(400).json({ error: '请填写验证码' });
  const result = await ssoVerifyCode(twoStepId, code, method, phone);
  res.json({ ...result, diagnostics: getSsoTrace(), summary: getBiSyncSummary(req.userId!), bossSummary: getBossSyncSummary(req.userId!) });
}));

/** 最后一次兑换的现场：出问题时直接看这里，不用翻日志。 */
router.get('/sso/trace', asyncHandler(async (_req: AuthenticatedRequest, res) => {
  res.json({ trace: getSsoTrace() });
}));

router.delete('/boss/session', asyncHandler(async (req: AuthenticatedRequest, res) => {
  clearBossSession();
  res.json({ ok: true, summary: getBossSyncSummary(req.userId!) });
}));

/** 学生级续费金额明细：现金流卡片点开的合同级证据（按 person / product / keyword 过滤） */
router.get('/analytics/perf-detail', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json(getPerfDetail(reportId, {
    person: typeof req.query.person === 'string' ? req.query.person : null,
    product: typeof req.query.product === 'string' ? req.query.product : null,
    keyword: typeof req.query.keyword === 'string' ? req.query.keyword : null,
    department: typeof req.query.department === 'string' ? req.query.department : null,
    userId: req.userId,
  }));
}));


/** 业绩人员归属部门的人工覆盖：BOSS 只回学习中心时，按人事主岗位推断，再允许手改 */
router.put('/analytics/person-departments', asyncHandler(async (req: AuthenticatedRequest, res) => {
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
}));

/** 续生率名单（每生一行，给「谁没续」下钻用） */
router.get('/analytics/rate-students', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ rows: getRateStudents(reportId) });
}));

/** 退费时间趋势：近 N 个月按学管 / 产品拆开，只看实时业绩快照 */
router.get('/analytics/refund-trend', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  const months = Number(req.query.months);
  res.json({ trend: getRefundTrend(reportId, req.userId!, {
    months: Number.isFinite(months) ? months : undefined,
    department: typeof req.query.department === 'string' ? req.query.department : undefined,
  }) });
}));

/** 退费趋势按月下钻：只列当月退过费的合同，合计口径与趋势点一致；person / product 对应点某条序列的圆点 */
router.get('/analytics/refund-trend/contracts', asyncHandler(async (req: AuthenticatedRequest, res) => {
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
}));

/** 今日该催名单：课时见底 + 未支付定金券合成一张清单，券龄按 date 的自然日算 */
router.get('/analytics/action-list', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  const date = typeof req.query.date === 'string' ? req.query.date : undefined;
  res.json(getActionList(reportId, date));
}));

/** 续费全景（计划vs实际 + 续结比 + 待续费窗口 + 课耗） */
router.get('/analytics/panorama', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ overview: getPanoramaOverview(reportId) });
}));

/** 续费窗口明细（学生×科目 剩余课时升序） */
router.get('/analytics/window', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ rows: getWindowList(reportId) });
}));

/** 续科率表格（学生×科目）+ 紫绿染色：紫=该科已续，绿=该科未续但整生已续 */
router.get('/analytics/subject-renewal', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ overview: getSubjectRenewal(reportId) });
}));

/** 业绩对账三档：strict 业绩合计 / explained 预存转化 / pending 待确认 */
router.get('/analytics/recon', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ recon: getRenewalRecon(reportId) });
}));

/**
 * 对账差额逐条核销：标为已解释 / 改回待确认，可附备注。
 * 只写核销记录表，不改业绩与计划金额；返回更新后的完整对账供前端整块替换。
 */
router.put('/analytics/recon/gap-note', asyncHandler(async (req: AuthenticatedRequest, res) => {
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
}));

/**
 * 预存转化面额规则：按「账号 + 统计月」覆盖默认 500 元；faceAmount 传 null 恢复默认。
 * 只改识别规则，不改业绩口径；保存后返回整份对账供前端整块替换。
 */
router.put('/analytics/recon/prepaid-rule', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const body = (req.body ?? {}) as { reportId?: unknown; faceAmount?: unknown };
  const reportId = resolveReportId(body.reportId as any, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  try {
    savePrepaidRule(reportId, body.faceAmount, req.userId!);
    res.json({ recon: getRenewalRecon(reportId) });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || '保存预存转化规则失败' });
  }
}));

/** 计划 vs 实际：续费分配（学管计划）↔ 个人业绩统计（实际签约） */
router.get('/analytics/plan-vs-actual', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) return res.status(404).json({ error: '还没有上传任何续费统计表' });
  res.json({ overview: getPlanVsActual(reportId) });
}));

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
router.put('/analytics/manager-targets', handleManagerTargets('保存学管任务失败', (req, res) => {
  const userId = managerTargetUserId(req);
  const reportId = saveManagerTargets(req.body, userId);
  res.json({ reportId, rows: getManagerPerf(reportId, userId) });
}));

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
  const pageSize = Number.isFinite(rawPageSize) && rawPageSize > 0
    ? Math.min(200, Math.floor(rawPageSize))
    : 50;
  res.json({ reportId, ...getRiskStudentsPage(reportId, page, pageSize) });
});


/** 矩阵单元格学生明细（分页、筛选、排序） */
router.get('/analytics/cell-detail', asyncHandler(async (req: AuthenticatedRequest, res) => {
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

  const result = getCellDetail({ reportId, type: type as any, rowKey, colKey, page, pageSize, sortBy: sortBy as any, sortDir: sortDir as any, statusFilter });
  res.json({ reportId, ...result });
}));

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
router.get('/analytics/multi-period', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.userId!;
  const centerName = req.query.centerName ? String(req.query.centerName) : undefined;
  const limit = Number(req.query.limit) || 12;
  const months = req.query.months ? String(req.query.months).split(',').map(s => s.trim()).filter(Boolean) : undefined;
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
}));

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
async function probeBossSessionSafe(): Promise<{ ok: boolean; records?: number; message?: string }> {
  const session = readBossSession();
  if (!session) return { ok: false, message: '还没有保存 Boss 会话' };
  try {
    const probe = await probeBossSession(session, currentStatMonth());
    return { ok: true, records: probe.records };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}

/** 存完 cookie 立刻探一次，让用户知道「这串 cookie 到底还能不能用」。 */
async function probeBiSessionSafe(): Promise<{ ok: boolean; total?: number; message?: string }> {
  const session = readSession();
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
router.get('/export', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.userId!;
  
  const template = String(req.query.template || 'standard');
  const reportId = Number(req.query.reportId);
  const centerName = req.query.centerName ? String(req.query.centerName) : undefined;
  const months = req.query.months ? String(req.query.months).split(',').map(s => s.trim()).filter(Boolean) : undefined;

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
}));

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
router.post('/refresh/trigger', asyncHandler(async (req: AuthenticatedRequest, res) => {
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
}));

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

export default router;
