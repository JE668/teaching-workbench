import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { Outlet } from 'react-router-dom';
import App from './App';

/**
 * App 冒烟测试：验证「未登录 → 跳登录」「已登录 → 进布局」「未知路由 → 回首页」三条壳层行为。
 * 各页面本身已被单独测过，这里把它们换成占位实现，只关心路由与守卫。
 */

const pauth = vi.hoisted(() => ({
  isAuthenticated: false,
  user: null as null | { id: number; username: string; role?: 'admin' | 'user' },
}));

vi.mock('./context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    isAuthenticated: pauth.isAuthenticated,
    user: pauth.user,
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}));

vi.mock('./hooks/usePreferences', () => ({ usePreferences: () => ({ preferences: null, loading: false }) }));
vi.mock('./lib/serviceWorker', () => ({ onAppUpdated: () => () => {} }));
vi.mock('./hooks/useKeyboardShortcuts', () => ({ useKeyboardShortcuts: () => {} }));

vi.mock('./components/ui/Toast', () => ({
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));

vi.mock('./components/ui/CommandPalette', () => ({
  CommandPalette: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div data-testid="palette" /> : null),
}));

vi.mock('./components/Layout', () => ({
  default: () => (
    <div data-testid="layout">
      <Outlet />
    </div>
  ),
}));

vi.mock('./pages/Login', () => ({ default: () => <div>登录页占位</div> }));
vi.mock('./pages/Dashboard', () => ({ default: () => <div>首页占位</div> }));
vi.mock('./pages/Students', () => ({ default: () => <div>学生列表占位</div> }));
vi.mock('./pages/AdminUsers', () => ({ default: () => <div>账号管理占位</div> }));

describe('App 壳层路由', () => {
  beforeEach(() => {
    pauth.isAuthenticated = false;
    pauth.user = null;
    window.history.pushState({}, '', '/');
  });

  it('未登录访问首页会被重定向到登录页', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByText('登录页占位')).toBeInTheDocument());
    expect(window.location.pathname).toBe('/login');
  });

  it('已登录停在首页时渲染布局与首页内容', async () => {
    pauth.isAuthenticated = true;
    render(<App />);
    await waitFor(() => expect(screen.getByText('首页占位')).toBeInTheDocument());
    expect(screen.getByTestId('layout')).toBeInTheDocument();
  });

  it('已登录访问未知路径会回落到首页', async () => {
    pauth.isAuthenticated = true;
    window.history.pushState({}, '', '/not-a-real-page');
    render(<App />);
    await waitFor(() => expect(screen.getByText('首页占位')).toBeInTheDocument());
    expect(window.location.pathname).toBe('/');
  });

  it('管理员访问 /admin/users 会进入账号管理页', async () => {
    pauth.isAuthenticated = true;
    pauth.user = { id: 1, username: 'admin', role: 'admin' };
    window.history.pushState({}, '', '/admin/users');
    render(<App />);
    await waitFor(() => expect(screen.getByText('账号管理占位')).toBeInTheDocument());
    expect(window.location.pathname).toBe('/admin/users');
  });

  it('普通用户访问 /admin/users 会被重定向回首页', async () => {
    pauth.isAuthenticated = true;
    pauth.user = { id: 2, username: 'teacher', role: 'user' };
    window.history.pushState({}, '', '/admin/users');
    render(<App />);
    await waitFor(() => expect(screen.getByText('首页占位')).toBeInTheDocument());
    expect(screen.queryByText('账号管理占位')).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });
});
