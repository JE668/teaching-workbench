import { Card } from '../ui/Card';
import type { PersonalAttendanceBoard } from '../../lib/operations';

const hours = (value: number | null): string => value === null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + 'h';
const pct = (value: number | null): string => value === null ? '—' : value.toFixed(1) + '%';
const TH = 'whitespace-nowrap px-2 py-2 text-left font-medium text-slate-500 dark:text-slate-400';
const TD = 'whitespace-nowrap px-2 py-2 tabular-nums text-slate-700 dark:text-slate-300';

function AttendanceKpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return <div className='rounded-xl border border-sky-100 bg-sky-50/50 p-3 dark:border-sky-900/60 dark:bg-sky-950/20'>
    <p className='text-[11px] text-slate-500 dark:text-slate-400'>{label}</p>
    <p className='mt-1 text-xl font-semibold leading-tight tabular-nums text-slate-900 dark:text-white'>{value}</p>
    <p className='mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400'>{hint}</p>
  </div>;
}
function sessionText(value: number, rows: number): string {
  return value > 0 ? `${hours(value)} · ${rows} 节` : '—';
}

/** 个性化逐节考勤的当前周与逐日节奏。数字全部来自已扣费课次；排课与考勤确认只作过程量。 */
export default function PersonalAttendanceCard({ board }: { board: PersonalAttendanceBoard }) {
  const { week, forecast: f } = board;
  const paceHint = f.status === 'ok'
    ? `近 7 日（${f.windowFrom}～${f.windowTo}）日均 ${hours(f.dailyAverageHours)} × 剩余 ${f.remainingDays} 个日历日 + 已累计 ${hours(f.cumulativeChargedHours)}；另有待上课 ${hours(f.upcomingScheduledHours)}。`
    : f.status === 'insufficient_window'
      ? `近 7 个自然日不足 5 天观察期（当前 ${f.observedDays} 天），暂不外推。已累计 ${hours(f.cumulativeChargedHours)}，另有待上课 ${hours(f.upcomingScheduledHours)}。`
      : `有 ${board.missingDurationRows} 行课程时间无法解析，暂停外推。已累计 ${hours(f.cumulativeChargedHours)}，另有待上课 ${hours(f.upcomingScheduledHours)}。`;
  const targetHint = f.projectedMonthHours !== null && f.targetHours !== null && f.projectedCompletionPct !== null
    ? ` 对目标 ${hours(f.targetHours)} 完成 ${pct(f.projectedCompletionPct)}（${f.projectedGapHours !== null && f.projectedGapHours >= 0 ? '预计超 ' + hours(f.projectedGapHours) : '预计缺 ' + hours(f.projectedGapHours === null ? null : Math.abs(f.projectedGapHours))}）。`
    : '';
  return <Card>
    <div data-testid='personal-attendance-card'>
      <div className='flex flex-wrap items-start justify-between gap-2'>
        <div>
          <h4 className='text-sm font-semibold text-slate-800 dark:text-slate-100'>当前周个性化课消节奏</h4>
          <p className='mt-1 text-[11px] text-slate-500 dark:text-slate-400'>统计周 {week.weekStart}～{week.weekEnd} · 数据截至 {board.asOf} · BI 快照 {board.snapshotDate} · 本月 {board.rows} 节（学生×课程）</p>
        </div>
        <span className='rounded-full bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-700 dark:bg-sky-500/10 dark:text-sky-300'>逐节扣费口径</span>
      </div>

      <div className='mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
        <AttendanceKpi label='本周已扣费课消' value={hours(week.chargedHours)} hint={`本周已排 ${hours(week.scheduledHours)}，截至基准日已到 ${hours(week.scheduledToDateHours)}；扣费 / 已到排课 ${pct(week.chargedOverScheduledPct)}。`} />
        <AttendanceKpi label='本周已确认考勤' value={hours(week.attendedHours)} hint={`老师提交且学管确认 / 已到排课 ${pct(week.attendanceConfirmPct)}；已确认待扣费 ${board.unchargedAttendedRows} 节 · ${hours(board.unchargedAttendedHours)}。`} />
        <AttendanceKpi label='本月累计已扣费（逐节）' value={hours(board.chargedHours)} hint={`${board.chargedRows} 节已扣费 · ${board.datesWithChargedHours} 个授课日；本周合计 ${week.chargedRows} 节，上周扣费 ${hours(week.priorWeekChargedHours)}。`} />
        <AttendanceKpi label='本月逐节节奏外推' value={hours(f.projectedMonthHours)} hint={paceHint + targetHint} />
      </div>

      <div className='mt-3 overflow-x-auto'>
        <table data-testid='attendance-week-table' className='w-full text-xs'>
          <thead><tr><th className={TH}>日期</th><th className={TH}>排课（计划）</th><th className={TH}>已确认考勤</th><th className={TH}>已扣费课消</th></tr></thead>
          <tbody>
            {week.days.map(day => <tr key={day.date} className='border-t border-slate-100 dark:border-slate-800'>
              <td className={TD}>{day.date.slice(5)} <span className='text-slate-400'>{day.weekday}</span>{day.date === board.asOf ? <span className='ml-1 rounded bg-sky-50 px-1 text-[10px] text-sky-700 dark:bg-sky-500/10 dark:text-sky-300'>基准日</span> : null}{day.date > board.asOf ? <span className='ml-1 text-[10px] text-slate-400'>未到</span> : null}</td>
              <td className={TD}>{sessionText(day.scheduledHours, day.scheduledRows)}</td>
              <td className={TD}>{sessionText(day.attendedHours, day.attendedRows)}</td>
              <td className={TD + ' font-medium text-emerald-700 dark:text-emerald-300'}>{sessionText(day.chargedHours, day.chargedRows)}</td>
            </tr>)}
          </tbody>
          <tfoot><tr className='border-t border-slate-200 font-semibold dark:border-slate-700'>
            <td className={TD}>本周合计</td><td className={TD}>{hours(week.scheduledHours)}</td><td className={TD}>{hours(week.attendedHours)}</td><td className={TD}>{hours(week.chargedHours)}</td>
          </tr></tfoot>
        </table>
      </div>
      <p className='mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400'>未来排课只展示计划，不计入已考勤或已扣费。周报与月报的财务结算口径保持原样；本表用于观察本周逐日节奏和提前发现滞后。</p>
      <details className='mt-2'><summary className='cursor-pointer text-[11px] font-medium text-slate-500 dark:text-slate-400'>逐节考勤口径说明</summary><ul className='mt-1.5 space-y-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400'>{board.notes.map((note, index) => <li key={index}>· {note}</li>)}</ul></details>
    </div>
  </Card>;
}
