import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  AlertTriangle,
  Info,
  Sunrise,
  Wallet,
  Users,
  BookOpenCheck,
  GraduationCap,
  RefreshCw,
} from 'lucide-react';
import { Card, CardHeader, CardBody } from '../ui/Card';
import { cn } from '../../lib/utils';
import { pct2 } from '../../lib/percent';
import { wan2 } from '../../lib/money';
import { fetchWorkbench, type WorkbenchDigest, type WorkbenchTone } from '../../lib/workbench';

/**
 * 今日经营：首页最上面那块「今天该干什么」。
 *
 * 四块数（续费 / 现金流 / 课时 / 教学）在后端一次拼好，这里只负责摆和给入口；
 * 取不到就整块不渲染 —— 首页的主人是回访，不该被经营数据拖成空白页。
 */

const TONE_TEXT: Record<WorkbenchTone, string> = {
  danger: 'text-red-600 dark:text-red-400',
  warning: 'text-amber-700 dark:text-amber-300',
  info: 'text-slate-600 dark:text-slate-300',
};

const TONE_BG: Record<WorkbenchTone, string> = {
  danger: 'bg-red-50 dark:bg-red-900/30',
  warning: 'bg-amber-50 dark:bg-amber-900/30',
  info: 'bg-slate-100 dark:bg-slate-800',
};

function Metric({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
  return (
    <div className="shine-border card-premium rounded-xl border border-neutral-100 dark:border-slate-800 px-4 py-3 transition-colors hover:border-neutral-200 dark:hover:border-slate-700">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
        <span className="text-brand-500">{icon}</span>
        {label}
      </div>
      <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{value}</p>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{hint}</p>
    </div>
  );
}

export default function WorkbenchBrief({ reportId }: { reportId?: number | null }) {
  const [data, setData] = useState<WorkbenchDigest | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    fetchWorkbench(reportId ?? null)
      .then((digest) => {
        if (alive) setData(digest);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [reportId]);

  if (failed) return null;
  if (!data) {
    return (
      <Card>
        <CardBody className="flex items-center gap-2 p-5 text-sm text-slate-500 dark:text-slate-400">
          <RefreshCw className="h-4 w-4 animate-spin" />
          正在汇总这个月的续费与课时…
        </CardBody>
      </Card>
    );
  }

  const month = data.report?.statMonth ?? null;
  const cashHint = data.cash
    ? data.cash.task > 0
      ? '目标 ' + wan2(data.cash.task) + ' · 达成 ' + pct2(data.cash.completion)
      : data.cash.perfSource === 'live'
        ? 'Boss 实时业绩 · 没设目标'
        : '业绩尚未同步 · 没设目标'
    : '这个月还没有业绩数';

  return (
    <Card id="workbench-brief" className="scroll-mt-4">
      <CardHeader
        title={<span className="heading-gradient">今日经营</span>}
        description={[data.today, data.report?.centerName].filter(Boolean).join(' · ')}
        icon={<Sunrise className="h-4 w-4" />}
        action={
          <div className="text-right">
            <p className="text-xs text-slate-500 dark:text-slate-400">数据最新</p>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {data.freshness.latestSyncAt ?? '还没同步过'}
            </p>
          </div>
        }
      />
      <CardBody className="space-y-4 pt-0">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric
            icon={<GraduationCap className="h-4 w-4" />}
            label={month ? month + ' 续生率' : '续生率'}
            value={data.renew ? pct2(data.renew.rate) : '—'}
            hint={data.renew ? '已续 ' + data.renew.renewed + ' / ' + data.renew.base + ' 人' : '没有续生率明细'}
          />
          <Metric
            icon={<Wallet className="h-4 w-4" />}
            label="续费现金流"
            value={data.cash ? wan2(data.cash.total) : '—'}
            hint={cashHint}
          />
          <Metric
            icon={<Users className="h-4 w-4" />}
            label="本月辅导"
            value={data.consume ? data.consume.sessions + ' 节' : '—'}
            hint={
              data.consume ? data.consume.students + ' 人 · ' + data.consume.hours.toFixed(1) + ' h' : '没有课次明细'
            }
          />
          <Metric
            icon={<BookOpenCheck className="h-4 w-4" />}
            label="教学环节"
            value={data.teaching ? data.teaching.ready + ' / ' + data.teaching.total : '—'}
            hint="反馈 · 个辅 · 评估 · 备课"
          />
        </div>

        {data.alerts.length > 0 && (
          <div className="space-y-1.5">
            {data.alerts.map((alert) => {
              const body = (
                <>
                  {alert.tone === 'info' ? (
                    <Info className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1">{alert.text}</span>
                  {alert.href && <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-60" />}
                </>
              );
              return alert.href ? (
                <Link
                  key={alert.key}
                  to={alert.href}
                  className={cn(
                    'flex items-start gap-2 rounded-xl px-3 py-2 text-xs leading-5 transition-opacity hover:opacity-80',
                    TONE_BG[alert.tone],
                    TONE_TEXT[alert.tone],
                  )}
                >
                  {body}
                </Link>
              ) : (
                <div
                  key={alert.key}
                  className={cn(
                    'flex items-start gap-2 rounded-xl px-3 py-2 text-xs leading-5',
                    TONE_BG[alert.tone],
                    TONE_TEXT[alert.tone],
                  )}
                >
                  {body}
                </div>
              );
            })}
          </div>
        )}

        {data.report ? (
          data.todos.length === 0 ? (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
              这个月暂时没有要盯的人：续费没有积压，排课没有断档。
            </p>
          ) : (
            <ul className="divide-y divide-neutral-100 dark:divide-slate-800 rounded-xl border border-neutral-100 dark:border-slate-800">
              {data.todos.map((todo) => (
                <li key={todo.key}>
                  <Link
                    to={todo.href}
                    className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-neutral-50 dark:hover:bg-slate-800"
                  >
                    <span
                      className={cn(
                        'flex h-7 min-w-7 items-center justify-center rounded-lg px-1.5 text-xs font-semibold tabular-nums',
                        TONE_BG[todo.tone],
                        TONE_TEXT[todo.tone],
                      )}
                    >
                      {todo.count}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-800 dark:text-slate-100">
                        {todo.title}
                      </span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{todo.detail}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-300" />
                  </Link>
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            还没有批次：去「续费数据接入」传一份当月表，或者先在经营看板点一次同步。
          </p>
        )}
      </CardBody>
    </Card>
  );
}
