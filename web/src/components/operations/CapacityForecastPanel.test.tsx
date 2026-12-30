import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CapacityForecastPanel from './CapacityForecastPanel';
import { downloadCsv } from '../../lib/exportCsv';
import { fetchCapacityForecast, type CapacityForecast } from '../../lib/operations';

vi.mock('../../lib/operations', () => ({ fetchCapacityForecast: vi.fn() }));
vi.mock('../../lib/exportCsv', async () => {
  const actual = await vi.importActual<typeof import('../../lib/exportCsv')>('../../lib/exportCsv');
  return { ...actual, downloadCsv: vi.fn() };
});
const mockedFetch = vi.mocked(fetchCapacityForecast);
const fixture: CapacityForecast = {
  month: '2026-12',
  previousYearMonth: '2025-12',
  asOf: '2026-12-20',
  reportId: 210,
  taskAchievement: {
    newAmount: 200,
    renewAmount: 400,
    achievement: 600,
    refundAmount: 50,
    netAmount: 550,
    targetAmount: 600,
    completionPct: 100,
    targetSource: 'renewal_manager_target',
    refundExcluded: true,
  },
  byDepartment: [
    {
      key: '学习管理部',
      label: '学习管理部',
      amount: 400,
      refundAmount: 50,
      netAmount: 350,
      sharePct: 66.7,
      lastYearAmount: 300,
      yoyPct: 33.3,
      classification: 'roster',
    },
  ],
  byGroup: [
    {
      key: '数学组',
      label: '数学组',
      amount: 300,
      sharePct: 100,
      lastYearAmount: 150,
      yoyPct: 100,
      hours: 60,
      lastYearHours: 50,
      hoursYoyPct: 20,
    },
  ],
  byCampus: [
    {
      key: '校区甲',
      label: '校区甲',
      amount: 800,
      sharePct: 100,
      lastYearAmount: 400,
      yoyPct: 100,
      hours: 100,
      lastYearHours: 40,
      hoursYoyPct: 150,
      hoursAsOf: '2026-12-01~2026-12-16',
      lastYearHoursAsOf: null,
    },
  ],
  hoursForecast: {
    actualHours: 100,
    targetHours: 240,
    elapsedWorkingDays: 12,
    totalWorkingDays: 23,
    workingProgressPct: 52.2,
    projectedHours: 191.67,
    completionPct: 41.7,
    projectedCompletionPct: 79.9,
    gapHours: 140,
    projectedGapHours: -48.33,
    dataAsOf: '2026-12-16',
    progressAsOf: '2026-12-16',
    thisWeekStart: '2026-12-15',
    thisWeekPlanHours: 9,
    nextWeekPlanHours: 6,
    activePlanPairs: 2,
    newPlanPairs: 1,
  },
  notes: ['退费不冲减任务达成。'],
};
afterEach(() => {
  cleanup();
  mockedFetch.mockReset();
  vi.mocked(downloadCsv).mockClear();
});

describe('CapacityForecastPanel', () => {
  it('按批次月份展示任务达成、部门占比、科组校区同比和月度课时预测', async () => {
    mockedFetch.mockResolvedValueOnce(fixture);
    render(<CapacityForecastPanel month="2026-12" />);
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
  it('展示当前周逐日考勤与扣费节奏：未来排课不计已完成，预测独立于月报基线', async () => {
    const attendance: NonNullable<CapacityForecast['attendance']> = {
      month: '2026-12',
      snapshotDate: '2026-12-22',
      fetchedAt: '2026-12-22T01:00:00.000Z',
      asOf: '2026-12-22',
      rows: 8,
      scheduledRows: 3,
      scheduledHours: 6.5,
      attendedRows: 1,
      attendedHours: 2.5,
      unchargedAttendedRows: 1,
      unchargedAttendedHours: 1,
      chargedRows: 1,
      chargedHours: 1.5,
      missingDurationRows: 0,
      datesWithChargedHours: 1,
      week: {
        weekStart: '2026-12-21',
        weekEnd: '2026-12-27',
        scheduledHours: 6.5,
        scheduledToDateHours: 2.5,
        attendedHours: 2.5,
        chargedHours: 1.5,
        chargedRows: 1,
        attendanceConfirmPct: 100,
        chargedOverScheduledPct: 60,
        priorWeekChargedHours: 12,
        days: [
          {
            date: '2026-12-21',
            weekday: '周一',
            scheduledRows: 0,
            scheduledHours: 0,
            attendedRows: 0,
            attendedHours: 0,
            chargedRows: 0,
            chargedHours: 0,
          },
          {
            date: '2026-12-22',
            weekday: '周二',
            scheduledRows: 1,
            scheduledHours: 2.5,
            attendedRows: 1,
            attendedHours: 2.5,
            chargedRows: 1,
            chargedHours: 1.5,
          },
          {
            date: '2026-12-23',
            weekday: '周三',
            scheduledRows: 2,
            scheduledHours: 4,
            attendedRows: 0,
            attendedHours: 0,
            chargedRows: 0,
            chargedHours: 0,
          },
        ],
      },
      forecast: {
        status: 'ok',
        windowFrom: '2026-12-16',
        windowTo: '2026-12-22',
        observedDays: 7,
        windowChargedHours: 12,
        dailyAverageHours: 1.71,
        cumulativeChargedHours: 14,
        remainingDays: 9,
        projectedMonthHours: 31.1,
        targetHours: 30,
        projectedCompletionPct: 103.67,
        projectedGapHours: 1.1,
        upcomingScheduledHours: 4,
      },
      pending: [
        {
          id: 1,
          courseId: 'C-1',
          courseDate: '2026-12-20',
          courseTime: '09:00 - 11:00',
          durationHours: 2,
          studentId: 'S1',
          studentName: '张三',
          subject: '数学',
          teacherName: '王老师',
          managerName: '李学管',
          attendStatus: '按时考勤',
          teacherAttendAt: '2026-12-20 10:00:00',
          managerAuditAt: '2026-12-20 10:10:00',
          paidAt: null,
          state: 'pending_charge',
        },
        {
          id: 2,
          courseId: 'C-2',
          courseDate: '2026-12-21',
          courseTime: '10:00 - 12:00',
          durationHours: 2,
          studentId: 'S2',
          studentName: '李四',
          subject: '英语',
          teacherName: '赵老师',
          managerName: '李学管',
          attendStatus: '待确认',
          teacherAttendAt: '2026-12-21 12:05:00',
          managerAuditAt: null,
          paidAt: null,
          state: 'pending_manager_confirm',
        },
        {
          id: 3,
          courseId: 'C-3',
          courseDate: '2026-12-22',
          courseTime: '14:00 - 16:00',
          durationHours: 2,
          studentId: 'S3',
          studentName: '王五',
          subject: '物理',
          teacherName: '钱老师',
          managerName: '周学管',
          attendStatus: '未考勤未逾期',
          teacherAttendAt: null,
          managerAuditAt: null,
          paidAt: null,
          state: 'pending_attendance',
        },
      ],
      notes: ['逐日小时按课程时间段推导，财务月累计仍以月报为准。'],
    };
    mockedFetch.mockResolvedValueOnce({ ...fixture, attendance });
    render(<CapacityForecastPanel month="2026-12" />);
    const card = await screen.findByTestId('personal-attendance-card');
    expect(within(card).getByText('当前周个性化课消节奏')).toBeTruthy();
    expect(within(card).getByText(/数据截至 2026-12-22/)).toBeTruthy();
    expect(within(card).getByText(/本周已排 6.5h，截至基准日已到 2.5h；扣费 \/ 已到排课 60.0%/)).toBeTruthy();
    expect(within(card).getByText(/日均 1.71h × 剩余 9 个日历日 \+ 已累计 14h/)).toBeTruthy();
    expect(within(card).getByText('31.1h')).toBeTruthy();
    const table = within(card).getByTestId('attendance-week-table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(5);
    expect(rows[2].textContent).toContain('12-22');
    expect(rows[2].textContent).toContain('2.5h · 1 节');
    expect(rows[2].textContent).toContain('1.5h · 1 节');
    expect(rows[3].textContent).toContain('未到');
    expect(rows[3].textContent).toContain('4h · 2 节');
    expect(rows[4].textContent).toContain('本周合计6.5h2.5h1.5h');
    const pendingList = within(card).getByTestId('attendance-pending-list');
    expect(within(pendingList).getByText('待扣费 1')).toBeTruthy();
    expect(within(pendingList).getByText('待学管确认 1')).toBeTruthy();
    expect(within(pendingList).getByText('待老师考勤 1')).toBeTruthy();
    const pendingRows = within(within(pendingList).getByTestId('attendance-pending-table')).getAllByRole('row');
    expect(pendingRows).toHaveLength(4);
    expect(pendingRows[1].textContent).toContain('12-20');
    expect(pendingRows[1].textContent).toContain('张三');
    expect(pendingRows[1].textContent).toContain('已确认待扣费');
    expect(pendingRows[2].textContent).toContain('李四');
    expect(pendingRows[2].textContent).toContain('待学管确认');
    expect(pendingRows[3].textContent).toContain('王五');
    expect(pendingRows[3].textContent).toContain('待老师考勤');
    expect(within(pendingList).getByText(/当天还没到开始时间的排课不会提前催办/)).toBeTruthy();
    expect(within(pendingList).getByText(/待老师考勤不等于已逾期/)).toBeTruthy();
    expect(screen.queryByText(/当前周逐日个性化考勤尚未入库/)).toBeNull();

    // 待处理课次按状态与关键词筛选；导出只包含当前可见行。
    await userEvent.click(within(pendingList).getByRole('button', { name: '待扣费 1' }));
    expect(within(pendingList).getByText('显示 1 / 3 节 · 合计 2h')).toBeTruthy();
    expect(within(within(pendingList).getByTestId('attendance-pending-table')).getAllByRole('row')).toHaveLength(2);
    expect(within(pendingList).getByText('张三')).toBeTruthy();
    expect(within(pendingList).queryByText('李四')).toBeNull();

    const search = within(pendingList).getByRole('searchbox', { name: '搜索待处理课次' });
    await userEvent.type(search, '周学管');
    expect(within(pendingList).getByTestId('attendance-pending-filter-empty')).toBeTruthy();
    expect(within(pendingList).queryByTestId('attendance-pending-table')).toBeNull();
    await userEvent.click(within(pendingList).getByRole('button', { name: '清空筛选' }));
    expect(within(pendingList).getByRole('button', { name: '全部 3' }).getAttribute('aria-pressed')).toBe('true');
    expect((search as HTMLInputElement).value).toBe('');
    expect(within(within(pendingList).getByTestId('attendance-pending-table')).getAllByRole('row')).toHaveLength(4);

    await userEvent.type(search, '周学管');
    expect(within(pendingList).getByText('王五')).toBeTruthy();
    expect(within(pendingList).queryByText('张三')).toBeNull();
    await userEvent.click(within(pendingList).getByRole('button', { name: '导出当前 1 节' }));
    expect(downloadCsv).toHaveBeenCalledWith('个性化待处理课次-2026-12-22-筛选结果', expect.any(Array), [
      expect.objectContaining({ id: 3, studentName: '王五' }),
    ]);

    await userEvent.click(within(pendingList).getByRole('button', { name: '清空筛选' }));
    await userEvent.click(within(pendingList).getByRole('button', { name: '导出当前 3 节' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '个性化待处理课次-2026-12-22',
      expect.any(Array),
      expect.arrayContaining([
        expect.objectContaining({ studentName: '张三' }),
        expect.objectContaining({ studentName: '王五' }),
      ]),
    );
  });

  it('任务目标未设置时显示待设置；加载失败可重试且不伪造完成率', async () => {
    mockedFetch.mockRejectedValueOnce(new Error('预测服务暂不可用'));
    render(<CapacityForecastPanel month="2026-12" />);
    expect(await screen.findByText('预测服务暂不可用')).toBeTruthy();
    mockedFetch.mockResolvedValueOnce({
      ...fixture,
      taskAchievement: { ...fixture.taskAchievement, targetAmount: null, completionPct: null },
    });
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText(/学管任务目标待设置/)).toBeTruthy());
    expect(screen.queryByText(/达成率 —/)).toBeNull();
  });
});
