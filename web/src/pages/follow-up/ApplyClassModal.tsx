import { Users } from 'lucide-react';
import Modal from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import type { FormState } from './followUpCore';
import type { FollowUpClassmate } from '../../types/index';

interface ApplyClassModalProps {
  open: boolean;
  onClose: () => void;
  classmates: FollowUpClassmate[];
  loadingClassmates: boolean;
  applyingClass: boolean;
  copyTopic: boolean;
  copyPerformance: boolean;
  copyContent: boolean;
  copyMastery: boolean;
  form: FormState;
  content: string;
  onCopyTopic: (v: boolean) => void;
  onCopyPerformance: (v: boolean) => void;
  onCopyContent: (v: boolean) => void;
  onCopyMastery: (v: boolean) => void;
  onApply: () => void;
}

/** 「套用到同班同学」弹窗：勾选要复制的字段，确认后批量套用给同年级·学科·学期的同学 */
export function ApplyClassModal({
  open,
  onClose,
  classmates,
  loadingClassmates,
  applyingClass,
  copyTopic,
  copyPerformance,
  copyContent,
  copyMastery,
  form,
  content,
  onCopyTopic,
  onCopyPerformance,
  onCopyContent,
  onCopyMastery,
  onApply,
}: ApplyClassModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="套用到同班同学"
      description="同一个班（同年级·学科·学期）的学生，回访的「课程主题」「课堂表现」「回访内容」高度相似。写好一份后批量套用，再逐个微调个性部分，省去重复写。"
      size="md"
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {classmates.length > 0 ? `将套用到 ${classmates.length} 位同班同学` : '没有同班同学'}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              取消
            </Button>
            <Button
              icon={<Users className="h-4 w-4" />}
              disabled={classmates.length === 0 || (!copyTopic && !copyPerformance && !copyContent && !copyMastery)}
              loading={applyingClass}
              onClick={onApply}
            >
              套用
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 选要套用哪部分 */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">选择要套用的部分</p>
          <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-500"
              checked={copyTopic}
              onChange={(e) => onCopyTopic(e.target.checked)}
              disabled={!form.topic.trim()}
            />
            <span className="flex-1">
              <span className="block text-sm text-slate-700 dark:text-slate-200">课程主题</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                {form.topic.trim() ? '把这份主题套用过去' : '本回访主题为空，无可套用'}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-500"
              checked={copyPerformance}
              onChange={(e) => onCopyPerformance(e.target.checked)}
              disabled={!form.performance.trim()}
            />
            <span className="flex-1">
              <span className="block text-sm text-slate-700 dark:text-slate-200">课堂表现</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                {form.performance.trim() ? '把这份表现套用过去' : '本回访表现为空，无可套用'}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-500"
              checked={copyContent}
              onChange={(e) => onCopyContent(e.target.checked)}
              disabled={!content.trim()}
            />
            <span className="flex-1">
              <span className="block text-sm text-slate-700 dark:text-slate-200">回访内容</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                {content.trim() ? '把这份内容套用过去' : '本回访内容为空，无可套用'}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-500"
              checked={copyMastery}
              onChange={(e) => onCopyMastery(e.target.checked)}
              disabled={!form.mastery.trim()}
            />
            <span className="flex-1">
              <span className="block text-sm text-slate-700 dark:text-slate-200">掌握程度</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                {form.mastery.trim() ? '把这份掌握程度套用过去' : '本回访掌握程度为空，无可套用'}
              </span>
            </span>
          </label>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            图片/学生姓名/年级学科等各自不同的字段不会被套用。
          </p>
        </div>

        {/* 同班同学列表 */}
        <div>
          <p className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">同班同学</p>
          {loadingClassmates ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">查询中…</p>
          ) : classmates.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              没有同班同学。只有同年级·学科·学期的回访才会出现在这里。
            </p>
          ) : (
            <ul className="max-h-40 space-y-1 overflow-auto">
              {classmates.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900/50 px-2.5 py-1.5 text-xs"
                >
                  <span className="text-slate-700 dark:text-slate-200">{c.studentName}</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {c.hasTopic ? '有主题' : '无主题'} · {c.hasPerformance ? '有表现' : '无表现'} ·{' '}
                    {c.hasContent ? '有内容' : '无内容'} · {c.hasMastery ? '有掌握' : '无掌握'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
