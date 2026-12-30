import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TeacherIncomeBoard from './TeacherIncomeBoard';
import type { OpsTeacherIncomeRow } from '../../lib/operations';

const get = vi.fn();
const put = vi.fn();
const remove = vi.fn();
vi.mock('../../api/client', () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    put: (...args: unknown[]) => put(...args),
    delete: (...args: unknown[]) => remove(...args),
  },
}));
const row = (
  teacherName: string,
  group: '数学组' | '文科组' | '未归类' | '归属待确认',
  groupSource: 'subject_detail' | 'department' | 'unclassified' | 'ambiguous',
  total: number,
) => ({
  teacherId: teacherName,
  teacherNo: 'T-' + teacherName,
  teacherName,
  group,
  groupSource,
  workType: '',
  lineName: '个性化',
  stationName: '',
  department: group === '文科组' ? '初中英语产品部' : '',
  campus: '测试学习中心',
  oneOnOne: total,
  oneToManyExam: 0,
  oneToManyQuality: 0,
  smallClassExam: 0,
  smallClassQuality: 0,
  eliteClass: 0,
  total,
});
const MONTH = {
  month: '2026-12',
  months: ['2026-12'],
  date: null,
  dates: ['2026-12-02', '2026-12-01'],
  total: 350,
  teacherCount: 4,
  rows: [
    row('英语李老师', '文科组', 'department', 200),
    row('数学张老师', '数学组', 'subject_detail', 100),
    row('待归类王老师', '未归类', 'unclassified', 50),
    row('冲突赵老师', '归属待确认', 'ambiguous', 0),
  ],
  byGroup: [
    { group: '数学组', total: 100, share: 28.57, teachers: 1, oneOnOne: 100, oneToMany: 0, smallClass: 0, other: 0 },
    { group: '文科组', total: 200, share: 57.14, teachers: 1, oneOnOne: 200, oneToMany: 0, smallClass: 0, other: 0 },
    { group: '归属待确认', total: 0, share: 0, teachers: 1, oneOnOne: 0, oneToMany: 0, smallClass: 0, other: 0 },
    { group: '未归类', total: 50, share: 14.29, teachers: 1, oneOnOne: 50, oneToMany: 0, smallClass: 0, other: 0 },
  ],
  scopeNote: '教师营收范围不等于财务小计。',
  fetchedAt: '2026-12-18T09:00:00.000Z',
};
const DAY1 = {
  ...MONTH,
  date: '2026-12-01',
  total: 270,
  teacherCount: 2,
  rows: [row('英语李老师', '文科组', 'department', 200), row('数学张老师', '数学组', 'subject_detail', 70)],
  byGroup: [MONTH.byGroup[0], MONTH.byGroup[1]],
};
const DAY2 = {
  ...MONTH,
  date: '2026-12-02',
  total: 30,
  teacherCount: 2,
  rows: [row('数学张老师', '数学组', 'subject_detail', 30), row('待归类王老师', '未归类', 'unclassified', 0)],
  byGroup: [
    { ...MONTH.byGroup[0], total: 30, share: 100 },
    { ...MONTH.byGroup[3], total: 0, share: 0 },
  ],
};

describe('TeacherIncomeBoard', () => {
  beforeEach(() => {
    get.mockReset();
    put.mockReset();
    remove.mockReset();
  });
  it('月汇总显示老师、科组、归属依据，按科组筛选并保留总计和分类合计', async () => {
    get.mockResolvedValue({ overview: MONTH });
    const user = userEvent.setup();
    render(<TeacherIncomeBoard month="2026-12" />);
    expect(await screen.findByText('2026-12 教师营收')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/operations/teacher-income?month=2026-12');
    expect(document.body.textContent).not.toMatch(/教师收入|教师营业收入|老师收入|计薪口径/);
    expect(screen.getByText(/不是教师个人薪资/)).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('教师营收范围不等于财务小计');
    const table = screen.getByRole('table', { name: '教师营收明细' });
    expect(within(table).getByRole('columnheader', { name: '营收合计' })).toBeTruthy();
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    expect(within(table).getByText('教师归属明细')).toBeTruthy();
    expect(within(table).getByText('按部门名称归类')).toBeTruthy();
    const liRow = within(table).getByText('英语李老师').closest('tr')!;
    expect(within(liRow).getAllByText('¥200.00')).toHaveLength(2); // 1对1 与合计
    const groups = screen.getByTestId('teacher-group-table');
    expect(within(groups).getAllByRole('row')[1].textContent).toContain('数学组¥100.00¥0.00¥0.00¥100.00');
    expect(groups.querySelector('tfoot')!.textContent).toContain('¥350.00');
    await user.click(screen.getByRole('button', { name: /文科组/ }));
    expect(screen.getByRole('button', { name: /文科组/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('英语李老师')).toBeTruthy();
    expect(within(table).queryByText('数学张老师')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^全部科组/ }));
    expect(within(table).getAllByRole('row')).toHaveLength(5);
  });
  it('切按日默认看最新有营收的一天，可换日期；日期请求和月汇总分开', async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve({ overview: url.includes('date=') ? (url.includes('2026-12-02') ? DAY2 : DAY1) : MONTH }),
    );
    const user = userEvent.setup();
    render(<TeacherIncomeBoard month="2026-12" />);
    await screen.findByText('2026-12 教师营收');
    await user.click(screen.getByRole('button', { name: '按日' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/teacher-income?month=2026-12&date=2026-12-02'));
    expect(await screen.findByText('2026-12-02 教师营收')).toBeTruthy();
    const picker = screen.getByRole('combobox', { name: '选择教师营收日期' });
    expect(picker).toHaveValue('2026-12-02');
    await user.selectOptions(picker, '2026-12-01');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/teacher-income?month=2026-12&date=2026-12-01'));
    expect(await screen.findByText('2026-12-01 教师营收')).toBeTruthy();
    const table = screen.getByRole('table', { name: '教师营收明细' });
    expect(within(within(table).getByText('数学张老师').closest('tr')!).getAllByText('¥70.00')).toHaveLength(2);
    expect(within(table).queryByText('待归类王老师')).toBeNull();
    await user.click(screen.getByRole('button', { name: '月汇总' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/operations/teacher-income?month=2026-12'));
  });
  it('没有逐日记录时按日模式明确说明，不请求不存在的数据', async () => {
    get.mockResolvedValue({ overview: { ...MONTH, dates: [] } });
    const user = userEvent.setup();
    render(<TeacherIncomeBoard month="2026-12" />);
    await screen.findByText('2026-12 教师营收');
    expect(screen.queryByRole('combobox', { name: '选择教师营收日期' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '按日' }));
    expect(screen.getByText('这个月还没有逐日的教师营收记录。')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('教师报表未同步时显示原因，重试后恢复', async () => {
    get.mockRejectedValueOnce(new Error('尚未同步教师营收')).mockResolvedValueOnce({ overview: MONTH });
    const user = userEvent.setup();
    render(<TeacherIncomeBoard month="2026-12" />);
    expect((await screen.findByRole('alert')).textContent).toContain('尚未同步教师营收');
    await user.click(screen.getByRole('button', { name: '重新读取' }));
    expect(await screen.findByText('2026-12 教师营收')).toBeTruthy();
  });
  it('按业务部门筛选老师，展示个性化与班课营收，并可保存人工部门/科组属性', async () => {
    get.mockResolvedValue({
      overview: {
        ...MONTH,
        rows: MONTH.rows.map((row, index): OpsTeacherIncomeRow =>
          index === 0
            ? {
                ...row,
                businessDepartment: '个性化教学部',
                businessDepartmentSource: 'line',
                personalizedRevenue: 160,
                classRevenue: 40,
                otherRevenue: 0,
              }
            : index === 1
              ? {
                  ...row,
                  businessDepartment: '班课教学部',
                  businessDepartmentSource: 'manual',
                  personalizedRevenue: 0,
                  classRevenue: 100,
                  otherRevenue: 0,
                }
              : {
                  ...row,
                  businessDepartment: '其他',
                  businessDepartmentSource: 'line',
                  personalizedRevenue: 50,
                  classRevenue: 0,
                  otherRevenue: 0,
                },
        ),
      },
    });
    put.mockResolvedValue({
      assignment: {
        teacherId: '英语李老师',
        department: '班课教学部',
        subjectGroup: '物理组',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    });
    const user = userEvent.setup();
    render(<TeacherIncomeBoard month="2026-12" />);
    await screen.findByText('2026-12 教师营收');
    const business = screen.getByTestId('teacher-business-table');
    expect(within(business).getAllByRole('row')).toHaveLength(4);
    expect(within(business).getByText('个性化教学部').closest('tr')!.textContent).toContain(
      '¥160.00¥40.00¥0.00¥200.001 位',
    );
    expect(within(business).getByText('班课教学部').closest('tr')!.textContent).toContain(
      '¥0.00¥100.00¥0.00¥100.001 位',
    );
    await user.click(screen.getByRole('button', { name: '按业务部门' }));
    const departmentCards = screen.getByLabelText('按业务部门筛选老师');
    await user.click(within(departmentCards).getByRole('button', { name: /个性化教学部/ }));
    const table = screen.getByRole('table', { name: '教师营收明细' });
    expect(within(table).getByText('英语李老师')).toBeTruthy();
    expect(within(table).queryByText('数学张老师')).toBeNull();
    await user.click(within(table).getByRole('button', { name: '设置老师属性 英语李老师' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '业务部门' }), '班课教学部');
    await user.selectOptions(screen.getByRole('combobox', { name: '所属科组' }), '物理组');
    await user.click(screen.getByRole('button', { name: '保存属性' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/operations/teacher-income/attributes/' + encodeURIComponent('英语李老师'), {
        department: '班课教学部',
        subjectGroup: '物理组',
      }),
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });
});
