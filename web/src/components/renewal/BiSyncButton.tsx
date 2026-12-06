/**
 * BI 同步控件：一个按钮 + 一句真实状态 + 一个授权入口。
 *
 * 为什么不是自动定时：BI 的会话是浏览器 SSO Cookie，过期时间不受我们控制。
 * 定时任务在 cookie 过期后只会每天静默失败一次，人还以为数据是新的。
 * 改成「登录工作台后自动同步一次 + 这里手动补一次」，每次同步都留真实时刻。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CloudDownload, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '../ui/Button';
import { cn } from '../../lib/utils';
import {
  describeSyncState,
  fetchBiSyncStatus,
  isAuthExpiredError,
  saveBiSessionCookie,
  triggerBiSync,
  type BiSyncSummary,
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
  const [busy, setBusy] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [cookie, setCookie] = useState('');
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const alive = useRef(true);

  const loadStatus = useCallback(async () => {
    try {
      const next = await fetchBiSyncStatus();
      if (alive.current) setSummary(next);
      return next;
    } catch {
      // 状态接口失败不该打断看板，保持上一次已知状态
      return null;
    }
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
    setBusy(true);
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
      setBusy(false);
    }
  }, [loadStatus, onSynced]);

  const saveCookie = useCallback(async () => {
    const raw = cookie.trim();
    if (!raw) { setError('请粘贴 Cookie 请求头'); return; }
    setSaving(true);
    setError(null);
    try {
      const result = await saveBiSessionCookie(raw);
      const probed = result.probe?.total;
      if (result.probe?.error) {
        setError('Cookie 存下了，但探活失败：' + result.probe.error);
      } else {
        setHint('授权已保存' + (probed ? '，本月 ' + probed + ' 科次可用' : '') + '，正在同步…');
        setPanelOpen(false);
        setCookie('');
        setBusy(true);
        await loadStatus();
        await runSync();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }, [cookie, loadStatus, runSync]);

  const state = describeSyncState(summary);
  const toneClass = state.tone === 'warn'
    ? 'text-amber-600 dark:text-amber-400'
    : state.tone === 'ok'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <div className={cn('relative flex items-center gap-2', className)} ref={panelRef}>
      <Button
        variant="outline"
        size="md"
        disabled={busy}
        onClick={() => void runSync()}
        icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
        title="从 BI 拉取本月续科率、续生率明细并写入本地库"
      >
        {busy ? '同步中…' : '同步 BI'}
      </Button>
      <button
        type="button"
        onClick={() => setPanelOpen(open => !open)}
        className={cn('inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:underline', toneClass)}
        title={summary?.message ?? (summary?.syncedAt ? '上次成功同步：' + summary.syncedAt : '尚未同步')}
        aria-label="BI 同步状态与授权"
      >
        {state.tone === 'warn' && <ShieldAlert className="h-3 w-3" aria-hidden />}
        {state.text}
      </button>

      {(hint || error) && !panelOpen && (
        <span className={cn('max-w-[220px] truncate text-[11px]', error ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400')} title={error ?? hint ?? ''}>
          {error ?? hint}
        </span>
      )}

      {panelOpen && (
        <div className="absolute right-0 top-full z-[1200] mt-2 w-[360px] rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-modal dark:border-slate-700 dark:bg-slate-900">
          <p className="font-medium text-slate-800 dark:text-slate-100">BI 授权</p>
          <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
            在浏览器登录 <span className="font-mono">bi.xiaojiaoyu100.com</span>，打开 DevTools → Network →
            任意一条 <span className="font-mono">/api/v2.0</span> 请求 → Request Headers → 复制整行 Cookie 的值，
            粘贴到这里。只存在服务器本地（0600），不写日志。
          </p>
          <textarea
            value={cookie}
            onChange={event => setCookie(event.target.value)}
            rows={4}
            spellCheck={false}
            placeholder="session_ac_ex_prd=…; sessionac-prd=…"
            aria-label="BI Cookie"
            className="mt-2 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          />
          {error && <p className="mt-1.5 text-red-600 dark:text-red-400">{error}</p>}
          {hint && !error && <p className="mt-1.5 text-emerald-600 dark:text-emerald-400">{hint}</p>}
          <div className="mt-3 flex items-center justify-between">
            <button
              type="button"
              onClick={() => { setPanelOpen(false); setError(null); }}
              className="rounded-md px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              关闭
            </button>
            <Button variant="primary" size="sm" disabled={saving} onClick={() => void saveCookie()}>
              {saving ? '验证中…' : '保存并验证'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
