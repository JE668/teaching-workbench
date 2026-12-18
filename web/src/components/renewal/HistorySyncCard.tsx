import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock3, History, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '../ui/Button';
import { Card, CardBody, CardHeader } from '../ui/Card';
import {
  fetchHistoryStatus,
  triggerHistorySync,
  type HistoryMonthRow,
  type HistoryStatus,
} from '../../lib/renewalBi';

/** 状态表一次问多少个月：2015-01 到当月共 144 个月，窗口给到 180 能一次看全 */
const HISTORY_WINDOW = 180;

/**
 * 历史回填：把 BI 的续科/续生、Boss 的合同业绩按月补进库。
 *
 * 页面只做两件事：把「哪个月拿到过什么」摊开，把「再补一次」的按钮给出来。
 * 每个月的结果必须分开显示（已同步 / 无数据 / 失败 / 需授权），
 * 因为「BI 那个月没开表」和「同步失败了」是完全不同的处置：
 * 前者不用管，后者要去重授权。
 */

/** 一个月里单个来源的处境 → 一句话 + 色 */
function stepChip(row: { status: string; rows: number } | null): { text: string; tone: string } {
  if (!row) return { text: '未同步', tone: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' };
  if (row.status === 'succeeded') return { text: row.rows > 0 ? '✓ ' + row.rows + ' 行' : '✓ 已同步', tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400' };
  if (row.status === 'empty') return { text: '该月无数据', tone: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' };
  if (row.status === 'auth_expired') return { text: '需重新授权', tone: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400' };
  return { text: '失败', tone: 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400' };
}

export default function HistorySyncCard({ onDone, pollMs = 2000 }: { onDone?: () => void; pollMs?: number }) {
  const [status, setStatus] = useState<HistoryStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // 上一拍是不是在跑：只有「跑过又停下」才算跑完，页面刚打开时不能凭空通知父级
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    try {
      // 窗口放到 180 个月：业绩能追到 2015-01，窗口太短会把最早那几年截掉
      const next = await fetchHistoryStatus(HISTORY_WINDOW);
      setStatus(next);
      setError('');
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取同步状态失败');
      return null;
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!status) return;
    if (wasRunning.current && !status.job.running) onDone?.();
    wasRunning.current = status.job.running;
  }, [status, onDone]);

  // 回填在后台跑，页面按节拍问进度；跑完就停，别让轮询一直挂着
  useEffect(() => {
    if (!status?.job.running) return;
    const timer = window.setInterval(() => { void load(); }, pollMs);
    return () => window.clearInterval(timer);
  }, [status?.job.running, load, pollMs]);

  async function start(all: boolean) {
    setBusy(true);
    try {
      const result = await triggerHistorySync(all ? { all: true } : { count: 12 });
      await load();
      if (!result.started) setError(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动回填失败');
    } finally {
      setBusy(false);
    }
  }

  const job = status?.job;
  const running = Boolean(job?.running);
  const rows: HistoryMonthRow[] = status?.months ?? [];
  const doneCount = rows.filter(row => row.bi?.status === 'succeeded').length;

  return (
    <Card>
      <CardHeader
        title="历史同步（BI + Boss）"
        description="按月补，两次请求之间停 2.6 秒，避免撞内网风控；已同步成功的月份默认跳过"
        action={(
          <div className="flex items-center gap-2">
            {running && (
              <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                已回填 {job?.done ?? 0}/{job?.total ?? 0} 个月
              </span>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => void start(true)}
              disabled={busy || running}
              title={
                '从业绩最早的一个月（' + (status?.bossEarliest ?? '2015-01') + '）一路补到当月：' +
                '2022-09 之前 BI 没有续科明细，那几个月只补业绩。一个月约 3 秒，全量十几分钟'
              }
            >
              <History className="mr-1 h-3.5 w-3.5" />
              {running ? '回填中…' : '补齐 ' + (status?.bossEarliest ?? '2015-01') + ' 起'}
            </Button>
            <Button size="sm" onClick={() => void start(false)} disabled={busy || running}>
              <History className="mr-1 h-3.5 w-3.5" />
              {running ? '回填中…' : '回填最近 12 个月'}
            </Button>
          </div>
        )}
      />
      <CardBody className="space-y-3 p-5">
        {error && (
          <div className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {job?.aborted && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{job.message}：重新保存 Cookie 后再点一次，会从停下的那个月接着补。</span>
          </div>
        )}

        {rows.length === 0 ? (
          <p className="text-xs text-slate-400 dark:text-slate-500">还没有同步记录。</p>
        ) : (
          <div className="max-h-96 overflow-y-auto overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400 dark:text-slate-500">
                  <th className="py-1.5 pr-3 font-medium">月份</th>
                  <th className="py-1.5 pr-3 font-medium">续科 / 续生</th>
                  <th className="py-1.5 pr-3 font-medium">合同业绩</th>
                  <th className="py-1.5 font-medium">最近同步</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice().reverse().map((row) => {
                  // 早于 BI 最早月（2022-09）的月份，BI 里本来就没有这行数据，
                  // 显示「未同步」像是在等一件永远等不到的事，改说「BI 无此月」。
                  const biTooEarly = !row.bi && row.statMonth < (status?.earliest ?? '2022-09');
                  const bi = biTooEarly
                    ? { text: 'BI 无此月', tone: 'bg-slate-50 text-slate-400 dark:bg-slate-800/60 dark:text-slate-500' }
                    : stepChip(row.bi);
                  const boss = stepChip(row.boss);
                  const at = row.bi?.at ?? row.boss?.at ?? null;
                  return (
                    <tr key={row.statMonth} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 pr-3 font-medium tabular-nums text-slate-700 dark:text-slate-200">{row.statMonth}</td>
                      <td className="py-1.5 pr-3">
                        <span className={'rounded px-1.5 py-0.5 ' + bi.tone}>{bi.text}</span>
                      </td>
                      <td className="py-1.5 pr-3">
                        <span className={'rounded px-1.5 py-0.5 ' + boss.tone}>{boss.text}</span>
                      </td>
                      <td className="py-1.5 text-slate-400 dark:text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Clock3 className="h-3 w-3" />
                          {at ? at.slice(0, 16) : '—'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
          <span>
            {rows.length} 个月的窗口里，{doneCount} 个月拿到了 BI 明细。回填可以断点续跑：停在哪个月，下次从那个月接着补；
            「该月无数据」表示对应来源该月返回 0 行（BI 尚未开表，或 Boss 该月没有签约业绩/预存券），不是同步失败；「需重新授权」要去重新保存 Cookie。
          </span>
        </p>
        <p className="text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
          两边不是同一条时间线：BI 的续科/续生明细最早只到 2022-09（再往前系统里就没有月份了），
          Boss 的合同业绩能追到 2015-01。所以 2022-09 之前的月份只有业绩、续科那列空着，不是缺数据 —— 
          「补齐」会一并把这些月补上，那些月不会去查 BI。
        </p>
      </CardBody>
    </Card>
  );
}
