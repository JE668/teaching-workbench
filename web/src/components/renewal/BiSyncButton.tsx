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
import { readRetryAfter } from '../../api/client';
import {
  describeBossSyncState,
  describeSyncState,
  fetchBiSyncStatus,
  fetchBossSyncStatus,
  fetchSsoCredential,
  isAuthExpiredError,
  saveBiSessionCookie,
  saveBossSessionCookie,
  ssoAdoptCookie,
  ssoLogin,
  ssoPollQr,
  ssoSendCode,
  ssoStartQr,
  ssoVerifyCode,
  triggerBiSync,
  triggerBossSync,
  type BiSyncSummary,
  type BossSyncSummary,
  type SsoCredential,
  type SsoQrState,
} from '../../lib/renewalBi';
import SsoQr from './SsoQr';

interface Props {
  /** 同步成功后回调：页面据此重新拉报表列表与当前视图 */
  onSynced?: (reportId: number | null) => void;
  className?: string;
  /** 嵌在数据接入页里用：不显示同步按钮，授权面板在文档流里展开，不做浮层 */
  inline?: boolean;
  /** 登录或手动同步完成后告知实际登录成功的来源；只补该来源的下游板块，不触发另一平台。 */
  onAllSynced?: (sources?: { bi: boolean; boss: boolean; teaching?: boolean }) => void;
  /** 外部入口（如教学平台卡片）要打开同一套授权面板时，把这个数 +1。 */
  openSignal?: number;
}

const POLL_MS = 2500;
const POLL_MAX = 40;

/** 二次验证方式：wxcode 企业微信收验证码、qr 企业微信扫码、sms 手机短信 */
type MfaMode = 'wxcode' | 'qr' | 'sms';
const MFA_KEY = 'renewal.sso.mfa';

/** 默认企业微信验证码：扫码还要掏手机对准，验证码在企微里点一下就来 */
function readMfaMode(): MfaMode {
  try {
    const saved = localStorage.getItem(MFA_KEY);
    if (saved === 'wxcode' || saved === 'qr' || saved === 'sms') return saved;
  } catch {
    // 隐私模式禁用 localStorage 时按默认走，不影响登录
  }
  return 'wxcode';
}

const MFA_TABS: Array<[MfaMode, string]> = [['wxcode', '企微验证码'], ['qr', '企微扫码'], ['sms', '短信']];
const MFA_LABEL: Record<MfaMode, string> = { wxcode: '企业微信验证码', qr: '企业微信扫码', sms: '手机短信验证码' };

function persistMfaMode(mode: MfaMode): void {
  try { localStorage.setItem(MFA_KEY, mode); } catch { /* 同上，存不下就算了 */ }
}

export default function BiSyncButton({ onSynced, className, inline = false, onAllSynced, openSignal }: Props) {
  const [summary, setSummary] = useState<BiSyncSummary | null>(null);
  const [boss, setBoss] = useState<BossSyncSummary | null>(null);
  const [busy, setBusy] = useState<'bi' | 'boss' | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  // 教学平台卡片也走同一套账号登录：外部把 openSignal +1 就打开这个授权面板
  useEffect(() => {
    if (openSignal && openSignal > 0) setPanelOpen(true);
  }, [openSignal]);
  const [cookie, setCookie] = useState('');
  const [bossCookie, setBossCookie] = useState('');
  const [saving, setSaving] = useState<'bi' | 'boss' | 'sso' | null>(null);
  /** 授权面板的两个入口：账号直登优先，Cookie 粘贴留作退路 */
  const [authTab, setAuthTab] = useState<'account' | 'cookie'>('account');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [ssoBusy, setSsoBusy] = useState<'login' | 'send' | 'verify' | null>(null);
  const [twoStep, setTwoStep] = useState<{ id: string; mask?: string } | null>(null);
  const [code, setCode] = useState('');
  const [ssoCookie, setSsoCookie] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 记住账号密码：SSO 每次都要求扫码，存密码只为省掉重输这一步，不是免验证 */
  const [remember, setRemember] = useState(true);
  const [savedCred, setSavedCred] = useState<SsoCredential | null>(null);
  /** 二次验证：企微验证码 / 企微扫码 / 短信三种都能用，默认给最省事的企微验证码 */
  const [qr, setQr] = useState<{ payload?: string; image?: string } | null>(null);
  const [qrState, setQrState] = useState<SsoQrState | 'loading'>('loading');
  const [qrMsg, setQrMsg] = useState<string>('');
  const [mfaMode, setMfaMode] = useState<MfaMode>(readMfaMode);
  /** 这个 twoStepId 上是否已经发过码：来回切页签时不重复触发发送 */
  const [codeSentFor, setCodeSentFor] = useState<string | null>(null);
  /** 服务端 retryAfter 驱动的发码倒计时（秒），> 0 时禁用发送 */
  const [sendCooldown, setSendCooldown] = useState(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    if (sendCooldown <= 0) return;
    const timer = setTimeout(() => setSendCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [sendCooldown]);

  const startSendCooldown = useCallback((seconds: unknown) => {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value <= 0) return;
    setSendCooldown(Math.max(1, Math.ceil(value)));
  }, []);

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

  // 已保存的账号：面板打开前就把账号填好。密码不回前端，服务端在登录时自己取。
  useEffect(() => {
    let live = true;
    void fetchSsoCredential()
      .then(cred => {
        if (!live || !cred) return;
        setSavedCred(cred);
        setAccount(prev => prev || cred.account);
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);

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
        const deposit = typeof result.depositRows === 'number'
          ? '；预存券 ' + result.depositRows + ' 张 / ¥' + Math.round(result.depositAmount ?? 0).toLocaleString('zh-CN')
          : '';
        const text = '业绩已同步 ' + result.statMonth + '：' + result.perfRows + ' 条 / ¥' +
          Math.round(result.totalAmount).toLocaleString('zh-CN') + deposit;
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
    onAllSynced?.({ bi: true, boss: true });
  }, [onAllSynced, runBossSync, runSync]);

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
          onAllSynced?.({ bi: true, boss: false });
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
          onAllSynced?.({ bi: false, boss: true });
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
    setSendCooldown(0);
    setCode('');
    setQr(null);
    setQrState('loading');
    setQrMsg('');
    const biOk = result.bi?.authorized === true;
    const bossOk = result.boss?.authorized === true;
    const teachingOk = result.teaching?.authorized === true;
    const missing = [!biOk ? 'BI' : null, !bossOk ? 'Boss' : null, !teachingOk ? '教学平台' : null].filter(Boolean);
    if (missing.length > 0) {
      const d = result.diagnostics;
      const okNames = [biOk ? 'BI' : null, bossOk ? 'Boss' : null, teachingOk ? '教学平台' : null].filter(Boolean).join(' + ');
      const detail = [result.bi?.message, result.boss?.message, result.teaching?.message].filter(Boolean).join(' / ');
      setError(
        (okNames ? okNames + ' 会话已拿到，但 ' + missing.join('、') + ' 没换出来：' : '登录成功，但三个系统的会话都没换出来：') + detail +
        (d ? '｜BI ' + d.bi + '｜Boss ' + d.boss + '｜教学 ' + (d.teaching ?? '') + '｜SSO Cookie ' + (d.cookieNames.join(',') || '空') : '') +
        (d?.steps?.length ? '｜过程：' + d.steps.join('｜') : ''),
      );
      return;
    }
    setHint('账号登录成功：' + [biOk ? 'BI 续科/续生' : null, bossOk ? 'Boss 业绩' : null, teachingOk ? '教学平台' : null].filter(Boolean).join(' + ') + '，正在同步…');
    await loadStatus();
    try {
      if (biOk) await runSync();
      if (bossOk) await runBossSync();
    } finally {
      setBusy(null);
      // BOSS 刚由 runBossSync 拉完；BI 续科/续生刚拉完后，再补 BI 其它经营板块与教学平台。
      onAllSynced?.({ bi: biOk, boss: bossOk, teaching: teachingOk });
    }
  }, [loadStatus, onAllSynced, runBossSync, runSync]);

  // 扫码轮询：2 秒一次，直到确认 / 过期 / 失败。放在 afterSsoOk 之后，因为它要用到它。
  useEffect(() => {
    if (!twoStep || mfaMode !== 'qr') return;
    if (qrState !== 'pending' && qrState !== 'scanned') return;
    let stopped = false;
    const timer = setInterval(() => {
      void ssoPollQr(twoStep.id)
        .then(poll => {
          if (stopped) return;
          setQrState(poll.state);
          setQrMsg(poll.message);
          if (poll.state === 'confirmed' && poll.result) void afterSsoOk(poll.result);
        })
        .catch(() => undefined);
    }, 2500);
    return () => { stopped = true; clearInterval(timer); };
  }, [twoStep, mfaMode, qrState, afterSsoOk]);

  /** 取一张新的企业微信二维码；过期/刷新都走这里 */
  const startQr = useCallback(async (twoStepId: string) => {
    setQrState('loading');
    setQrMsg('正在取二维码…');
    setQr(null);
    try {
      const res = await ssoStartQr(twoStepId);
      if (!res.ok) {
        setQrState('failed');
        setQrMsg(res.message || '取二维码失败');
        return;
      }
      setQr({ payload: res.payload, image: res.image });
      setQrState('pending');
      setQrMsg(res.message || '请用企业微信扫码');
    } catch (err) {
      setQrState('failed');
      setQrMsg(err instanceof Error ? err.message : '取二维码失败');
    }
  }, []);

  /** 发码：短信和企业微信是两条不同的 SSO 端点，服务端已经分好，这里只需给对 method */
  const sendCode = useCallback(async (id: string, method: 'sms' | 'wx') => {
    setSsoBusy('send');
    setError(null);
    try {
      const result = await ssoSendCode(id, method);
      if (!result.ok) {
        startSendCooldown(result.retryAfter);
        setError(result.message || '验证码发送失败');
        return;
      }
      setCodeSentFor(id);
      startSendCooldown(result.retryAfter ?? 60);
      // 服务端把两条上游的 message 都透传回来，措辞不可靠（短信成功也可能回「已发到企业微信」），这里按通道自己说
      setHint(method === 'wx' ? '验证码已发到企业微信' : '验证码已发到手机');
    } catch (err) {
      startSendCooldown(readRetryAfter(err));
      setError(err instanceof Error ? err.message : '验证码发送失败');
    } finally {
      setSsoBusy(null);
    }
  }, [startSendCooldown]);

  const handleSsoLogin = useCallback(async (opts: { silent?: boolean } = {}) => {
    const savedReady = Boolean(savedCred?.hasPassword);
    if (!account.trim() && !savedReady) { setError('请填写账号和密码'); return; }
    if (!password && !savedReady) { setError('请填写账号和密码'); return; }
    setSsoBusy('login');
    setError(null);
    if (!opts.silent) setHint(null);
    try {
      const result = await ssoLogin(account.trim(), password, remember);
      if (result.needTwoStep && result.twoStepId) {
        const offers = result.methods ?? [];
        // 平台只开了一条路时按它走；两条都开时尊重用户上次选的方式
        const mode: MfaMode = offers.includes('sms') && !offers.includes('wx')
          ? 'sms'
          : offers.includes('wx') && !offers.includes('sms')
            ? (mfaMode === 'qr' ? 'qr' : 'wxcode')
            : mfaMode;
        setTwoStep({ id: result.twoStepId, mask: result.phoneMask });
        setMfaMode(mode);
        setCodeSentFor(null);
        setSendCooldown(0);
        setCode('');
        setHint(result.message ?? '需要二次验证');
        if (mode === 'qr') void startQr(result.twoStepId);
        else void sendCode(result.twoStepId, mode === 'sms' ? 'sms' : 'wx');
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
  }, [account, afterSsoOk, mfaMode, password, remember, savedCred, sendCode, startQr]);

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

  const handleSendCode = useCallback(() => {
    if (!twoStep || sendCooldown > 0) return;
    void sendCode(twoStep.id, mfaMode === 'sms' ? 'sms' : 'wx');
  }, [mfaMode, sendCode, sendCooldown, twoStep]);

  /** 换验证方式：切到扫码就取二维码，切到验证码就先发一条（同一个 twoStep 不重复发） */
  const switchMfa = useCallback((mode: MfaMode) => {
    setMfaMode(mode);
    persistMfaMode(mode);
    setError(null);
    if (!twoStep) return;
    if (mode === 'qr') { void startQr(twoStep.id); return; }
    // 两条验证码通道共用同一个 twoStep，已发过就不再发，但提示要跟着当前通道改口
    if (codeSentFor === twoStep.id) {
      setHint(mode === 'sms' ? '验证码已发到手机' : '验证码已发到企业微信');
      return;
    }
    if (sendCooldown > 0) return;
    void sendCode(twoStep.id, mode === 'sms' ? 'sms' : 'wx');
  }, [codeSentFor, sendCode, sendCooldown, startQr, twoStep]);

  const handleSsoVerify = useCallback(async () => {
    if (!twoStep || !code.trim()) { setError('请填写验证码'); return; }
    setSsoBusy('verify');
    setError(null);
    try {
      const result = await ssoVerifyCode(twoStep.id, code.trim(), mfaMode === 'sms' ? 'sms' : 'wx');
      if (!result.ok) { setError(result.message ?? '验证码校验失败'); return; }
      await afterSsoOk(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证码校验失败');
    } finally {
      setSsoBusy(null);
    }
  }, [afterSsoOk, code, mfaMode, twoStep]);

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
  const mergedTitle = [summary?.message ?? (summary?.syncedAt ? '上次同步：' + summary.syncedAt : '尚未同步'),
    boss?.message ?? (boss?.syncedAt ? '上次业绩同步：' + boss.syncedAt : '尚未同步业绩')].join('\n');

  return (
    <div className={cn(inline ? 'relative flex w-full flex-wrap items-center gap-2' : 'relative flex flex-wrap items-center gap-x-2 gap-y-1', className)} ref={panelRef}>
      {!inline && (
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
      )}
      <button
        type="button"
        onClick={() => setPanelOpen(open => !open)}
        className={cn('inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:underline', toneOf(mergedTone))}
        title={mergedTitle}
        aria-label="同步状态与授权"
      >
        {mergedTone === 'warn' && <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden />}
        {/* 两路状态在手机上各自成行：挤成一句会在按钮旁断成「Boss 业 / 绩 3 小 / 时前」 */}
        <span className="flex min-w-0 flex-col items-start gap-0.5 text-left leading-snug sm:flex-row sm:items-center sm:gap-1">
          <span>{state.text}</span>
          <span aria-hidden className="hidden sm:inline">·</span>
          <span>{bossState.text}</span>
        </span>
      </button>
      {inline && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPanelOpen(open => !open)}
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
        >
          {panelOpen ? '收起授权' : mergedTone === 'warn' ? '重新登录 / 授权' : '登录 / 授权'}
        </Button>
      )}

      {(hint || error) && !panelOpen && (
        <span className={cn('max-w-[220px] truncate text-[11px]', error ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400')} title={error ?? hint ?? ''}>
          {error ?? hint}
        </span>
      )}

      {panelOpen && (
        <div className={cn(
          'z-[1200] mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-modal dark:border-slate-700 dark:bg-slate-900',
          inline ? 'w-full' : 'absolute right-0 top-full w-[400px]',
        )}>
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
                和「教学数据提取」同一套登录：一次登录同时拿到 BI（续科率 / 续生率）、Boss（个人业绩）与教学平台（3S 数据）三侧授权，登录完自动各同步一次。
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
                <div className="mt-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate font-medium text-slate-700 dark:text-slate-200">
                      二次验证 · {MFA_LABEL[mfaMode]}
                    </p>
                    <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                      {MFA_TABS.map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => switchMfa(key)}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[11px] transition-colors',
                            mfaMode === key
                              ? 'bg-white font-medium text-slate-700 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                              : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {mfaMode === 'qr' ? (
                    <div className="mt-2 flex gap-3">
                      <div className="shrink-0">
                        <SsoQr payload={qr?.payload} image={qr?.image} size={148} />
                      </div>
                      <div className="min-w-0 flex-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        <p className={cn(qrState === 'scanned' ? 'font-medium text-brand-600 dark:text-brand-300' : '')}>{qrMsg || '请用企业微信扫码'}</p>
                        <p className="mt-1">手机企业微信 → 扫一扫 → 确认登录。扫完这里会自动继续，不用刷新页面。</p>
                        {(qrState === 'expired' || qrState === 'failed') && (
                          <Button variant="outline" size="sm" className="mt-2" onClick={() => void startQr(twoStep.id)}>
                            刷新二维码
                          </Button>
                        )}
                        {qrState === 'confirmed' && <p className="mt-1 text-emerald-600 dark:text-emerald-400">扫码成功，正在换会话…</p>}
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        {mfaMode === 'sms'
                          ? '验证码发到账号绑定的手机' + (twoStep.mask ? '（' + twoStep.mask + '）' : '')
                          : '验证码发到你的企业微信，点开企业微信就能看到'}
                        {codeSentFor === twoStep.id ? '' : '；还没收到就点「发送验证码」'}
                      </p>
                      <div className="mt-1 flex items-center gap-2">
                        <input
                          value={code}
                          onChange={event => setCode(event.target.value)}
                          onKeyDown={event => { if (event.key === 'Enter') void handleSsoVerify(); }}
                          placeholder="验证码"
                          aria-label="验证码"
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                        />
                        <Button variant="outline" size="sm" disabled={ssoBusy !== null || sendCooldown > 0} onClick={() => handleSendCode()}>
                          {ssoBusy === 'send' ? '发送中…' : sendCooldown > 0 ? `${sendCooldown} 秒后重发` : codeSentFor === twoStep.id ? '重新发送' : '发送验证码'}
                        </Button>
                      </div>
                      <div className="mt-2 flex justify-end">
                        <Button variant="primary" size="sm" disabled={ssoBusy !== null || !code.trim()} onClick={() => void handleSsoVerify()}>
                          {ssoBusy === 'verify' ? '验证中…' : '验证并同步'}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="mt-2">
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={event => setRemember(event.target.checked)}
                      className="h-3 w-3 rounded border-slate-300 text-brand-600 focus:ring-brand-400"
                    />
                    记住账号密码（加密存本机，下次登录不用重输）
                  </label>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
                    密码只省掉打字这一步：SSO 每次登录都要过一次二次验证（企业微信验证码 / 扫码 / 短信），会话也会因为长时间不操作被强制退出。
                    {savedCred?.hasPassword ? '已保存 ' + savedCred.account + ' 的密码，点登录会直接把验证码发到你企业微信。' : ''}
                  </p>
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
