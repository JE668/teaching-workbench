import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

/**
 * 续科回填 0 / 308 的月份：紫色全空不是「没续」，是公司系统还没操作。
 * 页面必须自己说清这件事，否则看板会被读成「本月续科率为零」。
 */
function overview(subject: Record<string, unknown>) {
  return {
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
      ...subject,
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
}

const get = vi.fn((url: string) => {
  if (url.includes('/analytics/bi')) {
    return Promise.resolve({
      overview: overview({ courses: 308, students: 220, purple: 0, green: 12, none: 296, purpleStudents: 0 }),
      compare: null,
    });
  }
  return Promise.resolve({ rows: [] });
});
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...(args as [string])) } }));

describe('续费看板 · 续科还没回填', () => {
  it('紫色全空时说明 0 / 308 未回填，而不是让看板读成零续科', async () => {
    render(
      <MemoryRouter>
        <BiBoard reportId={57} view="subject" />
      </MemoryRouter>,
    );
    const hint = await screen.findByTestId('subject-backfill-hint');
    expect(hint.textContent).toContain('0 / 308');
    expect(hint.textContent).toContain('不代表没续');
  });
});
