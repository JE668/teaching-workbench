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
