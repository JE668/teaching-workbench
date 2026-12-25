import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import DailyRenewalCard from './DailyRenewalCard';
import type { RateStudentRow } from '../../../lib/renewal';

function student(partial: Partial<RateStudentRow> & { studentName: string }): RateStudentRow {
  return {
    studentId: partial.studentName,
    managerName: '郑淼林',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 1,
    classLast2: 1,
    renewed: false,
    renewTime: null,
    sourceRow: 1,
    ...partial,
  };
}

const STUDENTS: RateStudentRow[] = [
  student({ studentName: '甲', renewed: true, renewTime: '2026-12-01 09:00:00', sourceRow: 1 }),
  student({ studentName: '乙', renewed: true, renewTime: '2026-12-03 18:00:00', sourceRow: 2 }),
  student({ studentName: '丙', sourceRow: 3 }),
  student({ studentName: '丁', managerName: '林碧桃', renewed: true, renewTime: '2026-12-01 10:00:00', sourceRow: 4 }),
  student({ studentName: '戊', managerName: '林碧桃', sourceRow: 5 }),
  student({ studentName: '己', renewed: true, renewTime: null, sourceRow: 6 }),
  student({ studentName: '庚', renewed: true, renewTime: '2026-11-30 23:00:00', sourceRow: 7 }),
];
const TODAY = new Date(2026, 11, 5, 12, 0, 0);

describe('DailyRenewalCard', () => {
  it('画出当月每天 × 学管，整月列含没日期的已续，点格子下钻当日续费学生', async () => {
    const onDrill = vi.fn();
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} onDrill={onDrill} />);
    const table = screen.getByTestId('daily-renewal-matrix');
    // 学管 + 12/01~12/05 五天 + 整月
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    expect(screen.getByText('当月逐日续生 · 学管 × 日')).toBeTruthy();
    expect(screen.getByText('5 / 7')).toBeTruthy();
    expect(screen.getByRole('button', { name: '郑淼林 2026-12-01 续费 1 人' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '全员 2026-12-01 续费 2 人' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '郑淼林 2026-12-01 续费 1 人' }));
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'students',
      title: '郑淼林 · 2026-12-01 续费学生',
      rows: [expect.objectContaining({ studentName: '甲' })],
    }));
    const cellSubtitle = onDrill.mock.calls[0][0].subtitle as string;
    expect(cellSubtitle).toContain('当日续费 1 人');
    expect(cellSubtitle).toContain('截至当日累计 1/5');
    await user.click(screen.getByRole('button', { name: '查看 郑淼林 当月已续学生' }));
    expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({
      title: '郑淼林 · 当月已续学生',
      rows: expect.arrayContaining([expect.objectContaining({ studentName: '庚' })]),
    }));
    expect(onDrill.mock.calls[onDrill.mock.calls.length - 1][0].rows).toHaveLength(4);
  });

  it('隐藏无续费的日期只留有人续费的那几天；没日期的已续可以单独点开', async () => {
    const onDrill = vi.fn();
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} onDrill={onDrill} />);
    await user.click(screen.getByRole('button', { name: '隐藏无续费的日期' }));
    const table = screen.getByTestId('daily-renewal-matrix');
    // 学管 + 12/01、12/03 两天 + 整月
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4);
    expect(screen.getByRole('button', { name: '显示全部日期' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '没有续费时间 1 人' }));
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      title: '已续但没有续费时间的学生',
      rows: [expect.objectContaining({ studentName: '己' })],
    }));
    await user.click(screen.getByRole('button', { name: '不在本月 1 人' }));
    expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({
      title: '续费时间不在本月的学生',
      rows: [expect.objectContaining({ studentName: '庚' })],
    }));
  });

  it('没有统计月份的批次给出说明而不是画空矩阵', () => {
    render(<DailyRenewalCard students={STUDENTS} month={null} today={TODAY} />);
    expect(screen.getByText(/没有统计月份/)).toBeTruthy();
    expect(screen.queryByTestId('daily-renewal-matrix')).toBeNull();
  });

  it('跟随学管筛选：基数、KPI、矩阵与下钻名单都只看这一位，合计行不再叫「全员」', async () => {
    const onDrill = vi.fn();
    const onClear = vi.fn();
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" onClearManagerFilter={onClear} onDrill={onDrill} />);
    const table = screen.getByTestId('daily-renewal-matrix');
    // 表头 + 郑淼林一行 + 合计行
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).queryByText('林碧桃')).toBeNull();
    expect(screen.getByTestId('daily-renewal-scope').textContent).toContain('当前名册基数 5 人');
    expect(screen.getByText('4 / 5')).toBeTruthy();
    // 11-30 的庚是郑淼林的，仍进整月；合计行不叫「全员」，也不会和学管行的按钮同名
    expect(screen.getByRole('button', { name: '合计 2026-12-01 续费 1 人' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '合计 2026-12-03 续费 1 人' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '合计 2026-12-01 续费 1 人' }));
    expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'students',
      rows: [expect.objectContaining({ studentName: '甲' })],
    }));
    await user.click(screen.getByRole('button', { name: '郑淼林 整月已续 4 人' }));
    expect(onDrill.mock.calls[onDrill.mock.calls.length - 1][0].rows).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: '看全部学管' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('筛选的学管在名册里没有学生时不画空表，给说明和返回全部入口', async () => {
    const onClear = vi.fn();
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="查无此人" onClearManagerFilter={onClear} />);
    expect(screen.getByText(/在当前续生名册里没有学生/)).toBeTruthy();
    expect(screen.queryByTestId('daily-renewal-matrix')).toBeNull();
    await user.click(screen.getByRole('button', { name: '看全部学管' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});