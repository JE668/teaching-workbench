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

describe('renewal/FunnelViewEnhanced（续生率）', () => {
  it('空列表给出明确空态，且 KPI 仍然渲染', () => {
    render(<FunnelViewEnhanced rows={[]} />);
    expect(screen.getByText('暂无续生率明细')).toBeInTheDocument();
    expect(screen.getByText('续生率')).toBeInTheDocument();
  });

  it('汇总各学管数值并计算整体续费率，分子分母同源', () => {
    render(<FunnelViewEnhanced rows={[row({}), row({ managerName: '林碧桃', students: 200, classedLast2: 120, classedLast1: 90, renewed: 60, renewRate: 30 })]} />);
    expect(screen.getByText('100 / 300 · 分子分母同源')).toBeInTheDocument();
    expect(screen.getByText('33.3%')).toBeInTheDocument();
  });

  it('students 缺失时率值不可算，渲染占位而不是 0%', () => {
    render(<FunnelViewEnhanced rows={[row({ students: undefined as unknown as number, classedLast2: undefined as unknown as number, classedLast1: undefined as unknown as number, renewed: 10 })]} />);
    expect(screen.getByText('10 / — · 分子分母同源')).toBeInTheDocument();
    expect(screen.queryByText('0.0%')).toBeNull();
  });

  it('学管表格按行渲染，未分配学管有兜底文案', () => {
    render(<FunnelViewEnhanced rows={[row({}), row({ managerName: '', renewRate: null })]} />);
    expect(screen.getByText('郑淼林')).toBeInTheDocument();
    expect(screen.getByText('未分配')).toBeInTheDocument();
    ['学生基数', '上 2 月有课消', '上 1 月有课消', '已续费'].forEach(h => expect(screen.getAllByText(h).length).toBeGreaterThanOrEqual(1));
  });

  it('口径条说明 330 与 225 的差别，避免两套分母混用', () => {
    render(<FunnelViewEnhanced rows={[row({})]} />);
    expect(screen.getByText('330 是「学生×科目」人次')).toBeInTheDocument();
    expect(screen.getByText('上 1/2 月课消是独立指标')).toBeInTheDocument();
    expect(screen.getAllByText('近 1 月有课消 · 未续').length).toBeGreaterThanOrEqual(1);
  });
});
