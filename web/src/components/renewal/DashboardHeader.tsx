import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';

export type DashboardViewKey =
  | 'teacher' | 'group' | 'manager' | 'funnel' | 'risk'
  | 'deposit' | 'panorama' | 'window' | 'action' | 'subject' | 'recon' | 'plan'
  | 'followup' | 'capacity';
export interface ViewNavItem { key: DashboardViewKey; label: string }
/** 决策视图直接读 BI / BOSS 同步数据；教师统计、对账、计划等旧 Excel 视图已退役。 */
export const MAIN_VIEWS: DashboardViewKey[] = ['action', 'funnel', 'subject', 'manager', 'followup', 'capacity'];
export const SECONDARY_VIEWS: DashboardViewKey[] = ['deposit', 'window'];
const VIEW_HINT: Record<DashboardViewKey, string> = {
  action: '今日该催名单：把续费窗口与预存券合成一张每日行动清单',
  teacher: '', group: '', recon: '', plan: '', panorama: '',
  manager: '来自 BOSS 的续费合同业绩与学管目标完成率；不等同于财务确认营收或实际到账',
  funnel: '去重学生口径的续费率与未续名单，来自 BI',
  risk: '', subject: '续科率染色 · 紫=该科已续，绿=整生已续，均来自 BI',
  deposit: '定金券的支付、核销与回款机会，来自 BOSS',
  window: '学生×科目的剩余课时，按窗口排序，来自 BI',
  followup: '未续费学生按剩余课时排序，谁先打电话',
  capacity: '教师产能、退费责任、月末外推与预存账龄',
};
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
/** 服务端时间戳 → 北京时间；解析不出来返回 null。 */
export function formatUploadedAt(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const iso = raw.includes('T') ? raw : raw.replace(' ', 'T') + '+08:00';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ' · 周' + WEEKDAY[d.getUTCDay()];
}
interface Props {
  view: DashboardViewKey;
  onViewChange: (view: DashboardViewKey) => void;
  labelOf: (view: DashboardViewKey) => string;
  biSyncedAt?: string | null;
  bossSyncedAt?: string | null;
  actions?: ReactNode;
}
export default function DashboardHeader({ view, onViewChange, labelOf, biSyncedAt, bossSyncedAt, actions }: Props) {
  const [moreOpen, setMoreOpen] = useState(false);
  const inSecondary = SECONDARY_VIEWS.includes(view);
  const biLabel = formatUploadedAt(biSyncedAt);
  const bossLabel = formatUploadedAt(bossSyncedAt);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">续费分析</h1>
            {biLabel && <span title="续科率 / 续生率明细最近一次从 BI 同步的时刻（北京时间）" className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-sky-100 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900/60">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-sky-500" />BI 同步 {biLabel}
            </span>}
            {bossLabel && <span title="业绩最近一次从 BOSS 同步的时刻（北京时间）" className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700 ring-1 ring-violet-100 dark:bg-violet-950/40 dark:text-violet-300 dark:ring-violet-900/60">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-violet-500" />业绩同步 {bossLabel}
            </span>}
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{VIEW_HINT[view]}</p>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800">
        <nav role="tablist" aria-label="看板视图" className="flex flex-wrap items-center gap-1">
          {MAIN_VIEWS.map(key => <button key={key} role="tab" aria-selected={view === key} onClick={() => onViewChange(key)} className={cn('relative -mb-px rounded-t-lg px-3.5 py-2 text-sm font-medium transition-colors', view === key ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500 hover:bg-slate-100/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200')}><span>{labelOf(key)}</span>{view === key && <span aria-hidden className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />}</button>)}
        </nav>
        <div className="relative">
          <button type="button" onClick={() => setMoreOpen(open => !open)} aria-haspopup="menu" aria-expanded={moreOpen} className={cn('relative -mb-px inline-flex items-center gap-1 rounded-t-lg px-3.5 py-2 text-sm font-medium transition-colors', inSecondary ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500 hover:bg-slate-100/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200')}>{inSecondary ? labelOf(view) : '更多分析'}<ChevronDown className={cn('h-3.5 w-3.5 transition-transform', moreOpen && 'rotate-180')} aria-hidden /></button>
          {moreOpen && <div role="menu" aria-label="更多分析视图" className="absolute right-0 top-full z-[1200] mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-modal dark:border-slate-700 dark:bg-slate-900">
            {SECONDARY_VIEWS.map(key => <button key={key} type="button" role="menuitemradio" aria-checked={view === key} onClick={() => { onViewChange(key); setMoreOpen(false); }} className={cn('block w-full px-3 py-2 text-left text-sm transition-colors', view === key ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-900/30 dark:text-brand-300' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-800 dark:hover:bg-slate-800/60')}>{labelOf(key)}</button>)}
          </div>}
        </div>
      </div>
    </div>
  );
}