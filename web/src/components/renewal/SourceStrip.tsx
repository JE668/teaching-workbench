import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchRenewalSources, type RenewalSourceState, type RenewalSources } from '../../lib/renewalBi';
import { cn } from '../../lib/utils';

/**
 * 三源状态条：BI / BOSS / teaching 各一格。
 *
 * 为什么不做成一个「已同步」的总开关：三个系统各自会过期、各自有缺口，
 * 混成一个灯，出问题时用户不知道该去哪儿重新登录。
 */
const TONE: Record<RenewalSourceState['state'], { dot: string; text: string; ring: string }> = {
  ok: {
    dot: 'bg-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-300',
    ring: 'border-emerald-200/70 dark:border-emerald-800/60',
  },
  stale: {
    dot: 'bg-amber-500',
    text: 'text-amber-700 dark:text-amber-300',
    ring: 'border-amber-200/70 dark:border-amber-800/60',
  },
  auth: {
    dot: 'bg-rose-500',
    text: 'text-rose-700 dark:text-rose-300',
    ring: 'border-rose-200/70 dark:border-rose-800/60',
  },
  failed: {
    dot: 'bg-rose-500',
    text: 'text-rose-700 dark:text-rose-300',
    ring: 'border-rose-200/70 dark:border-rose-800/60',
  },
  empty: {
    dot: 'bg-slate-300 dark:bg-slate-600',
    text: 'text-slate-500 dark:text-slate-400',
    ring: 'border-slate-200 dark:border-slate-700',
  },
};

function ago(stamp: string | null): string {
  if (!stamp) return '从未同步';
  const normalized = stamp.includes('T') ? stamp : stamp.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : normalized + '+08:00';
  const ms = Date.parse(withZone);
  if (!Number.isFinite(ms)) return stamp.slice(0, 16);
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours + ' 小时前';
  return Math.round(hours / 24) + ' 天前';
}

export default function SourceStrip({ month, refreshKey }: { month: string | null; refreshKey?: number }) {
  const [data, setData] = useState<RenewalSources | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    fetchRenewalSources(month ?? undefined)
      .then((result) => {
        if (alive) setData(result);
      })
      .catch(() => {
        if (alive) setFailed(true);
      })
      .finally(() => {});
    return () => {
      alive = false;
    };
  }, [month, refreshKey]);

  if (failed) return null;
  if (!data) return null;

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="三源数据状态">
      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">数据来源</span>
      {data.sources.map((source) => {
        const tone = TONE[source.state];
        const localRows = source.localRows ?? 0;
        // 自动同步没跑过、但库里还有 Excel 上传的底表时，说「库里 N 行」而不是把缺同步说成没数据
        const trailing = source.syncedAt
          ? ago(source.syncedAt)
          : localRows > 0
            ? '库里 ' + localRows.toLocaleString('zh-CN') + ' 行'
            : source.detail;
        const title =
          localRows > 0 && source.rows === 0
            ? source.detail + '；库里已有 ' + localRows.toLocaleString('zh-CN') + ' 行'
            : source.detail;
        return (
          <span
            key={source.key}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]',
              tone.ring,
              tone.text,
            )}
            title={title}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />
            <span className="font-medium">{source.label}</span>
            <span className="opacity-70">{trailing}</span>
          </span>
        );
      })}
      {!data.complete && (
        <Link
          to="/data-governance?view=sync"
          className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-300"
        >
          去数据同步 →
        </Link>
      )}
    </div>
  );
}
