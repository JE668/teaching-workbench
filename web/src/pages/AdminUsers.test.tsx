import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import AdminUsers from './AdminUsers';
import { api } from '../api/client';
import { renderWithProviders } from '../test/test-utils';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'admin', role: 'admin' } }),
}));

vi.mock('../api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

type Role = 'admin' | 'user';

interface AdminUserRow {
  id: number;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
}

const currentAdmin: AdminUserRow = {
  id: 1,
  username: 'admin',
  role: 'admin',
  disabled: false,
  createdAt: '2026-01-02T08:00:00.000Z',
};

const teacher: AdminUserRow = {
  id: 2,
  username: 'teacher',
  role: 'user',
  disabled: false,
  createdAt: '2026-02-03T08:00:00.000Z',
};

const newTeacher: AdminUserRow = {
  id: 3,
  username: 'newteacher',
  role: 'admin',
  disabled: false,
  createdAt: '2026-03-04T08:00:00.000Z',
};

function teacherRow(): HTMLElement {
  return screen.getByText('teacher').closest('tr') as HTMLElement;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.get).mockResolvedValue({ users: [currentAdmin, teacher] });
});

describe('AdminUsers 账号管理页', () => {
  it('加载账号列表，当前管理员不能降级或停用自己', async () => {
    renderWithProviders(<AdminUsers />);
    expect(screen.getByText('正在加载账号…')).toBeInTheDocument();
    await screen.findByText('teacher');

    expect(api.get).toHaveBeenCalledWith('/admin/users');
    expect(screen.getByRole('combobox', { name: '修改 admin 的角色' })).toBeDisabled();
    const select = screen.getByRole('combobox', { name: '修改 teacher 的角色' });
    expect(select).toHaveValue('user');
    expect(select).not.toBeDisabled();

    const adminRow = screen.getByText('admin').closest('tr') as HTMLElement;
    expect(within(adminRow).getByText('当前账号')).toBeInTheDocument();
    expect(within(adminRow).getByRole('button', { name: '停用' })).toBeDisabled();
  });

  it('新建账号并提交用户名、密码与角色', async () => {
    vi.mocked(api.post).mockResolvedValue({ user: newTeacher });
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    fireEvent.click(screen.getByRole('button', { name: '新建账号' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^用户名/), { target: { value: 'newteacher' } });
    fireEvent.change(within(dialog).getByLabelText(/^初始密码/), { target: { value: 'testpass123' } });
    fireEvent.change(within(dialog).getByLabelText(/^角色/), { target: { value: 'admin' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '创建账号' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/admin/users', {
        username: 'newteacher',
        password: 'testpass123',
        role: 'admin',
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '修改 newteacher 的角色' })).toHaveValue('admin'),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('新建账号时前端会拦住过短的密码，不调用接口', async () => {
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    fireEvent.click(screen.getByRole('button', { name: '新建账号' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^用户名/), { target: { value: 'newteacher' } });
    fireEvent.change(within(dialog).getByLabelText(/^初始密码/), { target: { value: '123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '创建账号' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('密码长度至少 6 位');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('修改角色后按返回的用户更新下拉框', async () => {
    vi.mocked(api.patch).mockResolvedValue({ user: { ...teacher, role: 'admin' } });
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    fireEvent.change(screen.getByRole('combobox', { name: '修改 teacher 的角色' }), {
      target: { value: 'admin' },
    });
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/admin/users/2/role', { role: 'admin' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '修改 teacher 的角色' })).toHaveValue('admin'));
  });

  it('修改角色被服务端拒绝时显示原因并保持原角色', async () => {
    vi.mocked(api.patch).mockRejectedValue(new Error('至少需要保留一名可用的管理员'));
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    fireEvent.change(screen.getByRole('combobox', { name: '修改 teacher 的角色' }), {
      target: { value: 'admin' },
    });
    await waitFor(() => expect(screen.getByText('至少需要保留一名可用的管理员')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('combobox', { name: '修改 teacher 的角色' })).toHaveValue('user'));
  });

  it('重置密码先校验两次输入，成功后才提交新密码', async () => {
    vi.mocked(api.post).mockResolvedValue({ success: true });
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    fireEvent.click(within(teacherRow()).getByRole('button', { name: '重置密码' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^新密码/), { target: { value: 'resetpass123' } });
    fireEvent.change(within(dialog).getByLabelText(/^确认新密码/), { target: { value: 'different' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认重置' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('两次输入的新密码不一致');
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/^确认新密码/), { target: { value: 'resetpass123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认重置' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/admin/users/2/reset-password', { newPassword: 'resetpass123' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('停用账号经过二次确认，成功后状态和按钮同步更新', async () => {
    vi.mocked(api.patch).mockResolvedValue({ user: { ...teacher, disabled: true } });
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    fireEvent.click(within(teacherRow()).getByRole('button', { name: '停用' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/将无法登录/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '确认停用' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/admin/users/2/disabled', { disabled: true }),
    );
    await waitFor(() => expect(within(teacherRow()).getByText('已停用')).toBeInTheDocument());
    expect(within(teacherRow()).getByRole('button', { name: '启用' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('删除账号要输入当前管理员密码确认，成功后移除该行', async () => {
    vi.mocked(api.delete).mockResolvedValue({ success: true });
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    const adminRow = screen.getByText('admin').closest('tr') as HTMLElement;
    expect(within(adminRow).getByRole('button', { name: '删除' })).toBeDisabled();

    fireEvent.click(within(teacherRow()).getByRole('button', { name: '删除' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/将彻底删除 teacher/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('请输入当前管理员密码');
    expect(api.delete).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/^当前管理员密码/), { target: { value: 'admin-pass-123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/admin/users/2', { password: 'admin-pass-123' }));
    await waitFor(() => expect(screen.queryByText('teacher')).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('删除账号被服务端拒绝时显示原因，账号仍留在列表里', async () => {
    vi.mocked(api.delete).mockRejectedValue(new Error('当前管理员密码不正确'));
    renderWithProviders(<AdminUsers />);
    await screen.findByText('teacher');

    fireEvent.click(within(teacherRow()).getByRole('button', { name: '删除' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^当前管理员密码/), { target: { value: 'wrong-pass' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('当前管理员密码不正确');
    expect(screen.getByText('teacher')).toBeInTheDocument();
  });
});
