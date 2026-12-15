import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import PanoramaView from './PanoramaView';
import type { PanoramaOverview } from '../../lib/renewal';

function makeOverview(overrides: Partial<PanoramaOverview> = {}): PanoramaOverview {
  return {
    plan: {
      amount: 50000,
      students: 2,
      keci: 3,
      keshi: 18,
      byProduct: { oneToOne: 45000, oneToMany: 5000, classCourse: 0 },
      byManager: [
        { manager: '王学管', amount: 30000, students: 2 },
        { manager: '张学管', amount: 20000, students: 1 },
      ],
    },
    actual: {
      amount: 50000,
      contracts: 2,
      byPerson: [
        { person: '王学管', amount: 30000, contracts: 1 },
        { person: '李经理', amount: 20000, contracts: 1 },
      ],
    },
    achievement: 1,
    closeEvents: {
      total: 3,
      closes: 2,
      renewals: 1,
      rate: 0.5,
      byMonth: [{ month: '2026-10月', closes: 2, renewals: 1 }],
      byManager: [{ manager: '王学管', closes: 2, renewals: 1 }],
    },
    window: {
      activeStudents: 2,
      subjectRows: 4,
      buckets: [
        { label: '≤5h', count: 1 },
        { label: '6-10h', count: 0 },
        { label: '11-20h', count: 0 },
        { label: '21-40h', count: 1 },
        { label: '40h+', count: 0 },
      ],
    },
    consumption: {
      totalSessions: 3,
      totalScheduled: 10,
      totalActual: 5,
      totalUnsettled: 1,
      totalUnsettledHours: 4,
      executionRate: 0.75,
      hoursRate: 0.5,
      byMonth: [{ month: '2026-10', sessions: 3, scheduledHours: 10, actualHours: 5, unsettled: 1, unsettledHours: 4 }],
      topTeachers: [{ teacher: '甲', sessions: 2, actualHours: 5 }],
    },
    ...overrides,
  };
}

describe('PanoramaView', () => {
  it('渲染五张 KPI 卡与关键数字', () => {
    render(<PanoramaView overview={makeOverview()} />);
    expect(screen.getByText('计划目标')).toBeInTheDocument();
    // 计划目标与已签实际在 fixture 中相等（各一张 KPI 卡）
    expect(screen.getAllByText('¥50,000').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('目标达成率')).toBeInTheDocument();
    // KPI 值 + 对齐表行内达成率 都可能是 100%
    expect(screen.getAllByText('100%').length).toBeGreaterThanOrEqual(1);
    // 「续结比」同时出现在口径条与 KPI 标签
    expect(screen.getAllByText('续结比').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('待续费窗口')).toBeInTheDocument();
  });

  it('计划 vs 实际表按名字对齐并给出达成率', () => {
    render(<PanoramaView overview={makeOverview()} />);
    expect(screen.getByText('计划 vs 实际（按学管）')).toBeInTheDocument();
    expect(screen.getByText('王学管')).toBeInTheDocument();
    // 李经理 只有实际没有计划 → 达成率显示 —
    expect(screen.getByText('李经理')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
  });

  it('渲染续结比/课消趋势/窗口分布/Top教师四个模块', () => {
    render(<PanoramaView overview={makeOverview()} />);
    expect(screen.getByText('续结比（按月）')).toBeInTheDocument();
    expect(screen.getByText('课消趋势（按月）')).toBeInTheDocument();
    expect(screen.getByText('待续费窗口分布')).toBeInTheDocument();
    expect(screen.getByText('课消 Top 教师')).toBeInTheDocument();
    expect(screen.getByText('甲')).toBeInTheDocument();
  });

  it('按达成情况筛选对齐表，并带上各档人数', async () => {
    const user = userEvent.setup();
    render(<PanoramaView overview={makeOverview()} />);
    expect(screen.getByRole('button', { name: '已达成 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '无计划 1' })).toBeInTheDocument();
    // 张学管 有计划没实际 → 达成率 0；李经理 只有实际没计划 → 无计划
    expect(screen.getByRole('button', { name: '未达成 1' })).toBeInTheDocument();

    const table = () => within(screen.getByRole('table'));
    await user.click(screen.getByRole('button', { name: '已达成 1' }));
    expect(table().getByText('王学管')).toBeInTheDocument();
    expect(table().queryByText('李经理')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '无计划 1' }));
    expect(table().getByText('李经理')).toBeInTheDocument();
    expect(table().queryByText('王学管')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '未达成 1' }));
    expect(table().getByText('张学管')).toBeInTheDocument();
    expect(table().queryByText('王学管')).not.toBeInTheDocument();
  });

  it('全部为空时显示空状态', () => {
    render(<PanoramaView
      overview={makeOverview({
        plan: { amount: 0, students: 0, keci: 0, keshi: 0, byProduct: { oneToOne: 0, oneToMany: 0, classCourse: 0 }, byManager: [] },
        actual: { amount: 0, contracts: 0, byPerson: [] },
        achievement: null,
        closeEvents: { total: 0, closes: 0, renewals: 0, rate: null, byMonth: [], byManager: [] },
        window: { activeStudents: 0, subjectRows: 0, buckets: [] },
        consumption: { totalSessions: 0, totalScheduled: 0, totalActual: 0, totalUnsettled: 0, totalUnsettledHours: 0, executionRate: null, hoursRate: null, byMonth: [], topTeachers: [] },
      })}
    />);
    expect(screen.getByText('本批次没有全景数据')).toBeInTheDocument();
  });
});

it('达成率低于 1 时 KPI 显示对应百分比', () => {
  render(<PanoramaView overview={makeOverview({ achievement: 0.7, actual: { amount: 35000, contracts: 1, byPerson: [{ person: '王学管', amount: 35000, contracts: 1 }] } })} />);
  // 达成率 KPI 值 + 对齐表里可能同值，用 getAllByText
  expect(screen.getAllByText('70%').length).toBeGreaterThanOrEqual(1);
});
