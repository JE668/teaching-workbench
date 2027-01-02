import { Suspense, useEffect, useState } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  MessageSquarePlus,
  History,
  Eye,
  BookOpen,
  CalendarDays,
  CalendarRange,
  BarChart3,
  LogOut,
  GraduationCap,
  Sparkles,
  Menu,
  Settings as SettingsIcon,
  NotebookPen,
  Activity,
  DatabaseZap,
  Library,
  GraduationCap as GraduationCapIcon,
  TrendingUp as TrendingUpIcon,
  PieChart as PieChartIcon,
  HelpCircle,
  Moon,
  Sun,
  ChevronLeft,
  ChevronDown,
  ClipboardList,
  HardDrive,
  ExternalLink,
  ShieldCheck,
  UserRoundCheck,
  Database,
  School,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { cn } from '../lib/utils';
import { OfflineBanner } from './OfflineBanner';
import { useUIStore } from '../store';
import { useTheme } from '../hooks/useTheme';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel } from './ui/DropdownMenu';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import { BackToTop } from './BackToTop';

const TODAY = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
const navItems = [
  { to: '/', label: '工作台', icon: LayoutDashboard, end: true },
  { to: '/students', label: '学生管理', icon: Users },
  // end: 不加的话 /followups 前缀会命中 /followups/history，点「回访历史」两项一起亮
  { to: '/followups', label: '课后回访', icon: MessageSquarePlus, end: true },
  { to: '/followups/history', label: '回访历史', icon: History },
  { to: '/observations', label: '听评课', icon: Eye },
  { to: '/observations-v2', label: '听评课（新版表）', icon: ClipboardList },
  { to: '/catalog', label: '课程目录', icon: BookOpen },
  { to: '/schedule', label: '课表', icon: CalendarDays },
  { to: '/reports', label: '月度总结规划', icon: CalendarRange },
  { to: '/lesson-planner', label: 'AI 备课助手', icon: NotebookPen },
  { to: '/review', label: '教学复盘', icon: Activity },
  { to: '/teaching-data', label: '教学数据提取', icon: DatabaseZap },
  { to: '/volunteer', label: '志愿填报模拟', icon: GraduationCapIcon },
  { to: '/knowledge', label: '教研知识库', icon: Library },
  { to: '/ai-metrics', label: 'AI 指标看板', icon: BarChart3 },
  { to: '/renewal', label: '续费分析', icon: TrendingUpIcon, end: true },
  { to: '/operations', label: '经营看板', icon: PieChartIcon, end: true },
  { to: '/manager-dashboard', label: '学管看板', icon: UserRoundCheck, end: true },
  { to: '/data-governance', label: '数据与口径', icon: Database, end: true },
  { to: '/school-distribution', label: '在读学校分布', icon: School, end: true },
  { to: '/settings', label: '设置', icon: SettingsIcon },
  { to: '/admin/users', label: '账号管理', icon: ShieldCheck },
];

// 导航分组（显式引用，避免 slice 下标漂移）
const byPath = (to: string) => navItems.find((n) => n.to === to)!;
const navGroups = [
  {
    label: '工作台',
    items: [byPath('/')], // 工作台（置顶，视觉上当入口）
  },
  {
    label: '教学服务',
    items: [
      '/students',
      '/followups',
      '/followups/history',
      '/schedule',
      '/catalog',
      '/reports',
      '/lesson-planner',
      '/knowledge',
    ].map(byPath), // 学生管理、课后回访、回访历史、课程目录、月度总结规划、AI 备课助手、教研知识库
  },
  {
    label: '教学管理',
    // 续费分析放到首位：它是运营每天开的第一块板（续生率/续科率/现金流），
    // 名称也从「续费看板」改成「续费分析」，避免和「经营看板」两个「看板」打架。
    // 经营看板紧跟续费分析：两块板是同一个月的两张脸（谁续了 / 收了多少钱），挨着放省得来回跳。
    items: [
      '/renewal',
      '/operations',
      '/manager-dashboard',
      '/school-distribution',
      '/data-governance',
      '/observations',
      '/observations-v2',
      '/review',
      '/teaching-data',
      '/ai-metrics',
    ].map(byPath), // 续费分析、经营看板、听评课、听评课（新版表）、教学复盘、教学数据提取、AI 指标看板
  },
  {
    label: '政策相关',
    items: [byPath('/volunteer')], // 志愿填报模拟
  },
  {
    label: '系统设置',
    items: [byPath('/settings')],
  },
];

/** 页面分包加载时的内容区占位：保留壳层，只让主内容显示骨架 */
function RouteContentFallback() {
  return (
    <div role="status" aria-label="页面加载中" className="animate-fade-in space-y-4">
      <div className="space-y-2">
        <div className="h-8 w-48 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-700/40" />
        <div className="h-4 w-72 max-w-full animate-pulse rounded bg-slate-200/50 dark:bg-slate-700/30" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="glass-surface h-28 animate-pulse rounded-2xl border"
            style={{ animationDelay: `${index * 80}ms` }}
          />
        ))}
      </div>
      <div className="glass-surface h-64 animate-pulse rounded-2xl border" />
      <span className="sr-only">加载中…</span>
    </div>
  );
}

function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const { sidebarCollapsed, toggleSidebarCollapsed, setPaletteOpen } = useUIStore();
  const isAdmin = user?.role === 'admin';
  // 群晖网盘入口：地址由部署机 .env 的 NAS_URL 提供，接口只返回当前登录用户可见的地址。
  const [nasUrl, setNasUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ configured: boolean; url: string | null }>('/nas/status')
      .then((res) => {
        if (!cancelled) setNasUrl(res.url || null);
      })
      .catch(() => {
        if (!cancelled) setNasUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  // 仅管理员能看到「账号管理」。普通用户的导航分组保持原样，不能靠直接输入 URL 进页（App 的 AdminRoute 也会拦）。
  const visibleNavGroups = isAdmin
    ? navGroups.map((group) =>
        group.label === '系统设置' ? { ...group, items: [...group.items, byPath('/admin/users')] } : group,
      )
    : navGroups;

  // 路由变化时关闭移动端抽屉，并回到页面顶部。
  // 不重置的话，从长看板点进详情页会停在半截，看起来像内容没加载出来。
  useEffect(() => {
    setDrawerOpen(false);
    if (window.scrollY > 0) window.scrollTo({ top: 0, left: 0 });

    // 标签页标题跟着当前页面走，开多个 tab 时不用逐个点开找
    const matched = navItems
      .filter((item) =>
        item.to === '/'
          ? location.pathname === '/'
          : location.pathname === item.to || location.pathname.startsWith(item.to + '/'),
      )
      .sort((a, b) => b.to.length - a.to.length)[0];
    document.title = matched ? `${matched.label} · 教学工作台` : '教学工作台';
  }, [location.pathname]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const initial = user?.username?.charAt(0).toUpperCase() || 'U';

  // 侧边栏内容
  const sidebarContent = (
    <div className="flex h-full flex-col border-r border-white/60 bg-transparent dark:border-white/5">
      {/* 品牌区域 */}
      <div className="flex items-center gap-3 px-4 py-4 border-b border-neutral-100 dark:border-slate-800">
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
            <h1 className="truncate text-sm font-bold tracking-tight text-slate-800 dark:text-slate-100">教学工作台</h1>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">1对1教师服务系统</p>
          </div>
        )}
        <button
          onClick={toggleSidebarCollapsed}
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors',
            'text-slate-500 dark:text-slate-400 hover:bg-neutral-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300',
            sidebarCollapsed && 'rotate-180',
          )}
          aria-label={sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      </div>

      {/* 导航菜单 */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3" role="navigation" aria-label="主导航">
        {visibleNavGroups.map((group, groupIndex) => (
          <div key={group.label} className="animate-slide-up" style={{ animationDelay: `${groupIndex * 50}ms` }}>
            {!sidebarCollapsed && (
              <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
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
                      ? 'nav-shine-active bg-gradient-to-r from-brand-50 dark:from-brand-950/40 to-violet-50 dark:to-violet-950/30 text-brand-700 dark:text-brand-300 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-neutral-50 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-100',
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
                        'h-[18px] w-[18px] shrink-0 transition-all duration-200 group-hover:scale-110',
                        isActive
                          ? 'text-brand-600 drop-shadow-[0_0_6px_rgba(99,102,241,0.35)]'
                          : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-300',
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
        <div className="mt-2 border-t border-neutral-100 pt-2 dark:border-slate-800">
          {nasUrl ? (
            <a
              href={nasUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={sidebarCollapsed ? '群晖网盘' : undefined}
              className="group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-500 transition-all duration-200 hover:bg-neutral-50 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <HardDrive
                className="h-[18px] w-[18px] shrink-0 text-slate-500 transition-all duration-200 group-hover:scale-110 group-hover:text-brand-600 dark:text-slate-400"
                aria-hidden="true"
              />
              {!sidebarCollapsed && (
                <>
                  <span className="flex-1 truncate">群晖网盘</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                </>
              )}
            </a>
          ) : (
            <span
              title="管理员尚未配置 NAS_URL"
              aria-disabled="true"
              className="flex cursor-not-allowed items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-300 dark:text-slate-600"
            >
              <HardDrive className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span className="truncate">群晖网盘</span>}
            </span>
          )}
        </div>
      </nav>

      {/* 底部信息 */}
      <div className="border-t border-neutral-100 dark:border-slate-800 p-3">
        {/* 深色态必须同时给 dark:to-*：Tailwind 4 把 from/to 拆成两个独立变量，
            只写 dark:from-slate-800 时浅色侧的 to-brand-50/60 仍然生效，
            侧栏底部这张卡在深色下会变成一块浅蓝灰板（v3 靠整组 stops 覆盖才没露出来） */}
        {!sidebarCollapsed && (
          <div className="mx-3 mb-3 rounded-xl bg-gradient-to-br from-slate-50 dark:from-slate-800 to-brand-50/60 dark:to-slate-900 p-3 ring-1 ring-neutral-100 dark:ring-slate-800">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <Sparkles className="h-3.5 w-3.5 text-brand-500" />
              SenseNova AI
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              回访内容由多模态大模型生成，支持图片理解
            </p>
          </div>
        )}

        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-violet-600 text-sm font-semibold text-white shadow-soft',
              sidebarCollapsed && 'mx-auto',
            )}
          >
            {initial}
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-700 dark:text-slate-200">
                {user?.username || '用户'}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {isAdmin ? '管理员' : '教师账号'}
              </p>
            </div>
          )}
          <button
            onClick={handleLogout}
            title="退出登录"
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
              'text-slate-500 dark:text-slate-400 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500',
              sidebarCollapsed && 'mx-auto',
            )}
            aria-label="退出登录"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  const themeButton = (
    <button
      onClick={toggleTheme}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors text-slate-500 dark:text-slate-400 hover:bg-neutral-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
      aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
    >
      {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
    </button>
  );

  const userAvatar = (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-violet-600 text-sm font-semibold text-white shadow-soft">
      {user?.username?.charAt(0).toUpperCase() || 'U'}
    </div>
  );

  return (
    <div className="relative min-h-screen bg-[#eef1fb] transition-all duration-300 dark:bg-[#070b14]">
      {/* 背景光晕：固定在最底层，卡片/侧栏的 backdrop-filter 会把它模糊成毛玻璃底色 */}
      <div className="aurora-layer" aria-hidden="true">
        <span className="aurora-orb aurora-orb-a" />
        <span className="aurora-orb aurora-orb-b" />
        <span className="aurora-orb aurora-orb-c" />
      </div>
      {/* 顶部导航栏 - 桌面端隐藏，移动端显示 */}
      <header className="glass-nav sticky top-0 z-20 flex items-center gap-3 border-b border-white/60 px-4 py-3 dark:border-white/5 lg:hidden">
        <button
          onClick={() => setDrawerOpen(true)}
          aria-label="打开导航菜单"
          aria-expanded={drawerOpen}
          aria-controls="mobile-drawer"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors text-slate-600 dark:text-slate-300 hover:bg-neutral-100 dark:hover:bg-slate-800"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex-1 flex items-center justify-center">
          <span className="text-sm font-bold text-slate-800 dark:text-slate-100">教学工作台</span>
        </div>
        {themeButton}
        {userAvatar}
      </header>

      {/* 桌面端固定侧边栏（移动端隐藏，由抽屉代替） */}
      <aside
        className={cn(
          'glass-nav fixed inset-y-0 left-0 z-30 border-r border-white/60 transition-all duration-300 ease-in-out dark:border-white/5',
          'hidden lg:block',
          sidebarCollapsed ? 'w-16' : 'w-64',
        )}
        aria-label="主导航"
      >
        {sidebarContent}
      </aside>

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
            className="glass-nav fixed inset-y-0 left-0 z-50 w-[280px] animate-slide-in-left border-r border-white/60 shadow-2xl dark:border-white/5 lg:hidden"
          >
            {sidebarContent}
          </aside>
        </>
      )}

      {/* 顶部工具栏 - 桌面端 */}
      <header className="glass-nav hidden lg:sticky lg:top-0 lg:z-20 lg:flex lg:items-center lg:gap-4 lg:border-b lg:border-white/60 lg:px-6 lg:py-3 dark:lg:border-white/5">
        <div className="flex-1">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">今日数据</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">{TODAY}</p>
        </div>
        <div className="flex items-center gap-2">
          {/* 主题切换 */}
          {themeButton}

          {/* 帮助（命令面板） */}
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors text-slate-500 dark:text-slate-400 hover:bg-neutral-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="打开命令面板"
            title="命令面板（⌘K）"
          >
            <HelpCircle className="h-5 w-5" />
          </button>

          {/* 用户菜单 */}
          <div className="ml-2">
            <DropdownMenu
              trigger={
                <button
                  className="flex items-center gap-2 rounded-xl px-3 py-2 transition-colors hover:bg-neutral-50 dark:hover:bg-slate-800"
                  aria-label="用户菜单"
                >
                  {userAvatar}
                  <span className="text-sm font-medium text-slate-700 dark:text-slate-200 hidden sm:block">
                    {user?.username}
                  </span>
                  <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                </button>
              }
            >
              <DropdownMenuLabel>
                {user?.username || '用户'} · {isAdmin ? '管理员' : '教师账号'}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                icon={<SettingsIcon className="h-4 w-4" />}
                onClick={() => {
                  setDrawerOpen(false);
                  navigate('/settings');
                }}
              >
                系统设置
              </DropdownMenuItem>
              <DropdownMenuItem destructive icon={<LogOut className="h-4 w-4" />} onClick={handleLogout}>
                退出登录
              </DropdownMenuItem>
            </DropdownMenu>
          </div>
        </div>
      </header>

      {/* 主内容区域 */}
      <main
        className={cn(
          'relative z-10 min-h-screen bg-transparent transition-all duration-300',
          sidebarCollapsed ? 'lg:ml-16' : 'lg:ml-64',
        )}
      >
        {/* 原来这里是 .container：max-width 1400px + 居中 + 左右 32px。
            宽屏下内容被左侧 256px 固定侧栏一推，正好顶到侧栏边上；
            窗宽不足 1400+256 时更糟，连留白都被挤掉。
            改成只留呼吸留白、不设上限 —— 看板是数据密度型页面，它要的是宽度不是留白。 */}
        <div className="animate-fade-in px-4 pb-12 pt-6 sm:px-5 lg:px-6 xl:px-8">
          <OfflineBanner />
          {/* 页面分包在壳层内部等待：切页时侧边栏和顶栏不闪，只换内容区 */}
          <div key={location.pathname} className="animate-fade-in">
            <RouteErrorBoundary>
              <Suspense fallback={<RouteContentFallback />}>
                <Outlet />
              </Suspense>
            </RouteErrorBoundary>
          </div>
        </div>
        <BackToTop />
      </main>
    </div>
  );
}

export default Layout;
