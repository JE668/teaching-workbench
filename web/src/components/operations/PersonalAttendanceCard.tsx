import { useMemo, useState } from 'react';
import { Card } from '../ui/Card';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../ui/TableSort';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import type { AttendancePendingRow, AttendancePendingState, PersonalAttendanceBoard } from '../../lib/operations';

const hours = (value: number | null): string =>
  value === null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + 'h';
const pct = (value: number | null): string => (value === null ? '—' : value.toFixed(1) + '%');
const TH = 'whitespace-nowrap px-2 py-2 text-left font-medium text-slate-500 dark:text-slate-400';
const TD = 'whitespace-nowrap px-2 py-2 tabular-nums text-slate-700 dark:text-slate-300';
type DaySortKey = 'date' | 'scheduled' | 'attended' | 'charged';
type PendingSortKey = 'date' | 'time' | 'student' | 'subject' | 'hours' | 'teacher' | 'manager' | 'state';

function AttendanceKpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-3 dark:border-sky-900/60 dark:bg-sky-950/20">
      <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-xl font-semibold leading-tight tabular-nums text-slate-900 dark:text-white">{value}</p>
      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p>
    </div>
  );
}
function sessionText(value: number, rows: number): string {
  return value > 0 ? `${hours(value)} · ${rows} 节` : '—';
}
const PENDING_LABEL: Record<AttendancePendingState, string> = {
  pending_charge: '已确认待扣费',
  pending_manager_confirm: '待学管确认',
  pending_attendance: '待老师考勤',
};
const STATE_FILTERS: { key: 'all' | AttendancePendingState; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending_charge', label: '待扣费' },
  { key: 'pending_manager_confirm', label: '待学管确认' },
  { key: 'pending_attendance', label: '待老师考勤' },
];
const PENDING_COLUMNS: CsvColumn<AttendancePendingRow>[] = [
  { label: '日期', value: (row) => row.courseDate },
  { label: '时间', value: (row) => row.courseTime },
  { label: '学生', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '科目', value: (row) => row.subject },
  { label: '课时', value: (row) => row.durationHours },
  { label: '任课老师', value: (row) => row.teacherName },
  { label: '学管师', value: (row) => row.managerName },
  { label: '待处理', value: (row) => PENDING_LABEL[row.state] },
];
const PENDING_TONE = {
  pending_charge: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  pending_manager_confirm: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300',
  pending_attendance: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
} as const;
const PENDING_FILTER_TONE: Record<'all' | AttendancePendingState, string> = {
  all: 'text-slate-600 dark:text-slate-300',
  pending_charge: 'text-amber-700 dark:text-amber-300',
  pending_manager_confirm: 'text-indigo-700 dark:text-indigo-300',
  pending_attendance: 'text-slate-600 dark:text-slate-300',
};

/** 个性化逐节考勤的当前周与逐日节奏。数字全部来自已扣费课次；排课与考勤确认只作过程量。 */
export default function PersonalAttendanceCard({ board }: { board: PersonalAttendanceBoard }) {
  const { week, forecast: f } = board;
  const pending = board.pending ?? [];
  const pendingCounts = { pending_charge: 0, pending_manager_confirm: 0, pending_attendance: 0 };
  for (const row of pending) pendingCounts[row.state] += 1;
  const [stateFilter, setStateFilter] = useState<'all' | AttendancePendingState>('all');
  const [query, setQuery] = useState('');
  const [pendingSort, setPendingSort] = useState<SortState<PendingSortKey> | null>(null);
  const [daySort, setDaySort] = useState<SortState<DaySortKey> | null>(null);
  const normalizedQuery = query.trim().toLowerCase();
  const visiblePending = useMemo(() => {
    const filtered = pending.filter((row) => {
      if (stateFilter !== 'all' && row.state !== stateFilter) return false;
      if (!normalizedQuery) return true;
      return [
        row.studentName,
        row.studentId,
        row.subject,
        row.teacherName,
        row.managerName,
        row.courseId,
        row.courseDate,
        row.courseTime,
      ].some((value) => (value ?? '').toLowerCase().includes(normalizedQuery));
    });
    return sortTableRows(filtered, pendingSort, {
      date: (row) => row.courseDate,
      time: (row) => row.courseTime,
      student: (row) => row.studentName,
      subject: (row) => row.subject,
      hours: (row) => row.durationHours,
      teacher: (row) => row.teacherName,
      manager: (row) => row.managerName,
      state: (row) => PENDING_LABEL[row.state] ?? row.state,
    });
  }, [pending, stateFilter, normalizedQuery, pendingSort]);
  const sortedDays = useMemo(
    () =>
      sortTableRows(week.days, daySort, {
        date: (day) => day.date,
        scheduled: (day) => day.scheduledHours,
        attended: (day) => day.attendedHours,
        charged: (day) => day.chargedHours,
      }),
    [week.days, daySort],
  );
  const filteringPending = stateFilter !== 'all' || normalizedQuery.length > 0;
  const visiblePendingHours = visiblePending.reduce((sum, row) => sum + (row.durationHours ?? 0), 0);
  const clearPendingFilters = () => {
    setStateFilter('all');
    setQuery('');
  };
  const exportPending = () =>
    downloadCsv(
      '个性化待处理课次-' + board.asOf + (filteringPending ? '-筛选结果' : ''),
      PENDING_COLUMNS,
      visiblePending,
    );
  const paceHint =
    f.status === 'ok'
      ? `近 7 日（${f.windowFrom}～${f.windowTo}）日均 ${hours(f.dailyAverageHours)} × 剩余 ${f.remainingDays} 个日历日 + 已累计 ${hours(f.cumulativeChargedHours)}；另有待上课 ${hours(f.upcomingScheduledHours)}。`
      : f.status === 'insufficient_window'
        ? `近 7 个自然日不足 5 天观察期（当前 ${f.observedDays} 天），暂不外推。已累计 ${hours(f.cumulativeChargedHours)}，另有待上课 ${hours(f.upcomingScheduledHours)}。`
        : `有 ${board.missingDurationRows} 行课程时间无法解析，暂停外推。已累计 ${hours(f.cumulativeChargedHours)}，另有待上课 ${hours(f.upcomingScheduledHours)}。`;
  const targetHint =
    f.projectedMonthHours !== null && f.targetHours !== null && f.projectedCompletionPct !== null
      ? ` 对目标 ${hours(f.targetHours)} 完成 ${pct(f.projectedCompletionPct)}（${f.projectedGapHours !== null && f.projectedGapHours >= 0 ? '预计超 ' + hours(f.projectedGapHours) : '预计缺 ' + hours(f.projectedGapHours === null ? null : Math.abs(f.projectedGapHours))}）。`
      : '';
  return (
    <Card>
      <div data-testid="personal-attendance-card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">当前周个性化课消节奏</h4>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              统计周 {week.weekStart}～{week.weekEnd} · 数据截至 {board.asOf} · BI 快照 {board.snapshotDate} · 本月{' '}
              {board.rows} 节（学生×课程）
            </p>
          </div>
          <span className="rounded-full bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
            逐节扣费口径
          </span>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <AttendanceKpi
            label="本周已扣费课消"
            value={hours(week.chargedHours)}
            hint={`本周已排 ${hours(week.scheduledHours)}，截至基准日已到 ${hours(week.scheduledToDateHours)}；扣费 / 已到排课 ${pct(week.chargedOverScheduledPct)}。`}
          />
          <AttendanceKpi
            label="本周已确认考勤"
            value={hours(week.attendedHours)}
            hint={`老师提交且学管确认 / 已到排课 ${pct(week.attendanceConfirmPct)}；已确认待扣费 ${board.unchargedAttendedRows} 节 · ${hours(board.unchargedAttendedHours)}。`}
          />
          <AttendanceKpi
            label="本月累计已扣费（逐节）"
            value={hours(board.chargedHours)}
            hint={`${board.chargedRows} 节已扣费 · ${board.datesWithChargedHours} 个授课日；本周合计 ${week.chargedRows} 节，上周扣费 ${hours(week.priorWeekChargedHours)}。`}
          />
          <AttendanceKpi label="本月逐节节奏外推" value={hours(f.projectedMonthHours)} hint={paceHint + targetHint} />
        </div>

        <div className="mt-3 overflow-x-auto">
          <table data-testid="attendance-week-table" className="w-full text-xs">
            <thead>
              <tr>
                <SortHeader
                  label="日期"
                  sortKey="date"
                  sort={daySort}
                  onSort={(key) => setDaySort((prev) => nextSort(prev, key, 'asc'))}
                  className={TH}
                />
                <SortHeader
                  label="排课（计划）"
                  sortKey="scheduled"
                  sort={daySort}
                  onSort={(key) => setDaySort((prev) => nextSort(prev, key, 'desc'))}
                  className={TH}
                />
                <SortHeader
                  label="已确认考勤"
                  sortKey="attended"
                  sort={daySort}
                  onSort={(key) => setDaySort((prev) => nextSort(prev, key, 'desc'))}
                  className={TH}
                />
                <SortHeader
                  label="已扣费课消"
                  sortKey="charged"
                  sort={daySort}
                  onSort={(key) => setDaySort((prev) => nextSort(prev, key, 'desc'))}
                  className={TH}
                />
              </tr>
            </thead>
            <tbody>
              {sortedDays.map((day) => (
                <tr key={day.date} className="border-t border-slate-100 dark:border-slate-800">
                  <td className={TD}>
                    {day.date.slice(5)} <span className="text-slate-500">{day.weekday}</span>
                    {day.date === board.asOf ? (
                      <span className="ml-1 rounded bg-sky-50 px-1 text-[11px] text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
                        基准日
                      </span>
                    ) : null}
                    {day.date > board.asOf ? <span className="ml-1 text-[11px] text-slate-500">未到</span> : null}
                  </td>
                  <td className={TD}>{sessionText(day.scheduledHours, day.scheduledRows)}</td>
                  <td className={TD}>{sessionText(day.attendedHours, day.attendedRows)}</td>
                  <td className={TD + ' font-medium text-emerald-700 dark:text-emerald-300'}>
                    {sessionText(day.chargedHours, day.chargedRows)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 font-semibold dark:border-slate-700">
                <td className={TD}>本周合计</td>
                <td className={TD}>{hours(week.scheduledHours)}</td>
                <td className={TD}>{hours(week.attendedHours)}</td>
                <td className={TD}>{hours(week.chargedHours)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          未来排课只展示计划，不计入已考勤或已扣费。周报与月报的财务结算口径保持原样；本表用于观察本周逐日节奏和提前发现滞后。
        </p>

        <section
          data-testid="attendance-pending-list"
          className="mt-4 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 dark:border-amber-900/60 dark:bg-amber-950/10"
        >
          <div>
            <h5 className="text-xs font-semibold text-slate-800 dark:text-slate-100">本月截至基准日待处理课次</h5>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              先处理已确认待扣费，再跟进学管确认与老师考勤；确认并扣费后自动移出。
            </p>
          </div>
          {pending.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div
                className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums"
                aria-label="按待处理状态筛选"
              >
                {STATE_FILTERS.map((item) => {
                  const active = stateFilter === item.key;
                  const count = item.key === 'all' ? pending.length : pendingCounts[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      title={item.key === 'all' ? '查看全部待处理课次' : '只看' + item.label}
                      onClick={() => setStateFilter(stateFilter === item.key && item.key !== 'all' ? 'all' : item.key)}
                      className={
                        'rounded-full border px-2 py-0.5 font-medium transition ' +
                        PENDING_FILTER_TONE[item.key] +
                        ' ' +
                        (active
                          ? 'border-slate-400 bg-white shadow-sm dark:border-slate-500 dark:bg-slate-800'
                          : 'border-transparent bg-white/65 hover:border-amber-200 dark:bg-slate-900/50 dark:hover:border-slate-600')
                      }
                    >
                      {item.label} {count}
                    </button>
                  );
                })}
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label="搜索待处理课次"
                  placeholder="搜学生 / 老师 / 学管 / 科目 / 日期"
                  className="w-56 rounded-lg border border-amber-200/80 bg-white px-2.5 py-1 text-xs text-slate-700 outline-none placeholder:text-slate-500 focus:border-amber-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                />
                {filteringPending && (
                  <button
                    type="button"
                    onClick={clearPendingFilters}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    清空筛选
                  </button>
                )}
                {visiblePending.length > 0 && (
                  <button
                    type="button"
                    onClick={exportPending}
                    title="按当前筛选条件导出 CSV"
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-50 dark:border-amber-900 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/30"
                  >
                    导出当前 {visiblePending.length} 节
                  </button>
                )}
              </div>
            </div>
          )}
          {filteringPending && pending.length > 0 && (
            <p
              data-testid="attendance-pending-summary"
              className="mt-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
            >
              显示 {visiblePending.length} / {pending.length} 节 · 合计 {hours(visiblePendingHours)}
            </p>
          )}
          {pending.length === 0 ? (
            <p
              data-testid="attendance-pending-empty"
              className="mt-2 rounded-lg bg-white/70 px-2.5 py-2 text-[11px] text-emerald-700 dark:bg-slate-900/50 dark:text-emerald-300"
            >
              没有待处理的已到课次，考勤确认与扣费均已跟上。
            </p>
          ) : visiblePending.length === 0 ? (
            <p
              data-testid="attendance-pending-filter-empty"
              className="mt-2 rounded-lg border border-amber-100 bg-white/80 px-3 py-4 text-center text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400"
            >
              没有符合筛选条件的待处理课次。
            </p>
          ) : (
            <div className="mt-2 max-h-80 overflow-auto rounded-lg border border-amber-100 bg-white dark:border-slate-800 dark:bg-slate-900/50">
              <table data-testid="attendance-pending-table" className="w-full text-xs">
                <thead className="sticky top-0 bg-white dark:bg-slate-900">
                  <tr>
                    <SortHeader
                      label="日期"
                      sortKey="date"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'asc'))}
                      className={TH}
                    />
                    <SortHeader
                      label="时间"
                      sortKey="time"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'asc'))}
                      className={TH}
                    />
                    <SortHeader
                      label="学生"
                      sortKey="student"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'asc'))}
                      className={TH}
                    />
                    <SortHeader
                      label="科目"
                      sortKey="subject"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'asc'))}
                      className={TH}
                    />
                    <SortHeader
                      label="课时"
                      sortKey="hours"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'desc'))}
                      className={TH}
                    />
                    <SortHeader
                      label="任课老师"
                      sortKey="teacher"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'asc'))}
                      className={TH}
                    />
                    <SortHeader
                      label="学管师"
                      sortKey="manager"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'asc'))}
                      className={TH}
                    />
                    <SortHeader
                      label="待处理"
                      sortKey="state"
                      sort={pendingSort}
                      onSort={(key) => setPendingSort((prev) => nextSort(prev, key, 'asc'))}
                      className={TH}
                    />
                  </tr>
                </thead>
                <tbody>
                  {visiblePending.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100 dark:border-slate-800">
                      <td className={TD}>{row.courseDate.slice(5)}</td>
                      <td className={TD} title={row.courseId ? '课程编号 ' + row.courseId : undefined}>
                        {row.courseTime || '—'}
                      </td>
                      <td className={TD + ' font-medium text-slate-800 dark:text-slate-100'}>{row.studentName}</td>
                      <td className={TD}>{row.subject}</td>
                      <td className={TD}>{hours(row.durationHours)}</td>
                      <td className={TD}>{row.teacherName || '—'}</td>
                      <td className={TD}>{row.managerName || '—'}</td>
                      <td className={TD}>
                        <span
                          className={
                            'inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ' +
                            PENDING_TONE[row.state]
                          }
                        >
                          {PENDING_LABEL[row.state]}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            范围是 {board.asOf}{' '}
            当日已开始及更早的未结课次；当天还没到开始时间的排课不会提前催办。待老师考勤不等于已逾期，也不代表财务确认结果。
          </p>
        </section>
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] font-medium text-slate-500 dark:text-slate-400">
            逐节考勤口径说明
          </summary>
          <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {board.notes.map((note, index) => (
              <li key={index}>· {note}</li>
            ))}
          </ul>
        </details>
      </div>
    </Card>
  );
}
