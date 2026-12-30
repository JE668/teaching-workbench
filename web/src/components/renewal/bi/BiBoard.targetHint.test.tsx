import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

/** 目标额只能手工录：没有目标时页面要主动提示并给入口，不能只显示一个「—」。 */
const OVERVIEW = {
  funnel: { base: 1, renewed: 1, rate: 100, classLast1: 1, classLast2: 1, byManager: [], byGrade: [] },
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
    matchedRate: 0,
    nonDepositBase: 0,
    nonDepositRenewed: 0,
    nonDepositRate: 0,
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
    depositRate: 0,
    otherCourses: 0,
    otherRenewed: 0,
    otherRate: 0,
    bySubject: [],
    byGrade: [],
    byGroup: [],
  },
  cashflow: {
    total: 0,
    task: 0,
    completion: null,
    contracts: 0,
    renewedStudents: 0,
    tutored: 0,
    perStudent: 0,
    avgOrder: 0,
    personalized: 0,
    perfSource: 'boss' as const,
    byProduct: [],
    byManager: [],
  },
  heatmap: {
    subject: { rows: [], cols: [], cells: [], rowTotals: [] },
    student: { rows: [], cols: [], cells: [], rowTotals: [] },
    note: '',
  },
};

function mockBi() {
  get.mockImplementation((path: string) => {
    if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW });
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: [] });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
    return Promise.resolve({});
  });
}

describe('续费看板 · 目标额手工录入', () => {
  it('没设目标时提示还没设，并给出现在就设的入口', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    expect(await screen.findByText(/这个月还没设目标/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '现在设目标' }).length).toBeGreaterThan(0);
  });

  it('点提示里的入口直接打开目标表单', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    const entry = (await screen.findAllByRole('button', { name: '现在设目标' }))[0];
    fireEvent.click(entry);
    expect(await screen.findByText('本月业绩目标')).toBeInTheDocument();
  });
});
