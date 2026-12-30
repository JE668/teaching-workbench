import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const statusMock = vi.fn();
const syncMock = vi.fn();
const saveMock = vi.fn();
const ssoDualLoginMock = vi.fn();
const ssoDualSendCodeMock = vi.fn();
const ssoDualVerifyCodeMock = vi.fn();
const fetchCredMock = vi.fn();
const bossStatusMock = vi.fn();
const bossSyncMock = vi.fn();

vi.mock('../../lib/renewalBi', async () => {
  const actual = await vi.importActual<typeof import('../../lib/renewalBi')>('../../lib/renewalBi');
  return {
    ...actual,
    fetchBiSyncStatus: (...args: unknown[]) => statusMock(...args),
    triggerBiSync: (...args: unknown[]) => syncMock(...args),
    saveBiSessionCookie: (...args: unknown[]) => saveMock(...args),
    ssoDualLogin: (...args: unknown[]) => ssoDualLoginMock(...args),
    ssoDualSendCode: (...args: unknown[]) => ssoDualSendCodeMock(...args),
    ssoDualVerifyCode: (...args: unknown[]) => ssoDualVerifyCodeMock(...args),
    fetchSsoCredential: (...args: unknown[]) => fetchCredMock(...args),
    fetchBossSyncStatus: (...args: unknown[]) => bossStatusMock(...args),
    triggerBossSync: (...args: unknown[]) => bossSyncMock(...args),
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

const biLanePending = {
  system: 'bi_boss',
  label: 'BI / BOSS',
  status: 'pending',
  twoStepId: 'ts-bi',
  methods: ['sms', 'wx'],
  phoneMask: '138****8000',
};
const teachLanePending = {
  system: 'teaching',
  label: '教学平台',
  status: 'pending',
  twoStepId: 'ts-teach',
  methods: ['sms', 'wx'],
  phoneMask: '138****8000',
};
const dualPending = (ticketId = 'ticket-1') => ({
  ok: false,
  needTwoStep: true,
  ticketId,
  account: 'X49763',
  message: '两边都通过后一起完成登录',
  lanes: [biLanePending, teachLanePending],
});
const allDone = (ticketId = 'ticket-1', extra: Record<string, unknown> = {}) => ({
  ok: true,
  ticketId,
  account: 'X49763',
  lanes: [
    { system: 'bi_boss', label: 'BI / BOSS', status: 'done' },
    { system: 'teaching', label: '教学平台', status: 'done' },
  ],
  bi: { authorized: true },
  boss: { authorized: true },
  teaching: { authorized: true },
  ...extra,
});

beforeEach(() => {
  statusMock.mockReset();
  syncMock.mockReset();
  saveMock.mockReset();
  ssoDualLoginMock.mockReset();
  ssoDualSendCodeMock.mockReset();
  ssoDualVerifyCodeMock.mockReset();
  fetchCredMock.mockReset();
  bossStatusMock.mockReset();
  bossSyncMock.mockReset();
  // 二次验证渠道偏好存在 localStorage 里：每条用例从「没选过」开始，避免互相污染
  window.localStorage.clear();
  ssoDualSendCodeMock.mockResolvedValue({ ok: true, message: '验证码已发送', retryAfter: 60 });
  statusMock.mockResolvedValue(baseSummary);
  fetchCredMock.mockResolvedValue(null);
  bossStatusMock.mockResolvedValue({ ...baseSummary, perfRows: 149, totalAmount: 3401000 });
  bossSyncMock.mockResolvedValue({
    status: 'succeeded',
    message: '',
    reportId: 3,
    statMonth: '2026-12',
    perfRows: 149,
    totalAmount: 3401000,
    durationMs: 500,
  });
  syncMock.mockResolvedValue({
    status: 'succeeded',
    message: '',
    reportId: 3,
    statMonth: '2026-12',
    subjectRows: 352,
    studentRows: 233,
    durationMs: 700,
  });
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
    syncMock.mockResolvedValue({
      status: 'succeeded',
      message: '',
      reportId: 3,
      statMonth: '2026-12',
      subjectRows: 352,
      studentRows: 233,
      durationMs: 700,
    });
    const onSynced = vi.fn();
    render(<BiSyncButton onSynced={onSynced} />);
    await screen.findByText(/续科\/续生 12 分钟前/);
    await userEvent.click(screen.getByRole('button', { name: /同步数据/ }));
    await waitFor(() => expect(onSynced).toHaveBeenCalledWith(3));
    expect(await screen.findByText(/已同步 2026-12：续科 352 科次/)).toBeInTheDocument();
  });

  it('授权过期时把同步错误摆出来并弹出 Cookie 面板', async () => {
    syncMock.mockResolvedValue({
      status: 'auth_expired',
      message: 'BI 会话已过期，需要重新授权',
      reportId: null,
      statMonth: null,
      subjectRows: 0,
      studentRows: 0,
      durationMs: 5,
    });
    render(<BiSyncButton />);
    await screen.findByText(/续科\/续生 12 分钟前/);
    await userEvent.click(screen.getByRole('button', { name: /同步数据/ }));
    expect(await screen.findByRole('button', { name: '登录并同步' })).toBeInTheDocument();
  });
});

describe('BiSyncButton 账号直登 · 双二次验证', () => {
  async function openAndLogin() {
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
  }

  it('打开授权面板先给账号密码，而不是让人去 DevTools 复制 Cookie', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    expect(screen.getByLabelText('账号')).toBeInTheDocument();
    expect(screen.getByLabelText('密码')).toBeInTheDocument();
    expect(screen.queryByLabelText('BI Cookie')).not.toBeInTheDocument();
  });

  it('一次账号密码登录后出现两张验证码卡：BI / BOSS 默认企微、教学平台默认短信，同时自动发码', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    render(<BiSyncButton />);
    await openAndLogin();

    const biCard = await screen.findByTestId('dual-lane-bi_boss');
    const teachCard = screen.getByTestId('dual-lane-teaching');
    await waitFor(() => expect(ssoDualLoginMock).toHaveBeenCalledWith('X49763', 'pw', true));
    // 两条通道各发各的，默认错开成企业微信 + 短信
    await waitFor(() => expect(ssoDualSendCodeMock).toHaveBeenCalledWith('ticket-1', 'bi_boss', 'wx'));
    await waitFor(() => expect(ssoDualSendCodeMock).toHaveBeenCalledWith('ticket-1', 'teaching', 'sms'));
    expect(ssoDualSendCodeMock).toHaveBeenCalledTimes(2);

    expect(screen.getByLabelText('BI / BOSS 验证码')).toBeInTheDocument();
    expect(screen.getByLabelText('教学平台 验证码')).toBeInTheDocument();
    expect(within(biCard).getByText(/验证码发到你的企业微信/)).toBeInTheDocument();
    expect(within(teachCard).getByText(/验证码发到账号绑定的手机（138\*\*\*\*8000）/)).toBeInTheDocument();
    // 还没填验证码时各自的验证按钮不能点
    expect(screen.getByRole('button', { name: '验证 BI / BOSS' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '验证 教学平台' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('BI / BOSS 验证码'), '111111');
    expect(screen.getByRole('button', { name: '验证 BI / BOSS' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '验证 教学平台' })).toBeDisabled();
  });

  it('两边都通过才完成登录：第一张卡通过只提示还差另一张，第二张通过后才同步三侧', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    ssoDualVerifyCodeMock.mockImplementation((_ticket: string, system: string) => {
      if (system === 'bi_boss') {
        return Promise.resolve({
          ok: false,
          needTwoStep: true,
          ticketId: 'ticket-1',
          lanes: [{ system: 'bi_boss', label: 'BI / BOSS', status: 'done' }, teachLanePending],
          message: '两边都通过后一起完成登录',
        });
      }
      return Promise.resolve(allDone());
    });
    const onSynced = vi.fn();
    const onAllSynced = vi.fn();
    render(<BiSyncButton onSynced={onSynced} onAllSynced={onAllSynced} />);
    await openAndLogin();
    const biCard = await screen.findByTestId('dual-lane-bi_boss');

    await userEvent.type(screen.getByLabelText('BI / BOSS 验证码'), '111111');
    await userEvent.click(screen.getByRole('button', { name: '验证 BI / BOSS' }));
    await waitFor(() => expect(ssoDualVerifyCodeMock).toHaveBeenCalledWith('ticket-1', 'bi_boss', '111111', 'wx'));
    expect(await screen.findByText(/BI \/ BOSS 二次验证通过，还差 教学平台/)).toBeInTheDocument();
    expect(within(biCard).getByText('已通过')).toBeInTheDocument();
    expect(syncMock).not.toHaveBeenCalled();
    expect(onAllSynced).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('教学平台 验证码'), '222222');
    await userEvent.click(screen.getByRole('button', { name: '验证 教学平台' }));
    await waitFor(() => expect(ssoDualVerifyCodeMock).toHaveBeenCalledWith('ticket-1', 'teaching', '222222', 'sms'));
    await waitFor(() => expect(syncMock).toHaveBeenCalled());
    await waitFor(() => expect(onAllSynced).toHaveBeenCalledWith({ bi: true, boss: true, teaching: true }));
    await waitFor(() => expect(onSynced).toHaveBeenCalledWith(3));
  });

  it('某张卡验证码填错只标那一张并允许重试，不会提前同步或把另一边标成已通过', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    ssoDualVerifyCodeMock.mockImplementation((_ticket: string, _system: string, code: string) => {
      if (code !== '111111') {
        return Promise.resolve({
          ok: false,
          needTwoStep: true,
          ticketId: 'ticket-1',
          lanes: [biLanePending, teachLanePending],
          message: '验证码错误或已过期',
        });
      }
      return Promise.resolve({
        ok: false,
        needTwoStep: true,
        ticketId: 'ticket-1',
        lanes: [{ system: 'bi_boss', label: 'BI / BOSS', status: 'done' }, teachLanePending],
        message: '两边都通过后一起完成登录',
      });
    });
    render(<BiSyncButton />);
    await openAndLogin();
    await screen.findByTestId('dual-lane-bi_boss');
    const input = screen.getByLabelText('BI / BOSS 验证码');
    await userEvent.type(input, '000000');
    await userEvent.click(screen.getByRole('button', { name: '验证 BI / BOSS' }));
    expect((await screen.findAllByText('验证码错误或已过期')).length).toBeGreaterThan(0);
    expect(within(screen.getByTestId('dual-lane-bi_boss')).queryByText('已通过')).not.toBeInTheDocument();
    expect(screen.queryByText('已通过')).not.toBeInTheDocument();
    expect(syncMock).not.toHaveBeenCalled();

    await userEvent.clear(input);
    await userEvent.type(input, '111111');
    await userEvent.click(screen.getByRole('button', { name: '验证 BI / BOSS' }));
    expect(await screen.findByText(/还差 教学平台/)).toBeInTheDocument();
    expect(within(screen.getByTestId('dual-lane-bi_boss')).getByText('已通过')).toBeInTheDocument();
    expect(syncMock).not.toHaveBeenCalled();
  });

  it('教学平台通道失败时只说它没换出来，不当三侧都成功去同步', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue({
      ok: false,
      needTwoStep: true,
      ticketId: 'ticket-9',
      account: 'X49763',
      message: '两边都通过后一起完成登录',
      lanes: [
        biLanePending,
        { system: 'teaching', label: '教学平台', status: 'failed', message: '教学平台登录被拒绝' },
      ],
    });
    ssoDualVerifyCodeMock.mockResolvedValue({
      ok: true,
      ticketId: 'ticket-9',
      account: 'X49763',
      lanes: [
        { system: 'bi_boss', label: 'BI / BOSS', status: 'done' },
        { system: 'teaching', label: '教学平台', status: 'failed', message: '教学平台登录被拒绝' },
      ],
      bi: { authorized: true },
      boss: { authorized: true },
      teaching: { authorized: false, message: '教学平台登录被拒绝' },
    });
    const onAllSynced = vi.fn();
    render(<BiSyncButton onAllSynced={onAllSynced} />);
    await openAndLogin();
    await screen.findByTestId('dual-lane-bi_boss');
    expect(screen.getByTestId('dual-lane-teaching')).toHaveTextContent('教学平台登录被拒绝');
    expect(screen.queryByLabelText('教学平台 验证码')).not.toBeInTheDocument();
    await waitFor(() => expect(ssoDualSendCodeMock).toHaveBeenCalledWith('ticket-9', 'bi_boss', 'wx'));
    expect(ssoDualSendCodeMock).not.toHaveBeenCalledWith('ticket-9', 'teaching', expect.anything());

    await userEvent.type(screen.getByLabelText('BI / BOSS 验证码'), '111111');
    await userEvent.click(screen.getByRole('button', { name: '验证 BI / BOSS' }));
    expect(await screen.findByText(/但 教学平台 没换出来/)).toBeInTheDocument();
    expect(screen.getAllByText(/教学平台登录被拒绝/).length).toBeGreaterThan(0);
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

  it('存过密码时面板预填账号，不输密码也能登录并把两张验证码卡都发出来', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    fetchCredMock.mockResolvedValue({ account: 'X49763', hasPassword: true, updatedAt: '2026-12-07 10:00:00' });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    render(<BiSyncButton />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await waitFor(() => expect(screen.getByLabelText('账号')).toHaveValue('X49763'));
    expect(screen.getByText(/已保存 X49763 的密码/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    await waitFor(() => expect(ssoDualLoginMock).toHaveBeenCalledWith('X49763', '', true));
    expect(await screen.findByTestId('dual-lane-bi_boss')).toBeInTheDocument();
    expect(screen.getByTestId('dual-lane-teaching')).toBeInTheDocument();
    await waitFor(() => expect(ssoDualSendCodeMock).toHaveBeenCalledTimes(2));
  });

  it('被要求过滑块时明确指到 Cookie 退路', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue({ ok: false, message: '用户不存在或密码不正确', shouldPassCaptcha: true });
    render(<BiSyncButton />);
    await openAndLogin();
    expect(await screen.findByText(/要求滑块验证/)).toBeInTheDocument();
    expect(screen.queryByTestId('dual-lane-bi_boss')).not.toBeInTheDocument();
  });

  it('发码返回 429 retryAfter 时只有那一张卡按服务端秒数倒计时，结束后恢复可发', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    ssoDualSendCodeMock.mockImplementation((_ticket: string, system: string) =>
      system === 'bi_boss'
        ? Promise.resolve({ ok: false, message: '验证码发送过于频繁，请 2 秒后再试', retryAfter: 2 })
        : Promise.resolve({ ok: true, message: '验证码已发送', retryAfter: 60 }),
    );
    render(<BiSyncButton />);
    await openAndLogin();
    await screen.findByTestId('dual-lane-bi_boss');
    const biCard = screen.getByTestId('dual-lane-bi_boss');
    const blocked = await within(biCard).findByRole('button', { name: '2 秒后重发' });
    expect(blocked).toBeDisabled();
    expect((await screen.findAllByText('验证码发送过于频繁，请 2 秒后再试')).length).toBeGreaterThan(0);
    // 教学平台那张卡不受影响，仍在正常等待自己的 60 秒重发
    expect(within(screen.getByTestId('dual-lane-teaching')).getByRole('button', { name: /秒后重发/ })).toBeDisabled();
    expect(ssoDualSendCodeMock).toHaveBeenCalledTimes(2);

    expect(await within(biCard).findByRole('button', { name: '1 秒后重发' }, { timeout: 1500 })).toBeDisabled();
    const enabled = await within(biCard).findByRole('button', { name: '发送验证码' }, { timeout: 1500 });
    expect(enabled).toBeEnabled();
    ssoDualSendCodeMock.mockImplementation(() => Promise.resolve({ ok: true, message: '验证码已发送', retryAfter: 2 }));
    await userEvent.click(enabled);
    await waitFor(() => expect(ssoDualSendCodeMock).toHaveBeenCalledTimes(3));
    expect(ssoDualSendCodeMock).toHaveBeenLastCalledWith('ticket-1', 'bi_boss', 'wx');
    expect(await within(biCard).findByRole('button', { name: '2 秒后重发' })).toBeDisabled();
  });

  it('发码遇到 api 层抛出的 429 异常时也按 retryAfter 倒计时', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    ssoDualSendCodeMock.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error('验证码发送过于频繁，请 3 秒后再试'), { status: 429, retryAfter: 3 })),
    );
    render(<BiSyncButton />);
    await openAndLogin();
    const biCard = await screen.findByTestId('dual-lane-bi_boss');
    expect(await within(biCard).findByRole('button', { name: '3 秒后重发' })).toBeDisabled();
    expect((await screen.findAllByText('验证码发送过于频繁，请 3 秒后再试')).length).toBeGreaterThan(0);
  });

  it('已发码后切另一条通道只改提示不重复发码，验证按切换后的方式提交', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    ssoDualVerifyCodeMock.mockResolvedValue({
      ok: false,
      needTwoStep: true,
      ticketId: 'ticket-1',
      lanes: [{ system: 'bi_boss', label: 'BI / BOSS', status: 'done' }, teachLanePending],
      message: '两边都通过后一起完成登录',
    });
    render(<BiSyncButton />);
    await openAndLogin();
    const biCard = await screen.findByTestId('dual-lane-bi_boss');
    await waitFor(() => expect(ssoDualSendCodeMock).toHaveBeenCalledTimes(2));
    await within(biCard).findByRole('button', { name: /秒后重发/ });

    await userEvent.click(within(biCard).getByRole('button', { name: '短信' }));
    expect(await screen.findByText('验证码已发到手机')).toBeInTheDocument();
    expect(ssoDualSendCodeMock).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem('renewal.sso.mfa')).toBe('sms');

    await userEvent.type(screen.getByLabelText('BI / BOSS 验证码'), '111111');
    await userEvent.click(screen.getByRole('button', { name: '验证 BI / BOSS' }));
    await waitFor(() => expect(ssoDualVerifyCodeMock).toHaveBeenCalledWith('ticket-1', 'bi_boss', '111111', 'sms'));
  });

  it('返回重输账号会收起两张验证码卡，回到账号密码表单', async () => {
    statusMock.mockResolvedValue({ ...baseSummary, hasSession: false });
    ssoDualLoginMock.mockResolvedValue(dualPending());
    render(<BiSyncButton />);
    await openAndLogin();
    await screen.findByTestId('dual-lane-bi_boss');
    await userEvent.click(screen.getByRole('button', { name: '返回重输账号' }));
    expect(screen.queryByTestId('dual-lane-bi_boss')).not.toBeInTheDocument();
    expect(screen.getByLabelText('账号')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '登录并同步' })).toBeInTheDocument();
  });
});
