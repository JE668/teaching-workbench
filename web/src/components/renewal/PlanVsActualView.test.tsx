import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PlanVsActualView from './PlanVsActualView';
import type { PlanVsActualOverview } from '../../lib/renewal';

function makeOverview(overrides: Partial<PlanVsActualOverview> = {}): PlanVsActualOverview {
  return {
    reportId: 1,
    rows: [
      {
        manager: '郑淼林', planAmount: 1011380, planStudents: 42, planKeci: 42, planHours: 3580.33,
        actualAmount: 1019180, actualContracts: 46, gap: 7800, rate: 100.77,
      },
      {
        manager: '林碧桃', planAmount: 643090, planStudents: 25, planKeci: 25, planHours: 2206.43,
        actualAmount: 643590, actualContracts: 26, gap: 500, rate: 100.08,
      },
    ],
    totals: {
      planAmount: 1654470, planStudents: 67, planKeci: 67, planHours: 5786.76,
      actualAmount: 1662770, actualContracts: 72, gap: 8300, rate: 100.5,
    },
    unclaimedPlanAmount: 0,
    unplannedActualAmount: 0,
    ...overrides,
  };
}

describe('计划 vs 实际', () => {
  it('四个 KPI 分别展示计划、实际、差额、达成率', () => {
    render(<PlanVsActualView overview={makeOverview()} />);
    expect(screen.getAllByText('计划金额').length).toBeGreaterThan(0);
    expect(screen.getAllByText('实际签约').length).toBeGreaterThan(0);
    expect(screen.getAllByText('差额').length).toBeGreaterThan(0);
    expect(screen.getAllByText('达成率').length).toBeGreaterThan(0);
  });

  it('按学管列出计划/实际/差额，差额带正负号', () => {
    render(<PlanVsActualView overview={makeOverview()} />);
    expect(screen.getByText('郑淼林')).toBeInTheDocument();
    expect(screen.getByText('+¥7,800')).toBeInTheDocument();
    expect(screen.getByText('+¥500')).toBeInTheDocument();
  });

  it('按学管对比可导出，按钮标人数', () => {
    render(<PlanVsActualView overview={makeOverview()} />);
    expect(screen.getByRole('button', { name: /导出 2 人/ })).toBeEnabled();
  });

  it('计划为 0 的学管达成率显示破折号而不是 0%', () => {
    const ov = makeOverview({
      rows: [{
        manager: '林家琪', planAmount: 0, planStudents: 0, planKeci: 0, planHours: 0,
        actualAmount: 5000, actualContracts: 1, gap: 5000, rate: null,
      }],
      totals: { planAmount: 0, planStudents: 0, planKeci: 0, planHours: 0, actualAmount: 5000, actualContracts: 1, gap: 5000, rate: null },
      unplannedActualAmount: 5000,
    });
    render(<PlanVsActualView overview={ov} />);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
  });

  it('未认领与未分配差额单列说明，不摊回学管', () => {
    const ov = makeOverview({ unclaimedPlanAmount: 16460, unplannedActualAmount: 5000 });
    render(<PlanVsActualView overview={ov} />);
    expect(screen.getByText(/已分配但未签：¥16,460/)).toBeInTheDocument();
    expect(screen.getByText(/已签约但未分配：¥5,000/)).toBeInTheDocument();
  });

  it('没有任何分配与业绩行时给出空态', () => {
    render(<PlanVsActualView overview={makeOverview({ rows: [] })} />);
    expect(screen.getByText('本批次没有可对比的分配与业绩数据')).toBeInTheDocument();
  });
});
