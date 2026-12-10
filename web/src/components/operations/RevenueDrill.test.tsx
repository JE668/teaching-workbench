import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import RevenueView from './RevenueView';
import { api } from '../../api/client';
import type { OpsRevenue } from '../../lib/operations';

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(),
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

const get = api.get as Mock;

const DATA: OpsRevenue = {
  source: 'live',
  syncedAt: '2026-12-07 07:18:00',
  total: 3500000,
  newAmount: 0,
  renewAmount: 3500000,
  refundAmount: 0,
  contracts: 60, detailRows: 60, zeroContracts: 0,
  students: 50,
  avgOrder: 58000,
  refundRate: 0,
  byProduct: [{ label: '一对一', amount: 3500000, contracts: 60, detailRows: 60 }],
  byGrade: [{ label: '初三', amount: 3500000, contracts: 60, detailRows: 60 }],
  byManager: [{ label: '郑淼林', amount: 1231580, contracts: 52, detailRows: 52, students: 48 }],
  byContractType: [{ label: '续费合同', amount: 3500000, contracts: 60, detailRows: 60 }],
  byPerson: [
    { person: '郑淼林', amount: 1231580, contracts: 52, detailRows: 52, refund: 0, isManager: true },
    { person: '小榄龙山学习中心', amount: -320, contracts: 1, detailRows: 1, refund: 320, isManager: false },
  ],
  topStudents: [{ student: '陈致文', grade: '高二', product: '一对一', manager: '林家琪', amount: 116000 }],
};

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((path: string) => {
    if (path.startsWith('/renewal/analytics/perf-detail')) {
      return Promise.resolve({
        source: 'live',
        rows: [{
          person: '郑淼林', personNo: 'X49763', student: '陈致文', grade: '高二', contractType: '续费合同',
          productType: '一对一', newAmount: 0, renewAmount: 116000, refundAmount: 0, totalAmount: 116000, signStaff: '郑淼林',
        }],
      });
    }
    return Promise.reject(new Error('unexpected: ' + path));
  });
});

describe('RevenueView 合同级下钻', () => {
  it('点学管名字拉这位学管的合同明细，抽屉按笔列出学生与金额', async () => {
    renderWithProviders(<RevenueView data={DATA} reportId={3} />);
    await userEvent.click(screen.getByTitle(/查看 郑淼林 的合同明细/));
    const drawer = await screen.findByRole('dialog', { name: /学管合同明细 · 郑淼林/ });
    expect(get).toHaveBeenCalledWith('/renewal/analytics/perf-detail?reportId=3&person=' + encodeURIComponent('郑淼林'));
    expect(await within(drawer).findByText('陈致文')).toBeInTheDocument();
    expect(within(drawer).getAllByText('11.60 万').length).toBeGreaterThan(0);
  });

  it('没有 reportId 时点了不发请求，避免打出 404', async () => {
    renderWithProviders(<RevenueView data={DATA} />);
    await userEvent.click(screen.getByTitle(/查看 郑淼林 的合同明细/));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});
