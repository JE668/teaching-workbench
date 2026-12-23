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
  it('主标签保留 BI / BOSS / 行动视图，更多分析只剩预存和续费窗口', async () => {
    const user = userEvent.setup();
    renderHeader({ view: 'funnel', labelOf: key => labels[key] });
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['今日行动', '续生率', '续科率', '续费合同业绩', '流失预警', '产能预测']);
    await user.click(screen.getByRole('button', { name: /更多分析/ }));
    expect(screen.getAllByRole('menuitemradio').map(item => item.textContent)).toEqual(['预存', '续费窗口']);
  });
  it('点菜单项切到对应视图，并把当前视图显示在触发按钮上', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    const { rerender } = renderHeader({ view: 'funnel', labelOf: key => labels[key], onViewChange });
    await user.click(screen.getByRole('button', { name: /更多分析/ }));
    await user.click(screen.getByRole('menuitemradio', { name: '预存' }));
    expect(onViewChange).toHaveBeenCalledWith('deposit');
    rerender(<MemoryRouter><DashboardHeader view="deposit" onViewChange={onViewChange} labelOf={key => labels[key]} /></MemoryRouter>);
    expect(screen.getByRole('button', { name: /预存/ })).toHaveAttribute('aria-expanded', 'false');
  });
});