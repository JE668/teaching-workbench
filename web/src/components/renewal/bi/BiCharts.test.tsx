import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CompareBars, Donut, Gauge, Heatmap, StackedColumns, TrendLines } from './BiCharts';

describe('BI 图表基元', () => {
  it('环形图在图例里给出绝对值与占比，中心显示主指标', () => {
    render(
      <Donut
        data={[
          { label: '已续费', value: 129, color: '#8b5cf6' },
          { label: '未续费', value: 103, color: '#cbd5e1' },
        ]}
        centerValue="55.6%"
        centerLabel="续生率"
      />,
    );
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
          {
            label: '数学',
            segments: [
              { label: '已续', value: 12, color: '#8b5cf6' },
              { label: '未续', value: 13, color: '#cbd5e1' },
            ],
          },
          {
            label: '英语',
            segments: [
              { label: '已续', value: 6, color: '#8b5cf6' },
              { label: '未续', value: 14, color: '#cbd5e1' },
            ],
          },
        ]}
        topLabels={['48%', '30%']}
      />,
    );
    expect(screen.getByText('48%')).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
    // 柱体本身保留可读的悬浮提示：科目 · 总数
    expect(screen.getByTitle('数学 · 25 人次')).toBeInTheDocument();
  });

  it('堆叠柱悬停时显示柱名、合计和各分段，移出后收起', () => {
    const view = render(
      <StackedColumns
        items={[
          {
            label: '12月',
            segments: [
              { label: '个性化课时', value: 634, color: '#0ea5e9' },
              { label: '其他', value: 66, color: '#8b5cf6' },
            ],
          },
          { label: '11月', segments: [{ label: '个性化课时', value: 300, color: '#0ea5e9' }] },
        ]}
        unit="小时"
      />,
    );
    expect(screen.queryByTestId('stacked-hover')).toBeNull();
    const bars = view.container.querySelectorAll('[title="12月 · 700 小时"]');
    fireEvent.mouseEnter(bars[0]);
    const tip = screen.getByTestId('stacked-hover');
    expect(tip.textContent).toContain('12月 · 合计 700 小时');
    expect(tip.textContent).toContain('个性化课时');
    expect(tip.textContent).toContain('634 小时');
    expect(tip.textContent).toContain('其他');
    expect(tip.textContent).toContain('66 小时');
    fireEvent.mouseEnter(view.container.querySelector('[title="11月 · 300 小时"]')!);
    expect(screen.getByTestId('stacked-hover').textContent).toContain('11月 · 合计 300 小时');
    fireEvent.mouseLeave(view.container.querySelector('[title="11月 · 300 小时"]')!);
    expect(screen.queryByTestId('stacked-hover')).toBeNull();
  });

  it('可点的柱子支持键盘 Enter / 空格打开明细', () => {
    const onPick = vi.fn();
    render(
      <StackedColumns
        items={[{ label: '数学', segments: [{ label: '已续', value: 12, color: '#8b5cf6' }] }]}
        onPick={onPick}
        unit="科次"
      />,
    );
    const bar = screen.getByRole('button', { name: '数学，12 科次' });
    fireEvent.keyDown(bar, { key: 'Enter' });
    fireEvent.keyDown(bar, { key: ' ' });
    expect(onPick).toHaveBeenNthCalledWith(1, '数学');
    expect(onPick).toHaveBeenNthCalledWith(2, '数学');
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
    expect(screen.getByText('76.10%')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('半圆仪表在无目标时显示破折号并保持灰环', () => {
    render(<Gauge value={null} label="目标达成率" caption="目标 0" />);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('目标 0')).toBeInTheDocument();
  });
});

describe('热力图', () => {
  const cells = [
    { row: '初三', col: '0-24 小时', base: 20, renewed: 13, rate: 65 },
    { row: '初三', col: '40 小时以上', base: 2, renewed: 0, rate: 0 },
    { row: '初二', col: '0-24 小时', base: 12, renewed: 6, rate: 50 },
    { row: '初二', col: '40 小时以上', base: 0, renewed: 0, rate: null },
  ];
  const rowTotals = [
    { row: '初三', base: 22, renewed: 13, rate: 59.1 },
    { row: '初二', base: 12, renewed: 6, rate: 50 },
  ];

  it('每格给比率与样本量，行尾给合计', () => {
    render(
      <Heatmap
        rows={['初三', '初二']}
        cols={['0-24 小时', '40 小时以上']}
        cells={cells}
        rowTotals={rowTotals}
        unit="科次"
      />,
    );
    expect(screen.getByText('65%')).toBeInTheDocument();
    expect(screen.getByText('20 科次')).toBeInTheDocument();
    expect(screen.getByText('59%')).toBeInTheDocument();
  });

  it('样本不足 minBase 的格子不涂色，只留虚线框', () => {
    render(<Heatmap rows={['初三']} cols={['0-24 小时', '40 小时以上']} cells={cells} minBase={5} unit="科次" />);
    const enough = screen.getByTitle('初三 · 0-24 小时：20 科次，命中 13 科次');
    const thin = screen.getByTitle('初三 · 40 小时以上：2 科次，命中 0 科次');
    expect(enough.getAttribute('style')).toContain('background-color');
    expect(thin.getAttribute('style')).toBeNull();
    expect(thin.className).toContain('border-dashed');
  });

  it('无样本的格子写「无样本」而不是 0%', () => {
    render(<Heatmap rows={['初二']} cols={['0-24 小时', '40 小时以上']} cells={cells} unit="科次" />);
    expect(screen.getByTitle('初二 · 40 小时以上：无样本')).toBeInTheDocument();
    expect(screen.getByText('无样本')).toBeInTheDocument();
  });

  it('可点的格子是 button 角色，键盘 Enter 也能打开明细', () => {
    const onPick = vi.fn();
    render(<Heatmap rows={['初三']} cols={['0-24 小时']} cells={cells} unit="科次" onPick={onPick} />);
    const cell = screen.getByRole('button', { name: /初三 · 0-24 小时，20 科次，续 13 科次/ });
    expect(cell.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(cell, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith('初三', '0-24 小时');
  });

  it('折线图默认沿用退费趋势的无障碍名与求和图例；可改成累计曲线的「最后一个点」与自定义名称', () => {
    const base = { labels: ['01', '02'], series: [{ key: '人数', color: '#8b5cf6', values: [1, 2] }] };
    const view = render(<TrendLines {...base} />);
    expect(screen.getByRole('img', { name: '退费月度趋势' })).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    view.unmount();
    render(
      <TrendLines
        {...base}
        ariaLabel="累计续生趋势"
        legendTotal="last"
        unit=" 人"
        overlay={{ key: '比率', color: '#f59e0b', values: [20, null], formatValue: (value) => value.toFixed(1) + '%' }}
      />,
    );
    expect(screen.getByRole('img', { name: '累计续生趋势' })).toBeInTheDocument();
    expect(screen.getByText('2 人')).toBeInTheDocument();
    // 副轴空值不画点，只在非空那天画出带标题的圆点
    const overlay = screen.getByTestId('rate-overlay');
    expect(overlay.querySelectorAll('circle')).toHaveLength(1);
    expect(overlay.querySelector('title')?.textContent).toBe('比率 · 01 · 20.0%');
  });

  it('折线图 legendTotal=none 时图例不显示数字', () => {
    const view = render(
      <TrendLines labels={['01']} series={[{ key: '人数', color: '#8b5cf6', values: [7] }]} legendTotal="none" />,
    );
    // 图例是图表下方的 div；左轴刻度里的 7 不是图例数字
    const legend = view.getByTestId('trend-legend');
    expect(legend?.textContent).toBe('人数');
    expect(screen.getByText('人数')).toBeInTheDocument();
    expect(view.container.querySelectorAll('circle')).toHaveLength(1);
  });

  it('折线图悬停月份显示所有系列和副轴的当月数值，移出后收起', () => {
    const view = render(
      <TrendLines
        labels={['01', '02']}
        series={[{ key: '累计续费人数', color: '#8b5cf6', values: [1, 2] }]}
        overlay={{
          key: '累计续生率',
          color: '#f59e0b',
          values: [20, null],
          formatValue: (value) => value.toFixed(1) + '%',
        }}
        unit=" 人"
        hoverLabel={(label) => '2026-11-' + label}
      />,
    );
    expect(screen.queryByTestId('trend-hover')).toBeNull();
    const bands = view.container.querySelectorAll('[data-testid="trend-hover-band"]');
    expect(bands).toHaveLength(2);
    fireEvent.mouseEnter(bands[0]);
    const tip = screen.getByTestId('trend-hover');
    expect(tip.textContent).toContain('2026-11-01');
    expect(tip.textContent).toContain('累计续费人数');
    expect(tip.textContent).toContain('1 人');
    expect(tip.textContent).toContain('累计续生率');
    expect(tip.textContent).toContain('20.0%');
    fireEvent.mouseEnter(bands[1]);
    expect(screen.getByTestId('trend-hover').textContent).toContain('2026-11-02');
    expect(screen.getByTestId('trend-hover').textContent).not.toContain('累计续生率');
    fireEvent.mouseLeave(screen.getByRole('img', { name: '退费月度趋势' }));
    expect(screen.queryByTestId('trend-hover')).toBeNull();
  });
});
