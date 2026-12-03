import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import FunnelViewEnhanced from './FunnelViewEnhanced';
import type { FunnelRow } from '../../lib/renewal';

const row = (o: Partial<FunnelRow>): FunnelRow => ({
  managerName: '郑淼林',
  students: 100,
  classedLast2: 80,
  classedLast1: 60,
  renewed: 40,
  renewRate: 40,
  ...o,
});

describe('renewal/FunnelViewEnhanced', () => {
  it('空列表给出明确空态并提示接口成功', () => {
    render(<FunnelViewEnhanced rows={[]} />);
    expect(screen.getByText('接口已成功返回空列表，暂无课消与续费明细')).toBeInTheDocument();
    expect(screen.getByText('整体续费率')).toBeInTheDocument();
  });

  it('汇总各学管数值并计算整体续费率，强调分子分母同源', () => {
    render(<FunnelViewEnhanced rows={[row({}), row({ managerName: '林碧桃', students: 200, classedLast2: 120, classedLast1: 90, renewed: 60, renewRate: 30 })]} />);
    expect(screen.getByText('本月已续费 100 / 学生基数 300 · 分子分母同源')).toBeInTheDocument();
    expect(screen.getByText('33.3%')).toBeInTheDocument();
  });

  it('null 值不参与求和，不全时整体续费率缺失而非按 0 算', () => {
    render(<FunnelViewEnhanced rows={[row({ students: undefined as unknown as number, classedLast2: undefined as unknown as number, classedLast1: undefined as unknown as number, renewed: 10 })]} />);
    // students 缺省 → 比率不可算，渲染占位
    expect(screen.getByText('本月已续费 10 / 学生基数 — · 分子分母同源')).toBeInTheDocument();
    expect(screen.queryByText('0.0%')).toBeNull();
  });

  it('表格按行渲染学管业绩，未分配学管有兜底文案', () => {
    render(<FunnelViewEnhanced rows={[row({}), row({ managerName: '', renewRate: null })]} />);
    expect(screen.getByText('郑淼林')).toBeInTheDocument();
    expect(screen.getByText('未分配')).toBeInTheDocument();
    ['学生基数', '上 2 月有课消', '上 1 月有课消', '本月已续费', '整体续费率'].forEach(h => expect(screen.getAllByText(h).length).toBeGreaterThanOrEqual(1));
  });

  it('卡片 note 明确不是嵌套漏斗口径', () => {
    render(<FunnelViewEnhanced rows={[row({})]} />);
    expect(screen.getByText('各列为独立统计，不构成严格嵌套漏斗；不计算阶段转化或阶段流失')).toBeInTheDocument();
    expect(screen.getByText('独立指标 · 非前置阶段')).toBeInTheDocument();
    expect(screen.getByText('独立指标 · 非相邻转化')).toBeInTheDocument();
    expect(screen.getByText('整体续费率的分子')).toBeInTheDocument();
  });
});
