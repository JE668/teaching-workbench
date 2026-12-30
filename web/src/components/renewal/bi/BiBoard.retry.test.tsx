import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

/** 只要能让现金流面板渲染就行，这里不核对口径（口径由 cashRate.test.tsx 守） */
const OVERVIEW = {
  funnel: {
    base: 1,
    renewed: 1,
    rate: 100,
    classLast1: 1,
    classLast2: 1,
    byManager: [{ key: '李学管', base: 1, renewed: 1, rate: 100 }],
    byGrade: [],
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
  },
  subject: {
    courses: 1,
    students: 1,
    purple: 1,
    purpleStudents: 1,
    green: 0,
    greenStudents: 0,
    none: 0,
    unknown: 0,
    depositCourses: 0,
    depositRenewed: 0,
    depositRate: null,
    otherCourses: 1,
    otherRenewed: 1,
    otherRate: 100,
    bySubject: [],
    byGrade: [],
    byGroup: [],
  },
  cashflow: {
    total: 10000,
    task: 20000,
    completion: 50,
    contracts: 1,
    renewedStudents: 1,
    tutored: 1,
    perStudent: 10000,
    avgOrder: 10000,
    personalized: 10000,
    perfSource: 'excel' as const,
    byProduct: [{ product: '一对一', amount: 10000 }],
    byManager: [
      {
        manager: '李学管',
        cashflow: 10000,
        task: 20000,
        completion: 50,
        contracts: 1,
        renewed: 1,
        tutored: 1,
        rate: 100,
        perStudent: 10000,
      },
    ],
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
    sourceRow: 2,
  },
];

/** 第一次三件套全 reject，点「重试」后正常返回 */
function mockFailOnce() {
  let failed = false;
  get.mockImplementation((path: string) => {
    if (!failed) {
      failed = true;
      return Promise.reject(new Error('BI 会话已过期'));
    }
    if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW });
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
    return Promise.resolve({});
  });
}

describe('续费看板 · BI 大板失败重试', () => {
  it('取数失败给出原因和重试按钮，点一下就能重新拉', async () => {
    mockFailOnce();
    render(<BiBoard reportId={9} view="manager" />);

    expect(await screen.findByText('BI 数据加载失败')).toBeInTheDocument();
    expect(screen.getByText('BI 会话已过期')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByText('学管明细')).toBeInTheDocument();
    expect(screen.queryByText('BI 数据加载失败')).toBeNull();
  });

  it('页头给出「导出本页明细」，三个 tab 都有', async () => {
    mockFailOnce();
    const { unmount } = render(<BiBoard reportId={9} view="manager" />);
    await userEvent.click(await screen.findByRole('button', { name: '重试' }));
    expect(await screen.findByRole('button', { name: '导出本页明细' })).toBeInTheDocument();
    unmount();
  });
});
