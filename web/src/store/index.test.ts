import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { useUIStore, useAIBudgetStore } from './index';

/**
 * store 测试直接操作 zustand 的 getState()，不经过 React。
 * 注意 zustand persist 中间件会把持久化字段写入 localStorage，
 * 因此每个用例前后都要清掉，避免用例间串扰。
 */
describe('Zustand Store', () => {
  beforeEach(() => {
    localStorage.clear();
    // 恢复到初始状态（zustand store 是模块级单例，手动重置）
    useAIBudgetStore.setState({
      monthlyBudget: 100,
      dailyBudget: 5,
      currentMonthSpent: 0,
      currentDaySpent: 0,
      warningThreshold: 0.8,
      alertThreshold: 1.0,
      monthlyUsagePercent: 0,
      dailyUsagePercent: 0,
      isWarning: false,
      isAlert: false,
    });
    useUIStore.setState({
      sidebarOpen: true,
      sidebarCollapsed: false,
      drawerOpen: false,
      paletteOpen: false,
      globalLoading: false,
      notificationPermission: 'unknown',
      preferences: {},
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  describe('UI 状态（useUIStore）', () => {
    it('默认侧边栏打开', () => {
      expect(useUIStore.getState().sidebarOpen).toBe(true);
    });

    it('切换侧边栏状态', () => {
      const { toggleSidebar, setSidebarOpen } = useUIStore.getState();
      expect(useUIStore.getState().sidebarOpen).toBe(true);
      toggleSidebar();
      expect(useUIStore.getState().sidebarOpen).toBe(false);
      setSidebarOpen(true);
      expect(useUIStore.getState().sidebarOpen).toBe(true);
    });

    it('抽屉开关', () => {
      const { setDrawerOpen } = useUIStore.getState();
      expect(useUIStore.getState().drawerOpen).toBe(false);
      setDrawerOpen(true);
      expect(useUIStore.getState().drawerOpen).toBe(true);
      setDrawerOpen(false);
      expect(useUIStore.getState().drawerOpen).toBe(false);
    });

    it('命令面板开关', () => {
      const { setPaletteOpen } = useUIStore.getState();
      expect(useUIStore.getState().paletteOpen).toBe(false);
      setPaletteOpen(true);
      expect(useUIStore.getState().paletteOpen).toBe(true);
    });

    it('侧边栏折叠开关', () => {
      const { toggleSidebarCollapsed } = useUIStore.getState();
      expect(useUIStore.getState().sidebarCollapsed).toBe(false);
      toggleSidebarCollapsed();
      expect(useUIStore.getState().sidebarCollapsed).toBe(true);
    });

    it('偏好设置写入 preferences', () => {
      const { setPreference } = useUIStore.getState();
      setPreference('pendingDays', 30);
      expect(useUIStore.getState().preferences.pendingDays).toBe(30);
    });
  });

  describe('AI 预算状态（useAIBudgetStore）', () => {
    it('默认预算值', () => {
      const state = useAIBudgetStore.getState();
      expect(state.monthlyBudget).toBe(100);
      expect(state.dailyBudget).toBe(5);
      expect(state.warningThreshold).toBe(0.8);
      expect(state.alertThreshold).toBe(1.0);
      expect(state.currentMonthSpent).toBe(0);
      expect(state.currentDaySpent).toBe(0);
      expect(state.isWarning).toBe(false);
      expect(state.isAlert).toBe(false);
    });

    it('addSpent 累计用量并重算使用率与告警位', () => {
      const { addSpent } = useAIBudgetStore.getState();
      addSpent(5.5);
      expect(useAIBudgetStore.getState().currentMonthSpent).toBe(5.5);
      expect(useAIBudgetStore.getState().currentDaySpent).toBe(5.5);
      expect(useAIBudgetStore.getState().monthlyUsagePercent).toBeCloseTo(0.055);
      addSpent(2.5);
      expect(useAIBudgetStore.getState().currentMonthSpent).toBe(8);
      expect(useAIBudgetStore.getState().currentDaySpent).toBe(8);
    });

    it('setBudget 更新月预算（签名为单个数字）', () => {
      const { setBudget } = useAIBudgetStore.getState();
      setBudget(200);
      expect(useAIBudgetStore.getState().monthlyBudget).toBe(200);
    });

    it('setDailyBudget 更新日预算', () => {
      const { setDailyBudget } = useAIBudgetStore.getState();
      setDailyBudget(20);
      expect(useAIBudgetStore.getState().dailyBudget).toBe(20);
    });

    it('重置今日用量（保留本月）', () => {
      const { addSpent, resetDaily } = useAIBudgetStore.getState();
      addSpent(10);
      resetDaily();
      expect(useAIBudgetStore.getState().currentDaySpent).toBe(0);
      expect(useAIBudgetStore.getState().currentMonthSpent).toBe(10);
    });

    it('重置本月用量（今日一并清零）', () => {
      const { addSpent, resetMonthly } = useAIBudgetStore.getState();
      addSpent(10);
      resetMonthly();
      expect(useAIBudgetStore.getState().currentMonthSpent).toBe(0);
      expect(useAIBudgetStore.getState().currentDaySpent).toBe(0);
      expect(useAIBudgetStore.getState().isWarning).toBe(false);
      expect(useAIBudgetStore.getState().isAlert).toBe(false);
    });

    it('达到预警阈值时 isWarning=true，达到告警阈值时 isAlert=true', () => {
      // 把日预算调到与场景匹配（否则花 80 会先把日用量顶到 16 倍直接触发告警）
      useAIBudgetStore.setState({ dailyBudget: 1000 });
      const { addSpent } = useAIBudgetStore.getState();
      // 月预算 100，预警 80%
      addSpent(80);
      expect(useAIBudgetStore.getState().monthlyUsagePercent).toBeCloseTo(0.8);
      expect(useAIBudgetStore.getState().isWarning).toBe(true);
      expect(useAIBudgetStore.getState().isAlert).toBe(false);
      addSpent(20); // 100%
      expect(useAIBudgetStore.getState().isWarning).toBe(true);
      expect(useAIBudgetStore.getState().isAlert).toBe(true);
    });

    it('日用量也参与预警判定', () => {
      const { addSpent } = useAIBudgetStore.getState();
      // 日预算 5，预警 80% → 花 4 元即预警
      addSpent(4);
      expect(useAIBudgetStore.getState().dailyUsagePercent).toBeCloseTo(0.8);
      expect(useAIBudgetStore.getState().isWarning).toBe(true);
    });

    it('setCurrentMonthSpent 直接设定本月用量并重算告警位', () => {
      const { setCurrentMonthSpent } = useAIBudgetStore.getState();
      setCurrentMonthSpent(100);
      const s = useAIBudgetStore.getState();
      expect(s.currentMonthSpent).toBe(100);
      expect(s.monthlyUsagePercent).toBeCloseTo(1.0);
      expect(s.isAlert).toBe(true);
    });

    it('阈值 setter 会被夹在 [0,1] 区间', () => {
      const { setWarningThreshold, setAlertThreshold } = useAIBudgetStore.getState();
      setWarningThreshold(2);
      expect(useAIBudgetStore.getState().warningThreshold).toBe(1);
      setAlertThreshold(-1);
      expect(useAIBudgetStore.getState().alertThreshold).toBe(0);
    });
  });

  describe('持久化', () => {
    it('预算状态持久化到 localStorage（key: ai-budget-store）', () => {
      useAIBudgetStore.getState().setBudget(200);
      const raw = localStorage.getItem('ai-budget-store');
      expect(raw).toBeTruthy();
      expect(JSON.parse(raw!).state.monthlyBudget).toBe(200);
    });

    it('UI 瞬态状态不持久化（partialize 只保留 sidebarCollapsed/preferences）', () => {
      useUIStore.getState().setSidebarOpen(false);
      useUIStore.getState().setPreference('pendingDays', 14);
      const raw = localStorage.getItem('ui-store');
      expect(raw).toBeTruthy();
      const persisted = JSON.parse(raw!).state;
      expect(persisted.sidebarOpen).toBeUndefined();
      expect(persisted.preferences.pendingDays).toBe(14);
    });
  });
});
