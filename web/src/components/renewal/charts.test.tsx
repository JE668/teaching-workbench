import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import StatusDonut from './StatusDonut';
import FunnelChart from './FunnelChart';
import type { FunnelRow } from '../../lib/renewal';

function funnelRow(over: Partial<FunnelRow>): FunnelRow {
  return {
    managerName: null,
    students: 0,
    classedLast1: 0,
    classedLast2: 0,
    renewed: 0,
    ...over,
  } as FunnelRow;
}

describe('FunnelChart', () => {
  it('无数据时给出空态而不是画空漏斗', () => {
    render(<FunnelChart rows={[]} title="续生漏斗" />);
    expect(screen.getByText('暂无漏斗数据')).toBeInTheDocument();
    expect(screen.getByText('当前报表无学管漏斗明细')).toBeInTheDocument();
  });

  it('四阶段按人数与首阶段占比绘制，转化率相对上一阶段', () => {
    render(<FunnelChart rows={[funnelRow({ students: 100, classedLast2: 80, classedLast1: 60, renewed: 30 })]} />);
    expect(screen.getByRole('img', { name: '学员总数: 100 人, 占首阶段 100.0%' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '上2月有课消: 80 人, 占首阶段 80.0%' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '上1月有课消: 60 人, 占首阶段 60.0%' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '本月已续费: 30 人, 占首阶段 30.0%' })).toBeInTheDocument();
    expect(screen.getByText('转化 80.0%')).toBeInTheDocument();
    expect(screen.getByText('转化 75.0%')).toBeInTheDocument();
    expect(screen.getByText('转化 50.0%')).toBeInTheDocument();
  });

  it('showConversion=false 时不画转化率标注', () => {
    render(<FunnelChart rows={[funnelRow({ students: 10, classedLast2: 5 })]} showConversion={false} />);
    expect(screen.queryByText(/转化 \\d/)).toBeNull();
  });

  it('全零数据不出现 Infinity 或 NaN', () => {
    render(<FunnelChart rows={[funnelRow({})]} />);
    expect(screen.queryByText(/Infinity|NaN/)).toBeNull();
  });

  it('多行先求和再算漏斗，关键指标卡不重复首阶段', () => {
    render(<FunnelChart rows={[
      funnelRow({ managerName: '甲', students: 60, classedLast1: 30, classedLast2: 40, renewed: 10 }),
      funnelRow({ managerName: '乙', students: 40, classedLast1: 10, classedLast2: 20, renewed: 5 }),
    ]} />);
    expect(screen.getByRole('img', { name: '学员总数: 100 人, 占首阶段 100.0%' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '本月已续费: 15 人, 占首阶段 15.0%' })).toBeInTheDocument();
    expect(screen.getAllByText('学员总数')).toHaveLength(1);
  });

  it('grouped 时按学管排序分组，空学管归到「未分配」', () => {
    render(<FunnelChart grouped rows={[
      funnelRow({ managerName: '甲', students: 10, classedLast2: 5 }),
      funnelRow({ managerName: '乙', students: 30, classedLast2: 20 }),
      funnelRow({ managerName: undefined, students: 5 }),
    ]} />);
    expect(screen.getByText('学管分组漏斗（仅显示有学员的学管）')).toBeInTheDocument();
    const names = screen.getAllByText(/^(甲|乙|未分配)$/).map(n => n.textContent);
    expect(names[0]).toBe('乙');
    expect(names[1]).toBe('甲');
    expect(names[2]).toBe('未分配');
  });

  it('非 grouped 时不渲染分组区', () => {
    render(<FunnelChart rows={[funnelRow({ managerName: '甲', students: 10 })]} />);
    expect(screen.queryByText(/学管分组漏斗/)).toBeNull();
  });
});

describe('StatusDonut', () => {
  it('总数为 0 时显示空态', () => {
    render(<StatusDonut rows={[{ status: 'renewed', count: 0 }]} />);
    expect(screen.getByText('暂无学生状态数据')).toBeInTheDocument();
  });

  it('按固定顺序绘制扇区并在图例里给出计数与占比', () => {
    render(<StatusDonut rows={[
      { status: 'renewed', count: 60 },
      { status: 'prepaid', count: 20 },
      { status: 'stopped', count: 20 },
    ]} />);
    expect(screen.getByRole('img', { name: '学生状态分布，共 100 人' })).toBeInTheDocument();
    const items = screen.getAllByRole('listitem').map(li => li.textContent);
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('已续费');
    expect(items[0]).toContain('60.0%');
    expect(items[1]).toContain('已预存');
    expect(items[2]).toContain('停课');
  });

  it('showLegend=false 时只留圆环', () => {
    render(<StatusDonut rows={[{ status: 'renewed', count: 3 }]} showLegend={false} />);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByRole('img', { name: '学生状态分布，共 3 人' })).toBeInTheDocument();
  });

  it('interactive 时点击图例项回调状态', () => {
    const onStatusClick = vi.fn();
    render(<StatusDonut rows={[{ status: 'renewed', count: 2 }, { status: 'stopped', count: 1 }]} interactive onStatusClick={onStatusClick} />);
    fireEvent.click(screen.getAllByRole('listitem')[1]);
    expect(onStatusClick).toHaveBeenCalledWith('stopped');
  });

  it('非 interactive 时点击不回调', () => {
    const onStatusClick = vi.fn();
    render(<StatusDonut rows={[{ status: 'renewed', count: 2 }]} onStatusClick={onStatusClick} />);
    const item = screen.getAllByRole('listitem')[0];
    fireEvent.mouseEnter(item);
    fireEvent.click(item);
    expect(onStatusClick).not.toHaveBeenCalled();
  });

  it('数据在空与有之间来回切换不会因 Hooks 顺序崩溃（回归）', () => {
    const { rerender } = render(<StatusDonut rows={[{ status: 'renewed', count: 0 }]} />);
    expect(screen.getByText('暂无学生状态数据')).toBeInTheDocument();
    rerender(<StatusDonut rows={[{ status: 'renewed', count: 5 }]} />);
    expect(screen.getByRole('img', { name: '学生状态分布，共 5 人' })).toBeInTheDocument();
    rerender(<StatusDonut rows={[{ status: 'renewed', count: 0 }]} />);
    expect(screen.getByText('暂无学生状态数据')).toBeInTheDocument();
  });

  it('三种尺寸的 viewBox 跟随配置', () => {
    const expectBox: Record<string, string> = { sm: '0 0 80 80', md: '0 0 120 120', lg: '0 0 160 160' };
    for (const size of ['sm', 'md', 'lg'] as const) {
      const { unmount } = render(<StatusDonut rows={[{ status: 'renewed', count: 4 }]} size={size} />);
      expect(screen.getByRole('img').getAttribute('viewBox')).toBe(expectBox[size]);
      unmount();
    }
  });
});
