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
  ssoAdoptCookie,
  ssoLogin,
  ssoSendCode,
  ssoVerifyCode,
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
  const [saving, setSaving] = useState<'bi' | 'boss' | 'sso' | null>(null);
  /** 授权面板的两个入口：账号直登优先，Cookie 粘贴留作退路 */
  const [authTab, setAuthTab] = useState<'account' | 'cookie'>('account');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [ssoBusy, setSsoBusy] = useState<'login' | 'send' | 'verify' | null>(null);
  const [twoStep, setTwoStep] = useState<{ id: string; method: string; mask?: string } | null>(null);
  const [code, setCode] = useState('');
  const [ssoCookie, setSsoCookie] = useState('');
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

  const runSync = useCallback(async (keepHint = false) => {
    setBusy('bi');
    setError(null);
    if (!keepHint) setHint(null);
    try {
      const result = await triggerBiSync();
      if (result.status === 'succeeded') {
        const text = '已同步 ' + result.statMonth + '：续科 ' + result.subjectRows + ' 科次 / 续生 ' + result.studentRows + ' 人';
        setHint(prev => (prev ? prev + '；' + text : text));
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

  const runBossSync = useCallback(async (keepHint = false) => {
    setBusy('boss');
    setError(null);
    if (!keepHint) setHint(null);
    try {
      const result = await triggerBossSync();
      if (result.status === 'succeeded') {
        const text = '业绩已同步 ' + result.statMonth + '：' + result.perfRows + ' 条 / ¥' + Math.round(result.totalAmount).toLocaleString('zh-CN');
        setHint(prev => (prev ? prev + '；' + text : text));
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

  /** 一次点击跑两路：先 BI 再 Boss；任一路要求授权就停在面板上。 */
  const runAll = useCallback(async () => {
    setHint(null);
    await runSync(true);
    await runBossSync(true);
  }, [runBossSync, runSync]);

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

  /** 账号登录成功后的统一收尾：刷新状态 → 自动各同步一次 → 关面板 */
  const afterSsoOk = useCallback(async (result: Awaited<ReturnType<typeof ssoLogin>>) => {
    if (result.summary) setSummary(result.summary);
    if (result.bossSummary) setBoss(result.bossSummary);
    setPanelOpen(false);
    setPassword('');
    setCookie('');
    setBossCookie('');
    setTwoStep(null);
    setCode('');
    const biOk = result.bi?.authorized === true;
    const bossOk = result.boss?.authorized === true;
    if (!biOk || !bossOk) {
      const d = result.diagnostics;
      const detail = [result.bi?.message, result.boss?.message].filter(Boolean).join(' / ');
      setError(
        (biOk ? 'BI 会话已拿到，但 Boss 没换出来：' : bossOk ? 'Boss 会话已拿到，但 BI 没换出来：' : '登录成功，但两个系统的会话都没换出来：') + detail +
        (d ? '｜BI ' + d.bi + '｜Boss ' + d.boss + '｜SSO Cookie ' + (d.cookieNames.join(',') || '空') : '') +
        (d?.steps?.length ? '｜过程：' + d.steps.join('｜') : ''),
      );
      return;
    }
    setHint('账号登录成功：' + [biOk ? 'BI 续科/续生' : null, bossOk ? 'Boss 业绩' : null].filter(Boolean).join(' + ') + '，正在同步…');
    await loadStatus();
    try {
      if (biOk) await runSync();
      if (bossOk) await runBossSync();
    } finally {
      setBusy(null);
    }
  }, [loadStatus, runBossSync, runSync]);

  const handleSsoLogin = useCallback(async () => {
    if (!account.trim() || !password) { setError('请填写账号和密码'); return; }
    setSsoBusy('login');
    setError(null);
    setHint(null);
    try {
      const result = await ssoLogin(account.trim(), password);
      if (result.needTwoStep && result.twoStepId) {
        setTwoStep({ id: result.twoStepId, method: result.methods?.[0] ?? 'sms', mask: result.phoneMask });
        setHint(result.message ?? '需要二次验证，请获取验证码');
        return;
      }
      if (!result.ok) {
        setError(result.shouldPassCaptcha
          ? '服务端这次要求滑块验证，账号直登走不通，请切到「粘贴 Cookie」'
          : (result.message ?? '登录失败'));
        return;
      }
      await afterSsoOk(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setSsoBusy(null);
    }
  }, [account, afterSsoOk, password]);

  const handleAdoptSso = useCallback(async () => {
    if (!ssoCookie.trim()) { setError('请粘贴 SSO Cookie'); return; }
    setSaving('sso');
    setError(null);
    setHint(null);
    try {
      const result = await ssoAdoptCookie(ssoCookie.trim());
      if (!result.ok) { setError(result.message ?? '这条 Cookie 换不出会话'); return; }
      setSsoCookie('');
      await afterSsoOk(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '授权失败');
    } finally {
      setSaving(null);
    }
  }, [afterSsoOk, ssoCookie]);

  const handleSendCode = useCallback(async () => {
    if (!twoStep) return;
    setSsoBusy('send');
    setError(null);
    try {
      const result = await ssoSendCode(twoStep.id, twoStep.method);
      if (result.ok) setHint(result.message || '验证码已发送');
      else setError(result.message || '验证码发送失败');
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证码发送失败');
    } finally {
      setSsoBusy(null);
    }
  }, [twoStep]);

  const handleSsoVerify = useCallback(async () => {
    if (!twoStep || !code.trim()) { setError('请填写验证码'); return; }
    setSsoBusy('verify');
    setError(null);
    try {
      const result = await ssoVerifyCode(twoStep.id, code.trim(), twoStep.method);
      if (!result.ok) { setError(result.message ?? '验证码校验失败'); return; }
      await afterSsoOk(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证码校验失败');
    } finally {
      setSsoBusy(null);
    }
  }, [afterSsoOk, code, twoStep]);

  const toneOf = (tone: 'ok' | 'warn' | 'idle'): string => (tone === 'warn'
    ? 'text-amber-600 dark:text-amber-400'
    : tone === 'ok'
      // 绿色既被读成「刚同步成功」又被读成「数据健康」，两种含义都不该由颜色单独承担；颜色只留给要人处理的事
      ? 'text-slate-600 dark:text-slate-300'
      : 'text-slate-500 dark:text-slate-400');

  const state = describeSyncState(summary);
  const bossState = describeBossSyncState(boss);
  // BI 与 Boss 是同一套 SSO 登录（一次授权两边都用），所以入口、状态都合成一个：
  // 两个并排的按钮只会让人以为要分别登录两次。
  const mergedTone: 'ok' | 'warn' | 'idle' =
    state.tone === 'warn' || bossState.tone === 'warn' ? 'warn' : state.tone === 'ok' && bossState.tone === 'ok' ? 'ok' : 'idle';
  const mergedText = state.text + ' · ' + bossState.text;
  const mergedTitle = [summary?.message ?? (summary?.syncedAt ? '上次同步：' + summary.syncedAt : '尚未同步'),
    boss?.message ?? (boss?.syncedAt ? '上次业绩同步：' + boss.syncedAt : '尚未同步业绩')].join('\n');

  return (
    <div className={cn('relative flex items-center gap-2', className)} ref={panelRef}>
      <Button
        variant="outline"
        size="md"
        disabled={busy !== null}
        onClick={() => void runAll()}
        icon={busy !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
        title="一次同步两路：BI 的续科率 / 续生率明细 + Boss 的个人业绩明细"
      >
        {busy === 'bi' ? '同步续科/续生…' : busy === 'boss' ? '同步业绩…' : '同步数据'}
      </Button>
      <button
        type="button"
        onClick={() => setPanelOpen(open => !open)}
        className={cn('inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:underline', toneOf(mergedTone))}
        title={mergedTitle}
        aria-label="同步状态与授权"
      >
        {mergedTone === 'warn' && <ShieldAlert className="h-3 w-3" aria-hidden />}
        {mergedText}
      </button>

      {(hint || error) && !panelOpen && (
        <span className={cn('max-w-[220px] truncate text-[11px]', error ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400')} title={error ?? hint ?? ''}>
          {error ?? hint}
        </span>
      )}

      {panelOpen && (
        <div className="absolute right-0 top-full z-[1200] mt-2 max-h-[70vh] w-[400px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-modal dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            {(['account', 'cookie'] as const).map(tab => (
              <button
                key={tab}
                type="button"
                onClick={() => { setAuthTab(tab); setError(null); }}
                className={cn(
                  'flex-1 rounded-md px-2 py-1 font-medium transition-colors',
                  authTab === tab
                    ? 'bg-white text-slate-800 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
                )}
              >
                {tab === 'account' ? '账号登录' : '粘贴 Cookie'}
              </button>
            ))}
          </div>

          {authTab === 'account' && (
            <div className="mt-3">
              <p className="font-medium text-slate-800 dark:text-slate-100">用晓教育账号登录</p>
              <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
                和「教学数据提取」同一套登录：密码只用于换会话，不落库、不写日志。
                一次登录同时拿到 BI（续科率 / 续生率）与 Boss（个人业绩）两侧的授权，登录完自动各同步一次。
              </p>
              <input
                value={account}
                onChange={event => setAccount(event.target.value)}
                placeholder="工号或手机号"
                aria-label="账号"
                autoComplete="username"
                className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              <input
                type="password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') void handleSsoLogin(); }}
                placeholder="密码"
                aria-label="密码"
                autoComplete="current-password"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              {twoStep ? (
                <>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-slate-500 dark:text-slate-400">
                      二次验证{twoStep.mask ? '，发送到 ' + twoStep.mask : ''}
                    </p>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {([{ key: 'sms', label: '短信' }, { key: 'wx', label: '企业微信' }]).map(option => (
                        <button
                          key={option.key}
                          type="button"
                          onClick={() => setTwoStep(prev => (prev ? { ...prev, method: option.key } : prev))}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[11px] transition-colors',
                            twoStep.method === option.key
                              ? 'bg-brand-50 font-medium text-brand-600 dark:bg-brand-500/15 dark:text-brand-300'
                              : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200',
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      value={code}
                      onChange={event => setCode(event.target.value)}
                      onKeyDown={event => { if (event.key === 'Enter') void handleSsoVerify(); }}
                      placeholder="验证码"
                      aria-label="验证码"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                    />
                    <Button variant="outline" size="sm" disabled={ssoBusy !== null} onClick={() => void handleSendCode()}>
                      {ssoBusy === 'send' ? '发送中…' : '获取验证码'}
                    </Button>
                  </div>
                  <div className="mt-2 flex justify-end">
                    <Button variant="primary" size="sm" disabled={ssoBusy !== null || !code.trim()} onClick={() => void handleSsoVerify()}>
                      {ssoBusy === 'verify' ? '验证中…' : '验证并同步'}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="mt-2 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => { setPanelOpen(false); setError(null); }}
                    className="rounded-md px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                  >
                    关闭
                  </button>
                  <Button variant="primary" size="sm" disabled={ssoBusy !== null} onClick={() => void handleSsoLogin()}>
                    {ssoBusy === 'login' ? '登录中…' : '登录并同步'}
                  </Button>
                </div>
              )}
            </div>
          )}

          {authTab === 'cookie' && (
            <>
          <div className="mt-3">
            <p className="font-medium text-slate-800 dark:text-slate-100">只贴 SSO 的 Cookie（一次管两边）</p>
            <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
              在 <span className="font-mono">login.xiaojiaoyu100.com</span> 任一请求里复制整行 Cookie，
              服务端用它分别换出 BI token 与 Boss 会话，比贴两遍省事。
            </p>
            <textarea
              value={ssoCookie}
              onChange={event => setSsoCookie(event.target.value)}
              rows={2}
              spellCheck={false}
              placeholder="session_ac_ex_prd=…; sessionac-prd=…"
              aria-label="SSO Cookie"
              className="mt-2 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
            <div className="mt-2 flex justify-end">
              <Button variant="primary" size="sm" disabled={saving === 'sso'} onClick={() => void handleAdoptSso()}>
                {saving === 'sso' ? '换会话中…' : '用 SSO Cookie 授权'}
              </Button>
            </div>
          </div>

          <div className="my-3 border-t border-slate-100 pt-3 dark:border-slate-800">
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
              <span className="min-w-0 flex-1 truncate pr-2 text-[11px] text-slate-400 dark:text-slate-500">
                {boss?.message ?? '尚未同步业绩'}
              </span>
              <Button variant="primary" size="sm" disabled={saving === 'boss'} onClick={() => void saveCookie('boss')}>
                {saving === 'boss' ? '验证中…' : '保存并验证'}
              </Button>
            </div>
          </div>
          </div>
            </>
          )}

          {error && <p className="mt-2 text-red-600 dark:text-red-400">{error}</p>}
          {hint && !error && <p className="mt-2 text-emerald-600 dark:text-emerald-400">{hint}</p>}
        </div>
      )}
    </div>
  );
}
