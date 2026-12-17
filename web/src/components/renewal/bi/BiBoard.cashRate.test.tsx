import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';
import { downloadCsv } from '../../../lib/exportCsv';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));
vi.mock('../../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});

const downloadMock = vi.mocked(downloadCsv);

/**
 * 现金流明细的续生率只能有一个分子分母：续生率-学生明细。
 * 这份夹具故意让业绩表与学生对不上（李学管业绩表 1/2，学生表 3/4），
 * 如果有人把明细改回 manager_perf，这里的 75.00% 会变成 50.00%，合计也对不上漏斗带。
 */
const OVERVIEW = {
  funnel: {
    base: 7, renewed: 3, rate: 42.857142857142854, classLast1: 5, classLast2: 6,
    byManager: [{ key: '李学管', base: 4, renewed: 3, rate: 75 }],
    byGrade: [],
  },
  deposit: {
    coupons: 2, amount: 2000, paidCount: 2, paidAmount: 2000, usedCount: 0, usedAmount: 0,
    linkedStudents: 2, matchedStudents: 2, matchedRenewed: 1, matchedRate: 50,
    nonDepositBase: 5, nonDepositRenewed: 2, nonDepositRate: 40,
  },
  subject: {
    courses: 4, students: 3, purple: 2, purpleStudents: 2, green: 1, greenStudents: 1, none: 1, unknown: 0,
    depositCourses: 2, depositRenewed: 1, depositRate: 50,
    otherCourses: 2, otherRenewed: 1, otherRate: 50,
    bySubject: [], byGrade: [], byGroup: [],
  },
  cashflow: {
    total: 100000, task: 200000, completion: 50, contracts: 2,
    renewedStudents: 2, tutored: 4, perStudent: 25000, avgOrder: 50000, personalized: 100000,
    perfSource: 'excel' as const,
    byProduct: [{ product: '一对一', amount: 100000 }],
    byManager: [
      { manager: '李学管', cashflow: 60000, task: 100000, completion: 60, contracts: 2, renewed: 1, tutored: 2, rate: 50, perStudent: 30000 },
      { manager: '王学管', cashflow: 40000, task: 100000, completion: 40, contracts: 1, renewed: 1, tutored: 2, rate: 50, perStudent: 20000 },
    ],
  },
  heatmap: {
    subject: { rows: [], cols: [], cells: [], rowTotals: [] },
    student: { rows: [], cols: [], cells: [], rowTotals: [] },
    note: '',
  },
};

const STUDENTS = [
  { studentId: 'S1', studentName: '甲', managerName: '李学管', grade: '初二', courseProduct: '1对1', enrollDays: 30, classLast1: 2, classLast2: 2, renewed: true, sourceRow: 2 },
  { studentId: 'S2', studentName: '乙', managerName: '李学管', grade: '初二', courseProduct: '1对1', enrollDays: 30, classLast1: 2, classLast2: 2, renewed: true, sourceRow: 3 },
  { studentId: 'S3', studentName: '丙', managerName: '李学管', grade: '初三', courseProduct: '1对1', enrollDays: 30, classLast1: 2, classLast2: 2, renewed: true, sourceRow: 4 },
  { studentId: 'S4', studentName: '丁', managerName: '李学管', grade: '初三', courseProduct: '1对1', enrollDays: 30, classLast1: 2, classLast2: 2, renewed: false, sourceRow: 5 },
  { studentId: 'S5', studentName: '戊', managerName: '王学管', grade: '初一', courseProduct: '1对多', enrollDays: 30, classLast1: 2, classLast2: 2, renewed: false, sourceRow: 6 },
  { studentId: 'S6', studentName: '己', managerName: '王学管', grade: '初一', courseProduct: '1对多', enrollDays: 30, classLast1: 2, classLast2: 2, renewed: false, sourceRow: 7 },
  { studentId: 'S7', studentName: '庚', managerName: '', grade: '初二', courseProduct: '1对1', enrollDays: 30, classLast1: 2, classLast2: 2, renewed: false, sourceRow: 8 },
];

function mockBi() {
  get.mockImplementation((path: string) => {
    if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW });
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
    return Promise.resolve({});
  });
}

describe('续费看板 · 现金流明细的续生率', () => {
  beforeEach(() => {
    downloadMock.mockClear();
  });

  it('导出的学管明细带现金流入、退费与退费率，导出和屏幕同源', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    await screen.findByText('学管明细');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '导出本页明细' }));

    const [, columns] = downloadMock.mock.calls[0];
    expect(columns.map((column) => column.label)).toEqual(expect.arrayContaining([
      '学管业绩（扣退费净额）',
      '现金流入（未扣退费）',
      '退费',
      '退费率（%）',
    ]));
  });

  it('明细按续生率-学生明细算，业绩表的续费/带生只做悬停对照', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    await screen.findByText('学管明细');

    // 李学管：学生表 3/4 = 75.00%，业绩表那套 1/2 不许再当主数字
    expect(screen.getByText('3 / 4')).toBeInTheDocument();
    expect(screen.getByText('75.00%')).toBeInTheDocument();
    expect(screen.queryByText('1 / 2')).toBeNull();
    expect(screen.getAllByTitle('业绩表口径：续费 1 / 带生 2').length).toBeGreaterThan(0);

    // 业绩表的 1/2 两行都有，所以只该出现在悬停提示里，不该成为表格主数字
    expect(screen.getAllByTitle('业绩表口径：续费 1 / 带生 2')).toHaveLength(2);

    // 王学管：学生表两个人一个都没续，业绩表却写 1/2
    expect(screen.getByText('0 / 2')).toBeInTheDocument();
    // 王学管 0/2 与「未分配」0/1 都是 0.00%；另外两行退费率也是 0.00%（这批没有退费）
    expect(screen.getAllByText('0.00%')).toHaveLength(4);
  });

  it('学生表里有、业绩表里没有的学管补一行，合计与顶部漏斗带一致', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    await screen.findByText('学管明细');

    // 「未分配」这名学生只在续生率明细里，业绩表没有对应学管，必须补 0 收款的行
    expect(screen.getByTitle('这批学生没有分配学管，收款不计在任何学管名下')).toBeInTheDocument();

    const foot = document.querySelector('tfoot');
    expect(foot).not.toBeNull();
    expect(within(foot as HTMLElement).getByText('合计')).toBeInTheDocument();
    // 合计 3 / 7 = 42.86%，与漏斗带的 3 / 7 同一个数；不补「未分配」会变成 3 / 6 = 50.00%
    expect(within(foot as HTMLElement).getByText('3 / 7')).toBeInTheDocument();
    expect(within(foot as HTMLElement).getByText('42.86%')).toBeInTheDocument();
  });

  it('点退费率下钻只看退过钱的合同', async () => {
    const overview = {
      ...OVERVIEW,
      cashflow: {
        ...OVERVIEW.cashflow,
        gross: 120000,
        refund: 20000,
        refundRate: 16.67,
        byManager: [
          { ...OVERVIEW.cashflow.byManager[0], gross: 100000, refund: 20000, refundRate: 20 },
          OVERVIEW.cashflow.byManager[1],
        ],
      },
    };
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/bi')) return Promise.resolve({ overview });
      if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
      if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
      if (path.includes('/analytics/perf-detail')) {
        return Promise.resolve({
          rows: [
            { person: '李学管', student: '甲', grade: '初二', contractType: '续费合同', productType: '一对一', newAmount: 0, renewAmount: 10000, refundAmount: 2000, totalAmount: 8000 },
            { person: '李学管', student: '乙', grade: '初二', contractType: '续费合同', productType: '一对一', newAmount: 0, renewAmount: 5000, refundAmount: 0, totalAmount: 5000 },
          ],
        });
      }
      return Promise.resolve({});
    });

    render(<BiBoard reportId={9} view="manager" />);
    await screen.findByText('学管明细');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '20.00%' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/只含退费合同/)).toBeInTheDocument();
    expect(within(dialog).getByText('甲')).toBeInTheDocument();
    expect(within(dialog).queryByText('乙')).toBeNull();
  });

  it('生均单产的分母跟明细同源，不再用业绩表带生量', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    await screen.findByText('学管明细');
    expect(screen.getByText('生均单产')).toBeInTheDocument();
    expect(screen.getByText(/分母 = 学管名册内 7 人/)).toBeInTheDocument();
    // 100000 / 7 = 14285.7 → 1.43 万（KPI 与合计行各一次）；用业绩表带生 4 会算成 2.50 万
    expect(screen.getAllByText('1.43 万')).toHaveLength(2);
    expect(screen.queryByText('2.50 万')).toBeNull();
  });
});
