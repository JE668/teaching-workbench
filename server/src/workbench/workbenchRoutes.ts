import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { AuthenticatedRequest } from '../types/index.js';
import { getWorkbench } from './workbench.js';

/** 今日工作台：一次拉齐续费 / 经营 / 教学 / 新鲜度，首页只发这一条请求 */
const router = Router();

router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const reportId = req.query.reportId == null ? null : String(req.query.reportId);
    res.json({ workbench: getWorkbench(req.userId!, reportId) });
  }),
);

export default router;
