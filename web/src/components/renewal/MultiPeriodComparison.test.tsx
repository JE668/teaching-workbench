import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import MultiPeriodComparison from './MultiPeriodComparison';

type Snapshot = Parameters<typeof MultiPeriodComparison>[0]['snapshots'][number];

function snap(over: Partial<Snapshot> & { reportId: number; statMonth: string }): Snapshot {
  return {
    centerName: '小榄龙山学习中心',
    uploadedAt: '2026-12-01T00:00:00.000Z',
    teacherCount: 38,
    overview: {
      baseCount: 342,
      prepaidCount: 241,
      renewedCount: 113,
      prepaidRate: null,
      renewRate: null,
      incentiveGap: 0,
    },
    ...over,
  };
}

describe('MultiPeriodComparison', () => {
  it('按统计月份升序排列，并把当前批次标出来', () => {
    render(<MultiPeriodComparison currentReportId={2} snapshots={[
      snap({ reportId: 3, statMonth: '2026-12' }),
      snap({ reportId: 1, statMonth: '2026-10' }),
      snap({ reportId: 2, statMonth: '2026-11' }),
    ]} />);
    expect(screen.getByText('3 个统计月份')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0].textContent).toContain('2026-10');
    expect(rows[1].textContent).toContain('2026-11');
    expect(rows[2].textContent).toContain('2026-12');
    expect(within(rows[1]).getByText('当前')).toBeInTheDocument();
    expect(within(rows[0]).queryByText('当前')).toBeNull();
  });

  it('预存率与续费率缺省时按分子分母现算，不显示 0%', () => {
    render(<MultiPeriodComparison currentReportId={1} snapshots={[snap({ reportId: 1, statMonth: '2026-11' })]} />);
    const row = screen.getAllByRole('row')[1];
    // 241/342 = 70.5%，113/241 = 46.9%
    expect(within(row).getByText('70.5%')).toBeInTheDocument();
    expect(within(row).getByText('46.9%')).toBeInTheDocument();
    expect(within(row).getByText('342')).toBeInTheDocument();
    expect(within(row).getByText('241')).toBeInTheDocument();
    expect(within(row).getByText('113')).toBeInTheDocument();
  });

  it('后续月份给出环比差值：上升绿色带 +，下降红色带 -', () => {
    render(<MultiPeriodComparison currentReportId={2} snapshots={[
      snap({ reportId: 1, statMonth: '2026-10', overview: { baseCount: 100, prepaidCount: 50, renewedCount: 10, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
      snap({ reportId: 2, statMonth: '2026-11', overview: { baseCount: 100, prepaidCount: 80, renewedCount: 40, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
    ]} />);
    const rows = screen.getAllByRole('row').slice(1);
    // 上行没有上一期，两列环比都是 —
    expect(within(rows[0]).getAllByText('—')).toHaveLength(2);
    // 预存率 50% -> 80% = +30.0；续费率 20% -> 50% = +30.0
    expect(within(rows[1]).getAllByText('+30.0%')).toHaveLength(2);
  });

  it('基数相同时环比下降显示负号', () => {
    render(<MultiPeriodComparison currentReportId={2} snapshots={[
      snap({ reportId: 1, statMonth: '2026-10', overview: { baseCount: 100, prepaidCount: 90, renewedCount: 90, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
      snap({ reportId: 2, statMonth: '2026-11', overview: { baseCount: 100, prepaidCount: 60, renewedCount: 30, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
    ]} />);
    const row = screen.getAllByRole('row').slice(1)[1];
    expect(within(row).getByText('-30.0%')).toBeInTheDocument();
    // 续费率按「已续科 / 预存」算：90/90 -> 30/60，是 -50.0% 不是按本期分母算的 -33.3%
    expect(within(row).getByText('-50.0%')).toBeInTheDocument();
  });

  it('底部环比说明只选中当前月份与前一期，并给出涨跌箭头', () => {
    render(<MultiPeriodComparison currentReportId={2} snapshots={[
      snap({ reportId: 1, statMonth: '2026-10', overview: { baseCount: 100, prepaidCount: 40, renewedCount: 10, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
      snap({ reportId: 2, statMonth: '2026-11', overview: { baseCount: 100, prepaidCount: 70, renewedCount: 35, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
    ]} />);
    // 说明条是按文本节点拆开渲染的，整段取父节点文本
    const note = screen.getByText(/环比 2026-10/).closest('p') as HTMLElement;
    const text = note.textContent?.replace(/\s+/g, '') ?? '';
    expect(text).toContain('预存率30.0%');
    expect(text).toContain('续费率25.0%');
    expect(text).toContain('↑');
  });

  it('只有一个月份时不显示环比说明', () => {
    render(<MultiPeriodComparison currentReportId={1} snapshots={[snap({ reportId: 1, statMonth: '2026-11' })]} />);
    expect(screen.queryByText(/环比 2026/)).toBeNull();
  });

  it('currentReportId 不在列表里时不标当前、也不出环比说明', () => {
    render(<MultiPeriodComparison currentReportId={99} snapshots={[
      snap({ reportId: 1, statMonth: '2026-10' }),
      snap({ reportId: 2, statMonth: '2026-11' }),
    ]} />);
    expect(screen.queryByText('当前')).toBeNull();
    expect(screen.queryByText(/环比 2026/)).toBeNull();
  });

  it('率值颜色按 80/60 分档', () => {
    render(<MultiPeriodComparison currentReportId={3} snapshots={[
      snap({ reportId: 1, statMonth: '2026-09', overview: { baseCount: 100, prepaidCount: 90, renewedCount: 90, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
      snap({ reportId: 2, statMonth: '2026-10', overview: { baseCount: 100, prepaidCount: 70, renewedCount: 40, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
      snap({ reportId: 3, statMonth: '2026-11', overview: { baseCount: 100, prepaidCount: 50, renewedCount: 10, prepaidRate: null, renewRate: null, incentiveGap: 0 } }),
    ]} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('90.0%').className).toContain('emerald');
    expect(within(rows[1]).getByText('70.0%').className).toContain('amber');
    expect(within(rows[2]).getByText('50.0%').className).toContain('rose');
  });
});
