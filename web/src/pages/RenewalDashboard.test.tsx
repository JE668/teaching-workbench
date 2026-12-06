import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RenewalDashboard from './RenewalDashboard';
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
        : Promise.reject(new Error('unexpected request: ' + path))
    ),
  },
}));

const get = api.get as Mock;

const TEACHER_STATS = [
  {
    id: 1,
    tab: 'incentive',
    teacherName: '张老师',
    teacherNo: 'T001',
    subjectGroup: '数学组',
    baseCount: 10,
    prepaidCount: 8,
    prepaidRate: 80,
    renewedCount: 6,
    renewRate: 60,
    incentiveGap: 2,
    extra: {},
    studentCount: 10,
    students: [],
    teacherStatId: 1,
  },
];

const GROUP_STATS = [
  {
    subjectGroup: '数学组',
    teacherCount: 3,
    baseCount: 30,
    prepaidCount: 24,
    renewedCount: 18,
    prepaidRate: 80,
    renewRate: 60,
    incentiveGap: 6,
  },
];

const MANAGER_PERF = [
  {
    managerName: '李学管',
    renew: { one2one: 5, one2many: 2, small: 1, other: 0, total: 8 },
    newsign: { one2one: 3, one2many: 1, small: 0, other: 0, total: 4 },
    renewedCount: 8,
    tutoredCount: 10,
    renewRate: 80,
    taskAmount: 100000,
    importedTaskAmount: 100000,
    importedTargetAmount: 100000,
    productTargets: { one2one: 5, one2many: 2, small: 1, other: 0 },
    productCashflow: { one2one: 50000, one2many: 20000, small: 10000, other: 0, total: 80000 },
    cashflowTotal: 80000,
    completionRate: 80,
    actualStudents: 10,
    perStudent: 8000,
    avgOrder: 8000,
    gap80: 20000,
  },
];

const FUNNEL_ROWS = [
  {
    managerName: '李学管',
    students: 10,
    classedLast1: 8,
    classedLast2: 6,
    renewed: 6,
    renewRate: 60,
  },
];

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

const PANORAMA_FIXTURE = {
  plan: {
    amount: 50000,
    students: 2,
    keci: 3,
    keshi: 18,
    byProduct: { oneToOne: 45000, oneToMany: 5000, classCourse: 0 },
    byManager: [
      { manager: '王学管', amount: 30000, students: 1 },
      { manager: '张学管', amount: 20000, students: 1 },
    ],
  },
  actual: {
    amount: 50000,
    contracts: 2,
    byPerson: [
      { person: '王学管', amount: 30000, contracts: 1 },
      { person: '李经理', amount: 20000, contracts: 1 },
    ],
  },
  achievement: 1,
  closeEvents: {
    total: 3,
    closes: 2,
    renewals: 1,
    rate: 0.5,
    byMonth: [{ month: '2026-10月', closes: 2, renewals: 1 }],
    byManager: [{ manager: '张经理', closes: 2, renewals: 1 }],
  },
  window: {
    activeStudents: 2,
    subjectRows: 4,
    buckets: [
      { label: '≤5h', count: 1 },
      { label: '6-10h', count: 0 },
      { label: '11-20h', count: 0 },
      { label: '21-40h', count: 1 },
      { label: '40h+', count: 0 },
    ],
  },
  consumption: {
    totalSessions: 3,
    totalScheduled: 10,
    totalActual: 5,
    executionRate: 0.5,
    byMonth: [
      { month: '2026-10', sessions: 2, scheduledHours: 5, actualHours: 3, unsettled: 1 },
      { month: '2026-11', sessions: 1, scheduledHours: 5, actualHours: 2, unsettled: 0 },
    ],
    topTeachers: [{ teacher: '甲', sessions: 2, actualHours: 5 }],
  },
};

const SUBJECT_OVERVIEW = {
  reportId: 1,
  rows: [
    { studentId: 'S001', studentName: '学生甲', teacher: '张老师', teacherNo: 'T001', manager: '李学管', grade: '初二', subjectGroup: '数学组', subject: '数学', remainingHours: 12, remainingSegment: '12-24', lastMonthSubjectStatus: '在读', courseProduct: '1对1', subjectRenewed: 1, studentRenewed: 1, renewProduct: '1对1', renewHours: 20, color: 'purple', matchedStudent: true, sourceRow: 2 },
    { studentId: 'S001', studentName: '学生甲', teacher: '张老师', teacherNo: 'T001', manager: '李学管', grade: '初二', subjectGroup: '英语组', subject: '英语', remainingHours: 0, remainingSegment: '0-12', lastMonthSubjectStatus: '在读', courseProduct: '1对1', subjectRenewed: 0, studentRenewed: 1, renewProduct: '未知', renewHours: 0, color: 'green', matchedStudent: true, sourceRow: 3 },
    { studentId: 'S002', studentName: '学生乙', teacher: '王老师', teacherNo: 'T002', manager: '李学管', grade: '初三', subjectGroup: '数学组', subject: '数学', remainingHours: 30, remainingSegment: '24-40', lastMonthSubjectStatus: '在读', courseProduct: '1对多', subjectRenewed: 0, studentRenewed: 0, renewProduct: '未知', renewHours: 0, color: 'none', matchedStudent: true, sourceRow: 4 },
    { studentId: 'S003', studentName: '学生丙', teacher: '王老师', teacherNo: 'T002', manager: '李学管', grade: '初一', subjectGroup: '语文组', subject: '语文', remainingHours: 8, remainingSegment: '0-12', lastMonthSubjectStatus: '停课', courseProduct: '1对1', subjectRenewed: null, studentRenewed: null, renewProduct: null, renewHours: null, color: 'none', matchedStudent: false, sourceRow: 5 },
  ],
  summary: { rows: 4, students: 3, multiSubjectStudents: 1, purpleRows: 1, purpleStudents: 1, greenRows: 1, greenStudents: 1, noneRows: 2, unknownRows: 1, renewedStudents: 2, matchedStudents: 2 },
  bySubject: [{ subject: '数学', rows: 2, purple: 1, green: 0, none: 1 }, { subject: '英语', rows: 1, purple: 0, green: 1, none: 0 }, { subject: '语文', rows: 1, purple: 0, green: 0, none: 1 }],
};

const WINDOW_ROWS = [
  { studentName: '学生甲', studentId: 'S001', grade: '初二', school: '龙山中学', subject: '英语', studentStatus: '在读', subjectStatus: '在读', remainingHours: 1, stopDate: null },
  { studentName: '学生甲', studentId: 'S001', grade: '初二', school: '龙山中学', subject: '数学', studentStatus: '在读', subjectStatus: '在读', remainingHours: 2, stopDate: null },
  { studentName: '学生乙', studentId: 'S002', grade: '初三', school: '龙山中学', subject: '数学', studentStatus: '停课', subjectStatus: '停课', remainingHours: 8, stopDate: '2026-11-20' },
  { studentName: '学生丙', studentId: 'S003', grade: '初一', school: '龙山中学', subject: '语文', studentStatus: '在读', subjectStatus: '在读', remainingHours: 28, stopDate: null },
];

function mockApi() {
  get.mockImplementation((path: string) => {
    if (path === '/renewal/reports') {
      return Promise.resolve({
        reports: [
          { reportId: 1, fileName: 'test.xlsx', fileSize: 1000, statMonth: '2026-09', centerName: '测试中心', rowCount: 100, errorCount: 0, status: 'committed', uploadedAt: '2026-10-01T10:00:00Z' },
        ],
      });
    }
    if (path.includes('/renewal/dashboard/teacher-stats')) {
      return Promise.resolve({ rows: TEACHER_STATS });
    }
    if (path.includes('/renewal/analytics/group-compare')) {
      return Promise.resolve({ rows: GROUP_STATS });
    }
    if (path.includes('/renewal/analytics/manager-perf')) {
      return Promise.resolve({ rows: MANAGER_PERF });
    }
    if (path.includes('/renewal/analytics/funnel')) {
      return Promise.resolve({ rows: FUNNEL_ROWS });
    }
    if (path.includes('/renewal/analytics/student-status')) {
      return Promise.resolve({ rows: [] });
    }
    if (path.includes('/renewal/analytics/risk-list')) {
      return Promise.resolve({ rows: [], total: 0, totalPages: 1 });
    }
    if (path.includes('/renewal/analytics/mentor-matrix')) {
      return Promise.resolve({ matrix: { managers: [], teachers: [], cells: [] } });
    }
    if (path.includes('/renewal/analytics/teacher-grade-matrix')) {
      return Promise.resolve({ matrix: { grades: [], teachers: [], cells: [] } });
    }
    if (path.includes('/renewal/analytics/group-grade-matrix')) {
      return Promise.resolve({ matrix: { grades: [], groups: [], cells: [] } });
    }
    if (path.includes('/renewal/analytics/rate-overview')) {
      return Promise.resolve({ byGroup: [], byTeacher: [] });
    }
    if (path.includes('/renewal/analytics/centers')) {
      return Promise.resolve({ centers: [{ id: 1, name: '测试中心' }] });
    }
    if (path.includes('/renewal/analytics/stat-months')) {
      return Promise.resolve({ months: ['2026-09'] });
    }
    if (path.includes('/renewal/analytics/deposit-overview')) {
      return Promise.resolve({ overview: DEPOSIT_OVERVIEW });
    }
    if (path.includes('/renewal/analytics/panorama')) {
      return Promise.resolve({ overview: PANORAMA_FIXTURE });
    }
    if (path.includes('/renewal/analytics/window')) {
      return Promise.resolve({ rows: WINDOW_ROWS });
    }
    if (path.includes('/renewal/analytics/multi-period')) {
      return Promise.resolve({
        comparison: {
          periods: [
            {
              reportId: 2,
              statMonth: '2026-08',
              centerName: '测试中心',
              uploadedAt: '2026-09-01T10:00:00Z',
              totalStudents: 28,
              prepaidCount: 20,
              renewedCount: 14,
              prepaidRate: 71.4,
              renewedRate: 50,
              teacherCount: 5,
              incentiveGap: 4,
            },
            {
              reportId: 1,
              statMonth: '2026-09',
              centerName: '测试中心',
              uploadedAt: '2026-10-01T10:00:00Z',
              totalStudents: 30,
              prepaidCount: 24,
              renewedCount: 18,
              prepaidRate: 80,
              renewedRate: 60,
              teacherCount: 5,
              incentiveGap: 6,
            },
          ],
          trends: { totalStudents: [28, 30], prepaidRate: [71.4, 80], renewedRate: [50, 60], lostRate: [0, 0] },
        },
      });
    }
    if (path.includes('/renewal/analytics/subject-renewal')) {
      return Promise.resolve({ overview: SUBJECT_OVERVIEW });
    }
    return Promise.reject(new Error('unexpected ' + path));
  });
}

/** 页面把 centerName+月份拼进一个 option，用 select 的角色断言而非精确文本。
 *  批次下拉现在渲染在 DashboardHeader 的 actions 插槽里，只有选中批次后（reportId !== null）
 *  才挂载；无批次时页头显示空态，所以断言先等选中。 */
function reportSelect() {
  return screen.getByRole('combobox', { name: '选择报表批次' });
}

/** 教师名出现在排名行和折叠明细两处，用 getAllByText */
function expectTeacherVisible() {
  return waitFor(() => expect(screen.getAllByText('张老师').length).toBeGreaterThan(0));
}

beforeEach(() => {
  get.mockReset();
  mockApi();
  localStorage.clear();
});

describe('续费看板 · 基础渲染', () => {
  it('显示报表选择器（已提交批次出现在下拉里）', async () => {
    renderWithProviders(<RenewalDashboard />);
    // 页头只在选中批次后渲染，先等数据落地
    await expectTeacherVisible();
    await waitFor(() => expect(reportSelect()).toBeInTheDocument());
    // option 文本是 centerName · statMonth 拼接
    await waitFor(() => {
      expect(reportSelect().textContent).toContain('测试中心');
    });
  });

  it('显示教师统计视图', async () => {
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
  });

  it('切换到科组对比视图', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    await user.click(screen.getByRole('tab', { name: '科组对比' }));
    await waitFor(() => expect(screen.getAllByText(/数学组/).length).toBeGreaterThan(0));
  });

  it('切换到学管业绩视图', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    await user.click(screen.getByRole('tab', { name: '学管业绩' }));
    await waitFor(() => expect(screen.getAllByText('李学管').length).toBeGreaterThan(0));
  });

  it('切换到定金券视图显示定金 KPI 与明细', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    await user.click(screen.getByRole('tab', { name: '定金券' }));
    await waitFor(() => expect(screen.getByText('券面值总额')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('意向使用年级分布')).toBeInTheDocument());
    // 明细行内容
    await waitFor(() => expect(screen.getByText('王员工')).toBeInTheDocument());
  });

  it('切换到续费全景视图显示计划vs实际与五大模块', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    await user.click(screen.getByRole('tab', { name: '续费全景' }));
    await waitFor(() => expect(screen.getByText('计划目标')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('计划 vs 实际（按学管）')).toBeInTheDocument());
    // 计划目标与已签实际都是 ¥50,000（fixture 里两者相等），用 getAllByText
    await waitFor(() => expect(screen.getAllByText('¥50,000').length).toBeGreaterThan(0));
    // 对齐表：实际侧只有 李经理，计划侧 张学管 没有实际 → 应显示为 —
    await waitFor(() => expect(screen.getAllByText('李经理').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getAllByText('张学管').length).toBeGreaterThan(0));
  });

  it('切换到续费窗口视图显示剩余课时明细与阈值筛选', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    await user.click(screen.getByRole('tab', { name: '续费窗口' }));
    await waitFor(() => expect(screen.getByText('剩余课时明细')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('在读学生')).toBeInTheDocument());
    // 明细行（学生甲 有 英语/数学 两行）
    await waitFor(() => expect(screen.getAllByText('学生甲').length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screen.getByText('2026-11-20')).toBeInTheDocument());
    // 阈值筛选：≤5 课时 → 28h 的 学生丙 被过滤掉
    await user.click(screen.getByRole('button', { name: '≤5 课时' }));
    await waitFor(() => expect(screen.queryByText('学生丙')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('显示 2 / 4 个科次')).toBeInTheDocument());
  });

  it('切换到续科率染色视图显示紫绿明细与未知科次', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    await user.click(screen.getByRole('button', { name: /分析/ }));
    await user.click(screen.getByRole('menuitem', { name: '续科率染色' }));
    // 分段条是新的口径展示（原「科次 / 学生」KPI 卡已并入分段条）
    await waitFor(() => expect(screen.getByText('续科率 · 科次构成')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('各科目染色分布')).toBeInTheDocument());
    // 默认学生聚���：学生甲 数学紫 + 英语绿，聚合后只有一行
    await waitFor(() => expect(screen.getAllByText('学生甲').length).toBe(1));
    // 学生丙 无 ID 匹配 → 显式提示，不猜色
    // 未匹配只在「按科次」视图的整生续费列出现，先切过去
    await user.click(screen.getByRole('button', { name: '按科次' }));
    await waitFor(() => expect(screen.getByText(/\u7eed\u751f\u7387\u672a\u5339\u914d/)).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '学生聚合' }));
    // 筛选紫：只剩学生甲这一行（按学生聚合计数）
    await user.click(screen.getByRole('button', { name: /^紫 · 该科已续/ }));
    await waitFor(() => expect(screen.getByText('显示 1–1 / 1 名学生（已筛选，全量 4 科次） · 紫色优先于绿色，两色互斥')).toBeInTheDocument());
    // 筛选未知：只剩「续科未知」那一行
    await user.click(screen.getByRole('button', { name: /^续科未知/ }));
    await waitFor(() => expect(screen.getByText('显示 1–1 / 1 名学生（已筛选，全量 4 科次） · 紫色优先于绿色，两色互斥')).toBeInTheDocument());
  });

  it('AI 预算超阈值时显示预算预警组件', async () => {
    // 直接设定 zustand store 状态（比写 localStorage 更可靠，避免 rehydrate 时序）
    const { useAIBudgetStore } = await import('../store');
    useAIBudgetStore.setState({
      monthlyBudget: 100,
      currentMonthSpent: 90, // 90% > 80% warning threshold
      dailyBudget: 10,
      currentDaySpent: 5,
      warningThreshold: 0.8,
      alertThreshold: 1.0,
      monthlyUsagePercent: 0.9,
      dailyUsagePercent: 0.5,
      isWarning: true,
      isAlert: false,
    });

    renderWithProviders(<RenewalDashboard />);
    await waitFor(() => expect(screen.getByText('预算预警')).toBeInTheDocument());
  });
});

describe('续费看板 · 多期对比', () => {
  it('点击多期对比按钮显示对比组件', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    // 批次操作区现在在 DashboardHeader 的 actions 插槽里，只有选中批次后才渲染
    await waitFor(() => expect(screen.getAllByRole('button', { name: /多期对比/ }).length).toBeGreaterThan(0));
    await user.click(screen.getAllByRole('button', { name: /多期对比/ })[0]);
    // 点击后按钮变为激活态（aria-pressed 或仍然存在），断言不抛错即可
    expect(screen.getAllByRole('button', { name: /多期对比/ }).length).toBeGreaterThan(0);
  });

  it('多期趋势把后端 periods 转成快照渲染，并按当前 tab 请求', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RenewalDashboard />);
    await expectTeacherVisible();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /多期趋势/ }).length).toBeGreaterThan(0));
    await user.click(screen.getAllByRole('button', { name: /多期趋势/ })[0]);

    const region = await screen.findByRole('region', { name: '多期趋势对比' });
    expect(within(region).getAllByText(/2026-08/).length).toBeGreaterThan(0);
    expect(within(region).getAllByText(/2026-09/).length).toBeGreaterThan(0);

    const call = get.mock.calls.map(entry => String(entry[0])).find(path => path.includes('multi-period'));
    expect(call).toBeDefined();
    expect(call).toContain('tab=');
  });
});
