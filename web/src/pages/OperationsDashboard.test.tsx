import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import OperationsDashboard from './OperationsDashboard';
import { renderWithProviders } from '../test/test-utils';
import { api } from '../api/client';
import type { OperationsOverview } from '../lib/operations';

/** 经营总览换了 tab 名字与首屏默认视图，这几个用例只关心课时/营收两块的取数，统一先切到课时与产能 */
async function openConsumption() {
  const tab = await screen.findByRole('tab', { name: '课时与产能' });
  await userEvent.click(tab);
}

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    upload: vi.fn(),
    delete: vi.fn(),
    getToken: vi.fn(() => 'test-token'),
    setUnauthorizedHandler: vi.fn(),
    setToken: vi.fn(),
    setUser: vi.fn(),
    getUser: vi.fn(() => ({ id: 1, username: 'test', createdAt: '' })),
    setTokenFromStorage: vi.fn(),
    clearAuth: vi.fn(),
    request: vi.fn(() => Promise.resolve({})),
  },
}));

const get = api.get as Mock;

const OVERVIEW: OperationsOverview = {
  meta: { centerName: '小榄龙山学习中心', statMonth: '2026-12' },
  consumption: {
    months: [
      {
        month: '2026-11',
        sessions: 40,
        scheduledHours: 80,
        actualHours: 80,
        unsettledHours: 0,
        execution: 100,
        avgSessionHours: 2,
        partial: false,
        basis: 'lesson',
        snapshotAt: null,
      },
    ],
    total: {
      sessions: 40,
      scheduledHours: 80,
      actualHours: 80,
      unsettledHours: 0,
      settledHours: 80,
      execution: 100,
      avgSessionHours: 2,
      students: 1,
      hoursPerStudent: 80,
      lastMonthActual: 80,
      prevMonthActual: null,
      prevMonthSessions: null,
      mom: null,
      momReliable: false,
    },
    byTeacher: [
      {
        teacher: '张晋铭',
        sessions: 40,
        scheduledHours: 80,
        actualHours: 80,
        unsettledHours: 0,
        execution: 100,
        students: 1,
        hoursPerStudent: 80,
        share: 100,
      },
    ],
    inventory: {
      remainingHours: 160,
      students: 1,
      avgPerStudent: 160,
      monthsCover: 2,
      segments: [{ segment: '80小时以上', hours: 160, students: 1 }],
    },
    bySubjectHours: [{ subject: '数学', hours: 160, students: 1 }],
  },
  revenue: {
    source: 'live',
    syncedAt: '2026-12-07 07:18:00',
    total: 100000,
    newAmount: 0,
    renewAmount: 100000,
    refundAmount: 0,
    contracts: 5,
    detailRows: 5,
    zeroContracts: 0,
    students: 4,
    avgOrder: 20000,
    refundRate: 0,
    byProduct: [{ label: '一对一', amount: 100000, contracts: 5, detailRows: 5 }],
    byGrade: [{ label: '初三', amount: 100000, contracts: 5, detailRows: 5 }],
    byManager: [{ label: '郑淼林', amount: 100000, contracts: 5, detailRows: 5, students: 4 }],
    byContractType: [{ label: '续费合同', amount: 100000, contracts: 5, detailRows: 5 }],
    byPerson: [{ person: '郑淼林', amount: 100000, contracts: 5, detailRows: 5, refund: 0, isManager: true }],
    topStudents: [{ student: '学生甲', grade: '初三', product: '一对一', manager: '郑淼林', amount: 30000 }],
  },
};

const INCOME = {
  month: '2026-12',
  months: ['2026-12', '2026-11'],
  title: '营业收入（财务月度）',
  total: 495496.5,
  actualTotal: 453986.16,
  promotionTotal: 41510.34,
  byProduct: [{ key: 'one_on_one', label: '1对1', total: 180552, actual: 172131.92, promotion: 8420.08, share: 36.44 }],
  otherAdjustments: [{ key: 'is_normal', label: '划归收入', value: 57104 }],
  yoy: null,
  fetchedAt: '2026-12-12T09:35:38.684Z',
};
const REPORTS = [
  {
    reportId: 3,
    fileName: '续费统计.xlsx',
    statMonth: '2026-12',
    centerName: '小榄龙山学习中心',
    uploadedAt: '2026-12-06',
  },
];

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="url-probe">{location.pathname + location.search}</output>;
}

/** 经营总览首屏就是月度矩阵：没有这一份 mock，默认视图会直接报接口异常 */
const BOARD = {
  month: '2026-12',
  months: ['2026-12', '2026-11'],
  dataThrough: '2026-12-12',
  columns: ['数学组', '文科组', '理综组', '校区'],
  rows: [
    {
      key: 'saturation',
      label: '当月饱和度',
      hint: '在册学生里有课消的占比',
      cells: {
        数学组: { value: 73, unit: 'pct', detail: null, stale: false },
        文科组: { value: 66.7, unit: 'pct', detail: null, stale: false },
        理综组: { value: 59.5, unit: 'pct', detail: null, stale: false },
        校区: { value: 68.2, unit: 'pct', detail: null, stale: false },
      },
    },
  ],
  churn: {
    rate: 0,
    finish: 10,
    stop: 9,
    reactivated: 19,
    subjects: 314,
    byColumn: {
      数学组: { rate: 1.3, finish: 1, stop: 3, reactivated: 2, subjects: 153 },
      文科组: { rate: -5.8, finish: 3, stop: 0, reactivated: 9, subjects: 103 },
      理综组: { rate: 3.4, finish: 6, stop: 4, reactivated: 8, subjects: 58 },
      校区: { rate: 0, finish: 10, stop: 9, reactivated: 19, subjects: 314 },
    },
  },
  revenue: { month: '2026-12', total: 495496.5, byProduct: [{ label: '1对1', value: 180552, share: 36.4 }] },
  cashflow: {
    month: '2026-12',
    total: 3575171.5,
    byProduct: [{ label: '一对一', value: 3384545, share: 94.7 }],
    byContract: [{ label: '续费合同', value: 3482766, share: 97.4 }],
    byOrg: [{ label: '小榄龙山学习中心', value: 3575171.5, share: 100 }],
  },
  consumption: { months: ['2026-11', '2026-12'], hours: [2673.5, 634.3], subjects: [370, 310], students: [265, 230] },
  stale: [],
};

const TEACHER_CAPACITY = {
  summary: { teachers: 2, students: 4, courses: 4, rate: 50, consumeHours: 30 },
  rows: [
    {
      teacher: '张晋铭',
      teacherNo: 'X1',
      students: 3,
      courses: 3,
      renewed: 2,
      rate: 66.7,
      remainingHours: 60,
      consumeHours: 30,
      sessions: 12,
      hoursPerStudent: 20,
    },
    {
      teacher: '谢海军',
      teacherNo: 'X2',
      students: 1,
      courses: 1,
      renewed: 0,
      rate: 0,
      remainingHours: 5,
      consumeHours: 0,
      sessions: 0,
      hoursPerStudent: 5,
    },
  ],
};

const RECON_CENTER = {
  month: '2026-12',
  months: ['2026-12', '2026-11'],
  generatedAt: '2026-12-24T09:00:00+08:00',
  checks: [
    {
      key: 'cashflow_facts',
      title: '现金流月表 ↔ 月度指标事实',
      question: '两条落库路径是否一致？',
      status: 'matched',
      summary: '现金流四项金额全部对上，只说明两条落库路径一致。',
      left: { label: '本地现金流月表', source: 'renewal_ops_cashflow_month', asOf: '2026-12-20' },
      right: { label: '月度指标事实', source: 'rptXhCashflowOrgViewMon', asOf: '2026-12-20' },
      metrics: [
        { key: 'total', label: '现金流合计', unit: '元', left: 3827743, right: 3827743, delta: 0, state: 'matched' },
      ],
      caveats: ['只核对已入库快照。'],
    },
  ],
  hours: {
    sources: [],
    monthlyComparison: {
      left: 1274.68,
      right: 1213,
      delta: 61.68,
      status: 'different',
      message: '统计范围与截止时点不同，差额待核实，不互相覆盖。',
    },
  },
  notes: ['不同口径不强行配平，只读本地快照。'],
};
const PERF_RECON = {
  reportId: 3,
  perfTotal: 100000,
  subjectRenewedHours: 0,
  lines: [
    {
      tier: 'strict',
      label: '业绩合计（续费合同业绩）',
      amount: 100000,
      evidence: ['个人业绩统计 20 行 · 全额计入 KPI'],
    },
    { tier: 'explained', label: '预存转化', amount: 6000, evidence: ['上月预存转续费 12 笔 × 500 元'] },
    { tier: 'pending', label: '待确认差额', amount: 94000, evidence: ['不并入任一口径，等人工核对'] },
  ],
  pending: 94000,
  pendingFromPerf: 94000,
  gapBreakdown: [
    {
      kind: 'extra_product',
      student: '经营对账样例学生',
      person: '林碧桃',
      productType: '小班',
      amount: 7080,
      reason: '小班不在个性化计划内，属额外签约',
    },
  ],
  byProduct: [{ productType: '一对一', amount: 90000, contracts: 15 }],
  byPerson: [{ person: '郑淼林', personNo: 'X49763', amount: 90000, contracts: 15 }],
};

beforeEach(() => {
  // 默认批次的挑选依赖「当前月」，时间冻住才不会过了 2027-01 就整片变红
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T10:00:00+08:00'));
  get.mockReset();
  get.mockImplementation((path: string) => {
    if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: REPORTS });
    if (path.startsWith('/operations/overview')) return Promise.resolve({ overview: OVERVIEW });
    if (path.startsWith('/operations/income')) return Promise.resolve({ income: INCOME });
    if (path.startsWith('/operations/trend')) return Promise.resolve({ points: [], note: '' });
    if (path.startsWith('/operations/capacity-forecast')) return Promise.resolve({ forecast: null });
    if (path.startsWith('/renewal/analytics/insights'))
      return Promise.resolve({ insights: { teacher: TEACHER_CAPACITY } });
    if (path.startsWith('/operations/metrics')) {
      return Promise.resolve({
        board: {
          months: ['2026-12'],
          month: '2026-12',
          coverage: { ready: 0, total: 11 },
          groups: [],
        },
      });
    }
    if (path.startsWith('/operations/monthly')) return Promise.resolve({ board: BOARD });
    if (path.startsWith('/operations/reconciliation-center')) return Promise.resolve(RECON_CENTER);
    if (path.startsWith('/renewal/analytics/recon')) return Promise.resolve({ recon: PERF_RECON });
    if (path.startsWith('/teaching-data/batches')) return Promise.resolve({ batches: [] });
    return Promise.reject(new Error('unexpected: ' + path));
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('OperationsDashboard', () => {
  it('进来先选最新批次并落在经营总览，切到课时与产能才拉 overview', async () => {
    renderWithProviders(<OperationsDashboard />);
    expect(await screen.findByRole('tab', { name: '经营总览' })).toHaveAttribute('aria-selected', 'true');
    await openConsumption();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/overview?reportId=3'));
    expect(screen.getByRole('tab', { name: '课时与产能' })).toHaveAttribute('aria-selected', 'true');
    expect((await screen.findAllByText('80 h')).length).toBeGreaterThan(0);
    // 旧合同趋势不再服务营业收入页，也不再由页面预取
    expect(get.mock.calls.some((call) => String(call[0]).startsWith('/operations/trend'))).toBe(false);
  });

  it('课时与产能挂载目标预测，并把教师续科产能从续费页迁入，门槛仍可调', async () => {
    renderWithProviders(<OperationsDashboard />);
    await openConsumption();
    expect(await screen.findByText('教师续科与产能')).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/capacity-forecast?month=2026-12'));
    expect(get).toHaveBeenCalledWith('/renewal/analytics/insights?reportId=3');
    expect(screen.getByText(/当前账号还没有可用于预测的月度数据/)).toBeInTheDocument();
    expect(screen.queryByText('谢海军')).not.toBeInTheDocument();
    const minInput = screen.getByLabelText('教师带生下限');
    fireEvent.change(minInput, { target: { value: '1' } });
    expect(screen.getByText('谢海军')).toBeInTheDocument();
  });

  it('切到营业收入读取财务确认收入，不用合同业绩替代', async () => {
    renderWithProviders(<OperationsDashboard />);
    await openConsumption();
    await screen.findAllByText('80 h');
    await userEvent.click(screen.getByRole('tab', { name: '收入与回款' }));
    expect((await screen.findAllByText('49.55 万')).length).toBeGreaterThan(0);
    expect(screen.getByRole('note')).toHaveTextContent('财务确认口径');
    expect(screen.getByText(/2025-12 尚未同步/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/operations/income?month=2026-12');
    // overview 只服务课时与产能；财务收入走自己接口。
    await waitFor(() =>
      expect(get.mock.calls.filter((call) => String(call[0]).startsWith('/operations/overview'))).toHaveLength(1),
    );
  });

  it('后端报错时给出提示与重试', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: REPORTS });
      if (path.startsWith('/operations/overview')) return Promise.reject(new Error('经营看板读取失败'));
      return Promise.reject(new Error('unexpected: ' + path));
    });
    renderWithProviders(<OperationsDashboard />);
    await openConsumption();
    expect(await screen.findByRole('alert')).toHaveTextContent('经营看板读取失败');
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('第四个 tab 是教学服务 3S，不依赖批次，切换时只拉指标', async () => {
    renderWithProviders(
      <>
        <OperationsDashboard />
        <LocationProbe />
      </>,
    );
    await screen.findByRole('tab', { name: '经营总览' });
    // 等月度矩阵加载完、把锚定月份写回 URL 后再切页签（focusMonth 现在直接由 URL 派生）
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/monthly'));
    await waitFor(() => expect(screen.getByTestId('url-probe')).toHaveTextContent('month=2026-12'));
    await userEvent.click(screen.getByRole('tab', { name: '教学服务 3S' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/metrics?month=2026-12'));
    expect(screen.getByRole('tab', { name: '教学服务 3S' })).toHaveAttribute('aria-selected', 'true');
    // 指标是账号级的：切到 3S 不该再去拉这个批次的 overview
    expect(get.mock.calls.some((call) => String(call[0]).startsWith('/operations/overview'))).toBe(false);
  });

  it('没有批次时月度矩阵照样能看，只有排课与断档退回上传提示', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: [] });
      if (path.startsWith('/operations/monthly')) return Promise.resolve({ board: BOARD });
      return Promise.reject(new Error('unexpected: ' + path));
    });
    renderWithProviders(<OperationsDashboard />);
    // 矩阵走 BI 落库的数据，跟 Excel 批次无关：没批次也看得到
    expect(await screen.findByText('当月饱和度')).toBeInTheDocument();
    expect(screen.getByText(/排课与断档要按批次算/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /同步数据/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '数据同步中心' })[0]).toHaveAttribute('href', '/renewal/upload');
  });

  it('批次列表里既有上月又有当月时，默认选当月，不选最新上传的那条', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) {
        // 11 月是后补传的，排在列表第一个：按「最新上传」取就会落后一个月
        return Promise.resolve({
          reports: [
            {
              reportId: 9,
              fileName: '续费统计-11月.xlsx',
              statMonth: '2026-11',
              centerName: '小榄龙山学习中心',
              uploadedAt: '2026-12-08',
            },
            REPORTS[0],
          ],
        });
      }
      if (path.startsWith('/operations/overview')) return Promise.resolve({ overview: OVERVIEW });
      return Promise.reject(new Error('unexpected: ' + path));
    });
    renderWithProviders(<OperationsDashboard />);
    await openConsumption();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/overview?reportId=3'));
    expect(screen.getByRole('combobox', { name: '选择报表批次' })).toHaveValue('3');
    expect(screen.getByRole('option', { name: /12 月 · 当月|2026-12 · 当月/ })).toBeInTheDocument();
  });

  it('当月还没有批次时给一条提示，指向数据同步中心', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) {
        return Promise.resolve({
          reports: [
            {
              reportId: 9,
              fileName: '续费统计-11月.xlsx',
              statMonth: '2026-11',
              centerName: '小榄龙山学习中心',
              uploadedAt: '2026-12-08',
            },
          ],
        });
      }
      if (path.startsWith('/operations/overview')) return Promise.resolve({ overview: OVERVIEW });
      return Promise.reject(new Error('unexpected: ' + path));
    });
    renderWithProviders(<OperationsDashboard />);
    expect(await screen.findByText(/2026-12 还没有批次/)).toBeInTheDocument();
    expect(screen.getByText(/现在看的是 2026-11/)).toBeInTheDocument();
    expect(screen.getByText(/同步 2026-12 的 BI 数据/)).toBeInTheDocument();
  });

  it('学管综合台账 tab 独立读取自己的接口，不跟业绩批次下拉走', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: REPORTS });
      if (path.startsWith('/operations/monthly')) return Promise.resolve({ board: BOARD });
      if (path.startsWith('/operations/manager-ledger')) return Promise.resolve({ ledger: null });
      return Promise.reject(new Error('unexpected: ' + path));
    });
    renderWithProviders(<OperationsDashboard />);
    await screen.findByRole('combobox', { name: '选择报表批次' });
    await userEvent.click(screen.getByRole('tab', { name: '学管与排课' }));
    const groupTabs = await screen.findByRole('tablist', { name: '学管与排课视图' });
    await userEvent.click(within(groupTabs).getByRole('tab', { name: '学管综合台账' }));
    expect(await screen.findByRole('heading', { name: '学管综合管理台账' })).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/manager-ledger'));
    expect(screen.getByRole('tab', { name: '学管与排课' })).toHaveAttribute('aria-selected', 'true');
    expect(within(groupTabs).getByRole('tab', { name: '学管综合台账' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab', { selected: true })).toHaveLength(2);
    expect(screen.getByTestId('management-scope-note')).toHaveTextContent('不能直接相减');
    expect(screen.queryByRole('combobox', { name: '选择报表批次' })).toBeNull();
    expect(screen.getByText('还没有可用的学管台账')).toBeInTheDocument();
    expect(get.mock.calls.some((call) => String(call[0]).startsWith('/operations/overview'))).toBe(false);
  });

  it('余额排课缺口 tab 独立读取余额排课接口，不跟业绩批次下拉走', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: REPORTS });
      if (path.startsWith('/operations/monthly')) return Promise.resolve({ board: BOARD });
      if (path.startsWith('/operations/balance-plan')) return Promise.resolve({ board: null });
      return Promise.reject(new Error('unexpected: ' + path));
    });
    renderWithProviders(<OperationsDashboard />);
    await screen.findByRole('combobox', { name: '选择报表批次' });
    await userEvent.click(screen.getByRole('tab', { name: '学管与排课' }));
    const groupTabs = await screen.findByRole('tablist', { name: '学管与排课视图' });
    await userEvent.click(within(groupTabs).getByRole('tab', { name: '余额排课缺口' }));
    expect(await screen.findByRole('heading', { name: '余额排课缺口' })).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/balance-plan'));
    expect(within(groupTabs).getByRole('tab', { name: '余额排课缺口' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '学管与排课' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('combobox', { name: '选择报表批次' })).toBeNull();
    expect(screen.getByText('还没有可核对的余额排课数据')).toBeInTheDocument();
    expect(get.mock.calls.some((call) => String(call[0]).startsWith('/operations/overview'))).toBe(false);
  });

  it('旧学管链接自动收进同一父页并还原子视图', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: REPORTS });
      if (path.startsWith('/operations/monthly')) return Promise.resolve({ board: BOARD });
      if (path.startsWith('/operations/weekly-risk')) return Promise.resolve({ risk: null });
      if (path.startsWith('/operations/manager-ledger')) return Promise.resolve({ ledger: null });
      return Promise.reject(new Error('unexpected: ' + path));
    });
    const first = renderWithProviders(<OperationsDashboard />, { route: '/operations?view=weekly' });
    expect(await screen.findByRole('tab', { name: '学管与排课' })).toHaveAttribute('aria-selected', 'true');
    const groupTabs = await screen.findByRole('tablist', { name: '学管与排课视图' });
    expect(within(groupTabs).getByRole('tab', { name: '单科周均调控' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/weekly-risk'));
    first.unmount();
    renderWithProviders(<OperationsDashboard />, { route: '/operations?view=ledger' });
    expect(await screen.findByRole('tab', { name: '学管与排课' })).toHaveAttribute('aria-selected', 'true');
    expect(
      within(await screen.findByRole('tablist', { name: '学管与排课视图' })).getByRole('tab', { name: '学管综合台账' }),
    ).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/manager-ledger'));
  });

  it('从 URL 锚定 11 月：总览、收入与 3S 都继承该月，摘要卡下钻写回月份', async () => {
    const base = get.getMockImplementation()!;
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly')) {
        const month = path.includes('month=2026-11') ? '2026-11' : '2026-12';
        return Promise.resolve({
          board: { ...BOARD, month, revenue: { ...BOARD.revenue, month }, cashflow: { ...BOARD.cashflow, month } },
        });
      }
      if (path.startsWith('/operations/income')) {
        const month = path.includes('month=2026-11') ? '2026-11' : '2026-12';
        return Promise.resolve({ income: { ...INCOME, month } });
      }
      if (path.startsWith('/operations/metrics')) {
        return Promise.resolve({
          board: { months: ['2026-11'], month: '2026-11', coverage: { ready: 0, total: 11 }, groups: [] },
        });
      }
      return base(path);
    });
    renderWithProviders(
      <>
        <OperationsDashboard />
        <LocationProbe />
      </>,
      { route: '/operations?view=business&month=2026-11' },
    );
    const revenueCard = await screen.findByRole('button', { name: '查看 营业收入 · 2026-11 明细' });
    expect(get).toHaveBeenCalledWith('/operations/monthly?month=2026-11');
    expect(screen.getByTestId('ops-period-context')).toHaveTextContent('2026-11');
    await userEvent.click(revenueCard);
    expect(await screen.findByText(/财务确认口径/)).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/income?month=2026-11'));
    expect(screen.getByTestId('url-probe')).toHaveTextContent('view=revenue');
    expect(screen.getByTestId('url-probe')).toHaveTextContent('month=2026-11');
    await userEvent.click(screen.getByRole('tab', { name: '教学服务 3S' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/metrics?month=2026-11'));
    await userEvent.click(screen.getByRole('tab', { name: '经营总览' }));
    await userEvent.click(await screen.findByRole('button', { name: '查看 现金流 · 按产品 · 2026-11 明细' }));
    expect(screen.getByTestId('url-probe')).toHaveTextContent('/renewal?view=manager&month=2026-11');
  });

  it('学管与排课下可直接进入履约地图，只读取逐节履约接口', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) return Promise.resolve({ reports: REPORTS });
      if (path.startsWith('/operations/monthly')) return Promise.resolve({ board: BOARD });
      if (path.startsWith('/operations/fulfillment-map')) return Promise.resolve({ map: null, months: [] });
      return Promise.reject(new Error('unexpected: ' + path));
    });
    renderWithProviders(<OperationsDashboard />);
    await screen.findByRole('combobox', { name: '选择报表批次' });
    await userEvent.click(screen.getByRole('tab', { name: '学管与排课' }));
    const groupTabs = await screen.findByRole('tablist', { name: '学管与排课视图' });
    await userEvent.click(within(groupTabs).getByRole('tab', { name: '履约地图' }));
    expect(await screen.findByRole('heading', { name: '排课—考勤—扣费履约地图' })).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/fulfillment-map'));
    expect(within(groupTabs).getByRole('tab', { name: '履约地图' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('management-scope-note')).toHaveTextContent('不等同财务月结');
    expect(await screen.findByText('还没有逐节考勤快照')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '选择报表批次' })).toBeNull();
    expect(get.mock.calls.some((call) => String(call[0]).startsWith('/operations/overview'))).toBe(false);
  });

  it('口径对账页签继承总览月份，自动核对与所选批次的业绩核销同页但各读各的接口', async () => {
    renderWithProviders(
      <>
        <OperationsDashboard />
        <LocationProbe />
      </>,
    );
    const revenueCard = await screen.findByRole('button', { name: '查看 营业收入 · 2026-12 明细' });
    expect(revenueCard).toBeInTheDocument();
    // 等总览把锚定月份写回 URL 再切页签，否则口径对账会拿到还没锚定的月份
    await waitFor(() => expect(screen.getByTestId('url-probe')).toHaveTextContent('month=2026-12'));
    await userEvent.click(screen.getByRole('tab', { name: '口径对账' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: '口径对账' })).toHaveAttribute('aria-selected', 'true'));
    expect(await screen.findByTestId('recon-status-counts')).toHaveTextContent(
      '1 项自动核对：1 项对得上 · 0 项有差异 · 0 项缺数据',
    );
    expect(get).toHaveBeenCalledWith('/operations/reconciliation-center?month=2026-12');
    expect(get).toHaveBeenCalledWith('/renewal/analytics/recon?reportId=3');
    expect(await screen.findByText('经营对账样例学生')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '选择报表批次' })).toBeInTheDocument();
    expect(screen.getByTestId('ops-period-context')).toHaveTextContent('2026-12');
    expect(screen.getByTestId('url-probe')).toHaveTextContent('view=reconciliation');
    // 页签只读核对，不自动触发同步，也不拉其他经营概览明细。
    expect(get.mock.calls.some((call) => String(call[0]).startsWith('/operations/overview'))).toBe(false);
    expect(get.mock.calls.some((call) => /\/operations\/data\/sync/.test(String(call[0])))).toBe(false);
  });
});
