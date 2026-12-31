'use client';

import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { cn } from '../../lib/utils';

interface DropdownMenuProps {
  children: React.ReactNode;
  trigger?: React.ReactNode;
}

const DROP_GAP = 6;

const DropdownMenu = ({ children, trigger }: DropdownMenuProps) => {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState<{ top: number; right: number } | null>(null);

  // 以触发器为锚点定位弹层（fixed + top/right 内联样式），滚动/缩放时跟随
  const positionMenu = React.useCallback(() => {
    const triggerEl = ref.current;
    if (!triggerEl) return;
    const r = triggerEl.getBoundingClientRect();
    setPos({
      top: r.bottom + DROP_GAP,
      right: Math.max(8, window.innerWidth - r.right),
    });
  }, []);

  const toggle = React.useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      if (next) positionMenu();
      return next;
    });
  }, [positionMenu]);

  React.useEffect(() => {
    if (!open) return;
    const onClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', positionMenu, true);
    window.addEventListener('resize', positionMenu);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', positionMenu, true);
      window.removeEventListener('resize', positionMenu);
    };
  }, [open, positionMenu]);

  return (
    <div className="relative inline-block" ref={ref}>
      <div onClick={toggle}>{trigger}</div>
      {open &&
        pos &&
        ReactDOM.createPortal(
          <div
            className="fixed z-50 min-w-[160px] rounded-xl border border-neutral-200/70 dark:border-slate-700/60 bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl py-1 shadow-lg animate-scale-in"
            style={{ top: pos.top, right: pos.right }}
          >
            {children}
          </div>,
          document.body,
        )}
    </div>
  );
};

interface DropdownMenuItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: React.ReactNode;
  shortcut?: string;
  destructive?: boolean;
  inset?: boolean;
}

const DropdownMenuItem = React.forwardRef<HTMLButtonElement, DropdownMenuItemProps>(
  ({ className, icon, shortcut, destructive, inset, children, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        'flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 transition-colors',
        'hover:bg-neutral-100 dark:hover:bg-slate-800 focus:bg-neutral-100 dark:focus:bg-slate-800 focus:outline-none',
        'rounded-lg',
        destructive && 'text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30',
        inset && 'pl-8',
      )}
      {...props}
    >
      {icon && <span className="flex h-4 w-4 shrink-0">{icon}</span>}
      <span className="flex-1 text-left">{children}</span>
      {shortcut && <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">{shortcut}</span>}
    </button>
  ),
);
DropdownMenuItem.displayName = 'DropdownMenuItem';

type DropdownMenuSeparatorProps = React.HTMLAttributes<HTMLHRElement>;

const DropdownMenuSeparator = React.forwardRef<HTMLHRElement, DropdownMenuSeparatorProps>(
  ({ className, ...props }, ref) => (
    <hr ref={ref} className={cn('h-px bg-neutral-200 dark:bg-slate-700 my-1', className)} {...props} />
  ),
);
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator';

interface DropdownMenuLabelProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean;
}

const DropdownMenuLabel = React.forwardRef<HTMLDivElement, DropdownMenuLabelProps>(
  ({ className, inset, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'px-3 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider',
        inset && 'pl-8',
        className,
      )}
      {...props}
    />
  ),
);
DropdownMenuLabel.displayName = 'DropdownMenuLabel';

export { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel };
