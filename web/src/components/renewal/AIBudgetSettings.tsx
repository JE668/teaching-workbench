import { DollarSign, Bell, RotateCcw, Save } from 'lucide-react';
import { useAIBudgetStore } from '../../store';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { useToast } from '../ui/Toast';

interface AIBudgetSettingsProps {
  className?: string;
}

export default function AIBudgetSettings({ className = '' }: AIBudgetSettingsProps) {
  const {
    monthlyBudget,
    dailyBudget,
    warningThreshold,
    alertThreshold,
    currentMonthSpent,
    currentDaySpent,
    setBudget,
    setDailyBudget,
    setWarningThreshold,
    setAlertThreshold,
    resetDaily,
    resetMonthly,
  } = useAIBudgetStore();

  const toast = useToast();

  const handleSave = () => {
    toast.success('预算设置已保存', '下次生成时生效');
  };

  const handleReset = (type: 'daily' | 'monthly') => {
    if (type === 'daily') {
      resetDaily();
      toast.success('今日用量已重置');
    } else {
      resetMonthly();
      toast.success('本月用量已重置');
    }
  };

  return (
    <Card className={className}>
      <CardHeader
        title="AI 成本预算控制"
        description="设置月度/日预算上限，超过阈值将在看板顶部显示预警。实际扣费以服务商账单为准。"
        icon={<DollarSign className="h-5 w-5" />}
      />
      <CardBody className="space-y-6 p-4">
        {/* 月度预算 */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 bg-slate-50/50 dark:bg-slate-900/40">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <DollarSign className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            月度预算
          </h3>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">月度预算上限（元）</label>
              <Input
                type="number"
                min="0"
                step="10"
                value={monthlyBudget}
                onChange={(e) => setBudget(Number(e.target.value) || 0)}
                placeholder="100"
                className="w-full max-w-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">本月已用</label>
              <div className="text-lg font-semibold text-slate-800 dark:text-slate-100">¥{currentMonthSpent.toFixed(2)}</div>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                使用进度：{Math.round((monthlyBudget > 0 ? currentMonthSpent / monthlyBudget : 0) * 100)}%
              </label>
              <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full transition-all duration-300 bg-emerald-500"
                  style={{
                    width: `${Math.min(monthlyBudget > 0 ? (currentMonthSpent / monthlyBudget) * 100 : 0, 100)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* 日预算 */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 bg-slate-50/50 dark:bg-slate-900/40">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <DollarSign className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            日预算
          </h3>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">日预算上限（元）</label>
              <Input
                type="number"
                min="0"
                step="1"
                value={dailyBudget}
                onChange={(e) => setDailyBudget(Number(e.target.value) || 0)}
                placeholder="10"
                className="w-full max-w-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">今日已用</label>
              <div className="text-lg font-semibold text-slate-800 dark:text-slate-100">¥{currentDaySpent.toFixed(2)}</div>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                使用进度：{Math.round((dailyBudget > 0 ? currentDaySpent / dailyBudget : 0) * 100)}%
              </label>
              <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full transition-all duration-300 bg-emerald-500"
                  style={{
                    width: `${Math.min(dailyBudget > 0 ? (currentDaySpent / dailyBudget) * 100 : 0, 100)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* 阈值设置 */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 bg-slate-50/50 dark:bg-slate-900/40">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <Bell className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            预警阈值
          </h3>
          <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
            当使用率达到阈值时，在续费看板顶部显示预警横幅。
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">预警阈值（预警横幅）</label>
              <Input
                type="number"
                min="0"
                max="1"
                step="0.05"
                value={warningThreshold}
                onChange={(e) => setWarningThreshold(Number(e.target.value) || 0)}
                placeholder="0.8"
                className="w-full max-w-xs"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">例：0.8 = 使用 80% 时显示预警</p>
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">告警阈值（强制提醒）</label>
              <Input
                type="number"
                min="0"
                max="1"
                step="0.05"
                value={alertThreshold}
                onChange={(e) => setAlertThreshold(Number(e.target.value) || 0)}
                placeholder="1.0"
                className="w-full max-w-xs"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">例：1.0 = 达 100% 时显示告警</p>
            </div>
          </div>
        </div>

        {/* 操作按钮 */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 dark:border-slate-700/60">
          <Button variant="secondary" icon={<Save className="h-4 w-4" />} onClick={handleSave}>
            保存设置
          </Button>
          <Button variant="outline" icon={<RotateCcw className="h-4 w-4" />} onClick={() => handleReset('daily')}>
            重置今日用量
          </Button>
          <Button variant="outline" icon={<RotateCcw className="h-4 w-4" />} onClick={() => handleReset('monthly')}>
            重置本月用量
          </Button>
          <span className="ml-auto text-xs text-slate-400 dark:text-slate-500">
            实际扣费以服务商账单为准，此处仅做本地预警提醒。
          </span>
        </div>
      </CardBody>
    </Card>
  );
}