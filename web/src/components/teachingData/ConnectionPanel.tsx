import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, KeyRound, Link2, LogOut, MessageSquareText } from 'lucide-react';
import { api, readRetryAfter } from '../../api/client';
import type { TwoStepMethod } from '../../lib/teachingData';
import { useToast } from '../ui/Toast';
import { Button } from '../ui/Button';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { Input, Select } from '../ui/Field';

/** 微服务同时返回 snake_case（上游遗留）与 camelCase（工作台契约）两套字段名 */
interface LoginResponse {
  token?: string;
  needTwoStep?: boolean;
  need_2step?: boolean;
  twoStepId?: string;
  methods?: TwoStepMethod[];
  message?: string;
  msg?: string;
}

interface ConnectionPanelProps {
  connected: boolean;
  /** 登录态来自工作台共享会话（数据提取页或看板存过的那份），不是本页刚登录的 */
  shared?: boolean;
  /** 已连接时也允许直接展开账号/Token 表单覆盖旧会话，无需先断开 */
  allowRelogin?: boolean;
  onToken: (token: string) => void;
  onDisconnect: () => void;
}

export default function ConnectionPanel({ connected, shared = false, allowRelogin = false, onToken, onDisconnect }: ConnectionPanelProps) {
  const { success, error } = useToast();
  const [mode, setMode] = useState<'account' | 'manual'>('account');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [twoStepId, setTwoStepId] = useState('');
  const [methods, setMethods] = useState<TwoStepMethod[]>([]);
  const [method, setMethod] = useState<TwoStepMethod>('sms');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [localError, setLocalError] = useState('');
  const [busy, setBusy] = useState<'login' | 'send' | 'verify' | null>(null);
  /** 服务端 retryAfter 驱动的发码倒计时（秒），> 0 时禁用发送 */
  const [sendCooldown, setSendCooldown] = useState(0);

  useEffect(() => {
    if (sendCooldown <= 0) return;
    const timer = setTimeout(() => setSendCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [sendCooldown]);

  function startSendCooldown(seconds: unknown) {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value <= 0) return;
    setSendCooldown(Math.max(1, Math.ceil(value)));
  }

  function fail(reason: unknown) {
    const text = reason instanceof Error ? reason.message : '连接教学平台失败';
    setLocalError(text);
    error(text);
  }

  function acceptToken(token: string) {
    onToken(token);
    setPassword('');
    setManualToken('');
    setCode('');
    setTwoStepId('');
    setSendCooldown(0);
    setMessage('');
    setLocalError('');
    success('教学平台连接成功');
  }

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setLocalError('');
    setSendCooldown(0);
    if (mode === 'manual') {
      if (!manualToken.trim()) {
        setLocalError('请输入教学平台 Token');
        return;
      }
      acceptToken(manualToken.trim());
      return;
    }
    if (!account.trim() || !password) {
      setLocalError('请输入教学平台账号和密码');
      return;
    }
    setBusy('login');
    try {
      const response = await api.post<LoginResponse>('/teaching-data/login', {
        account: account.trim(),
        password,
      });
      if (response.needTwoStep || response.need_2step) {
        setTwoStepId(response.twoStepId || '');
        const available: TwoStepMethod[] = response.methods?.length ? response.methods : ['sms'];
        setMethods(available);
        setMethod(available[0]);
        setMessage(response.message || response.msg || '账号验证通过，请完成二次验证');
      } else if (response.token) {
        acceptToken(response.token);
      } else {
        setLocalError('教学平台未返回有效连接凭证');
      }
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(null);
    }
  }

  async function sendCode() {
    if (!twoStepId || busy || sendCooldown > 0) return;
    // 短信验证码必须由服务端带上账号绑定手机号去请求，否则平台侧直接 400
    if (method === 'sms' && !phone.trim()) {
      setLocalError('短信验证需要填写账号绑定的手机号');
      return;
    }
    setBusy('send');
    setLocalError('');
    try {
      const response = await api.post<{ message?: string; msg?: string; retryAfter?: number }>('/teaching-data/2step/send', {
        twoStepId,
        method,
        phone: phone.trim(),
      });
      setMessage(response.message || response.msg || '验证码已发送');
      startSendCooldown(response.retryAfter ?? 60);
    } catch (reason) {
      startSendCooldown(readRetryAfter(reason));
      fail(reason);
    } finally {
      setBusy(null);
    }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (!code.trim()) {
      setLocalError('请输入二次验证码');
      return;
    }
    setBusy('verify');
    setLocalError('');
    try {
      const response = await api.post<LoginResponse>('/teaching-data/2step/verify', {
        twoStepId,
        method,
        phone: phone.trim(),
        code: code.trim(),
      });
      if (response.token) acceptToken(response.token);
      else setLocalError('二次验证未返回有效连接凭证');
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader
        icon={<Link2 className="h-5 w-5" />}
        title="连接晓教育平台"
        description="账号密码、手动 Token 和二次验证任选适用方式；登录成功后工作台会记住这份登录态，看板（3S）直接复用"
        action={connected ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-900/30 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" /> 已连接
          </span>
        ) : undefined}
      />
      <CardBody>
        {connected && (
          <div className="mb-4 flex flex-col gap-3 rounded-xl border border-emerald-100 dark:border-emerald-900/60 bg-emerald-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
            {shared ? (
              <p className="text-sm text-emerald-900">已复用工作台保存的教学平台登录态，直接设置筛选条件即可提取；过期时在这里重新登录一次。</p>
            ) : (
              <p className="text-sm text-emerald-900">现在可以设置筛选条件并提取数据。这份登录态已存进工作台，刷新页面或去看板（3S）都不用再登一次。</p>
            )}
            <Button type="button" variant="outline" size="sm" icon={<LogOut className="h-4 w-4" />} onClick={onDisconnect}>
              断开连接
            </Button>
          </div>
        )}
        {(!connected || allowRelogin) && (
          <div className="space-y-5">
            {connected && <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">重新登录会直接覆盖当前教学平台会话，无需先断开；账号密码与验证码不会保存到浏览器。</p>}
            <div className="flex w-fit rounded-xl bg-slate-100 dark:bg-slate-800 p-1" aria-label="连接方式">
              {(['account', 'manual'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={mode === item}
                  onClick={() => { setMode(item); setLocalError(''); setTwoStepId(''); setSendCooldown(0); setMessage(''); }}
                  className={'rounded-lg px-4 py-2 text-sm font-medium transition ' + (mode === item ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100')}
                >
                  {item === 'account' ? '账号登录' : '手动 Token'}
                </button>
              ))}
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              {mode === 'account' ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Input label="教学平台账号" value={account} onChange={(event) => setAccount(event.target.value)} autoComplete="username" placeholder="请输入晓教育账号" />
                  <Input label="教学平台密码" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" placeholder="登录后不会保存密码" />
                </div>
              ) : (
                <Input label="教学平台 Token" type="password" value={manualToken} onChange={(event) => setManualToken(event.target.value)} autoComplete="off" placeholder="粘贴已有 Token，内容不会回显或保存" />
              )}
              <Button type="submit" loading={busy === 'login'} icon={<KeyRound className="h-4 w-4" />}>
                {mode === 'account' ? '登录并连接' : '使用此 Token 连接'}
              </Button>
            </form>

            {twoStepId && mode === 'account' && (
              <form onSubmit={verifyCode} className="space-y-4 rounded-xl border border-brand-100 dark:border-brand-900 bg-brand-50/50 dark:bg-brand-900/25 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-brand-900">
                  <MessageSquareText className="h-4 w-4" /> 二次验证
                </div>
                {message && <p className="text-sm text-brand-800 dark:text-brand-300">{message}</p>}
                <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-end">
                  <Input label="验证码" value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="请输入收到的验证码" />
                  <Select label="接收方式" value={method} onChange={(event) => setMethod(event.target.value as TwoStepMethod)} options={methods.map((item) => ({ value: item, label: item === 'sms' ? '短信' : '企业微信' }))} />
                  <Button type="button" variant="outline" loading={busy === 'send'} disabled={busy !== null || sendCooldown > 0} onClick={sendCode}>
                    {sendCooldown > 0 ? `${sendCooldown} 秒后重发` : '发送验证码'}
                  </Button>
                </div>
                {method === 'sms' && (
                  <Input label="账号绑定手机号" value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" placeholder="短信验证码需与平台绑定手机号一致" />
                )}
                <Button type="submit" loading={busy === 'verify'}>完成二次验证</Button>
              </form>
            )}

            {localError && <p role="alert" className="rounded-xl border border-red-100 dark:border-red-900/60 bg-red-50 dark:bg-red-900/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">{localError}</p>}
            <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">密码、Token、验证码不会写入浏览器存储；提取结果按当前工作台账号隔离。</p>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
