import { Router } from 'express';
import multer from 'multer';
import { requireAdmin } from '../middleware/auth.js';
import { AuthenticatedRequest } from '../types/index.js';
import { log } from '../utils/logger.js';
import { latestReportId, ownsReport } from '../renewal/renewalService.js';
import { getBusiness, getBusinessLessons, getOperationsOverview, getOperationsTrend } from './analytics.js';
import { getGrowthAttribution } from './growth.js';
import {
  getSchoolDistribution,
  parseRosterWorkbook,
  saveRoster,
  clearRoster,
  getRosterInfo,
} from './schoolDistribution.js';
import { opsHealth, opsMonths } from './sources.js';
import { getConsumeRows, getPlanBoard, hasPlanSnapshot, runPlanSync } from '../renewal/biPlan.js';
import {
  fetchDimensionDefault,
  fetchDimensionOptions,
  fetchReportRows,
  fetchReportStruct,
  readSession,
  type BiSession,
} from '../renewal/biClient.js';
import { getMetricBoard } from './metrics.js';
import { getTeachingServiceBoard } from './teachingService.js';
import { readRaw, recentMonths, syncMetricReports, type MetricReader } from './metricSync.js';
import { ALL_METRIC_REPORTS } from './metricCatalog.js';
import {
  getChurnDetail,
  getMonthlyBoard,
  MATRIX_COLUMNS,
  type ChurnDetailScope,
  type MatrixColumn,
} from './monthly.js';
import { getMetricDetail } from './metricDetail.js';
import { syncConsumeHistory, syncMonthlyFacts } from './monthlyFacts.js';
import { getDataSyncJob, startDataSync, type DataSyncStepKey } from './dataSync.js';
import {
  getSyncCenterStatus,
  getSyncRun,
  hasActiveSyncRun,
  retrySyncRun,
  rollbackSyncRun,
  startSyncRun,
  SyncCenterError,
  type SyncRunInput,
} from './syncCenter.js';
import { getDataInventory } from './dataInventory.js';
import { getDataReadiness } from './dataReadiness.js';
import { getOperatingIncome, listOperatingIncomeMonths } from './income.js';
import { getCapacityForecast, parseForecastMonth } from './capacityForecast.js';
import { getPersonalAttendance } from './personalAttendance.js';
import { getFulfillmentMap, getFulfillmentMonths } from './fulfillmentMap.js';
import { getDataCoverageMap } from './coverageMap.js';
import { getReconciliationCenter } from './reconciliationCenter.js';
import { getOpsDailyIncome } from './opsDailyIncome.js';
import { forecastCashflow, getOpsCashflow } from './opsCashflow.js';
import { getWeeklyRisk } from './weeklyRisk.js';
import { getManagerLedger } from './managerLedger.js';
import { getBalanceGapBoard } from './balancePlan.js';
import { getOpportunityWindows } from './opportunities.js';
import {
  getTeacherIncomeOverview,
  listTeacherAttrAssignments,
  listTeacherIncomeMonths,
  saveTeacherAttrAssignment,
} from './teacherIncome.js';
import { renewalSources } from '../renewal/sources.js';
import {
  clearTeachingSession,
  readTeachingSession,
  runTeachingSync,
  saveTeachingSessionFromToken,
  TeachingAuthError,
} from './teachingSync.js';

/**
 * 经营看板：课时消耗 + 营业收入。
 *
 * 挂在 /api/operations 下，鉴权与续费看板一致（Bearer + reportId 归属校验）。
 */
const router = Router();

function resolveReportId(raw: unknown, userId: number): number | null {
  let reportId: number | null = null;
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw);
    reportId = Number.isInteger(n) && n > 0 ? n : null;
  } else {
    reportId = latestReportId(userId);
  }
  return reportId && ownsReport(reportId, userId) ? reportId : null;
}

/** 多期趋势：按统计月汇总该账号下所有批次（不需要 reportId） */
router.get('/trend', (req: AuthenticatedRequest, res) => {
  try {
    res.json(getOperationsTrend(req.userId!));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '经营趋势读取失败');
    res.status(500).json({ error: '经营趋势读取失败，请稍后重试' });
  }
});

/** 增长归因：本月业绩按部门 / 产品线 / 学管 / 校区拆解，带环比与近 12 月趋势。 */
router.get('/growth', (req: AuthenticatedRequest, res) => {
  const raw = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  if (raw && !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    res.status(400).json({ error: '月份格式应为 YYYY-MM' });
    return;
  }
  try {
    res.json(getGrowthAttribution(req.userId!, raw || undefined));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '增长归因读取失败');
    res.status(500).json({ error: '增长归因读取失败，请稍后重试' });
  }
});

/** 现金流趋势与未来 3 个月外推：只读已落库的月级实际值，目标与预测分开展示。 */
router.get('/cashflow', (req: AuthenticatedRequest, res) => {
  try {
    const cashflow = getOpsCashflow(req.userId!);
    res.json({ ...cashflow, forecast: forecastCashflow(cashflow.rows) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '现金流趋势读取失败');
    res.status(500).json({ error: '现金流趋势读取失败，请稍后重试' });
  }
});

/** 财务确认营业收入：直接读 BI 月度收入报表，和合同业绩/现金流分开。 */
router.get('/income', (req: AuthenticatedRequest, res) => {
  const raw = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  if (raw && !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    res.status(400).json({ error: '月份格式应为 YYYY-MM' });
    return;
  }
  try {
    const months = listOperatingIncomeMonths(req.userId!);
    const month = raw || months[0];
    if (!month) {
      res.status(404).json({ error: '尚未同步营业收入（财务月度），请先同步 BI 经营指标' });
      return;
    }
    const income = getOperatingIncome(month, req.userId!);
    if (!income) {
      res.status(404).json({ error: month + ' 没有财务营业收入数据' });
      return;
    }
    // 日收入是财务口径，月现金流是另一张 BI 报表；独立读取，均不拿营业收入替代。
    res.json({ income, daily: getOpsDailyIncome(month, req.userId!), cashflow: getOpsCashflow(req.userId!) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '营业收入读取失败');
    res.status(500).json({ error: '营业收入读取失败，请稍后重试' });
  }
});

router.get('/capacity-forecast', (req: AuthenticatedRequest, res) => {
  const month = parseForecastMonth(req.query.month);
  if (month === undefined) {
    res.status(400).json({ error: 'month 格式应为 YYYY-MM' });
    return;
  }
  const asOf =
    typeof req.query.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.asOf) ? req.query.asOf : undefined;
  res.json({ forecast: getCapacityForecast(req.userId!, month, { asOf }) });
});

/** 个性化逐节考勤进度：最近一个完整月度快照的逐日计划 / 已确认 / 已扣费与当前周汇总。 */
router.get('/personal-attendance', (req: AuthenticatedRequest, res) => {
  const month = parseForecastMonth(req.query.month);
  if (month === undefined) {
    res.status(400).json({ error: 'month 格式应为 YYYY-MM' });
    return;
  }
  const asOf =
    typeof req.query.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.asOf) ? req.query.asOf : undefined;
  res.json({ attendance: getPersonalAttendance(req.userId!, month, { asOf }) });
});

/** 教师营收：同一张实时报表的月汇总/单日明细；与财务小计分开呈现。 */
router.get('/teacher-income', (req: AuthenticatedRequest, res) => {
  const rawMonth = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
  if (rawMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
    res.status(400).json({ error: '月份格式应为 YYYY-MM' });
    return;
  }
  if (date && !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)) {
    res.status(400).json({ error: '日期格式应为 YYYY-MM-DD' });
    return;
  }
  try {
    const month = rawMonth || listTeacherIncomeMonths(req.userId!)[0];
    if (!month) {
      res.status(404).json({ error: '尚未同步教师营收，请先同步 BI 经营指标' });
      return;
    }
    if (date && date.slice(0, 7) !== month) {
      res.status(400).json({ error: '所选日期不属于这个月份' });
      return;
    }
    const overview = getTeacherIncomeOverview(month, date || null, req.userId!);
    if (!overview) {
      res.status(404).json({ error: date ? date + ' 没有教师营收数据' : month + ' 没有教师营收数据' });
      return;
    }
    res.json({ overview });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '教师营收读取失败');
    res.status(500).json({ error: '教师营收读取失败，请稍后重试' });
  }
});

/** 老师业务属性：人工指定部门 / 科组，不改 BI 原始营收数据。 */
router.get('/teacher-income/attributes', (req: AuthenticatedRequest, res) => {
  try {
    res.json({ assignments: [...listTeacherAttrAssignments(req.userId!).values()] });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '读取老师属性失败');
    res.status(500).json({ error: '读取老师属性失败，请稍后重试' });
  }
});

router.put('/teacher-income/attributes/:teacherId', (req: AuthenticatedRequest, res) => {
  try {
    const teacherId = String(req.params.teacherId ?? '').trim();
    if (!teacherId) {
      res.status(400).json({ error: '缺少教师编号' });
      return;
    }
    const body = (req.body ?? {}) as { department?: unknown; subjectGroup?: unknown };
    if (body.department !== undefined && typeof body.department !== 'string') {
      res.status(400).json({ error: '部门格式不正确' });
      return;
    }
    if (body.subjectGroup !== undefined && typeof body.subjectGroup !== 'string') {
      res.status(400).json({ error: '科组格式不正确' });
      return;
    }
    const assignment = saveTeacherAttrAssignment(
      teacherId,
      { department: body.department, subjectGroup: body.subjectGroup },
      req.userId!,
    );
    res.json({ assignment });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/需为|不能超过|缺少教师编号/.test(message)) {
      res.status(400).json({ error: message });
      return;
    }
    log.error({ err: message }, '保存老师属性失败');
    res.status(500).json({ error: '保存老师属性失败，请稍后重试' });
  }
});

router.delete('/teacher-income/attributes/:teacherId', (req: AuthenticatedRequest, res) => {
  try {
    const teacherId = String(req.params.teacherId ?? '').trim();
    if (!teacherId) {
      res.status(400).json({ error: '缺少教师编号' });
      return;
    }
    saveTeacherAttrAssignment(teacherId, {}, req.userId!);
    res.json({ assignment: null, teacherId });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '清除老师属性失败');
    res.status(500).json({ error: '清除老师属性失败，请稍后重试' });
  }
});

/** 经营窗口提醒：只读本地库，汇总周均无排课、12h 续科、3S 待补、月底停复课四个节点。 */
router.get('/opportunity-windows', (req: AuthenticatedRequest, res) => {
  try {
    res.json({ board: getOpportunityWindows(req.userId!) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '经营窗口提醒读取失败');
    res.status(500).json({ error: '经营窗口提醒读取失败，请稍后重试' });
  }
});

/** 学管综合台账：本地快照三层汇总，可传 reportId 指定已归属且含在册/余额快照的批次，不传取最新。 */
router.get('/manager-ledger', (req: AuthenticatedRequest, res) => {
  const raw = typeof req.query.reportId === 'string' ? req.query.reportId.trim() : '';
  let requested: number | null = null;
  if (raw) {
    requested = Number(raw);
    if (!Number.isInteger(requested) || requested <= 0) {
      res.status(400).json({ error: 'reportId 必须是正整数' });
      return;
    }
  }
  try {
    res.json({ ledger: getManagerLedger(req.userId!, requested) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '学管综合台账读取失败');
    res.status(500).json({ error: '学管综合台账读取失败，请稍后重试' });
  }
});

/** 余额排课缺口：取学管台账同一批次余额，对照同一批次本周、下周排课快照。 */
router.get('/balance-plan', (req: AuthenticatedRequest, res) => {
  const raw = typeof req.query.reportId === 'string' ? req.query.reportId.trim() : '';
  let requested: number | null = null;
  if (raw) {
    requested = Number(raw);
    if (!Number.isInteger(requested) || requested <= 0) {
      res.status(400).json({ error: 'reportId 必须是正整数' });
      return;
    }
  }
  try {
    res.json({ board: getBalanceGapBoard(req.userId!, requested) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '余额排课缺口读取失败');
    res.status(500).json({ error: '余额排课缺口读取失败，请稍后重试' });
  }
});

router.get('/weekly-risk', (req: AuthenticatedRequest, res) => {
  try {
    const anchor =
      typeof req.query.anchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.anchor)
        ? req.query.anchor
        : undefined;
    res.json({ risk: getWeeklyRisk(anchor, req.userId!) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '周均无排课名单读取失败');
    res.status(500).json({ error: '周均无排课名单读取失败，请稍后重试' });
  }
});

router.get('/overview', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    res.json({ reportId, overview: getOperationsOverview(reportId) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '经营看板读取失败');
    res.status(500).json({ error: '经营看板读取失败，请稍后重试' });
  }
});

/**
 * 数据来源体检：这批数据到底有哪些表、多少行、覆盖哪几个月。
 *
 * 页面上「12 月没有选项 / 合计 0 课时」时先看这里——
 * 它直接说清是 Excel 没结算到、还是 BI 没同步过、还是流水缺月份。
 */
router.get('/sources', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    res.json({ reportId, months: opsMonths(reportId), ...opsHealth(reportId) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '数据来源体检读取失败');
    res.status(500).json({ error: '数据来源体检读取失败，请稍后重试' });
  }
});

/** 经营总览：本月产品拆分（1对1 / 1对多 / 合计）、营收、科次、流失、排课断档预警 */
router.get('/business', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    const month = typeof req.query.month === 'string' ? req.query.month : null;
    res.json({ reportId, business: getBusiness(reportId, month) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '经营总览读取失败');
    res.status(500).json({ error: '经营总览读取失败，请稍后重试' });
  }
});

/** 明细下钻：某月某产品的逐节课次，前端表格与 CSV 导出共用 */
router.get('/business/lessons', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  if (!/^\d{4}-\d{2}$/.test(month)) {
    res.status(400).json({ error: 'month 需要 YYYY-MM 格式' });
    return;
  }
  try {
    const product = typeof req.query.product === 'string' ? req.query.product : null;
    const rows = getBusinessLessons(reportId, month, product);
    res.json({ reportId, month, product, rows });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '课次明细读取失败');
    res.status(500).json({ error: '课次明细读取失败，请稍后重试' });
  }
});

/**
 * 排课实时板：本周排课、上周排了本周没排、结课预警。
 *
 * 数据来源是 BI 的「排课数据总览(实时)」，跟课次表（Excel 只到已发生）不是一回事。
 * 没同步过排课时返回 hasSnapshot=false，前端提示去点同步，而不是显示「0 人 0 课时」。
 */
router.get('/plan', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    const anchor =
      typeof req.query.anchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.anchor)
        ? req.query.anchor
        : undefined;
    res.json({
      reportId,
      hasSnapshot: hasPlanSnapshot(reportId),
      plan: getPlanBoard(reportId, anchor),
    });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '排课板读取失败');
    res.status(500).json({ error: '排课板读取失败，请稍后重试' });
  }
});

/**
 * 本月已辅导明细：按老师 / 学管 / 科目下钻，表格与 CSV 共用。
 *
 * group=all 时给整月（超过 3000 行截断并回 truncated），否则按该组 key 过滤。
 * 粒度是 BI 原始行（学生×科目×老师），同科换老师会出两行。
 */
router.get('/plan/consume', (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId(req.query.reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  const rawGroup = typeof req.query.group === 'string' ? req.query.group.trim() : 'all';
  const group = rawGroup === 'teacher' || rawGroup === 'manager' || rawGroup === 'subject' ? rawGroup : 'all';
  const key = typeof req.query.key === 'string' ? req.query.key : undefined;
  if (group !== 'all' && !key) {
    res.status(400).json({ error: 'group 不是 all 时必须给 key' });
    return;
  }
  try {
    const { rows, truncated } = getConsumeRows(reportId, { group, key });
    res.json({ reportId, group, key: key ?? null, truncated, rows });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '本月辅导明细读取失败');
    res.status(500).json({ error: '本月辅导明细读取失败，请稍后重试' });
  }
});

/** 手动拉一次 BI 排课（三周整窗覆盖）。BI 401 返 409，避免前端全局拦截器把工作台登录态清掉。 */
router.post('/plan/sync', async (req: AuthenticatedRequest, res) => {
  const reportId = resolveReportId((req.body ?? {}).reportId, req.userId!);
  if (!reportId) {
    res.status(404).json({ error: '还没有上传任何续费统计表' });
    return;
  }
  try {
    const anchor = typeof (req.body ?? {}).anchor === 'string' ? (req.body as { anchor: string }).anchor : undefined;
    const result = await runPlanSync(reportId, { anchor, userId: req.userId! });
    if (result.status === 'succeeded') {
      res.json({ ...result, hasSnapshot: true });
      return;
    }
    res.status(result.status === 'auth_expired' ? 409 : 502).json({ ...result, code: result.status });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '排课同步失败');
    res.status(502).json({ error: '排课同步失败，请稍后重试' });
  }
});

/**
 * 教学服务 3S：学科运营 / 服务过程 / 学业成果。
 *
 * 读的是本地指标事实表（renewal_metric_fact），BI 会话过期不影响看板，
 * 只影响下一次「同步」。月份轴来自事实表本身，所以只列真有数的月。
 */
router.get('/metrics', (req: AuthenticatedRequest, res) => {
  try {
    const month =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month.trim())
        ? req.query.month.trim()
        : null;
    res.json({ board: getMetricBoard(req.userId!, month) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '3S 指标读取失败');
    res.status(500).json({ error: '3S 指标读取失败，请稍后重试' });
  }
});

/**
 * 3S 下半屏：按科组拆四块完成率，再列未完成明细。
 * 指标卡只看汇总，想知道「哪个科组、哪个学生还欠着」必须回到原始行。
 */
router.get('/teaching-service', (req: AuthenticatedRequest, res) => {
  try {
    const raw = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const month = /^\d{4}-\d{2}$/.test(raw) ? raw : null;
    res.json({ board: getTeachingServiceBoard(month, req.userId!) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '3S 科组明细读取失败');
    res.status(500).json({ error: '3S 科组明细读取失败，请稍后重试' });
  }
});

/**
 * 原始行：某张 BI 报表某个月 BI 原样返回的行（不是本地算过的）。
 *
 * 指标卡片点「原始行」走这里。不传 month 就取最新一个月。
 */
router.get('/metrics/raw', (req: AuthenticatedRequest, res) => {
  try {
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const known = ALL_METRIC_REPORTS.find((def) => def.code === code);
    if (!known) {
      res.status(400).json({ error: '不认识的报表 code：看 metricCatalog.ts 里的清单' });
      return;
    }
    const month =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month.trim())
        ? req.query.month.trim()
        : null;
    const raw = readRaw(code, month, req.userId!);
    if (!raw) {
      res.status(404).json({
        error: '这张报表还没有落过原始行：先在 3S 页点一次「同步」，或者它这次的月份不在抓取范围内',
      });
      return;
    }
    res.json({ code, title: known.title, ...raw });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '原始行读取失败');
    res.status(500).json({ error: '原始行读取失败，请稍后重试' });
  }
});

function biReader(session: BiSession): MetricReader {
  return {
    orgId: session.orgId,
    struct: (code) => fetchReportStruct(session, code),
    rows: (code, select) => fetchReportRows(session, code, select),
    defaultPeriod: (tableId) => fetchDimensionDefault(session, tableId),
    dimensions: (tableId) => fetchDimensionOptions(session, tableId),
  };
}

/**
 * 同步 3S 指标：默认 6 个月 × 7 张 BI 报表。
 *
 * 单张报表失败不影响其它报表，结果逐张返回，页面按报表显示状态与报错原文。
 * BI 会话过期整体返 409，前端给重新授权入口（与排课同步一致）。
 */
router.post('/metrics/sync', async (req: AuthenticatedRequest, res) => {
  const session = readSession(req.userId!);
  if (!session) {
    res
      .status(409)
      .json({ error: 'BI 会话已过期：在 BI 页面重新登录后，把 Cookie 重新保存一次', code: 'auth_expired' });
    return;
  }
  const body = (req.body ?? {}) as { months?: unknown; codes?: unknown; monthCount?: unknown; reportId?: unknown };
  const known = new Set(ALL_METRIC_REPORTS.map((def) => def.code));
  const codes = Array.isArray(body.codes)
    ? body.codes.filter((code): code is string => typeof code === 'string' && known.has(code))
    : [];
  const monthCount =
    typeof body.monthCount === 'number' && body.monthCount > 0 && body.monthCount <= 24
      ? Math.floor(body.monthCount)
      : 6;
  const months = Array.isArray(body.months)
    ? body.months.filter((month): month is string => typeof month === 'string' && /^\d{4}-\d{2}$/.test(month))
    : recentMonths(monthCount);
  // 批次只用来记归属；账号下一份批次都没有时也允许同步（事实按「本实例」归属）
  const reportId = resolveReportId(body.reportId, req.userId!);
  try {
    const results = await syncMetricReports(codes, biReader(session), { months, reportId, ownerId: req.userId! });
    const allAuth = results.length > 0 && results.every((item) => item.status === 'auth_expired');
    res.status(allAuth ? 409 : 200).json({
      months,
      code: allAuth ? 'auth_expired' : undefined,
      error: allAuth ? 'BI 会话已过期：在 BI 页面重新登录后，把 Cookie 重新保存一次' : undefined,
      results,
      board: getMetricBoard(req.userId!, months[0] ?? null),
    });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '3S 指标同步失败');
    res.status(502).json({ error: '3S 指标同步失败，请稍后重试' });
  }
});

/**
 * 月度经营矩阵：9 个指标 × 4 列（数学组 / 文科组 / 理综组 / 校区）。
 *
 * 全部读本地库（renewal_metric_fact + 科目状态快照），BI 会话过期不影响查看，
 * 只影响下一次同步。没有的格子显式返 stale，页面画「待同步」而不是 0 ——
 * 0 和「没拿到」在经营口径上是两件事。
 */
router.get('/monthly', (req: AuthenticatedRequest, res) => {
  try {
    const raw = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const month = /^\d{4}-\d{2}$/.test(raw) ? raw : null;
    res.json({ board: getMonthlyBoard(month, req.userId!) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '月度矩阵读取失败');
    res.status(500).json({ error: '月度矩阵读取失败，请稍后重试' });
  }
});

/** 经营指标下钻：3S 返回逐条教学原始记录，流失率返回事件；BI 仅汇总的指标返回对应已落库事实并说明粒度。 */
router.get('/monthly/detail', (req: AuthenticatedRequest, res) => {
  const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  const row = typeof req.query.row === 'string' ? req.query.row.trim() : '';
  const column = typeof req.query.column === 'string' ? req.query.column.trim() : '';
  if (
    !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) ||
    !(MATRIX_COLUMNS as readonly string[]).includes(column) ||
    !row ||
    row.length > 64
  ) {
    res.status(400).json({ error: '要 month=YYYY-MM、合法的 row 和 column=' + MATRIX_COLUMNS.join('|') });
    return;
  }
  try {
    const detail = getMetricDetail(month, row, column as MatrixColumn, req.userId!);
    if (!detail) {
      res.status(404).json({ error: '这个指标没有可下钻的明细或来源' });
      return;
    }
    res.json({ detail });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '经营指标明细读取失败');
    res.status(500).json({ error: '经营指标明细读取失败，请稍后重试' });
  }
});

/** 流失明细：结课 / 新增停课 / 停课激活（all = 三类合并），可按科组或校区筛选，每类最多 500 行。 */
router.get('/monthly/churn', (req: AuthenticatedRequest, res) => {
  try {
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
    const rawGroup = typeof req.query.group === 'string' ? req.query.group.trim() : '';
    if (!/^\d{4}-\d{2}$/.test(month) || !['finish', 'stop', 'active', 'all'].includes(key)) {
      res.status(400).json({ error: '要 month=YYYY-MM 与 key=finish|stop|active|all' });
      return;
    }
    if (rawGroup && !(MATRIX_COLUMNS as readonly string[]).includes(rawGroup)) {
      res.status(400).json({ error: 'group 只能是 ' + MATRIX_COLUMNS.join('|') });
      return;
    }
    const group = (rawGroup || '校区') as MatrixColumn;
    res.json(getChurnDetail(month, key as ChurnDetailScope, group, req.userId!));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '流失明细读取失败');
    res.status(500).json({ error: '流失明细读取失败，请稍后重试' });
  }
});

/**
 * 月度矩阵同步：一次请求把 N 个月的 BI 报表拉齐，外加科目状态月快照。
 *
 * 快照要按月各打一次 BI（dt 传该月最后一天），所以月份越多越慢；
 * 默认 3 个月，前端「拉今年」才传 12。单张报表失败不影响其它报表。
 */
router.post('/monthly/sync', async (req: AuthenticatedRequest, res) => {
  const session = readSession(req.userId!);
  if (!session) {
    res
      .status(409)
      .json({ error: 'BI 会话已过期：在 BI 页面重新登录后，把 Cookie 重新保存一次', code: 'auth_expired' });
    return;
  }
  const body = (req.body ?? {}) as { months?: unknown; monthCount?: unknown; withSnapshots?: unknown };
  const monthCount =
    typeof body.monthCount === 'number' && body.monthCount > 0 && body.monthCount <= 36
      ? Math.floor(body.monthCount)
      : 3;
  const months = Array.isArray(body.months)
    ? body.months.filter((month): month is string => typeof month === 'string' && /^\d{4}-\d{2}$/.test(month))
    : recentMonths(monthCount);
  if (months.length === 0) {
    res.status(400).json({ error: '没有可同步的月份' });
    return;
  }
  try {
    const result = await syncMonthlyFacts(session, months, {
      withSnapshots: body.withSnapshots !== false,
      ownerId: req.userId!,
    });
    // 课时消耗按月回填：单独 try，缺这个月不影响指标矩阵那部分已经拉到的数
    let consume: Awaited<ReturnType<typeof syncConsumeHistory>> = [];
    try {
      consume = await syncConsumeHistory(session, months, req.userId!);
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, '课时消耗回填失败');
    }
    res.json({ ...result, consume, board: getMonthlyBoard(months[months.length - 1], req.userId!) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ err: message }, '月度矩阵同步失败');
    if (/会话|登录|401|403/.test(message)) {
      res
        .status(409)
        .json({ error: 'BI 会话已过期：在 BI 页面重新登录后，把 Cookie 重新保存一次', code: 'auth_expired' });
      return;
    }
    res.status(502).json({ error: '月度矩阵同步失败：' + message });
  }
});

/**
 * 教学平台会话：一 token 反复用，页面只显示「哪天的」，不回显 token 本身。
 *
 * 为什么不复用 /api/teaching-data 那套登录：它要账号密码 + 短信验证码，
 * 而 access-token 在已登录的浏览器里现成就有，粘贴一次即可，过期重贴。
 */
router.get('/teaching/session', (req: AuthenticatedRequest, res) => {
  const session = readTeachingSession(req.userId!);
  res.json({ saved: !!session, savedAt: session?.savedAt ?? null });
});

router.post('/teaching/session', (req: AuthenticatedRequest, res) => {
  const token =
    typeof (req.body as { token?: unknown })?.token === 'string' ? String((req.body as { token: string }).token) : '';
  try {
    const session = saveTeachingSessionFromToken(token, req.userId!);
    res.json({ saved: true, savedAt: session.savedAt });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '没法保存 access-token' });
  }
});

router.delete('/teaching/session', (req: AuthenticatedRequest, res) => {
  clearTeachingSession(req.userId!);
  res.json({ saved: false, savedAt: null });
});

/**
 * 3S 同步：一个月四块（课堂反馈 / 个辅方案 / 阶段评估 / 课前备课）。
 *
 * 一次 4 个模型的全部页，2026-12 实测每块 1–6 页（pageSize 200），整轮十几秒；
 * 单块失败不影响其它块，失败原因写进 renewal_metric_sync 再回给页面。
 */
router.post('/teaching/sync', async (req: AuthenticatedRequest, res) => {
  const body = (req.body ?? {}) as { month?: unknown; token?: unknown };
  const month =
    typeof body.month === 'string' && /^\d{4}-\d{2}$/.test(body.month.trim())
      ? body.month.trim()
      : new Date().toISOString().slice(0, 7);
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  try {
    const result = await runTeachingSync(month, token, req.userId!);
    res.json({ ...result, board: getMonthlyBoard(month, req.userId!) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ err: message, month }, '教学平台 3S 同步失败');
    if (err instanceof TeachingAuthError) {
      res.status(409).json({ error: message, code: 'auth_expired' });
      return;
    }
    res.status(502).json({ error: '3S 同步失败：' + message });
  }
});

/** 数据覆盖地图：按月/周/日展开本地记录，只有读库，不自动重置或补数。 */
router.get('/coverage-map', (req: AuthenticatedRequest, res) => {
  try {
    res.json(getDataCoverageMap(req.userId!));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '数据覆盖地图读取失败');
    res.status(500).json({ error: '数据覆盖地图读取失败，请稍后重试' });
  }
});

/** 口径对账自动检查：只读本地落库数据，不补齐、不改写、不推断差异成因。 */
router.get('/reconciliation-center', (req: AuthenticatedRequest, res) => {
  const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    res.status(400).json({ error: 'month 须为 YYYY-MM 格式' });
    return;
  }
  try {
    res.json(getReconciliationCenter(req.userId!, month || null));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '口径对账读取失败');
    res.status(500).json({ error: '口径对账读取失败，请稍后重试' });
  }
});

/** 排课—考勤—扣费履约地图：只读当前账号最新逐节考勤快照，不触发同步。 */
router.get('/fulfillment-map', (req: AuthenticatedRequest, res) => {
  const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  const asOf = typeof req.query.asOf === 'string' ? req.query.asOf.trim() : '';
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    res.status(400).json({ error: 'month 须为 YYYY-MM 格式' });
    return;
  }
  if (
    asOf &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
      Number.isNaN(Date.parse(asOf + 'T00:00:00Z')) ||
      new Date(asOf + 'T00:00:00Z').toISOString().slice(0, 10) !== asOf)
  ) {
    res.status(400).json({ error: 'asOf 须为有效的 YYYY-MM-DD 日期' });
    return;
  }
  try {
    res.json({
      map: getFulfillmentMap(req.userId!, month, { asOf: asOf || undefined, now: new Date() }),
      months: getFulfillmentMonths(req.userId!),
    });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '履约地图读取失败');
    res.status(500).json({ error: '履约地图读取失败，请稍后重试' });
  }
});

/**
 * 数据接入中心：登录成功后由页面调一次，把五块数按依赖顺序补齐。
 * 202 表示已在后台跑；200 + started=false 表示沿用正在跑的任务，不排队。
 */
router.post('/data/sync', (req: AuthenticatedRequest, res) => {
  const body = (req.body ?? {}) as { month?: unknown; months?: unknown; steps?: unknown; reason?: unknown };
  const month =
    typeof body.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(body.month.trim()) ? body.month.trim() : undefined;
  const months = typeof body.months === 'number' && Number.isFinite(body.months) ? body.months : undefined;
  const allowed: DataSyncStepKey[] = ['bi', 'boss', 'metrics', 'teaching', 'monthly', 'plan'];
  const steps = Array.isArray(body.steps)
    ? allowed.filter((key) => (body.steps as unknown[]).includes(key))
    : undefined;
  if (Array.isArray(body.steps) && steps!.length === 0) {
    res.status(400).json({ error: 'steps 至少要包含一项：bi、boss、teaching、monthly、plan' });
    return;
  }
  if (hasActiveSyncRun()) {
    res.status(409).json({ error: '统一同步中心有任务正在运行，等它结束或在同步中心继续它' });
    return;
  }
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined;
  const result = startDataSync(req.userId!, { month, months, steps, reason });
  res.status(result.started ? 202 : 200).json(result);
});

/** 同步任务进度 + 本地库现状 + 三源状态；数据接入页轮询这个接口。 */
router.get('/data/status', (req: AuthenticatedRequest, res) => {
  const month = typeof req.query.month === 'string' ? req.query.month : undefined;
  let sources = null;
  try {
    sources = renewalSources(req.userId!, month);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '数据接入：三源状态读取失败');
  }
  let syncCenter = null;
  try {
    syncCenter = getSyncCenterStatus(5, req.userId!);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '数据接入：同步中心状态读取失败');
  }
  res.json({
    job: getDataSyncJob(req.userId!),
    inventory: getDataInventory(Date.now(), req.userId!),
    readiness: getDataReadiness(
      month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : new Date().toISOString().slice(0, 7),
      req.userId!,
    ),
    sources,
    syncCenter,
    generatedAt: new Date().toISOString(),
  });
});

/** 统一同步中心：任务与断点持久化到库里，轮询此接口看每个类别 × 周期的独立结果。 */
router.get('/sync-center/status', (req: AuthenticatedRequest, res) => {
  try {
    const raw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 5;
    const limit = Number.isFinite(raw) ? raw : 5;
    res.json(getSyncCenterStatus(limit, req.userId!));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '同步中心状态读取失败');
    res.status(500).json({ error: '同步中心状态读取失败，请稍后重试' });
  }
});

router.get('/sync-center/runs/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: '任务 ID 不合法' });
    return;
  }
  const run = getSyncRun(id, req.userId!);
  if (!run) {
    res.status(404).json({ error: '同步任务不存在' });
    return;
  }
  res.json({ run });
});

/** 新建一次增量 / 历史回填 / 实时快照刷新，立即返回 run，前端轮询 status。 */
router.post('/sync-center/runs', (req: AuthenticatedRequest, res) => {
  const legacy = getDataSyncJob(req.userId!);
  if (legacy && legacy.status === 'running') {
    res.status(409).json({ error: '旧版全量同步正在运行，等它结束后再启动新的同步任务' });
    return;
  }
  try {
    const body = (req.body ?? {}) as SyncRunInput;
    const run = startSyncRun(req.userId!, body);
    res.status(202).json({ run });
  } catch (err) {
    if (err instanceof SyncCenterError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    log.error({ err: err instanceof Error ? err.message : String(err) }, '启动同步中心任务失败');
    res.status(500).json({ error: '启动同步任务失败，请稍后重试' });
  }
});

/** 继续被中断的任务 / 只重试失败与跳过的项，已完成项不重跑。 */
router.post('/sync-center/runs/:id/retry', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: '任务 ID 不合法' });
    return;
  }
  const legacy = getDataSyncJob(req.userId!);
  if (legacy && legacy.status === 'running') {
    res.status(409).json({ error: '旧版全量同步正在运行，等它结束后再重试' });
    return;
  }
  try {
    const body = (req.body ?? {}) as { includeSkipped?: boolean };
    const run = retrySyncRun(req.userId!, id, { includeSkipped: body.includeSkipped !== false });
    res.status(202).json({ run });
  } catch (err) {
    if (err instanceof SyncCenterError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    log.error({ err: err instanceof Error ? err.message : String(err) }, '重试同步任务失败');
    res.status(500).json({ error: '重试同步任务失败，请稍后重试' });
  }
});

/** 回滚一次已完成的「全量重拉并覆盖」：把各分区恢复为覆盖前备份。 */
router.post('/sync-center/runs/:id/rollback', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: '任务 ID 不合法' });
    return;
  }
  try {
    const run = rollbackSyncRun(req.userId!, id);
    res.json({ run });
  } catch (err) {
    if (err instanceof SyncCenterError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    log.error({ err: err instanceof Error ? err.message : String(err) }, '回滚覆盖任务失败');
    res.status(500).json({ error: '回滚失败，备份仍保留，可稍后重试' });
  }
});

/**
 * 在读学校分布看板：BI 在册学生 × 学校 / 年级 / 学段 / 产品 / 学管，
 * 叠加用户上传的「学校在校生人数」Excel 作为渗透率分母，并带 BOSS 业绩（按姓名匹配）。
 */
router.get('/school-distribution', (req: AuthenticatedRequest, res) => {
  const raw = typeof req.query.reportId === 'string' ? Number(req.query.reportId) : undefined;
  const reportId = raw && Number.isInteger(raw) && raw > 0 ? raw : undefined;
  const productRaw = typeof req.query.product === 'string' ? req.query.product : '';
  const product = productRaw === 'personalized' || productRaw === 'class' || productRaw === 'both' ? productRaw : 'all';
  try {
    res.json(getSchoolDistribution(req.userId!, reportId, product));
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '在读学校分布读取失败');
    res.status(500).json({ error: '在读学校分布读取失败，请稍后重试' });
  }
});

const rosterUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

/** 上传在校生人数 Excel（管理员）。整表替换该账号当前生效的名单。 */
router.post('/school-distribution/roster', requireAdmin, (req, res) => {
  rosterUpload.single('file')(req, res, async (err) => {
    try {
      if (err) {
        res.status(400).json({ error: '文件读取失败', message: err.message });
        return;
      }
      const file = (req as AuthenticatedRequest & { file?: { buffer: Buffer; originalname: string } }).file;
      if (!file) {
        res.status(400).json({ error: '请上传 Excel 文件' });
        return;
      }
      const fixedName = safeRosterFilename(file.originalname);
      if (!/\.xlsx$/i.test(fixedName)) {
        res.status(400).json({ error: '仅支持 .xlsx 格式' });
        return;
      }
      const cells = await parseRosterWorkbook(new Uint8Array(file.buffer));
      if (cells.length === 0) {
        res.status(400).json({ error: 'Excel 里没有解析到学校数据（第 4 行起 A 列为学校名，B..M 为十二个年级）' });
        return;
      }
      const userId = (req as AuthenticatedRequest).userId!;
      const count = saveRoster(userId, cells, fixedName);
      res.json({ ok: true, schools: count, file: fixedName, info: getRosterInfo(userId) });
    } catch (e) {
      log.error({ err: e instanceof Error ? e.message : String(e) }, '在校生人数 Excel 解析失败');
      res.status(400).json({ error: e instanceof Error ? e.message : 'Excel 解析失败' });
    }
  });
});

/** 清空已上传的在校生人数名单。 */
router.delete('/school-distribution/roster', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    clearRoster(req.userId!);
    res.json({ ok: true, info: getRosterInfo(req.userId!) });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '清空在校生人数失败');
    res.status(500).json({ error: '清空失败，请稍后重试' });
  }
});

function safeRosterFilename(raw: string): string {
  try {
    const fixed = Buffer.from(raw, 'latin1').toString('utf8');
    return fixed === raw || fixed.includes('\uFFFD') ? raw : fixed;
  } catch {
    return raw;
  }
}

export default router;
