import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

/**
 * 2015～2022-08 这些月只有 Boss 的业绩，BI 里没有续科/续生明细。
 * 这种批次不能照常画一屏 0.00 万 —— 那读起来是「这个月一个学生都没续」，实际是「没这张表」。
 */
const EMPTY_OVERVIEW = {
  funnel: { base: 0, renewed: 0, rate: null, classLast1: 0, classLast2: 0, byManager: [], byGrade: [] },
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
    nonDepositBase: 0,
    nonDepositRenewed: 0,
    nonDepositRate: null,
    byEmployee: [],
    byIntendedGrade: [],
  },
  subject: {
    courses: 0,
    students: 0,
    purple: 0,
    green: 0,
    none: 0,
    unknown: 0,
    purpleStudents: 0,
    greenStudents: 0,
    depositCourses: 0,
    depositRenewed: 0,
    depositRate: null,
    otherCourses: 0,
    otherRenewed: 0,
    otherRate: null,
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
    perStudent: null,
    avgOrder: null,
    personalized: 0,
    perfSource: 'none' as const,
    byProduct: [],
    byManager: [],
  },
  heatmap: {
    subject: { rows: [], cols: [], cells: [], rowTotals: [] },
    student: { rows: [], cols: [], cells: [], rowTotals: [] },
    note: '',
  },
};

const get = vi.fn((url: string) => {
  if (url.includes('/analytics/bi')) return Promise.resolve({ overview: EMPTY_OVERVIEW, compare: null });
  return Promise.resolve({ rows: [] });
});
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...(args as [string])) } }));

describe('续费看板 · 早年月份没有 BI 明细', () => {
  it('说清是「系统里没这两张表」，不是「这个月没人续」，并指向经营看板', async () => {
    render(
      <MemoryRouter>
        <BiBoard reportId={57} view="funnel" />
      </MemoryRouter>,
    );
    expect(await screen.findByText('这个统计月没有续科 / 续生明细')).toBeInTheDocument();
    expect(screen.getByText(/最早只到 2022-09/)).toBeInTheDocument();
    expect(screen.getByText('去经营看板 →')).toBeInTheDocument();
    // 空态下不该再出现 0.00 万这种读起来像真数的零
    expect(screen.queryByText(/0\.00 万/)).toBeNull();
  });
});
