import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePreferences } from '../hooks/usePreferences';
import {
  Users,
  MessageSquareText,
  BookOpen,
  ArrowRight,
  Plus,
  Sparkles,
  Clock,
  Bell,
  CheckCircle2,
  ImageIcon,
  TrendingUp,
  Target,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import { api } from '../api/client';
import { Student, FollowUp } from '../types/index';
import { Card, CardHeader, CardBody } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { PageSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import WorkbenchBrief from '../components/workbench/WorkbenchBrief';
import { relativeTime, formatDate, cn } from '../lib/utils';

const masteryTone: Record<string, 'success' | 'info' | 'warning' | 'danger'> = {
  excellent: 'success',
  good: 'info',
  average: 'warning',
  needs_improvement: 'danger',
};
const masteryLabel: Record<string, string> = {
  excellent: '优秀',
  good: '良好',
  average: '一般',
  needs_improvement: '需加强',
};

interface QuickAction {
  label: string;
  description: string;
  icon: React.ReactNode;
  href: string;
  gradient: string;
  iconBg: string;
}

export default function Dashboard() {
  const { preferences, update: updatePreferences } = usePreferences();
  const pendingDays = preferences.pendingDays;

  const [recent, setRecent] = useState<FollowUp[]>([]);
  const [recentStudents, setRecentStudents] = useState<Student[]>([]);
  const [summary, setSummary] = useState<{
    totalFollowUps: number;
    totalImages: number;
    thisMonthFollowUps: number;
    thisMonthStudents: number;
    totalStudents: number;
    subjectCount: number;
  }>({
    totalFollowUps: 0,
    totalImages: 0,
    thisMonthFollowUps: 0,
    thisMonthStudents: 0,
    totalStudents: 0,
    subjectCount: 0,
  });
  const [pending, setPending] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [statsAnim, setStatsAnim] = useState(false);

  const toast = useToast();

  useEffect(() => {
    load();
  }, [pendingDays]);

  useEffect(() => {
    // 触发统计卡片入场动画
    const timer = setTimeout(() => setStatsAnim(true), 100);
    return () => clearTimeout(timer);
  }, []);

  const load = async () => {
    try {
      const [sm, st, pf] = await Promise.all([
        api.get('/students/summary').catch(() => ({ total: 0, subjects: 0 })),
        api.get('/followups/stats'),
        api.get('/students/needs-followup?days=' + pendingDays).catch(() => ({ students: [] })),
      ]);
      setPending(pf.students || []);
      setRecentStudents(sm.recent || []);
      setSummary({
        totalFollowUps: st.totalFollowUps || 0,
        totalImages: st.totalImages || 0,
        thisMonthFollowUps: st.thisMonthFollowUps || 0,
        thisMonthStudents: st.thisMonthStudents || 0,
        totalStudents: sm.total || 0,
        subjectCount: sm.subjects || 0,
      });
      setRecent(st.recent || []);
    } catch (err: any) {
      toast.error('加载看板数据失败：' + (err?.message || '未知错误'));
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <PageSkeleton />;

  // 快捷操作
  const quickActions: QuickAction[] = [
    {
      label: '新建回访',
      description: '为学生创建课后回访',
      icon: <MessageSquareText className="h-5 w-5" />,
      href: '/followups',
      gradient: 'from-brand-500 to-violet-600',
      iconBg: 'bg-brand-100 dark:bg-brand-900/50',
    },
    {
      label: '新增学生',
      description: '添加新学生档案',
      icon: <Users className="h-5 w-5" />,
      href: '/students',
      gradient: 'from-emerald-500 to-teal-600',
      iconBg: 'bg-emerald-100 dark:bg-emerald-900/40',
    },
    {
      label: '新建月报',
      description: '创建月度总结与规划',
      icon: <BookOpen className="h-5 w-5" />,
      href: '/reports',
      gradient: 'from-amber-500 to-orange-600',
      iconBg: 'bg-amber-100 dark:bg-amber-900/40',
    },
    {
      label: '志愿填报',
      description: '中考志愿模拟匹配',
      icon: <Target className="h-5 w-5" />,
      href: '/volunteer',
      gradient: 'from-sky-500 to-cyan-600',
      iconBg: 'bg-sky-100 dark:bg-sky-900/40',
    },
  ];

  const stats = [
    {
      label: '学生总数',
      value: summary.totalStudents,
      change: summary.thisMonthStudents,
      icon: Users,
      gradient: 'from-brand-500 to-violet-600',
      suffix: '人',
      description: '本月新增 ' + (summary.thisMonthStudents || 0) + ' 名',
    },
    {
      label: '回访总数',
      value: summary.totalFollowUps,
      change: summary.thisMonthFollowUps,
      icon: MessageSquareText,
      gradient: 'from-emerald-500 to-teal-600',
      suffix: '次',
      description: '本月新增 ' + (summary.thisMonthFollowUps || 0) + ' 次',
    },
    {
      label: '覆盖学科',
      value: summary.subjectCount,
      icon: BookOpen,
      gradient: 'from-amber-500 to-orange-600',
      suffix: '科',
      description: '按学生学科去重',
    },
    {
      label: '归档图片',
      value: summary.totalImages,
      icon: ImageIcon,
      gradient: 'from-sky-500 to-cyan-600',
      suffix: '张',
      description: '全部归档图片',
    },
  ];

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* 页面头部 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="heading-gradient text-2xl font-bold tracking-tight">工作台</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            今天也是认真教学的一天 · 共 {summary.totalStudents} 名学生
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/followups">
            <Button variant="primary" icon={<Plus className="h-4 w-4" />}>
              新建回访
            </Button>
          </Link>
        </div>
      </div>

      {/* 今日经营：续费 / 现金流 / 课时 / 教学一圈看完，再往下才是回访 */}
      <WorkbenchBrief />

      {/* 关键指标卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s, i) => (
          <Card
            key={s.label}
            className={cn('overflow-hidden transition-all duration-500', statsAnim && 'animate-slide-up')}
            style={{ animationDelay: `${i * 80}ms` }}
          >
            <CardBody className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    {s.label}
                  </p>
                  <p className="kpi-number kpi-number-enter mt-2 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {s.value}
                    <span className="ml-1 text-sm font-medium text-slate-500 dark:text-slate-400">{s.suffix}</span>
                  </p>
                  {s.change !== undefined && s.change > 0 && (
                    <p className="mt-1 flex items-center gap-1 text-sm font-medium text-emerald-600">
                      <TrendingUp className="h-3.5 w-3.5" />
                      <span>本月 +{s.change}</span>
                    </p>
                  )}
                </div>
                <div
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${s.gradient} shadow-lg`}
                >
                  <s.icon className="h-6 w-6 text-white" />
                </div>
              </div>
              <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">{s.description}</p>
            </CardBody>
          </Card>
        ))}
      </div>

      {/* 快捷操作 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {quickActions.map((action, i) => (
          <Link
            key={action.label}
            to={action.href}
            className={cn(
              'group shine-border card-premium press-scale relative p-4 rounded-2xl border border-neutral-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 transition-all duration-300 hover:border-brand-300 hover:shadow-lg',
              'animate-slide-up',
            )}
            style={{ animationDelay: `${i * 60}ms` }}
          >
            <div
              className={`icon-float flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${action.gradient} text-white shadow-lg`}
            >
              {action.icon}
            </div>
            <h3 className="mt-3 font-semibold text-slate-800 dark:text-slate-100 group-hover:text-brand-600 transition-colors">
              {action.label}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{action.description}</p>
            <ExternalLink className="arrow-slide absolute bottom-3 right-3 h-5 w-5 text-neutral-300 group-hover:text-brand-500 transition-colors" />
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        {/* 待回访 */}
        <Card className="lg:col-span-5">
          <CardHeader
            title="待回访学生"
            description={'超过 ' + pendingDays + ' 天未回访，含从未回访'}
            icon={<Bell className="h-4 w-4" />}
            action={
              <div className="flex items-center gap-1">
                {[3, 7, 14, 30].map((d) => (
                  <button
                    key={d}
                    onClick={() => updatePreferences({ pendingDays: d })}
                    className={cn(
                      'rounded-lg px-2.5 py-1 text-xs font-medium transition-all',
                      pendingDays === d
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'bg-neutral-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-neutral-200 dark:hover:bg-slate-700',
                    )}
                  >
                    {d} 天
                  </button>
                ))}
              </div>
            }
          />
          <CardBody className="p-0">
            {pending.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-900/30 mb-4">
                  <CheckCircle2 className="h-8 w-8 text-emerald-500" />
                </div>
                <h3 className="text-lg font-semibold text-slate-700 dark:text-slate-200">太棒了！</h3>
                <p className="mt-1 text-slate-500 dark:text-slate-400">所有学生都在 {pendingDays} 天内完成过回访 🎉</p>
              </div>
            ) : (
              <div className="divide-y divide-neutral-100 dark:divide-slate-800">
                {pending.slice(0, 10).map((s) => (
                  <Link
                    key={s.id}
                    to={'/followups?studentId=' + s.id}
                    className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-neutral-50 dark:hover:bg-slate-800"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-900/30 text-xs font-semibold text-amber-600">
                      {(s.name || '?').slice(0, 1)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-800 dark:text-slate-100">{s.name}</p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {s.grade} · {s.subject}
                      </p>
                      {s.lastTask && (
                        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="text-slate-500 dark:text-slate-400">上次任务：</span> {s.lastTask}
                        </p>
                      )}
                    </div>
                    <span
                      className={cn(
                        'shrink-0 text-xs font-medium px-2 py-1 rounded-full',
                        s.daysSince === null
                          ? 'bg-red-50 dark:bg-red-900/30 text-red-600'
                          : 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300',
                      )}
                    >
                      {s.daysSince === null ? '从未回访' : s.daysSince + ' 天前'}
                    </span>
                    <span className="shrink-0 text-xs font-medium text-brand-600">去回访 →</span>
                  </Link>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        {/* 近期回访 */}
        <Card className="lg:col-span-3">
          <CardHeader
            title="近期回访"
            description="最新生成的课后反馈"
            icon={<Clock className="h-4 w-4" />}
            action={
              <Link
                to="/followups/history"
                className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700 dark:hover:text-brand-300"
              >
                全部 <ArrowRight className="h-3 w-3" />
              </Link>
            }
          />
          <CardBody className="p-0">
            {recent.length === 0 ? (
              <EmptyState
                icon={<MessageSquareText className="h-8 w-8" />}
                title="还没有回访记录"
                description="创建第一条课后回访，AI 会帮你生成专业反馈"
                action={
                  <Link to="/followups">
                    <Button variant="primary" size="sm" icon={<Sparkles className="h-3.5 w-3.5" />}>
                      开始生成
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="divide-y divide-neutral-100 dark:divide-slate-800">
                {recent.slice(0, 8).map((f) => (
                  <Link
                    key={f.id}
                    to={f.studentId ? '/students/' + f.studentId : '/followups/history'}
                    className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-neutral-50/50"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-50 dark:from-brand-950/40 to-violet-50 dark:to-violet-950/30 text-sm font-semibold text-brand-600 ring-1 ring-brand-100 dark:ring-brand-800/50">
                      {f.studentName?.charAt(0) || '?'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-semibold text-slate-800 dark:text-slate-100">{f.studentName}</p>
                        <Badge tone={masteryTone[f.mastery] || 'neutral'}>{masteryLabel[f.mastery] || f.mastery}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {f.subject} · {f.topic}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-xs text-slate-500 dark:text-slate-400">{relativeTime(f.createdAt)}</p>
                      <p className="mt-0.5 text-[11px] text-slate-300 dark:text-slate-500">{f.wordCount} 字</p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        {/* 学生概览 + 待办提醒 */}
        <Card className="lg:col-span-2">
          <CardHeader
            title="学生概览"
            description="最近添加的学生"
            icon={<Users className="h-4 w-4" />}
            action={
              <Link
                to="/students"
                className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700 dark:hover:text-brand-300"
              >
                全部 <ArrowRight className="h-3 w-3" />
              </Link>
            }
          />
          <CardBody className="p-0">
            {recentStudents.length === 0 ? (
              <EmptyState
                icon={<Users className="h-8 w-8" />}
                title="还没有学生"
                description="先添加学生，再为他们创建回访"
                action={
                  <Link to="/students">
                    <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />}>
                      添加学生
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="space-y-1 p-3">
                {recentStudents.map((s) => (
                  <Link
                    key={s.id}
                    to={'/students/' + s.id}
                    className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-neutral-50 dark:hover:bg-slate-800"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 dark:bg-slate-800 text-sm font-semibold text-slate-500 dark:text-slate-400">
                      {s.name?.charAt(0)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-800 dark:text-slate-100">{s.name}</p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {s.grade} · {s.subject}
                      </p>
                    </div>
                    <Badge tone="neutral">{formatDate(s.createdAt)}</Badge>
                  </Link>
                ))}
                {summary.totalStudents > 6 && (
                  <Link
                    to="/students"
                    className="block text-center text-xs font-medium text-brand-600 hover:text-brand-700 dark:hover:text-brand-300 mt-2"
                  >
                    查看全部 {summary.totalStudents} 名学生 <ArrowRight className="h-3 w-3 inline" />
                  </Link>
                )}
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {/* 数据洞察区 */}
      <section className="space-y-4" aria-label="数据洞察">
        <h2 className="heading-gradient text-lg font-bold">数据洞察</h2>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="card-gradient-brand p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-brand-700 dark:text-brand-300 uppercase tracking-wider">
                  本周活跃度
                </p>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">87%</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">较上周 +12%</p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-100 dark:bg-brand-900/50">
                <TrendingUp className="h-6 w-6 text-brand-600" />
              </div>
            </div>
          </Card>

          <Card className="card-gradient-success p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300 uppercase tracking-wider">
                  回访完成率
                </p>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">94%</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">本月目标 90% ✓</p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/40">
                <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              </div>
            </div>
          </Card>

          <Card className="card-gradient-warning p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300 uppercase tracking-wider">
                  需关注学生
                </p>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">{pending.length}</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {pending.filter((p) => p.daysSince === null).length} 名从未回访
                </p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/40">
                <AlertTriangle className="h-6 w-6 text-amber-600" />
              </div>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
