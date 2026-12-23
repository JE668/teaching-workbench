import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OperationsDashboard from './OperationsDashboard';
import { renderWithProviders } from '../test/test-utils';
import { api } from '../api/client';
import type { OperationsOverview } from '../lib/operations';

const get = vi.fn();
vi.mock('../api/client', () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    upload: vi.fn(),
    delete: vi.fn(),
    getToken: vi.fn(() => 'test-token'),
    setUnauthorizedHandler: vi.fn(),
    setToken: vi.fn(),
    setUser: vi.fn(),
    getUser: vi.fn(() => ({ id: 1, username: 'test', createdAt: '' })),
    setTokenFromStorage: vi.fn(),
    clearAuth: vi.fn(),
    request: vi.fn(() => Promise.resolve({})),
  },
}));

const OVERVIEW = {
  meta: { centerName: '小榄龙山学习中心', statMonth: '2026-12' },
  consumption: {
    months: [{ month: '2026-11', sessions: 40, scheduledHours: 80, actualHours: 80, unsettledHours: 0, execution: 100, avgSessionHours: 2, partial: false }],
    total: { sessions: 40, scheduledHours: 80, actualHours: 80, unsettledHours: 0, settledHours: 80, execution: 100, avgSessionHours: 2, students: 1, hoursPerStudent: 80, lastMonthActual: 80, prevMonthActual: null, prevMonthSessions: null, mom: null, momReliable: false },
    byTeacher: [{ teacher: '张晋铭', sessions: 40, scheduledHours: 80, actualHours: 80, unsettledHours: 0, execution: 100, students: 1, hoursPerStudent: 80, share: 100 }],
    inventory: { remainingHours: 160, students: 1, avgPerStudent: 160, monthsCover: 2, segments: [{ segment: '80小时以上', hours: 160, students: 1 }] },
    bySubjectHours: [{ subject: '数学', hours: 160, students: 1 }],
  },
  revenue: {
    source: 'live' as const, syncedAt: '2026-12-07 07:18:00', total: 100000, newAmount: 0, renewAmount: 100000,
    refundAmount: 0, contracts: 5, detailRows: 5, zeroContracts: 0, students: 4, avgOrder: 20000, refundRate: 0,
    byProduct: [{ label: '一对一', amount: 100000, contracts: 5, detailRows: 5 }],
    byGrade: [{ label: '初三', amount: 100000, contracts: 5, detailRows: 5 }],
    byManager: [{ label: '郑淼林', amount: 100000, contracts: 5, detailRows: 5, students: 4 }],
    byContractType: [{ label: '续费合同', amount: 100000, contracts: 5, detailRows: 5 }],
    byPerson: [{ person: '郑淼林', amount: 100000, contracts: 5, detailRows: 5, refund: 0, isManager: true }],
    topStudents: [{ student: '学生甲', grade: '初三', product: '一对一', manager: '郑淼林', amount: 30000 }],
  },
} as unknown as OperationsOverview;

const INCOME = {
  month: '2026-12', months: ['2026-12', '2026-11'], title: '营业收入（财务月度）', total: 495496.5,
  actualTotal: 453986.16, promotionTotal: 41510.34,
  byProduct: [{ key: 'one_on_one', label: '1对1', total: 180552, actual: 172131.92, promotion: 8420.08, share: 36.44 }],
  otherAdjustments: [{ key: 'is_normal', label: '划归收入', value: 57104 }], yoy: null, fetchedAt: '2026-12-12T09:35:38.684Z',
};
const REPORTS = [{ reportId: 3, fileName: '续费统计.xlsx', statMonth: '2026-12', centerName: '小榄龙山学习中心', uploadedAt: '2026-12-06' }];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T10:00:00+08:00'));
  get.mockReset();
  get.mockImplementation((path: string) => {
    if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: REPORTS });
    if (path.startsWith('/operations/overview')) return Promise.resolve({ overview: OVERVIEW });
    if (path.startsWith('/operations/income')) return Promise.resolve({ income: INCOME });
    if (path.startsWith('/operations/trend')) return Promise.resolve({ points: [], note: '' });
    if (path.startsWith('/operations/capacity-forecast')) return Promise.resolve({ forecast: null });
    if (path.startsWith('/renewal/analytics/insights')) return Promise.resolve({ insights: { teacher: { summary: { teachers: 0, students: 0, courses: 0, rate: null, consumeHours: 0 }, rows: [] } } });
    return Promise.reject(new Error('unexpected: ' + path));
  });
});

describe('经营看板 · 视图与取数', () => {
  it('URL 带 view=revenue 时直接落在营业收入，不用手点 tab', async () => {
    renderWithProviders(<OperationsDashboard />, { route: '/operations?view=revenue' });
    expect(await screen.findByRole('tab', { name: '收入与回款' })).toHaveAttribute('aria-selected', 'true');
    // 落在营业收入就应该真渲染财务确认收入，而不是空的旧合同业绩 tab
    expect(await screen.findByText(/财务确认口径/)).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/income?month=2026-12'));
    expect(get.mock.calls.some(call => String(call[0]).startsWith('/operations/overview'))).toBe(false);
    expect(screen.getByRole('tab', { name: '课时与产能' })).toHaveAttribute('aria-selected', 'false');
  });

  it('点位图外的 URL 参数落回经营总览', async () => {
    renderWithProviders(<OperationsDashboard />, { route: '/operations?view=nope' });
    expect(await screen.findByRole('tab', { name: '经营总览' })).toHaveAttribute('aria-selected', 'true');
  });

  it('同一个批次来回切 tab 只取一次 overview', async () => {
    renderWithProviders(<OperationsDashboard />);
    await userEvent.click(await screen.findByRole('tab', { name: '课时与产能' }));
    expect(await screen.findByText(/累计课时/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: '收入与回款' }));
    expect(await screen.findByText(/财务确认口径/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: '课时与产能' }));
    expect(await screen.findByText(/累计课时/)).toBeInTheDocument();

    const overviewCalls = get.mock.calls.filter(call => String(call[0]).startsWith('/operations/overview'));
    expect(overviewCalls).toHaveLength(1);
  });

  it('切回经营总览时不预取 overview', async () => {
    renderWithProviders(<OperationsDashboard />);
    await userEvent.click(await screen.findByRole('tab', { name: '课时与产能' }));
    await screen.findByText(/累计课时/);
    await userEvent.click(screen.getByRole('tab', { name: '经营总览' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: '经营总览' })).toHaveAttribute('aria-selected', 'true'));
    const overviewCalls = get.mock.calls.filter(call => String(call[0]).startsWith('/operations/overview'));
    expect(overviewCalls).toHaveLength(1);
  });
});
