import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import InsightBoard from './InsightBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

const insights = {
  risk: {
    summary: { pendingStudents: 2, highHours: 1, hours: 55, highHoursAmount: 40, stopped: 1, depositCovered: 1 },
    byManager: [{ manager: '郑淼林', pending: 2, highHours: 1, hours: 55 }],
    bySubject: [{ subject: '数学', pendingCourses: 1, hours: 40 }],
    students: [
      { studentId: 'stu-1', studentName: '钟嘉濠', manager: '林家琪', grade: '高三', hours: 40, pendingCourses: 1, subjects: ['数学'], teachers: ['张晋铭'], classLast1: 1, classLast2: 1, stopped: false, depositPaid: false, priority: 'high' },
      { studentId: 'stu-2', studentName: '杨雨涵', manager: '林碧桃', grade: '高一', hours: 15, pendingCourses: 1, subjects: ['英语'], teachers: ['谢海军'], classLast1: 1, classLast2: 0, stopped: true, depositPaid: true, priority: 'normal' },
    ],
  },
  refund: {
    summary: { contracts: 2, refundContracts: 1, renewAmount: 10000, refundAmount: 500, rate: 5, netAmount: 9500 },
    byManager: [
      { manager: '郑淼林', renewAmount: 10000, refundAmount: 500, rate: 5, contracts: 2, personalizedRenewAmount: 10000, personalizedRefundAmount: 500, personalizedRate: 5 },
      { manager: '莫乔汐', renewAmount: 0, refundAmount: 8000, rate: null, contracts: 1, personalizedRenewAmount: 0, personalizedRefundAmount: 8000, personalizedRate: null },
    ],
    byProduct: [],
    byGrade: [],
    rows: [{ person: '郑淼林', student: '学生乙', grade: '初三', productType: '一对一', renewAmount: 0, refundAmount: 500, totalAmount: 0 }],
  },
  teacher: {
    summary: { teachers: 2, students: 3, courses: 4, rate: 50, consumeHours: 30 },
    rows: [
      { teacher: '张晋铭', teacherNo: 'X1', students: 3, courses: 3, renewed: 2, rate: 66.7, remainingHours: 60, consumeHours: 30, sessions: 12, hoursPerStudent: 20 },
      { teacher: '谢海军', teacherNo: 'X2', students: 1, courses: 1, renewed: 0, rate: 0, remainingHours: 5, consumeHours: 0, sessions: 0, hoursPerStudent: 5 },
    ],
  },
  forecast: {
    statMonth: '2026-12', total: 3500000, task: 3920000, completion: 89.3,
    daysInMonth: 31, elapsedDays: 7, projected: 15500000, projectedCompletion: 395,
    gap: 420000, timeProgress: 22.6, paceGap: 66.7, dailyNeed: 17517,
    byManager: [
      { manager: '李厚旺', cashflow: 221000, task: 420000, completion: 52.6, gap: 199000 },
      { manager: '莫乔汐', cashflow: 0, task: 0, completion: null, gap: 0 },
    ],
  },
  deposit: {
    months: [{ month: '2026-11', created: 10, paid: 8, used: 1, createdAmount: 5000, paidAmount: 4000, usedAmount: 500 }],
    aging: [
      { bucket: '0-7 天', count: 0, amount: 0 },
      { bucket: '8-30 天', count: 2, amount: 1000 },
      { bucket: '31-60 天', count: 1, amount: 500 },
      { bucket: '60 天以上', count: 0, amount: 0 },
    ],
    summary: { unpaid: 2, unpaidAmount: 1000, paidUnused: 7, paidUnusedAmount: 3500 },
  },
};

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ insights });
});

async function renderBoard(view: 'risk' | 'capacity') {
  render(<InsightBoard reportId={3} view={view} />);
  await waitFor(() => expect(screen.getByText(/口径：/)).toBeInTheDocument());
}

describe('InsightBoard 流失预警', () => {
  it('按剩余课时排序给出挽回名单，并标出停课与已预存', async () => {
    await renderBoard('risk');
    expect(screen.getByText('高优先待续')).toBeInTheDocument();
    expect(screen.getByText('停课学生')).toBeInTheDocument();
    expect(screen.getByText(/钟嘉濠/)).toBeInTheDocument();
    // 默认即显示全部未续，名单数量和顶部总人数一致
    expect(screen.getByText(/当前筛选 2 人 \/ 全部未续 2 人/)).toBeInTheDocument();
    const names = screen.getAllByRole('cell').map((cell) => cell.textContent ?? '');
    expect(names.findIndex((text) => text.includes('钟嘉濠'))).toBeLessThan(names.findIndex((text) => text.includes('杨雨涵')));
    expect(screen.getAllByText('停课').length).toBeGreaterThan(0);
    expect(screen.getAllByText('已预存').length).toBeGreaterThan(0);
  });

  it('搜索框能按学生姓名过滤名单', async () => {
    await renderBoard('risk');
    fireEvent.click(screen.getByRole('button', { name: '全部未续' }));
    fireEvent.change(screen.getByPlaceholderText('搜学生 / ID / 学管'), { target: { value: '杨雨涵' } });
    expect(screen.queryByText(/钟嘉濠/)).not.toBeInTheDocument();
    expect(screen.getByText(/杨雨涵/)).toBeInTheDocument();
  });

  it('筛选「停课」只剩停课学生', async () => {
    await renderBoard('risk');
    fireEvent.click(screen.getByRole('button', { name: '停课' }));
    expect(screen.queryByText(/钟嘉濠/)).not.toBeInTheDocument();
    expect(screen.getByText(/杨雨涵/)).toBeInTheDocument();
  });
});

describe('InsightBoard 产能预测', () => {
  it('目标卡片用达成对时间进度，不展示虚高的外推值', async () => {
    await renderBoard('capacity');
    expect(screen.getByText('任务达成')).toBeInTheDocument();
    expect(screen.getByText('时间进度 22.60%')).toBeInTheDocument();
    expect(screen.getByText(/领先时间进度 66.7 个点/)).toBeInTheDocument();
    expect(screen.queryByText(/395/)).not.toBeInTheDocument();
    expect(screen.getByText(/每天需要/)).toBeInTheDocument();
    expect(screen.getByText('¥17,517')).toBeInTheDocument();
  });

  it('退费条只收有续费金额的学管，纯退费学管只进明细', async () => {
    await renderBoard('capacity');
    expect(screen.queryByText('莫乔汐')).not.toBeInTheDocument();
    expect(screen.getAllByText('郑淼林').length).toBeGreaterThan(0);
  });

  it('教师表按带生量门槛过滤', async () => {
    await renderBoard('capacity');
    expect(screen.getByText('张晋铭')).toBeInTheDocument();
    expect(screen.queryByText('谢海军')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('教师带生下限'), { target: { value: '1' } });
    expect(screen.getByText('谢海军')).toBeInTheDocument();
  });
});