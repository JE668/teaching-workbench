/**
 * 数据同步控件：两个来源、两个按钮、一个授权面板。
 *
 * 为什么不是自动定时：BI / Boss 的会话都是浏览器 SSO Cookie，过期时间不受我们控制。
 * 定时任务在 cookie 过期后只会每天静默失败一次，人还以为数据是新的。
 * 改成「登录工作台后自动同步一次 + 这里手动补一次」，每次同步都留真实时刻。
 *
 * 为什么分两个按钮：续科/续生（bi.xiaojiaoyu100.com）与个人业绩（xhboss）是两套接口、
 * 两串 cookie，任一侧过期不该把另一侧也标红。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CloudDownload, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '../ui/Button';
import { cn } from '../../lib/utils';
import {
  describeBossSyncState,
  describeSyncState,
  fetchBiSyncStatus,
  fetchBossSyncStatus,
  isAuthExpiredError,
  saveBiSessionCookie,
  saveBossSessionCookie,
  triggerBiSync,
  triggerBossSync,
  type BiSyncSummary,
  type BossSyncSummary,
} from '../../lib/renewalBi';

interface Props {
  /** 同步成功后回调：页面据此重新拉报表列表与当前视图 */
  onSynced?: (reportId: number | null) => void;
  className?: string;
}

const POLL_MS = 2500;
const POLL_MAX = 40;

export default function BiSyncButton({ onSynced, className }: Props) {
  const [summary, setSummary] = useState<BiSyncSummary | null>(null);
  const [boss, setBoss] = useState<BossSyncSummary | null>(null);
  const [busy, setBusy] = useState<'bi' | 'boss' | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [cookie, setCookie] = useState('');
  const [bossCookie, setBossCookie] = useState('');
  const [saving, setSaving] = useState<'bi' | 'boss' | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const alive = useRef(true);

  const loadStatus = useCallback(async () => {
    const [biNext, bossNext] = await Promise.all([
      fetchBiSyncStatus().catch(() => null),
      fetchBossSyncStatus().catch(() => null),
    ]);
    if (!alive.current) return;
    if (biNext) setSummary(biNext);
    if (bossNext) setBoss(bossNext);
  }, []);

  useEffect(() => {
    alive.current = true;
    void loadStatus();
    return () => { alive.current = false; };
  }, [loadStatus]);

  // 后端同步是同步执行的（一次几秒），但仍是异步 HTTP：按钮置忙时轮询状态，
  // 免得用户看到「点了没反应」而反复点。
  useEffect(() => {
    if (!busy) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      void loadStatus();
      if (tries >= POLL_MAX) clearInterval(timer);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [busy, loadStatus]);

  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPanelOpen(false); };
    const onDown = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setPanelOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [panelOpen]);

  const runSync = useCallback(async () => {
    setBusy('bi');
    setError(null);
    setHint(null);
    try {
      const result = await triggerBiSync();
      if (result.status === 'succeeded') {
        setHint('已同步 ' + result.statMonth + '：续科 ' + result.subjectRows + ' 科次 / 续生 ' + result.studentRows + ' 人');
        await loadStatus();
        onSynced?.(result.reportId ?? null);
      } else {
        setError(result.message || '同步失败');
        if (result.status === 'auth_expired') setPanelOpen(true);
        await loadStatus();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '同步失败';
      setError(message);
      if (isAuthExpiredError(message)) setPanelOpen(true);
      await loadStatus();
    } finally {
      setBusy(null);
    }
  }, [loadStatus, onSynced]);

  const runBossSync = useCallback(async () => {
    setBusy('boss');
    setError(null);
    setHint(null);
    try {
      const result = await triggerBossSync();
      if (result.status === 'succeeded') {
        setHint('业绩已同步 ' + result.statMonth + '：' + result.perfRows + ' 条 / ¥' + Math.round(result.totalAmount).toLocaleString('zh-CN'));
        await loadStatus();
        onSynced?.(result.reportId ?? null);
      } else {
        setError(result.message || '业绩同步失败');
        if (result.status === 'auth_expired') setPanelOpen(true);
        await loadStatus();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '业绩同步失败';
      setError(message);
      if (isAuthExpiredError(message)) setPanelOpen(true);
      await loadStatus();
    } finally {
      setBusy(null);
    }
  }, [loadStatus, onSynced]);

  const saveCookie = useCallback(async (target: 'bi' | 'boss') => {
    const raw = (target === 'bi' ? cookie : bossCookie).trim();
    if (!raw) { setError('请粘贴 Cookie 请求头'); return; }
    setSaving(target);
    setError(null);
    try {
      if (target === 'bi') {
        const result = await saveBiSessionCookie(raw);
        if (result.probe?.error) {
          setError('Cookie 存下了，但探活失败：' + result.probe.error);
        } else {
          setHint('BI 授权已保存' + (result.probe?.total ? '，本月 ' + result.probe.total + ' 科次可用' : '') + '，正在同步…');
          setPanelOpen(false);
          setCookie('');
          setBusy('bi');
          await loadStatus();
          await runSync();
        }
      } else {
        const result = await saveBossSessionCookie(raw);
        if (result.probe?.message) {
          setError('Cookie 存下了，但探活失败：' + result.probe.message);
        } else {
          setHint('业绩授权已保存' + (result.probe?.records ? '，本月 ' + result.probe.records + ' 条可见' : '') + '，正在同步…');
          setPanelOpen(false);
          setBossCookie('');
          setBusy('boss');
          await loadStatus();
          await runBossSync();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(null);
    }
  }, [bossCookie, cookie, loadStatus, runBossSync, runSync]);

  const toneOf = (tone: 'ok' | 'warn' | 'idle'): string => (tone === 'warn'
    ? 'text-amber-600 dark:text-amber-400'
    : tone === 'ok'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-slate-500 dark:text-slate-400');

  const state = describeSyncState(summary);
  const bossState = describeBossSyncState(boss);

  return (
    <div className={cn('relative flex items-center gap-2', className)} ref={panelRef}>
      <Button
        variant="outline"
        size="md"
        disabled={busy !== null}
        onClick={() => void runSync()}
        icon={busy === 'bi' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
        title="从 BI 拉取本月续科率、续生率明细并写入本地库"
      >
        {busy === 'bi' ? '同步中…' : '同步 BI'}
      </Button>
      <Button
        variant="outline"
        size="md"
        disabled={busy !== null}
        onClick={() => void runBossSync()}
        icon={busy === 'boss' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
        title="从 Boss 校长拉取本月个人业绩明细（合同级）"
      >
        {busy === 'boss' ? '同步中…' : '同步业绩'}
      </Button>
      <button
        type="button"
        onClick={() => setPanelOpen(open => !open)}
        className={cn('inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:underline', toneOf(state.tone))}
        title={summary?.message ?? (summary?.syncedAt ? '上次成功同步：' + summary.syncedAt : '尚未同步')}
        aria-label="BI 同步状态与授权"
      >
        {state.tone === 'warn' && <ShieldAlert className="h-3 w-3" aria-hidden />}
        {state.text}
      </button>
      <span className="text-slate-300 dark:text-slate-600">·</span>
      <button
        type="button"
        onClick={() => setPanelOpen(open => !open)}
        className={cn('inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:underline', toneOf(bossState.tone))}
        title={boss?.message ?? (boss?.syncedAt ? '上次业绩同步：' + boss.syncedAt : '尚未同步业绩')}
        aria-label="业绩同步状态与授权"
      >
        {bossState.tone === 'warn' && <ShieldAlert className="h-3 w-3" aria-hidden />}
        {bossState.text}
      </button>

      {(hint || error) && !panelOpen && (
        <span className={cn('max-w-[220px] truncate text-[11px]', error ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400')} title={error ?? hint ?? ''}>
          {error ?? hint}
        </span>
      )}

      {panelOpen && (
        <div className="absolute right-0 top-full z-[1200] mt-2 max-h-[70vh] w-[380px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-modal dark:border-slate-700 dark:bg-slate-900">
          <p className="font-medium text-slate-800 dark:text-slate-100">BI 授权（续科率 / 续生率）</p>
          <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
            在浏览器登录 <span className="font-mono">bi.xiaojiaoyu100.com</span>，打开 DevTools → Network →
            任意一条 <span className="font-mono">/api/v2.0</span> 请求 → Request Headers → 复制整行 Cookie 的值，
            粘贴到这里。只存在服务器本地（0600），不写日志。
          </p>
          <textarea
            value={cookie}
            onChange={event => setCookie(event.target.value)}
            rows={3}
            spellCheck={false}
            placeholder="session_ac_ex_prd=…; sessionac-prd=…"
            aria-label="BI Cookie"
            className="mt-2 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          />
          <div className="mt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => { setPanelOpen(false); setError(null); }}
              className="rounded-md px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              关闭
            </button>
            <Button variant="primary" size="sm" disabled={saving === 'bi'} onClick={() => void saveCookie('bi')}>
              {saving === 'bi' ? '验证中…' : '保存并验证'}
            </Button>
          </div>

          <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <p className="font-medium text-slate-800 dark:text-slate-100">业绩授权（Boss 校长）</p>
            <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
              在 <span className="font-mono">xhboss.xiaojiaoyu100.com</span> 登录后，打开「个人业绩统计」页面，
              DevTools → Network → 任何一条 <span className="font-mono">ReportAction</span> 请求 → 复制整行 Cookie。
              必须包含 <span className="font-mono">SPRING-SESSION-ID</span>，少它服务端只回空页。
            </p>
            <textarea
              value={bossCookie}
              onChange={event => setBossCookie(event.target.value)}
              rows={3}
              spellCheck={false}
              placeholder="SPRING-SESSION-ID=…; session_ac_ex_prd=…"
              aria-label="业绩 Cookie"
              className="mt-2 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                {boss?.message ?? '尚未同步业绩'}
              </span>
              <Button variant="primary" size="sm" disabled={saving === 'boss'} onClick={() => void saveCookie('boss')}>
                {saving === 'boss' ? '验证中…' : '保存并验证'}
              </Button>
            </div>
          </div>

          {error && <p className="mt-2 text-red-600 dark:text-red-400">{error}</p>}
          {hint && !error && <p className="mt-2 text-emerald-600 dark:text-emerald-400">{hint}</p>}
        </div>
      )}
    </div>
  );
}
