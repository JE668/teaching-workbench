import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

// Mock the store before importing the component
const mockStore: Record<string, unknown> = {
  monthlyBudget: 100,
  dailyBudget: 10,
  currentMonthSpent: 50,
  currentDaySpent: 3,
  warningThreshold: 0.8,
  alertThreshold: 1.0,
  monthlyUsagePercent: 0.9,
  dailyUsagePercent: 0.3,
  isWarning: false,
  isAlert: false,
  setBudget: vi.fn(),
  setDailyBudget: vi.fn(),
  setWarningThreshold: vi.fn(),
  setAlertThreshold: vi.fn(),
  resetDaily: vi.fn(),
  resetMonthly: vi.fn(),
  setCurrentMonthSpent: vi.fn(),
  setCurrentDaySpent: vi.fn(),
  reset: vi.fn(),
  syncFromServer: vi.fn(),
};

vi.mock('../../store', () => ({
  useAIBudgetStore: () => mockStore,
}));

// Mock api so the mount-time spend sync is a no-op
vi.mock('../../api/client', () => ({
  api: { request: vi.fn().mockResolvedValue({ monthSpentCny: 0, todaySpentCny: 0 }) },
}));

// Import the component after mocking
import AIBudgetAlert from './AIBudgetAlert';

function renderWithRouter(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      {ui}
    </MemoryRouter>
  );
}

const DISMISS_KEY = 'ai-budget-dismissed';

describe('AI 预算告警组件', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockStore.isWarning = false;
    mockStore.isAlert = false;
    mockStore.monthlyUsagePercent = 0.9;
  });

  it('使用率低于阈值时不渲染', () => {
    renderWithRouter(<AIBudgetAlert />);
    expect(screen.queryByText('预算预警')).not.toBeInTheDocument();
    expect(screen.queryByText('预算告警')).not.toBeInTheDocument();
  });

  it('达到预警阈值时显示预算预警', async () => {
    mockStore.isWarning = true;
    renderWithRouter(<AIBudgetAlert />);
    expect(screen.getByText('预算预警')).toBeInTheDocument();
    expect(screen.getByText(/已使用 90% 预算/)).toBeInTheDocument();
  });

  it('点击「暂时隐藏」后本地即时消失，且不整页刷新', async () => {
    mockStore.isWarning = true;
    const user = userEvent.setup();
    renderWithRouter(<AIBudgetAlert />);
    const btn = screen.getByLabelText('暂时隐藏');
    await user.click(btn);
    expect(screen.queryByText('预算预警')).not.toBeInTheDocument();

    const stored = JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}');
    expect(typeof stored['预算预警']).toBe('number');
    expect(stored['预算预警']).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
  });

  it('刷新页面（新实例）后仍保持隐藏，24 小时内不再出现', async () => {
    mockStore.isWarning = true;
    const user = userEvent.setup();
    const first = renderWithRouter(<AIBudgetAlert />);
    await user.click(screen.getByLabelText('暂时隐藏'));
    first.unmount();

    // 模拟刷新后重新挂载：localStorage 已写入，组件应保持隐藏
    renderWithRouter(<AIBudgetAlert />);
    expect(screen.queryByText('预算预警')).not.toBeInTheDocument();
  });

  it('隐藏到期后告警恢复显示', () => {
    mockStore.isWarning = true;
    localStorage.setItem(
      DISMISS_KEY,
      JSON.stringify({ 预算预警: Date.now() - 1000 })
    );
    renderWithRouter(<AIBudgetAlert />);
    expect(screen.getByText('预算预警')).toBeInTheDocument();
  });

  it('localStorage 里的隐藏记录是坏数据时不影响告警显示（不崩溃）', () => {
    mockStore.isWarning = true;
    localStorage.setItem(DISMISS_KEY, '{不是JSON');
    renderWithRouter(<AIBudgetAlert />);
    expect(screen.getByText('预算预警')).toBeInTheDocument();
  });
});