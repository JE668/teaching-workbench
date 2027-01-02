import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DataHubPanel from './DataHubPanel';
import { renderWithProviders } from '../../test/test-utils';
import { fetchDataHubStatus, startSyncCenterRun } from '../../lib/operations';
import type { DataHubStatus } from '../../lib/operations';
vi.mock('../../lib/operations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/operations')>();
  return { ...actual, fetchDataHubStatus: vi.fn(), startSyncCenterRun: vi.fn() };
});
vi.mock('./BiSyncButton', () => ({
  default: ({
    onAllSynced,
    openSignal,
  }: {
    onAllSynced?: (s: { bi: boolean; boss: boolean; teaching?: boolean }) => void;
    openSignal?: number;
  }) => (
    <div>
      授权模拟{openSignal ? <span>统一授权面板已打开</span> : null}
      <button onClick={() => onAllSynced?.({ bi: true, boss: true, teaching: true })}>三方登录完成</button>
      <button onClick={() => onAllSynced?.({ bi: true, boss: false })}>BI登录完成</button>
      <button onClick={() => onAllSynced?.({ bi: false, boss: true })}>仅BOSS登录完成</button>
      <button onClick={() => onAllSynced?.({ bi: false, boss: false, teaching: true })}>仅教学平台登录完成</button>
    </div>
  ),
}));
const fetchStatus = fetchDataHubStatus as Mock;
const start = startSyncCenterRun as Mock;
const base: DataHubStatus = {
  job: null,
  generatedAt: '2026-12-20T00:00:00Z',
  inventory: { totalRows: 0, generatedAt: '2026-12-20T00:00:00Z', items: [], domains: [] },
  sources: {
    month: '2026-12',
    reportId: 1,
    complete: false,
    sources: [
      {
        key: 'bi',
        label: 'BI',
        state: 'ok',
        status: 'succeeded',
        syncedAt: null,
        rows: 1,
        detail: '',
        hasSession: true,
      },
      {
        key: 'boss',
        label: 'BOSS',
        state: 'ok',
        status: 'succeeded',
        syncedAt: null,
        rows: 1,
        detail: '',
        hasSession: true,
      },
      {
        key: 'teaching',
        label: '教学平台',
        state: 'auth',
        status: null,
        syncedAt: null,
        rows: 0,
        detail: '',
        hasSession: false,
      },
    ],
  },
};
describe('登录后自动更新只作用于对应来源', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchStatus.mockResolvedValue(base);
    start.mockResolvedValue({ run: { id: 1 } });
  });
  it('教学平台卡片打开统一授权面板，只有教学平台授权成功时仅启动 teaching_3s', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await user.click(await screen.findByRole('button', { name: '登录教学平台' }));
    expect(screen.getByText('统一授权面板已打开')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '仅教学平台登录完成' }));
    await waitFor(() => expect(start).toHaveBeenCalledWith({ mode: 'incremental', categories: ['teaching_3s'] }));
    expect(start).toHaveBeenCalledTimes(1);
  });
  it('一次账号登录拿到三侧授权时，BI 其余板块与教学平台合并成一次后台同步', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('授权模拟');
    await user.click(screen.getByRole('button', { name: '三方登录完成' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    const input = start.mock.calls[0][0];
    expect(input.mode).toBe('incremental');
    expect(input.categories).toContain('monthly_matrix');
    expect(input.categories).toContain('teaching_3s');
    expect(input.categories).not.toContain('personal_performance');
  });
  it('BI 登录只补 BI 其它经营板块，不重拉 BOSS，也不碰教学平台', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('授权模拟');
    await user.click(screen.getByRole('button', { name: 'BI登录完成' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    const input = start.mock.calls[0][0];
    expect(input.mode).toBe('incremental');
    expect(input.categories).toContain('monthly_matrix');
    expect(input.categories).toContain('plan_snapshot');
    expect(input.categories).not.toContain('teaching_3s');
    expect(input.categories).not.toContain('personal_performance');
  });
  it('仅 BOSS 登录完成只触发 BOSS 学生名单快照同步', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('授权模拟');
    await user.click(screen.getByRole('button', { name: '仅BOSS登录完成' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    const input = start.mock.calls[0][0];
    expect(input.mode).toBe('incremental');
    expect(input.categories).toEqual(['boss_students']);
    expect(input.categories).not.toContain('teaching_3s');
    expect(input.categories).not.toContain('personal_performance');
  });
});
