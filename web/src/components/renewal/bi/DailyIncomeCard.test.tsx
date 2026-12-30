import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DailyIncomeCard from './DailyIncomeCard';
import type { OpsDailyIncomeLive } from '../../../lib/operations';

const DAILY: OpsDailyIncomeLive = {
  month: '2026-12',
  fetchedAt: '2026-12-20T08:30:00.000Z',
  rows: [
    {
      date: '2026-12-02',
      cashReceived: 500,
      cashReversal: 20,
      actualIncome: 480,
      discountReceived: 10,
      discountReversal: 0,
      promotionIncome: 20,
      totalIncome: 500,
    },
    {
      date: '2026-12-01',
      cashReceived: 1000,
      cashReversal: 100,
      actualIncome: 900,
      discountReceived: 60,
      discountReversal: 10,
      promotionIncome: 50,
      totalIncome: 950,
    },
  ],
};

describe('DailyIncomeCard', () => {
  it('按日期排序展示财务日表、累计与合计，缺失日期不补 0', () => {
    render(<DailyIncomeCard daily={DAILY} month="2026-12" />);
    expect(screen.getByText('当月逐日经营业绩 · 财务日营业收入')).toBeTruthy();
    const table = screen.getByTestId('daily-income-table');
    const bodyRows = within(table).getAllByRole('row');
    // 表头 + 2 天 + 合计
    expect(bodyRows).toHaveLength(4);
    expect(within(bodyRows[1]).getByText('2026-12-01')).toBeTruthy();
    expect(within(bodyRows[1]).getByText('周二')).toBeTruthy();
    expect(within(bodyRows[2]).getByText('2026-12-02')).toBeTruthy();
    expect(within(bodyRows[2]).getByText('周三')).toBeTruthy();
    expect(within(table).queryByText('2026-12-03')).toBeNull();
    // 排序后累计：12-01 → 950，12-02 → 1,450
    expect(within(bodyRows[1]).getAllByText('¥950.00')).toHaveLength(2);
    expect(within(bodyRows[2]).getAllByText('¥1,450.00').length).toBeGreaterThan(0);
    expect(within(bodyRows[3]).getByText('合计 · 2 天')).toBeTruthy();
    expect(screen.getAllByText(/BOSS 个人业绩统计只到月级/).length).toBeGreaterThan(0);
  });

  it('没有逐日财务快照时明说暂无来源，不补 0', () => {
    render(<DailyIncomeCard daily={undefined} month="2026-12" />);
    expect(screen.getByText(/还没有逐日财务营业收入快照/)).toBeTruthy();
    expect(screen.queryByTestId('daily-income-table')).toBeNull();
  });
});
