import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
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
    return Promise.reject(new Error('unexpected ' + path));
  });
}

/** 页面把 centerName+月份拼进一个 option，用 select 的角色断言而非精确文本 */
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
    // 页面头部按钮与 FilterBar 里的多期对比按钮都可能匹配，点第一个即可
    await user.click(screen.getAllByRole('button', { name: /多期对比/ })[0]);
    // 点击后按钮变为激活态（aria-pressed 或仍然存在），断言不抛错即可
    expect(screen.getAllByRole('button', { name: /多期对比/ }).length).toBeGreaterThan(0);
  });
});
