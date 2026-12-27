import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const statusMock = vi.fn();
const syncMock = vi.fn();
const saveMock = vi.fn();
const ssoLoginMock = vi.fn();
const ssoStartQrMock = vi.fn();
const ssoPollQrMock = vi.fn();
const fetchCredMock = vi.fn();
const bossStatusMock = vi.fn();
const bossSyncMock = vi.fn();
const sendCodeMock = vi.fn();
const verifyCodeMock = vi.fn();

vi.mock('../../lib/renewalBi', async () => {
  const actual = await vi.importActual<typeof import('../../lib/renewalBi')>('../../lib/renewalBi');
  return {
    ...actual,
    fetchBiSyncStatus: (...args: unknown[]) => statusMock(...args),
    triggerBiSync: (...args: unknown[]) => syncMock(...args),
    saveBiSessionCookie: (...args: unknown[]) => saveMock(...args),
    ssoLogin: (...args: unknown[]) => ssoLoginMock(...args),
    ssoStartQr: (...args: unknown[]) => ssoStartQrMock(...args),
    ssoPollQr: (...args: unknown[]) => ssoPollQrMock(...args),
    fetchSsoCredential: (...args: unknown[]) => fetchCredMock(...args),
    fetchBossSyncStatus: (...args: unknown[]) => bossStatusMock(...args),
    triggerBossSync: (...args: unknown[]) => bossSyncMock(...args),
    ssoSendCode: (...args: unknown[]) => sendCodeMock(...args),
    ssoVerifyCode: (...args: unknown[]) => verifyCodeMock(...args),
  };
});

import BiSyncButton from './BiSyncButton';

const baseSummary = {
  status: 'succeeded' as const,
  message: null,
  statMonth: '2026-12',
  reportId: 3,
  syncedAt: '2026-12-06 18:20:00',
  subjectRows: 352,
  studentRows: 233,
  durationMs: 688,
  ageMinutes: 12,
  hasSession: true,
  sessionSavedAt: '2026-12-06 18:00:00',
  running: false,
};

beforeEach(() => {
  statusMock.mockReset();
  syncMock.mockReset();
  saveMock.mockReset();
  ssoLoginMock.mockReset();
  ssoStartQrMock.mockReset();
  ssoPollQrMock.mockReset();
  fetchCredMock.mockReset();
  bossStatusMock.mockReset();
  bossSyncMock.mockReset();
  sendCodeMock.mockReset();
  verifyCodeMock.mockReset();
  // 二次验证方式存在 localStorage 里：每条用例从「没选过」开始，避免互相污染
  window.localStorage.clear();
  sendCodeMock.mockResolvedValue({ ok: true, message: '验证码已发到企业微信' });
  statusMock.mockResolvedValue(baseSummary);
  fetchCredMock.mockResolvedValue(null);
  ssoStartQrMock.mockResolvedValue({ ok: true, image: 'data:image/png;base64,AAA', message: '请用企业微信扫码' });
  ssoPollQrMock.mockResolvedValue({ state: 'pending', message: '等待扫码' });
  bossStatusMock.mockResolvedValue({ ...baseSummary, perfRows: 149, totalAmount: 3401000 });
  bossSyncMock.mockResolvedValue({ status: 'succeeded', message: '', reportId: 3, statMonth: '2026-12', perfRows: 149, totalAmount: 3401000, durationMs: 500 });
});

describe('BiSyncButton', () => {
  it('首屏把「多久以前同步的」写在按钮旁边，而不是只说已同步', async () => {
    render(<BiSyncButton />);
    expect(await screen.findByText(/续科\/续生 12 分钟前/)).toBeInTheDocument();
  });

  it('没有会话时直接暴露授权入口，不让人先点一次同步再撞 409', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false, status: 'auth_expired' });
    render(<BiSyncButton />);
    const trigger = await screen.findByRole('button', { name: '同步状态与授权' });
    expect(trigger).toHaveTextContent('BI 未授权');
    await userEvent.click(trigger);
    // 默认落在账号直登；Cookie 粘贴是退路，切过去才显示
    await userEvent.click(screen.getByRole('button', { name: '粘贴 Cookie' }));
    expect(screen.getByLabelText('BI Cookie')).toBeInTheDocument();
  });

  it('同步成功后回报行数并通知页面重新取数', async () => {
    syncMock.mockResolvedValue({ status: 'succeeded', message: '', reportId: 3, statMonth: '2026-12', subjectRows: 352, studentRows: 233, durationMs: 700 });
    const onSynced = vi.fn();
    render(<BiSyncButton onSynced={onSynced} />);
    await screen.findByText(/续科\/续生 12 分钟前/);
    await userEvent.click(screen.getByRole('button', { name: /同步数据/ }));
    await waitFor(() => expect(onSynced).toHaveBeenCalledWith(3));
    expect(await screen.findByText(/已同步 2026-12：续科 352 科次/)).toBeInTheDocument();
  });

  it('授权过期时把同步错误摆出来并弹出 Cookie 面板', async () => {
    syncMock.mockResolvedValue({ status: 'auth_expired', message: 'BI 会话已过期，需要重新授权', reportId: null, statMonth: null, subjectRows: 0, studentRows: 0, durationMs: 5 });
    render(<BiSyncButton />);
    await screen.findByText(/续科\/续生 12 分钟前/);
    await userEvent.click(screen.getByRole('button', { name: /同步数据/ }));
    expect(await screen.findByRole('button', { name: '登录并同步' })).toBeInTheDocument();
  });
});

describe('BiSyncButton 账号直登', () => {
  it('打开授权面板先给账号密码，而不是让人去 DevTools 复制 Cookie', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    expect(screen.getByLabelText('账号')).toBeInTheDocument();
    expect(screen.getByLabelText('密码')).toBeInTheDocument();
    expect(screen.queryByLabelText('BI Cookie')).not.toBeInTheDocument();
  });

  it('账号登录成功后三侧会话都拿到，并触发同步', async () => {
    statusMock.mockResolvedValue(baseSummary);
    ssoLoginMock.mockResolvedValue({
      ok: true,
      account: 'X49763',
      bi: { authorized: true },
      boss: { authorized: true },
      teaching: { authorized: true },
      summary: baseSummary,
    });
    syncMock.mockResolvedValue({ status: 'succeeded', message: '', reportId: 3, statMonth: '2026-12', subjectRows: 352, studentRows: 233, durationMs: 700 });
    const onSynced = vi.fn();
    const onAllSynced = vi.fn();
    render(<BiSyncButton onSynced={onSynced} onAllSynced={onAllSynced} />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    await waitFor(() => expect(ssoLoginMock).toHaveBeenCalledWith('X49763', 'pw', true));
    await waitFor(() => expect(syncMock).toHaveBeenCalled());
    await waitFor(() => expect(onAllSynced).toHaveBeenCalledWith({ bi: true, boss: true, teaching: true }));
  });

  it('教学平台没换出授权时直接说清原因，不再当三侧都成功去同步', async () => {
    statusMock.mockResolvedValue(baseSummary);
    ssoLoginMock.mockResolvedValue({
      ok: true,
      account: 'X49763',
      bi: { authorized: true },
      boss: { authorized: true },
      teaching: { authorized: false, message: 'SSO 没有下发教学平台授权码' },
      summary: baseSummary,
    });
    const onAllSynced = vi.fn();
    render(<BiSyncButton onAllSynced={onAllSynced} />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    expect(await screen.findByText(/但 教学平台 没换出来/)).toBeInTheDocument();
    expect(screen.getByText(/SSO 没有下发教学平台授权码/)).toBeInTheDocument();
    expect(syncMock).not.toHaveBeenCalled();
    expect(onAllSynced).not.toHaveBeenCalled();
  });

  it('教学平台卡片可以借 openSignal 打开同一个授权面板', async () => {
    statusMock.mockResolvedValue(baseSummary);
    const { rerender } = render(<BiSyncButton inline openSignal={0} />);
    await waitFor(() => expect(statusMock).toHaveBeenCalled());
    expect(screen.queryByLabelText('账号')).not.toBeInTheDocument();
    rerender(<BiSyncButton inline openSignal={1} />);
    expect(await screen.findByLabelText('账号')).toBeInTheDocument();
    expect(screen.getByLabelText('密码')).toBeInTheDocument();
  });

  it('需要二次验证时切到验证码输入，而不是报登录失败', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoLoginMock.mockResolvedValue({
      ok: false,
      needTwoStep: true,
      twoStepId: 'ts-1',
      methods: ['sms'],
      phoneMask: '138****8000',
      message: '需要短信验证',
    });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    expect(await screen.findByLabelText('验证码')).toBeInTheDocument();
  });

  it('二次验证默认发企业微信验证码，扫码改成一次切换', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoLoginMock.mockResolvedValue({ ok: false, needTwoStep: true, twoStepId: 'ts-2', methods: ['sms', 'wx'], phoneMask: '138****8000' });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    // 默认直接把码发到企业微信，不用先掏手机扫码
    expect(await screen.findByLabelText('验证码')).toBeInTheDocument();
    expect(sendCodeMock).toHaveBeenCalledWith('ts-2', 'wx');
    expect(ssoStartQrMock).not.toHaveBeenCalled();
    expect(screen.getByText(/验证码发到你的企业微信/)).toBeInTheDocument();
    // 想扫码时点一下页签就出码
    await userEvent.click(screen.getByRole('button', { name: '企微扫码' }));
    expect(await screen.findByAltText('企业微信扫码登录二维码')).toBeInTheDocument();
    expect(ssoStartQrMock).toHaveBeenCalledWith('ts-2');
    // 选择要记住：换页签后再登录仍然按扫码走
    expect(window.localStorage.getItem('renewal.sso.mfa')).toBe('qr');
  });

  it('短信这条路只在平台只开短信时自动用，否则要自己切', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoLoginMock.mockResolvedValue({ ok: false, needTwoStep: true, twoStepId: 'ts-9', methods: ['sms', 'wx'], phoneMask: '138****8000' });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    await screen.findByLabelText('验证码');
    await userEvent.click(screen.getByRole('button', { name: '短信' }));
    // 同一个 twoStep 已经发过码，切页签不重复触发发送
    expect(sendCodeMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/验证码发到账号绑定的手机（138\*\*\*\*8000）/)).toBeInTheDocument();
    // 复用同一条已发的码，但提示要跟着当前通道改口，别再写「已发到企业微信」
    expect(screen.getByText('验证码已发到手机')).toBeInTheDocument();
    expect(screen.queryByText('验证码已发到企业微信')).not.toBeInTheDocument();
  });

  it('扫码确认后自动换会话并同步，不用再点一次登录', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    window.localStorage.setItem('renewal.sso.mfa', 'qr');
    ssoLoginMock.mockResolvedValue({ ok: false, needTwoStep: true, twoStepId: 'ts-3', methods: ['wx'] });
    syncMock.mockResolvedValue({ status: 'succeeded', message: '', reportId: 3, statMonth: '2026-12', subjectRows: 352, studentRows: 233, durationMs: 700 });
    ssoPollQrMock.mockResolvedValue({
      state: 'confirmed',
      message: '扫码成功',
      result: { ok: true, account: 'X49763', bi: { authorized: true }, boss: { authorized: true }, teaching: { authorized: true }, summary: baseSummary },
    });
    const onSynced = vi.fn();
    render(<BiSyncButton onSynced={onSynced} />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    await waitFor(() => expect(syncMock).toHaveBeenCalled(), { timeout: 6000 });
    await waitFor(() => expect(onSynced).toHaveBeenCalledWith(3));
  });

  it('二维码过期时给刷新按钮，而不是让人重输密码', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    window.localStorage.setItem('renewal.sso.mfa', 'qr');
    ssoLoginMock.mockResolvedValue({ ok: false, needTwoStep: true, twoStepId: 'ts-4', methods: ['wx'] });
    ssoStartQrMock.mockResolvedValue({ ok: false, message: '二维码已过期' });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    expect(await screen.findByText('二维码已过期')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新二维码' })).toBeInTheDocument();
  });

  it('存过密码时面板预填账号，且不输密码也能直接登录出码', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    fetchCredMock.mockResolvedValue({ account: 'X49763', hasPassword: true, updatedAt: '2026-12-07 10:00:00' });
    window.localStorage.setItem('renewal.sso.mfa', 'qr');
    ssoLoginMock.mockResolvedValue({ ok: false, needTwoStep: true, twoStepId: 'ts-5', methods: ['wx'] });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await waitFor(() => expect(screen.getByLabelText('账号')).toHaveValue('X49763'));
    expect(screen.getByText(/已保存 X49763 的密码/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    await waitFor(() => expect(ssoLoginMock).toHaveBeenCalledWith('X49763', '', true));
    expect(await screen.findByAltText('企业微信扫码登录二维码')).toBeInTheDocument();
  });

  it('被要求过滑块时明确指到 Cookie 退路', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoLoginMock.mockResolvedValue({ ok: false, message: '用户不存在或密码不正确', shouldPassCaptcha: true });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    expect(await screen.findByText(/要求滑块验证/)).toBeInTheDocument();
  });

  it('BI/Boss 发码返回 429 retryAfter 时按服务端秒数倒计时禁用，结束后恢复可发', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoLoginMock.mockResolvedValue({ ok: false, needTwoStep: true, twoStepId: 'ts-cd', methods: ['wx'], phoneMask: '138****8000' });
    sendCodeMock.mockResolvedValue({ ok: false, message: '验证码发送过于频繁，请 2 秒后再试', retryAfter: 2 });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    const blocked = await screen.findByRole('button', { name: '2 秒后重发' });
    expect(blocked).toBeDisabled();
    expect(await screen.findByText('验证码发送过于频繁，请 2 秒后再试')).toBeInTheDocument();
    await userEvent.click(blocked);
    expect(sendCodeMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: '1 秒后重发' }, { timeout: 1500 })).toBeDisabled();
    const enabled = await screen.findByRole('button', { name: '发送验证码' }, { timeout: 1500 });
    expect(enabled).toBeEnabled();
    sendCodeMock.mockResolvedValue({ ok: true, message: '验证码已发送', retryAfter: 2 });
    await userEvent.click(enabled);
    expect(sendCodeMock).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('button', { name: '2 秒后重发' })).toBeDisabled();
  });
});
