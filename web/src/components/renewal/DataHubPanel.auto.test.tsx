import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DataHubPanel from './DataHubPanel';
import { renderWithProviders } from '../../test/test-utils';
import { fetchDataHubStatus, saveTeachingToken, startSyncCenterRun } from '../../lib/operations';
import type { DataHubStatus } from '../../lib/operations';
vi.mock('../../lib/operations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/operations')>();
  return { ...actual, fetchDataHubStatus: vi.fn(), saveTeachingToken: vi.fn(), startSyncCenterRun: vi.fn() };
});
vi.mock('./BiSyncButton', () => ({ default: ({ onAllSynced }: { onAllSynced?: (s: { bi: boolean; boss: boolean }) => void }) => (
  <div>授权模拟<button onClick={() => onAllSynced?.({ bi: true, boss: false })}>BI登录完成</button><button onClick={() => onAllSynced?.({ bi: false, boss: true })}>仅BOSS登录完成</button></div>
) }));
vi.mock('../teachingData/ConnectionPanel', () => ({ default: ({ onToken }: { onToken: (token: string) => void }) => (
  <button onClick={() => onToken('teaching-session')}>提交教学登录</button>
) }));
const fetchStatus = fetchDataHubStatus as Mock; const save = saveTeachingToken as Mock; const start = startSyncCenterRun as Mock;
const base: DataHubStatus = {
  job: null, generatedAt: '2026-12-20T00:00:00Z',
  inventory: { totalRows: 0, generatedAt: '2026-12-20T00:00:00Z', items: [], domains: [] },
  sources: { month: '2026-12', reportId: 1, complete: false, sources: [
    { key: 'bi', label: 'BI', state: 'ok', status: 'succeeded', syncedAt: null, rows: 1, detail: '', hasSession: true },
    { key: 'boss', label: 'BOSS', state: 'ok', status: 'succeeded', syncedAt: null, rows: 1, detail: '', hasSession: true },
    { key: 'teaching', label: '教学平台', state: 'auth', status: null, syncedAt: null, rows: 0, detail: '', hasSession: false },
  ] },
};
describe('登录后自动更新只作用于对应来源', () => {
  beforeEach(() => { vi.clearAllMocks(); fetchStatus.mockResolvedValue(base); save.mockResolvedValue({ saved: true }); start.mockResolvedValue({ run: { id: 1 } }); });
  it('登录教学平台仅启动 teaching_3s，不刷新 BI 月度矩阵与排课', async () => {
    const user = userEvent.setup(); renderWithProviders(<DataHubPanel />);
    await user.click(await screen.findByRole('button', { name: '登录教学平台' }));
    await user.click(screen.getByRole('button', { name: '提交教学登录' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('teaching-session'));
    await waitFor(() => expect(start).toHaveBeenCalledWith({ mode: 'incremental', categories: ['teaching_3s'] }));
    expect(start).toHaveBeenCalledTimes(1);
  });
  it('BI 登录只补 BI 其它经营板块，不重拉 BOSS，也不碰教学平台', async () => {
    const user = userEvent.setup(); renderWithProviders(<DataHubPanel />); await screen.findByText('授权模拟');
    await user.click(screen.getByRole('button', { name: 'BI登录完成' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    const input = start.mock.calls[0][0];
    expect(input.mode).toBe('incremental'); expect(input.categories).toContain('monthly_matrix'); expect(input.categories).toContain('plan_snapshot');
    expect(input.categories).not.toContain('teaching_3s'); expect(input.categories).not.toContain('personal_performance');
  });
  it('仅 BOSS 登录完成不触发任何 BI 或教学同步', async () => {
    const user = userEvent.setup(); renderWithProviders(<DataHubPanel />); await screen.findByText('授权模拟');
    await user.click(screen.getByRole('button', { name: '仅BOSS登录完成' }));
    expect(start).not.toHaveBeenCalled();
  });
});
