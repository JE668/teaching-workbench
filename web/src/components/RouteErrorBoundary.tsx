import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * 单个路由的兜底：某个页面渲染崩了，只把这个页面换成错误卡片，
 * 侧边栏和顶栏还在，用户可以直接切到别的页面，不用整站刷新。
 * 由 Layout 用 location.pathname 作为 key 挂载，切路由会自动重置。
 */
export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[route-error]', error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div role="alert" className="glass-surface mx-auto mt-10 max-w-xl rounded-2xl border p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">这个页面出错了</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              其它页面还能正常用。可以先点重试；如果一直失败，回到工作台再进来。
            </p>
            <pre className="mt-3 max-h-40 overflow-auto rounded-lg bg-slate-900/5 px-3 py-2 text-xs text-slate-500 dark:bg-black/30 dark:text-slate-400">
              {error.message}
            </pre>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-700"
              >
                <RefreshCw className="h-4 w-4" />
                重试
              </button>
              <a
                href="/"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 transition-colors hover:bg-white/60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800/60"
              >
                <Home className="h-4 w-4" />
                回到工作台
              </a>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

export default RouteErrorBoundary;
