import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherCommissionCard, type TeacherCommissionBoard } from './TeacherCommissionCard';

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
vi.mock('../../../api/client', () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    delete: (...args: unknown[]) => del(...args),
  },
}));

function makeBoard(ratio = false): TeacherCommissionBoard {
  return {
    reportId: 7,
    month: '2026-12',
    since: 'sep',
    sinceMonth: '2026-09',
    rate: 2,
    totals: {
      eligibleRenewAmount: 1900,
      allocatedAmount: 1000,
      unassignedAmount: 900,
      commission: 20,
      students: 2,
      assignedStudents: 1,
      unassignedStudents: 1,
      nonPersonalAmount: 0,
    },
    rows: [
      {
        studentKey: 'grade\u001f学生甲',
        studentName: '学生甲',
        grade: '初三',
        manager: '学管甲',
        product: '一对一',
        hours: 20,
        subject: '数学',
        subjects: ['数学'],
        eligibleRenewAmount: 1000,
        unassigned: null,
        splitSource: ratio ? 'ratio' : 'default',
        nonPersonal: false,
        autumnTotalHours: 50,
        winterTotalHours: 20,
        allocations: [
          {
            teacherKey: 'A\u001fT1',
            teacherName: '老师A',
            teacherNo: 'T1',
            subjects: ['数学'],
            currentMonthHours: 10,
            cumulativeHours: 30,
            autumnHours: 20,
            winterHours: 10,
            autumnShare: 0.5,
            winterShare: 0.5,
            share: ratio ? 0.34 : 0.5,
            allocatedAmount: ratio ? 340 : 500,
            commission: ratio ? 6.8 : 10,
            isSubstitute: false,
          },
          {
            teacherKey: 'B\u001fT2',
            teacherName: '老师B',
            teacherNo: 'T2',
            subjects: ['数学'],
            currentMonthHours: 20,
            cumulativeHours: 40,
            autumnHours: 30,
            winterHours: 10,
            autumnShare: 0.5,
            winterShare: 0.5,
            share: ratio ? 0.66 : 0.5,
            allocatedAmount: ratio ? 660 : 500,
            commission: ratio ? 13.2 : 10,
            isSubstitute: false,
          },
        ],
      },
      {
        studentKey: 'grade\u001f学生丙',
        studentName: '学生丙',
        grade: '初三',
        manager: '学管甲',
        product: '一对一',
        hours: 0,
        subject: '',
        subjects: [],
        eligibleRenewAmount: 900,
        unassigned: { reason: 'no_current_teachers', message: '当月没有带正课时的个性化授课老师' },
        splitSource: 'default',
        nonPersonal: false,
        autumnTotalHours: 0,
        winterTotalHours: 0,
        allocations: [],
      },
    ],
    teachers: [
      {
        teacherKey: 'A\u001fT1',
        teacherName: '老师A',
        teacherNo: 'T1',
        students: 1,
        allocatedAmount: ratio ? 340 : 500,
        commission: ratio ? 6.8 : 10,
      },
      {
        teacherKey: 'B\u001fT2',
        teacherName: '老师B',
        teacherNo: 'T2',
        students: 1,
        allocatedAmount: ratio ? 660 : 500,
        commission: ratio ? 13.2 : 10,
      },
    ],
    note: '仅 BOSS 非电子个人续费合同。',
  };
}

describe('TeacherCommissionCard', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    del.mockReset();
  });

  it('默认均分、保留未分配，并可切换到 3 月累计', async () => {
    get.mockResolvedValue({ board: makeBoard() });
    render(<TeacherCommissionCard reportId={7} />);
    expect(await screen.findByText('教师续费提成')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/renewal/analytics/teacher-commission?reportId=7&since=sep');
    expect(screen.getAllByText('2026-09 起累计课时').length).toBe(1);
    expect(screen.getAllByText('500.00 元').length).toBeGreaterThan(0);
    expect(screen.getByText('当月没有带正课时的个性化授课老师')).toBeTruthy();
    expect(screen.getByText('10 / 30 h')).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '3 月起累计' }));
    await waitFor(() =>
      expect(get).toHaveBeenLastCalledWith('/renewal/analytics/teacher-commission?reportId=7&since=mar'),
    );
    await user.click(screen.getByLabelText('只看待人工核对'));
    expect(screen.queryByText('初三', { selector: 'div' })?.closest('tbody')).not.toBeNull();
    expect(screen.queryByText('10 / 30 h')).toBeNull();
  });

  it('弹窗按权重调整比例并保存，恢复均分会重新取数', async () => {
    get.mockResolvedValueOnce({ board: makeBoard() }).mockResolvedValue({ board: makeBoard(true) });
    post.mockResolvedValue({ board: makeBoard(true) });
    del.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<TeacherCommissionCard reportId={7} />);
    await screen.findByText('10 / 30 h');
    await user.click(screen.getByRole('button', { name: '调整比例' }));
    const a = screen.getByRole('spinbutton', { name: '老师A 权重' }) as HTMLInputElement;
    const b = screen.getByRole('spinbutton', { name: '老师B 权重' }) as HTMLInputElement;
    expect(a.value).toBe('50.00');
    expect(b.value).toBe('50.00');
    await user.clear(a);
    await user.type(a, '34');
    await user.clear(b);
    await user.type(b, '66');
    expect(screen.getByText(/权重合计 100/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '保存比例' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/renewal/analytics/teacher-commission/split', {
        reportId: 7,
        studentKey: 'grade\u001f学生甲',
        weights: [
          { teacherKey: 'A\u001fT1', weight: 34 },
          { teacherKey: 'B\u001fT2', weight: 66 },
        ],
        since: 'sep',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: '保存比例' })).toBeNull());
    expect(screen.getAllByText('340.00 元').length).toBeGreaterThan(0);
    expect(screen.getByText('修改比例')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '恢复均分' }));
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith(
        '/renewal/analytics/teacher-commission/split?reportId=7&studentKey=grade%1F%E5%AD%A6%E7%94%9F%E7%94%B2',
      ),
    );
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('非数字、负数或全零比例不提交', async () => {
    get.mockResolvedValue({ board: makeBoard() });
    const user = userEvent.setup();
    render(<TeacherCommissionCard reportId={7} />);
    await screen.findByText('10 / 30 h');
    await user.click(screen.getByRole('button', { name: '调整比例' }));
    const a = screen.getByRole('spinbutton', { name: '老师A 权重' });
    const b = screen.getByRole('spinbutton', { name: '老师B 权重' });
    await user.clear(a);
    await user.type(a, '-1');
    await user.clear(b);
    await user.type(b, '50');
    await user.click(screen.getByRole('button', { name: '保存比例' }));
    expect(await screen.findByText('每位老师的比例请填写不低于 0 的数字')).toBeTruthy();
    await user.clear(a);
    await user.type(a, '0');
    await user.clear(b);
    await user.type(b, '0');
    await user.click(screen.getByRole('button', { name: '保存比例' }));
    expect(await screen.findByText('比例合计必须大于 0')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});
