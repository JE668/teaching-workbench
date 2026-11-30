// 报告编辑：可就地编辑单元格 + 开关原子组件（自 ReportEdit.tsx 拆出，行为不变）
import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils';
import { cellInputCls } from './reportConstants';

/** 就地编辑的单元格：失焦时如果值变了才提交 */
export function CellInput({
  value,
  onCommit,
  type = 'text',
  list,
  placeholder,
  ariaLabel,
}: {
  value: string | number | null | undefined;
  onCommit: (next: string) => void;
  type?: string;
  list?: string[];
  placeholder?: string;
  ariaLabel?: string;
}) {
  const original = String(value ?? '');
  const [draft, setDraft] = useState(original);
  const focusedRef = useRef(false);

  // 聚焦（正在输入）时不接受远端值：跨设备草稿同步 / 后台 reload 推来新值
  // 若无条件覆盖，会把用户正打的字顶掉。失焦后由 onBlur 的 commit 走正常流程。
  useEffect(() => {
    if (focusedRef.current) return;
    setDraft(original);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original]);

  return (
    <input
      type={type}
      className={cellInputCls}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      list={list ? `list-${list.join()}` : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => { focusedRef.current = true; }}
      onBlur={() => {
        focusedRef.current = false;
        if (draft !== original) onCommit(draft);
      }}
    />
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-brand-300 dark:focus-visible:ring-brand-800/60',
        checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 transform rounded-full bg-white dark:bg-slate-900 shadow transition-transform duration-200',
          checked ? 'translate-x-6' : 'translate-x-1'
        )}
      />
    </button>
  );
}
