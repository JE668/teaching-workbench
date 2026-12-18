import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DrillDrawer, { type DrillPayload, type ManagerDrillRow } from './DrillDrawer';

function manager(overrides: Partial<ManagerDrillRow> & { manager: string }): ManagerDrillRow {
  return {
    cashflow: 0,
    task: 100000,
    completion: null,
    contracts: 0,
    renewed: 0,
    tutored: 0,
    ...overrides,
  };
}

function renderManagers(rows: ManagerDrillRow[]) {
  const payload: DrillPayload = { kind: 'managers', title: '学管业绩下钻', rows };
  return render(<DrillDrawer payload={payload} onClose={() => {}} />);
}

describe('DrillDrawer · 学管下钻的退费口径', () => {
  it('把学管业绩、退费、退费率分开列，并按现金流入算合计退费率', () => {
    renderManagers([
      manager({ manager: '李学管', cashflow: 80000, gross: 100000, refund: 20000, refundRate: 20, contracts: 2 }),
      manager({ manager: '王学管', cashflow: 40000, gross: 40000, refund: 0, refundRate: 0, contracts: 1 }),
    ]);

    const summary = screen.getByTestId('manager-drill-summary');
    expect(summary).toHaveTextContent('现金流入（未扣退费） 14.00 万');
    expect(summary).toHaveTextContent('退费 2.00 万');
    expect(summary).toHaveTextContent('退费率 14.29%');

    expect(screen.getByRole('columnheader', { name: '学管业绩' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '退费' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '退费率' })).toBeInTheDocument();

    const rows = within(screen.getByRole('dialog')).getAllByRole('row');
    expect(within(rows[1]).getByText('20.00%')).toBeInTheDocument();
    expect(within(rows[2]).getByText('0.00%')).toBeInTheDocument();
  });

  it('没有实时退费快照时退费率显示 —，不把缺数据算成 0%', () => {
    renderManagers([
      manager({ manager: '李学管', cashflow: 50000, gross: 50000, refund: 0, refundRate: null }),
    ]);

    const summary = screen.getByTestId('manager-drill-summary');
    expect(summary).toHaveTextContent('退费率 —');
    const rows = within(screen.getByRole('dialog')).getAllByRole('row');
    expect(within(rows[1]).getAllByText('—').length).toBeGreaterThan(0);
  });
});

describe('DrillDrawer · 退费趋势按月下钻', () => {
  const ROW = {
    person: '张学管', student: '甲', grade: '初三', contractType: '续费合同', productType: '1 对 1',
    newAmount: 0, renewAmount: 1000, refundAmount: 300, totalAmount: 700,
  };
  const SUMMARY = [
    { label: '退费合同', value: '1 份' },
    { label: '当月合同', value: '2 份' },
    { label: '退费合计', value: '300 元', tone: 'rose' as const },
    { label: '现金流入', value: '1,000 元' },
    { label: '退费率', value: '30.00%' },
  ];

  it('用调用方给的当月汇总条，合同金额小额按元显示', () => {
    render(<DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '2026-12 · 退费合同', subtitle: '当月退过费的合同 · 按退费金额降序', rows: [ROW], summary: SUMMARY }} />);
    const summary = screen.getByTestId('perf-drill-summary');
    expect(summary).toHaveTextContent('退费合同 1 份');
    expect(summary).toHaveTextContent('当月合同 2 份');
    expect(summary).toHaveTextContent('退费合计 300 元');
    expect(summary).toHaveTextContent('现金流入 1,000 元');
    expect(summary).toHaveTextContent('退费率 30.00%');
    // 不再用默认的「合同 N 份 / 现金流 / 含退费」（那会把只列退费合同的份数误当全部）
    expect(screen.queryByText(/^合同 \d+ 份$/)).toBeNull();

    const rows = within(screen.getByRole('dialog')).getAllByRole('row');
    expect(rows.length).toBe(2);
    const cells = within(rows[1]).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(['甲', '张学管', '初三', '1 对 1续费合同', '1,000 元', '300 元', '700 元']);
  });

  it('当月没有退费合同时说清楚是这个月没有，而不是搜索无结果', () => {
    render(<DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '2026-09 · 退费合同', rows: [], summary: SUMMARY }} />);
    expect(screen.getByText('这个月没有退费合同')).toBeInTheDocument();
  });

  it('老的个人业绩下钻仍用默认汇总（合同份数 + 含退费）', () => {
    render(<DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '退费明细', rows: [ROW, { ...ROW, student: '乙', refundAmount: 0, totalAmount: 500 }] }} />);
    expect(screen.queryByTestId('perf-drill-summary')).toBeNull();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('合同 2 份');
    expect(dialog).toHaveTextContent('含退费 300 元');
  });
});
