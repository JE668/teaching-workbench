'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

interface UIState {
  // 侧边栏状态
  sidebarOpen: boolean;
  sidebarCollapsed: boolean;
  setSidebarOpen: (open: boolean) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  toggleSidebarCollapsed: () => void;

  // 抽屉状态
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;

  // 命令面板
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;

  // 全局加载状态
  globalLoading: boolean;
  setGlobalLoading: (loading: boolean) => void;

  // 通知权限
  notificationPermission: NotificationPermission | 'unknown';
  setNotificationPermission: (perm: NotificationPermission) => void;

  // 偏好设置
  preferences: Record<string, any>;
  setPreference: (key: string, value: any) => void;
}

// AI 预算告警 store
interface AIBudgetState {
  monthlyBudget: number;
  dailyBudget: number;
  currentMonthSpent: number;
  currentDaySpent: number;
  warningThreshold: number; // 预警阈值 (0-1)
  alertThreshold: number; // 告警阈值 (0-1)

  // 计算属性
  monthlyUsagePercent: number;
  dailyUsagePercent: number;
  isWarning: boolean;
  isAlert: boolean;

  // 方法
  setBudget: (budget: number) => void;
  setDailyBudget: (budget: number) => void;
  setWarningThreshold: (threshold: number) => void;
  setAlertThreshold: (threshold: number) => void;
  addSpent: (amount: number) => void;
  resetDaily: () => void;
  resetMonthly: () => void;
  setCurrentMonthSpent: (spent: number) => void;
  setCurrentDaySpent: (spent: number) => void;
  /** 从后端 /ai-metrics/spend 拉取真实用量并同步（估算口径）；失败静默 */
  syncFromServer: (monthSpentCny: number, todaySpentCny: number) => void;
}

const defaultAIBudgetState = {
  monthlyBudget: 100, // 100 元/月
  dailyBudget: 5, // 5 元/日
  currentMonthSpent: 0,
  currentDaySpent: 0,
  warningThreshold: 0.8, // 80%
  alertThreshold: 1.0, // 100%
  monthlyUsagePercent: 0,
  dailyUsagePercent: 0,
  isWarning: false,
  isAlert: false,
};

export const useAIBudgetStore = create<AIBudgetState>()(
  persist(
    (set, get) => ({
      ...defaultAIBudgetState,

      setBudget: (monthlyBudget: number) => set({ monthlyBudget }),
      setDailyBudget: (dailyBudget: number) => set({ dailyBudget }),
      setWarningThreshold: (warningThreshold: number) =>
        set({ warningThreshold: Math.max(0, Math.min(1, warningThreshold)) }),
      setAlertThreshold: (alertThreshold: number) => set({ alertThreshold: Math.max(0, Math.min(1, alertThreshold)) }),

      addSpent: (amount: number) =>
        set((state) => {
          const newMonthSpent = state.currentMonthSpent + amount;
          const newDaySpent = state.currentDaySpent + amount;
          const monthlyUsagePercent = state.monthlyBudget > 0 ? newMonthSpent / state.monthlyBudget : 0;
          const dailyUsagePercent = state.dailyBudget > 0 ? newDaySpent / state.dailyBudget : 0;

          return {
            currentMonthSpent: newMonthSpent,
            currentDaySpent: newDaySpent,
            monthlyUsagePercent,
            dailyUsagePercent,
            isWarning: monthlyUsagePercent >= state.warningThreshold || dailyUsagePercent >= state.warningThreshold,
            isAlert: monthlyUsagePercent >= state.alertThreshold || dailyUsagePercent >= state.alertThreshold,
          };
        }),

      resetDaily: () =>
        set((state) => {
          return {
            currentDaySpent: 0,
            dailyUsagePercent: 0,
            isWarning: state.currentMonthSpent / state.monthlyBudget >= state.warningThreshold,
            isAlert: state.currentMonthSpent / state.monthlyBudget >= state.alertThreshold,
          };
        }),

      resetMonthly: () =>
        set((state) => ({
          currentMonthSpent: 0,
          currentDaySpent: 0,
          monthlyUsagePercent: 0,
          dailyUsagePercent: 0,
          isWarning: false,
          isAlert: false,
        })),

      setCurrentMonthSpent: (currentMonthSpent: number) =>
        set((state) => {
          const monthlyUsagePercent = state.monthlyBudget > 0 ? currentMonthSpent / state.monthlyBudget : 0;
          return {
            currentMonthSpent,
            monthlyUsagePercent,
            isWarning:
              monthlyUsagePercent >= state.warningThreshold || state.dailyUsagePercent >= state.warningThreshold,
            isAlert: monthlyUsagePercent >= state.alertThreshold || state.dailyUsagePercent >= state.alertThreshold,
          };
        }),

      setCurrentDaySpent: (currentDaySpent: number) =>
        set((state) => {
          const dailyUsagePercent = state.dailyBudget > 0 ? currentDaySpent / state.dailyBudget : 0;
          return {
            currentDaySpent,
            dailyUsagePercent,
            isWarning:
              state.monthlyUsagePercent >= state.warningThreshold || dailyUsagePercent >= state.warningThreshold,
            isAlert: state.monthlyUsagePercent >= state.alertThreshold || dailyUsagePercent >= state.alertThreshold,
          };
        }),

      // 服务端真实用量（按模型单价折算的估算值）整体覆盖本地计数：
      // 本地 addSpent 只是乐观增量，真实口径以后端 ai_metrics 汇总为准。
      syncFromServer: (monthSpentCny: number, todaySpentCny: number) =>
        set((state) => {
          const monthlyUsagePercent = state.monthlyBudget > 0 ? monthSpentCny / state.monthlyBudget : 0;
          const dailyUsagePercent = state.dailyBudget > 0 ? todaySpentCny / state.dailyBudget : 0;
          return {
            currentMonthSpent: monthSpentCny,
            currentDaySpent: todaySpentCny,
            monthlyUsagePercent,
            dailyUsagePercent,
            isWarning: monthlyUsagePercent >= state.warningThreshold || dailyUsagePercent >= state.warningThreshold,
            isAlert: monthlyUsagePercent >= state.alertThreshold || dailyUsagePercent >= state.alertThreshold,
          };
        }),

      reset: () => set(defaultAIBudgetState),
    }),
    {
      name: 'ai-budget-store',
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

export const useUIStore = create<UIState>()(
  persist(
    (set, get) => ({
      // 侧边栏
      sidebarOpen: true,
      sidebarCollapsed: false,
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
      toggleSidebarCollapsed: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),

      // 抽屉
      drawerOpen: false,
      setDrawerOpen: (open) => set({ drawerOpen: open }),

      // 命令面板
      paletteOpen: false,
      setPaletteOpen: (open) => set({ paletteOpen: open }),

      // 全局加载
      globalLoading: false,
      setGlobalLoading: (loading) => set({ globalLoading: loading }),

      // 通知权限
      notificationPermission: 'unknown',
      setNotificationPermission: (perm) => set({ notificationPermission: perm }),

      // 偏好设置
      preferences: {},
      setPreference: (key: string, value: unknown) =>
        set((state) => ({
          preferences: { ...state.preferences, [key]: value },
        })),
    }),
    {
      name: 'ui-store',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        preferences: state.preferences,
      }),
    },
  ),
);

// 选择器 hooks
export const useSidebar = () =>
  useUIStore((state) => ({
    sidebarOpen: state.sidebarOpen,
    sidebarCollapsed: state.sidebarCollapsed,
    setSidebarOpen: state.setSidebarOpen,
    setSidebarCollapsed: state.setSidebarCollapsed,
    toggleSidebar: state.toggleSidebar,
    toggleSidebarCollapsed: state.toggleSidebarCollapsed,
  }));

export const useDrawer = () =>
  useUIStore((state) => ({
    drawerOpen: state.drawerOpen,
    setDrawerOpen: state.setDrawerOpen,
  }));

export const usePalette = () =>
  useUIStore((state) => ({
    paletteOpen: state.paletteOpen,
    setPaletteOpen: state.setPaletteOpen,
  }));

export const useGlobalLoading = () =>
  useUIStore((state) => ({
    globalLoading: state.globalLoading,
    setGlobalLoading: state.setGlobalLoading,
  }));

export const usePreferences = () =>
  useUIStore((state) => ({
    preferences: state.preferences,
    setPreference: state.setPreference,
  }));
