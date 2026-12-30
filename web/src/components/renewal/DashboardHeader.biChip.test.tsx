import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import DashboardHeader, { type DashboardViewKey } from './DashboardHeader';

const noop = (_view: DashboardViewKey) => {};
function renderHeader(overrides: Partial<Parameters<typeof DashboardHeader>[0]> = {}) {
  return render(<DashboardHeader view="funnel" onViewChange={noop} labelOf={(view) => view} {...overrides} />);
}
const biChip = () => screen.queryByTitle('续科率 / 续生率明细最近一次从 BI 同步的时刻（北京时间）');
const bossChip = () => screen.queryByTitle('业绩最近一次从 BOSS 同步的时刻（北京时间）');
describe('DashboardHeader 三源时刻，不带 Excel 口径', () => {
  it('没有自动同步时间时不显示空胶囊或旧上传时间', () => {
    renderHeader();
    expect(biChip()).toBeNull();
    expect(bossChip()).toBeNull();
    expect(screen.queryByText(/Excel 导入|更新于/)).toBeNull();
  });
  it('BI 同步和 BOSS 业绩时刻分开显示，不混成一个时间', () => {
    renderHeader({ biSyncedAt: '2026-12-06 18:50:41', bossSyncedAt: '2026-12-07 20:35:00' });
    expect(biChip()?.textContent).toContain('BI 同步 12-06 18:50');
    expect(biChip()?.className).toContain('bg-sky-50');
    expect(bossChip()?.textContent).toContain('业绩同步 12-07 20:35');
    expect(bossChip()?.className).toContain('bg-violet-50');
  });
  it('只有业绩同步也单独展示该时刻', () => {
    renderHeader({ bossSyncedAt: '2026-12-07 20:35:00' });
    expect(bossChip()?.textContent).toContain('业绩同步 12-07 20:35');
    expect(biChip()).toBeNull();
  });
});
