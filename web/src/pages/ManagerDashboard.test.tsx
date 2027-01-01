import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ManagerDashboard from './ManagerDashboard';
import { renderWithProviders } from '../test/test-utils';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    upload: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../components/operations/ManagerLedgerView', () => ({
  default: ({ refreshKey }: { refreshKey?: number }) => (
    <div data-testid="triple-ledger">三层台账（refreshKey {refreshKey ?? 0}）</div>
  ),
}));

vi.mock('../components/renewal/ManagerLedgerView', () => ({
  default: ({ reportId }: { reportId: number }) => (
    <div data-testid="renewal-ledger">续费汇总台账（批次 {reportId}）</div>
  ),
}));

vi.mock('../components/renewal/bi/ChurnRadarPanel', () => ({
  default: ({ reportId }: { reportId: number }) => <div data-testid="churn-radar">风险雷达（批次 {reportId}）</div>,
}));

vi.mock('../components/renewal/WindowView', () => ({
  default: ({ rows }: { rows: unknown[] }) => <div data-testid="window-view">续费窗口（{rows.length} 行）</div>,
}));

const get = api.get as Mock;

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((path: string) => {
    if (path === '/renewal/reports') {
      return Promise.resolve({ reports: [{ reportId: 9, statMonth: '2026-12', status: 'committed' }] });
    }
    if (path.startsWith('/renewal/analytics/window')) return Promise.resolve({ rows: [{}, {}] });
    return Promise.reject(new Error('unexpected request: ' + path));
  });
});

describe('ManagerDashboard 台账合并', () => {
  it('台账页签默认显示三层台账，可切到续费汇总台账并带上当前批次', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ManagerDashboard />, { route: '/manager-dashboard?view=ledger' });

    expect(await screen.findByTestId('triple-ledger')).toBeInTheDocument();
    expect(screen.queryByTestId('renewal-ledger')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '续费汇总台账' }));

    expect(await screen.findByTestId('renewal-ledger')).toHaveTextContent('批次 9');
    expect(screen.queryByTestId('triple-ledger')).not.toBeInTheDocument();
  });

  it('续费汇总台账在没有批次时给出空状态，不渲染台账', async () => {
    get.mockImplementation((path: string) => {
      if (path === '/renewal/reports') return Promise.resolve({ reports: [] });
      return Promise.reject(new Error('unexpected request: ' + path));
    });
    const user = userEvent.setup();
    renderWithProviders(<ManagerDashboard />, { route: '/manager-dashboard?view=ledger' });

    await screen.findByTestId('triple-ledger');
    await user.click(screen.getByRole('button', { name: '续费汇总台账' }));

    expect(await screen.findByText('还没有续费数据批次')).toBeInTheDocument();
    expect(screen.queryByTestId('renewal-ledger')).not.toBeInTheDocument();
  });

  it('风险雷达视图带着当前批次渲染', async () => {
    renderWithProviders(<ManagerDashboard />, { route: '/manager-dashboard?view=radar' });
    expect(await screen.findByTestId('churn-radar')).toHaveTextContent('批次 9');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/renewal/reports'));
  });
});
