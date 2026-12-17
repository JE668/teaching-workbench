import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RefundTrendCard } from './RefundTrendCard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

const TREND = {
  months: ['2026-11', '2026-12'],
  totals: [
    { month: '2026-11', gross: 1000, refund: 100, refundRate: 10, contracts: 3 },
    { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
  ],
  byManager: [
    { key: '张学管', totalRefund: 500, points: [
      { month: '2026-11', gross: 1000, refund: 100, refundRate: 10, contracts: 3 },
      { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
    ] },
  ],
  byProduct: [
    { key: '1 对 1', totalRefund: 400, points: [
      { month: '2026-11', gross: 800, refund: 0, refundRate: 0, contracts: 2 },
      { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
    ] },
    { key: '班课', totalRefund: 100, points: [
      { month: '2026-11', gross: 200, refund: 100, refundRate: 50, contracts: 1 },
      { month: '2026-12', gross: 0, refund: 0, refundRate: null, contracts: 0 },
    ] },
  ],
  centerName: '中心A',
};

describe('RefundTrendCard', () => {
  beforeEach(() => { get.mockReset(); });

  it('按学管画趋势，期间退费率与最新月退费率分开算', async () => {
    get.mockResolvedValue({ trend: TREND });
    render(<RefundTrendCard reportId={7} />);
    expect(await screen.findByText('退费合计')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/renewal/analytics/refund-trend?reportId=7&months=6');
    expect(screen.getAllByText('500 元').length).toBe(2);
    expect(screen.getAllByText('38.46%').length).toBeGreaterThan(0);
    expect(screen.getByText('133.33%')).toBeTruthy();
    expect(screen.getAllByText('张学管').length).toBeGreaterThan(0);
    expect(screen.queryByText('班课')).toBeNull();
  });

  it('切近 12 个月重新取数；点图例按当前维度下钻', async () => {
    get.mockResolvedValue({ trend: TREND });
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<RefundTrendCard reportId={7} onPick={onPick} />);
    await screen.findByText('退费合计');
    await user.click(screen.getByRole('button', { name: '近 12 个月' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/renewal/analytics/refund-trend?reportId=7&months=12'));
    await user.click(screen.getByRole('button', { name: /张学管/ }));
    expect(onPick).toHaveBeenCalledWith('manager', '张学管');
    await user.click(screen.getByRole('button', { name: '按产品' }));
    await user.click(screen.getByRole('button', { name: /班课/ }));
    expect(onPick).toHaveBeenCalledWith('product', '班课');
  });

  it('切到按产品看当月金额，空月份退费率显示 —', async () => {
    get.mockResolvedValue({ trend: TREND });
    const user = userEvent.setup();
    render(<RefundTrendCard reportId={7} />);
    await screen.findByText('退费合计');
    await user.click(screen.getByRole('button', { name: '按产品' }));
    expect(screen.getAllByText('班课').length).toBeGreaterThan(0);
    expect(screen.getAllByText('100 元').length).toBeGreaterThan(0);
    expect(screen.queryByText('张学管')).toBeNull();
  });

  it('快照为空时给出导一次表格的提示', async () => {
    get.mockResolvedValue({ trend: { months: [], totals: [], byManager: [], byProduct: [], centerName: null } });
    render(<RefundTrendCard reportId={7} />);
    expect(await screen.findByText(/还没有可用的实时业绩快照/)).toBeTruthy();
  });
});
