import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startServer, stopServer, req } from './helpers.js';
import { db, initDatabase } from '../config/database.js';
import { renewalDb } from '../renewal/db.js';
import { userSessionDir } from '../utils/userSessionPaths.js';
import { env } from '../config/env.js';

// 注意：这里全部通过真实 HTTP 接口 / 真实 SQLite 验证管理员角色与账号管理。
// 文件由 node --test 独立进程执行，数据库是临时目录里的新库。
const ADMIN_USER = process.env.DEFAULT_ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.DEFAULT_ADMIN_PASS || '';

let adminToken = '';
let adminId = 0;
let secondAdminToken = '';
let secondAdminId = 0;

async function login(username: string, password: string) {
  return req('POST', '/api/auth/login', { body: { username, password } });
}

before(async () => {
  await startServer();
  const res = await login(ADMIN_USER, ADMIN_PASS);
  assert.equal(res.status, 200, '默认管理员应能登录: ' + JSON.stringify(res.body));
  assert.equal(res.body.user.role, 'admin', '默认管理员登录响应应带 role=admin');
  adminToken = res.body.token;
  adminId = res.body.user.id;
});

after(async () => {
  await stopServer();
});

test('users 表有 role/disabled 列；默认管理员为 admin，新注册用户默认 user；角色回填一次性生效', async () => {
  const cols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string; dflt_value: string | null }>;
  const roleCol = cols.find((c) => c.name === 'role');
  assert.ok(roleCol, 'users 表应有 role 列');
  assert.ok(
    cols.some((c) => c.name === 'disabled'),
    'users 表应有 disabled 列',
  );

  const adminRow = db.prepare('SELECT id, role, disabled FROM users WHERE id = ?').get(adminId) as {
    id: number;
    role: string;
    disabled: number;
  };
  assert.equal(adminRow.role, 'admin');
  assert.equal(adminRow.disabled, 0);

  const registered = await req('POST', '/api/auth/register', {
    body: { username: 'role-migration-normal', password: 'normal-pass-1' },
  });
  assert.equal(registered.status, 200);
  assert.equal(registered.body.user.role, 'user', '新注册用户默认应为普通用户');
  const normalId = registered.body.user.id as number;

  try {
    // 模拟升级前的老库：管理员是 user，schema_migrations 里还没有回填标记。
    db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(adminId);
    db.prepare('DELETE FROM schema_migrations WHERE name = ?').run('users_role_admin_backfill_v1');
    await initDatabase();

    const afterBackfill = db.prepare('SELECT role FROM users WHERE id = ?').get(adminId) as { role: string };
    assert.equal(afterBackfill.role, 'admin', '升级时默认管理员应被回填为 admin');
    const normalAfter = db.prepare('SELECT role FROM users WHERE id = ?').get(normalId) as { role: string };
    assert.equal(normalAfter.role, 'user', '普通用户不应被回填提权');
    const flag = db
      .prepare('SELECT 1 AS hit FROM schema_migrations WHERE name = ?')
      .get('users_role_admin_backfill_v1');
    assert.ok(flag, '应写入一次性回填标记');

    // 回填只跑一次：管理员之后被主动降级，重启不会又悄悄提权。
    db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(adminId);
    await initDatabase();
    const afterRestart = db.prepare('SELECT role FROM users WHERE id = ?').get(adminId) as { role: string };
    assert.equal(afterRestart.role, 'user', '回填标记存在时不应重复提权');
  } finally {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminId);
  }
});

test('公开注册默认关闭：ALLOW_REGISTRATION=false 返回 403；开启后可注册', async () => {
  const prev = env.ALLOW_REGISTRATION;
  env.ALLOW_REGISTRATION = false;
  try {
    const blocked = await req('POST', '/api/auth/register', {
      body: { username: 'closed-register', password: 'closed-pass-1' },
    });
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /公开注册已关闭/);
  } finally {
    env.ALLOW_REGISTRATION = prev;
  }

  const opened = await req('POST', '/api/auth/register', {
    body: { username: 'closed-register', password: 'closed-pass-1' },
  });
  assert.equal(opened.status, 200);
  assert.equal(opened.body.user.role, 'user');
});

test('管理接口未登录 401、普通用户 403（全部五个端点）；用户列表不含密码哈希', async () => {
  const anonymous = await req('GET', '/api/admin/users');
  assert.equal(anonymous.status, 401);

  const normalLogin = await login('role-migration-normal', 'normal-pass-1');
  assert.equal(normalLogin.status, 200);
  const normalToken = normalLogin.body.token;
  const normalId = normalLogin.body.user.id;
  assert.equal(normalLogin.body.user.role, 'user');

  const attacks: Array<[string, string, any?]> = [
    ['GET', '/api/admin/users'],
    ['POST', '/api/admin/users', { username: 'forbidden-create', password: 'secret123' }],
    ['PATCH', '/api/admin/users/' + normalId + '/role', { role: 'admin' }],
    ['POST', '/api/admin/users/' + normalId + '/reset-password', { newPassword: 'secret456' }],
    ['PATCH', '/api/admin/users/' + normalId + '/disabled', { disabled: true }],
  ];
  for (const [method, path, body] of attacks) {
    const res = await req(method, path, { token: normalToken, body });
    assert.equal(res.status, 403, method + ' ' + path + ' 应仅限管理员');
    assert.match(res.body.error, /需要管理员权限/);
  }

  const list = await req('GET', '/api/admin/users', { token: adminToken });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.users));
  assert.ok(list.body.users.length >= 2);
  for (const user of list.body.users) {
    assert.equal(user.password, undefined, '用户列表绝不能返回密码哈希');
    assert.equal('password_hash' in user, false);
    assert.ok(user.id && user.username && user.createdAt);
    assert.ok(user.role === 'admin' || user.role === 'user');
    assert.equal(typeof user.disabled, 'boolean');
  }
  const self = list.body.users.find((u: any) => u.id === adminId);
  assert.equal(self.username, ADMIN_USER);
  assert.equal(self.role, 'admin');
  assert.equal(self.disabled, false);
});

test('管理员创建账号：可指定角色、设置初始密码（公开注册关闭时也可用），并校验重名/角色', async () => {
  const prev = env.ALLOW_REGISTRATION;
  env.ALLOW_REGISTRATION = false;
  try {
    const created = await req('POST', '/api/admin/users', {
      token: adminToken,
      body: { username: 'dept-admin', password: 'admin-pass-1', role: 'admin' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.user.role, 'admin');
    assert.equal(created.body.user.disabled, false);
    assert.equal(created.body.user.password, undefined);
    secondAdminId = created.body.user.id;

    const secondLogin = await login('dept-admin', 'admin-pass-1');
    assert.equal(secondLogin.status, 200);
    assert.equal(secondLogin.body.user.role, 'admin');
    secondAdminToken = secondLogin.body.token;

    const plain = await req('POST', '/api/admin/users', {
      token: adminToken,
      body: { username: 'admin-created-plain', password: 'plain-pass-1' },
    });
    assert.equal(plain.status, 201);
    assert.equal(plain.body.user.role, 'user', '不传 role 时默认创建普通用户');
  } finally {
    env.ALLOW_REGISTRATION = prev;
  }

  const dup = await req('POST', '/api/admin/users', {
    token: adminToken,
    body: { username: 'dept-admin', password: 'other-pass-1' },
  });
  assert.equal(dup.status, 409);
  assert.match(dup.body.error, /占用/);

  const badRole = await req('POST', '/api/admin/users', {
    token: adminToken,
    body: { username: 'bad-role-user', password: 'secret123', role: 'superuser' },
  });
  assert.equal(badRole.status, 400);
  assert.match(badRole.body.error, /角色只能是/);
});

test('角色修改立即生效（旧令牌无需重登）；有其它管理员时不能降级自己', async () => {
  const demoted = await req('PATCH', '/api/admin/users/' + secondAdminId + '/role', {
    token: adminToken,
    body: { role: 'user' },
  });
  assert.equal(demoted.status, 200);
  assert.equal(demoted.body.user.role, 'user');

  const afterDemote = await req('GET', '/api/admin/users', { token: secondAdminToken });
  assert.equal(afterDemote.status, 403, '被降级后旧令牌不应还能访问管理接口');

  const promoted = await req('PATCH', '/api/admin/users/' + secondAdminId + '/role', {
    token: adminToken,
    body: { role: 'admin' },
  });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.body.user.role, 'admin');
  const afterPromote = await req('GET', '/api/admin/users', { token: secondAdminToken });
  assert.equal(afterPromote.status, 200, '角色实时读库，提权后旧令牌立即可用');

  const selfDemote = await req('PATCH', '/api/admin/users/' + secondAdminId + '/role', {
    token: secondAdminToken,
    body: { role: 'user' },
  });
  assert.equal(selfDemote.status, 400);
  assert.match(selfDemote.body.error, /不能降级当前登录的管理员账号/);

  const badRole = await req('PATCH', '/api/admin/users/' + secondAdminId + '/role', {
    token: adminToken,
    body: { role: 'owner' },
  });
  assert.equal(badRole.status, 400);
  const notFound = await req('PATCH', '/api/admin/users/999999/role', {
    token: adminToken,
    body: { role: 'user' },
  });
  assert.equal(notFound.status, 404);
});

test('最后一名可用管理员不能被降级或停用', async () => {
  // 先把第二名管理员降回普通用户，让默认管理员成为唯一管理员。
  const demoteSecond = await req('PATCH', '/api/admin/users/' + secondAdminId + '/role', {
    token: adminToken,
    body: { role: 'user' },
  });
  assert.equal(demoteSecond.status, 200);
  const activeAdmins = db
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND disabled = 0")
    .get() as { count: number };
  assert.equal(activeAdmins.count, 1);

  const selfDemote = await req('PATCH', '/api/admin/users/' + adminId + '/role', {
    token: adminToken,
    body: { role: 'user' },
  });
  assert.equal(selfDemote.status, 400);
  assert.match(selfDemote.body.error, /至少需要保留一名可用的管理员/);

  const selfDisable = await req('PATCH', '/api/admin/users/' + adminId + '/disabled', {
    token: adminToken,
    body: { disabled: true },
  });
  assert.equal(selfDisable.status, 400);
  assert.match(selfDisable.body.error, /至少需要保留一名可用的管理员/);

  const stillAdmin = await req('GET', '/api/admin/users', { token: adminToken });
  assert.equal(stillAdmin.status, 200, '被拒绝的降级/停用不应改动账号');
  const row = db.prepare('SELECT role, disabled FROM users WHERE id = ?').get(adminId) as {
    role: string;
    disabled: number;
  };
  assert.equal(row.role, 'admin');
  assert.equal(row.disabled, 0);
});

test('有多名管理员时：不能停用自己，但可停用另一名管理员；停用后旧令牌和登录都被拒', async () => {
  const promote = await req('PATCH', '/api/admin/users/' + secondAdminId + '/role', {
    token: adminToken,
    body: { role: 'admin' },
  });
  assert.equal(promote.status, 200);

  const selfDisable = await req('PATCH', '/api/admin/users/' + secondAdminId + '/disabled', {
    token: secondAdminToken,
    body: { disabled: true },
  });
  assert.equal(selfDisable.status, 400);
  assert.match(selfDisable.body.error, /不能停用当前登录的账号/);

  const disabled = await req('PATCH', '/api/admin/users/' + secondAdminId + '/disabled', {
    token: adminToken,
    body: { disabled: true },
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.user.disabled, true);

  const oldToken = await req('GET', '/api/auth/me', { token: secondAdminToken });
  assert.equal(oldToken.status, 401, '被停用账号的旧令牌应立即失效');
  assert.match(oldToken.body.error, /停用/);

  const blockedLogin = await login('dept-admin', 'admin-pass-1');
  assert.equal(blockedLogin.status, 403);
  assert.match(blockedLogin.body.error, /停用/);

  const reenabled = await req('PATCH', '/api/admin/users/' + secondAdminId + '/disabled', {
    token: adminToken,
    body: { disabled: false },
  });
  assert.equal(reenabled.status, 200);
  assert.equal(reenabled.body.user.disabled, false);

  const oldTokenAgain = await req('GET', '/api/auth/me', { token: secondAdminToken });
  assert.equal(oldTokenAgain.status, 401, '停用时吊销的旧令牌重启用后也不能复活');

  const relogin = await login('dept-admin', 'admin-pass-1');
  assert.equal(relogin.status, 200, '重新启用后应可用原密码登录（包括吊销边界同一秒）');
  secondAdminToken = relogin.body.token;

  // 清理：降为普通用户，避免影响后续「最后管理员」类断言。
  const demote = await req('PATCH', '/api/admin/users/' + secondAdminId + '/role', {
    token: adminToken,
    body: { role: 'user' },
  });
  assert.equal(demote.status, 200);
});

test('停用普通用户：旧令牌 401、登录 403；重新启用后须重新登录', async () => {
  const registered = await req('POST', '/api/auth/register', {
    body: { username: 'to-disable', password: 'disable-pass-1' },
  });
  assert.equal(registered.status, 200);
  const id = registered.body.user.id as number;
  const oldToken = registered.body.token as string;

  const beforeDisable = await req('GET', '/api/auth/me', { token: oldToken });
  assert.equal(beforeDisable.status, 200);

  const disabled = await req('PATCH', '/api/admin/users/' + id + '/disabled', {
    token: adminToken,
    body: { disabled: true },
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.user.disabled, true);

  const blocked = await req('GET', '/api/auth/me', { token: oldToken });
  assert.equal(blocked.status, 401);
  const blockedLogin = await login('to-disable', 'disable-pass-1');
  assert.equal(blockedLogin.status, 403);

  const reenabled = await req('PATCH', '/api/admin/users/' + id + '/disabled', {
    token: adminToken,
    body: { disabled: false },
  });
  assert.equal(reenabled.status, 200);

  const afterReenable = await req('GET', '/api/auth/me', { token: oldToken });
  assert.equal(afterReenable.status, 401);
  const relogin = await login('to-disable', 'disable-pass-1');
  assert.equal(relogin.status, 200);
  assert.equal(relogin.body.user.role, 'user');
});

test('管理员重置密码：bcrypt 哈希、旧令牌立即失效、旧密码失效、新密码可立即登录', async () => {
  const registered = await req('POST', '/api/auth/register', {
    body: { username: 'reset-target', password: 'old-pass-123' },
  });
  assert.equal(registered.status, 200);
  const id = registered.body.user.id as number;
  const oldToken = registered.body.token as string;

  const reset = await req('POST', '/api/admin/users/' + id + '/reset-password', {
    token: adminToken,
    body: { newPassword: 'new-pass-456' },
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.success, true);

  const oldTokenAfter = await req('GET', '/api/auth/me', { token: oldToken });
  assert.equal(oldTokenAfter.status, 401, '重置密码后旧会话应被吊销');
  assert.match(oldTokenAfter.body.error, /密码已修改/);

  const oldPasswordLogin = await login('reset-target', 'old-pass-123');
  assert.equal(oldPasswordLogin.status, 401);
  const newPasswordLogin = await login('reset-target', 'new-pass-456');
  assert.equal(newPasswordLogin.status, 200, '重置后立即用新密码登录应成功');
  assert.equal(newPasswordLogin.body.user.role, 'user');

  const row = db.prepare('SELECT password, token_valid_after FROM users WHERE id = ?').get(id) as {
    password: string;
    token_valid_after: number;
  };
  assert.notEqual(row.password, 'new-pass-456', '密码必须以哈希保存');
  assert.ok(await bcrypt.compare('new-pass-456', row.password));
  assert.ok(row.token_valid_after > 0);

  const short = await req('POST', '/api/admin/users/' + id + '/reset-password', {
    token: adminToken,
    body: { newPassword: '123' },
  });
  assert.equal(short.status, 400);
});

test('删除账号需要当前管理员密码，且不能删自己或系统内置账号', async () => {
  const created = await req('POST', '/api/admin/users', {
    token: adminToken,
    body: { username: 'delete-guard', password: 'DeleteGuard123!' },
  });
  assert.equal(created.status, 201);
  const targetId = created.body.user.id as number;
  const targetLogin = await login('delete-guard', 'DeleteGuard123!');
  assert.equal(targetLogin.status, 200);
  const targetToken = targetLogin.body.token as string;

  const anonymous = await req('DELETE', '/api/admin/users/' + targetId, { body: { password: ADMIN_PASS } });
  assert.equal(anonymous.status, 401);
  const forbidden = await req('DELETE', '/api/admin/users/' + targetId, {
    token: targetToken,
    body: { password: 'DeleteGuard123!' },
  });
  assert.equal(forbidden.status, 403);

  const missing = await req('DELETE', '/api/admin/users/' + targetId, { token: adminToken, body: {} });
  assert.equal(missing.status, 400);
  const wrong = await req('DELETE', '/api/admin/users/' + targetId, {
    token: adminToken,
    body: { password: 'definitely-wrong-password' },
  });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /当前管理员密码不正确/);
  assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(targetId), '密码不对不能删账号');

  const self = await req('DELETE', '/api/admin/users/' + adminId, {
    token: adminToken,
    body: { password: ADMIN_PASS },
  });
  assert.equal(self.status, 400);
  assert.match(self.body.error, /不能删除当前登录的账号/);
  assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(adminId), '当前登录账号必须保留');

  // 内置课程目录挂在 __catalog__ 名下（不是真人账号），不能被管理员误删。
  let system = db.prepare("SELECT id FROM users WHERE username = '__catalog__'").get() as { id: number } | undefined;
  if (!system) {
    const inserted = db
      .prepare("INSERT INTO users (username, password, role) VALUES ('__catalog__', 'x', 'user')")
      .run();
    system = { id: Number(inserted.lastInsertRowid) };
  }
  const systemDelete = await req('DELETE', '/api/admin/users/' + system.id, {
    token: adminToken,
    body: { password: ADMIN_PASS },
  });
  assert.equal(systemDelete.status, 400);
  assert.match(systemDelete.body.error, /系统内置账号不能删除/);
  assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(system.id), '系统账号必须保留');
});

test('删除账号会清掉主库与续费库的归属数据及会话文件，不影响其他账号', async () => {
  async function createAccount(username: string, password: string) {
    const created = await req('POST', '/api/admin/users', { token: adminToken, body: { username, password } });
    assert.equal(created.status, 201);
    const logged = await login(username, password);
    assert.equal(logged.status, 200);
    return { id: created.body.user.id as number, token: logged.body.token as string };
  }
  const target = await createAccount('delete-target', 'DeleteTarget123!');
  const control = await createAccount('delete-control', 'DeleteControl123!');

  db.prepare('INSERT INTO students (user_id, name, grade, subject) VALUES (?, ?, ?, ?)').run(
    target.id,
    '待删学生',
    '初一',
    '数学',
  );
  db.prepare('INSERT INTO students (user_id, name, grade, subject) VALUES (?, ?, ?, ?)').run(
    control.id,
    '保留学生',
    '初一',
    '数学',
  );
  db.prepare('INSERT OR REPLACE INTO settings_user (user_id, key, value) VALUES (?, ?, ?)').run(
    target.id,
    'theme',
    'dark',
  );
  db.prepare('INSERT OR REPLACE INTO settings_user (user_id, key, value) VALUES (?, ?, ?)').run(
    control.id,
    'theme',
    'light',
  );

  const report = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, uploaded_by, stat_month) VALUES (?, ?, ?)')
    .run('delete-me.xlsx', target.id, '2026-12');
  const reportId = Number(report.lastInsertRowid);
  renewalDb
    .prepare('INSERT INTO renewal_subject_detail (report_id, student_id, student_name) VALUES (?, ?, ?)')
    .run(reportId, 's-del-1', '待删明细');
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_fact (owner_id, report_id, report_code, stat_month, metric_key, dim_type, dim_value, value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(target.id, reportId, 'rpt-del', '2026-12', 'm', 'total', '', 1);
  renewalDb.prepare('INSERT INTO renewal_metric_sync (owner_id, report_code) VALUES (?, ?)').run(target.id, 'rpt-del');
  renewalDb
    .prepare('INSERT INTO renewal_ops_target (owner_id, stat_month, target_value) VALUES (?, ?, ?)')
    .run(target.id, '2026-12', 10);
  renewalDb
    .prepare('INSERT INTO sso_credential (user_id, account, password_enc) VALUES (?, ?, ?)')
    .run(target.id, 'delete-target', 'enc');

  const controlReport = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, uploaded_by, stat_month) VALUES (?, ?, ?)')
    .run('keep-me.xlsx', control.id, '2026-12');
  const controlReportId = Number(controlReport.lastInsertRowid);
  renewalDb
    .prepare(
      'INSERT INTO renewal_metric_fact (owner_id, report_id, report_code, stat_month, metric_key, dim_type, dim_value, value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(control.id, controlReportId, 'rpt-keep', '2026-12', 'm', 'total', '', 1);

  const sessionDir = userSessionDir(target.id);
  fs.mkdirSync(sessionDir, { recursive: true });
  fs.writeFileSync(path.join(sessionDir, 'bi-session.json'), '{}');

  const res = await req('DELETE', '/api/admin/users/' + target.id, {
    token: adminToken,
    body: { password: ADMIN_PASS },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.success, true);

  assert.equal(db.prepare('SELECT id FROM users WHERE id = ?').get(target.id), undefined);
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM students WHERE user_id = ?').get(target.id)! as { n: number }).n,
    0,
  );
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM settings_user WHERE user_id = ?').get(target.id)! as { n: number }).n,
    0,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_report WHERE uploaded_by = ?').get(target.id)! as {
        n: number;
      }
    ).n,
    0,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_subject_detail WHERE report_id = ?').get(reportId)! as {
        n: number;
      }
    ).n,
    0,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_metric_fact WHERE owner_id = ?').get(target.id)! as {
        n: number;
      }
    ).n,
    0,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_metric_sync WHERE owner_id = ?').get(target.id)! as {
        n: number;
      }
    ).n,
    0,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_ops_target WHERE owner_id = ?').get(target.id)! as {
        n: number;
      }
    ).n,
    0,
  );
  assert.equal(
    (renewalDb.prepare('SELECT COUNT(*) AS n FROM sso_credential WHERE user_id = ?').get(target.id)! as { n: number })
      .n,
    0,
  );
  assert.equal(fs.existsSync(sessionDir), false, '账号会话目录也要删掉');

  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM students WHERE user_id = ?').get(control.id)! as { n: number }).n,
    1,
  );
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM settings_user WHERE user_id = ?').get(control.id)! as { n: number }).n,
    1,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_report WHERE uploaded_by = ?').get(control.id)! as {
        n: number;
      }
    ).n,
    1,
  );
  assert.equal(
    (
      renewalDb.prepare('SELECT COUNT(*) AS n FROM renewal_metric_fact WHERE owner_id = ?').get(control.id)! as {
        n: number;
      }
    ).n,
    1,
  );

  const oldTokenAfter = await req('GET', '/api/auth/me', { token: target.token });
  assert.equal(oldTokenAfter.status, 401);
  assert.equal((await login('delete-target', 'DeleteTarget123!')).status, 401);
  assert.equal((await req('GET', '/api/auth/me', { token: control.token })).status, 200);
});
