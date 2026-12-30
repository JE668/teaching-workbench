import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ParentViewPushButton } from '../../components/ParentViewPushButton';
import {
  Copy,
  Share2,
  Check,
  Pencil,
  Save,
  MessageSquareText,
  Users,
  Link2,
  AlertCircle,
  Sparkles,
  Wand2,
  Loader2,
} from 'lucide-react';
import { cn } from '../../lib/utils';

export interface ResultCardProps {
  content: string;
  moduleCount: number;
  words: number;
  wordsOk: boolean;
  wordRange: { min: number; max: number };
  generating: boolean;
  elapsed: number;
  editing: boolean;
  draft: string;
  setContent: (v: string) => void;
  setDraft: (v: string) => void;
  setEditing: (v: boolean) => void;
  markLocalEdit: (field: string) => void;
  handleCopy: () => void;
  canShare: boolean;
  handleShare: () => void;
  createParentViewLink: (parentOpenId?: string) => Promise<boolean>;
  savedFollowupId: number | null;
  creatingParentView: boolean;
  openApplyClass: () => void;
  keepGoing: boolean;
  setKeepGoing: (v: boolean) => void;
  onSave: () => void;
  saving: boolean;
}

export function ResultCard({
  content,
  moduleCount,
  words,
  wordsOk,
  wordRange,
  generating,
  elapsed,
  editing,
  draft,
  setContent,
  setDraft,
  setEditing,
  markLocalEdit,
  handleCopy,
  canShare,
  handleShare,
  createParentViewLink,
  savedFollowupId,
  creatingParentView,
  openApplyClass,
  keepGoing,
  setKeepGoing,
  onSave,
  saving,
}: ResultCardProps) {
  return (
    <>
      {content ? (
        <Card className="animate-fade-up">
          <CardHeader
            title="回访内容"
            description={
              moduleCount > 1 ? moduleCount + ' 个板块 + 学生收获 · 课后任务' : '课堂内容 · 学生收获 · 课后任务'
            }
            icon={<MessageSquareText className="h-4 w-4" />}
            action={
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset',
                    wordsOk
                      ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 ring-emerald-200'
                      : 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 ring-amber-200',
                  )}
                >
                  {words} 字
                </span>
                {!generating && (
                  <>
                    <button
                      onClick={handleCopy}
                      title="复制全文"
                      className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </button>
                    {/* 手机：直接拉起系统分享 → 微信，省掉找会话的步骤与贴错人的风险 */}
                    {canShare && (
                      <button
                        onClick={() => handleShare()}
                        title="分享到微信等应用"
                        className="flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-200 dark:ring-brand-800/50 transition-colors hover:bg-brand-100 dark:hover:bg-brand-900/50"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        分享
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void createParentViewLink()}
                      disabled={!savedFollowupId || creatingParentView}
                      title={savedFollowupId ? '生成家长查阅链接并复制，有效期 30 天' : '请先保存回访，再生成家长链接'}
                      className="flex items-center gap-1 rounded-lg bg-violet-50 dark:bg-violet-900/40 px-2.5 py-1 text-xs font-medium text-violet-700 dark:text-violet-300 ring-1 ring-violet-200 transition-colors hover:bg-violet-100 dark:hover:bg-violet-900/40 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {creatingParentView ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5" />
                      )}
                      家长链接
                    </button>
                    <ParentViewPushButton
                      disabled={!savedFollowupId}
                      loading={creatingParentView}
                      onPush={createParentViewLink}
                    />
                    <button
                      onClick={() => void openApplyClass()}
                      title="把这份回访的主题/表现/内容套用到同班同学，再逐个微调"
                      className="flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-200 dark:ring-brand-800/50 transition-colors hover:bg-brand-100 dark:hover:bg-brand-900/50"
                    >
                      <Users className="h-3.5 w-3.5" />
                      套用到同班
                    </button>
                    <button
                      onClick={() => {
                        if (editing) {
                          // 点「完成」要把编辑结果合回 content，否则用户改了就白改了
                          setContent(draft.trim());
                        } else {
                          // 进入编辑时以当前内容为起点，而不是空白文本框
                          setDraft(content);
                        }
                        setEditing(!editing);
                      }}
                      className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      {editing ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                      {editing ? '完成' : '编辑'}
                    </button>
                  </>
                )}
              </div>
            }
          />
          <div className="p-5">
            {!wordsOk && !generating && (
              <div className="mb-3 flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-900/30 px-3.5 py-2.5 ring-1 ring-amber-100 dark:ring-amber-900/50">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  {`当前 ${words} 字，需 ${wordRange.min}–${wordRange.max} 字（${moduleCount} 个板块）可点击「重新生成」或手动编辑。`}
                </p>
              </div>
            )}
            {generating && (
              <div className="mb-3 flex items-center gap-2 text-xs text-brand-600">
                <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" />
                正在生成中，文字会实时出现…
              </div>
            )}
            {editing ? (
              <textarea
                value={draft}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                  // 跨设备同步：标记本地刚改过，3 秒内远端推送不覆盖这个字段
                  markLocalEdit('draft');
                  setDraft(e.target.value);
                }}
                rows={16}
                aria-label="课后回访内容"
                data-sync-field="draft"
                placeholder="在这里直接修改回访内容"
                className="w-full resize-none rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 text-sm leading-relaxed outline-none transition-all focus:border-brand-400 focus:ring-4 focus:ring-brand-500/10"
              />
            ) : (
              <div
                data-testid="generated-content"
                className="whitespace-pre-wrap rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3.5 text-sm leading-[1.9] text-slate-700 dark:text-slate-200 ring-1 ring-slate-100 dark:ring-slate-800"
              >
                {content}
              </div>
            )}
            <Button
              variant={wordsOk ? 'primary' : 'outline'}
              size="lg"
              className="mt-4 w-full"
              loading={saving}
              onClick={onSave}
              icon={!saving ? <Save className="h-4 w-4" /> : undefined}
            >
              {saving ? '保存中…' : wordsOk ? '保存并归档到学生档案' : '仍要保存（建议先调整字数）'}
            </Button>
            {/* 一天补写多份时，省掉"跳转→返回"的往返 */}
            <label className="mt-2.5 flex cursor-pointer items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <input
                type="checkbox"
                checked={keepGoing}
                onChange={(e) => setKeepGoing(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-brand-600 focus:ring-brand-500"
              />
              保存后继续填下一个学生（不跳转）
            </label>
          </div>
        </Card>
      ) : (
        <Card>
          <EmptyState
            icon={generating ? <Sparkles className="h-7 w-7 animate-pulse" /> : <Wand2 className="h-7 w-7" />}
            title={generating ? 'AI 正在撰写回访内容… ' + elapsed + 's' : '等待生成'}
            description={generating ? '正在分析课堂信息与图片，请稍候' : '填写左侧课堂信息后，点击上方按钮生成回访内容'}
          />
        </Card>
      )}
    </>
  );
}
