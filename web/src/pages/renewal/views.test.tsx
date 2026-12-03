import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import RiskView from './RiskView';
import FunnelView from './FunnelView';
import type { RiskStudentRow, FunnelRow } from '../../lib/renewal';

function riskRow(over: Partial<RiskStudentRow> = {}): RiskStudentRow {
  return {
    studentKey: 'K1',
    sourceRow: 2,
    managerName: '王五',
    studentId: 'S001',
    studentName: '陈一',
    grade: '初二',
    enrollDays: 210,
    coef: 1.1,
    type: '续费',
    courseProduct: '一对一',
    classLast1: 0,
    classLast2: 4,
    ...over,
  };
}

function funnelRow(over: Partial<FunnelRow> = {}): FunnelRow {
  return { managerName: '王五', students: 10, classedLast1: 6, classedLast2: 8, renewed: 4, ...over } as FunnelRow;
}

describe('RiskView', () => {
  it('无风险学生时给出「下个月回填」的空态而不是空表', () => {
    render(<RiskView rows={[]} />);
    expect(screen.getByText('0 人')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('有风险学生时逐行列出学管、学生、编号、年级、报读天数、系数与课消', () => {
    render(<RiskView rows={[riskRow(), riskRow({ studentKey: 'K2', studentId: 'S002', studentName: '林二', managerName: null })]} />);
    expect(screen.getByText('2 人')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(screen.getByText('陈一')).toBeInTheDocument();
    expect(screen.getByText('S001')).toBeInTheDocument();
    expect(screen.getByText('林二')).toBeInTheDocument();
    // 学管为空时占位符兜底，不出现 undefined
    expect(screen.queryByText('undefined')).toBeNull();
  });
});

describe('FunnelView', () => {
  it('两侧都没有数据时只出空态', () => {
    render(<FunnelView rows={[]} statusRows={[]} />);
    expect(screen.queryByText('整体续生漏斗')).toBeNull();
  });

  it('有数据时渲染漏斗与状态分布', () => {
    render(<FunnelView rows={[funnelRow()]} statusRows={[{ status: 'renewed', count: 4 }, { status: 'stopped', count: 6 }]} />);
    expect(screen.getByText('整体续生漏斗')).toBeInTheDocument();
    expect(screen.getByText('学生色块状态分布')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '学生状态分布，共 10 人' })).toBeInTheDocument();
  });

  it('只有漏斗没有状态行时不渲染状态分布标题', () => {
    render(<FunnelView rows={[funnelRow()]} statusRows={[]} />);
    expect(screen.getByText('整体续生漏斗')).toBeInTheDocument();
    expect(screen.queryByText('学生色块状态分布')).toBeNull();
  });
});
