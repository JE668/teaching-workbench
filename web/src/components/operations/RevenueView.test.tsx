import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import RevenueView from './RevenueView';
import type { OpsRevenue } from '../../lib/operations';

const DATA: OpsRevenue = {
  source: 'live',
  syncedAt: '2026-12-07 07:18:00',
  total: 3502319.5,
  newAmount: 105354.5,
  renewAmount: 3444966,
  refundAmount: 48001,
  contracts: 192, detailRows: 226, zeroContracts: 12,
  students: 173,
  avgOrder: 18241,
  refundRate: 1.35,
  byProduct: [
    { label: '一对一', amount: 3310245, contracts: 139, detailRows: 139 },
    { label: '一对多', amount: 123640, contracts: 7, detailRows: 7 },
    { label: '其他', amount: -48001, contracts: 12, detailRows: 12 },
  ],
  byGrade: [
    { label: '初三', amount: 867570, contracts: 40, detailRows: 40 },
    { label: '高三', amount: 623120, contracts: 30, detailRows: 30 },
  ],
  byManager: [
    { label: '郑淼林', amount: 1231580, contracts: 52, detailRows: 70, students: 48 },
    { label: '李文梅', amount: 109380, contracts: 11, detailRows: 12, students: 5 },
  ],
  byContractType: [{ label: '续费合同', amount: 3502319.5, contracts: 192, detailRows: 192 }],
  byPerson: [
    { person: '郑淼林', amount: 1231580, contracts: 52, detailRows: 70, refund: 0, isManager: true },
    { person: '小榄龙山学习中心', amount: -320, contracts: 1, detailRows: 1, refund: 320, isManager: false },
  ],
  topStudents: [
    { student: '陈致文', grade: '高二', product: '一对一', manager: '林家琪', amount: 116000 },
  ],
};

describe('RevenueView', () => {
  it('口径条与 KPI 说明是合同确认额而不是收款', () => {
    renderWithProviders(<RevenueView data={DATA} />);
    expect(screen.getByText(/合同确认口径，不是收款/)).toBeInTheDocument();
    expect(screen.getByText(/现金流看板数的是到账/)).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('不等于财务确认的营业收入');
    expect(screen.getByRole('note')).toHaveTextContent('暂不展示营业收入同比与增长率');
    expect(screen.getAllByText('350.23 万').length).toBeGreaterThan(0);
  });

  it('合同数按合同去重，明细行数单独标出来，单均分母写清是合同', () => {
    renderWithProviders(<RevenueView data={DATA} />);
    // 192 份合同 / 226 行明细：多产品拆行不会把合同数抬上去
    expect(screen.getByText(/合同 192 份 · 覆盖 173 名学生 · 明细 226 行/)).toBeInTheDocument();
    expect(screen.getByText(/分母 = 192 份合同（含 12 份零金额）/)).toBeInTheDocument();
    expect(screen.getByText(/一个学生一次续了 1对1 和 1对多/)).toBeInTheDocument();
  });

  it('被退费冲成负数的产品单独标出来，不混进环形图', () => {
    renderWithProviders(<RevenueView data={DATA} />);
    expect(screen.getByText('其他（含退费）')).toBeInTheDocument();
  });

  it('签单人榜把学管和代签人排在一起，非学管带标记，几百块的回落成元', () => {
    renderWithProviders(<RevenueView data={DATA} />);
    const card = screen.getByText('签单人合同业绩榜').closest('div')!.parentElement!.parentElement as HTMLElement;
    expect(within(card).getByText('郑淼林')).toBeInTheDocument();
    // 代签人也在这张榜上，而不是被塞到下面一小段
    expect(within(card).getByText('小榄龙山学习中心')).toBeInTheDocument();
    expect(within(card).getByText('非学管')).toBeInTheDocument();
    expect(within(card).getByText('-320 元')).toBeInTheDocument();
  });

  it('年级柱图的刻度用万，不再印 867570 这种原值', () => {
    renderWithProviders(<RevenueView data={DATA} />);
    expect(screen.getByText('86.76 万')).toBeInTheDocument();
    expect(screen.queryByText('867570')).toBeNull();
  });

  it('年级柱图在窄屏放在横向滚动画布里，十个年级不挤成一条', () => {
    const { container } = renderWithProviders(<RevenueView data={DATA} />);
    const canvas = container.querySelector('.min-w-\\[420px\\]');
    expect(canvas).not.toBeNull();
    expect(canvas!.parentElement!.className).toContain('overflow-x-auto');
  });

  it('TOP 合同业绩表按单份合同列', () => {
    renderWithProviders(<RevenueView data={DATA} />);
    const card = screen.getByText('TOP 合同业绩').closest('div')!.parentElement!.parentElement as HTMLElement;
    expect(within(card).getByText('陈致文')).toBeInTheDocument();
    expect(within(card).getByText('11.60 万')).toBeInTheDocument();
  });
});
