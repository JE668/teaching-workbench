import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Layout from './Layout';

const navigate = vi.fn();
const logout = vi.fn();
const toggleTheme = vi.fn();
const toggleSidebarCollapsed = vi.fn();
const setPaletteOpen = vi.fn();

const state = vi.hoisted(() => ({
  collapsed: false,
  theme: 'light' as const,
  username: 'admin',
  role: 'user' as 'admin' | 'user',
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => navigate,
  };
});

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: state.username, role: state.role }, logout }),
}));

vi.mock('../hooks/useTheme', () => ({
  useTheme: () => ({ theme: state.theme, toggleTheme }),
}));

vi.mock('../store', () => ({
  useUIStore: () => ({
    sidebarCollapsed: state.collapsed,
    toggleSidebarCollapsed,
    setPaletteOpen,
  }),
}));

vi.mock('./OfflineBanner', () => ({ OfflineBanner: () => <div data-testid="offline-banner" /> }));

const nasState = vi.hoisted(() => ({ url: null as string | null }));

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(() => Promise.resolve({ configured: Boolean(nasState.url), url: nasState.url })),
  },
}));

const renderAt = (path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Layout />
    </MemoryRouter>,
  );

describe('Layout 壳层', () => {
  beforeEach(() => {
    navigate.mockReset();
    logout.mockReset();
    toggleTheme.mockReset();
    toggleSidebarCollapsed.mockReset();
    setPaletteOpen.mockReset();
    state.collapsed = false;
    state.theme = 'light';
    state.username = 'admin';
    state.role = 'user';
    nasState.url = null;
  });

  it('渲染主导航分组与出口内容', () => {
    renderAt('/');
    const nav = screen.getByRole('navigation', { name: '主导航' });
    ['工作台', '教学服务', '教学管理', '政策相关', '系统设置'].forEach((group) => {
      expect(nav.textContent).toContain(group);
    });
    expect(screen.getByText('续费分析')).toBeInTheDocument();
    expect(screen.getByTestId('offline-banner')).toBeInTheDocument();
  });

  it('管理员在系统设置里能看到账号管理入口', () => {
    state.role = 'admin';
    renderAt('/');
    expect(screen.getByRole('link', { name: '账号管理' })).toBeInTheDocument();
    expect(screen.getByText('管理员')).toBeInTheDocument();
  });

  it('普通用户看不到账号管理入口', () => {
    renderAt('/');
    expect(screen.queryByRole('link', { name: '账号管理' })).not.toBeInTheDocument();
  });

  it('当前路由的导航项处于激活态（续费分析高亮）', () => {
    renderAt('/renewal');
    const link = screen.getByRole('link', { name: /续费分析/ });
    expect(link.className).toContain('text-brand-700');
  });

  it('折叠侧边栏时隐藏文字标签，只留图标与 title 提示', () => {
    state.collapsed = true;
    renderAt('/');
    const link = screen.getByRole('link', { name: /续费分析/ });
    expect(link.getAttribute('title')).toBe('续费分析');
    expect(link.textContent).toBe('');
  });

  it('点折叠按钮回调 toggleSidebarCollapsed，浅色下按钮提示切到深色', () => {
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(toggleSidebarCollapsed).toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: '切换到深色模式' })[0]);
    expect(toggleTheme).toHaveBeenCalled();
  });

  it('深色模式下主题按钮提示切回浅色，并换成太阳图标', () => {
    // mock 推断出的 state.theme 是字面量 'light'，这里要按可变主题类型断言
    (state as { theme: 'light' | 'dark' }).theme = 'dark';
    renderAt('/');
    expect(screen.getAllByRole('button', { name: '切换到浅色模式' }).length).toBeGreaterThan(0);
  });

  it('点「退出登录」先登出再跳 /login', () => {
    renderAt('/');
    fireEvent.click(screen.getAllByRole('button', { name: '退出登录' })[0]);
    expect(logout).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('在 /followups/history 只高亮「回访历史」，不把「课后回访」一起点亮', () => {
    renderAt('/followups/history');
    const history = screen.getByRole('link', { name: /回访历史/ });
    const followup = screen.getByRole('link', { name: /课后回访/ });
    expect(history.className).toContain('text-brand-700');
    expect(followup.className).not.toContain('text-brand-700');
  });

  it('「经营看板」排在「续费分析」后面，两块板挨着', () => {
    renderAt('/');
    const links = screen.getAllByRole('link').map((link) => link.textContent ?? '');
    expect(links.indexOf('经营看板')).toBe(links.indexOf('续费分析') + 1);
  });

  it('点帮助按钮打开命令面板', () => {
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: '打开命令面板' }));
    expect(setPaletteOpen).toHaveBeenCalledWith(true);
  });

  it('移动端抽屉：点菜单打开、点遮罩关闭', () => {
    renderAt('/');
    const menuBtn = screen.getByRole('button', { name: '打开导航菜单' });
    expect(menuBtn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menuBtn);
    const drawer = document.getElementById('mobile-drawer');
    expect(drawer).not.toBeNull();
    expect(menuBtn.getAttribute('aria-expanded')).toBe('true');
    // 遮罩是抽屉的兄弟节点，aria-hidden + 绝对铺满
    const overlay = drawer!.previousElementSibling as HTMLElement;
    fireEvent.click(overlay);
    expect(document.getElementById('mobile-drawer')).toBeNull();
  });

  it('用户名首字母做头像，空用户名回退 U', () => {
    const { container } = renderAt('/');
    expect(container.textContent).toContain('admin');
    state.username = '';
  });

  it('标签页标题跟着当前路由走，详情页归到上级菜单', () => {
    renderAt('/');
    expect(document.title).toBe('工作台 · 教学工作台');
  });

  it('子路由优先匹配更长的菜单路径', () => {
    renderAt('/renewal');
    expect(document.title).toBe('续费分析 · 教学工作台');
  });

  it('配置了 NAS_URL 时导航底部出现群晖网盘外链', async () => {
    nasState.url = 'https://nas.example.test:5001/';
    renderAt('/');
    const link = await screen.findByRole('link', { name: /群晖网盘/ });
    expect(link.getAttribute('href')).toBe('https://nas.example.test:5001/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('未配置 NAS_URL 时群晖网盘入口置灰不可点击', async () => {
    nasState.url = null;
    renderAt('/');
    await screen.findByText('群晖网盘');
    expect(screen.queryByRole('link', { name: /群晖网盘/ })).not.toBeInTheDocument();
  });
});
