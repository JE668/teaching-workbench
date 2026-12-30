import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DailyFinanceCard, { DAILY_INCOME_COLUMNS } from './DailyFinanceCard';
import { downloadCsv } from '../../lib/exportCsv';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});

const DAILY = {
  month: '2026-12',
  fetchedAt: '2026-12-18T10:20:30.000Z',
  rows: [
    {
      date: '2026-12-01',
      cashReceived: 370.95,
      cashReversal: -174.58,
      actualIncome: 545.53,
      discountReceived: 18.75,
      discountReversal: 174.58,
      promotionIncome: -155.83,
      totalIncome: 389.7,
    },
    {
      date: '2026-12-02',
      cashReceived: 100,
      cashReversal: 0,
      actualIncome: 100,
      discountReceived: 10,
      discountReversal: 0,
      promotionIncome: 10,
      totalIncome: 110,
    },
  ],
};

describe('DailyFinanceCard', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
  });

  it('把实收、冲销、实际/优惠营收分列展示，并汇总日表合计', () => {
    render(<DailyFinanceCard daily={DAILY} />);
    expect(screen.getByRole('heading', { name: '财务日收入（实收与冲销）' })).toBeTruthy();
    expect(screen.getByText(/仅展示源表返回的日期，缺失日期不补 0/)).toBeTruthy();
    expect(screen.getByText(/快照于 2026-12-18 10:20/)).toBeTruthy();
    expect(screen.getByText('日表营业收入小计合计')).toBeTruthy();
    expect(screen.getAllByText('¥499.70').length).toBeGreaterThan(0);
    expect(screen.getAllByText('¥470.95').length).toBeGreaterThan(0);
    expect(screen.getAllByText('-¥174.58').length).toBeGreaterThan(0);
    expect(screen.getAllByText('¥645.53').length).toBeGreaterThan(0);
    expect(screen.getByText(/2 天 · 2026-12-01 ~ 2026-12-02/)).toBeTruthy();
    const table = screen.getByText('逐日财务明细（2 天）').closest('details')!.querySelector('table')!;
    const first = within(table).getByText('2026-12-01').closest('tr')!;
    expect(within(first).getByText('-¥174.58')).toBeTruthy();
    expect(within(first).getByText('¥545.53')).toBeTruthy();
    expect(within(first).getByText('-¥155.83')).toBeTruthy();
    expect(within(first).getByText('¥389.70')).toBeTruthy();
    const second = within(table).getByText('2026-12-02').closest('tr')!;
    expect(within(second).getByText('¥110.00')).toBeTruthy();
  });

  it('空快照仍保留标题并说明不补 0，不影响月度财务数据', () => {
    render(<DailyFinanceCard daily={{ month: '2026-11', rows: [], fetchedAt: null }} />);
    expect(screen.getByRole('heading', { name: '财务日收入（实收与冲销）' })).toBeTruthy();
    expect(screen.getByText(/2026-11 暂无日表快照/)).toBeTruthy();
    expect(screen.getByText(/日表缺失不按 0 补/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: '导出财务日明细' })).toBeNull();
  });

  it('导出按钮按源字段逐日导出', async () => {
    const user = userEvent.setup();
    render(<DailyFinanceCard daily={DAILY} />);
    expect(DAILY_INCOME_COLUMNS.map((column) => column.label)).toEqual([
      '日期',
      '实收资金',
      '实收历史冲销',
      '实际营收总额',
      '优惠资金',
      '优惠历史冲销',
      '优惠营收总额',
      '营业收入小计',
    ]);
    await user.click(screen.getByRole('button', { name: '导出财务日明细' }));
    expect(downloadCsv).toHaveBeenCalledWith('财务日营业收入-2026-12', DAILY_INCOME_COLUMNS, DAILY.rows);
  });
});
