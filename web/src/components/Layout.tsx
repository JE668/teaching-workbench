import { useEffect, useState } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  MessageSquarePlus,
  History,
  Eye,
  BookOpen,
  CalendarRange,
  BarChart3,
  LogOut,
  GraduationCap,
  Sparkles,
  Menu,
  X,
  Settings as SettingsIcon,
  FileUp,
  TrendingUp,
  NotebookPen,
  Activity,
  DatabaseZap,
  Library,
  GraduationCap as GraduationCapIcon,
  TrendingUp as TrendingUpIcon,
  Bell,
  HelpCircle,
  Moon,
  Sun,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cn } from '../lib/utils';
import { OfflineBanner } from './OfflineBanner';
import { useUIStore } from '../store';
import { useTheme } from '../hooks/useTheme';

const navItems = [
  { to: '/', label: '工作台', icon: LayoutDashboard, end: true },
  { to: '/students', label: '学生管理', icon: Users },
  { to: '/followups', label: '课后回访', icon: MessageSquarePlus },
  { to: '/followups/history', label: '回访历史', icon: History },
  { to: '/observations', label: '听评课', icon: Eye },
  { to: '/catalog', label: '课程目录', icon: BookOpen },
  { to: '/reports', label: '月度总结规划', icon: CalendarRange },
  { to: '/lesson-planner', label: 'AI 备课助手', icon: NotebookPen },
  { to: '/review', label: '教学复盘', icon: Activity },
  { to: '/teaching-data', label: '教学数据提取', icon: DatabaseZap },
  { to: '/volunteer', label: '志愿填报模拟', icon: GraduationCapIcon },
  { to: '/knowledge', label: '教研知识库', icon: Library },
  { to: '/ai-metrics', label: 'AI 指标看板', icon: BarChart3 },
  { to: '/renewal/upload', label: '续费上传', icon: FileUp, end: true },
  { to: '/renewal', label: '续费看板', icon: TrendingUpIcon, end: true },
  { to: '/settings', label: '设置', icon: SettingsIcon },
];

// 导航分组
const navGroups = [
  {
    label: '核心教学',
    items: navItems.slice(0, 7), // 工作台到听评课
  },
  {
    label: '教学规划',
    items: navItems.slice(7, 12), // 课程目录到教学数据提取
  },
  {
    label: '招生志愿',
    items: navItems.slice(12, 14), // 志愿填报到知识库
  },
  {
    label: '数据分析',
    items: navItems.slice(14, 16), // AI指标到续费
  },
  {
    label: '系统',
    items: navItems.slice(16), // 设置
  },
];

function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const { sidebarCollapsed, toggleSidebarCollapsed } = useUIStore();

  // 路由变化时关闭移动端抽屉
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const initial = user?.username?.charAt(0).toUpperCase() || 'U';

  // 侧边栏内容
  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-neutral-200">
      {/* 品牌区域 */}
      <div className="flex items-center gap-3 px-4 py-4 border-b border-neutral-100">
        {!sidebarCollapsed && (
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 via-violet-600 to-purple-600 shadow-lg">
            <GraduationCap className="h-5 w-5 text-white" />
            <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-400 ring-2 ring-white">
              <Sparkles className="h-2 w-2 text-white" />
            </span>
          </div>
        )}
        {!sidebarCollapsed && (
          <div className="min-w-0 flex-1 overflow-hidden">
            <h1 className="truncate text-sm font-bold tracking-tight text-slate-800">教学工作台</h1>
            <p className="truncate text-[11px] text-slate-400">1对1教师服务系统</p>
          </div>
        )}
        <button
          onClick={toggleSidebarCollapsed}
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors',
            'text-slate-400 hover:bg-neutral-100 hover:text-slate-600',
            sidebarCollapsed && 'rotate-180'
          )}
          aria-label={sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      </div>

      {/* 导航菜单 */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3" role="navigation" aria-label="主导航">
        {navGroups.map((group, groupIndex) => (
          <div key={group.label} className="animate-slide-up" style={{ animationDelay: `${groupIndex * 50}ms` }}>
            {!sidebarCollapsed && (
              <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {group.label}
              </p>
            )}
            {group.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2',
                    isActive
                      ? 'bg-gradient-to-r from-brand-50 to-violet-50 text-brand-700 shadow-sm'
                      : 'text-slate-500 hover:bg-neutral-50 hover:text-slate-800'
                  )
                }
                title={sidebarCollapsed ? label : undefined}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute -left-3 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-gradient-to-b from-brand-500 to-violet-600" />
                    )}
                    <Icon
                      className={cn(
                        'h-[18px] w-[18px] shrink-0 transition-colors',
                        isActive ? 'text-brand-600' : 'text-slate-400 group-hover:text-slate-600'
                      )}
                      aria-hidden="true"
                    />
                    {!sidebarCollapsed && <span className="truncate">{label}</span>}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      {/* 底部信息 */}
      <div className="border-t border-neutral-100 p-3">
        {!sidebarCollapsed && (
          <div className="mx-3 mb-3 rounded-xl bg-gradient-to-br from-slate-50 to-brand-50/60 p-3 ring-1 ring-neutral-100">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              <Sparkles className="h-3.5 w-3.5 text-brand-500" />
              SenseNova AI
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              回访内容由多模态大模型生成，支持图片理解
            </p>
          </div>
        )}

        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <div className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white shadow-soft',
            sidebarCollapsed && 'mx-auto'
          )}>
            {initial}
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-700">{user?.username || '用户'}</p>
              <p className="truncate text-[11px] text-slate-400">教师账号</p>
            </div>
          )}
          <button
            onClick={handleLogout}
            title="退出登录"
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
              'text-slate-400 hover:bg-red-50 hover:text-red-500',
              sidebarCollapsed && 'mx-auto'
            )}
            aria-label="退出登录"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-neutral-50 transition-all duration-300">
      {/* 顶部导航栏 - 桌面端隐藏，移动端显示 */}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-neutral-200/80 bg-white/80 px-4 py-3 backdrop-blur lg:hidden">
        <button
          onClick={() => setDrawerOpen(true)}
          aria-label="打开导航菜单"
          aria-expanded={drawerOpen}
          aria-controls="mobile-drawer"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors text-slate-600 hover:bg-neutral-100"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex-1 flex items-center justify-center">
          <span className="text-sm font-bold text-slate-800">教学工作台</span>
        </div>
        <div className="flex h-9 w-9 shrink-0" />
      </header>

      {/* 桌面端固定侧边栏 */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 transition-all duration-300 ease-in-out bg-white border-r border-neutral-200',
          'lg:block',
          sidebarCollapsed ? 'w-16' : 'w-64'
        )}
        aria-label="主导航"
      >
        {sidebarContent}
      </aside>

      {/* 侧边栏折叠状态下的悬浮提示 */}
      {sidebarCollapsed && (
        <div className="fixed inset-y-0 left-16 z-20 lg:block w-full h-screen bg-transparent" />
      )}

      {/* 移动端抽屉 */}
      {drawerOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm animate-fade-in lg:hidden"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside
            id="mobile-drawer"
            role="navigation"
            aria-label="导航菜单"
            className="fixed inset-y-0 left-0 z-50 w-[280px] animate-fade-in lg:hidden"
          >
            {sidebarContent}
          </aside>
        </>
      )}

      {/* 顶部工具栏 - 桌面端 */}
      <header className="hidden lg:sticky lg:top-0 lg:z-20 lg:flex lg:items-center lg:gap-4 lg:border-b lg:border-neutral-200/80 lg:bg-white/80 lg:px-6 lg:py-3 lg:backdrop-blur">
        <div className="flex-1" />
        <div className="flex items-center gap-2">
          {/* 主题切换 */}
          <button
            onClick={toggleTheme}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors text-slate-500 hover:bg-neutral-100 hover:text-slate-700"
            aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
          >
            {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>

          {/* 通知 */}
          <div className="relative">
            <button className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors text-slate-500 hover:bg-neutral-100 hover:text-slate-700">
              <Bell className="h-5 w-5" />
            </button>
          </div>

          {/* 帮助 */}
          <button className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors text-slate-500 hover:bg-neutral-100 hover:text-slate-700">
            <HelpCircle className="h-5 w-5" />
          </button>

          {/* 用户菜单 */}
          <div className="relative ml-2">
            <button
              className="flex items-center gap-2 rounded-xl px-3 py-2 transition-colors hover:bg-neutral-50"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-violet-600 text-sm font-semibold text-white shadow-soft">
                {user?.username?.charAt(0).toUpperCase() || 'U'}
              </div>
              <span className="text-sm font-medium text-slate-700 hidden sm:block">{user?.username}</span>
              <ChevronDown className="h-4 w-4 text-slate-400" />
            </button>
          </div>
        </div>
      </header>

      {/* 主内容区域 */}
      <main className="transition-all duration-300 lg:ml-64" style={{ marginLeft: sidebarCollapsed ? '4rem' : '16rem' }}>
        <div className="container animate-fade-in">
          <OfflineBanner />
          <Outlet />
        </div>
      </main>
    </div>
  );
}

export default Layout;