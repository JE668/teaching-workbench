import { useEffect, useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import ExportButton from '../ui/ExportButton';
import { InlineEmpty } from '../ui/InlineEmpty';
import { Badge, type BadgeProps } from '../ui/Badge';
import { cn } from '../../lib/utils';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import {
  fetchFulfillmentMap,
  type FulfillmentCell,
  type FulfillmentCellState,
  type FulfillmentMap,
  type FulfillmentMapResponse,
  type FulfillmentRow,
  type FulfillmentSession,
  type FulfillmentSessionState,
} from '../../lib/fulfillmentMap';

type BadgeTone = NonNullable<BadgeProps['variant']>;
type FocusFilter = 'all' | 'pending_charge' | 'overdue' | 'pending_today' | 'upcoming' | 'closing' | 'fulfilled';
type StateFilter = FocusFilter | 'in_progress' | 'scheduled';
type ExportSession = { row: FulfillmentRow; session: FulfillmentSession };

const ROW_STATE_LABEL: Record<FulfillmentCellState, string> = {
  no_class: '未排课',
  scheduled: '待上',
  in_progress: '履约中',
  fulfilled: '已扣费',
  pending_charge: '待扣费',
  pending_today: '今日待确认',
  overdue: '逾期未结',
};
const ROW_STATE_TONE: Record<FulfillmentCellState, BadgeTone> = {
  no_class: 'neutral',
  scheduled: 'info',
  in_progress: 'violet',
  fulfilled: 'success',
  pending_charge: 'warning',
  pending_today: 'info',
  overdue: 'danger',
};
const SESSION_STATE_LABEL: Record<FulfillmentSessionState, string> = {
  fulfilled: '已扣费',
  pending_charge: '已考勤待扣费',
  overdue_attendance: '逾期未考勤',
  overdue_confirm: '逾期 · 待学管确认',
  pending_today: '今日待确认',
  scheduled: '待上',
};
const SESSION_STATE_TONE: Record<FulfillmentSessionState, BadgeTone> = {
  fulfilled: 'success',
  pending_charge: 'warning',
  overdue_attendance: 'danger',
  overdue_confirm: 'danger',
  pending_today: 'info',
  scheduled: 'info',
};
const STATE_OPTIONS: Array<{ value: StateFilter; label: string }> = [
  { value: 'all', label: '全部履约状态' },
  { value: 'overdue', label: '含逾期未结' },
  { value: 'pending_charge', label: '含待扣费' },
  { value: 'pending_today', label: '含今日待确认' },
  { value: 'upcoming', label: '含未来排课' },
  { value: 'in_progress', label: '履约中（已扣费且有未来课）' },
  { value: 'fulfilled', label: '已扣清（截至基准日）' },
  { value: 'closing', label: '本月收尾' },
];

function hours(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const rounded = Math.round(value * 100) / 100;
  return (Number.isInteger(rounded) ? String(rounded) : String(rounded)) + 'h';
}
function stamp(value: string | null): string {
  return value ? value.replace('T', ' ').slice(0, 16) : '—';
}
function cellSummary(cell: FulfillmentCell): string {
  if (cell.status === 'no_class') return '—';
  if (cell.status === 'overdue') return '逾期 ' + cell.overdueSessions + ' 节 · ' + hours(cell.overdueHours);
  if (cell.status === 'pending_charge')
    return '待扣 ' + cell.pendingChargeSessions + ' 节 · ' + hours(cell.pendingChargeHours);
  if (cell.status === 'pending_today') return '今日待确认 ' + cell.pendingTodaySessions + ' 节';
  if (cell.status === 'scheduled') return '待上 ' + cell.upcomingSessions + ' 节 · ' + hours(cell.upcomingHours);
  if (cell.status === 'in_progress')
    return '已扣 ' + cell.chargedSessions + ' 节 · 未来 ' + cell.upcomingSessions + ' 节';
  return '已扣 ' + cell.chargedSessions + ' 节 · ' + hours(cell.chargedHours);
}
function cellTone(state: FulfillmentCellState): string {
  if (state === 'overdue')
    return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-300';
  if (state === 'pending_charge')
    return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-300';
  if (state === 'pending_today' || state === 'scheduled')
    return 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/70 dark:bg-sky-950/30 dark:text-sky-300';
  if (state === 'in_progress')
    return 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900/70 dark:bg-violet-950/30 dark:text-violet-300';
  if (state === 'fulfilled')
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/30 dark:text-emerald-300';
  return 'border-transparent text-slate-500 dark:text-slate-400';
}
function matchesFocus(row: FulfillmentRow, filter: StateFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'overdue') return row.overdueSessions > 0;
  if (filter === 'pending_charge') return row.pendingChargeSessions > 0;
  if (filter === 'pending_today') return row.pendingTodaySessions > 0;
  if (filter === 'upcoming') return row.upcomingSessions > 0;
  if (filter === 'closing') return row.monthClosing;
  return row.status === filter;
}

export const FULFILLMENT_SESSION_CSV_COLUMNS: CsvColumn<ExportSession>[] = [
  { label: '学生', value: (item) => item.row.studentName },
  { label: '学生ID', value: (item) => item.row.studentId },
  { label: '年级', value: (item) => item.row.grade },
  { label: '学管', value: (item) => item.row.manager },
  { label: '科目', value: (item) => item.row.subject },
  { label: '产品类型', value: (item) => item.row.productTypes.join('、') },
  { label: '日期', value: (item) => item.session.date },
  { label: '上课时段', value: (item) => item.session.time },
  { label: '课时(小时)', value: (item) => item.session.hours },
  { label: '履约状态', value: (item) => SESSION_STATE_LABEL[item.session.state] },
  { label: '已确认考勤', value: (item) => (item.session.attended ? '是' : '否') },
  { label: '截至基准日已扣费', value: (item) => (item.session.charged ? '是' : '否') },
  { label: '任课老师', value: (item) => item.session.teacherName },
  { label: '扣费时间', value: (item) => item.session.paidAt },
  { label: '排课流水号', value: (item) => item.session.courseId },
  { label: '本月收尾科次', value: (item) => (item.row.monthClosing ? '是（仅本月已安排课程均已扣清）' : '否') },
];

function KpiButton({
  label,
  value,
  hint,
  tone,
  active,
  onClick,
  testId,
}: {
  label: string;
  value: string;
  hint: string;
  tone: 'amber' | 'rose' | 'sky' | 'emerald';
  active: boolean;
  onClick: () => void;
  testId: string;
}) {
  const tones = {
    amber: 'border-amber-200 from-amber-50 dark:border-amber-800/50 dark:from-amber-950/40',
    rose: 'border-rose-200 from-rose-50 dark:border-rose-800/50 dark:from-rose-950/40',
    sky: 'border-sky-200 from-sky-50 dark:border-sky-800/50 dark:from-sky-950/40',
    emerald: 'border-emerald-200 from-emerald-50 dark:border-emerald-800/50 dark:from-emerald-950/40',
  };
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      aria-pressed={active}
      title="点击只看这一类（再点恢复全部）"
      className={cn(
        'rounded-2xl border bg-gradient-to-br to-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:to-slate-900',
        tones[tone],
        active && 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-slate-950',
      )}
    >
      <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">{label}</span>
      <span className="mt-1.5 block text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
        {value}
      </span>
      <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">{hint}</span>
    </button>
  );
}

/** 学管与排课：把一个月里每节已安排课程的「待上→考勤→扣费」放到学生×科目×自然周矩阵。 */
export default function FulfillmentMapView({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<FulfillmentMapResponse | null>(null);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [asOf, setAsOf] = useState('');
  const [reloadVersion, setReloadVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [manager, setManager] = useState('all');
  const [subject, setSubject] = useState('all');
  const [focus, setFocus] = useState<StateFilter>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchFulfillmentMap(selectedMonth || undefined, asOf || undefined)
      .then((result) => {
        if (active) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : '履约地图读取失败');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [selectedMonth, asOf, refreshKey, reloadVersion]);

  const map: FulfillmentMap | null = data?.map ?? null;
  const rows = useMemo(() => map?.rows ?? [], [map]);
  const managers = useMemo(
    () => [...new Set(rows.map((row) => row.manager || '未分配学管'))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [rows],
  );
  const subjects = useMemo(
    () => [...new Set(rows.map((row) => row.subject))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [rows],
  );
  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (
        keyword &&
        ![row.studentName, row.studentId ?? '', row.subject, row.manager ?? '', row.grade ?? '']
          .join(' ')
          .toLowerCase()
          .includes(keyword)
      )
        return false;
      if (manager !== 'all' && (row.manager || '未分配学管') !== manager) return false;
      if (subject !== 'all' && row.subject !== subject) return false;
      return matchesFocus(row, focus);
    });
  }, [rows, query, manager, subject, focus]);
  const filtering = Boolean(query.trim()) || manager !== 'all' || subject !== 'all' || focus !== 'all';
  const clearFilters = () => {
    setQuery('');
    setManager('all');
    setSubject('all');
    setFocus('all');
  };
  const toggleFocus = (next: FocusFilter) => setFocus((previous) => (previous === next ? 'all' : next));
  const options = data?.months ?? [];
  const shownMonth = selectedMonth || map?.month || '';
  const stats = map?.stats;
  const exportRows = useMemo<ExportSession[]>(
    () => visible.flatMap((row) => row.sessions.map((session) => ({ row, session }))),
    [visible],
  );
  const exportNow = () => {
    if (!map || exportRows.length === 0) return;
    downloadCsv(
      '履约地图-' + map.month + '-' + map.asOf + (filtering ? '-筛选结果' : ''),
      FULFILLMENT_SESSION_CSV_COLUMNS,
      exportRows,
    );
  };

  const selectStyle =
    'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';

  return (
    <div className="space-y-5" data-testid="fulfillment-map">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">排课—考勤—扣费履约地图</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            每行是一名学生的一门科目，每列是自然周。只跟踪已排的每一节课：上了吗、确认了吗、扣费了吗，不把没排课直接当流失。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            月份
            <select
              aria-label="履约月份"
              className={selectStyle}
              value={shownMonth}
              disabled={options.length === 0}
              onChange={(event) => {
                setExpandedKey(null);
                setSelectedMonth(event.target.value);
              }}
            >
              {options.length === 0 && <option value="">暂无快照</option>}
              {options.map((item) => (
                <option key={item.month} value={item.month}>
                  {item.month} · 快照 {item.snapshotDate} · {item.rows} 行
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            观察基准日
            <input
              aria-label="履约观察基准日"
              type="date"
              className={selectStyle}
              value={asOf || map?.asOf || ''}
              disabled={!map}
              onChange={(event) => {
                setExpandedKey(null);
                setAsOf(event.target.value);
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => setReloadVersion((n) => n + 1)}
            disabled={loading}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {loading ? '读取中…' : '刷新'}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-300"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadVersion((n) => n + 1)}
            className="rounded-lg border border-rose-300 px-3 py-1 text-xs font-medium dark:border-rose-800"
          >
            重新读取履约地图
          </button>
        </div>
      )}
      {loading && !map && (
        <div
          role="status"
          className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900"
        >
          正在汇总逐节课的履约进度…
        </div>
      )}
      {!loading && !error && data && !map && (
        <InlineEmpty
          title="还没有逐节考勤快照"
          hint="请先在「课时与产能」同步本账号的个性化逐节考勤；这里只读取最新快照，不拿周排课汇总反推逐节状态。"
        />
      )}

      {map && stats && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span data-testid="fulfillment-snapshot">
              快照 <strong className="font-medium text-slate-700 dark:text-slate-200">{map.snapshotDate}</strong>
            </span>
            <span data-testid="fulfillment-asof">
              观察基准日 <strong className="font-medium text-slate-700 dark:text-slate-200">{map.asOf}</strong>
              （取回看日、当前日与快照日的较早者）
            </span>
            <span>
              {map.monthStart} 至 {map.monthEnd}
            </span>
            <span>
              {stats.students} 名学生 · {stats.pairs} 个学生×科目科次
            </span>
            {map.asOf < map.snapshotDate && selectedMonth === data?.months?.[0]?.month && (
              <span className="rounded-full bg-violet-50 px-2 py-0.5 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300">
                历史回看 · 不把之后才发生的确认或扣费算进来
              </span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <div
              data-testid="fulfillment-kpi-charged"
              className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-4 shadow-sm dark:border-emerald-800/50 dark:from-emerald-950/40 dark:to-slate-900"
            >
              <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">已扣费课时</span>
              <span className="mt-1.5 block text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {hours(stats.chargedHours)}
              </span>
              <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">
                {stats.chargedSessions}/{stats.dueSessions} 节已达应履约 · 应履约 {hours(stats.dueHours)} · 按小时扣率{' '}
                {stats.chargedRatePct === null ? '—' : stats.chargedRatePct + '%'}
              </span>
            </div>
            <KpiButton
              testId="fulfillment-kpi-pending-charge"
              label="待扣费"
              value={stats.pendingChargeSessions + ' 节'}
              hint={hours(stats.pendingChargeHours) + ' · 已考勤、尚未扣费'}
              tone="amber"
              active={focus === 'pending_charge'}
              onClick={() => toggleFocus('pending_charge')}
            />
            <KpiButton
              testId="fulfillment-kpi-overdue"
              label="逾期未结"
              value={stats.overdueSessions + ' 节'}
              hint={
                hours(stats.overdueHours) +
                ' · 老师待考勤 ' +
                stats.overdueAttendanceSessions +
                ' · 学管待确认 ' +
                stats.overdueConfirmSessions
              }
              tone="rose"
              active={focus === 'overdue'}
              onClick={() => toggleFocus('overdue')}
            />
            <KpiButton
              testId="fulfillment-kpi-today"
              label="今日待确认"
              value={stats.pendingTodaySessions + ' 节'}
              hint={
                '基准日 ' +
                map.asOf +
                ' 未确认 · 另有 ' +
                stats.upcomingSessions +
                ' 节未来待上 ' +
                hours(stats.upcomingHours)
              }
              tone="sky"
              active={focus === 'pending_today'}
              onClick={() => toggleFocus('pending_today')}
            />
            <KpiButton
              testId="fulfillment-kpi-closing"
              label="本月收尾"
              value={stats.closingPairs + ' 个科次'}
              hint={'截至基准日应履约课次均已扣费、之后暂无排课；不代表合同结课'}
              tone="emerald"
              active={focus === 'closing'}
              onClick={() => toggleFocus('closing')}
            />
          </div>

          {stats.missingDurationSessions > 0 && (
            <div
              role="note"
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-300"
            >
              有 {stats.missingDurationSessions} 节课程时间段无法解析：节次照常计入，小时不完整，不用 0 小时顶替。
            </div>
          )}

          <Card>
            <CardBody className="p-4 sm:p-5">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    aria-label="搜索履约学生"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索学生、ID、科目、学管"
                    className={cn(selectStyle, 'min-w-[220px] flex-1')}
                  />
                  <select
                    aria-label="按学管筛选"
                    value={manager}
                    onChange={(event) => setManager(event.target.value)}
                    className={selectStyle}
                  >
                    <option value="all">全部学管</option>
                    {managers.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="按科目筛选"
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                    className={selectStyle}
                  >
                    <option value="all">全部科目</option>
                    {subjects.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="按履约状态筛选"
                    value={focus}
                    onChange={(event) => setFocus(event.target.value as StateFilter)}
                    className={selectStyle}
                  >
                    {STATE_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  {filtering && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      清空筛选
                    </button>
                  )}
                  <ExportButton
                    onClick={exportNow}
                    disabled={exportRows.length === 0}
                    title="导出当前筛选下的逐节课明细"
                    className="border-slate-900 bg-slate-900 px-3 py-2 text-sm text-white hover:border-slate-700 hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
                  >
                    导出逐节明细 CSV
                  </ExportButton>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    筛出 {visible.length} / 共 {rows.length} 个科次{filtering ? '（已筛选）' : ''} ·
                    点击行尾「节数」查看逐节证据
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        'fulfilled',
                        'in_progress',
                        'pending_charge',
                        'overdue',
                        'pending_today',
                        'scheduled',
                      ] as FulfillmentCellState[]
                    ).map((state) => (
                      <span key={state} className="inline-flex items-center gap-1">
                        <span
                          className={cn(
                            'h-2 w-2 rounded-full',
                            state === 'fulfilled'
                              ? 'bg-emerald-500'
                              : state === 'in_progress'
                                ? 'bg-violet-500'
                                : state === 'pending_charge'
                                  ? 'bg-amber-500'
                                  : state === 'overdue'
                                    ? 'bg-rose-500'
                                    : 'bg-sky-500',
                          )}
                        />
                        {ROW_STATE_LABEL[state]}
                      </span>
                    ))}
                  </span>
                </div>
              </div>

              <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[1040px] border-collapse text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                    <tr>
                      <th scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                        学生
                      </th>
                      <th scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                        学管 / 产品
                      </th>
                      <th scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                        科目
                      </th>
                      <th scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                        整月状态
                      </th>
                      {map.weeks.map((week) => (
                        <th
                          key={week.weekStart}
                          scope="col"
                          title={week.weekStart + ' 至 ' + week.weekEnd}
                          className="min-w-[128px] whitespace-nowrap px-2 py-3 font-medium"
                        >
                          {week.label}
                        </th>
                      ))}
                      <th scope="col" className="whitespace-nowrap px-3 py-3 text-right font-medium">
                        逐节
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                    {visible.map((row) => {
                      const open = expandedKey === row.key;
                      const columnCount = 5 + map.weeks.length;
                      return [
                        <tr
                          key={row.key}
                          data-testid={'fulfillment-row-' + row.key}
                          className={cn(
                            'align-top transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30',
                            open && 'bg-slate-50/70 dark:bg-slate-800/30',
                          )}
                        >
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{row.studentName}</div>
                            <div className="mt-0.5 text-xs text-slate-500">
                              {row.studentId || '缺学生ID'} · {row.grade || '未填年级'}
                            </div>
                            {row.monthClosing && (
                              <span
                                title="只表示截至基准日已安排课程均已扣清且此后无排课，不是合同结课"
                                className="mt-1 inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                              >
                                本月收尾
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600 dark:text-slate-300">
                            <div>{row.manager || '未分配学管'}</div>
                            <div className="mt-0.5 text-slate-500">{row.productTypes.join(' / ') || '产品未填'}</div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 font-medium text-slate-800 dark:text-slate-200">
                            {row.subject}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <Badge variant={ROW_STATE_TONE[row.status]} size="sm">
                              {ROW_STATE_LABEL[row.status]}
                            </Badge>
                          </td>
                          {row.cells.map((cell) => (
                            <td key={cell.weekStart} className="px-1.5 py-2">
                              <div
                                title={cell.weekStart + ' 至 ' + cell.weekEnd + '：' + cellSummary(cell)}
                                className={cn(
                                  'rounded-lg border px-2 py-1.5 text-[11px] leading-4',
                                  cellTone(cell.status),
                                )}
                              >
                                {cellSummary(cell)}
                              </div>
                            </td>
                          ))}
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              aria-expanded={open}
                              aria-label={
                                (open ? '收起 ' : '展开 ') + row.studentName + ' ' + row.subject + ' 逐节明细'
                              }
                              onClick={() => setExpandedKey(open ? null : row.key)}
                              className="whitespace-nowrap rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-white hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              {open ? '收起' : row.sessions.length + ' 节'}
                            </button>
                          </td>
                        </tr>,
                        open ? (
                          <tr key={row.key + '-detail'} data-testid={'fulfillment-detail-' + row.key}>
                            <td colSpan={columnCount} className="bg-slate-50/70 px-4 py-4 dark:bg-slate-800/30">
                              <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs text-slate-500 dark:text-slate-400">
                                <span className="font-medium text-slate-700 dark:text-slate-200">
                                  {row.studentName} · {row.subject} 的逐节记录
                                </span>
                                <span>
                                  共 {row.scheduledSessions} 节 · {hours(row.scheduledHours)}；缺时长{' '}
                                  {row.missingDurationSessions} 节
                                </span>
                              </div>
                              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                                <table className="w-full min-w-[760px] text-left text-xs">
                                  <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/70 dark:text-slate-400">
                                    <tr>
                                      <th className="px-3 py-2 font-medium">日期</th>
                                      <th className="px-3 py-2 font-medium">上课时段</th>
                                      <th className="px-3 py-2 font-medium">课时</th>
                                      <th className="px-3 py-2 font-medium">履约状态</th>
                                      <th className="px-3 py-2 font-medium">任课老师</th>
                                      <th className="px-3 py-2 font-medium">扣费时间</th>
                                      <th className="px-3 py-2 font-medium">排课流水号</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {row.sessions.map((session) => (
                                      <tr key={session.id}>
                                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700 dark:text-slate-200">
                                          {session.date}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">
                                          {session.time || '时长未知'}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                                          {hours(session.hours)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2">
                                          <Badge variant={SESSION_STATE_TONE[session.state]} size="sm">
                                            {SESSION_STATE_LABEL[session.state]}
                                          </Badge>
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">
                                          {session.teacherName || '未填老师'}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500 dark:text-slate-400">
                                          {stamp(session.paidAt)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                          {session.courseId || '—'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        ) : null,
                      ];
                    })}
                    {visible.length === 0 && (
                      <tr>
                        <td
                          colSpan={5 + map.weeks.length}
                          className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                        >
                          <p>当前筛选下没有科次。</p>
                          {filtering && (
                            <button
                              type="button"
                              onClick={clearFilters}
                              className="mt-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              清空筛选查看全部
                            </button>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <details className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                <summary className="cursor-pointer select-none font-medium text-slate-600 dark:text-slate-300">
                  口径与边界（逐节 ≠ 财务月结；没排课不在这张表里）
                </summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 leading-5">
                  {map.notes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </details>
            </CardBody>
          </Card>
        </>
      )}
    </div>
  );
}
