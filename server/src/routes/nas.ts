import { Router } from 'express';

const router = Router();

/**
 * 群晖网盘入口状态。
 * 地址来自部署机 .env 的 NAS_URL，不在仓库中出现；仅登录后的页面可读取，
 * 前端据此渲染左侧导航的外链入口（未配置则置灰并提示）。
 */
router.get('/status', (_req, res) => {
  const raw = (process.env.NAS_URL || '').trim();
  let url: string | null = null;
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') url = raw;
    } catch {
      url = null;
    }
  }
  res.json({ configured: Boolean(url), url });
});

export default router;
