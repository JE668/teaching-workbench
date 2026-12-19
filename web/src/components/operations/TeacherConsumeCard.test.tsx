import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TeacherConsumeCard, { TEACHER_CONSUME_COLUMNS } from './TeacherConsumeCard';
import { downloadCsv } from '../../lib/exportCsv';
import type { OpsTeacherConsumeLive } from '../../lib/operations';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});

const DATA: OpsTeacherConsumeLive = {
  latestMonth: '2026-12',
  note: 'BI 个性化辅导科次明细 · 实际课消的学生课时；1对1 的学生课时等于教师实际授课时长，1对多未提供班额，不能折算教师课时。科目组按科目归并，不是教师组织架构。',
  months: [
    {
      month: '2026-12', hours: 13.5, oneOnOneHours: 5.5, oneToManyHours: 7, otherHours: 1,
      teachers: 2, students: 3, records: 6, fetchedAt: '2026-12-18T10:00:00.000Z',
      rows: [
        { teacher: '张老师', teacherNo: 'T1', groups: ['数学组', '文科组', '其他/未归类'], subjects: ['数学', '英语', '体育'], hours: 10.5, oneOnOneHours: 5.5, oneToManyHours: 4, otherHours: 1, students: 2 },
        { teacher: '李老师', teacherNo: 'T2', groups: ['理综组'], subjects: ['物理'], hours: 3, oneOnOneHours: 0, oneToManyHours: 3, otherHours: 0, students: 1 },
      ],
      byGroup: [
        { group: '数学组', hours: 5.5, oneOnOneHours: 5.5, oneToManyHours: 0, otherHours: 0, share: 40.7, teachers: 1 },
        { group: '理综组', hours: 3, oneOnOneHours: 0, oneToManyHours: 3, otherHours: 0, share: 22.2, teachers: 1 },
        { group: '文科组', hours: 4, oneOnOneHours: 0, oneToManyHours: 4, otherHours: 0, share: 29.6, teachers: 1 },
        { group: '其他/未归类', hours: 1, oneOnOneHours: 0, oneToManyHours: 0, otherHours: 1, share: 7.4, teachers: 1 },
      ],
    },
    {
      month: '2026-11', hours: 8, oneOnOneHours: 8, oneToManyHours: 0, otherHours: 0,
      teachers: 1, students: 2, records: 2, fetchedAt: '2026-12-12T00:00:00.000Z',
      rows: [
        { teacher: '陈老师', teacherNo: 'T9', groups: ['数学组'], subjects: ['数学'], hours: 8, oneOnOneHours: 8, oneToManyHours: 0, otherHours: 0, students: 2 },
      ],
      byGroup: [{ group: '数学组', hours: 8, oneOnOneHours: 8, oneToManyHours: 0, otherHours: 0, share: 100, teachers: 1 }],
    },
  ],
};

describe('TeacherConsumeCard', () => {
  beforeEach(() => { vi.mocked(downloadCsv).mockClear(); });

  it('默认展示最新月、四项口径 KPI、科目归组与教师明细', () => {
    render(<TeacherConsumeCard teacherConsume={DATA} />);
    expect(screen.getByRole('heading', { name: '教师课消课时（月度明细）' })).toBeTruthy();
    expect(screen.getByText(/1对多未提供班额，不能折算教师课时/)).toBeTruthy();
    expect(screen.getByText(/快照于 2026-12-18 10:00/)).toBeTruthy();
    expect(screen.getByLabelText('按月份查看教师课消')).toHaveProperty('value', '2026-12');
    expect(screen.getByText('学生课消课时合计')).toBeTruthy();
    expect(screen.getByText('13.5h')).toBeTruthy();
    expect(screen.getByText('2 位教师 · 3 名学生')).toBeTruthy();
    expect(screen.getByText('1对1 学生课时')).toBeTruthy();
    expect(screen.getAllByText('5.5h').length).toBeGreaterThan(0);
    expect(screen.getByText('1对多 学生课时')).toBeTruthy();
    expect(screen.getByText('7h')).toBeTruthy();
    expect(screen.getByText('其他产品学生课时')).toBeTruthy();
    expect(screen.getByText('5.5h · 40.7%')).toBeTruthy();
    expect(screen.getByText('1h · 7.4%')).toBeTruthy();
    expect(screen.getByText('教师课消明细（2 位）')).toBeTruthy();
    const table = screen.getByRole('table', { name: '教师课消明细' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    const zhang = rows[1];
    expect(within(zhang).getByText('张老师')).toBeTruthy();
    expect(within(zhang).getByText('T1')).toBeTruthy();
    expect(within(zhang).getByText('数学组、文科组、其他/未归类')).toBeTruthy();
    expect(within(zhang).getByText('10.5h')).toBeTruthy();
    expect(within(zhang).getByText('2 人')).toBeTruthy();
    expect(within(zhang).getByText('数学、英语、体育')).toBeTruthy();
    const li = rows[2];
    expect(within(li).getByText('李老师')).toBeTruthy();
    expect(within(li).getByText('T2')).toBeTruthy();
    expect(within(li).getAllByText('3h').length).toBeGreaterThan(0);
    expect(within(li).getByText('1 人')).toBeTruthy();
  });

  it('切换月份会更新 KPI、明细和快照时间', async () => {
    const user = userEvent.setup();
    render(<TeacherConsumeCard teacherConsume={DATA} />);
    await user.selectOptions(screen.getByLabelText('按月份查看教师课消'), '2026-11');
    expect(screen.getByLabelText('按月份查看教师课消')).toHaveProperty('value', '2026-11');
    expect(screen.getByText(/快照于 2026-12-12 00:00/)).toBeTruthy();
    expect(screen.getByText('教师课消明细（1 位）')).toBeTruthy();
    expect(screen.getAllByText('8h').length).toBeGreaterThan(0);
    expect(screen.getByText('1 位教师 · 2 名学生')).toBeTruthy();
    expect(screen.getByText('8h · 100.0%')).toBeTruthy();
    expect(screen.getByText('陈老师')).toBeTruthy();
    expect(screen.queryByText('张老师')).toBeNull();
  });

  it('导出当前月的教师明细并携带月份列', async () => {
    const user = userEvent.setup();
    render(<TeacherConsumeCard teacherConsume={DATA} baseName="小榄中心-2026-12" />);
    expect(TEACHER_CONSUME_COLUMNS.map(column => column.label)).toEqual([
      '月份', '教师', '工号', '归并科目组', '涉及科目', '学生课消课时', '其中1对1课时', '其中1对多学生课时', '其中其他产品学生课时', '覆盖学生数',
    ]);
    await user.click(screen.getByRole('button', { name: '导出教师课消明细' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('小榄中心-2026-12-教师课消-2026-12', TEACHER_CONSUME_COLUMNS, [
      { ...DATA.months[0].rows[0], month: '2026-12' },
      { ...DATA.months[0].rows[1], month: '2026-12' },
    ]);
    await user.selectOptions(screen.getByLabelText('按月份查看教师课消'), '2026-11');
    await user.click(screen.getByRole('button', { name: '导出教师课消明细' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('小榄中心-2026-12-教师课消-2026-11', TEACHER_CONSUME_COLUMNS, [
      { ...DATA.months[1].rows[0], month: '2026-11' },
    ]);
  });

  it('空快照保留标题与口径说明，不显示选择器、表格或导出', () => {
    render(<TeacherConsumeCard teacherConsume={{ months: [], latestMonth: null, note: DATA.note }} />);
    expect(screen.getByRole('heading', { name: '教师课消课时（月度明细）' })).toBeTruthy();
    expect(screen.getByText(/暂无教师课消明细快照/)).toBeTruthy();
    expect(screen.getByText(/1对多未提供班额，不能折算教师课时/)).toBeTruthy();
    expect(screen.queryByLabelText('按月份查看教师课消')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: '导出教师课消明细' })).toBeNull();
  });
});
