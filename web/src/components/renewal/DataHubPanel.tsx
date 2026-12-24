import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Circle, Database, Loader2, MinusCircle, RefreshCw, XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import {
  fetchDataHubStatus,
  saveTeachingToken,
  startSyncCenterRun,
  type DataHubStatus,
  type DataInventoryItem,
  type DataSyncJob,
  type DataSyncStep,
  type InventoryDomain,
  type InventoryState,
} from '../../lib/operations';
import { cn, formatDate, relativeTime } from '../../lib/utils';
import { Button } from '../ui/Button';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { Input } from '../ui/Field';
import { useToast } from '../ui/Toast';
import ConnectionPanel from '../teachingData/ConnectionPanel';
import BiSyncButton from './BiSyncButton';
import SyncCenterPanel from './SyncCenterPanel';
import CoverageMapPanel from './CoverageMapPanel';

interface Props {
  /** 同步完成后通知外面的报表列表刷新 */
  onChanged?: () => void;
}

const STATE_TEXT: Record<string, string> = {
  ok: '已同步',
  stale: '该更新了',
  empty: '还没数据',
  auth: '需要登录',
  failed: '同步失败',
};

const STATE_TONE: Record<string, string> = {
  ok: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  stale: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  empty: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  auth: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  failed: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

const SOURCE_TONE: Record<string, string> = {
  BI: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
  BOSS: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  教学平台: 'bg-teal-50 text-teal-700 dark:bg-teal-500/10 dark:text-teal-300',
  Excel: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  'BI / Excel': 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
  'BOSS / Excel': 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
};

const INVENTORY_STATE_TEXT: Record<InventoryState, string> = {
  ok: '正常', stale: '该更新了', empty: '暂无数据', unknown: '无时间',
};

const INVENTORY_STATE_TONE: Record<InventoryState, string> = {
  ok: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  stale: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  empty: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  unknown: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
};

function inventoryUnit(item: DataInventoryItem): string {
  if (!item.months) return '—';
  if (item.unit === '周') return item.months + ' 周';
  if (item.unit === '日') return item.months + ' 天';
  if (item.unit === '批') return item.months + ' 批';
  return item.months + ' 个月';
}

function currentMonth(): string {
  const now = new Date();
  return String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

function stepIcon(step: DataSyncStep) {
  if (step.status === 'running') return <Loader2 className="h-4 w-4 animate-spin text-brand-600" />;
  if (step.status === 'succeeded') return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
  if (step.status === 'failed') return <XCircle className="h-4 w-4 text-red-600" />;
  if (step.status === 'skipped') return <MinusCircle className="h-4 w-4 text-slate-400" />;
  return <Circle className="h-4 w-4 text-slate-300" />;
}

function finishedCount(job: DataSyncJob): number {
  return job.steps.filter(step => step.status === 'succeeded' || step.status === 'skipped' || step.status === 'failed').length;
}

/**
 * 数据接入中心：一处登录三家，一处看本地库有什么。
 *
 * 登录态本来就有三套（BI/BOSS 的 SSO、教学平台的 access-token），这里不重新发明，
 * 只把三套入口摆在一页，登录完统一跑后台同步任务，再把每张表落了多少行显示出来。
 */
export default function DataHubPanel({ onChanged }: Props) {
  const { success, error: toastError } = useToast();
  const [status, setStatus] = useState<DataHubStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(currentMonth);
  const [domain, setDomain] = useState<'all' | InventoryDomain>('all');
  const [teachingOpen, setTeachingOpen] = useState(false);
  const notifiedJob = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await fetchDataHubStatus(month);
      setStatus(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取数据接入状态失败');
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => { void load(); }, [load]);

  // 后台任务跑着才轮询；跑完自动停，别让页面一直空转查库
  useEffect(() => {
    if (status?.job?.status !== 'running') return;
    const timer = setInterval(() => { void load(); }, 3000);
    return () => clearInterval(timer);
  }, [status?.job?.status, load]);

  // 任务刚跑完时通知外层刷新一次报表/看板；同一 job 只通知一次
  useEffect(() => {
    if (status?.job?.status !== 'done') return;
    if (notifiedJob.current === status.job.id) return;
    notifiedJob.current = status.job.id;
    onChanged?.();
  }, [status?.job?.id, status?.job?.status, onChanged]);

  const startAutoRun = useCallback(async (categories: string[], label: string) => {
    try {
      await startSyncCenterRun({ mode: 'incremental', categories });
      success(label + '已登录，正在后台更新对应数据');
      await load();
      onChanged?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : '启动自动同步失败';
      toastError(message);
      await load();
    }
  }, [load, onChanged, success, toastError]);

  const handleTeachingToken = useCallback(async (token: string) => {
    try {
      await saveTeachingToken(token);
      setTeachingOpen(false);
      // 只启动教学平台 3S：不借机刷新 BI 的月度矩阵或排课快照。
      await startAutoRun(['teaching_3s'], '教学平台');
    } catch (err) {
      const message = err instanceof Error ? err.message : '保存教学平台登录态失败';
      setError(message);
      toastError(message);
    }
  }, [startAutoRun, toastError]);

  // BI/BOSS 登录后，续科与业绩已由授权控件直接同步；这里只补 BI 其余下游板块。
  const afterBiLogin = useCallback((sources?: { bi: boolean; boss: boolean }) => {
    if (!sources?.bi) return;
    const categories = ['monthly_metrics', 'monthly_matrix', 'teacher_income', 'ops_live', 'finance_daily', 'ops_teaching', 'ops_cashflow', 'ops_capacity', 'plan_snapshot', 'weekly_avg'];
    void startAutoRun(categories, 'BI / BOSS');
  }, [startAutoRun]);

  const disconnectTeaching = useCallback(async () => {
    try {
      await api.delete('/operations/teaching/session');
      success('已断开教学平台');
      setTeachingOpen(false);
      await load();
    } catch (err) {
      toastError(err instanceof Error ? err.message : '断开失败');
    }
  }, [load, success, toastError]);

  const job = status?.job ?? null;
  const teaching = status?.sources?.sources.find(source => source.key === 'teaching');
  const teachingConnected = teaching?.hasSession === true;
  const sources = status?.sources?.sources ?? [];
  const inventory = status?.inventory ?? null;
  const inventoryDomains = inventory?.domains ?? [];
  const visibleDomains = useMemo(
    () => inventoryDomains.filter(item => domain === 'all' || item.key === domain),
    [inventoryDomains, domain],
  );
  const activeDomainSummary = domain === 'all' ? null : inventoryDomains.find(item => item.key === domain) ?? null;
  const domainItems = useCallback(
    (key: InventoryDomain): DataInventoryItem[] => (inventory?.items ?? []).filter(item => item.domain === key),
    [inventory],
  );
  const inventoryStale = inventoryDomains.reduce((sum, item) => sum + item.stale, 0);
  const inventoryEmpty = inventoryDomains.reduce((sum, item) => sum + item.empty, 0);

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="数据接入中心"
        description="BI、BOSS、教学平台在这里各登录一次；登录后自动把数据同步进本地库，下面就是库里现在有什么。"
        icon={<Database className="h-5 w-5 text-brand-600" />}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="month"
              value={month}
              onChange={event => setMonth(event.target.value)}
              className="h-9 w-full text-xs sm:w-[150px]"
              aria-label="同步月份"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void load()}
              icon={<RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />}
            >
              刷新
            </Button>
          </div>
        )}
      />
      <CardBody className="space-y-5">
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-3">
          {sources.map(source => {
            // 自动同步没跑过不代表库里没数：Excel 上传的底表只落在明细表里。
            // 这两种情况分开说，别把「库里 364 行」写成「0 行 · 从未同步」。
            const localRows = source.localRows ?? 0;
            const onlyLocal = source.state === 'empty' && localRows > 0;
            return (
            <div key={source.key} className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-900 dark:text-white">{source.label}</span>
                <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium',
                  onlyLocal ? 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300' : STATE_TONE[source.state] ?? STATE_TONE.empty)}>
                  {onlyLocal ? '库里有数' : STATE_TEXT[source.state] ?? source.state}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">{source.detail}</p>
              <p className="mt-1 text-[11px] text-slate-400">
                {source.rows > 0
                  ? source.rows.toLocaleString('zh-CN') + ' 行 · ' + (source.syncedAt ? relativeTime(source.syncedAt) : '从未同步')
                  : localRows > 0
                    ? '本次没取到 · 库里 ' + localRows.toLocaleString('zh-CN') + ' 行'
                    : '0 行 · 从未同步'}
              </p>
              {source.key === 'teaching' && (
                <p className="mt-1 text-[11px] text-slate-400">登录态：{source.hasSession ? '已保存，过期需重登' : '未登录'}</p>
              )}
              <div className="mt-2">
                {source.key === 'teaching' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setTeachingOpen(open => !open)}
                  >
                    {teachingOpen ? '收起登录' : teachingConnected ? '重新登录教学平台' : '登录教学平台'}
                  </Button>
                ) : null}
              </div>
            </div>
            );
          })}
          {sources.length === 0 && !loading && (
            <p className="text-xs text-slate-500">还没有三源状态：先在续费分析页同步一次，或直接点右上「全部同步」。</p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 px-3 py-2.5 dark:border-slate-700/60">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">BI / BOSS 账号登录</p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">一次登录同时换 BI 与 BOSS 会话；也可以在授权面板里分别粘 Cookie。</p>
          </div>
          <BiSyncButton
            inline
            onSynced={() => void load()}
            onAllSynced={afterBiLogin}
          />
        </div>

        {teachingOpen && (
          <ConnectionPanel
            connected={teachingConnected}
            shared={teachingConnected}
            allowRelogin={teachingConnected}
            onToken={token => void handleTeachingToken(token)}
            onDisconnect={() => void disconnectTeaching()}
          />
        )}

        {job && (
          <div className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">
                {job.status === 'running' ? <Loader2 className="h-4 w-4 animate-spin text-brand-600" /> : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                {job.status === 'running' ? '正在同步' : '上次同步'}
                <span className="text-xs font-normal text-slate-500">{job.reason} · {job.month} 起 {job.months} 个月</span>
              </div>
              <span className="text-[11px] text-slate-400">
                {finishedCount(job)}/{job.steps.length} 步 · {job.finishedAt ? relativeTime(job.finishedAt) : '进行中'}
              </span>
            </div>
            <ul className="mt-2 divide-y divide-neutral-100 dark:divide-slate-800">
              {job.steps.map(step => (
                <li key={step.key} className="flex items-start gap-2 py-1.5 text-xs">
                  <span className="mt-0.5">{stepIcon(step)}</span>
                  <span className="w-28 flex-shrink-0 text-slate-700 dark:text-slate-200">{step.label}</span>
                  <span className="flex-1 text-slate-500 dark:text-slate-400">{step.message || '等待中'}</span>
                  {step.rows > 0 && <span className="text-slate-400">{step.rows.toLocaleString('zh-CN')} 行</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {status?.syncCenter && (
          <SyncCenterPanel
            initial={status.syncCenter}
            onChanged={() => { void load(); onChanged?.(); }}
          />
        )}

        {status?.readiness && (
          <div className="space-y-4">
            <div>
              <h3 className="mb-1 text-sm font-medium text-slate-900 dark:text-white">看板数据就绪 · {status.readiness.month}</h3>
              <p className="mb-2 text-[11px] text-slate-400">按当前账号、所选月份核对该看板依赖的明细或指标事实；历史同步成功不等于本月有数。</p>
              <div className="space-y-2">
                {status.readiness.boards.map(item => (
                  <div key={item.id} className="rounded-xl border border-neutral-200 p-3 dark:border-slate-700/60">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-800 dark:text-slate-100">{item.label}</span>
                      <span className={cn('rounded px-1.5 py-0.5 text-[10px]', item.state === 'ready' ? 'bg-emerald-50 text-emerald-700' : item.state === 'failed' ? 'bg-rose-50 text-rose-700' : item.state === 'partial' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600')}>{item.state === 'ready' ? '就绪' : item.state === 'failed' ? '同步失败' : item.state === 'partial' ? '部分就绪' : '缺数据'}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                      {item.required.map(asset => (
                        <span key={asset.key} className={asset.status === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'} title={[asset.message, asset.snapshotDate ? `逐节考勤快照 ${asset.snapshotDate}` : null, asset.chargedRows !== undefined ? `已扣费 ${asset.chargedRows.toLocaleString('zh-CN')} 行` : null].filter(Boolean).join('；') || undefined}>
                          {asset.status === 'ok' ? '✓' : asset.status === 'failed' ? '✕' : '○'} {asset.label} · {asset.rows.toLocaleString('zh-CN')} 行
                          {asset.snapshotDate && <span className="text-slate-400">{' · 快照 '}{asset.snapshotDate}</span>}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium text-slate-900 dark:text-white">指标同步明细 <span className="ml-1 text-xs font-normal text-slate-400">所选月份事实行 / 最近一次同步返回行</span></h3>
              <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-slate-700/60">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400"><tr><th className="px-3 py-2 font-medium">报表 / 指标</th><th className="px-3 py-2 font-medium">来源</th><th className="px-3 py-2 font-medium">最近同步</th><th className="px-3 py-2 text-right font-medium">本月事实行</th><th className="px-3 py-2 text-right font-medium">指标数</th><th className="px-3 py-2 text-right font-medium">最近返回行</th><th className="px-3 py-2 font-medium">覆盖月份</th><th className="px-3 py-2 font-medium">说明</th></tr></thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-slate-800">
                    {status.readiness.metrics.map(m => (
                      <tr key={m.code} className="text-slate-600 dark:text-slate-300">
                        <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-100">{m.title}</td>
                        <td className="px-3 py-2">{m.source === 'bi' ? 'BI' : '教学平台'}</td>
                        <td className="px-3 py-2">{m.fetchedAt ? relativeTime(m.fetchedAt) : '从未同步'}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{m.factRows.toLocaleString('zh-CN')}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{m.metricCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{m.lastSyncRows.toLocaleString('zh-CN')}</td>
                        <td className="px-3 py-2 text-[11px]">{m.coveredMonths.length > 0 ? m.coveredMonths.join('、') : '—'}</td>
                        <td className="max-w-[240px] px-3 py-2 text-[11px] text-slate-400">{m.message || (m.missing.length > 0 ? '缺列：' + m.missing.join('、') : '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

{status && <CoverageMapPanel refreshKey={status.generatedAt} />}

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-slate-900 dark:text-white">
              本地数据库现状
              <span className="ml-2 text-xs font-normal text-slate-400">共 {status?.inventory.totalRows.toLocaleString('zh-CN') ?? 0} 行</span>
            </h3>
            <span className="text-[11px] text-slate-400">全库物理表 · 所有账号与批次 · {status ? formatDate(status.generatedAt) : ''}</span>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <button
              type="button"
              onClick={() => setDomain('all')}
              aria-pressed={domain === 'all'}
              data-testid="data-inventory-domain-all"
              className={cn(
                'rounded-xl border p-3 text-left transition-colors',
                domain === 'all'
                  ? 'border-brand-300 bg-brand-50/60 ring-1 ring-brand-200 dark:border-brand-500/40 dark:bg-brand-500/10 dark:ring-brand-500/30'
                  : 'border-neutral-200 bg-white hover:border-brand-200 hover:bg-neutral-50 dark:border-slate-700/60 dark:bg-slate-900/40 dark:hover:bg-slate-800/60',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-900 dark:text-white">全部业务域</span>
                <span className="text-[10px] text-slate-400">{inventory?.items.length ?? 0} 类</span>
              </div>
              <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-white">{status?.inventory.totalRows.toLocaleString('zh-CN') ?? 0}<span className="ml-1 text-[10px] font-normal text-slate-400">行</span></p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {inventoryStale > 0 ? inventoryStale + ' 类该更新了' : '时间范围均正常'}
                {inventoryEmpty > 0 ? ' · ' + inventoryEmpty + ' 类暂无数据' : ''}
              </p>
            </button>
            {inventoryDomains.map(item => (
              <button
                key={item.key}
                type="button"
                onClick={() => setDomain(domain === item.key ? 'all' : item.key)}
                aria-pressed={domain === item.key}
                data-testid={'data-inventory-domain-' + item.key}
                className={cn(
                  'rounded-xl border p-3 text-left transition-colors',
                  domain === item.key
                    ? 'border-brand-300 bg-brand-50/60 ring-1 ring-brand-200 dark:border-brand-500/40 dark:bg-brand-500/10 dark:ring-brand-500/30'
                    : 'border-neutral-200 bg-white hover:border-brand-200 hover:bg-neutral-50 dark:border-slate-700/60 dark:bg-slate-900/40 dark:hover:bg-slate-800/60',
                )}
                title={item.hint}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-900 dark:text-white">{item.label}</span>
                  <span className="text-[10px] text-slate-400">{item.items} 类</span>
                </div>
                <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-white">{item.rows.toLocaleString('zh-CN')}<span className="ml-1 text-[10px] font-normal text-slate-400">行</span></p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {item.latest ? '最近写入 ' + relativeTime(item.latest) : '还没有写入'}
                  {item.empty > 0 ? ' · ' + item.empty + ' 类空' : ''}
                  {item.stale > 0 ? ' · ' + item.stale + ' 类过期' : ''}
                </p>
              </button>
            ))}
          </div>

          {activeDomainSummary && (
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              正在只看「{activeDomainSummary.label}」：{activeDomainSummary.hint}
              <span className="ml-2 text-slate-400">再点一次业务域卡片回到全部</span>
            </p>
          )}

          <div className="mt-3 space-y-3">
            {visibleDomains.map(item => {
              const rows = domainItems(item.key);
              return (
                <section key={item.key} data-testid={'data-inventory-section-' + item.key} className="overflow-hidden rounded-xl border border-neutral-200 dark:border-slate-700/60">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 bg-neutral-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/40">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-xs font-medium text-slate-800 dark:text-slate-100">{item.label}</h4>
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-neutral-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-700">{item.items} 类 · {item.rows.toLocaleString('zh-CN')} 行</span>
                        {item.stale > 0 && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{item.stale} 类该更新了</span>}
                        {item.empty > 0 && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">{item.empty} 类暂无数据</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">{item.hint}{item.latest ? ' · 最近写入 ' + relativeTime(item.latest) : ''}</p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white text-slate-500 dark:bg-slate-900/40 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2 font-medium">数据块</th>
                          <th className="px-3 py-2 font-medium">来源</th>
                          <th className="px-3 py-2 text-right font-medium">行数</th>
                          <th className="px-3 py-2 font-medium">覆盖范围</th>
                          <th className="px-3 py-2 font-medium">最近写入</th>
                          <th className="px-3 py-2 font-medium">状态</th>
                          <th className="px-3 py-2 font-medium">说明</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 dark:divide-slate-800">
                        {rows.map(row => {
                          const state = (row.state ?? 'ok') as InventoryState;
                          return (
                            <tr key={row.key} data-testid={'data-inventory-item-' + row.key} className="text-slate-600 dark:text-slate-300">
                              <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-100">{row.label}</td>
                              <td className="px-3 py-2">
                                <span className={cn('rounded px-1.5 py-0.5 text-[10px]', SOURCE_TONE[row.source] ?? SOURCE_TONE.Excel)}>{row.source}</span>
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums">{row.rows.toLocaleString('zh-CN')}</td>
                              <td className="px-3 py-2 tabular-nums">{inventoryUnit(row)}<span className="ml-1 text-slate-400">{row.range}</span></td>
                              <td className="px-3 py-2" title={row.latest ?? undefined}>{row.latest ? relativeTime(row.latest) : '—'}</td>
                              <td className="px-3 py-2">
                                <span className={cn('inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium', INVENTORY_STATE_TONE[state] ?? INVENTORY_STATE_TONE.empty)}>
                                  <span className="text-[8px]">●</span>
                                  {row.stateLabel ?? INVENTORY_STATE_TEXT[state]}
                                </span>
                              </td>
                              <td className="max-w-[260px] px-3 py-2 text-[11px] text-slate-400">{row.note}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })}
          </div>

          {inventory && inventory.items.length === 0 && (
            <div className="rounded-xl border border-dashed border-neutral-200 px-3 py-6 text-center text-xs text-slate-400 dark:border-slate-700/60">
              库里还没有任何经营数据
            </div>
          )}
          <p className="mt-2 text-[11px] text-slate-400">
            行数含历史批次，同一月份多次同步会重复计数；「状态」按该表的更新节奏判断：月度 45 天、周度 14 天、逐日 5 天、快照 7 天、批次 60 天。全库口径，不按账号过滤。
          </p>
        </div>
      </CardBody>
    </Card>
  );
}
