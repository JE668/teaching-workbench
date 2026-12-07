import { Router } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { log } from '../utils/logger.js';
import { latestReportId, ownsReport } from '../renewal/renewalService.js';
import { getOperationsOverview, getOperationsTrend } from './analytics.js';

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

export default router;
