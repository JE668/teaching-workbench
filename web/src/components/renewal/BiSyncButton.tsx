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
  ssoDualLogin,
  ssoDualSendCode,
  ssoDualVerifyCode,
  triggerBiSync,
  triggerBossSync,
  type BiSyncSummary,
  type BossSyncSummary,
  type SsoCredential,
  type SsoDualLaneView,
  type SsoDualResponse,
  type SsoDualSystem,
} from '../../lib/renewalBi';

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

/**
 * 两套验证的通道偏好：上次选过「短信」就沿用，否则默认企业微信验证码。
 * 两条 lane 会尽量错开（一条企微、一条短信），一眼就能看出是两套独立验证。
 */
const MFA_KEY = 'renewal.sso.mfa';

function readPreferredChannel(): 'wx' | 'sms' {
  try {
    return localStorage.getItem(MFA_KEY) === 'sms' ? 'sms' : 'wx';
  } catch {
    return 'wx';
  }
}

function persistPreferredChannel(method: 'wx' | 'sms'): void {
  try {
    localStorage.setItem(MFA_KEY, method === 'sms' ? 'sms' : 'wxcode');
  } catch {
    /* 存不下就算了 */
  }
}

/** 一条 lane 在界面上的状态：两份验证码各自输入、各自倒计时、各自验证。 */
interface DualLaneUi {
  system: SsoDualSystem;
  label: string;
  status: 'pending' | 'done' | 'failed';
  twoStepId?: string;
  methods: string[];
  phoneMask?: string;
  method: 'wx' | 'sms';
  code: string;
  sent: boolean;
  cooldown: number;
  busy: 'send' | 'verify' | null;
  message?: string;
}

function laneInitialMethod(lane: SsoDualLaneView, pendingBefore: number): 'wx' | 'sms' {
  const methods = lane.methods ?? [];
  const canWx = methods.includes('wx');
  const canSms = methods.includes('sms') && Boolean(lane.phoneMask);
  const preferred = readPreferredChannel();
  if (pendingBefore === 0) {
    if (preferred === 'sms' && canSms) return 'sms';
    if (canWx) return 'wx';
    return canSms ? 'sms' : 'wx';
  }
  // 第二条 lane 尽量走另一条通道：一个短信、一个企业微信，各发各的码
  if (preferred === 'sms') return canWx ? 'wx' : 'sms';
  return canSms ? 'sms' : 'wx';
}

function buildLaneUi(views: SsoDualLaneView[]): DualLaneUi[] {
  let pendingBefore = 0;
  return views.map((view) => {
    const method = laneInitialMethod(view, pendingBefore);
    if (view.status === 'pending') pendingBefore += 1;
    return {
      system: view.system,
      label: view.label,
      status: view.status,
      twoStepId: view.twoStepId,
      methods: view.methods ?? [],
      phoneMask: view.phoneMask,
      method,
      code: '',
      sent: false,
      cooldown: 0,
      busy: null,
      message: view.message,
    };
  });
}

function mergeLaneUi(prev: DualLaneUi[], views: SsoDualLaneView[]): DualLaneUi[] {
  return views.map((view) => {
    const old = prev.find((lane) => lane.system === view.system);
    if (!old) return buildLaneUi([view])[0];
    return {
      ...old,
      label: view.label,
      status: view.status,
      twoStepId: view.twoStepId ?? old.twoStepId,
      methods: view.methods ?? old.methods,
      phoneMask: view.phoneMask ?? old.phoneMask,
      message: view.message ?? old.message,
      busy: null,
    };
  });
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
  const [ssoBusy, setSsoBusy] = useState<'login' | null>(null);
  const [ssoCookie, setSsoCookie] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 记住账号密码：SSO 每次登录都要过两套二次验证，存密码只为省掉重输这一步，不是免验证 */
  const [remember, setRemember] = useState(true);
  const [savedCred, setSavedCred] = useState<SsoCredential | null>(null);
  /** 双二次验证：ticket 串起两条 lane（ref 给异步回调用）；lanes 非空时授权面板显示两张验证码卡 */
  const [lanes, setLanes] = useState<DualLaneUi[] | null>(null);
  const lanesRef = useRef<DualLaneUi[] | null>(null);
  const ticketRef = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const alive = useRef(true);

  const updateLanes = useCallback((updater: (prev: DualLaneUi[] | null) => DualLaneUi[] | null) => {
    const next = updater(lanesRef.current);
    lanesRef.current = next;
    setLanes(next);
  }, []);

  const resetDual = useCallback(() => {
    lanesRef.current = null;
    setLanes(null);
    ticketRef.current = null;
  }, []);

  // 两条 lane 各有各的 60 秒冷却：一条短信、一条企业微信可以同时发
  useEffect(() => {
    if (!lanes?.some((lane) => lane.cooldown > 0)) return;
    const timer = setTimeout(() => {
      updateLanes(
        (prev) => prev?.map((lane) => (lane.cooldown > 0 ? { ...lane, cooldown: lane.cooldown - 1 } : lane)) ?? prev,
      );
    }, 1000);
    return () => clearTimeout(timer);
  }, [lanes, updateLanes]);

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
    return () => {
      alive.current = false;
    };
  }, [loadStatus]);

  // 已保存的账号：面板打开前就把账号填好。密码不回前端，服务端在登录时自己取。
  useEffect(() => {
    let live = true;
    void fetchSsoCredential()
      .then((cred) => {
        if (!live || !cred) return;
        setSavedCred(cred);
        setAccount((prev) => prev || cred.account);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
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
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanelOpen(false);
    };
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

  const runSync = useCallback(
    async (keepHint = false) => {
      setBusy('bi');
      setError(null);
      if (!keepHint) setHint(null);
      try {
        const result = await triggerBiSync();
        if (result.status === 'succeeded') {
          const text =
            '已同步 ' +
            result.statMonth +
            '：续科 ' +
            result.subjectRows +
            ' 科次 / 续生 ' +
            result.studentRows +
            ' 人';
          setHint((prev) => (prev ? prev + '；' + text : text));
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
    },
    [loadStatus, onSynced],
  );

  const runBossSync = useCallback(
    async (keepHint = false) => {
      setBusy('boss');
      setError(null);
      if (!keepHint) setHint(null);
      try {
        const result = await triggerBossSync();
        if (result.status === 'succeeded') {
          const deposit =
            typeof result.depositRows === 'number'
              ? '；预存券 ' +
                result.depositRows +
                ' 张 / ¥' +
                Math.round(result.depositAmount ?? 0).toLocaleString('zh-CN')
              : '';
          const text =
            '业绩已同步 ' +
            result.statMonth +
            '：' +
            result.perfRows +
            ' 条 / ¥' +
            Math.round(result.totalAmount).toLocaleString('zh-CN') +
            deposit;
          setHint((prev) => (prev ? prev + '；' + text : text));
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
    },
    [loadStatus, onSynced],
  );

  /** 一次点击跑两路：先 BI 再 Boss；任一路要求授权就停在面板上。 */
  const runAll = useCallback(async () => {
    setHint(null);
    await runSync(true);
    await runBossSync(true);
    onAllSynced?.({ bi: true, boss: true });
  }, [onAllSynced, runBossSync, runSync]);

  const saveCookie = useCallback(
    async (target: 'bi' | 'boss') => {
      const raw = (target === 'bi' ? cookie : bossCookie).trim();
      if (!raw) {
        setError('请粘贴 Cookie 请求头');
        return;
      }
      setSaving(target);
      setError(null);
      try {
        if (target === 'bi') {
          const result = await saveBiSessionCookie(raw);
          if (result.probe?.error) {
            setError('Cookie 存下了，但探活失败：' + result.probe.error);
          } else {
            setHint(
              'BI 授权已保存' +
                (result.probe?.total ? '，本月 ' + result.probe.total + ' 科次可用' : '') +
                '，正在同步…',
            );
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
            setHint(
              '业绩授权已保存' +
                (result.probe?.records ? '，本月 ' + result.probe.records + ' 条可见' : '') +
                '，正在同步…',
            );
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
    },
    [bossCookie, cookie, loadStatus, runBossSync, runSync],
  );

  /** 账号登录成功后的统一收尾：刷新状态 → 自动各同步一次 → 关面板 */
  const afterSsoOk = useCallback(
    async (result: SsoDualResponse) => {
      if (result.summary) setSummary(result.summary);
      if (result.bossSummary) setBoss(result.bossSummary);
      setPanelOpen(false);
      setPassword('');
      setCookie('');
      setBossCookie('');
      resetDual();
      const biOk = result.bi?.authorized === true;
      const bossOk = result.boss?.authorized === true;
      const teachingOk = result.teaching?.authorized === true;
      const missing = [!biOk ? 'BI' : null, !bossOk ? 'Boss' : null, !teachingOk ? '教学平台' : null].filter(Boolean);
      if (missing.length > 0) {
        const d = result.diagnostics;
        const okNames = [biOk ? 'BI' : null, bossOk ? 'Boss' : null, teachingOk ? '教学平台' : null]
          .filter(Boolean)
          .join(' + ');
        const detail = [result.bi?.message, result.boss?.message, result.teaching?.message].filter(Boolean).join(' / ');
        setError(
          (okNames
            ? okNames + ' 会话已拿到，但 ' + missing.join('、') + ' 没换出来：'
            : '登录成功，但三个系统的会话都没换出来：') +
            detail +
            (d
              ? '｜BI ' +
                d.bi +
                '｜Boss ' +
                d.boss +
                '｜教学 ' +
                (d.teaching ?? '') +
                '｜SSO Cookie ' +
                (d.cookieNames.join(',') || '空')
              : '') +
            (d?.steps?.length ? '｜过程：' + d.steps.join('｜') : ''),
        );
        return;
      }
      setHint(
        '账号登录成功：' +
          [biOk ? 'BI 续科/续生' : null, bossOk ? 'Boss 业绩' : null, teachingOk ? '教学平台' : null]
            .filter(Boolean)
            .join(' + ') +
          '，正在同步…',
      );
      await loadStatus();
      try {
        if (biOk) await runSync();
        if (bossOk) await runBossSync();
      } finally {
        setBusy(null);
        // BOSS 刚由 runBossSync 拉完；BI 续科/续生刚拉完后，再补 BI 其它经营板块与教学平台。
        onAllSynced?.({ bi: biOk, boss: bossOk, teaching: teachingOk });
      }
    },
    [loadStatus, onAllSynced, resetDual, runBossSync, runSync],
  );

  /** 给某一条 lane 发码；两条 lane 的冷却互不影响，可以一条短信、一条企业微信同时发 */
  const sendLaneCode = useCallback(
    async (ticket: string, system: SsoDualSystem, method: 'wx' | 'sms') => {
      updateLanes(
        (prev) =>
          prev?.map((lane) => (lane.system === system ? { ...lane, busy: 'send', message: undefined } : lane)) ?? prev,
      );
      try {
        const result = await ssoDualSendCode(ticket, system, method);
        updateLanes(
          (prev) =>
            prev?.map((lane) =>
              lane.system === system
                ? {
                    ...lane,
                    busy: null,
                    sent: lane.sent || result.ok,
                    cooldown: result.ok ? (result.retryAfter ?? 60) : Math.max(lane.cooldown, result.retryAfter ?? 0),
                    message: result.ok ? undefined : result.message || '验证码发送失败',
                  }
                : lane,
            ) ?? prev,
        );
        if (!result.ok) setError(result.message || '验证码发送失败');
      } catch (err) {
        const message = err instanceof Error ? err.message : '验证码发送失败';
        // api 层对 429 会抛 ApiError（带 retryAfter），真实环境走这里按服务端秒数倒计时
        const retryAfter = readRetryAfter(err);
        updateLanes(
          (prev) =>
            prev?.map((lane) =>
              lane.system === system
                ? {
                    ...lane,
                    busy: null,
                    message,
                    ...(retryAfter ? { cooldown: Math.max(lane.cooldown, retryAfter) } : {}),
                  }
                : lane,
            ) ?? prev,
        );
        setError(message);
      }
    },
    [updateLanes],
  );

  /** 只校验一张卡的验证码：这一条过了会标「已通过」，另一条还差就继续等那边的码 */
  const verifyLane = useCallback(
    async (system: SsoDualSystem) => {
      const ticket = ticketRef.current;
      const lane = lanesRef.current?.find((item) => item.system === system);
      if (!ticket || !lane) return;
      if (!lane.code.trim()) {
        setError('请填写验证码');
        return;
      }
      updateLanes(
        (prev) =>
          prev?.map((item) => (item.system === system ? { ...item, busy: 'verify', message: undefined } : item)) ??
          prev,
      );
      setError(null);
      try {
        const result = await ssoDualVerifyCode(ticket, system, lane.code.trim(), lane.method);
        if (result.lanes) updateLanes((prev) => (prev ? mergeLaneUi(prev, result.lanes ?? []) : prev));
        if (result.ok) {
          await afterSsoOk(result);
          return;
        }
        const now = result.lanes?.find((item) => item.system === system);
        if (result.needTwoStep && now?.status === 'done') {
          const rest = result.lanes?.filter((item) => item.status === 'pending').map((item) => item.label) ?? [];
          setHint(
            lane.label +
              ' 二次验证通过' +
              (rest.length ? '，还差 ' + rest.join('、') + '：把另一张卡的验证码也填上，一起登录' : ''),
          );
          setError(null);
          return;
        }
        const message = result.message ?? '验证码校验失败';
        setError(message);
        if (now?.status === 'pending') {
          updateLanes((prev) => prev?.map((item) => (item.system === system ? { ...item, message } : item)) ?? prev);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : '验证码校验失败';
        setError(message);
        updateLanes((prev) => prev?.map((item) => (item.system === system ? { ...item, busy: null } : item)) ?? prev);
      }
    },
    [afterSsoOk, updateLanes],
  );

  /** 切换某一条 lane 的收码通道；同一套验证的短信/企微共用服务端那份码，已发过就不重复发 */
  const switchLaneMethod = useCallback(
    (system: SsoDualSystem, method: 'wx' | 'sms') => {
      const lane = lanesRef.current?.find((item) => item.system === system);
      if (!lane || lane.method === method) return;
      updateLanes((prev) => prev?.map((item) => (item.system === system ? { ...item, method } : item)) ?? prev);
      persistPreferredChannel(method);
      setError(null);
      if (lane.sent || lane.cooldown > 0) {
        if (lane.sent) setHint(method === 'sms' ? '验证码已发到手机' : '验证码已发到企业微信');
        return;
      }
      const ticket = ticketRef.current;
      if (ticket) void sendLaneCode(ticket, system, method);
    },
    [sendLaneCode, updateLanes],
  );

  const handleSsoLogin = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      const savedReady = Boolean(savedCred?.hasPassword);
      if (!account.trim() && !savedReady) {
        setError('请填写账号和密码');
        return;
      }
      if (!password && !savedReady) {
        setError('请填写账号和密码');
        return;
      }
      setSsoBusy('login');
      setError(null);
      if (!opts.silent) setHint(null);
      try {
        const result = await ssoDualLogin(account.trim(), password, remember);
        if (result.needTwoStep && result.ticketId && result.lanes?.length) {
          const initial = buildLaneUi(result.lanes);
          ticketRef.current = result.ticketId;
          lanesRef.current = initial;
          setLanes(initial);
          setHint(result.message ?? '两套二次验证都已发出，请分别输入验证码');
          // 两条 lane 同时自动发码：默认一条企业微信、一条短信
          for (const lane of initial) {
            if (lane.status === 'pending' && lane.twoStepId)
              void sendLaneCode(result.ticketId, lane.system, lane.method);
          }
          return;
        }
        if (!result.ok) {
          setError(
            result.shouldPassCaptcha
              ? '服务端这次要求滑块验证，账号直登走不通，请切到「粘贴 Cookie」'
              : (result.message ?? '登录失败'),
          );
          return;
        }
        await afterSsoOk(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : '登录失败');
      } finally {
        setSsoBusy(null);
      }
    },
    [account, afterSsoOk, password, remember, savedCred, sendLaneCode],
  );

  const handleAdoptSso = useCallback(async () => {
    if (!ssoCookie.trim()) {
      setError('请粘贴 SSO Cookie');
      return;
    }
    setSaving('sso');
    setError(null);
    setHint(null);
    try {
      const result = await ssoAdoptCookie(ssoCookie.trim());
      if (!result.ok) {
        setError(result.message ?? '这条 Cookie 换不出会话');
        return;
      }
      setSsoCookie('');
      await afterSsoOk(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '授权失败');
    } finally {
      setSaving(null);
    }
  }, [afterSsoOk, ssoCookie]);

  const toneOf = (tone: 'ok' | 'warn' | 'idle'): string =>
    tone === 'warn'
      ? 'text-amber-600 dark:text-amber-400'
      : tone === 'ok'
        ? // 绿色既被读成「刚同步成功」又被读成「数据健康」，两种含义都不该由颜色单独承担；颜色只留给要人处理的事
          'text-slate-600 dark:text-slate-300'
        : 'text-slate-500 dark:text-slate-400';

  const state = describeSyncState(summary);
  const bossState = describeBossSyncState(boss);
  // BI 与 Boss 是同一套 SSO 登录（一次授权两边都用），所以入口、状态都合成一个：
  // 两个并排的按钮只会让人以为要分别登录两次。
  const mergedTone: 'ok' | 'warn' | 'idle' =
    state.tone === 'warn' || bossState.tone === 'warn'
      ? 'warn'
      : state.tone === 'ok' && bossState.tone === 'ok'
        ? 'ok'
        : 'idle';
  const mergedTitle = [
    summary?.message ?? (summary?.syncedAt ? '上次同步：' + summary.syncedAt : '尚未同步'),
    boss?.message ?? (boss?.syncedAt ? '上次业绩同步：' + boss.syncedAt : '尚未同步业绩'),
  ].join('\n');

  return (
    <div
      className={cn(
        inline
          ? 'relative flex w-full flex-wrap items-center gap-2'
          : 'relative flex flex-wrap items-center gap-x-2 gap-y-1',
        className,
      )}
      ref={panelRef}
    >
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
        onClick={() => setPanelOpen((open) => !open)}
        className={cn(
          'inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:underline',
          toneOf(mergedTone),
        )}
        title={mergedTitle}
        aria-label="同步状态与授权"
      >
        {mergedTone === 'warn' && <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden />}
        {/* 两路状态在手机上各自成行：挤成一句会在按钮旁断成「Boss 业 / 绩 3 小 / 时前」 */}
        <span className="flex min-w-0 flex-col items-start gap-0.5 text-left leading-snug sm:flex-row sm:items-center sm:gap-1">
          <span>{state.text}</span>
          <span aria-hidden className="hidden sm:inline">
            ·
          </span>
          <span>{bossState.text}</span>
        </span>
      </button>
      {inline && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPanelOpen((open) => !open)}
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
        >
          {panelOpen ? '收起授权' : mergedTone === 'warn' ? '重新登录 / 授权' : '登录 / 授权'}
        </Button>
      )}

      {(hint || error) && !panelOpen && (
        <span
          className={cn(
            'max-w-[220px] truncate text-[11px]',
            error ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400',
          )}
          title={error ?? hint ?? ''}
        >
          {error ?? hint}
        </span>
      )}

      {panelOpen && (
        <div
          className={cn(
            'z-[1200] mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-modal dark:border-slate-700 dark:bg-slate-900',
            inline ? 'absolute left-0 right-0 top-full w-full' : 'absolute right-0 top-full w-[400px]',
          )}
        >
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            {(['account', 'cookie'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setAuthTab(tab);
                  setError(null);
                }}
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
                {lanes
                  ? '账号密码已通过。BI / BOSS 和教学平台各要过一次自己的二次验证：两张卡分别收码、分别填码，两边都通过后一起登录三个系统。'
                  : '同一个晓教育账号，一次登录拿到 BI（续科率 / 续生率）、Boss（个人业绩）与教学平台（3S 数据）。两边各发各的二次验证码（可以一条短信、一条企业微信），都通过才完成登录。'}
              </p>
              {lanes ? (
                <div className="mt-2 space-y-2">
                  {lanes.map((lane) => (
                    <div
                      key={lane.system}
                      data-testid={'dual-lane-' + lane.system}
                      className={cn(
                        'rounded-lg border p-2',
                        lane.status === 'done'
                          ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30'
                          : lane.status === 'failed'
                            ? 'border-red-200 dark:border-red-900'
                            : 'border-slate-200 dark:border-slate-700',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate font-medium text-slate-700 dark:text-slate-200">
                          {lane.label}
                          {lane.status === 'done' && (
                            <span className="ml-1.5 text-[11px] font-normal text-emerald-700 dark:text-emerald-300">
                              已通过
                            </span>
                          )}
                        </p>
                        {lane.status === 'pending' && (
                          <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                            {(['wx', 'sms'] as const).map((key) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => switchLaneMethod(lane.system, key)}
                                disabled={!lane.methods.includes(key)}
                                className={cn(
                                  'rounded px-1.5 py-0.5 text-[11px] transition-colors disabled:opacity-40',
                                  lane.method === key
                                    ? 'bg-white font-medium text-slate-700 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
                                )}
                              >
                                {key === 'wx' ? '企微验证码' : '短信'}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      {lane.status === 'pending' && (
                        <>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                            {lane.method === 'sms'
                              ? '验证码发到账号绑定的手机' + (lane.phoneMask ? '（' + lane.phoneMask + '）' : '')
                              : '验证码发到你的企业微信，点开企业微信就能看到'}
                            {lane.sent ? '' : '；还没收到就点「发送验证码」'}
                          </p>
                          <div className="mt-1 flex items-center gap-2">
                            <input
                              value={lane.code}
                              onChange={(event) =>
                                updateLanes(
                                  (prev) =>
                                    prev?.map((item) =>
                                      item.system === lane.system ? { ...item, code: event.target.value } : item,
                                    ) ?? prev,
                                )
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') void verifyLane(lane.system);
                              }}
                              placeholder="验证码"
                              aria-label={lane.label + ' 验证码'}
                              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                            />
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={lane.busy !== null || lane.cooldown > 0}
                              onClick={() => {
                                const ticket = ticketRef.current;
                                if (ticket) void sendLaneCode(ticket, lane.system, lane.method);
                              }}
                            >
                              {lane.busy === 'send'
                                ? '发送中…'
                                : lane.cooldown > 0
                                  ? `${lane.cooldown} 秒后重发`
                                  : lane.sent
                                    ? '重新发送'
                                    : '发送验证码'}
                            </Button>
                          </div>
                          {lane.message && (
                            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                              {lane.message}
                            </p>
                          )}
                          <div className="mt-2 flex justify-end">
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={lane.busy !== null || !lane.code.trim()}
                              onClick={() => void verifyLane(lane.system)}
                            >
                              {lane.busy === 'verify' ? '验证中…' : '验证 ' + lane.label}
                            </Button>
                          </div>
                        </>
                      )}
                      {lane.status === 'done' && (
                        <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                          这一套验证已通过，等另一张卡也通过后一起登录。
                        </p>
                      )}
                      {lane.status === 'failed' && (
                        <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                          {lane.message || '这个系统没有换出授权'}
                        </p>
                      )}
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        resetDual();
                        setError(null);
                        setHint(null);
                      }}
                      className="rounded-md px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                    >
                      返回重输账号
                    </button>
                    <p className="text-right text-[11px] text-slate-500 dark:text-slate-400">
                      两边都通过后自动换会话并同步
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <input
                    value={account}
                    onChange={(event) => setAccount(event.target.value)}
                    placeholder="工号或手机号"
                    aria-label="账号"
                    autoComplete="username"
                    className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  />
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void handleSsoLogin();
                    }}
                    placeholder="密码"
                    aria-label="密码"
                    autoComplete="current-password"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  />
                  <div className="mt-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <input
                        type="checkbox"
                        checked={remember}
                        onChange={(event) => setRemember(event.target.checked)}
                        className="h-3 w-3 rounded border-slate-300 text-brand-600 focus:ring-brand-400"
                      />
                      记住账号密码（加密存本机，下次登录不用重输）
                    </label>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      密码只省掉打字这一步：登录仍要分别完成 BI / BOSS
                      与教学平台的二次验证（各自可发企业微信验证码或短信）。
                      {savedCred?.hasPassword
                        ? '已保存 ' + savedCred.account + ' 的密码，点登录会直接给两个系统各发一条验证码。'
                        : ''}
                    </p>
                    <div className="mt-2 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          setPanelOpen(false);
                          setError(null);
                        }}
                        className="rounded-md px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        关闭
                      </button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={ssoBusy !== null}
                        onClick={() => void handleSsoLogin()}
                      >
                        {ssoBusy === 'login' ? '登录中…' : '登录并同步'}
                      </Button>
                    </div>
                  </div>
                </>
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
                  onChange={(event) => setSsoCookie(event.target.value)}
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
                  onChange={(event) => setCookie(event.target.value)}
                  rows={3}
                  spellCheck={false}
                  placeholder="session_ac_ex_prd=…; sessionac-prd=…"
                  aria-label="BI Cookie"
                  className="mt-2 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                />
                <div className="mt-2 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setPanelOpen(false);
                      setError(null);
                    }}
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
                    DevTools → Network → 任何一条 <span className="font-mono">ReportAction</span> 请求 → 复制整行
                    Cookie。 必须包含 <span className="font-mono">SPRING-SESSION-ID</span>，少它服务端只回空页。
                  </p>
                  <textarea
                    value={bossCookie}
                    onChange={(event) => setBossCookie(event.target.value)}
                    rows={3}
                    spellCheck={false}
                    placeholder="SPRING-SESSION-ID=…; session_ac_ex_prd=…"
                    aria-label="业绩 Cookie"
                    className="mt-2 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  />
                  <div className="mt-2 flex items-center justify-between">
                    <span className="min-w-0 flex-1 truncate pr-2 text-[11px] text-slate-500 dark:text-slate-400">
                      {boss?.message ?? '尚未同步业绩'}
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={saving === 'boss'}
                      onClick={() => void saveCookie('boss')}
                    >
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
