import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ScheduleCapacityCard, { SCHEDULE_CAPACITY_COLUMNS } from './ScheduleCapacityCard';
import { downloadCsv } from '../../lib/exportCsv';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});

const CAPACITY = {
  rangeFrom: '2026-12-19',
  rangeTo: '2027-01-18',
  fetchedAt: '2026-12-19T02:10:30.000Z',
  rows: [
    { date: '2026-12-19', scheduledHours: 360, scheduledTeachers: 36, avgTeacherHours: 10 },
    { date: '2026-12-20', scheduledHours: 255.5, scheduledTeachers: 36, avgTeacherHours: 7.1 },
  ],
  totalHours: 2823,
  totalTeachers: 38,
  avgTeacherHours: 74,
};

describe('ScheduleCapacityCard', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
  });

  it('展示源表区间总计、逐日计划与口径边界说明', () => {
    render(<ScheduleCapacityCard capacity={CAPACITY} />);
    expect(screen.getByRole('heading', { name: '排课产能监控（已排课计划）' })).toBeTruthy();
    expect(screen.getByText(/不是实际授课\/课消/)).toBeTruthy();
    expect(screen.getByText(/越靠后的日期可能尚未排满/)).toBeTruthy();
    expect(screen.getByText(/区间合计沿用源表总计/)).toBeTruthy();
    expect(screen.getByText(/快照于 2026-12-19 02:10/)).toBeTruthy();
    expect(screen.getByText('已排课小时')).toBeTruthy();
    expect(screen.getByText('已排课教师')).toBeTruthy();
    expect(screen.getAllByText('师均小时').length).toBeGreaterThan(1);
    expect(screen.getAllByText('2,823h').length).toBeGreaterThan(0);
    expect(screen.getAllByText('38 位').length).toBeGreaterThan(0);
    expect(screen.getAllByText('74h').length).toBeGreaterThan(0);
    expect(screen.getByText(/2026-12-19 ~ 2027-01-18 · 源表区间汇总/)).toBeTruthy();
    const table = screen.getByText('逐日排课计划明细（2 天）').closest('details')!.querySelector('table')!;
    const first = within(table).getByText('2026-12-19').closest('tr')!;
    expect(within(first).getByText('360h')).toBeTruthy();
    expect(within(first).getByText('36 位')).toBeTruthy();
    expect(within(first).getByText('10h')).toBeTruthy();
    const second = within(table).getByText('2026-12-20').closest('tr')!;
    expect(within(second).getByText('255.5h')).toBeTruthy();
    expect(within(second).getByText('7.1h')).toBeTruthy();
  });

  it('空快照保留标题与口径说明，不显示图表或导出', () => {
    render(
      <ScheduleCapacityCard
        capacity={{
          rangeFrom: null,
          rangeTo: null,
          rows: [],
          totalHours: 0,
          totalTeachers: 0,
          avgTeacherHours: 0,
          fetchedAt: null,
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: '排课产能监控（已排课计划）' })).toBeTruthy();
    expect(screen.getByText(/暂无未来 30 天排课计划快照/)).toBeTruthy();
    expect(screen.getByText(/排课计划不是实际授课课时/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: '导出排课产能明细' })).toBeNull();
  });

  it('导出按钮按日期逐日导出排课计划', async () => {
    const user = userEvent.setup();
    render(<ScheduleCapacityCard capacity={CAPACITY} baseName="小榄中心-2026-12" />);
    expect(SCHEDULE_CAPACITY_COLUMNS.map((column) => column.label)).toEqual([
      '日期',
      '已排小时',
      '已排教师',
      '师均小时',
    ]);
    await user.click(screen.getByRole('button', { name: '导出排课产能明细' }));
    expect(downloadCsv).toHaveBeenCalledWith(
      '小榄中心-2026-12-排课产能-2026-12-19',
      SCHEDULE_CAPACITY_COLUMNS,
      CAPACITY.rows,
    );
  });
});
