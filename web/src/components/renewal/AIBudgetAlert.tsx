import { useEffect } from 'react';
import { AlertTriangle, Bell, X, Settings } from 'lucide-react';
import { useAIBudgetStore } from '../../store';
import { api } from '../../api/client';
import { cn } from '../../lib/utils';
import { Button } from '../ui/Button';
import { Card, CardBody } from '../ui/Card';

/**
 * AI 成本预算告警组件
 * - 显示当月/今日使用进度（挂载时从 /ai-metrics/spend 拉真实用量，失败静默沿用本地值）
 * - 超过阈值时显示预警/告警
 * - 支持一键跳转设置页调整预算
 */
export default function AIBudgetAlert() {
  const {
    monthlyBudget,
    dailyBudget,
    currentMonthSpent,
    currentDaySpent,
    monthlyUsagePercent,
    dailyUsagePercent,
    isWarning,
    isAlert,
    syncFromServer,
  } = useAIBudgetStore();

  // 挂载时同步一次服务端真实用量（token 估算口径）；失败静默——预算告警不该打扰主流程
  useEffect(() => {
    let alive = true;
    api
      .request<{ monthSpentCny: number; todaySpentCny: number }>('/ai-metrics/spend?days=31')
      .then((res) => {
        if (alive && res && typeof res.monthSpentCny === 'number') {
          syncFromServer(res.monthSpentCny, res.todaySpentCny ?? 0);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [syncFromServer]);

  // 计算进度条颜色
  const getProgressColor = (percent: number) => {
    if (percent >= 1) return 'bg-red-500';
    if (percent >= 0.8) return 'bg-amber-500';
    return 'bg-emerald-500';
  };

  const getStatusConfig = () => {
    if (isAlert) {
      return {
        icon: AlertTriangle,
        color: 'text-red-600',
        bg: 'bg-red-50 dark:bg-red-900/30 border-red-200 dark:border-red-900/50',
        title: '预算告警',
        message: '本月 AI 成本已达预算上限，建议暂停使用或调高预算。',
        actionLabel: '调整预算',
      };
    }
    if (isWarning) {
      return {
        icon: Bell,
        color: 'text-amber-600',
        bg: 'bg-amber-50 dark:bg-amber-900/30 border-amber-200 dark:border-amber-900/50',
        title: '预算预警',
        message: `本月 AI 成本已使用 ${Math.round(monthlyUsagePercent * 100)}% 预算，请注意控制。`,
        actionLabel: '查看详情',
      };
    }
    return null;
  };

  const status = getStatusConfig();
  if (!status) return null;

  const { icon: Icon, color, bg, title, message, actionLabel } = status;

  return (
    <Card className={cn('mb-4', bg)}>
      <CardBody className="p-4">
        <div className="flex items-start gap-3">
          <div className="flex-shrink-0 mt-0.5">
            <Icon className={cn('h-5 w-5', color)} />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{message}</p>

            {/* 进度条 */}
            <p className="text-[11px] text-slate-400 dark:text-slate-500">花费按 token 用量估算（/ai-metrics/spend），实际以服务商账单为准</p>
            <div className="mt-3 space-y-3">
              <div>
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
                  <span>本月预算</span>
                  <span>¥{currentMonthSpent.toFixed(2)} / ¥{monthlyBudget.toFixed(2)} ({Math.round(monthlyUsagePercent * 100)}%)</span>
                </div>
                <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.min(monthlyUsagePercent * 100, 100)}%`,
                      backgroundColor: getProgressColor(monthlyUsagePercent),
                    }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
                  <span>今日预算</span>
                  <span>¥{currentDaySpent.toFixed(2)} / ¥{dailyBudget.toFixed(2)} ({Math.round(dailyUsagePercent * 100)}%)</span>
                </div>
                <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.min(dailyUsagePercent * 100, 100)}%`,
                      backgroundColor: getProgressColor(dailyUsagePercent),
                    }}
                  />
                </div>
              </div>
            </div>

            {/* 操作按钮 */}
            <div className="mt-4 flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<Settings className="h-3.5 w-3.5" />}
                onClick={() => {
                  // 跳转设置页 AI 预算区域
                  window.location.href = '/settings#ai-budget';
                }}
              >
                {actionLabel}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={() => {
                  // 暂时隐藏：记录到 localStorage，24小时后恢复
                  const dismissed = JSON.parse(localStorage.getItem('ai-budget-dismissed') || '{}');
                  dismissed[status.title] = Date.now() + 24 * 60 * 60 * 1000;
                  localStorage.setItem('ai-budget-dismissed', JSON.stringify(dismissed));
                  // 这里简单刷新触发重新计算
                  window.location.reload();
                }}
                className="text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
                aria-label="暂时隐藏"
              />
            </div>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}