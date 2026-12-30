import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import DashboardHeader, { type DashboardViewKey } from './DashboardHeader';
const noop = (_view: DashboardViewKey) => {};
function renderHeader(overrides: Partial<Parameters<typeof DashboardHeader>[0]> = {}) {
  return render(
    <MemoryRouter>
      <DashboardHeader view="funnel" onViewChange={noop} labelOf={(view) => view} {...overrides} />
    </MemoryRouter>,
  );
}
describe('DashboardHeader 数据源视图导航', () => {
  const labels: Record<DashboardViewKey, string> = {
    manager: '续费合同业绩',
    funnel: '续生率',
    deposit: '预存',
    window: '续费窗口',
    subject: '续科率',
    action: '今日行动',
    ledger: '学管台账',
    paused: '停课复课',
  };
  it('八个决策视图全部直接可见，停课复课与续费窗口都直接给入口', () => {
    renderHeader({ view: 'funnel', labelOf: (key) => labels[key] });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      '今日行动',
      '续生率',
      '续科率',
      '续费合同业绩',
      '学管台账',
      '停课复课',
      '预存',
      '续费窗口',
    ]);
    expect(screen.queryByRole('button', { name: /更多分析/ })).not.toBeInTheDocument();
    expect(screen.queryByText('流失预警')).not.toBeInTheDocument();
    expect(screen.queryByText('产能预测')).not.toBeInTheDocument();
  });
  it('点预存标签切到对应视图并反映选中态', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    const { rerender } = renderHeader({ view: 'funnel', labelOf: (key) => labels[key], onViewChange });
    await user.click(screen.getByRole('tab', { name: '预存' }));
    expect(onViewChange).toHaveBeenCalledWith('deposit');
    rerender(
      <MemoryRouter>
        <DashboardHeader view="deposit" onViewChange={onViewChange} labelOf={(key) => labels[key]} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('tab', { name: '预存' })).toHaveAttribute('aria-selected', 'true');
  });
});
