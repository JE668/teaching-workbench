import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Plus,
  MessageSquareText,
  ImageIcon,
  FileText,
  Clock,
  ChevronDown,
  StickyNote,
  Phone,
  FolderOpen,
  Copy,
  Download,
  Sheet,
  CalendarRange,
  TrendingUp,
  TrendingDown,
  Minus,
  ChartNoAxesCombined,
} from 'lucide-react';
import { api } from '../api/client';
import {
  MASTERY_LEVELS,
  FOLLOWUP_MODULE_LABELS,
  FOLLOWUP_MODULE_GROUPS_BY_VALUE,
  FollowUpModule,
} from '../types/index';
import { buildProgression, TREND_META } from '../lib/progression';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { PageSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import Modal from '../components/ui/Modal';
import { Input } from '../components/ui/Field';
import { formatDate, relativeTime, copyText, saveBlob, cn, localDateStr } from '../lib/utils';

interface FollowUpRecord {
  id: number;
  studentId: number | null;
  studentName: string;
  grade: string;
  subject: string;
  topic: string;
  performance: string;
  mastery: string;
  sessionCount: number;
  courseType?: 'one_on_one' | 'group';
  /** 流程打卡类型（首个板块）；历史数据可能没有 */
  module?: FollowUpModule;
  /** 覆盖的板块清单 */
  modules?: FollowUpModule[];
  images: string[];
  content: string;
  wordCount: number;
  createdAt: string;
}

interface ProfileData {
  student: {
    id: number;
    name: string;
    grade: string;
    subject: string;
    phone?: string;
    notes?: string;
    createdAt: string;
  };
  followups: FollowUpRecord[];
  stats: {
    totalFollowups: number;
    totalWords: number;
    totalImages: number;
    subjects: string[];
    grades: string[];
    lastFollowUpAt: string | null;
  };
}

const masteryTone = (v: string) =>
  v === 'excellent' ? 'success' : v === 'good' ? 'info' : v === 'average' ? 'warning' : 'danger';
const masteryLabel = (v: string) => MASTERY_LEVELS.find((m) => m.value === v)?.label || v;

/** 掌握程度 → 走势条颜色（未知值用灰，不假装认识它） */
const MASTERY_BAR: Record<string, string> = {
  excellent: 'bg-emerald-500',
  good: 'bg-sky-500',
  average: 'bg-amber-400',
  needs_improvement: 'bg-rose-400',
};
const trendBadgeTone: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  emerald: 'success',
  green: 'success',
  amber: 'warning',
  rose: 'danger',
  slate: 'neutral',
};
const TrendIcon = { emerald: TrendingUp, green: TrendingUp, amber: TrendingDown, rose: TrendingDown, slate: Minus } as const;


export default function StudentProfile() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<number | null>(null);
  const toast = useToast();

  // 导出
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'md' | 'csv'>('md');
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [exporting, setExporting] = useState(false);

  const doExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const params = new URLSearchParams({ format: exportFormat });
      if (rangeFrom) params.set('from', rangeFrom);
      if (rangeTo) params.set('to', rangeTo);

      const blob = await api.download('/students/' + data.student.id + '/export?' + params.toString());
      const stamp = localDateStr().replace(/-/g, '');
      saveBlob(blob, data.student.name + '-学习档案-' + stamp + '.' + exportFormat);

      toast.success('档案已导出');
      setExportOpen(false);
    } catch (err: any) {
      toast.error('导出失败：' + err.message);
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    if (!id) return;
    // cancelled 守卫：快速切换学生时，慢的旧响应不得覆盖新学生的档案
    // （否则 URL 是 B、页面展示与导出按钮却指向 A）。范式同 ObservationStats。
    let cancelled = false;
    api
      .get('/students/' + id + '/profile')
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) toast.error('加载学生档案失败：' + (e?.message || '未知错误'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) return <PageSkeleton />;

  if (!data) {
    return (
      <Card>
        <EmptyState
          icon={<FolderOpen className="h-7 w-7" />}
          title="学生档案不存在"
          description="该学生可能已被删除"
          action={
            <Link to="/students">
              <Button variant="outline">返回学生列表</Button>
            </Link>
          }
        />
      </Card>
    );
  }

  const { student, followups, stats } = data;

  // 掌握程度走势：至少两次回访且都有可识别的掌握程度才展示
  const progression = buildProgression(followups);
  const trendMeta = TREND_META[progression.trend];
  const TrendIconCmp = TrendIcon[trendMeta.tone] || Minus;
  const firstPoint = progression.points[0];
  const lastPoint = progression.points[progression.points.length - 1];


  const statCards = [
    { label: '回访次数', value: stats.totalFollowups, icon: MessageSquareText, color: 'text-brand-600 bg-brand-50' },
    { label: '归档图片', value: stats.totalImages, icon: ImageIcon, color: 'text-violet-600 bg-violet-50 dark:bg-violet-900/40' },
    { label: '累计字数', value: stats.totalWords, icon: FileText, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30' },
  ];

  return (
    <div className="space-y-6 animate-fade-up">
      {/* 头部 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate('/students')}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 shadow-soft ring-1 ring-slate-100 dark:ring-slate-800 transition-colors hover:text-slate-800 dark:hover:text-slate-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-3.5">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-violet-600 text-xl font-bold text-white shadow-lift">
              {student.name?.charAt(0)}
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">{student.name}</h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-slate-400 dark:text-slate-500">
                <span>{student.grade}</span>
                <span className="text-slate-300 dark:text-slate-500">·</span>
                <span>{student.subject}</span>
                {student.phone && (
                  <>
                    <span className="text-slate-300 dark:text-slate-500">·</span>
                    <span className="flex items-center gap-1">
                      <Phone className="h-3 w-3" />
                      {student.phone}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            icon={<Download className="h-4 w-4" />}
            onClick={() => setExportOpen(true)}
            disabled={followups.length === 0}
          >
            导出档案
          </Button>
          <Link to={'/followups?studentId=' + student.id}>
            <Button variant="gradient" icon={<Plus className="h-4 w-4" />}>
              新建回访
            </Button>
          </Link>
        </div>
      </div>

      {/* 统计 */}
      <div className="grid grid-cols-3 gap-4">
        {statCards.map((s) => (
          <Card key={s.label} className="flex items-center gap-4 p-5">
            <div className={cn('flex h-11 w-11 items-center justify-center rounded-xl', s.color)}>
              <s.icon className="h-5 w-5" />
            </div>
            <div>
              <p className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">{s.value}</p>
              <p className="text-xs text-slate-400 dark:text-slate-500">{s.label}</p>
            </div>
          </Card>
        ))}
      </div>

      {/* 掌握程度走势 */}
      {progression.trend !== 'insufficient' && (
        <Card data-testid="progression-card">
          <CardHeader
            title="掌握程度走势"
            description="对比前后两段回访的掌握程度，看这个孩子是进步了还是退步了"
            icon={<ChartNoAxesCombined className="h-4 w-4" />}
            action={
              <Badge tone={trendBadgeTone[trendMeta.tone] || 'neutral'}>
                <TrendIconCmp className="h-3 w-3" />
                {trendMeta.label}
              </Badge>
            }
          />
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
              <span className="text-slate-400 dark:text-slate-500">首次回访</span>
              <Badge tone={masteryTone(firstPoint.mastery)}>{masteryLabel(firstPoint.mastery)}</Badge>
              <span className="text-slate-400 dark:text-slate-500 text-xs">{formatDate(firstPoint.date)}</span>
              <TrendingUp className="h-4 w-4 text-slate-300 dark:text-slate-500" />
              <span className="text-slate-400 dark:text-slate-500">最近一次</span>
              <Badge tone={masteryTone(lastPoint.mastery)}>{masteryLabel(lastPoint.mastery)}</Badge>
              <span className="text-slate-400 dark:text-slate-500 text-xs">{formatDate(lastPoint.date)}</span>
            </div>

            <div className="flex items-end gap-1.5 sm:gap-2" aria-label="掌握程度走势">
              {progression.points.map((p, i) => {
                const pct = p.score !== null ? Math.round((p.score / 4) * 100) : 12;
                return (
                  <div key={p.date + '-' + i} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                    <div
                      title={formatDate(p.date) + ' · ' + p.topic + ' · ' + masteryLabel(p.mastery)}
                      style={{ height: Math.max(pct, 14) + 'px' }}
                      data-testid="progression-bar"
                      className={cn('w-full rounded-lg', MASTERY_BAR[p.mastery] || 'bg-slate-300 dark:bg-slate-600')}
                    />
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      {p.date.split(' ')[0].split('-').slice(1).join('-')}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400 dark:text-slate-500">
              {MASTERY_LEVELS.map((m) => (
                <span key={m.value} className="flex items-center gap-1.5">
                  <span className={'h-2 w-2 rounded-sm ' + (MASTERY_BAR[m.value] || 'bg-slate-300 dark:bg-slate-600')} />
                  {m.label}
                </span>
              ))}
            </div>
          </div>
        </Card>
      )}

      {/* 备注 */}
      {student.notes && (
        <div className="flex items-start gap-3 rounded-2xl bg-amber-50 dark:bg-amber-900/30 px-5 py-4 ring-1 ring-amber-100 dark:ring-amber-900/50">
          <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">学生备注</p>
            <p className="mt-0.5 text-sm leading-relaxed text-amber-800 dark:text-amber-300">{student.notes}</p>
          </div>
        </div>
      )}

      {/* 档案时间线 */}
      <Card>
        <CardHeader
          title="回访档案"
          description={
            stats.lastFollowUpAt
              ? '最近回访于 ' + relativeTime(stats.lastFollowUpAt) + ' · 图片与 AI 内容自动归档'
              : '每次回访的图片与 AI 内容自动归档到此处'
          }
          icon={<Clock className="h-4 w-4" />}
          action={followups.length > 0 ? <Badge tone="brand">{followups.length} 条记录</Badge> : undefined}
        />

        {followups.length === 0 ? (
          <EmptyState
            icon={<MessageSquareText className="h-7 w-7" />}
            title="暂无回访记录"
            description="创建第一条回访，记录学生的学习成长"
            action={
              <Link to={'/followups?studentId=' + student.id}>
                <Button variant="gradient" icon={<Plus className="h-4 w-4" />}>
                  创建回访
                </Button>
              </Link>
            }
          />
        ) : (
          <div className="p-5">
            <div className="relative space-y-4 pl-6">
              {/* 竖线 */}
              <div className="absolute bottom-3 left-[7px] top-3 w-px bg-gradient-to-b from-brand-200 via-slate-200 to-transparent" />

              {followups.map((f, idx) => {
                const open = expanded === f.id;
                return (
                  <div key={f.id} className="relative">
                    {/* 节点 */}
                    <span
                      className={cn(
                        'absolute -left-6 top-5 flex h-3.5 w-3.5 items-center justify-center rounded-full ring-4 ring-white',
                        idx === 0 ? 'bg-gradient-to-br from-brand-500 to-violet-600' : 'bg-slate-300 dark:bg-slate-600'
                      )}
                    />

                    <Card className="overflow-hidden transition-shadow hover:shadow-lift">
                      <div className="p-5">
                        {/* 标题行 */}
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{f.topic}</h3>
                            <Badge tone={masteryTone(f.mastery)}>{masteryLabel(f.mastery)}</Badge>
                            <Badge tone="brand">{f.subject}</Badge>
                            {/* 覆盖的板块各挂一枚徽标：非常规类紫色突出，常规类低调灰底 */}
                            {(f.modules || (f.module ? [f.module] : [])).map((m) => (
                              <Badge
                                key={m}
                                tone={
                                  FOLLOWUP_MODULE_GROUPS_BY_VALUE[m] === '非常规类'
                                    ? 'violet'
                                    : 'neutral'
                                }
                              >
                                {FOLLOWUP_MODULE_LABELS[m]}
                              </Badge>
                            ))}
                            {f.courseType === 'group' && <Badge tone="info">小组课</Badge>}
                            {f.sessionCount > 1 && (
                              <Badge tone="violet">{f.sessionCount} 次课</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500">
                            <span>{formatDate(f.createdAt)}</span>
                            <span className="text-slate-300 dark:text-slate-500">·</span>
                            <span>{f.wordCount} 字</span>
                            {f.sessionCount > 1 && (
                              <>
                                <span className="text-slate-300 dark:text-slate-500">·</span>
                                <span>涵盖 {f.sessionCount} 次课</span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* 课堂表现 */}
                        <p className="mt-3 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                          <span className="font-medium text-slate-400 dark:text-slate-500">课堂表现：</span>
                          {f.performance}
                        </p>

                        {/* 图片 */}
                        {f.images.length > 0 && (
                          <div className="mt-3.5 flex flex-wrap gap-2">
                            {f.images.map((img, i) => (
                              <img
                                key={i}
                                src={'/uploads/' + img}
                                alt={'图片 ' + (i + 1)}
                                className="h-16 w-16 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-slate-700 transition-all hover:scale-[1.04] hover:ring-brand-300 dark:hover:ring-brand-800/60"
                              />
                            ))}
                          </div>
                        )}

                        {/* AI 内容 */}
                        <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3.5 ring-1 ring-slate-100 dark:ring-slate-800">
                          <p
                            className={cn(
                              'whitespace-pre-wrap text-sm leading-[1.9] text-slate-700 dark:text-slate-200',
                              !open && 'line-clamp-3'
                            )}
                          >
                            {f.content}
                          </p>
                          <div className="mt-2 flex items-center gap-4">
                            <button
                              onClick={() => setExpanded(open ? null : f.id)}
                              className="flex items-center gap-1 text-xs font-medium text-brand-600 transition-colors hover:text-brand-700 dark:hover:text-brand-300"
                            >
                              <ChevronDown
                                className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')}
                              />
                              {open ? '收起' : '展开全文'}
                            </button>
                            <button
                              onClick={async () => {
                                const ok = await copyText(f.content);
                                ok
                                  ? toast.success('已复制回访内容')
                                  : toast.error('复制失败，请手动选择文本');
                              }}
                              className="flex items-center gap-1 text-xs font-medium text-slate-400 dark:text-slate-500 transition-colors hover:text-slate-600 dark:hover:text-slate-300"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              复制
                            </button>
                          </div>
                        </div>
                      </div>
                    </Card>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {/* ===== 导出弹窗 ===== */}
      <Modal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title="导出学习档案"
        description={'将「' + student.name + '」的 ' + followups.length + ' 条回访记录导出为文件'}
        footer={
          <>
            <Button variant="outline" onClick={() => setExportOpen(false)} disabled={exporting}>
              取消
            </Button>
            <Button
              variant="primary"
              onClick={doExport}
              loading={exporting}
              icon={!exporting ? <Download className="h-4 w-4" /> : undefined}
            >
              导出
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">导出格式</p>
            <div className="grid grid-cols-2 gap-3">
              {[
                {
                  value: 'md' as const,
                  icon: FileText,
                  title: 'Markdown',
                  desc: '排版清晰，可阅读、可粘贴到 Word',
                },
                {
                  value: 'csv' as const,
                  icon: Sheet,
                  title: 'CSV 表格',
                  desc: '可用 Excel / WPS 打开分析',
                },
              ].map((opt) => {
                const on = exportFormat === opt.value;
                return (
                  <button
                    key={opt.value}
                    onClick={() => setExportFormat(opt.value)}
                    className={cn(
                      'rounded-xl border p-3.5 text-left transition-all',
                      on
                        ? 'border-brand-400 bg-brand-50/60 dark:bg-brand-900/30 ring-2 ring-brand-500/20'
                        : 'border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                    )}
                  >
                    <opt.icon className={cn('mb-2 h-5 w-5', on ? 'text-brand-600' : 'text-slate-400 dark:text-slate-500')} />
                    <p className={cn('text-sm font-semibold', on ? 'text-brand-700 dark:text-brand-300' : 'text-slate-700 dark:text-slate-200')}>
                      {opt.title}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">
              <CalendarRange className="h-4 w-4 text-slate-400 dark:text-slate-500" />
              日期范围
              <span className="font-normal text-slate-400 dark:text-slate-500">（可选，留空则导出全部）</span>
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="起始日期"
                type="date"
                value={rangeFrom}
                onChange={(e) => setRangeFrom(e.target.value)}
              />
              <Input
                label="结束日期"
                type="date"
                value={rangeTo}
                onChange={(e) => setRangeTo(e.target.value)}
              />
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
