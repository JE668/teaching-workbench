import { Wifi, WifiOff, Sparkles, History } from 'lucide-react';
import { cn } from '../../lib/utils';
import { UnifiedDraftPanel } from '../../components/UnifiedDraftPanel';
import type { FormState } from './followUpCore';

interface FollowUpHeaderProps {
  connected: boolean;
  peerCount: number;
  providerLabel: string;
  historyOpen: boolean;
  onToggleHistory: () => void;
  savedFollowupId: number | null;
  form: FormState;
  onRestore: (content: FormState) => void;
}

/** 页面头部：标题 + 跨设备同步状态 + 模型标签 + 草稿历史按钮 + 统一草稿面板 */
export function FollowUpHeader({
  connected,
  peerCount,
  providerLabel,
  historyOpen,
  onToggleHistory,
  savedFollowupId,
  form,
  onRestore,
}: FollowUpHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">课后回访</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">填写课堂信息，AI 生成规范的课后反馈</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {/* 跨设备同步状态：让用户知道"手机上传的图会不会自动出现" */}
        <div
          data-testid="sync-status"
          title={peerCount > 0 ? '另一台设备也在编辑，改动会实时同步' : '已连接，在手机上打开同一地址即可实时联动'}
          className={cn(
            'flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs shadow-soft ring-1',
            !connected
              ? 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-100 dark:ring-slate-800'
              : peerCount > 0
                ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-emerald-200'
                : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 ring-slate-100 dark:ring-slate-800',
          )}
        >
          {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          <span className="font-medium">
            {!connected ? '同步已断开' : peerCount > 0 ? '已连接 ' + peerCount + ' 台设备' : '跨设备同步中'}
          </span>
        </div>

        <div className="flex items-center gap-2 rounded-xl bg-white dark:bg-slate-900 px-3.5 py-2 text-xs shadow-soft ring-1 ring-slate-100 dark:ring-slate-800">
          <Sparkles className="h-3.5 w-3.5 text-brand-500" />
          <span className="font-medium text-slate-600 dark:text-slate-300">{providerLabel}</span>
        </div>

        {/* 草稿历史按钮 */}
        <button
          type="button"
          onClick={onToggleHistory}
          className={cn(
            'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs shadow-soft ring-1 transition-all duration-200',
            historyOpen
              ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50 shadow-soft'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-100 dark:ring-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50',
          )}
          title={historyOpen ? '关闭历史面板' : '查看草稿历史（最近 20 条自动保存）'}
        >
          <History className="h-3.5 w-3.5" />
          <span className="font-medium">草稿历史</span>
        </button>
        <UnifiedDraftPanel
          entityType="followup"
          entityId={savedFollowupId}
          currentContent={form}
          autoSave
          disabled={!savedFollowupId}
          onRestore={onRestore}
        />
      </div>
    </div>
  );
}
