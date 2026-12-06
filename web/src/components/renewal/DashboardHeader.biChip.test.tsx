import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import DashboardHeader, { type DashboardViewKey } from './DashboardHeader';

const noop = (_view: DashboardViewKey) => {};

function renderHeader(overrides: Partial<Parameters<typeof DashboardHeader>[0]> = {}) {
  return render(
    <DashboardHeader view="funnel" onViewChange={noop} labelOf={view => view} {...overrides} />,
  );
}

/** 页头两个胶囊的文字被拆成多个节点，按 title 定位最稳 */
const uploadedChip = () => screen.queryByTitle('批次上传时刻（UTC+8）');
const biChip = () => screen.queryByTitle('续科率 / 续生率明细最近一次从 BI 实时同步的时刻（UTC+8）');

/**
 * 两个时刻必须区分开：Excel 上传时刻决定「业绩」有多旧，BI 同步时刻决定
 * 「续科率 / 续生率」有多新。混成一个「更新于」会让人以为整页都是上传那一刻的数据。
 */
describe('DashboardHeader 数据时刻', () => {
  it('没有 BI 同步时只显示更新于，不出现空壳标签', () => {
    renderHeader({ uploadedAt: '2026-12-06 10:45:00' });
    expect(uploadedChip()?.textContent).toContain('更新于 12-06 10:45');
    expect(biChip()).toBeNull();
  });

  it('BI 比上传新时，上传标签降级为「表内业绩更新于」并另起一个同步标签', () => {
    renderHeader({ uploadedAt: '2026-12-06 10:45:00', biSyncedAt: '2026-12-06 18:50:41' });
    expect(uploadedChip()?.textContent).toContain('表内业绩更新于 12-06 10:45');
    expect(biChip()?.textContent).toContain('BI 同步 12-06 18:50');
    expect(biChip()?.className).toContain('bg-sky-50');
  });

  it('BI 比上传旧时仍显示，但不上蓝色强调', () => {
    renderHeader({ uploadedAt: '2026-12-06 18:45:00', biSyncedAt: '2026-12-06 09:10:00' });
    expect(uploadedChip()?.textContent).toContain('更新于 12-06 18:45');
    expect(biChip()?.textContent).toContain('BI 同步 12-06 09:10');
    expect(biChip()?.className).toContain('bg-slate-50');
  });
});
