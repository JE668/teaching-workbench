/**
 * 续费看板页头骨架 —— 三块主视图、更新时刻、警告气泡。
 *
 * 改成 BI 大板后只保留续生率 / 续科率 / 现金流三块：
 * 预存不是第四块板，它是这三块之前的那一步，收进页面顶部的漏斗带。
 * 其余 tab（教师统计、科组、对账、计划…）是过程表，不参与决策，先撤出导航。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { ImportIssueGroup } from '../../lib/renewalWarnings';
import { describeImportIssue, summarizeIssueGroups } from '../../lib/renewalWarnings';

export type DashboardViewKey =
  | 'teacher' | 'group' | 'manager' | 'funnel' | 'risk'
  | 'deposit' | 'panorama' | 'window' | 'action' | 'subject' | 'recon' | 'plan'
  | 'followup' | 'capacity';

export interface ViewNavItem {
  key: DashboardViewKey;
  label: string;
}

/** 今日行动排第一：每天打开先看「今天该打哪几通电话」，其余五块回答发生了什么、接下来会怎样 */
export const MAIN_VIEWS: DashboardViewKey[] = ['action', 'funnel', 'subject', 'manager', 'followup', 'capacity'];

/**
 * 过程表：不参与「续生 / 续科 / 现金流」三块主板的决策，但每一块都能独立回答问题
 * （预存券收了多少、窗口里还剩多少课时、账对不对得上）。
 * 以前它们只藏在 URL 里，点不到等于不存在；收进「更多分析」后不占主标签宽度，也能直达。
 */
export const SECONDARY_VIEWS: DashboardViewKey[] = [
  'deposit', 'panorama', 'window', 'teacher', 'group', 'recon', 'plan',
];

const VIEW_HINT: Record<DashboardViewKey, string> = {
  action: '今日该催名单：本周即将结课、续生率未续与上周有课本周未排合成一张每日行动清单',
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
  followup: '未续费学生按剩余课时排序，谁先打电话',
  capacity: '教师产能、退费责任、月末外推与预存账龄',
};

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

/** 批次上传时刻 → 「12-03 08:52 · 周四」，解析不出来就返回 null，不猜。 */
export function formatUploadedAt(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const iso = raw.includes('T') ? raw : raw.replace(' ', 'T') + '+08:00';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  // 服务端写的时间一律是北京时间，展示也必须按北京时间，不能跟着运行环境时区走：
  // CI 容器是 UTC，用本地 getters 会把 18:45 渲染成 10:45（曾因此让 CI 红过一次）。
  const d = new Date(t + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes())
    + ' · 周' + WEEKDAY[d.getUTCDay()];
}

interface Props {
  view: DashboardViewKey;
  onViewChange: (view: DashboardViewKey) => void;
  labelOf: (view: DashboardViewKey) => string;
  /** 学生状态图例，只在 teacher 视图渲染 */
  legend?: { status: string; label: string; hex: string }[];
  /** 批次上传时刻（服务端 'YYYY-MM-DD HH:MM:SS'，UTC+8） */
  uploadedAt?: string | null;
  /** 该批次最近一次成功的 BI 实时同步时刻（续科率 / 续生率明细）；比上传新时，两个时刻都要摆出来 */
  biSyncedAt?: string | null;
  /** 该批次最近一次成功的 Boss 实时业绩同步时刻；业绩不是 Excel 那份时也必须写出来 */
  bossSyncedAt?: string | null;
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
  biSyncedAt = null,
  bossSyncedAt = null,
  warningCount = 0,
  errorCount = 0,
  warningGroups = [],
  errorGroups = [],
  warningsDismissed = false,
  onDismissWarnings,
  actions,
}: Props) {
  const [warningOpen, setWarningOpen] = useState(false);
  const warningRef = useRef<HTMLDivElement | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMoreOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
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
  const biLabel = formatUploadedAt(biSyncedAt);
  const bossLabel = formatUploadedAt(bossSyncedAt);
  const stampOf = (raw?: string | null): number | null => {
    if (!raw) return null;
    const t = Date.parse(raw.replace(' ', 'T') + '+08:00');
    return Number.isFinite(t) ? t : null;
  };
  // 实时同步往往比 Excel 上传更近：每条来源自己的时刻都写出来，谁新谁旧一目了然。
  // 只显示上传时间，会让人以为看到的是那天早上导入的静态表（BI 同步一次也不动它）。
  const uploadTime = stampOf(uploadedAt);
  const newerThanUpload = (t: number | null) => t !== null && (uploadTime === null || t > uploadTime);
  const biIsNewer = !!biLabel && newerThanUpload(stampOf(biSyncedAt));
  const bossIsNewer = !!bossLabel && newerThanUpload(stampOf(bossSyncedAt));
  const excelIsStale = biIsNewer || bossIsNewer;
  // 当前停在过程表时，「更多分析」自己就是高亮项：否则五个主标签全灰，用户不知道自己在哪
  const inSecondary = SECONDARY_VIEWS.includes(view);

  return (
    <div className="space-y-3">
      {/* 标题与操作区各自成块、各占一行：flex-wrap + justify-between 在窄屏会把
          「更新于」胶囊和批次下拉挤到同一行的夹缝里，读起来像两块内容打架。 */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">续费分析</h1>
            {uploadedLabel && (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1',
                  excelIsStale
                    ? 'bg-slate-50 text-slate-500 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800'
                    : 'bg-emerald-50 text-emerald-700 ring-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900/60',
                )}
                title="这批 Excel 的上传时刻（UTC+8）：表里带的业绩、课时只到那一刻"
              >
                <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', excelIsStale ? 'bg-slate-400' : 'bg-emerald-500')} />
                {excelIsStale ? 'Excel 导入 ' : '更新于 '}{uploadedLabel}
              </span>
            )}
            {biLabel && (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1',
                  biIsNewer
                    ? 'bg-sky-50 text-sky-700 ring-sky-100 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900/60'
                    : 'bg-slate-50 text-slate-500 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800',
                )}
                title="续科率 / 续生率明细最近一次从 BI 实时同步的时刻（UTC+8）"
              >
                <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', biIsNewer ? 'bg-sky-500' : 'bg-slate-400')} />
                BI 同步 {biLabel}
              </span>
            )}
            {bossLabel && (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1',
                  bossIsNewer
                    ? 'bg-violet-50 text-violet-700 ring-violet-100 dark:bg-violet-950/40 dark:text-violet-300 dark:ring-violet-900/60'
                    : 'bg-slate-50 text-slate-500 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800',
                )}
                title="业绩最近一次从 Boss 实时同步的时刻（UTC+8）：现金流那一页的金额到这刻为止"
              >
                <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', bossIsNewer ? 'bg-violet-500' : 'bg-slate-400')} />
                业绩同步 {bossLabel}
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
                      <p className="mt-1 text-slate-500 dark:text-slate-400">另有 {errorCount} 条明细错误，可在「续费数据接入」的导入问题里逐条查看。</p>
                    )}
                    {errorGroups.length > 0 && (
                      <div className="mt-2 rounded-lg bg-red-50/70 px-2 py-1.5 dark:bg-red-950/30">
                        <p className="text-[11px] font-medium text-red-600 dark:text-red-300">阻断错误</p>
                        <IssueGroupList groups={errorGroups} />
                      </div>
                    )}
                    <div className="mt-3 flex items-center justify-between">
                      <Link to="/renewal/upload" className="text-brand-600 hover:underline dark:text-brand-400">去查看导入问题 →</Link>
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

      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800">
      <nav role="tablist" aria-label="看板视图" className="flex flex-wrap items-center gap-1">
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
      </nav>

      {/* 过程表入口：主标签只留五个决策视图，其余七个收在这里，窄屏也不会把标签挤成两行 */}
      <div className="relative" ref={moreRef}>
        <button
          type="button"
          onClick={() => setMoreOpen(open => !open)}
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          className={cn(
            'relative -mb-px inline-flex items-center gap-1 rounded-t-lg px-3.5 py-2 text-sm font-medium transition-colors',
            inSecondary
              ? 'text-brand-700 dark:text-brand-300'
              : 'text-slate-500 hover:bg-slate-100/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200',
          )}
        >
          {inSecondary ? labelOf(view) : '更多分析'}
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', moreOpen && 'rotate-180')} aria-hidden />
          {inSecondary && <span aria-hidden className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />}
        </button>
        {moreOpen && (
          <div
            role="menu"
            aria-label="更多分析视图"
            className="absolute right-0 top-full z-[1200] mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-modal dark:border-slate-700 dark:bg-slate-900"
          >
            {SECONDARY_VIEWS.map(key => {
              const active = view === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => { onViewChange(key); setMoreOpen(false); }}
                  className={cn(
                    'block w-full px-3 py-2 text-left text-sm transition-colors',
                    active
                      ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                      : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60',
                  )}
                >
                  {labelOf(key)}
                </button>
              );
            })}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

