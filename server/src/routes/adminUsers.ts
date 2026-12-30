/**
 * 管理员账号管理接口。
 *
 * 全部挂在 /api/admin 下，由 app.ts 统一加上 authMiddleware + requireAdmin。
 * 管理角色存放在 users.role（'admin' | 'user'），请求时实时查库，
 * 因此角色调整、停用立即生效，不依赖旧 JWT 里的声明。
 *
 * 账号停用而不是删除：users 被大量业务表的 owner 外键引用（ON DELETE CASCADE），
 * 直接删会连带清掉该教师的历史数据。停用只置 disabled=1，保留数据归属；
 * 需要恢复时管理员可再次启用。
 */
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import { db } from '../config/database.js';
import { renewalDb } from '../renewal/db.js';
import { AuthenticatedRequest } from '../types/index.js';
import { validateBody } from '../utils/validation.js';
import { mapUser } from '../utils/mappers.js';
import { errMsg } from '../utils/error.js';
import { userSessionDir } from '../utils/userSessionPaths.js';
import { CATALOG_SYSTEM_USER } from '../seed/builtinCatalog.js';
import {
  adminCreateUserSchema,
  adminSetRoleSchema,
  adminResetPasswordSchema,
  adminSetDisabledSchema,
  adminDeleteUserSchema,
} from '../utils/schemas.js';

const router = Router();

interface AdminUserRow {
  id: number;
  username: string;
  role: string;
  disabled: number;
  created_at: string;
}

// 显式列清单：永远不要把 password（bcrypt 哈希）带出管理接口。
const USER_COLUMNS = 'id, username, role, disabled, created_at';

/** 管理接口的用户对象 = 公开用户字段 + disabled 布尔值。 */
function mapAdminUser(row: AdminUserRow) {
  return { ...mapUser(row), disabled: Number(row.disabled) !== 0 };
}

function findUser(id: number): AdminUserRow | undefined {
  return db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as AdminUserRow | undefined;
}

/** 当前可用管理员数（已停用的不算）。所有降级/停用操作都必须保证它最终 >= 1。 */
function countActiveAdmins(): number {
  const row = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND disabled = 0").get() as {
    count: number;
  };
  return Number(row.count);
}

function parseUserId(raw: string | string[]): number | null {
  if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * 吊销时间取「当前秒 + 1」：若只写当前秒，与登录同秒内签发的旧令牌 iat 相等，
 * authMiddleware 的 iat < token_valid_after 会放它继续用。向前取整一秒后，
 * 旧令牌立即失效；登录接口签发的新令牌会把 iat 抬到 token_valid_after，
 * 保证同一秒内用新密码重新登录也能成功。
 */
function nextRevocationTime(): number {
  return Math.floor(Date.now() / 1000) + 1;
}

function quoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

// 账号相关的数据可能散落在主库与续费库的多张表里，有些表没有挂到 users 的外键
// （早期表 / owner_id / uploaded_by 列），只删 users 会留下孤儿数据。
// 表名与列名来自 sqlite_master，统一用双引号转义后再拼 SQL。
const USER_DATA_COLUMNS = ['user_id', 'owner_id', 'uploaded_by'];
function deleteOwnedRows(database: typeof db | typeof renewalDb, userId: number): void {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  for (const { name } of tables) {
    const columns = database.prepare('PRAGMA table_info(' + quoteIdent(name) + ')').all() as Array<{ name: string }>;
    for (const column of columns) {
      if (!USER_DATA_COLUMNS.includes(column.name)) continue;
      database.prepare('DELETE FROM ' + quoteIdent(name) + ' WHERE ' + quoteIdent(column.name) + ' = ?').run(userId);
    }
  }
}

// GET /api/admin/users —— 全部账号（含角色、停用状态、创建时间），按 id 升序。
router.get('/users', (_req, res) => {
  const rows = db.prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY id ASC`).all() as AdminUserRow[];
  res.json({ users: rows.map(mapAdminUser) });
});

// POST /api/admin/users —— 管理员创建账号并设置初始密码，可同时指定角色（默认 user）。
// 不依赖 ALLOW_REGISTRATION：即使公开注册关闭，管理员也可以创建账号。
router.post('/users', validateBody(adminCreateUserSchema), async (req: AuthenticatedRequest, res) => {
  try {
    const username = String(req.body.username);
    const password = String(req.body.password);
    const role = req.body.role === 'admin' ? 'admin' : 'user';

    if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
      return res.status(409).json({ error: '用户名已被占用' });
    }

    // bcrypt 故意设计得慢；同登录/注册，走异步版本，避免阻塞事件循环。
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = db
      .prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)')
      .run(username, hashedPassword, role);
    const row = findUser(Number(result.lastInsertRowid));
    if (!row) return res.status(500).json({ error: '创建用户失败' });
    res.status(201).json({ user: mapAdminUser(row) });
  } catch (error: unknown) {
    res.status(500).json({ error: '创建用户失败', message: errMsg(error) });
  }
});

// PATCH /api/admin/users/:id/role —— 修改角色。
router.patch('/users/:id/role', validateBody(adminSetRoleSchema), (req: AuthenticatedRequest, res) => {
  try {
    const id = parseUserId(req.params.id);
    if (id === null) return res.status(400).json({ error: '无效的用户 ID' });
    const target = findUser(id);
    if (!target) return res.status(404).json({ error: '用户不存在' });

    const role = req.body.role === 'admin' ? 'admin' : 'user';
    if (role === 'user' && target.role === 'admin') {
      // 先判「最后一名可用管理员」：这是系统级不变量。
      // 只有仍可登录的管理员被降级才会减少可用管理员数；已停用的管理员不计数。
      if (Number(target.disabled) === 0 && countActiveAdmins() <= 1) {
        return res.status(400).json({ error: '至少需要保留一名可用的管理员' });
      }
      if (target.id === req.userId) {
        return res.status(400).json({ error: '不能降级当前登录的管理员账号' });
      }
    }

    if (role !== target.role) {
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    }
    const updated = findUser(id);
    res.json({ user: updated ? mapAdminUser(updated) : mapAdminUser(target) });
  } catch (error: unknown) {
    res.status(500).json({ error: '修改角色失败', message: errMsg(error) });
  }
});

// POST /api/admin/users/:id/reset-password —— 管理员重置密码。
// 重置后立即吊销该账号所有旧令牌（包括当前被重置者已登录的会话）；
// 重置自己也可以，但当前管理员随后需要重新登录。
router.post(
  '/users/:id/reset-password',
  validateBody(adminResetPasswordSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = parseUserId(req.params.id);
      if (id === null) return res.status(400).json({ error: '无效的用户 ID' });
      const target = findUser(id);
      if (!target) return res.status(404).json({ error: '用户不存在' });

      const hashedPassword = await bcrypt.hash(String(req.body.newPassword), 10);
      db.prepare('UPDATE users SET password = ?, token_valid_after = ? WHERE id = ?').run(
        hashedPassword,
        nextRevocationTime(),
        id,
      );
      res.json({ success: true });
    } catch (error: unknown) {
      res.status(500).json({ error: '重置密码失败', message: errMsg(error) });
    }
  },
);

// PATCH /api/admin/users/:id/disabled —— 停用 / 重新启用账号。
// 停用同时吊销旧令牌：即使之后重新启用，旧令牌也必须重新登录。
// 不允许停用自己，也不能停用最后一名可用管理员。
router.patch('/users/:id/disabled', validateBody(adminSetDisabledSchema), (req: AuthenticatedRequest, res) => {
  try {
    const id = parseUserId(req.params.id);
    if (id === null) return res.status(400).json({ error: '无效的用户 ID' });
    const target = findUser(id);
    if (!target) return res.status(404).json({ error: '用户不存在' });

    const disabled = req.body.disabled === true;
    if (disabled) {
      if (target.role === 'admin' && Number(target.disabled) === 0 && countActiveAdmins() <= 1) {
        return res.status(400).json({ error: '至少需要保留一名可用的管理员' });
      }
      if (target.id === req.userId) {
        return res.status(400).json({ error: '不能停用当前登录的账号' });
      }
    }

    const currentlyDisabled = Number(target.disabled) !== 0;
    if (currentlyDisabled === disabled) {
      return res.json({ user: mapAdminUser(target) });
    }
    if (disabled) {
      db.prepare('UPDATE users SET disabled = 1, token_valid_after = ? WHERE id = ?').run(nextRevocationTime(), id);
    } else {
      db.prepare('UPDATE users SET disabled = 0 WHERE id = ?').run(id);
    }
    const updated = findUser(id);
    res.json({ user: updated ? mapAdminUser(updated) : mapAdminUser(target) });
  } catch (error: unknown) {
    res.status(500).json({ error: '修改账号状态失败', message: errMsg(error) });
  }
});

// DELETE /api/admin/users/:id —— 彻底删除账号。
// 必须带当前管理员自己的密码：删除不可恢复，避免误点/令牌被盗用一个请求就清空整账号。
// 账号停用可以保留数据；删除则清空该账号在两个库里的业务/同步数据与会话文件。
router.delete('/users/:id', validateBody(adminDeleteUserSchema), async (req: AuthenticatedRequest, res) => {
  try {
    const id = parseUserId(req.params.id);
    if (id === null) return res.status(400).json({ error: '无效的用户 ID' });
    const target = findUser(id);
    if (!target) return res.status(404).json({ error: '用户不存在' });
    if (target.id === req.userId) {
      return res.status(400).json({ error: '不能删除当前登录的账号' });
    }
    if (target.username === CATALOG_SYSTEM_USER) {
      return res.status(400).json({ error: '系统内置账号不能删除' });
    }
    if (target.role === 'admin' && Number(target.disabled) === 0 && countActiveAdmins() <= 1) {
      return res.status(400).json({ error: '至少需要保留一名可用的管理员' });
    }

    const admin = db.prepare('SELECT password FROM users WHERE id = ?').get(req.userId) as
      { password: string } | undefined;
    if (!admin) return res.status(401).json({ error: '当前管理员账号不存在' });
    const passwordOk = await bcrypt.compare(String(req.body.password), admin.password);
    if (!passwordOk) return res.status(400).json({ error: '当前管理员密码不正确' });

    // 主库：先清掉没有外键级联的表，再删 users 触发其余 ON DELETE CASCADE。
    db.transaction((uid: number) => {
      deleteOwnedRows(db, uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    })(id);
    // 续费库与主库是独立的 SQLite 文件，users 的外键鞭长莫及，按 owner 列显式清。
    renewalDb.transaction((uid: number) => {
      deleteOwnedRows(renewalDb, uid);
    })(id);

    try {
      fs.rmSync(userSessionDir(id), { recursive: true, force: true });
    } catch {
      /* 会话目录删不掉不影响账号已经删除；下次清理临时数据时兜底。 */
    }
    res.json({ success: true });
  } catch (error: unknown) {
    res.status(500).json({ error: '删除账号失败', message: errMsg(error) });
  }
});

export default router;
