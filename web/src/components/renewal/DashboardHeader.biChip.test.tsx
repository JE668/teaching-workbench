import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import DashboardHeader, { type DashboardViewKey } from './DashboardHeader';

const noop = (_view: DashboardViewKey) => {};

function renderHeader(overrides: Partial<Parameters<typeof DashboardHeader>[0]> = {}) {
  return render(
    <DashboardHeader view="funnel" onViewChange={noop} labelOf={view => view} {...overrides} />,
  );
}

/** 页头三个胶囊的文字被拆成多个节点，按 title 定位最稳 */
const uploadedChip = () => screen.queryByTitle('这批 Excel 的上传时刻（UTC+8）：表里带的业绩、课时只到那一刻');
const biChip = () => screen.queryByTitle('续科率 / 续生率明细最近一次从 BI 实时同步的时刻（UTC+8）');
const bossChip = () => screen.queryByTitle('业绩最近一次从 Boss 实时同步的时刻（UTC+8）：现金流那一页的金额到这刻为止');

/**
 * 三个时刻必须分开写：Excel 批次（业绩/课时的静态底稿）、BI 明细（续科率/续生率）、
 * Boss 业绩（现金流的实时金额）。混成一个「更新于」会让人以为整页都是上传那一刻的数据。
 */
describe('DashboardHeader 数据时刻', () => {
  it('没有实时同步时只显示更新于，不出现空壳标签', () => {
    renderHeader({ uploadedAt: '2026-12-06 10:45:00' });
    expect(uploadedChip()?.textContent).toContain('更新于 12-06 10:45');
    expect(uploadedChip()?.className).toContain('bg-emerald-50');
    expect(biChip()).toBeNull();
    expect(bossChip()).toBeNull();
  });

  it('BI 比上传新时，Excel 标签降级为「Excel 批次」并另起一个同步标签', () => {
    renderHeader({ uploadedAt: '2026-12-06 10:45:00', biSyncedAt: '2026-12-06 18:50:41' });
    expect(uploadedChip()?.textContent).toContain('Excel 批次 12-06 10:45');
    expect(uploadedChip()?.className).toContain('bg-slate-50');
    expect(biChip()?.textContent).toContain('BI 同步 12-06 18:50');
    expect(biChip()?.className).toContain('bg-sky-50');
  });

  it('只有业绩同步也更新过时，页头照样写出业绩时刻，不把 Excel 时间说成业绩时间', () => {
    renderHeader({ uploadedAt: '2026-12-06 08:55:00', bossSyncedAt: '2026-12-07 20:35:00' });
    expect(uploadedChip()?.textContent).toContain('Excel 批次 12-06 08:55');
    expect(bossChip()?.textContent).toContain('业绩同步 12-07 20:35');
    expect(bossChip()?.className).toContain('bg-violet-50');
    expect(biChip()).toBeNull();
  });

  it('两条实时来源各自跟 Excel 批次比，比批次旧的那条不上强调色', () => {
    renderHeader({
      uploadedAt: '2026-12-07 10:00:00',
      biSyncedAt: '2026-12-07 20:35:00',
      bossSyncedAt: '2026-12-06 09:10:00',
    });
    expect(biChip()?.className).toContain('bg-sky-50');
    expect(bossChip()?.className).toContain('bg-slate-50');
  });

  it('BI 比上传旧时仍显示，但不上蓝色强调', () => {
    renderHeader({ uploadedAt: '2026-12-06 18:45:00', biSyncedAt: '2026-12-06 09:10:00' });
    expect(uploadedChip()?.textContent).toContain('更新于 12-06 18:45');
    expect(biChip()?.textContent).toContain('BI 同步 12-06 09:10');
    expect(biChip()?.className).toContain('bg-slate-50');
  });
});
