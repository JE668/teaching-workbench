import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    {
      key: '张学管',
      totalRefund: 500,
      points: [
        { month: '2026-11', gross: 1000, refund: 100, refundRate: 10, contracts: 3 },
        { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
      ],
    },
  ],
  byProduct: [
    {
      key: '1 对 1',
      totalRefund: 400,
      points: [
        { month: '2026-11', gross: 800, refund: 0, refundRate: 0, contracts: 2 },
        { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
      ],
    },
    {
      key: '班课',
      totalRefund: 100,
      points: [
        { month: '2026-11', gross: 200, refund: 100, refundRate: 50, contracts: 1 },
        { month: '2026-12', gross: 0, refund: 0, refundRate: null, contracts: 0 },
      ],
    },
  ],
  centerName: '中心A',
};

describe('RefundTrendCard', () => {
  beforeEach(() => {
    get.mockReset();
  });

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
    expect(screen.queryByTestId('rate-overlay')).toBeNull();
  });

  it('金额折线上叠加整体退费率虚线：右轴百分比刻度，切学管/产品维度不换线', async () => {
    get.mockResolvedValue({ trend: TREND });
    const user = userEvent.setup();
    render(<RefundTrendCard reportId={7} />);
    await screen.findByText('退费合计');

    const overlay = screen.getByTestId('rate-overlay');
    expect(overlay.getAttribute('data-series-key')).toBe('整体退费率（右轴）');
    const paths = overlay.querySelectorAll('path');
    expect(paths.length).toBe(1);
    expect(paths[0].getAttribute('stroke-dasharray')).toBe('5 4');
    expect(paths[0].getAttribute('stroke')).toBe('#e11d48');
    // 右轴 0 — 100.00% — 200.00%（当月最高 133.33%，向上取整到 200%）
    const svg = overlay.closest('svg') as SVGElement;
    const tickTexts = Array.from(svg.querySelectorAll('text')).map((node) => node.textContent);
    expect(tickTexts).toContain('200.00%');
    expect(tickTexts).toContain('100.00%');
    expect(tickTexts).toContain('0.00%');
    // 每个点都带百分比提示，不是金额
    expect(Array.from(overlay.querySelectorAll('title')).map((node) => node.textContent)).toEqual([
      '整体退费率（右轴） · 11 月 · 10.00%',
      '整体退费率（右轴） · 12 月 · 133.33%',
    ]);
    expect(overlay.querySelectorAll('circle').length).toBe(2);
    const legend = screen.getByTestId('rate-legend');
    expect(legend).toHaveTextContent('整体退费率（右轴）');
    expect(legend.querySelector('button')).toBeNull();

    await user.click(screen.getByRole('button', { name: '按产品' }));
    expect(screen.getByTestId('rate-overlay')).toBe(overlay);
  });

  it('整体退费率缺数（当月没有现金流入）时断线不补 0', async () => {
    const gapped = {
      ...TREND,
      months: ['2026-10', '2026-11', '2026-12'],
      totals: [
        { month: '2026-10', gross: 0, refund: 0, refundRate: null, contracts: 0 },
        TREND.totals[0],
        TREND.totals[1],
      ],
    };
    get.mockResolvedValue({ trend: gapped });
    render(<RefundTrendCard reportId={7} />);
    await screen.findByText('退费合计');
    const overlay = screen.getByTestId('rate-overlay');
    expect(overlay.querySelectorAll('path').length).toBe(1);
    expect(overlay.querySelectorAll('circle').length).toBe(2);
    expect(Array.from(overlay.querySelectorAll('title')).map((node) => node.textContent)).toEqual([
      '整体退费率（右轴） · 11 月 · 10.00%',
      '整体退费率（右轴） · 12 月 · 133.33%',
    ]);
    expect(overlay.textContent).not.toContain('10 月');
  });

  it('点月份看当月全部退费合同；点圆点带上这条线的学管或产品范围', async () => {
    get.mockResolvedValue({ trend: TREND });
    const onPick = vi.fn();
    const onMonthPick = vi.fn();
    const user = userEvent.setup();
    render(<RefundTrendCard reportId={7} onPick={onPick} onMonthPick={onMonthPick} />);
    await screen.findByText('退费合计');

    // 月份按钮：不带范围 = 当月全部（副轴整体退费率圆点也是这个口径）
    const chips = screen.getByTestId('month-drill');
    expect(chips.textContent).toContain('看某月退费合同');
    await user.click(screen.getByRole('button', { name: '看 2026-11 的退费合同' }));
    expect(onMonthPick).toHaveBeenLastCalledWith('2026-11');

    const svg = screen.getByTestId('rate-overlay').closest('svg') as SVGElement;
    const circleByTitle = (title: string) => {
      const found = Array.from(svg.querySelectorAll('circle')).find(
        (node) => node.querySelector('title')?.textContent === title,
      );
      if (!found) throw new Error('missing circle: ' + title);
      return found;
    };
    expect(svg.querySelectorAll('circle[style*="cursor"]').length).toBeGreaterThan(0);
    fireEvent.click(circleByTitle('整体退费率（右轴） · 12 月 · 133.33%'));
    expect(onMonthPick).toHaveBeenLastCalledWith('2026-12');

    // 学管线上的圆点：按学管范围
    fireEvent.click(circleByTitle('张学管 · 12 月 · 400 元'));
    expect(onMonthPick).toHaveBeenLastCalledWith('2026-12', { dimension: 'manager', key: '张学管' });

    // 切到按产品后，同一个圆点带的是产品范围
    await user.click(screen.getByRole('button', { name: '按产品' }));
    fireEvent.click(circleByTitle('1 对 1 · 12 月 · 400 元'));
    expect(onMonthPick).toHaveBeenLastCalledWith('2026-12', { dimension: 'product', key: '1 对 1' });
    // 下钻不改变原来的图例下钻
    await user.click(screen.getByRole('button', { name: '按学管' }));
    await user.click(screen.getByRole('button', { name: /张学管/ }));
    expect(onPick).toHaveBeenCalledWith('manager', '张学管');
  });

  it('按部门筛选重新取数；图例、圆点和月份下钻都带部门范围', async () => {
    get.mockResolvedValue({ trend: TREND });
    const onPick = vi.fn();
    const onMonthPick = vi.fn();
    const user = userEvent.setup();
    render(<RefundTrendCard reportId={7} onPick={onPick} onMonthPick={onMonthPick} />);
    await screen.findByText('退费合计');
    await user.selectOptions(screen.getByRole('combobox', { name: '按部门筛选退费' }), '学习管理部');
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        '/renewal/analytics/refund-trend?reportId=7&months=6&department=' + encodeURIComponent('学习管理部'),
      ),
    );
    await user.click(screen.getByRole('button', { name: /张学管/ }));
    expect(onPick).toHaveBeenLastCalledWith('manager', '张学管', '学习管理部');
    await user.click(screen.getByRole('button', { name: '看 2026-11 的退费合同' }));
    expect(onMonthPick).toHaveBeenLastCalledWith('2026-11', undefined, '学习管理部');
  });

  it('学管档保留零退费人员，默认画前 6 位，可展开显示全部', async () => {
    const zero = (i: number) => ({
      key: '零退费' + i,
      totalRefund: 0,
      points: TREND.months.map((month) => ({ month, gross: 0, refund: 0, refundRate: 0, contracts: 0 })),
    });
    get.mockResolvedValue({
      trend: { ...TREND, byManager: [...TREND.byManager, ...Array.from({ length: 6 }, (_, i) => zero(i + 1))] },
    });
    const user = userEvent.setup();
    render(<RefundTrendCard reportId={7} />);
    await screen.findByText('退费合计');
    expect(screen.queryByText('零退费6')).toBeNull();
    await user.click(screen.getByRole('button', { name: '显示全部 7 位人员' }));
    expect(screen.getByText('零退费6')).toBeTruthy();
    expect(screen.getByText('7 位业绩人员 · 1 位有退费')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '只看前 6 位' }));
    expect(screen.queryByText('零退费6')).toBeNull();
  });

  it('部门归属保存后 refreshKey 自增，立即重取退费趋势', async () => {
    get.mockResolvedValue({ trend: TREND });
    const view = render(<RefundTrendCard reportId={7} refreshKey={0} />);
    await screen.findByText('退费合计');
    const before = get.mock.calls.length;
    view.rerender(<RefundTrendCard reportId={7} refreshKey={1} />);
    await waitFor(() => expect(get.mock.calls.length).toBe(before + 1));
  });

  it('没有传 onMonthPick 时不渲染月份入口，圆点也不带点击光标', async () => {
    get.mockResolvedValue({ trend: TREND });
    render(<RefundTrendCard reportId={7} />);
    await screen.findByText('退费合计');
    expect(screen.queryByTestId('month-drill')).toBeNull();
    const svg = screen.getByTestId('rate-overlay').closest('svg') as SVGElement;
    expect(Array.from(svg.querySelectorAll('circle')).every((node) => !node.getAttribute('style'))).toBe(true);
  });
});
