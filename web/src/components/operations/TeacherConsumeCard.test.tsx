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
  note: 'BI 个性化辅导科次明细 · 仅统计 1对1 与 1对多，其他产品（含班课）不计入。1对1 的学生课时等于教师实际授课时长，1对多未提供班额，不能折算教师课时。科目组按科目归并，不是教师组织架构。',
  months: [
    {
      month: '2026-12',
      hours: 13.5,
      oneOnOneHours: 6.5,
      oneToManyHours: 7,
      otherHours: 0,
      teachers: 2,
      students: 3,
      records: 5,
      fetchedAt: '2026-12-18T10:00:00.000Z',
      rows: [
        {
          teacher: '张老师',
          teacherNo: 'T1',
          groups: ['数学组', '文科组'],
          subjects: ['数学', '英语'],
          hours: 9.5,
          oneOnOneHours: 5.5,
          oneToManyHours: 4,
          otherHours: 0,
          students: 2,
        },
        {
          teacher: '李老师',
          teacherNo: 'T2',
          groups: ['理综组'],
          subjects: ['物理', '化学'],
          hours: 4,
          oneOnOneHours: 1,
          oneToManyHours: 3,
          otherHours: 0,
          students: 1,
        },
      ],
      byGroup: [
        { group: '数学组', hours: 5.5, oneOnOneHours: 5.5, oneToManyHours: 0, otherHours: 0, share: 40.7, teachers: 1 },
        { group: '理综组', hours: 4, oneOnOneHours: 1, oneToManyHours: 3, otherHours: 0, share: 29.6, teachers: 1 },
        { group: '文科组', hours: 4, oneOnOneHours: 0, oneToManyHours: 4, otherHours: 0, share: 29.6, teachers: 1 },
      ],
    },
    {
      month: '2026-11',
      hours: 8,
      oneOnOneHours: 8,
      oneToManyHours: 0,
      otherHours: 0,
      teachers: 1,
      students: 2,
      records: 2,
      fetchedAt: '2026-12-12T00:00:00.000Z',
      rows: [
        {
          teacher: '陈老师',
          teacherNo: 'T9',
          groups: ['数学组'],
          subjects: ['数学'],
          hours: 8,
          oneOnOneHours: 8,
          oneToManyHours: 0,
          otherHours: 0,
          students: 2,
        },
      ],
      byGroup: [
        { group: '数学组', hours: 8, oneOnOneHours: 8, oneToManyHours: 0, otherHours: 0, share: 100, teachers: 1 },
      ],
    },
  ],
};

describe('TeacherConsumeCard', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
  });

  it('默认展示最新月、个性化口径 KPI、科目归组与教师明细，不再显示其他产品', () => {
    render(<TeacherConsumeCard teacherConsume={DATA} />);
    expect(screen.getByRole('heading', { name: '教师课消课时（月度明细）' })).toBeTruthy();
    expect(screen.getByText(/1对多未提供班额，不能折算教师课时/)).toBeTruthy();
    expect(screen.getByText(/快照于 2026-12-18 10:00/)).toBeTruthy();
    expect(screen.getByLabelText('按月份查看教师课消')).toHaveProperty('value', '2026-12');
    expect(screen.getByText('学生课消课时合计')).toBeTruthy();
    expect(screen.getByText('13.5h')).toBeTruthy();
    expect(screen.getByText('2 位教师 · 3 名学生')).toBeTruthy();
    expect(screen.getByText('1对1 学生课时')).toBeTruthy();
    expect(screen.getAllByText('6.5h').length).toBeGreaterThan(0);
    expect(screen.getByText('1对多 学生课时')).toBeTruthy();
    expect(screen.getByText('7h')).toBeTruthy();
    expect(screen.queryByText('其他产品学生课时')).toBeNull();
    expect(screen.getByText(/仅统计 1对1 与 1对多/)).toBeTruthy();
    expect(screen.getByText('5.5h · 40.7%')).toBeTruthy();
    expect(screen.queryByText(/7\.4%/)).toBeNull();
    expect(screen.getByText('教师课消明细（2 位）')).toBeTruthy();
    const table = screen.getByRole('table', { name: '教师课消明细' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    const zhang = rows[1];
    expect(within(zhang).getByText('张老师')).toBeTruthy();
    expect(within(zhang).getByText('T1')).toBeTruthy();
    expect(within(zhang).getByText('数学组、文科组')).toBeTruthy();
    expect(within(zhang).getByText('9.5h')).toBeTruthy();
    expect(within(zhang).getByText('2 人')).toBeTruthy();
    expect(within(zhang).getByText('数学、英语')).toBeTruthy();
    const li = rows[2];
    expect(within(li).getByText('李老师')).toBeTruthy();
    expect(within(li).getByText('T2')).toBeTruthy();
    expect(within(li).getAllByText('4h').length).toBeGreaterThan(0);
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
    expect(TEACHER_CONSUME_COLUMNS.map((column) => column.label)).toEqual([
      '月份',
      '教师',
      '工号',
      '归并科目组',
      '涉及科目',
      '学生课消课时',
      '其中1对1课时',
      '其中1对多学生课时',
      '覆盖学生数',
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

  it('支持按教师/科目筛选，并可点击表头切换排序方向', async () => {
    const user = userEvent.setup();
    render(<TeacherConsumeCard teacherConsume={DATA} />);
    const getTable = () => screen.getByRole('table', { name: '教师课消明细' });
    await user.type(screen.getByLabelText('筛选教师课消明细'), '物理');
    expect(within(getTable()).getAllByRole('row')).toHaveLength(2);
    expect(within(getTable()).getByText('李老师')).toBeTruthy();
    expect(within(getTable()).queryByText('张老师')).toBeNull();
    expect(screen.getByText(/筛出 1 \/ 2 位/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(within(getTable()).getAllByRole('row')).toHaveLength(3);
    const hoursHead = within(getTable()).getByRole('columnheader', { name: /学生课消/ });
    await user.click(within(hoursHead).getByRole('button'));
    expect(hoursHead.getAttribute('aria-sort')).toBe('descending');
    expect(within(getTable()).getAllByRole('row')[1]).toHaveTextContent('张老师');
    await user.click(within(hoursHead).getByRole('button'));
    expect(hoursHead.getAttribute('aria-sort')).toBe('ascending');
    expect(within(getTable()).getAllByRole('row')[1]).toHaveTextContent('李老师');
    await user.type(screen.getByLabelText('筛选教师课消明细'), '不存在的老师');
    expect(within(getTable()).getByText('没有符合筛选条件的教师')).toBeTruthy();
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
