import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import ConsumptionView from './ConsumptionView';
import type { OpsConsumption, OpsLive } from '../../lib/operations';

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

const LIVE: OpsLive = {
  targets: [
    { month: '2025-12', actualHours: 1000, targetHours: 2000, finishPercent: 0.5 },
    { month: '2026-11', actualHours: 2673.5, targetHours: 2406, finishPercent: 1.1112 },
    { month: '2026-12', actualHours: 1274.68, targetHours: 2509, finishPercent: 0.508 },
  ],
  daily: [
    { date: '2026-12-01', hours: 5.5, amount: 1466.92, students: 3, teachers: 3 },
    { date: '2026-12-05', hours: 2020.68, amount: 256019.81, students: 768, teachers: 63 },
  ],
  dailyMonth: '2026-12',
  dailyFetchedAt: '2026-12-18T02:00:00.000Z',
  targetFetchedAt: '2026-12-18T02:00:00.000Z',
};

describe('ConsumptionView BI 经营实时快照', () => {
  it('默认展示批次月目标达成，并把去年的实际/目标作同比基期', () => {
    renderWithProviders(<ConsumptionView data={DATA} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} live={LIVE} />);
    expect(screen.getByText('月度消费目标达成')).toBeInTheDocument();
    expect(screen.getByText(/全中心汇总.*快照于 2026-12-18 02:00/)).toBeInTheDocument();
    expect(screen.getByLabelText('消费目标月份')).toHaveValue('2026-12');
    expect(screen.getAllByText('1,274.7 h').length).toBeGreaterThan(0);
    expect(screen.getByText('2,509 h')).toBeInTheDocument();
    expect(screen.getAllByText('50.8%').length).toBeGreaterThan(0);
    expect(screen.getByRole('progressbar', { name: '消费目标达成进度' })).toHaveAttribute('aria-valuenow', '50.8');
    expect(screen.getByText(/去年同月实际 1,000 h，目标 2,000 h；实际同比 \+27\.5%/)).toBeInTheDocument();
  });

  it('切换月份重算达成率与同比，缺基期时直说不补数', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ConsumptionView data={DATA} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} live={LIVE} />);
    await user.selectOptions(screen.getByLabelText('消费目标月份'), '2026-11');
    expect(screen.getAllByText('2,673.5 h').length).toBeGreaterThan(0);
    expect(screen.getAllByText('111.1%').length).toBeGreaterThan(0);
    expect(screen.getByText(/库里暂无去年同月快照/)).toBeInTheDocument();
  });

  it('教师逐日卡只展示有数据日期，给出合计、峰值和明细', () => {
    renderWithProviders(<ConsumptionView data={DATA} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} live={LIVE} />);
    expect(screen.getByText('教师逐日课时（校区合计）')).toBeInTheDocument();
    expect(screen.getByText(/只画源表返回的有数据日期.*快照于 2026-12-18 02:00/)).toBeInTheDocument();
    expect(screen.getByText('2,026.2 h')).toBeInTheDocument();
    expect(screen.getByText('¥257,486.73')).toBeInTheDocument();
    expect(screen.getAllByText('2,020.7 h').length).toBeGreaterThan(0);
    expect(screen.getByText('2026-12-05 · 768 名学生 · 63 位老师')).toBeInTheDocument();
    expect(screen.getByTitle('12/05 · 2,020.7 小时')).toBeInTheDocument();
    expect(screen.getByText('逐日明细（2 天）')).toBeInTheDocument();
    expect(screen.getAllByText('2026-12-05').length).toBeGreaterThan(0);
    expect(screen.queryByText('2026-12-08')).toBeNull();
  });

  it('有目标月报但所选月没有逐日行时给空态，不造 0 课时', () => {
    renderWithProviders(<ConsumptionView data={DATA} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} live={{ ...LIVE, daily: [] }} />);
    expect(screen.getByText(/所选月暂无日课消快照；缺失不按 0 补/)).toBeInTheDocument();
    expect(screen.getByText('教师逐日课时（校区合计）')).toBeInTheDocument();
    expect(screen.queryByText(/逐日明细/)).toBeNull();
  });

  it('仅当下发教师课消快照时渲染月度明细卡', () => {
    const teacherConsume = {
      latestMonth: '2026-12',
      note: '学生课消口径；1对多不折算教师课时。',
      months: [{
        month: '2026-12', hours: 10, oneOnOneHours: 8, oneToManyHours: 2, otherHours: 0, teachers: 1, students: 2, records: 2, fetchedAt: '2026-12-18T02:00:00.000Z',
        rows: [{ teacher: '张晋铭', teacherNo: 'X120141', groups: ['数学组' as const], subjects: ['数学'], hours: 10, oneOnOneHours: 8, oneToManyHours: 2, otherHours: 0, students: 2 }],
        byGroup: [{ group: '数学组' as const, hours: 10, oneOnOneHours: 8, oneToManyHours: 2, otherHours: 0, share: 100, teachers: 1 }],
      }],
    };
    const { unmount } = renderWithProviders(<ConsumptionView data={DATA} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} live={{ ...LIVE, teacherConsume }} />);
    expect(screen.getByRole('heading', { name: '教师课消课时（月度明细）' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: '教师课消明细' })).toBeInTheDocument();
    unmount();
    renderWithProviders(<ConsumptionView data={DATA} meta={{ centerName: '小榄龙山学习中心', statMonth: '2026-12' }} live={LIVE} />);
    expect(screen.queryByRole('heading', { name: '教师课消课时（月度明细）' })).toBeNull();
  });
});
