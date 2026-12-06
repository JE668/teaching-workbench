import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CompareBars, Donut, Gauge, StackedColumns } from './BiCharts';

describe('BI 图表基元', () => {
  it('环形图在图例里给出绝对值与占比，中心显示主指标', () => {
    render(<Donut data={[{ label: '已续费', value: 129, color: '#8b5cf6' }, { label: '未续费', value: 103, color: '#cbd5e1' }]} centerValue="55.6%" centerLabel="续生率" />);
    expect(screen.getByText('55.6%')).toBeInTheDocument();
    expect(screen.getByText('129')).toBeInTheDocument();
    expect(screen.getByText('56%')).toBeInTheDocument();
    expect(screen.getByText('44%')).toBeInTheDocument();
  });

  it('环形图总数为 0 时不画弧，占比显示破折号', () => {
    render(<Donut data={[{ label: '已续费', value: 0, color: '#8b5cf6' }]} centerValue="—" centerLabel="续生率" />);
    // 中心值与图例占比都是破折号，两处都该出现
    expect(screen.getAllByText('—').length).toBe(2);
  });

  it('堆叠柱按柱顶标签补比率，柱高仍按总数缩放', () => {
    render(
      <StackedColumns
        items={[
          { label: '数学', segments: [{ label: '已续', value: 12, color: '#8b5cf6' }, { label: '未续', value: 13, color: '#cbd5e1' }] },
          { label: '英语', segments: [{ label: '已续', value: 6, color: '#8b5cf6' }, { label: '未续', value: 14, color: '#cbd5e1' }] },
        ]}
        topLabels={['48%', '30%']}
      />,
    );
    expect(screen.getByText('48%')).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
    // 柱体本身保留可读的悬浮提示：科目 · 总数
    expect(screen.getByTitle('数学 · 25 人次')).toBeInTheDocument();
  });

  it('对比条在缺一侧数据时给破折号而不是 0%', () => {
    render(
      <CompareBars
        rows={[
          { label: '已预存学生', value: 76.1, base: 155, color: '#0ea5e9' },
          { label: '未预存学生', value: null, base: 0, color: '#cbd5e1' },
        ]}
      />,
    );
    expect(screen.getByText('76.1%')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('半圆仪表在无目标时显示破折号并保持灰环', () => {
    render(<Gauge value={null} label="目标达成率" caption="目标 0" />);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('目标 0')).toBeInTheDocument();
  });
});
