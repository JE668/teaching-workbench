import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const statusMock = vi.fn();
const syncMock = vi.fn();
const saveMock = vi.fn();
const ssoLoginMock = vi.fn();
const bossStatusMock = vi.fn();
const bossSyncMock = vi.fn();

vi.mock('../../lib/renewalBi', async () => {
  const actual = await vi.importActual<typeof import('../../lib/renewalBi')>('../../lib/renewalBi');
  return {
    ...actual,
    fetchBiSyncStatus: (...args: unknown[]) => statusMock(...args),
    triggerBiSync: (...args: unknown[]) => syncMock(...args),
    saveBiSessionCookie: (...args: unknown[]) => saveMock(...args),
    ssoLogin: (...args: unknown[]) => ssoLoginMock(...args),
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

beforeEach(() => {
  statusMock.mockReset();
  syncMock.mockReset();
  saveMock.mockReset();
  ssoLoginMock.mockReset();
  bossStatusMock.mockReset();
  bossSyncMock.mockReset();
  statusMock.mockResolvedValue(baseSummary);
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

  it('账号登录成功后两侧会话都拿到，并触发同步', async () => {
    statusMock.mockResolvedValue(baseSummary);
    ssoLoginMock.mockResolvedValue({
      ok: true,
      account: 'X49763',
      bi: { authorized: true },
      boss: { authorized: true },
      summary: baseSummary,
    });
    syncMock.mockResolvedValue({ status: 'succeeded', message: '', reportId: 3, statMonth: '2026-12', subjectRows: 352, studentRows: 233, durationMs: 700 });
    const onSynced = vi.fn();
    render(<BiSyncButton onSynced={onSynced} />);
    await userEvent.click(await screen.findByRole('button', { name: '同步状态与授权' }));
    await userEvent.type(screen.getByLabelText('账号'), 'X49763');
    await userEvent.type(screen.getByLabelText('密码'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: '登录并同步' }));
    await waitFor(() => expect(ssoLoginMock).toHaveBeenCalledWith('X49763', 'pw'));
    await waitFor(() => expect(syncMock).toHaveBeenCalled());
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
});

