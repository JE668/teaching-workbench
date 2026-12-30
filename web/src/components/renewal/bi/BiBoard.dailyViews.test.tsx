import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

const OVERVIEW = {
  month: '2026-12',
  dailyIncome: {
    month: '2026-12',
    fetchedAt: '2026-12-20T08:30:00.000Z',
    rows: [
      {
        date: '2026-12-01',
        cashReceived: 100,
        cashReversal: 0,
        actualIncome: 100,
        discountReceived: 0,
        discountReversal: 0,
        promotionIncome: 10,
        totalIncome: 110,
      },
    ],
  },
  funnel: {
    base: 1,
    renewed: 1,
    rate: 100,
    classLast1: 1,
    classLast2: 1,
    byManager: [{ key: '李学管', base: 1, renewed: 1, rate: 100 }],
    byGrade: [],
    byTeacher: [],
  },
  deposit: {
    coupons: 0,
    amount: 0,
    paidCount: 0,
    paidAmount: 0,
    usedCount: 0,
    usedAmount: 0,
    linkedStudents: 0,
    matchedStudents: 0,
    matchedRenewed: 0,
    matchedRate: null,
    nonDepositBase: 1,
    nonDepositRenewed: 1,
    nonDepositRate: 100,
    byEmployee: [],
    byIntendedGrade: [],
  },
  subject: {
    courses: 0,
    students: 0,
    purple: 0,
    purpleStudents: 0,
    green: 0,
    greenStudents: 0,
    none: 0,
    unknown: 0,
    depositCourses: 0,
    depositRenewed: 0,
    depositRate: null,
    otherCourses: 0,
    otherRenewed: 0,
    otherRate: null,
    bySubject: [],
    byGrade: [],
    byGroup: [],
    byTeacher: [],
  },
  cashflow: {
    total: 1000,
    task: 0,
    completion: null,
    contracts: 1,
    renewedStudents: 1,
    tutored: 1,
    perStudent: 1000,
    avgOrder: 1000,
    perfSource: 'none',
    byProduct: [],
    byManager: [],
  },
  heatmap: {
    subject: { rows: [], cols: [], cells: [], rowTotals: [] },
    student: { rows: [], cols: [], cells: [], rowTotals: [] },
    note: '',
  },
};

const STUDENTS = [
  {
    studentId: 'S1',
    studentName: '甲',
    managerName: '李学管',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 1,
    classLast2: 1,
    renewed: true,
    renewTime: '2026-12-01 09:00:00',
    sourceRow: 1,
  },
  {
    studentId: 'S2',
    studentName: '乙',
    managerName: '李学管',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 1,
    classLast2: 1,
    renewed: false,
    renewTime: null,
    sourceRow: 2,
  },
];

function mockBi(students: unknown[] = STUDENTS) {
  get.mockImplementation((path: string) => {
    if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW });
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: students });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
    return Promise.resolve({});
  });
}

describe('续费看板 · 逐日视图挂载', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('续生率页带出当月逐日续生矩阵，续费时间来自续生名册接口', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="funnel" />);
    expect(await screen.findByTestId('daily-renewal-card')).toBeTruthy();
    expect(screen.getByText('当月逐日续生 · 学管 × 日')).toBeTruthy();
    expect(await screen.findByRole('button', { name: '李学管 2026-12-01 续费 1 人' })).toBeTruthy();
  });

  it('续生率页上方的学管下拉联动逐日矩阵：选学管只剩这位，点「看全部学管」复位', async () => {
    const twoManagers = [
      STUDENTS[0],
      {
        ...STUDENTS[0],
        studentId: 'S3',
        studentName: '丙',
        managerName: '王学管',
        renewTime: '2026-12-02 10:00:00',
        sourceRow: 3,
      },
    ];
    mockBi(twoManagers);
    const user = userEvent.setup();
    render(<BiBoard reportId={9} view="funnel" />);
    expect(await screen.findByRole('button', { name: '王学管 2026-12-02 续费 1 人' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '李学管 2026-12-01 续费 1 人' })).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('学管'), '王学管');
    expect(await screen.findByTestId('daily-renewal-scope')).toBeTruthy();
    expect(screen.getByTestId('daily-renewal-scope').textContent).toContain('王学管');
    expect(screen.getByText('1 / 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '李学管 2026-12-01 续费 1 人' })).toBeNull();
    expect(screen.getByRole('button', { name: '合计 2026-12-02 续费 1 人' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '看全部学管' }));
    expect(screen.queryByTestId('daily-renewal-scope')).toBeNull();
    expect(screen.getByRole('button', { name: '李学管 2026-12-01 续费 1 人' })).toBeTruthy();
    expect((screen.getByLabelText('学管') as HTMLSelectElement).value).toBe('all');
  });

  it('现金流页带出当月逐日财务营业收入卡', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    expect(await screen.findByTestId('daily-income-card')).toBeTruthy();
    expect(screen.getByText('当月逐日经营业绩 · 财务日营业收入')).toBeTruthy();
    expect(await screen.findByRole('button', { name: /导出日明细/ })).toBeTruthy();
    expect(screen.getAllByText('¥110.00').length).toBeGreaterThan(0);
  });
});
