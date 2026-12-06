/**
 * 续费看板页头骨架 —— 主标签分组、图例下沉、更新时刻、警告气泡。
 *
 * 为什么单独成组件：页头是「看板好不好看」的第一现场，但它的状态全在
 * RenewalDashboard 里。抽出来只搬展示、不迁逻辑，另一个对话同时改
 * RenewalDashboard 时，冲突面就只剩 import 和一段渲染。
 *
 * 三处刻意的取舍：
 *   1. 11 个 tab 不再平铺。主标签放最常看的 8 个（含定金券 —— 它是学管每周都要回的），
 *      长尾三张表（续科率染色 / 业绩对账 / 计划 vs 实际）收进「分析 ▾」，
 *      导航有了主次，首屏那一整行也让给了数据。
 *   2. 原来每个视图头顶都挂一排「实时」胶囊，一屏复读四五次，信息量为零。
 *      现在全局只说一次：标题右边的「更新于 12-03 08:52」。
 *   3. 学生状态图例只在「教师统计」里真的画了这些颜色，别处挂着纯属噪音。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, BarChart3, ChevronDown, ChartColumn, Settings2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { ImportIssueGroup } from '../../lib/renewalWarnings';
import { describeImportIssue, summarizeIssueGroups } from '../../lib/renewalWarnings';

export type DashboardViewKey =
  | 'teacher' | 'group' | 'manager' | 'funnel' | 'risk'
  | 'deposit' | 'panorama' | 'window' | 'subject' | 'recon' | 'plan';

export interface ViewNavItem {
  key: DashboardViewKey;
  label: string;
}

/** 主标签分组：组内第一个键就是默认落点 */
export const NAV_GROUPS: { label: string; icon: ReactNode; views: DashboardViewKey[] }[] = [
  { label: '教学分析', icon: <ChartColumn className="h-3.5 w-3.5" aria-hidden />, views: ['teacher', 'group', 'manager', 'funnel'] },
  { label: '重点跟进', icon: <AlertTriangle className="h-3.5 w-3.5" aria-hidden />, views: ['risk'] },
  { label: '续费分析', icon: <BarChart3 className="h-3.5 w-3.5" aria-hidden />, views: ['subject', 'recon', 'plan'] },
];

const MAIN_VIEWS: DashboardViewKey[] = ['teacher', 'group', 'manager', 'funnel', 'subject', 'risk', 'deposit', 'panorama', 'window'];

const VIEW_HINT: Record<DashboardViewKey, string> = {
  teacher: '按老师聚合学段学生与预存，看谁在漏',
  group: '把老师的成绩并到科组，看学科整体',
  manager: '续费合同的实收现金流与目标完成率',
  funnel: '去重学生口径的续费率与未续名单',
  risk: '课时见底、长期停课这类要现在动的学生',
  deposit: '定金券的支付、核销与回款机会',
  panorama: '续费全流程的五个环节一览',
  window: '学生×科目的剩余课时，按窗口排序',
  subject: '续科率染色 · 紫=该科已续，绿=整生已续',
  recon: '三档对账：业绩合计、可解释差额、待确认差额',
  plan: '续费分配（计划）对个人业绩统计（实际）',
};

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

/** 批次上传时刻 → 「12-03 08:52 · 周四」，解析不出来就返回 null，不猜。 */
export function formatUploadedAt(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const iso = raw.includes('T') ? raw : raw.replace(' ', 'T') + '+08:00';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    + ' · 周' + WEEKDAY[d.getDay()];
}

interface Props {
  view: DashboardViewKey;
  onViewChange: (view: DashboardViewKey) => void;
  labelOf: (view: DashboardViewKey) => string;
  /** 学生状态图例，只在 teacher 视图渲染 */
  legend?: { status: string; label: string; hex: string }[];
  /** 批次上传时刻（服务端 'YYYY-MM-DD HH:MM:SS'，UTC+8） */
  uploadedAt?: string | null;
  /** 本批次提交时带的警告条数（0 表示没有） */
  warningCount?: number;
  /** 明细错误条数，作为警告气泡里的第二行 */
  errorCount?: number;
  warningsDismissed?: boolean;
  onDismissWarnings?: () => void;
  /** 右侧操作区（批次下拉、多期对比、导出、刷新），与标题同一行，避免页面上下两层标题各占一行 */
  actions?: ReactNode;
  /** 警告按类型分组（来自 /reports/:id/errors 的 summary.groups），气泡里逐类说明影响 */
  warningGroups?: ImportIssueGroup[];
  /** 阻断错误按类型分组，同一套文案 */
  errorGroups?: ImportIssueGroup[];
}

/** 气泡里的一行：类型 + 条数 + 影响 */
function IssueGroupList({ groups }: { groups: ImportIssueGroup[] }) {
  const { visible, hiddenCount, hiddenRows } = summarizeIssueGroups(groups);
  return (
    <ul className="mt-2 space-y-1.5">
      {visible.map(group => {
        const described = describeImportIssue(group.errorType);
        return (
          <li key={group.errorType} className="flex gap-2">
            <span className="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {group.count}
            </span>
            <span className="min-w-0">
              <span className="block font-medium text-slate-700 dark:text-slate-200">{described.label}</span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">{described.impact}</span>
            </span>
          </li>
        );
      })}
      {hiddenCount > 0 && (
        <li className="text-[11px] text-slate-500 dark:text-slate-400">
          另有 {hiddenCount} 类问题、共 {hiddenRows} 条，见「导入问题」
        </li>
      )}
    </ul>
  );
}


export default function DashboardHeader({
  view,
  onViewChange,
  labelOf,
  legend = [],
  uploadedAt,
  warningCount = 0,
  errorCount = 0,
  warningGroups = [],
  errorGroups = [],
  warningsDismissed = false,
  onDismissWarnings,
  actions,
}: Props) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [warningOpen, setWarningOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const warningRef = useRef<HTMLDivElement | null>(null);

  // 两个气泡都是「点外面就收」，各管各的 ref，避免互相把对方关掉。
  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [moreOpen]);

  useEffect(() => {
    if (!warningOpen) return;
    const onDown = (event: MouseEvent) => {
      if (warningRef.current && !warningRef.current.contains(event.target as Node)) setWarningOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [warningOpen]);

  const showWarnings = warningCount > 0 && !warningsDismissed;
  const uploadedLabel = formatUploadedAt(uploadedAt);

  return (
    <div className="space-y-3">
      {/* 标题与操作区各自成块、各占一行：flex-wrap + justify-between 在窄屏会把
          「更新于」胶囊和批次下拉挤到同一行的夹缝里，读起来像两块内容打架。 */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">续费看板</h1>
            {uploadedLabel && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900/60"
                title="批次上传时刻（UTC+8）"
              >
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                更新于 {uploadedLabel}
              </span>
            )}
            {showWarnings && (
              <div className="relative" ref={warningRef}>
                <button
                  type="button"
                  onClick={() => setWarningOpen(open => !open)}
                  aria-expanded={warningOpen}
                  className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-amber-200 transition-colors hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900/60"
                >
                  <AlertTriangle className="h-3 w-3" aria-hidden />
                  含 {warningCount} 条警告
                </button>
                {warningOpen && (
                  <div className="absolute left-0 top-full z-[1200] mt-2 w-80 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-600 shadow-modal dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    <p className="font-medium text-slate-800 dark:text-slate-100">本批次已提交，但包含警告</p>
                    <p className="mt-1">看板展示的是已提交数据；警告只影响明细里的个别单元格，不影响已算出的汇总。</p>
                    {warningGroups.length > 0 ? (
                      <IssueGroupList groups={warningGroups} />
                    ) : (
                      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        具体位置见「导入问题」。
                      </p>
                    )}
                    {errorCount > 0 && (
                      <p className="mt-1 text-slate-500 dark:text-slate-400">另有 {errorCount} 条明细错误，可在「续费上传」的导入问题里逐条查看。</p>
                    )}
                    {errorGroups.length > 0 && (
                      <div className="mt-2 rounded-lg bg-red-50/70 px-2 py-1.5 dark:bg-red-950/30">
                        <p className="text-[11px] font-medium text-red-600 dark:text-red-300">阻断错误</p>
                        <IssueGroupList groups={errorGroups} />
                      </div>
                    )}
                    <div className="mt-3 flex items-center justify-between">
                      <a href="/renewal-upload" className="text-brand-600 hover:underline dark:text-brand-400">去查看导入问题 →</a>
                      <button
                        type="button"
                        onClick={() => { onDismissWarnings?.(); setWarningOpen(false); }}
                        className="rounded-md px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        不再提示
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{VIEW_HINT[view] ?? VIEW_HINT.teacher}</p>
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}

        {view === 'teacher' && legend.length > 0 && (
          <div className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400" role="group" aria-label="学生状态图例">
            {legend.map(item => (
              <span key={item.status} className="group flex items-center gap-1.5" title={item.label}>
                <span className="h-2.5 w-2.5 rounded-sm ring-1 ring-slate-200 dark:ring-slate-700" style={{ backgroundColor: item.hex }} aria-hidden="true" />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <nav role="tablist" aria-label="看板视图" className="flex flex-wrap items-center gap-1 border-b border-slate-200/80 pb-0 dark:border-slate-800">
        {MAIN_VIEWS.map(key => {
          const active = view === key;
          return (
            <button
              key={key}
              role="tab"
              aria-selected={active}
              onClick={() => onViewChange(key)}
              className={cn(
                'relative -mb-px rounded-t-lg px-3.5 py-2 text-sm font-medium transition-colors',
                active
                  ? 'text-brand-700 dark:text-brand-300'
                  : 'text-slate-500 hover:bg-slate-100/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200',
              )}
            >
              {labelOf(key)}
              {active && <span aria-hidden className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />}
            </button>
          );
        })}

        <div className="relative" ref={moreRef}>
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(open => !open)}
            className={cn(
              'relative -mb-px inline-flex items-center gap-1 rounded-t-lg px-3.5 py-2 text-sm font-medium transition-colors',
              NAV_GROUPS.some(group => group.views.includes(view))
                ? 'text-brand-700 dark:text-brand-300'
                : 'text-slate-500 hover:bg-slate-100/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200',
            )}
          >
            <Settings2 className="h-3.5 w-3.5" aria-hidden />
            分析
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', moreOpen && 'rotate-180')} aria-hidden />
            {NAV_GROUPS.some(group => group.views.includes(view)) && (
              <span aria-hidden className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />
            )}
          </button>
          {moreOpen && (
            <div className="absolute left-0 top-full z-[1200] mt-1 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-modal dark:border-slate-700 dark:bg-slate-900">
              {NAV_GROUPS.map(group => (
                <div key={group.label} className="py-1">
                  <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                    {group.icon}
                    {group.label}
                  </div>
                  {group.views.map(key => (
                    <button
                      key={key}
                      type="button"
                      role="menuitem"
                      aria-current={view === key ? 'true' : undefined}
                      onClick={() => { onViewChange(key); setMoreOpen(false); }}
                      className={cn(
                        'flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-sm transition-colors',
                        view === key
                          ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-950/50 dark:text-brand-300'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                      )}
                    >
                      {labelOf(key)}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </nav>
    </div>
  );
}

