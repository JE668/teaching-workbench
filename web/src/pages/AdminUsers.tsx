import { useEffect, useState } from 'react';
import { KeyRound, RefreshCw, ShieldCheck, Trash2, UserPlus, Users as UsersIcon } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Input, Select } from '../components/ui/Field';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/Table';
import { useToast } from '../components/ui/Toast';
import type { UserRole } from '../types/index';

interface AdminUser {
  id: number;
  username: string;
  role: UserRole;
  disabled: boolean;
  createdAt: string;
}

const ROLE_OPTIONS = [
  { value: 'user', label: '普通用户' },
  { value: 'admin', label: '管理员' },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试';
}

function formatCreatedAt(value: string): string {
  return value ? value.slice(0, 10) : '—';
}

/**
 * 管理员 · 账号管理。
 *
 * 公开注册默认关闭，账号由这里创建。日常用停用保留数据；确需彻底删除时
 * 必须再次输入当前管理员自己的密码，删除会清空该账号的业务、同步数据与登录态。
 * 页面能否进入由 App 的 AdminRoute 控制，接口权限由服务端 requireAdmin 兜底。
 */
export default function AdminUsers() {
  const { user: currentUser } = useAuth();
  const { success: showSuccess, error: showError } = useToast();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadCount, setReloadCount] = useState(0);

  // 首次进入与点「刷新」都只打这一个接口；切换账号不会在组件内发生。
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get<{ users: AdminUser[] }>('/admin/users')
      .then((result) => {
        if (cancelled) return;
        setUsers(result.users ?? []);
        setLoadError('');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = errorMessage(error);
        setLoadError(message);
        showError('加载账号列表失败', message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadCount, showError]);

  // —— 新建账号 ——
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ username: '', password: '', role: 'user' as UserRole });
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  function openCreate() {
    setCreateForm({ username: '', password: '', role: 'user' });
    setCreateError('');
    setCreateOpen(true);
  }

  async function handleCreate() {
    const username = createForm.username.trim();
    const password = createForm.password;
    if (username.length < 2 || username.length > 32) {
      setCreateError('用户名长度需在 2-32 位之间');
      return;
    }
    if (!/^[\w\u4e00-\u9fa5.-]+$/.test(username)) {
      setCreateError('用户名只能包含中文、字母、数字、下划线、连字符和点');
      return;
    }
    if (password.length < 6) {
      setCreateError('密码长度至少 6 位');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const result = await api.post<{ user: AdminUser }>('/admin/users', {
        username,
        password,
        role: createForm.role,
      });
      setUsers((previous) => [...previous, result.user]);
      setCreateOpen(false);
      showSuccess(`账号 ${result.user.username} 已创建`);
    } catch (error: unknown) {
      setCreateError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  // —— 修改角色 ——
  const [pendingRoleId, setPendingRoleId] = useState<number | null>(null);

  async function handleRoleChange(target: AdminUser, role: UserRole) {
    if (role === target.role) return;
    setPendingRoleId(target.id);
    try {
      const result = await api.patch<{ user: AdminUser }>(`/admin/users/${target.id}/role`, { role });
      setUsers((previous) => previous.map((item) => (item.id === target.id ? result.user : item)));
      showSuccess(`已将 ${target.username} 的角色调整为${role === 'admin' ? '管理员' : '普通用户'}`);
    } catch (error: unknown) {
      showError('修改角色失败', errorMessage(error));
    } finally {
      setPendingRoleId(null);
    }
  }

  // —— 重置密码 ——
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [resetForm, setResetForm] = useState({ password: '', confirm: '' });
  const [resetError, setResetError] = useState('');
  const [resetting, setResetting] = useState(false);

  function openReset(target: AdminUser) {
    setResetTarget(target);
    setResetForm({ password: '', confirm: '' });
    setResetError('');
  }

  async function handleReset() {
    if (!resetTarget) return;
    if (resetForm.password.length < 6) {
      setResetError('新密码长度至少 6 位');
      return;
    }
    if (resetForm.password !== resetForm.confirm) {
      setResetError('两次输入的新密码不一致');
      return;
    }
    setResetting(true);
    setResetError('');
    try {
      await api.post(`/admin/users/${resetTarget.id}/reset-password`, { newPassword: resetForm.password });
      showSuccess(`已重置 ${resetTarget.username} 的密码`);
      setResetTarget(null);
    } catch (error: unknown) {
      setResetError(errorMessage(error));
    } finally {
      setResetting(false);
    }
  }

  // —— 停用 / 重新启用 ——
  const [toggleTarget, setToggleTarget] = useState<AdminUser | null>(null);
  const [toggling, setToggling] = useState(false);

  async function handleToggleDisabled() {
    if (!toggleTarget) return;
    const nextDisabled = !toggleTarget.disabled;
    setToggling(true);
    try {
      const result = await api.patch<{ user: AdminUser }>(`/admin/users/${toggleTarget.id}/disabled`, {
        disabled: nextDisabled,
      });
      setUsers((previous) => previous.map((item) => (item.id === toggleTarget.id ? result.user : item)));
      showSuccess(nextDisabled ? `已停用 ${toggleTarget.username}` : `已启用 ${toggleTarget.username}`);
      setToggleTarget(null);
    } catch (error: unknown) {
      showError(nextDisabled ? '停用账号失败' : '启用账号失败', errorMessage(error));
    } finally {
      setToggling(false);
    }
  }

  // —— 删除账号（需当前管理员密码）——
  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  function openDelete(target: AdminUser) {
    setDeleteTarget(target);
    setDeletePassword('');
    setDeleteError('');
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    if (!deletePassword) {
      setDeleteError('请输入当前管理员密码');
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await api.delete(`/admin/users/${deleteTarget.id}`, { password: deletePassword });
      setUsers((previous) => previous.filter((item) => item.id !== deleteTarget.id));
      showSuccess(`已删除账号 ${deleteTarget.username}`);
      setDeleteTarget(null);
      setDeletePassword('');
    } catch (error: unknown) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">
            <ShieldCheck className="text-brand-500" size={22} />
            账号管理
          </h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            创建账号、调整角色、重置密码、停用或删除账号。公开注册默认关闭。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setReloadCount((count) => count + 1)} loading={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            刷新
          </Button>
          <Button variant="primary" size="sm" icon={<UserPlus size={14} />} onClick={openCreate}>
            新建账号
          </Button>
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          停用会保留历史数据，可随时重新启用。删除账号不可恢复：会同时清空该账号的全部业务与同步数据，需输入当前管理员密码确认。
        </p>
      </div>

      <Card>
        <CardHeader
          title="全部账号"
          description={`共 ${users.length} 个账号`}
          icon={<UsersIcon className="h-5 w-5 text-brand-500" />}
        />
        <div className="border-t border-neutral-100 dark:border-slate-800">
          {loadError && users.length === 0 && !loading ? (
            <div className="p-8 text-center text-sm text-red-600 dark:text-red-400" role="alert">
              <p>加载账号列表失败：{loadError}</p>
              <Button className="mt-3" variant="outline" size="sm" onClick={() => setReloadCount((count) => count + 1)}>
                重试
              </Button>
            </div>
          ) : loading && users.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500" role="status">
              正在加载账号…
            </div>
          ) : users.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">暂无账号，点击右上角「新建账号」开始。</div>
          ) : (
            <Table className="min-w-[760px]">
              <TableHeader>
                <TableRow>
                  <TableHead>账号</TableHead>
                  <TableHead>角色</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>创建时间</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((item) => {
                  const isSelf = currentUser?.id === item.id;
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="font-medium text-slate-800 dark:text-slate-100">
                          {item.username}
                          {isSelf && (
                            <span className="ml-2 text-xs font-normal text-brand-600 dark:text-brand-300">
                              当前账号
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">ID {item.id}</div>
                      </TableCell>
                      <TableCell>
                        <Select
                          aria-label={`修改 ${item.username} 的角色`}
                          value={item.role}
                          options={ROLE_OPTIONS}
                          disabled={isSelf || pendingRoleId === item.id}
                          title={isSelf ? '不能降级当前登录的管理员账号' : undefined}
                          className="h-9 w-32 text-xs"
                          onChange={(event) => void handleRoleChange(item, event.target.value as UserRole)}
                        />
                      </TableCell>
                      <TableCell>
                        <Badge variant={item.disabled ? 'danger' : 'success'}>
                          {item.disabled ? '已停用' : '正常'}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-slate-500 dark:text-slate-400">
                        {formatCreatedAt(item.createdAt)}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            icon={<KeyRound className="h-3.5 w-3.5" />}
                            onClick={() => openReset(item)}
                          >
                            重置密码
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isSelf}
                            title={isSelf ? '不能停用当前登录的账号' : undefined}
                            onClick={() => setToggleTarget(item)}
                          >
                            {item.disabled ? '启用' : '停用'}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/30"
                            disabled={isSelf || item.username === '__catalog__'}
                            title={
                              isSelf
                                ? '不能删除当前登录的账号'
                                : item.username === '__catalog__'
                                  ? '系统内置账号不能删除'
                                  : undefined
                            }
                            onClick={() => openDelete(item)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            删除
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </Card>

      <Modal
        open={createOpen}
        onClose={() => {
          if (!creating) setCreateOpen(false);
        }}
        title="新建账号"
        description="管理员创建账号不受公开注册开关影响。"
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={creating}>
              取消
            </Button>
            <Button variant="primary" loading={creating} onClick={() => void handleCreate()}>
              创建账号
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreate();
          }}
        >
          {createError && (
            <div
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
              role="alert"
            >
              {createError}
            </div>
          )}
          <Input
            label="用户名"
            required
            value={createForm.username}
            onChange={(event) => setCreateForm((form) => ({ ...form, username: event.target.value }))}
            placeholder="2-32 位中文、字母、数字、下划线、连字符或点"
            autoComplete="off"
          />
          <Input
            label="初始密码"
            required
            type="password"
            value={createForm.password}
            onChange={(event) => setCreateForm((form) => ({ ...form, password: event.target.value }))}
            placeholder="至少 6 位"
            autoComplete="new-password"
          />
          <Select
            label="角色"
            value={createForm.role}
            options={ROLE_OPTIONS}
            onChange={(event) => setCreateForm((form) => ({ ...form, role: event.target.value as UserRole }))}
          />
        </form>
      </Modal>

      <Modal
        open={resetTarget !== null}
        onClose={() => {
          if (!resetting) setResetTarget(null);
        }}
        title="重置密码"
        description={
          resetTarget ? `为 ${resetTarget.username} 设置新密码。重置后该账号所有已登录会话会立即失效。` : undefined
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setResetTarget(null)} disabled={resetting}>
              取消
            </Button>
            <Button variant="primary" loading={resetting} onClick={() => void handleReset()}>
              确认重置
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleReset();
          }}
        >
          {resetError && (
            <div
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
              role="alert"
            >
              {resetError}
            </div>
          )}
          <Input
            label="新密码"
            required
            type="password"
            value={resetForm.password}
            onChange={(event) => setResetForm((form) => ({ ...form, password: event.target.value }))}
            placeholder="至少 6 位"
            autoComplete="new-password"
          />
          <Input
            label="确认新密码"
            required
            type="password"
            value={resetForm.confirm}
            onChange={(event) => setResetForm((form) => ({ ...form, confirm: event.target.value }))}
            autoComplete="new-password"
          />
        </form>
      </Modal>

      <ConfirmDialog
        open={toggleTarget !== null}
        title={toggleTarget?.disabled ? '启用账号' : '停用账号'}
        description={
          toggleTarget
            ? toggleTarget.disabled
              ? `重新启用后，${toggleTarget.username} 可以再次登录（需要重新输入密码）。`
              : `停用后，${toggleTarget.username} 将无法登录，已登录的会话会立即失效。其历史数据会保留，可随时重新启用。`
            : undefined
        }
        confirmText={toggleTarget?.disabled ? '确认启用' : '确认停用'}
        danger={!toggleTarget?.disabled}
        loading={toggling}
        onConfirm={() => void handleToggleDisabled()}
        onCancel={() => {
          if (!toggling) setToggleTarget(null);
        }}
      />

      <Modal
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="删除账号"
        description={deleteTarget ? `将彻底删除 ${deleteTarget.username} 及其全部数据，此操作不可恢复。` : undefined}
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              取消
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void handleDelete()}>
              确认删除
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleDelete();
          }}
        >
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            删除后，该账号的同步批次、看板数据、同步登录态与个人设置都会被清空，且不可恢复。其他账号的数据不受影响。
          </div>
          {deleteError && (
            <div
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
              role="alert"
            >
              {deleteError}
            </div>
          )}
          <Input
            label="当前管理员密码"
            required
            type="password"
            value={deletePassword}
            onChange={(event) => setDeletePassword(event.target.value)}
            placeholder="请输入你自己的登录密码以确认"
            autoComplete="current-password"
            autoFocus
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            账号日常不用时建议先「停用」保留数据；只有确认不再需要该账号的数据时才删除。
          </p>
        </form>
      </Modal>
    </div>
  );
}
