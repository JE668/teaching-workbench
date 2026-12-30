'use client';

import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from 'lucide-react';
import { cn } from '../../lib/utils';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastProps {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  onClose: (id: string) => void;
  duration?: number;
  action?: React.ReactNode;
}

const typeConfig = {
  success: {
    icon: CheckCircle,
    color: 'text-emerald-600',
    bg: 'bg-emerald-50 dark:bg-emerald-900/30',
    border: 'border-emerald-200 dark:border-emerald-900/50',
  },
  error: {
    icon: AlertCircle,
    color: 'text-red-600',
    bg: 'bg-red-50 dark:bg-red-900/30',
    border: 'border-red-200 dark:border-red-900/50',
  },
  warning: {
    icon: AlertTriangle,
    color: 'text-amber-600',
    bg: 'bg-amber-50 dark:bg-amber-900/30',
    border: 'border-amber-200 dark:border-amber-900/50',
  },
  info: { icon: Info, color: 'text-brand-600', bg: 'bg-brand-50', border: 'border-brand-200 dark:border-brand-900' },
};

function Toast({ id, type, title, message, onClose, duration = 5000, action }: ToastProps) {
  const config = typeConfig[type];
  const Icon = config.icon;

  // 到时或手动关闭都直接通知 Provider 移除；组件卸载时清理定时器，
  // 避免环境销毁后仍尝试更新状态。
  React.useEffect(() => {
    const timer = setTimeout(() => onClose(id), duration);
    return () => clearTimeout(timer);
  }, [id, duration, onClose]);

  return ReactDOM.createPortal(
    <div
      className={cn(
        'fixed bottom-6 right-6 z-[1700] flex w-[360px] max-w-[calc(100vw-2rem)] animate-slide-up',
        'pointer-events-auto',
      )}
    >
      <div
        className={cn('flex items-start gap-3 rounded-xl border p-4 shadow-xl', config.bg, config.border)}
        role="alert"
      >
        <div className="flex-shrink-0 mt-0.5">
          <Icon className={cn('h-5 w-5', config.color)} />
        </div>
        <div className="flex-1 min-w-0 ms-3">
          <p className="font-semibold text-slate-900 dark:text-white">{title}</p>
          {message && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{message}</p>}
        </div>
        <div className="flex items-center gap-2">
          {action}
          <button
            onClick={() => onClose(id)}
            className="flex-shrink-0 rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-neutral-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

type ToastOptions = Omit<ToastProps, 'id' | 'onClose'>;

interface ToastContextValue {
  toast: (options: ToastOptions) => string;
  dismiss: (id: string) => void;
  success: (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => string;
  error: (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => string;
  warning: (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => string;
  info: (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => string;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Array<ToastProps & { id: string }>>([]);

  const dismiss = React.useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = React.useCallback(
    (options: ToastOptions) => {
      const id = Math.random().toString(36).slice(2, 9);
      setToasts((prev) => [...prev, { ...options, id, onClose: dismiss }]);
      return id;
    },
    [dismiss],
  );

  const success = React.useCallback(
    (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => {
      return toast({ type: 'success', title, message, ...options });
    },
    [toast],
  );

  const error = React.useCallback(
    (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => {
      return toast({ type: 'error', title, message, ...options });
    },
    [toast],
  );

  const warning = React.useCallback(
    (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => {
      return toast({ type: 'warning', title, message, ...options });
    },
    [toast],
  );

  const info = React.useCallback(
    (title: string, message?: string, options?: { duration?: number; action?: React.ReactNode }) => {
      return toast({ type: 'info', title, message, ...options });
    },
    [toast],
  );

  const contextValue: ToastContextValue = { toast, dismiss, success, error, warning, info };

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <ToastContainer toasts={toasts} onClose={dismiss} />
    </ToastContext.Provider>
  );
}

function ToastContainer({
  toasts,
  onClose,
}: {
  toasts: Array<ToastProps & { id: string }>;
  onClose: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return ReactDOM.createPortal(
    <div className="fixed bottom-6 right-6 z-[1700] flex flex-col gap-2 w-[360px] max-w-[calc(100vw-2rem)] pointer-events-none">
      {toasts.map((t) => (
        <Toast key={t.id} {...t} onClose={onClose} />
      ))}
    </div>,
    document.body,
  );
}

export function useToast() {
  const context = React.useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
