import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import DashboardHeader, { type DashboardViewKey } from './DashboardHeader';
const noop = (_view: DashboardViewKey) => {};
function renderHeader(overrides: Partial<Parameters<typeof DashboardHeader>[0]> = {}) {
  return render(<MemoryRouter><DashboardHeader view="funnel" onViewChange={noop} labelOf={view => view} {...overrides} /></MemoryRouter>);
}
describe('DashboardHeader 数据源视图导航', () => {
  const labels: Record<DashboardViewKey, string> = {
    teacher: '教师统计', group: '科组对比', manager: '续费合同业绩', funnel: '续生率', risk: '风险清单',
    deposit: '预存', panorama: '续费全景', window: '续费窗口', subject: '续科率', recon: '业绩对账',
    plan: '计划 vs 实际', followup: '流失预警', capacity: '产能预测', action: '今日行动',
  };
  it('六个决策视图全部直接可见，预存与续费窗口不再藏在更多分析里', () => {
    renderHeader({ view: 'funnel', labelOf: key => labels[key] });
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['今日行动', '续生率', '续科率', '续费合同业绩', '预存', '续费窗口']);
    expect(screen.queryByRole('button', { name: /更多分析/ })).not.toBeInTheDocument();
    expect(screen.queryByText('流失预警')).not.toBeInTheDocument();
    expect(screen.queryByText('产能预测')).not.toBeInTheDocument();
  });
  it('点预存标签切到对应视图并反映选中态', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    const { rerender } = renderHeader({ view: 'funnel', labelOf: key => labels[key], onViewChange });
    await user.click(screen.getByRole('tab', { name: '预存' }));
    expect(onViewChange).toHaveBeenCalledWith('deposit');
    rerender(<MemoryRouter><DashboardHeader view="deposit" onViewChange={onViewChange} labelOf={key => labels[key]} /></MemoryRouter>);
    expect(screen.getByRole('tab', { name: '预存' })).toHaveAttribute('aria-selected', 'true');
  });
});