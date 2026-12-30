import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

/** 只放环比条要用到的字段；面板内部的口径由 cashRate.test.tsx 等旧用例守 */
function overview(over: { cashflow: number; subject: { courses: number; purple: number } }) {
  return {
    funnel: {
      base: 1,
      renewed: 1,
      rate: 100,
      classLast1: 1,
      classLast2: 1,
      byManager: [],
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
      courses: over.subject.courses,
      students: 1,
      purple: over.subject.purple,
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
      total: over.cashflow,
      task: 20000,
      completion: 50,
      contracts: 1,
      renewedStudents: 1,
      tutored: 1,
      perStudent: over.cashflow,
      avgOrder: over.cashflow,
      personalized: over.cashflow,
      perfSource: 'excel' as const,
      byProduct: [{ product: '一对一', amount: over.cashflow }],
      byManager: [],
    },
    heatmap: {
      subject: { rows: [], cols: [], cells: [], rowTotals: [] },
      student: { rows: [], cols: [], cells: [], rowTotals: [] },
      note: '',
    },
  };
}

const COMPARE = {
  reportId: 3,
  statMonth: '2026-10',
  centerName: '五山校区',
  funnel: { base: 2, renewed: 1, rate: 50 },
  subject: { courses: 4, purple: 1, rate: 25 },
  cashflow: { total: 20000, task: 40000, completion: 50, contracts: 2, avgOrder: 10000 },
};

function mock(cmp: unknown, data = overview({ cashflow: 10000, subject: { courses: 1, purple: 1 } })) {
  get.mockImplementation((path: string) => {
    if (path.includes('/analytics/bi')) return Promise.resolve({ overview: data, compare: cmp });
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: [] });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
    return Promise.resolve({});
  });
}

describe('续费看板 · BI 环比条', () => {
  it('现金流视图比金额、达成率、合同数与单均，比例说百分点，数量说百分比', async () => {
    mock(COMPARE);
    render(<BiBoard reportId={9} view="manager" />);

    expect(await screen.findByText(/环比 2026-10/)).toBeInTheDocument();
    expect(screen.getAllByText('现金流').length).toBeGreaterThan(0);
    // 现金流 2 万 → 1 万、合同 2 份 → 1 份：两处都是 −50.00%，上月与本月同框
    expect(screen.getAllByText('−50.00%')).toHaveLength(2);
    expect(screen.getByText('2.00 万 → 1.00 万')).toBeInTheDocument();
    expect(screen.getByText('2 份 → 1 份')).toBeInTheDocument();
    // 达成率 50% → 50%、单均合同 1 万 → 1 万：两处都写「持平」，不写成 +0.0 pt
    expect(screen.getAllByText('持平')).toHaveLength(2);
    expect(screen.getByText('对比批次 #3 · 五山校区 · 同口径重算')).toBeInTheDocument();
  });

  it('续科视图用百分点说续科率，科次用百分比', async () => {
    mock(COMPARE);
    render(<BiBoard reportId={9} view="subject" />);

    expect(await screen.findByText(/环比 2026-10/)).toBeInTheDocument();
    // 25% → 100%：+75.00 pt（不说成 +300%）
    expect(screen.getByText('+75.00 pt')).toBeInTheDocument();
    expect(screen.getByText('25.00% → 100.00%')).toBeInTheDocument();
    expect(screen.getByText('1 科次 → 1 科次')).toBeInTheDocument();
    expect(screen.getByText('−75.00%')).toBeInTheDocument();
  });

  it('没有更早的批次时整条不出现，也不留「暂无环比」占位', async () => {
    mock(null);
    render(<BiBoard reportId={9} view="manager" />);

    expect(await screen.findByText('学管明细')).toBeInTheDocument();
    expect(screen.queryByText(/环比/)).toBeNull();
    expect(screen.queryByText(/对比批次/)).toBeNull();
  });
});
