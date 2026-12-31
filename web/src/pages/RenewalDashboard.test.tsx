import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RenewalDashboard from './RenewalDashboard';
import { Link, useNavigate } from 'react-router-dom';
import { renderWithProviders } from '../test/test-utils';
import { api } from '../api/client';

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
    request: vi.fn((path: string) =>
      path.includes('/ai-metrics/spend')
        ? Promise.resolve({ monthSpentCny: 0, todaySpentCny: 0 })
        : Promise.reject(new Error('unexpected request: ' + path)),
    ),
  },
}));

const get = api.get as Mock;

/** BI 大板的取数契约：一个 overview 覆盖预存 / 续生 / 续科 / 续费合同业绩四段。 */
const BI_OVERVIEW = {
  funnel: {
    base: 40,
    renewed: 22,
    rate: 55,
    classLast1: 34,
    classLast2: 36,
    byManager: [
      { key: '李学管', base: 25, renewed: 16, rate: 64 },
      { key: '王学管', base: 15, renewed: 6, rate: 40 },
    ],
    byGrade: [
      { key: '初三', base: 20, renewed: 12, rate: 60 },
      { key: '初二', base: 12, renewed: 7, rate: 58.3 },
      { key: '初一', base: 8, renewed: 3, rate: 37.5 },
    ],
  },
  deposit: {
    coupons: 12,
    amount: 6000,
    paidCount: 9,
    paidAmount: 4500,
    usedCount: 2,
    usedAmount: 1000,
    linkedStudents: 11,
    matchedStudents: 9,
    matchedRenewed: 7,
    matchedRate: 77.8,
    nonDepositBase: 31,
    nonDepositRenewed: 15,
    nonDepositRate: 48.4,
    byEmployee: [{ employee: '王员工', coupons: 12, amount: 6000, paid: 9, used: 2 }],
    byIntendedGrade: [{ grade: '初二', coupons: 12, amount: 6000 }],
  },
  subject: {
    courses: 45,
    students: 32,
    purple: 18,
    green: 5,
    none: 22,
    unknown: 0,
    purpleStudents: 14,
    greenStudents: 4,
    depositCourses: 30,
    depositRenewed: 20,
    depositRate: 66.7,
    otherCourses: 15,
    otherRenewed: 3,
    otherRate: 20,
    bySubject: [
      { subject: '数学', courses: 25, purple: 12, green: 3, none: 10 },
      { subject: '英语', courses: 20, purple: 6, green: 2, none: 12 },
    ],
    byGrade: [
      { grade: '初三', courses: 30, purple: 14, green: 3, none: 13 },
      { grade: '初二', courses: 15, purple: 4, green: 2, none: 9 },
    ],
    byTeacher: [
      {
        teacher: '张老师',
        teacherNo: 'T001',
        courses: 25,
        purple: 12,
        green: 3,
        none: 10,
        unknown: 0,
        students: 20,
        renewedStudents: 11,
        rate: 48,
        studentRate: 55,
        remainingHours: 300,
        renewHours: 120,
      },
      {
        teacher: '王老师',
        teacherNo: 'T002',
        courses: 20,
        purple: 6,
        green: 2,
        none: 12,
        unknown: 0,
        students: 12,
        renewedStudents: 5,
        rate: 30,
        studentRate: 41.7,
        remainingHours: 180,
        renewHours: 40,
      },
      {
        teacher: '赵老师',
        teacherNo: 'T003',
        courses: 2,
        purple: 2,
        green: 0,
        none: 0,
        unknown: 0,
        students: 2,
        renewedStudents: 2,
        rate: 100,
        studentRate: 100,
        remainingHours: 24,
        renewHours: 12,
      },
    ],
  },
  cashflow: {
    total: 300000,
    task: 400000,
    completion: 75,
    contracts: 18,
    renewedStudents: 22,
    tutored: 40,
    perStudent: 7500,
    avgOrder: 16666.7,
    personalized: 300000,
    byProduct: [
      { product: '一对一', amount: 240000 },
      { product: '一对多', amount: 60000 },
    ],
    byManager: [
      {
        manager: '李学管',
        cashflow: 200000,
        task: 240000,
        completion: 83.3,
        contracts: 12,
        renewed: 16,
        perStudent: 8000,
      },
      {
        manager: '王学管',
        cashflow: 100000,
        task: 160000,
        completion: 62.5,
        contracts: 6,
        renewed: 6,
        perStudent: 6666.7,
      },
    ],
  },
  heatmap: {
    subject: {
      rows: ['初三', '初二'],
      cols: ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上'],
      cells: [
        { row: '初三', col: '0-24 小时', base: 20, renewed: 12, rate: 60 },
        { row: '初三', col: '24-40 小时', base: 10, renewed: 2, rate: 20 },
        { row: '初三', col: '40-60 小时', base: 5, renewed: 1, rate: 20 },
        { row: '初三', col: '60-80 小时', base: 4, renewed: 0, rate: 0 },
        { row: '初三', col: '80 小时以上', base: 2, renewed: 0, rate: 0 },
        { row: '初二', col: '0-24 小时', base: 9, renewed: 4, rate: 44.4 },
        { row: '初二', col: '24-40 小时', base: 6, renewed: 0, rate: 0 },
        { row: '初二', col: '40-60 小时', base: 3, renewed: 0, rate: 0 },
        { row: '初二', col: '60-80 小时', base: 2, renewed: 0, rate: 0 },
        { row: '初二', col: '80 小时以上', base: 1, renewed: 0, rate: 0 },
      ],
      rowTotals: [
        { row: '初三', base: 36, renewed: 14, rate: 38.9 },
        { row: '初二', base: 17, renewed: 4, rate: 23.5 },
      ],
    },
    student: {
      rows: ['初三', '初二'],
      cols: ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上'],
      cells: [
        { row: '初三', col: '0-24 小时', base: 12, renewed: 8, rate: 66.7 },
        { row: '初三', col: '24-40 小时', base: 8, renewed: 4, rate: 50 },
        { row: '初三', col: '40-60 小时', base: 5, renewed: 2, rate: 40 },
        { row: '初三', col: '60-80 小时', base: 4, renewed: 0, rate: 0 },
        { row: '初三', col: '80 小时以上', base: 2, renewed: 0, rate: 0 },
        { row: '初二', col: '0-24 小时', base: 7, renewed: 3, rate: 42.9 },
        { row: '初二', col: '24-40 小时', base: 5, renewed: 0, rate: 0 },
        { row: '初二', col: '40-60 小时', base: 3, renewed: 1, rate: 33.3 },
        { row: '初二', col: '60-80 小时', base: 2, renewed: 0, rate: 0 },
        { row: '初二', col: '80 小时以上', base: 1, renewed: 0, rate: 0 },
      ],
      rowTotals: [
        { row: '初三', base: 26, renewed: 12, rate: 46.2 },
        { row: '初二', base: 16, renewed: 4, rate: 25 },
      ],
    },
    note: '续科侧按单科剩余小时分档，续生侧按该生全部科次剩余小时合计分档；虚线格样本 < 5，仅供参考。',
  },
};

const RATE_STUDENTS = {
  rows: [
    {
      studentId: 'S001',
      studentName: '学生甲',
      managerName: '李学管',
      grade: '初二',
      courseProduct: '1对1',
      enrollDays: 120,
      classLast1: 4,
      classLast2: 6,
      renewed: true,
      sourceRow: 2,
    },
    {
      studentId: 'S002',
      studentName: '学生乙',
      managerName: '李学管',
      grade: '初三',
      courseProduct: '1对1',
      enrollDays: 60,
      classLast1: 0,
      classLast2: 2,
      renewed: false,
      sourceRow: 3,
    },
    {
      studentId: 'S003',
      studentName: '学生丙',
      managerName: '王学管',
      grade: '初一',
      courseProduct: '1对多',
      enrollDays: 30,
      classLast1: 3,
      classLast2: 3,
      renewed: false,
      sourceRow: 4,
    },
  ],
};

const SUBJECT_OVERVIEW = {
  reportId: 1,
  rows: [
    {
      studentId: 'S001',
      studentName: '学生甲',
      teacher: '张老师',
      teacherNo: 'T001',
      manager: '李学管',
      grade: '初二',
      subjectGroup: '数学组',
      subject: '数学',
      remainingHours: 12,
      remainingSegment: '12-24',
      lastMonthSubjectStatus: '在读',
      courseProduct: '1对1',
      subjectRenewed: 1,
      studentRenewed: 1,
      renewProduct: '1对1',
      renewHours: 20,
      color: 'purple',
      nameColor: 'purple',
      matchedStudent: true,
      sourceRow: 2,
    },
    {
      studentId: 'S002',
      studentName: '学生乙',
      teacher: '王老师',
      teacherNo: 'T002',
      manager: '李学管',
      grade: '初三',
      subjectGroup: '英语组',
      subject: '英语',
      remainingHours: 0,
      remainingSegment: '0-12',
      lastMonthSubjectStatus: '在读',
      courseProduct: '1对1',
      subjectRenewed: 0,
      studentRenewed: 1,
      renewProduct: '未知',
      renewHours: 0,
      color: 'green',
      nameColor: 'green',
      matchedStudent: true,
      sourceRow: 3,
    },
  ],
  summary: {
    rows: 2,
    students: 2,
    multiSubjectStudents: 0,
    purpleRows: 1,
    purpleStudents: 1,
    greenRows: 1,
    greenStudents: 1,
    noneRows: 0,
    unknownRows: 0,
    renewedStudents: 2,
    matchedStudents: 2,
  },
  bySubject: [
    { subject: '数学', rows: 1, purple: 1, green: 0, none: 0 },
    { subject: '英语', rows: 1, purple: 0, green: 1, none: 0 },
  ],
};

const DEPOSIT_OVERVIEW = {
  totalCoupons: 1,
  totalAmount: 500,
  paid: { count: 1, amount: 500 },
  unpaid: { count: 0, amount: 0 },
  cancelled: { count: 0, amount: 0 },
  unused: { count: 1, amount: 500 },
  used: { count: 0, amount: 0 },
  linkedStudents: 1,
  byIntendedGrade: [{ grade: '初二', count: 1, amount: 500 }],
  byPayStatus: [{ payStatus: '已支付', count: 1, amount: 500 }],
  rows: [
    {
      id: 1,
      employee: '王员工',
      amount: 500,
      createdAt: '2026-11-01',
      useStatus: '正常',
      useRefundAt: null,
      contractNo: null,
      payStatus: '已支付',
      studentId: 'S001',
      studentName: '学生甲',
      grade: '初一',
      intendedGrade: '初二',
      remark: null,
    },
  ],
};

function mockApi() {
  get.mockImplementation((path: string) => {
    if (path === '/renewal/reports') {
      return Promise.resolve({
        reports: [
          {
            reportId: 1,
            fileName: 'test.xlsx',
            fileSize: 1000,
            statMonth: '2026-12',
            centerName: '测试中心',
            rowCount: 100,
            errorCount: 0,
            status: 'committed',
            uploadedAt: '2026-12-01T10:00:00Z',
          },
        ],
      });
    }
    if (path.includes('/renewal/analytics/bi')) {
      return Promise.resolve({ overview: BI_OVERVIEW });
    }
    if (path.includes('/renewal/analytics/rate-students')) {
      return Promise.resolve({ rows: RATE_STUDENTS.rows });
    }
    if (path.includes('/renewal/analytics/subject-renewal')) {
      return Promise.resolve({ overview: SUBJECT_OVERVIEW });
    }
    if (path.includes('/renewal/analytics/centers')) {
      return Promise.resolve({ centers: [{ id: 1, name: '测试中心' }] });
    }
    if (path.includes('/renewal/analytics/window')) {
      return Promise.resolve({ rows: [] });
    }
    if (path.includes('/renewal/analytics/deposit-overview')) {
      return Promise.resolve({ overview: DEPOSIT_OVERVIEW });
    }
    if (path.includes('/renewal/analytics/stat-months')) {
      return Promise.resolve({ months: ['2026-12'] });
    }
    if (path.includes('/renewal/analytics/multi-period')) {
      return Promise.resolve({
        comparison: {
          periods: [
            {
              reportId: 2,
              statMonth: '2026-11',
              centerName: '测试中心',
              uploadedAt: '2026-12-01T10:00:00Z',
              totalStudents: 38,
              prepaidCount: 20,
              renewedCount: 14,
              prepaidRate: 52.6,
              renewedRate: 36.8,
              teacherCount: 5,
              incentiveGap: 4,
            },
            {
              reportId: 1,
              statMonth: '2026-12',
              centerName: '测试中心',
              uploadedAt: '2026-12-02T10:00:00Z',
              totalStudents: 40,
              prepaidCount: 24,
              renewedCount: 22,
              prepaidRate: 60,
              renewedRate: 55,
              teacherCount: 5,
              incentiveGap: 6,
            },
          ],
          trends: { totalStudents: [38, 40], prepaidRate: [52.6, 60], renewedRate: [36.8, 55], lostRate: [0, 0] },
        },
      });
    }
    return Promise.reject(new Error('unexpected ' + path));
  });
}

function reportSelect() {
  return screen.getByRole('combobox', { name: '选择统计月' });
}

/** 漏斗带在三个视图都在，用它当「数据已落地」的锚点（带子只在 overview 到手后渲染）。 */
function expectPipelineReady() {
  return waitFor(() => expect(screen.getAllByText('01').length).toBeGreaterThan(0));
}

beforeEach(() => {
  get.mockReset();
  mockApi();
  localStorage.clear();
});

describe('续费看板 · BI 大板骨架', () => {
  it('导航收敛为七个决策视图：行动、续生、续科、续费合同业绩、学管台账、预存与续费窗口', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(tabs).toEqual(['今日行动', '续生率', '续科率', '续费合同业绩', '学管台账', '停课复课', '预存', '续费窗口']);
    // 预存不再是独立 tab，它作为漏斗首段出现在带子里
    expect(screen.getAllByText('01').length).toBeGreaterThan(0);
    expect(screen.getAllByText('预存覆盖率').length).toBeGreaterThan(0);
  });

  it('显示报表选择器（已提交批次出现在下拉里）', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    await waitFor(() => expect(reportSelect()).toBeInTheDocument());
    await waitFor(() => expect(reportSelect().textContent).toContain('测试中心'));
  });

  // 同步完成后 reportId 不变（还是同一份报表），只按 reportId 取数的子组件会继续显示旧数
  it('点刷新会让 BI 大板重新取数，而不是只重拉报表列表', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    const biCalls = () => get.mock.calls.filter(([path]) => String(path).includes('/renewal/analytics/bi')).length;
    const before = biCalls();
    await userEvent.click(screen.getByRole('button', { name: /刷新/ }));
    await waitFor(() => expect(biCalls()).toBeGreaterThan(before));
  });
});

describe('续费看板 · 续生率', () => {
  it('续生率视图显示基线 / 已续 / 率 / 未续四张 KPI 与名单', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    expect(screen.getAllByText(/^55\.00%$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('40').length).toBeGreaterThan(0);
    expect(screen.getAllByText('22').length).toBeGreaterThan(0);
    expect(screen.getAllByText('18').length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText('续费名单')).toBeInTheDocument());
    expect(screen.getAllByText('学生甲').length).toBeGreaterThan(0);
  });

  it('预存 × 续生给出两段人群对比，而不是一个总率', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    expect(screen.getByText('预存 × 续生')).toBeInTheDocument();
    expect(screen.getByText('已预存学生')).toBeInTheDocument();
    expect(screen.getByText('未预存学生')).toBeInTheDocument();
    expect(screen.getAllByText(/^77\.80%$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^48\.40%$/).length).toBeGreaterThan(0);
  });

  it('名单筛选「未续」后只剩未续费学生', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    await user.click(screen.getByRole('button', { name: '未续' }));
    const rateList = screen.getByTestId('renewal-rate-list');
    await waitFor(() => expect(within(rateList).queryByText('学生甲')).not.toBeInTheDocument());
    expect(within(rateList).getAllByText('学生乙').length).toBeGreaterThan(0);
    expect(within(screen.getByTestId('renewed-unallocated-list')).getByText('学生甲')).toBeInTheDocument();
  });
});

describe('续费看板 · 续科率', () => {
  it('续科率视图按科次拆紫 / 绿 / 未续并保留染色规则说明', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    await user.click(screen.getByRole('tab', { name: '续科率' }));
    await waitFor(() => expect(screen.getByText('按科目')).toBeInTheDocument());
    expect(screen.getByText('染色规则')).toBeInTheDocument();
    // 40.0% = 18 / 45 科次
    expect(screen.getAllByText(/^40\.00%$/).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText('科次明细')).toBeInTheDocument());
    expect(screen.getAllByText('该科已续').length).toBeGreaterThan(0);
    expect(screen.getAllByText('本科未续·整生已续').length).toBeGreaterThan(0);
  });

  it('接口缺 nameColor 时按「未续」渲染，不把整页打白', async () => {
    const user = userEvent.setup();
    const base = get.getMockImplementation()!;
    get.mockImplementation((path: string) =>
      path.includes('/analytics/subject-renewal')
        ? Promise.resolve({
            overview: {
              ...SUBJECT_OVERVIEW,
              rows: [{ ...SUBJECT_OVERVIEW.rows[0], nameColor: undefined }],
              summary: {
                ...SUBJECT_OVERVIEW.summary,
                rows: 1,
                students: 1,
                greenRows: 0,
                greenStudents: 0,
                noneRows: 1,
              },
            },
          })
        : base(path),
    );
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    await user.click(screen.getByRole('tab', { name: '续科率' }));
    await waitFor(() => expect(screen.getByText('学生甲')).toBeInTheDocument());
    // 表头还在，说明组件没被异常卸载；缺字段的那行按「未续」显示
    expect(screen.getByText('染色规则')).toBeInTheDocument();
    expect(screen.getAllByText('未续').length).toBeGreaterThan(0);
  });

  it('续科率视图按学生口径给老师个人续科率，不看样本数量', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    await user.click(screen.getByRole('tab', { name: '续科率' }));
    await waitFor(() => expect(screen.getByText('老师续科率榜')).toBeInTheDocument());
    // 老师行能点开看科次，且工号跟着名字出现
    expect(screen.getAllByText('张老师').length).toBeGreaterThan(0);
    expect(screen.getByText('T001')).toBeInTheDocument();
    // 学生口径：张老师 11/20 = 55.00%（不是科次口径的 48.00%）
    expect(screen.getAllByText(/^55\.00%$/).length).toBeGreaterThan(0);
    // 2 科次 100% 的赵老师按学生口径 2/2=100% 且样本不弱化，应排榜首
    expect(screen.getAllByText(/^100\.00%$/).length).toBeGreaterThan(0);
    // 新口径不显示「样本少」/「只算样本≥5」提示
    expect(screen.queryByText('样本少')).not.toBeInTheDocument();
    expect(screen.queryByText(/只算样本/)).not.toBeInTheDocument();
  });
});

describe('续费看板 · 续费合同业绩', () => {
  it('续费合同业绩视图显示达成率、产品结构与学管明细', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    await user.click(screen.getByRole('tab', { name: '续费合同业绩' }));
    await waitFor(() => expect(screen.getByText('目标达成')).toBeInTheDocument());
    expect(screen.getAllByText(/^75\.00%$/).length).toBeGreaterThan(0);
    expect(screen.getByText('产品结构')).toBeInTheDocument();
    expect(screen.getByText('学管明细')).toBeInTheDocument();
    expect(screen.getAllByText('李学管').length).toBeGreaterThan(0);
  });

  it('个性化续费合同业绩（1对1 + 1对多）单独成卡，金额按万元保留 2 位小数', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    await user.click(screen.getByRole('tab', { name: '续费合同业绩' }));
    await waitFor(() => expect(screen.getByText('目标达成')).toBeInTheDocument());

    // 30.00 万 = 300000 元，两位小数；一位小数的「30.0 万」不许再出现
    expect(screen.getAllByText('30.00 万').length).toBeGreaterThan(1);
    expect(screen.queryByText('30.0 万')).toBeNull();
    // 学管档 KPI 卡叫「学管个性化业绩」；目标达成卡里改成学管业绩与退费率两个数
    expect(screen.getByText('学管个性化业绩')).toBeInTheDocument();
    expect(screen.getByText(/1对1 \+ 1对多 · 占学管现金流 100\.00%/)).toBeInTheDocument();
    // 上方看板的业绩一格也走两位小数
    // 顶部主值与未扣退费口径一致；达成率明确绑定扣退费净业绩
    expect(screen.getAllByText(/目标 40\.00 万 · 退费 0\.00 万（退费率/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/扣退费净业绩 30\.00 万 · 达成 75\.00%/).length).toBeGreaterThan(0);
    expect(screen.getByText('学管业绩（未扣退费）')).toBeInTheDocument();
  });
});

describe('续费看板 · 多期对比', () => {
  it('BI 大板不再提供多期对比入口（对比对象是教师统计表，大板里没有这张表）', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    expect(screen.queryAllByRole('button', { name: /多期对比/ })).toHaveLength(0);
  });

  it('多期趋势整块下线，不再请求 multi-period', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();
    expect(screen.queryAllByRole('button', { name: /多期趋势/ })).toHaveLength(0);
    expect(screen.queryByRole('region', { name: '多期趋势对比' })).toBeNull();
    const call = get.mock.calls.map((entry) => String(entry[0])).find((path) => path.includes('multi-period'));
    expect(call).toBeUndefined();
  });
});

describe('续费看板 · 年级 × 剩余课时热力图', () => {
  it('逐格给出比率与样本量，并写明课时厚度的结论方向', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();

    expect(screen.getAllByText('年级 × 剩余课时').length).toBeGreaterThan(0);
    expect(screen.getByTitle('初三 · 0-24 小时：12 人，命中 8 人')).toBeInTheDocument();
    expect(screen.getByTitle('初三 · 80 小时以上：2 人，命中 0 人')).toBeInTheDocument();
    expect(screen.getAllByText(/课时囤得越多越难续/).length).toBeGreaterThan(0);
  });
});

describe('续费看板 · 视图入 URL 与取数收敛', () => {
  it('URL 带 view=manager 时直接落在续费合同业绩', async () => {
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=manager' });
    await expectPipelineReady();
    expect(screen.getByRole('tab', { name: '续费合同业绩' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '续生率' })).toHaveAttribute('aria-selected', 'false');
  });

  it('旧链接 view=followup 由今日行动承接，view=capacity 由续费合同业绩承接', async () => {
    const first = renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=followup' });
    await waitFor(() => expect(screen.getByRole('tab', { name: '今日行动' })).toHaveAttribute('aria-selected', 'true'));
    first.unmount();
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=capacity' });
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: '续费合同业绩' })).toHaveAttribute('aria-selected', 'true'),
    );
  });

  it('URL 带 view=deposit 时不会被白名单打回续生率，直接落在预存', async () => {
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=deposit' });
    // 预存视图没有漏斗带，直接等它自己的 KPI 落地
    // 过程表不在五个主标签里，入口按钮自己显示当前位置
    await waitFor(() => expect(screen.getByRole('tab', { name: '预存' })).toHaveAttribute('aria-selected', 'true'));
    await waitFor(() => expect(screen.getByText('券面值总额')).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: '续生率' })).toHaveAttribute('aria-selected', 'false');
  });

  it('窗口行空时仍然渲染视窗组件自己的空态，而不是笼统的懒加载空态', async () => {
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=window' });
    await waitFor(() => expect(screen.getByText('本批次没有在册科次数据')).toBeInTheDocument());
    expect(screen.queryByText('这个月没有续费窗口数据')).not.toBeInTheDocument();
  });

  it('续费窗口接口返回 BI 来源时，把快照日透传给视图', async () => {
    const base = get.getMockImplementation()!;
    get.mockImplementation((path: string) => {
      if (path.includes('/renewal/analytics/window')) {
        return Promise.resolve({
          rows: [
            {
              studentName: '张三',
              studentId: 'S001',
              grade: '初一',
              school: '一中',
              subject: '数学',
              studentStatus: '在读',
              subjectStatus: '在读',
              manager: '王学管',
              managerNo: 'X001',
              remainingHours: 4,
              stopDate: null,
              firstEnrollDate: '2025-03-01',
            },
          ],
          source: { kind: 'bi', snapshotDate: '2026-12-18', fetchedAt: '2026-12-18T10:54:48.050Z' },
        });
      }
      return base(path);
    });
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=window' });
    expect(await screen.findByTestId('window-source')).toHaveTextContent('BI 余额快照 · 2026-12-18');
  });

  it('已退役的 Excel 窗口来源不再作为可信来源展示，只认 BI 来源徽标', async () => {
    const base = get.getMockImplementation()!;
    get.mockImplementation((path: string) => {
      if (path.includes('/renewal/analytics/window')) {
        return Promise.resolve({
          rows: [
            {
              studentName: '张三',
              studentId: 'S001',
              grade: '初一',
              school: '一中',
              subject: '数学',
              studentStatus: '在读',
              subjectStatus: '在读',
              manager: '王学管',
              managerNo: 'X001',
              remainingHours: 4,
              stopDate: null,
              firstEnrollDate: null,
            },
          ],
          source: { kind: 'excel', snapshotDate: null, fetchedAt: null },
        });
      }
      return base(path);
    });
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=window' });
    expect(await screen.findByText('剩余课时明细')).toBeInTheDocument();
    expect(screen.queryByTestId('window-source')).toBeNull();
    expect(screen.queryByText('本批次在册科次明细')).toBeNull();
  });

  it('预存明细按需加载：只拉预存接口，不预取续费窗口或 BI 大板', async () => {
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=deposit' });
    expect(await screen.findByText('券面值总额')).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/renewal/analytics/deposit-overview?reportId=1'));
    const paths = get.mock.calls.map((entry) => String(entry[0]));
    expect(paths.some((path) => path.includes('/analytics/window'))).toBe(false);
    expect(paths.some((path) => path.includes('/analytics/bi'))).toBe(false);
  });

  it('预存加载失败单独提示，点重试只重拉这一块', async () => {
    const base = get.getMockImplementation()!;
    let attempts = 0;
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/deposit-overview')) {
        attempts += 1;
        if (attempts === 1) return Promise.reject(new Error('预存接口超时'));
      }
      return base(path);
    });
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=deposit' });
    expect(await screen.findByRole('alert')).toHaveTextContent('预存接口超时');
    await userEvent.click(screen.getByRole('button', { name: '重试预存' }));
    expect(await screen.findByText('券面值总额')).toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('BI 三个视图不再预取 teacher-stats / group-compare 那五段旧接口', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectPipelineReady();

    const legacy = get.mock.calls
      .map((entry) => String(entry[0]))
      .filter((path) => /teacher-stats|group-compare|manager-perf|analytics\/funnel|student-status/.test(path));
    // 这五段是旧 tab 的取数，BI 三视图一个都不渲染它们，白拉约 54KB
    expect(legacy).toEqual([]);
  });

  it('从经营看板带 month 跳到续费合同业绩时，按统计月命中批次而不是取最新上传', async () => {
    const base = get.getMockImplementation()!;
    get.mockImplementation((path: string) => {
      if (path.startsWith('/renewal/reports')) {
        return Promise.resolve({
          reports: [
            {
              reportId: 9,
              fileName: '续费统计-11月.xlsx',
              fileSize: 1000,
              statMonth: '2026-11',
              centerName: '测试中心',
              rowCount: 100,
              errorCount: 0,
              status: 'committed',
              uploadedAt: '2026-12-08T10:00:00Z',
            },
            {
              reportId: 1,
              fileName: '续费统计-12月.xlsx',
              fileSize: 1000,
              statMonth: '2026-12',
              centerName: '测试中心',
              rowCount: 100,
              errorCount: 0,
              status: 'committed',
              uploadedAt: '2026-12-01T10:00:00Z',
            },
          ],
        });
      }
      return base(path);
    });
    renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=manager&month=2026-11' });
    await expectPipelineReady();
    expect(reportSelect()).toHaveValue('9');
    await waitFor(() =>
      expect(get.mock.calls.some((entry) => String(entry[0]).startsWith('/renewal/analytics/bi?reportId=9'))).toBe(
        true,
      ),
    );
    expect(get.mock.calls.some((entry) => String(entry[0]).startsWith('/renewal/analytics/bi?reportId=1'))).toBe(false);
    expect(screen.getByRole('tab', { name: '续费合同业绩' })).toHaveAttribute('aria-selected', 'true');
  });
});

function RenewalHistoryProbe() {
  const navigate = useNavigate();
  return (
    <div>
      <button type="button" onClick={() => navigate('/renewal?view=deposit')}>
        去预存
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        返回上一视图
      </button>
    </div>
  );
}

describe('续费看板 · 页签由 URL 驱动', () => {
  it('已在续费窗口时点侧栏「续费分析」（同 pathname 清空 query），回到默认的续生率页签', async () => {
    renderWithProviders(
      <>
        <RenewalDashboard />
        <Link to="/renewal">侧栏·续费分析</Link>
      </>,
      { route: '/renewal?view=window' },
    );
    expect(await screen.findByRole('tab', { name: '续费窗口' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('link', { name: '侧栏·续费分析' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: '续生率' })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('tab', { name: '续费窗口' })).toHaveAttribute('aria-selected', 'false');
  });

  it('浏览器后退回到续生率时，页签跟着 URL 走，不停留在上一视图', async () => {
    renderWithProviders(
      <>
        <RenewalDashboard />
        <RenewalHistoryProbe />
      </>,
      { route: '/renewal' },
    );
    expect(await screen.findByRole('tab', { name: '续生率' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('button', { name: '去预存' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: '预存' })).toHaveAttribute('aria-selected', 'true'));
    await userEvent.click(screen.getByRole('button', { name: '返回上一视图' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: '续生率' })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('tab', { name: '预存' })).toHaveAttribute('aria-selected', 'false');
  });

  it('换页签后回到页顶', async () => {
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 900 });
    try {
      renderWithProviders(<RenewalDashboard />, { route: '/renewal?view=window' });
      await screen.findByRole('tab', { name: '续费窗口' });
      await userEvent.click(screen.getByRole('tab', { name: '预存' }));
      await waitFor(() => expect(screen.getByRole('tab', { name: '预存' })).toHaveAttribute('aria-selected', 'true'));
      expect(scrollSpy).toHaveBeenCalledWith({ top: 0, left: 0 });
    } finally {
      Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
      scrollSpy.mockRestore();
    }
  });
});
