import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import ConsumptionView from './ConsumptionView';
import type { OpsConsumption, OperationsTrend } from '../../lib/operations';

const DATA: OpsConsumption = {
  months: [
    { month: '2026-10', sessions: 50, scheduledHours: 110, actualHours: 100, unsettledHours: 10, execution: 83.3, avgSessionHours: 2, partial: false },
    { month: '2026-11', sessions: 40, scheduledHours: 80, actualHours: 80, unsettledHours: 0, execution: 100, avgSessionHours: 2, partial: false },
    { month: '2026-12', sessions: 3, scheduledHours: 6, actualHours: 6, unsettledHours: 0, execution: 100, avgSessionHours: 2, partial: true },
  ],
  total: { sessions: 93, scheduledHours: 196, actualHours: 186, unsettledHours: 10, settledHours: 186, execution: 90.3, avgSessionHours: 2, students: 2, hoursPerStudent: 93, lastMonthActual: 80, prevMonthActual: 100, prevMonthSessions: 50, mom: -20, momReliable: true },
  byTeacher: [
    { teacher: '张晋铭', sessions: 93, scheduledHours: 196, actualHours: 186, unsettledHours: 10, execution: 90.3, students: 2, hoursPerStudent: 93, share: 100 },
  ],
  inventory: {
    remainingHours: 180,
    students: 2,
    avgPerStudent: 90,
    monthsCover: 2,
    segments: [
      { segment: '24-40小时', hours: 90, students: 1 },
      { segment: '80小时以上', hours: 90, students: 1 },
    ],
  },
  bySubjectHours: [
    { subject: '数学', hours: 90, students: 1 },
    { subject: '英语', hours: 90, students: 1 },
  ],
};

describe('ConsumptionView', () => {
  it('四个 KPI 报的是累计课时、执行率与库存还能撑几个月', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    expect(screen.getByText('累计课时')).toBeInTheDocument();
    expect(screen.getAllByText('186 h').length).toBeGreaterThan(0);
    expect(screen.getByText('90.3%')).toBeInTheDocument();
    expect(screen.getAllByText('180 h').length).toBeGreaterThan(0);
    // 库存卡里的可支撑月数复用月均口径：180 / 90 = 2
    expect(screen.getByText('2 个月')).toBeInTheDocument();
  });

  it('进行中的月份在轴上标出来，避免拿半截数据比环比', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    expect(screen.getByTitle(/12月·进行中/)).toBeInTheDocument();
    expect(screen.getByText(/最近完整月环比 -20\.0%/)).toBeInTheDocument();
  });

  it('库存卡把分段与科目并排展示', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    const stockCard = screen.getByText('课时库存').closest('div')!.parentElement!.parentElement as HTMLElement;
    expect(within(stockCard).getByText('剩余课时分段')).toBeInTheDocument();
    expect(within(stockCard).getByText('按科目剩余课时')).toBeInTheDocument();
    expect(within(stockCard).getByText(/80小时以上/)).toBeInTheDocument();
  });
});

const TREND: OperationsTrend = {
  note: '同一统计月有多份批次时只取最新一份',
  points: [
    { reportId: 1, month: '2026-09', centerName: '小榄龙山学习中心', sessions: 100, actualHours: 200, unsettledHours: 0, execution: 100, remainingHours: 400, revenue: 100000, contracts: 5, students: 4, revenueSource: 'excel' },
    { reportId: 2, month: '2026-10', centerName: '小榄龙山学习中心', sessions: 90, actualHours: 180, unsettledHours: 0, execution: 100, remainingHours: 380, revenue: 120000, contracts: 6, students: 5, revenueSource: 'live' },
    { reportId: 3, month: '2026-11', centerName: '小榄龙山学习中心', sessions: 80, actualHours: 160, unsettledHours: 0, execution: 100, remainingHours: 360, revenue: 140000, contracts: 7, students: 6, revenueSource: 'live' },
  ],
};

describe('ConsumptionView 升级项', () => {
  it('上月样本太小时不给环比数字，只说明样本量', () => {
    const thin: OpsConsumption = {
      ...DATA,
      total: { ...DATA.total, mom: null, momReliable: false, prevMonthSessions: 3, prevMonthActual: 6 },
    };
    renderWithProviders(<ConsumptionView data={thin} />);
    expect(screen.getByText(/上月只有 3 节课，样本太小，环比不作数/)).toBeInTheDocument();
    expect(screen.queryByText(/最近完整月环比/)).toBeNull();
  });

  it('传入多期趋势时多一张跨批次对照卡，并把库存摆出来', () => {
    renderWithProviders(<ConsumptionView data={DATA} trend={TREND} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} />);
    expect(screen.getByText('跨批次课时对照')).toBeInTheDocument();
    expect(screen.getByText(/同一统计月有多份批次时只取最新一份/)).toBeInTheDocument();
    expect(screen.getByText(/剩 360 h/)).toBeInTheDocument();
  });

  it('只有一期数据时不摆对照卡，避免一张废话图', () => {
    renderWithProviders(<ConsumptionView data={DATA} trend={{ note: '', points: [TREND.points[0]] }} />);
    expect(screen.queryByText('跨批次课时对照')).toBeNull();
  });
});
