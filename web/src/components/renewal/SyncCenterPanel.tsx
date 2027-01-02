import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  CloudDownload,
  Loader2,
  MinusCircle,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  fetchSyncCenterStatus,
  retrySyncCenterRun,
  rollbackSyncCenterRun,
  startSyncCenterRun,
  type SyncCategoryDef,
  type SyncCenterStatus,
  type SyncRunDto,
  type SyncRunInput,
  type SyncRunMode,
  type SyncRunStatus,
  type SyncTaskStatus,
} from '../../lib/operations';
import { cn, relativeTime } from '../../lib/utils';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

interface Props {
  initial: SyncCenterStatus;
  /** 同步结束后通知外层刷新三源状态、数据目录和其它看板 */
  onChanged?: () => void;
}

const MODE_TEXT: Record<SyncRunMode, string> = {
  incremental: '增量同步',
  backfill: '历史回填',
  refresh: '快照刷新',
  overwrite: '全量重拉并覆盖',
};
const MODE_HINT: Record<SyncRunMode, string> = {
  incremental: '本月各月度类别 + 最近一个已结算周 + 4 个最新快照（含 BOSS 学生名单）。默认操作，不改历史周期。',
  backfill: '可选最近数量，也可指定任意起止月份与已结算周，逐项补齐历史；失败的项之后可单独重试。',
  refresh: '只重拉 4 个实时快照（含 BOSS 学生名单）的最新完整数据并整体替换；不动月度与周度历史。',
  overwrite: '按所选类别与周期重新全量拉取，先备份受影响分区再替换本地数据；覆盖会纠正本地历史，提交前必须勾选确认。',
};
const RUN_TEXT: Record<SyncRunStatus, string> = {
  running: '运行中',
  interrupted: '已中断',
  succeeded: '全部完成',
  partial: '部分完成',
  failed: '失败',
  empty: '没有可同步数据',
};
const RUN_TONE: Record<SyncRunStatus, string> = {
  running: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  interrupted: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  succeeded: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  partial: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  failed: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  empty: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};
const TASK_TEXT: Record<SyncTaskStatus, string> = {
  pending: '待执行',
  running: '同步中',
  succeeded: '完成',
  failed: '失败',
  skipped: '跳过',
};
const TASK_TONE: Record<SyncTaskStatus, string> = {
  pending: 'text-slate-500',
  running: 'text-sky-600',
  succeeded: 'text-emerald-700 dark:text-emerald-400',
  failed: 'text-red-700 dark:text-red-400',
  skipped: 'text-amber-700 dark:text-amber-400',
};
const SOURCE_TONE: Record<string, string> = {
  BI: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
  BOSS: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  教学平台: 'bg-teal-50 text-teal-700 dark:bg-teal-500/10 dark:text-teal-300',
};

const MAX_MONTHS = 600;
const MAX_WEEKS = 1040;
const DAY_MS = 86_400_000;

function beijingToday(): string {
  return new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
}
function latestSettledMonday(): string {
  const date = new Date(beijingToday() + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7) - 7);
  return date.toISOString().slice(0, 10);
}
function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}
function shiftWeek(monday: string, delta: number): string {
  return new Date(Date.parse(monday + 'T00:00:00Z') + delta * 7 * DAY_MS).toISOString().slice(0, 10);
}
/** 把起止月份展开成连续的 YYYY-MM；不合法、倒置或越界时返回空数组。 */
function monthsBetween(start: string, end: string): string[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(start) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(end) || start > end) return [];
  const out: string[] = [];
  for (let month = start; month <= end && out.length <= MAX_MONTHS; month = shiftMonth(month, 1)) out.push(month);
  return out.length <= MAX_MONTHS ? out : [];
}
/** 周只能选周一到周日已结算的完整周；首尾都必须是周一。 */
function weeksBetween(start: string, end: string): string[] {
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value &&
    new Date(value + 'T00:00:00Z').getUTCDay() === 1;
  if (!valid(start) || !valid(end) || start > end) return [];
  const out: string[] = [];
  for (let day = start; day <= end && out.length <= MAX_WEEKS; day = shiftWeek(day, 1)) out.push(day);
  return out.length <= MAX_WEEKS ? out : [];
}

function defaultsFor(mode: SyncRunMode, categories: SyncCategoryDef[]): string[] {
  if (mode === 'refresh') return categories.filter((item) => item.cadence === '实时快照').map((item) => item.key);
  if (mode === 'backfill') return categories.filter((item) => item.cadence !== '实时快照').map((item) => item.key);
  return categories.map((item) => item.key);
}

function taskIcon(status: SyncTaskStatus) {
  if (status === 'running') return <Loader2 className="h-3.5 w-3.5 animate-spin" />;
  if (status === 'succeeded') return <CheckCircle2 className="h-3.5 w-3.5" />;
  if (status === 'failed') return <XCircle className="h-3.5 w-3.5" />;
  if (status === 'skipped') return <MinusCircle className="h-3.5 w-3.5" />;
  return <Circle className="h-3.5 w-3.5" />;
}

function periodText(task: SyncRunDto['tasks'][number]): string {
  if (task.cadence === '实时快照') return '最新快照';
  if (task.cadence === '周度') return task.period + ' 起';
  return task.period;
}

/**
 * 统一同步中心：选同步模式与范围、逐类查看结果、继续中断或重试失败。
 * 调度与断点在服务端（每个类别 × 周期一条任务），这个组件只提交范围并轮询状态。
 */
export default function SyncCenterPanel({ initial, onChanged }: Props) {
  const { success, error: toastError } = useToast();
  const [center, setCenter] = useState<SyncCenterStatus>(initial);
  const [mode, setMode] = useState<SyncRunMode>('incremental');
  const [selected, setSelected] = useState<string[]>(() => defaultsFor('incremental', initial.categories));
  const [monthsBack, setMonthsBack] = useState(1);
  const [weekCount, setWeekCount] = useState(2);
  const [customRange, setCustomRange] = useState(false);
  // 快捷范围依托默认值；自定义范围默认展示最近半年、最近 8 周，可任选更早的原始数据。
  const [monthStart, setMonthStart] = useState(() => shiftMonth(beijingToday().slice(0, 7), -5));
  const [monthEnd, setMonthEnd] = useState(() => beijingToday().slice(0, 7));
  const [weekStart, setWeekStart] = useState(() => shiftWeek(latestSettledMonday(), -7));
  const [weekEnd, setWeekEnd] = useState(() => latestSettledMonday());
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshWhenDone = useRef(false);
  const latest = center.runs[0] ?? null;
  const active = center.activeRunId !== null || latest?.status === 'running';

  const load = useCallback(async () => {
    try {
      const next = await fetchSyncCenterStatus(5);
      setCenter(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取同步进度失败');
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      void load();
    }, 1500);
    return () => clearInterval(timer);
  }, [active, load]);

  useEffect(() => {
    if (active) {
      refreshWhenDone.current = true;
      return;
    }
    if (refreshWhenDone.current && latest) {
      refreshWhenDone.current = false;
      onChanged?.();
    }
  }, [active, latest?.id, latest?.finishedAt, onChanged]);

  const changeMode = (nextMode: SyncRunMode) => {
    setMode(nextMode);
    setSelected(defaultsFor(nextMode, center.categories));
    setConfirmOpen(false);
    setAcknowledged(false);
    setError(null);
  };

  const chosen = useMemo(
    () => center.categories.filter((item) => selected.includes(item.key)),
    [center.categories, selected],
  );
  const withPeriod = mode === 'backfill' || mode === 'overwrite';
  const customMonths = useMemo(() => monthsBetween(monthStart, monthEnd), [monthStart, monthEnd]);
  const customWeeks = useMemo(() => weeksBetween(weekStart, weekEnd), [weekStart, weekEnd]);
  const latestAllowedWeek = useMemo(latestSettledMonday, []);
  const rangeProblem =
    !withPeriod || !customRange
      ? null
      : customMonths.length === 0
        ? monthStart > monthEnd
          ? '起始月份不能晚于结束月份'
          : '月份范围有效值最多 ' + MAX_MONTHS + ' 个月，请缩短范围'
        : customWeeks.length === 0
          ? weekStart > weekEnd
            ? '起始周一不能晚于结束周一'
            : '请选择周一起始、周日结束的已结算周，最多 ' + MAX_WEEKS + ' 周'
          : weekEnd > latestAllowedWeek
            ? '周范围只能选到最近已结算的周（' + latestAllowedWeek + ' 起）'
            : null;
  const months = withPeriod ? (customRange ? customMonths.length : monthsBack) : 1;
  const weeks = withPeriod ? (customRange ? customWeeks.length : weekCount) : 1;
  const estimated = chosen.reduce(
    (sum, item) => sum + (item.cadence === '月度' ? months : item.cadence === '周度' ? weeks : 1),
    0,
  );
  const toggle = (key: string) => {
    setSelected((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
    setAcknowledged(false);
  };

  const submit = async () => {
    if (chosen.length === 0 || submitting || active || rangeProblem) return;
    if (mode === 'overwrite' && !acknowledged) return;
    setSubmitting(true);
    setError(null);
    try {
      const input: SyncRunInput = { mode, categories: chosen.map((item) => item.key) };
      if (withPeriod && customRange) {
        input.months = customMonths;
        input.weekStarts = customWeeks;
      } else if (withPeriod) {
        input.monthsBack = monthsBack;
        input.weekCount = weekCount;
      }
      if (mode === 'overwrite') input.confirmOverwrite = true;
      const result = await startSyncCenterRun(input);
      refreshWhenDone.current = true;
      setCenter((prev) => ({
        ...prev,
        activeRunId: result.run.id,
        runs: [result.run, ...prev.runs.filter((run) => run.id !== result.run.id)],
      }));
      setConfirmOpen(false);
      setAcknowledged(false);
      success(MODE_TEXT[mode] + '已启动：' + result.run.counts.total + ' 项在后台逐类执行');
    } catch (err) {
      const message = err instanceof Error ? err.message : '启动同步失败';
      setError(message);
      toastError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const pendingFreshness =
    center.freshness?.items.filter((item) => item.state === 'missing' || item.state === 'failed') ?? [];
  const catchUpMissing = async () => {
    if (pendingFreshness.length === 0 || submitting || active) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await startSyncCenterRun({
        mode: 'incremental',
        categories: [...new Set(pendingFreshness.map((item) => item.category))],
      });
      refreshWhenDone.current = true;
      setCenter((prev) => ({
        ...prev,
        activeRunId: result.run.id,
        runs: [result.run, ...prev.runs.filter((run) => run.id !== result.run.id)],
      }));
      success('已启动补齐：' + pendingFreshness.length + ' 类当前周期正在后台同步');
    } catch (err) {
      const message = err instanceof Error ? err.message : '启动补齐失败';
      setError(message);
      toastError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const retry = async () => {
    if (!latest || submitting || active) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await retrySyncCenterRun(latest.id, false);
      refreshWhenDone.current = true;
      setCenter((prev) => ({
        ...prev,
        activeRunId: result.run.id,
        runs: prev.runs.map((run) => (run.id === result.run.id ? result.run : run)),
      }));
      success('已继续任务 #' + latest.id + '：只重跑失败或待继续的项');
    } catch (err) {
      const message = err instanceof Error ? err.message : '重试同步失败';
      setError(message);
      toastError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const rollback = async () => {
    if (!latest || rollingBack || active || latest.mode !== 'overwrite' || latest.backupStatus !== 'ready') return;
    setRollingBack(true);
    setError(null);
    try {
      const result = await rollbackSyncCenterRun(latest.id);
      setCenter((prev) => ({ ...prev, runs: prev.runs.map((run) => (run.id === result.run.id ? result.run : run)) }));
      onChanged?.();
      success('已回滚任务 #' + latest.id + '：各分区恢复为覆盖前备份');
    } catch (err) {
      const message = err instanceof Error ? err.message : '回滚失败';
      setError(message);
      toastError(message);
    } finally {
      setRollingBack(false);
    }
  };

  const retryable = latest ? latest.counts.failed + latest.counts.skipped + latest.counts.pending : 0;
  const done = latest ? latest.counts.succeeded + latest.counts.failed + latest.counts.skipped : 0;
  const progress = latest && latest.counts.total > 0 ? Math.round((done / latest.counts.total) * 100) : 0;

  return (
    <section
      data-testid="sync-center-panel"
      className="rounded-xl border border-neutral-200 p-4 dark:border-slate-700/60"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">
            <CloudDownload className="h-4 w-4 text-brand-600" />
            统一同步中心
          </h3>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            BI / BOSS / 教学平台按「数据类别 × 周期」拆成独立任务，结果逐项写入本地库；关页或重启后已完成的项不重跑。
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={submitting}
          onClick={() => void load()}
          icon={<RefreshCw className={cn('h-3.5 w-3.5', active && 'animate-spin')} />}
        >
          刷新进度
        </Button>
      </div>

      {error && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {center.freshness && (
        <div
          data-testid="sync-freshness"
          className="mt-3 rounded-lg border border-neutral-200 px-3 py-2 dark:border-slate-700/60"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              <span className="font-medium">同步新鲜度巡检</span>
              <span className="ml-2">
                当前周期 {center.freshness.counts.ok} 类已同步 ·{' '}
                <b
                  className={
                    center.freshness.counts.missing + center.freshness.counts.failed > 0
                      ? 'text-amber-700 dark:text-amber-300'
                      : ''
                  }
                >
                  {center.freshness.counts.missing + center.freshness.counts.failed} 类待补齐
                </b>
                {center.freshness.counts.running > 0 ? ' · ' + center.freshness.counts.running + ' 类同步中' : ''}
              </span>
            </div>
            {pendingFreshness.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                loading={submitting}
                disabled={active || submitting}
                onClick={() => void catchUpMissing()}
                icon={<CloudDownload className="h-3.5 w-3.5" />}
              >
                一键补齐缺失周期（{pendingFreshness.length} 类）
              </Button>
            )}
          </div>
          {pendingFreshness.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {pendingFreshness.map((item) => (
                <span
                  key={item.category}
                  title={item.message}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[11px]',
                    item.state === 'failed'
                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                  )}
                >
                  {item.categoryLabel} · {item.cadence === '实时快照' ? '最新快照' : item.period} ·{' '}
                  {item.state === 'failed' ? '上次失败' : item.localRows ? '历史已有数据，本次未记录' : '未同步'}
                </span>
              ))}
            </div>
          ) : center.freshness.counts.running > 0 || active ? (
            <p className="mt-1 text-[11px] text-sky-700 dark:text-sky-400">
              {center.freshness.counts.running > 0
                ? '同步进行中，还有 ' + center.freshness.counts.running + ' 类未完成，完成后这里会刷新。'
                : '同步进行中，完成后这里会刷新。'}
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
              全部类别的当前月度、已结算周与最新快照均已完成同步。
            </p>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="同步模式">
        {(['incremental', 'backfill', 'refresh', 'overwrite'] as SyncRunMode[]).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={mode === item}
            onClick={() => changeMode(item)}
            className={cn(
              'rounded-lg border px-3 py-1.5 text-xs transition-colors',
              mode === item
                ? item === 'overwrite'
                  ? 'border-red-300 bg-red-50 font-medium text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300'
                  : 'border-brand-300 bg-brand-50 font-medium text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-300'
                : 'border-neutral-200 text-slate-600 hover:bg-neutral-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
            )}
          >
            {MODE_TEXT[item]}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">{MODE_HINT[mode]}</p>

      <div className="mt-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            同步范围 · {chosen.length} / {center.categories.length} 类
          </span>
          <div className="flex gap-2 text-[11px]">
            <button
              type="button"
              className="text-brand-600 hover:underline"
              onClick={() => {
                setSelected(defaultsFor(mode, center.categories));
                setAcknowledged(false);
              }}
            >
              恢复默认勾选
            </button>
            <button
              type="button"
              className="text-brand-600 hover:underline"
              onClick={() => {
                setSelected(
                  center.categories
                    .filter((item) =>
                      mode === 'refresh'
                        ? item.cadence === '实时快照'
                        : mode === 'backfill'
                          ? item.cadence !== '实时快照'
                          : true,
                    )
                    .map((item) => item.key),
                );
                setAcknowledged(false);
              }}
            >
              全选可选项
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {center.categories
            .filter((item) =>
              mode === 'refresh'
                ? item.cadence === '实时快照'
                : mode === 'backfill'
                  ? item.cadence !== '实时快照'
                  : true,
            )
            .map((item) => {
              const on = selected.includes(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={on}
                  title={item.description}
                  onClick={() => toggle(item.key)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors',
                    on
                      ? 'border-brand-200 bg-brand-50/70 text-slate-800 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-slate-100'
                      : 'border-neutral-200 text-slate-500 hover:border-neutral-300 dark:border-slate-700',
                  )}
                >
                  <span
                    className={cn('h-1.5 w-1.5 rounded-full', on ? 'bg-brand-500' : 'bg-neutral-300 dark:bg-slate-600')}
                  />
                  {item.label}
                  <span className="text-[11px] text-slate-500">
                    {item.source} · {item.cadence}
                  </span>
                </button>
              );
            })}
        </div>
      </div>

      {mode === 'overwrite' && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5" />
            覆盖前请确认范围与周期
          </span>
          <p className="mt-1">
            会重新全量拉取所选类别并替换对应分区，可能纠正本地历史数据；其它月份、其它周与其它人的数据不受影响。每类写入前自动备份，任务失败会自动恢复该分区，成功后也可手动回滚。
          </p>
        </div>
      )}

      {withPeriod && (
        <div className="mt-3 rounded-lg bg-neutral-50 px-3 py-2 dark:bg-slate-800/40">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">时间范围</span>
            <div
              className="inline-flex rounded-lg border border-neutral-200 bg-white p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
              role="group"
              aria-label="时间范围选择方式"
            >
              <button
                type="button"
                aria-pressed={!customRange}
                onClick={() => {
                  setCustomRange(false);
                  setAcknowledged(false);
                }}
                className={cn(
                  'rounded-md px-2 py-1',
                  !customRange
                    ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/20 dark:text-brand-200'
                    : 'text-slate-500',
                )}
              >
                最近数量
              </button>
              <button
                type="button"
                aria-pressed={customRange}
                onClick={() => {
                  setCustomRange(true);
                  setAcknowledged(false);
                }}
                className={cn(
                  'rounded-md px-2 py-1',
                  customRange
                    ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/20 dark:text-brand-200'
                    : 'text-slate-500',
                )}
              >
                自定义起止
              </button>
            </div>
            <span className="text-[11px] text-slate-500">月度可选任意历史月份，周度仅可选已结算完整周</span>
          </div>
          {!customRange ? (
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <label className="text-[11px] text-slate-600 dark:text-slate-300">
                {mode === 'overwrite' ? '覆盖月度范围' : '月度回填'}
                <span className="mt-1 block">
                  <select
                    aria-label={mode === 'overwrite' ? '覆盖月度范围' : '月度回填月数'}
                    value={monthsBack}
                    onChange={(event) => {
                      setMonthsBack(Number(event.target.value));
                      setAcknowledged(false);
                    }}
                    className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    {[1, 3, 6, 12].map((value) => (
                      <option key={value} value={value}>
                        最近 {value} 个月
                      </option>
                    ))}
                  </select>
                </span>
              </label>
              <label className="text-[11px] text-slate-600 dark:text-slate-300">
                {mode === 'overwrite' ? '覆盖周度范围' : '周度回填'}
                <span className="mt-1 block">
                  <select
                    aria-label={mode === 'overwrite' ? '覆盖周度范围' : '周度回填周数'}
                    value={weekCount}
                    onChange={(event) => {
                      setWeekCount(Number(event.target.value));
                      setAcknowledged(false);
                    }}
                    className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    {(mode === 'overwrite' ? [1, 2, 4, 8, 12] : [2, 4, 8, 12]).map((value) => (
                      <option key={value} value={value}>
                        最近 {value} 个已结算周
                      </option>
                    ))}
                  </select>
                </span>
              </label>
              <p className="pb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                每个类别 × 每个周期各执行一次，整项替换该周期；失败的月份/周可稍后单独重试。
              </p>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <label className="text-[11px] text-slate-600 dark:text-slate-300">
                起始月份
                <span className="mt-1 block">
                  <input
                    type="month"
                    aria-label="起始月份"
                    value={monthStart}
                    max={monthEnd}
                    onChange={(event) => {
                      setMonthStart(event.target.value);
                      setAcknowledged(false);
                    }}
                    className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </span>
              </label>
              <span className="pb-2 text-slate-500">至</span>
              <label className="text-[11px] text-slate-600 dark:text-slate-300">
                结束月份
                <span className="mt-1 block">
                  <input
                    type="month"
                    aria-label="结束月份"
                    value={monthEnd}
                    min={monthStart}
                    onChange={(event) => {
                      setMonthEnd(event.target.value);
                      setAcknowledged(false);
                    }}
                    className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </span>
              </label>
              <span className="mx-1 pb-2 text-slate-300">|</span>
              <label className="text-[11px] text-slate-600 dark:text-slate-300">
                起始周（周一）
                <span className="mt-1 block">
                  <input
                    type="date"
                    aria-label="起始周一"
                    value={weekStart}
                    step={7}
                    max={weekEnd}
                    onChange={(event) => {
                      setWeekStart(event.target.value);
                      setAcknowledged(false);
                    }}
                    className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </span>
              </label>
              <span className="pb-2 text-slate-500">至</span>
              <label className="text-[11px] text-slate-600 dark:text-slate-300">
                结束周（周一）
                <span className="mt-1 block">
                  <input
                    type="date"
                    aria-label="结束周一"
                    value={weekEnd}
                    step={7}
                    min={weekStart}
                    max={latestAllowedWeek}
                    onChange={(event) => {
                      setWeekEnd(event.target.value);
                      setAcknowledged(false);
                    }}
                    className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </span>
              </label>
            </div>
          )}
          {rangeProblem && (
            <p role="alert" className="mt-1.5 text-[11px] text-red-600 dark:text-red-400">
              {rangeProblem}
            </p>
          )}
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            起止均包含在内；每个类别 × 每个周期各执行一次，整项替换该周期，失败的月份/周可稍后单独重试。
          </p>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          本次将生成 <span className="font-semibold text-slate-800 dark:text-slate-100">{estimated}</span> 项任务
          {withPeriod
            ? '（' +
              chosen.filter((item) => item.cadence === '月度').length +
              ' 类 × ' +
              months +
              ' 个月 + ' +
              chosen.filter((item) => item.cadence === '周度').length +
              ' 类 × ' +
              weeks +
              ' 周）'
            : ''}
        </p>
        <Button
          variant={mode === 'overwrite' ? 'danger' : 'primary'}
          size="sm"
          loading={submitting}
          disabled={active || chosen.length === 0 || Boolean(rangeProblem)}
          onClick={() => {
            if (mode === 'overwrite') {
              setAcknowledged(false);
              setConfirmOpen(true);
            } else void submit();
          }}
          icon={<CloudDownload className="h-4 w-4" />}
        >
          {active
            ? '同步进行中…'
            : (mode === 'incremental'
                ? '开始增量同步'
                : mode === 'backfill'
                  ? '开始历史回填'
                  : mode === 'refresh'
                    ? '刷新最新快照'
                    : '全量重拉并覆盖') +
              '（' +
              estimated +
              ' 项）'}
        </Button>
      </div>

      {mode === 'overwrite' && confirmOpen && (
        <div
          data-testid="overwrite-confirm"
          className="mt-3 rounded-xl border border-red-200 bg-red-50/60 p-3 dark:border-red-500/30 dark:bg-red-500/5"
        >
          <p className="text-xs font-medium text-red-800 dark:text-red-200">确认全量重拉并覆盖？</p>
          <p className="mt-1 text-[11px] text-red-700/90 dark:text-red-300/90">
            范围：{chosen.length} 类 · {chosen.filter((item) => item.cadence === '月度').length} 类
            {withPeriod && customRange
              ? `各覆盖 ${monthStart} 至 ${monthEnd} 共 ${months} 个月`
              : `各覆盖最近 ${months} 个月`}
            ，{chosen.filter((item) => item.cadence === '周度').length} 类
            {withPeriod && customRange
              ? `各覆盖 ${weekStart} 至 ${weekEnd} 共 ${weeks} 个已结算周`
              : `各覆盖最近 ${weeks} 个已结算周`}
            ，{chosen.filter((item) => item.cadence === '实时快照').length} 类重拉最新快照；共 {estimated}{' '}
            项。会先备份受影响分区，再替换本地数据。
          </p>
          <label className="mt-2 flex items-start gap-2 text-[11px] text-red-800 dark:text-red-200">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
              aria-label="确认覆盖风险"
            />
            <span>我已确认范围与周期，了解这会重新全量拉取并替换这些分区的本地数据，且覆盖可能纠正历史口径。</span>
          </label>
          <div className="mt-2 flex gap-2">
            <Button
              variant="danger"
              size="sm"
              loading={submitting}
              disabled={!acknowledged || active}
              onClick={() => void submit()}
            >
              确认全量重拉并覆盖（{estimated} 项）
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={() => {
                setConfirmOpen(false);
                setAcknowledged(false);
              }}
            >
              取消
            </Button>
          </div>
        </div>
      )}

      {latest && (
        <div
          data-testid="sync-latest-run"
          className="mt-4 rounded-xl border border-neutral-200 dark:border-slate-700/60"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-slate-900 dark:text-white">任务 #{latest.id}</span>
              <span className="text-slate-500">{MODE_TEXT[latest.mode]}</span>
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', RUN_TONE[latest.status])}>
                {RUN_TEXT[latest.status]}
              </span>
              <span className="text-[11px] text-slate-500">{relativeTime(latest.createdAt)}发起</span>
              {latest.mode === 'overwrite' && latest.backupStatus === 'ready' && (
                <span
                  data-testid="backup-ready"
                  className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                >
                  已备份 {Number(latest.backupRows ?? 0).toLocaleString('zh-CN')} 行 · 可回滚
                </span>
              )}
              {latest.mode === 'overwrite' && latest.backupStatus === 'restored' && (
                <span
                  data-testid="backup-restored"
                  className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                >
                  已回滚到覆盖前备份
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!active && latest.mode === 'overwrite' && latest.backupStatus === 'ready' && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={rollingBack}
                  disabled={rollingBack}
                  onClick={() => void rollback()}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  回滚到覆盖前备份
                </Button>
              )}
              {!active && retryable > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={submitting}
                  onClick={() => void retry()}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  继续 / 重试未完成项（{retryable}）
                </Button>
              )}
            </div>
          </div>
          <div className="px-3 py-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-neutral-100 dark:bg-slate-800">
              <div
                className={cn(
                  'h-full rounded-full transition-all',
                  latest.counts.failed > 0 ? 'bg-amber-500' : 'bg-brand-500',
                )}
                style={{ width: progress + '%' }}
              />
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {latest.counts.succeeded} 成功 · {latest.counts.failed} 失败 · {latest.counts.skipped} 跳过
                {latest.counts.pending + latest.counts.running > 0
                  ? ' · ' + (latest.counts.pending + latest.counts.running) + ' 待继续'
                  : ''}{' '}
                / 共 {latest.counts.total} 项
              </span>
              <span>{latest.message || (active ? '执行中，已完成项已落库' : '')}</span>
            </div>
          </div>
          <div className="max-h-96 overflow-auto border-t border-neutral-100 dark:border-slate-800">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-neutral-50 text-slate-500 dark:bg-slate-800/90 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-1.5 font-medium">状态</th>
                  <th className="px-2 py-1.5 font-medium">来源</th>
                  <th className="px-2 py-1.5 font-medium">数据类别</th>
                  <th className="px-2 py-1.5 font-medium">周期</th>
                  <th className="px-2 py-1.5 text-right font-medium">行数</th>
                  <th className="px-2 py-1.5 font-medium">结果</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-slate-800">
                {latest.tasks.map((task) => (
                  <tr key={task.id} data-testid={'sync-task-' + task.category + '-' + task.period + '-' + task.status}>
                    <td className={cn('whitespace-nowrap px-3 py-1.5', TASK_TONE[task.status])}>
                      <span className="inline-flex items-center gap-1">
                        {taskIcon(task.status)}
                        {TASK_TEXT[task.status]}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[11px]',
                          SOURCE_TONE[task.source] ?? 'bg-slate-100 text-slate-600',
                        )}
                      >
                        {task.source}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-medium text-slate-700 dark:text-slate-200">
                      {task.categoryLabel}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-slate-500">{periodText(task)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {task.rows.toLocaleString('zh-CN')}
                    </td>
                    <td className="max-w-[360px] px-2 py-1.5 text-slate-500 dark:text-slate-400">
                      {task.attempts > 1 ? '第 ' + task.attempts + ' 次 · ' : ''}
                      {task.message || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
