import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import ConsumptionView from './ConsumptionView';
import type { OpsConsumption } from '../../lib/operations';

const DATA: OpsConsumption = {
  schoolYearStart: '2026-09',
  months: [
    { month: '2026-10', sessions: 50, scheduledHours: 110, actualHours: 100, unsettledHours: 10, execution: 83.3, avgSessionHours: 2, partial: false, basis: 'lesson', snapshotAt: null },
    { month: '2026-11', sessions: 40, scheduledHours: 80, actualHours: 80, unsettledHours: 0, execution: 100, avgSessionHours: 2, partial: false, basis: 'lesson', snapshotAt: null },
    { month: '2026-12', sessions: 3, scheduledHours: 0, actualHours: 6, unsettledHours: 0, execution: null, avgSessionHours: 2, partial: true, basis: 'bi', snapshotAt: '2026-12-08' },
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
  it('KPI 报的是累计课时、最近一月、执行率与库存还能撑几个月', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    // 累计口径是学年：每年 9 月 1 日起，不把上一学年混进来
    expect(screen.getByText('本学年累计课时')).toBeInTheDocument();
    expect(screen.getByText(/2026-09-01 起 · 3 个月（2026-10 ~ 2026-12）· 93 节/)).toBeInTheDocument();
    expect(screen.getAllByText('186 h').length).toBeGreaterThan(0);
    expect(screen.getByText('90.3%')).toBeInTheDocument();
    // 最近一月单独一张卡，12 月那几百小时就落在这里
    expect(screen.getByText('最近一月课时')).toBeInTheDocument();
    expect(screen.getAllByText('6 h').length).toBeGreaterThan(0);
    expect(screen.getByText('2026-12 · 3 节 · BI 已辅导 · 进行中')).toBeInTheDocument();
    expect(screen.getAllByText('180 h').length).toBeGreaterThan(0);
    // 库存卡里的可支撑月数复用月均口径：180 / 90 = 2
    expect(screen.getByText('2 个月')).toBeInTheDocument();
  });

  it('进行中的月份在轴上标出来，避免拿半截数据比环比', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    expect(screen.getByTitle(/12月·进行中/)).toBeInTheDocument();
    expect(screen.getByText(/最近完整月环比 -20\.0%/)).toBeInTheDocument();
  });

  it('环比挂在最近一月那张卡上，不挂在累计课时上', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    const latest = screen.getByText('最近一月课时').closest('div')!.parentElement!.parentElement as HTMLElement;
    expect(within(latest).getByText('比上一个完整月')).toBeInTheDocument();
    const cumulative = screen.getByText('本学年累计课时').closest('div')!.parentElement!.parentElement as HTMLElement;
    expect(within(cumulative).queryByText('比上一个完整月')).toBeNull();
  });

  it('库存卡把分段与科目并排展示', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    const stockCard = screen.getByText('课时库存').closest('div')!.parentElement!.parentElement as HTMLElement;
    expect(within(stockCard).getByText('剩余课时分段')).toBeInTheDocument();
    expect(within(stockCard).getByText('按科目剩余课时')).toBeInTheDocument();
    expect(within(stockCard).getByText(/80小时以上/)).toBeInTheDocument();
  });

  it('没有排课小时时执行率写「未接入」，不画一条 0% 的进度', () => {
    const noPlan: OpsConsumption = {
      ...DATA,
      total: { ...DATA.total, scheduledHours: 0, execution: null },
      byTeacherScope: 'month',
      byTeacherMonth: '2026-12',
    };
    renderWithProviders(<ConsumptionView data={noPlan} />);
    expect(screen.getByText('未接入')).toBeInTheDocument();
    expect(screen.getByText(/这批没有排课小时/)).toBeInTheDocument();
    expect(screen.queryByText('0%')).toBeNull();
    expect(screen.getByText(/按 2026-12 辅导明细统计/)).toBeInTheDocument();
  });
});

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

  it('有 BI 月份时在月度卡上说明这个月的数出自 BI', () => {
    renderWithProviders(<ConsumptionView data={DATA} />);
    expect(screen.getByText(/其中 2026-12 来自 BI 已辅导/)).toBeInTheDocument();
  });

  it('全部是 Excel 课次流水时不加 BI 说明', () => {
    const excelOnly: OpsConsumption = {
      ...DATA,
      months: DATA.months.map(item => ({ ...item, basis: 'lesson' as const, snapshotAt: null })),
    };
    renderWithProviders(<ConsumptionView data={excelOnly} />);
    expect(screen.queryByText(/来自 BI 已辅导/)).toBeNull();
  });

  it('不再摆「跨批次课时对照」：一个批次可能跨好几个月，整批合计和单月不可比', () => {
    renderWithProviders(<ConsumptionView data={DATA} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} />);
    expect(screen.queryByText('跨批次课时对照')).toBeNull();
    // 月度柱图仍然按月把已结算/未结算摊开
    expect(screen.getByText('月度课时消耗')).toBeInTheDocument();
    expect(screen.getByText(/12月·进行中/)).toBeInTheDocument();
  });
});
