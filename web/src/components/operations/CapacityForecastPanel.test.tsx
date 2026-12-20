import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CapacityForecastPanel from './CapacityForecastPanel';
import { fetchCapacityForecast, type CapacityForecast } from '../../lib/operations';

vi.mock('../../lib/operations', () => ({ fetchCapacityForecast: vi.fn() }));
const mockedFetch = vi.mocked(fetchCapacityForecast);
const fixture: CapacityForecast = {
  month: '2026-12', previousYearMonth: '2025-12', asOf: '2026-12-20', reportId: 210,
  taskAchievement: { newAmount: 200, renewAmount: 400, achievement: 600, refundAmount: 50, netAmount: 550, targetAmount: 600, completionPct: 100, targetSource: 'renewal_manager_target', refundExcluded: true },
  byDepartment: [{ key: '学习管理部', label: '学习管理部', amount: 400, refundAmount: 50, netAmount: 350, sharePct: 66.7, lastYearAmount: 300, yoyPct: 33.3, classification: 'roster' }],
  byGroup: [{ key: '数学组', label: '数学组', amount: 300, sharePct: 100, lastYearAmount: 150, yoyPct: 100, hours: 60, lastYearHours: 50, hoursYoyPct: 20 }],
  byCampus: [{ key: '校区甲', label: '校区甲', amount: 800, sharePct: 100, lastYearAmount: 400, yoyPct: 100, hours: 100, lastYearHours: 40, hoursYoyPct: 150, hoursAsOf: '2026-12-01~2026-12-16', lastYearHoursAsOf: null }],
  hoursForecast: { actualHours: 100, targetHours: 240, elapsedWorkingDays: 12, totalWorkingDays: 23, workingProgressPct: 52.2, projectedHours: 191.67, completionPct: 41.7, projectedCompletionPct: 79.9, gapHours: 140, projectedGapHours: -48.33, dataAsOf: '2026-12-16', progressAsOf: '2026-12-16', thisWeekStart: '2026-12-15', thisWeekPlanHours: 9, nextWeekPlanHours: 6, activePlanPairs: 2, newPlanPairs: 1 },
  notes: ['退费不冲减任务达成。'],
};
afterEach(() => { cleanup(); mockedFetch.mockReset(); });

describe('CapacityForecastPanel', () => {
  it('按批次月份展示任务达成、部门占比、科组校区同比和月度课时预测', async () => {
    mockedFetch.mockResolvedValueOnce(fixture);
    render(<CapacityForecastPanel month='2026-12' />);
    const panel = await screen.findByTestId('capacity-forecast-panel');
    expect(mockedFetch).toHaveBeenCalledWith('2026-12');
    expect(screen.getByText('¥600.00')).toBeTruthy();
    expect(screen.getByText(/退费 ¥50\.00 单列，不冲减达成/)).toBeTruthy();
    expect(within(screen.getByTestId('forecast-department-table')).getByText('66.7%')).toBeTruthy();
    expect(within(screen.getByTestId('forecast-group-table')).getByText('+20.0%')).toBeTruthy();
    expect(within(screen.getByTestId('forecast-campus-table')).getByText('+150.0%')).toBeTruthy();
    expect(within(panel).getByText('191.67h')).toBeTruthy();
    expect(within(panel).getByText(/12\/23/)).toBeTruthy();
    expect(within(panel).getByText(/退费不冲减任务达成/)).toBeTruthy();
  });
  it('任务目标未设置时显示待设置；加载失败可重试且不伪造完成率', async () => {
    mockedFetch.mockRejectedValueOnce(new Error('预测服务暂不可用'));
    render(<CapacityForecastPanel month='2026-12' />);
    expect(await screen.findByText('预测服务暂不可用')).toBeTruthy();
    mockedFetch.mockResolvedValueOnce({ ...fixture, taskAchievement: { ...fixture.taskAchievement, targetAmount: null, completionPct: null } });
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText(/学管任务目标待设置/)).toBeTruthy());
    expect(screen.queryByText(/达成率 —/)).toBeNull();
  });
});
