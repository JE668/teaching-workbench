import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    base: 7,
    renewed: 3,
    rate: 42.857142857142854,
    classLast1: 5,
    classLast2: 6,
    byManager: [{ key: '李学管', base: 4, renewed: 3, rate: 75 }],
    byGrade: [],
  },
  deposit: {
    coupons: 2,
    amount: 2000,
    paidCount: 2,
    paidAmount: 2000,
    usedCount: 0,
    usedAmount: 0,
    linkedStudents: 2,
    matchedStudents: 2,
    matchedRenewed: 1,
    matchedRate: 50,
    nonDepositBase: 5,
    nonDepositRenewed: 2,
    nonDepositRate: 40,
  },
  subject: {
    courses: 4,
    students: 3,
    purple: 2,
    purpleStudents: 2,
    green: 1,
    greenStudents: 1,
    none: 1,
    unknown: 0,
    depositCourses: 2,
    depositRenewed: 1,
    depositRate: 50,
    otherCourses: 2,
    otherRenewed: 1,
    otherRate: 50,
    bySubject: [],
    byGrade: [],
    byGroup: [],
  },
  cashflow: {
    total: 100000,
    task: 200000,
    completion: 50,
    contracts: 2,
    renewedStudents: 2,
    tutored: 4,
    perStudent: 25000,
    avgOrder: 50000,
    personalized: 100000,
    perfSource: 'excel' as const,
    byProduct: [{ product: '一对一', amount: 100000 }],
    byManager: [
      {
        manager: '李学管',
        cashflow: 60000,
        task: 100000,
        completion: 60,
        contracts: 2,
        renewed: 1,
        tutored: 2,
        rate: 50,
        perStudent: 30000,
      },
      {
        manager: '王学管',
        cashflow: 40000,
        task: 100000,
        completion: 40,
        contracts: 1,
        renewed: 1,
        tutored: 2,
        rate: 50,
        perStudent: 20000,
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
    classLast1: 2,
    classLast2: 2,
    renewed: true,
    sourceRow: 2,
  },
  {
    studentId: 'S2',
    studentName: '乙',
    managerName: '李学管',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: true,
    sourceRow: 3,
  },
  {
    studentId: 'S3',
    studentName: '丙',
    managerName: '李学管',
    grade: '初三',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: true,
    sourceRow: 4,
  },
  {
    studentId: 'S4',
    studentName: '丁',
    managerName: '李学管',
    grade: '初三',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: false,
    sourceRow: 5,
  },
  {
    studentId: 'S5',
    studentName: '戊',
    managerName: '王学管',
    grade: '初一',
    courseProduct: '1对多',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: false,
    sourceRow: 6,
  },
  {
    studentId: 'S6',
    studentName: '己',
    managerName: '王学管',
    grade: '初一',
    courseProduct: '1对多',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: false,
    sourceRow: 7,
  },
  {
    studentId: 'S7',
    studentName: '庚',
    managerName: '',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: false,
    sourceRow: 8,
  },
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
    expect(columns.map((column) => column.label)).toEqual(
      expect.arrayContaining(['学管业绩（扣退费净额）', '现金流入（未扣退费）', '退费', '退费率（%）']),
    );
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
            {
              person: '李学管',
              student: '甲',
              grade: '初二',
              contractType: '续费合同',
              productType: '一对一',
              newAmount: 0,
              renewAmount: 10000,
              refundAmount: 2000,
              totalAmount: 8000,
            },
            {
              person: '李学管',
              student: '乙',
              grade: '初二',
              contractType: '续费合同',
              productType: '一对一',
              newAmount: 0,
              renewAmount: 5000,
              refundAmount: 0,
              totalAmount: 5000,
            },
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

  it('退费趋势点月份 / 圆点 → 走同口径的月度合同接口开抽屉，学管与产品圆点各带各的范围', async () => {
    const trend = {
      months: ['2026-11', '2026-12'],
      totals: [
        { month: '2026-11', gross: 1000, refund: 100, refundRate: 10, contracts: 3 },
        { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
      ],
      byManager: [
        {
          key: '张学管',
          totalRefund: 500,
          points: [
            { month: '2026-11', gross: 1000, refund: 100, refundRate: 10, contracts: 3 },
            { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
          ],
        },
      ],
      byProduct: [
        {
          key: '1 对 1',
          totalRefund: 400,
          points: [
            { month: '2026-11', gross: 800, refund: 0, refundRate: 0, contracts: 2 },
            { month: '2026-12', gross: 300, refund: 400, refundRate: 133.33, contracts: 2 },
          ],
        },
        {
          key: '班课',
          totalRefund: 100,
          points: [
            { month: '2026-11', gross: 200, refund: 100, refundRate: 50, contracts: 1 },
            { month: '2026-12', gross: 0, refund: 0, refundRate: null, contracts: 0 },
          ],
        },
      ],
      centerName: '中心A',
    };
    const detail = {
      month: '2026-12',
      centerName: '中心A',
      rows: [
        {
          person: '张学管',
          personNo: 'X1',
          student: '甲',
          grade: '初三',
          contractType: '续费合同',
          productType: '1 对 1',
          newAmount: 0,
          renewAmount: 1000,
          refundAmount: 400,
          totalAmount: 600,
          signStaff: '张学管',
        },
      ],
      summary: { refundContracts: 1, monthContracts: 2, refundTotal: 400, grossTotal: 300, refundRate: 133.33 },
    };
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/refund-trend/contracts')) return Promise.resolve({ detail });
      if (path.includes('/analytics/refund-trend')) return Promise.resolve({ trend });
      if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW });
      if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
      if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
      return Promise.resolve({});
    });
    const contractCalls = () =>
      get.mock.calls.map((call) => String(call[0])).filter((url) => url.includes('/analytics/refund-trend/contracts?'));

    render(<BiBoard reportId={9} view="manager" />);
    await screen.findByText('学管明细');
    await screen.findByText('退费合计');
    const user = userEvent.setup();

    // 1) 月份按钮 = 当月全部，不带 person/product
    await user.click(screen.getByRole('button', { name: '看 2026-12 的退费合同' }));
    let dialog = await screen.findByRole('dialog', { name: '2026-12 · 退费合同' });
    expect(get).toHaveBeenCalledWith('/renewal/analytics/refund-trend/contracts?reportId=9&month=2026-12');
    const summary = within(dialog).getByTestId('perf-drill-summary');
    expect(summary).toHaveTextContent('退费合同 1 份');
    expect(summary).toHaveTextContent('当月合同 2 份');
    expect(summary).toHaveTextContent('退费合计 400 元');
    expect(summary).toHaveTextContent('退费率 133.33%');
    expect(within(dialog).getByText(/当月退过费的合同 · 按退费金额降序/)).toBeInTheDocument();
    expect(within(dialog).getByText('甲')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭明细' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 2) 学管线上的圆点 = 当月 + 该学管
    const svg = screen.getByTestId('rate-overlay').closest('svg') as SVGElement;
    const circleByTitle = (title: string) => {
      const found = Array.from(svg.querySelectorAll('circle')).find(
        (node) => node.querySelector('title')?.textContent === title,
      );
      if (!found) throw new Error('missing circle: ' + title);
      return found;
    };
    fireEvent.click(circleByTitle('张学管 · 12 月 · 400 元'));
    dialog = await screen.findByRole('dialog', { name: '张学管 · 2026-12 退费合同' });
    await waitFor(() => expect(contractCalls()).toHaveLength(2));
    let params = new URL('http://x' + contractCalls()[1]).searchParams;
    expect(params.get('reportId')).toBe('9');
    expect(params.get('month')).toBe('2026-12');
    expect(params.get('person')).toBe('张学管');
    expect(params.get('product')).toBeNull();
    expect(within(dialog).getByText(/只含该学管当月退过费的合同/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭明细' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 3) 切按产品后，产品线的圆点 = 当月 + 该产品
    await user.click(screen.getByRole('button', { name: '按产品' }));
    fireEvent.click(circleByTitle('1 对 1 · 12 月 · 400 元'));
    dialog = await screen.findByRole('dialog', { name: '1 对 1 · 2026-12 退费合同' });
    await waitFor(() => expect(contractCalls()).toHaveLength(3));
    params = new URL('http://x' + contractCalls()[2]).searchParams;
    expect(params.get('month')).toBe('2026-12');
    expect(params.get('product')).toBe('1 对 1');
    expect(params.get('person')).toBeNull();
    expect(within(dialog).getByText(/只含该产品当月退过费的合同/)).toBeInTheDocument();
  });
});
