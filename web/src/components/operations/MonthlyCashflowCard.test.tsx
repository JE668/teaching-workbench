import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MonthlyCashflowCard, { CASHFLOW_COLUMNS } from './MonthlyCashflowCard';
import { downloadCsv } from '../../lib/exportCsv';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});

const CASHFLOW = {
  fetchedAt: '2026-12-19T00:28:14.000Z',
  rows: [
    { month: '2025-12', newAmount: 200000, renewalAmount: 600000, totalAmount: 800000, targetAmount: 700000 },
    { month: '2026-11', newAmount: 100000, renewalAmount: 200000, totalAmount: 300000, targetAmount: 400000 },
    { month: '2026-12', newAmount: 600000, renewalAmount: 400000, totalAmount: 1000000, targetAmount: 800000 },
  ],
};

describe('MonthlyCashflowCard', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
  });

  it('展示所选月现金流实际、目标达成、去年同月同比及新签续费构成', () => {
    render(<MonthlyCashflowCard cashflow={CASHFLOW} month="2026-12" />);
    expect(screen.getByRole('heading', { name: '月度现金流目标达成（BI 月表）' })).toBeTruthy();
    expect(screen.getByText(/仅月级，不是银行流水或逐日现金流净额/)).toBeTruthy();
    expect(screen.getByText(/快照于 2026-12-19 00:28/)).toBeTruthy();
    expect(screen.getByText(/当前 BI 源表只到月级；逐日现金流缺口保留/)).toBeTruthy();
    expect(screen.getAllByText('¥1,000,000.00').length).toBeGreaterThan(0);
    expect(screen.getByText('¥800,000.00')).toBeTruthy();
    expect(screen.getAllByText('125.0%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('+25.0%').length).toBeGreaterThan(0);
    expect(screen.getByText('新签资金 ¥600,000.00 · 占 60.0%')).toBeTruthy();
    expect(screen.getByText('续费资金 ¥400,000.00 · 占 40.0%')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: '现金流目标达成进度' }).getAttribute('aria-valuenow')).toBe('125');
    expect(screen.getByText(/去年同月 2025-12 现金流实际 ¥800,000.00；同比 \+25.0%/)).toBeTruthy();
  });

  it('所选月无快照保留标题并说明不替代，不展示其他月份或导出按钮', () => {
    render(<MonthlyCashflowCard cashflow={{ ...CASHFLOW, rows: [CASHFLOW.rows[1]] }} month="2027-01" />);
    expect(screen.getByRole('heading', { name: '月度现金流目标达成（BI 月表）' })).toBeTruthy();
    expect(screen.getByText(/2027-01 暂无月表快照/)).toBeTruthy();
    expect(screen.getByText(/不用其他报表或逐日数字代替/)).toBeTruthy();
    expect(screen.queryByText('¥300,000.00')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: '导出现金流月表' })).toBeNull();
  });

  it('缺去年同月基期时同比显示缺失，不用 0 填基期', () => {
    render(<MonthlyCashflowCard cashflow={{ ...CASHFLOW, rows: [CASHFLOW.rows[2]] }} month="2026-12" />);
    expect(screen.getByText(/去年同月基期缺失，不计算同比/)).toBeTruthy();
    expect(screen.queryByText(/去年同月 2025-12/)).toBeNull();
    expect(screen.getByText('现金流同比').parentElement?.textContent).toContain('—');
  });

  it('导出现金流月表，含全部月份与源字段及派生达成率', async () => {
    const user = userEvent.setup();
    render(<MonthlyCashflowCard cashflow={CASHFLOW} month="2026-12" />);
    expect(CASHFLOW_COLUMNS.map((column) => column.label)).toEqual([
      '月份',
      '新签资金',
      '续费资金',
      '现金流实际',
      '月度目标',
      '目标达成率',
    ]);
    await user.click(screen.getByRole('button', { name: '导出现金流月表' }));
    expect(downloadCsv).toHaveBeenCalledWith('BI现金流月表', CASHFLOW_COLUMNS, CASHFLOW.rows);
    expect(CASHFLOW_COLUMNS[5].value(CASHFLOW.rows[1])).toBe('75.0%');
  });
});
