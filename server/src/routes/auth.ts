import { Router } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../config/database.js';
import { env } from '../config/env.js';
import { authMiddleware } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { setMediaCookie, clearMediaCookie } from '../middleware/mediaAuth.js';
import { mapUser } from '../utils/mappers.js';
import { validateBody } from '../utils/validation.js';
import { registerSchema, loginSchema, changePasswordSchema } from '../utils/schemas.js';
import { readPreferences, normalizePreferences, savePreferences } from '../services/preferences.js';
import { errMsg } from '../utils/error.js';
import { triggerSyncOnLogin } from '../renewal/biSync.js';
import { triggerBossSyncOnLogin } from '../renewal/bossSync.js';

/** users 表完整行结构 */
interface UserRow {
  id: number;
  username: string;
  password: string;
  preferences: string | null;
  role: string;
  disabled: number;
  token_valid_after?: number;
  created_at: string;
}

const router = Router();

// 登录限流：15 分钟内同一 IP 最多 20 次【失败】尝试，防止暴力破解。
// 只统计失败：正常用户反复登录（如网络抖动重试）不会被误锁。
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: '登录尝试过于频繁，请 15 分钟后再试',
  countOnlyFailures: true,
});

// 注册限流：与登录分开，避免注册请求把登录的失败额度耗光。
// 注册默认关闭；仅在管理员显式开放 ALLOW_REGISTRATION 后才会走到这里。
// 阈值刻意放宽到 50（一个学校出口 IP 下可能有多位老师注册），
// 正常注册都计数，用于挡住批量刷账号。
const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  message: '注册请求过于频繁，请 15 分钟后再试',
});

// 注册
// 公开注册默认关闭：开关未打开直接 403。放在限流/字段校验之前 ——
// 关闭状态下无论请求体是什么都返回同一句明确提示，也不消耗限流额度。
// 管理员在「账号管理」中创建账号走 /api/admin/users，不受这个开关影响。
router.post(
  '/register',
  (req, res, next) => {
    if (!env.ALLOW_REGISTRATION) {
      return res.status(403).json({ error: '公开注册已关闭，请联系管理员创建账号' });
    }
    next();
  },
  registerLimiter,
  validateBody(registerSchema),
  async (req, res) => {
    try {
      const { username, password } = req.body;

      if (!username || !password) {
        return res.status(400).json({ error: '用户名和密码为必填项' });
      }

      if (password.length < 6) {
        return res.status(400).json({ error: '密码长度至少6位' });
      }

      // 用户名会作为图片归档的目录名，必须保证可安全用作路径片段。
      // 允许：中文/字母/数字/下划线/连字符/点；禁止其它符号与过长名字。
      if (String(username).length < 2 || String(username).length > 32) {
        return res.status(400).json({ error: '用户名长度需在 2-32 位之间' });
      }
      if (!/^[\w\u4e00-\u9fa5.-]+$/.test(String(username))) {
        return res.status(400).json({
          error: '用户名只能包含中文、字母、数字、下划线、连字符和点',
        });
      }

      // 检查用户名是否已存在
      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        return res.status(409).json({ error: '用户名已被注册' });
      }

      // 创建用户
      // bcrypt 是刻意设计成慢的（cost=10 约几十毫秒）。用 *Sync 会把这几十毫秒
      // 完全钉在事件循环上：注册、登录、改密期间，其它用户的请求全部排队。
      // 一律走异步版本，把 CPU 让回 libuv 线程池。
      const hashedPassword = await bcrypt.hash(password, 10);
      const result = db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run(username, hashedPassword);

      const userId = result.lastInsertRowid;
      const user = mapUser(db.prepare('SELECT id, username, role, created_at FROM users WHERE id = ?').get(userId));

      const token = jwt.sign({ userId }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions);

      // 图片走 <img src>，无法带 Authorization 头，因此额外下发签名 cookie
      setMediaCookie(req, res, Number(userId));

      res.json({ token, user });
    } catch (error: unknown) {
      res.status(500).json({ error: '注册失败', message: errMsg(error) });
    }
  },
);

// 登录
router.post('/login', authLimiter, validateBody(loginSchema), async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码为必填项' });
    }

    // 查找用户
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
    if (!user) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    // 验证密码（异步，理由同上）
    if (!(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    // 停用后密码正确也不放行；用 403 与密码错误（401）区分。
    // 检查放在密码校验之后，避免向不知道密码的人泄露账号状态。
    if (Number(user.disabled) !== 0) {
      return res.status(403).json({ error: '账号已被停用，请联系管理员' });
    }

    const publicUser = mapUser(user);

    // 管理员重置密码 / 停用账号时会把 token_valid_after 写到「当前秒 + 1」，
    // 确保同秒内签发的旧令牌也立即失效。若刚重置就马上用新密码登录，普通 iat（当前秒）
    // 会小于 token_valid_after 被误判过期；这里把新令牌的 iat 抬到有效起点，
    // 新令牌 iat === token_valid_after，authMiddleware 的 iat < validAfter 判定放行。
    const issuedAt = Math.max(Math.floor(Date.now() / 1000), Number(user.token_valid_after || 0));
    const token = jwt.sign({ userId: user.id, iat: issuedAt }, env.JWT_SECRET, {
      expiresIn: env.JWT_EXPIRES_IN,
    } as jwt.SignOptions);

    // 图片走 <img src>，无法带 Authorization 头，因此额外下发签名 cookie
    setMediaCookie(req, res, Number(user.id));

    res.json({ token, user: publicUser });

    // 登录后自动同步 BI：fire-and-forget，绝不阻塞登录响应。
    // 内部已判断「有会话 + 距上次成功同步 > 30 分钟」，重复登录不会反复刷 BI。
    triggerSyncOnLogin(Number(user.id));
    // 业绩与续科/续生是两套接口：任一失败不影响另一条，各自 fire-and-forget
    triggerBossSyncOnLogin(Number(user.id));
  } catch (error: unknown) {
    res.status(500).json({ error: '登录失败', message: errMsg(error) });
  }
});

/**
 * 修改密码。
 * 必须校验当前密码 —— 否则 token 泄露后可直接改密码夺取账号。
 */
router.put('/password', authMiddleware, validateBody(changePasswordSchema), async (req: AuthenticatedRequest, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: '请填写当前密码与新密码' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: '新密码长度至少 6 位' });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ error: '新密码不能与当前密码相同' });
    }

    const user = db.prepare('SELECT id, password FROM users WHERE id = ?').get(req.userId!) as
      { id: number; password: string } | undefined;
    if (!user) return res.status(404).json({ error: '用户不存在' });

    if (!(await bcrypt.compare(String(currentPassword), user.password))) {
      return res.status(401).json({ error: '当前密码不正确' });
    }

    const hashedPassword = await bcrypt.hash(String(newPassword), 10);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashedPassword, user.id);

    // 改密即吊销：记录改密时刻（秒），authMiddleware 会拒签发时间早于它的令牌。
    // 当前请求自带的令牌也是旧的 —— 前端收到 401 后统一走重新登录。
    db.prepare('UPDATE users SET token_valid_after = ? WHERE id = ?').run(Math.floor(Date.now() / 1000), user.id);

    clearMediaCookie(res);

    res.json({ success: true });
  } catch (error: unknown) {
    res.status(500).json({ error: '修改密码失败', message: errMsg(error) });
  }
});

router.get('/preferences', authMiddleware, (req: AuthenticatedRequest, res) => {
  try {
    res.json({ preferences: readPreferences(req.userId!) });
  } catch (error: unknown) {
    res.status(500).json({ error: '读取偏好失败', message: errMsg(error) });
  }
});

router.put('/preferences', authMiddleware, (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const next = normalizePreferences(req.body, readPreferences(userId));
    savePreferences(userId, next);
    res.json({ preferences: next });
  } catch (error: unknown) {
    res.status(500).json({ error: '保存偏好失败', message: errMsg(error) });
  }
});

// 登出（清除图片访问 cookie）
// 注意：JWT 存在 localStorage，由前端清除；此接口只负责收回图片访问凭证，
// 否则共用设备上登出后仍能直接打开图片 URL。
router.post('/logout', (req, res) => {
  clearMediaCookie(res);
  res.json({ success: true });
});

// 获取当前用户信息（需要登录）
router.get('/me', authMiddleware, (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const row = db.prepare('SELECT id, username, role, created_at FROM users WHERE id = ?').get(userId);
    if (!row) return res.status(401).json({ error: '账号不存在，请重新登录', reason: 'invalid' });
    const user = mapUser(row);
    res.json({ user });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取用户信息失败', message: errMsg(error) });
  }
});

export default router;
