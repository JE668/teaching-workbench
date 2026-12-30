import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Card } from '../ui/Card';
import { fetchCapacityForecast, type CapacityForecast, type ForecastLine } from '../../lib/operations';
import PersonalAttendanceCard from './PersonalAttendanceCard';
import { InlineEmpty } from '../ui/InlineEmpty';

const money = (value: number | null) =>
  value === null ? '—' : '¥' + value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pctText = (value: number | null) => (value === null ? '—' : value.toFixed(1) + '%');
const signedPct = (value: number | null) => (value === null ? '—' : (value > 0 ? '+' : '') + value.toFixed(1) + '%');
const hoursText = (value: number | null) =>
  value === null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + 'h';
const TH = 'whitespace-nowrap px-2 py-2 text-left font-medium text-slate-500 dark:text-slate-400';
const TD = 'whitespace-nowrap px-2 py-2 tabular-nums text-slate-700 dark:text-slate-300';
const DEPT_SOURCE: Record<string, string> = {
  manual: '人工归属',
  roster: '学管/教师名册识别',
  organization: 'BOSS 部门字段',
  unassigned: '未归属',
  absent: '本月无发生',
};

function Kpi({
  label,
  value,
  hint,
  children,
}: {
  label: string;
  value: string;
  hint: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/40">
      <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-xl font-semibold leading-tight tabular-nums text-slate-900 dark:text-white">{value}</p>
      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p>
      {children}
    </div>
  );
}
function Bar({ value, tone }: { value: number | null; tone: 'sky' | 'amber' }) {
  const width = Math.max(0, Math.min(100, value ?? 0));
  return (
    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
      <div
        className={tone === 'sky' ? 'h-full rounded-full bg-sky-500' : 'h-full rounded-full bg-amber-500'}
        style={{ width: width + '%' }}
      />
    </div>
  );
}
function ComparisonCell({ value, yoy }: { value: number | null; yoy: number | null }) {
  const tone =
    yoy === null
      ? 'text-slate-500'
      : yoy > 0
        ? 'text-emerald-600 dark:text-emerald-400'
        : yoy < 0
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-slate-500';
  return (
    <>
      <td className={TD}>{money(value)}</td>
      <td className={TD + ' ' + tone}>{signedPct(yoy)}</td>
    </>
  );
}
function baseLine(row: ForecastLine): ForecastLine {
  return row;
}

/** 月度课时与目标产能预测：月度经营证据 + 明确标注的口径限制，不把计划当实际。 */
export default function CapacityForecastPanel({ month }: { month: string }) {
  const [data, setData] = useState<CapacityForecast | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchCapacityForecast(month));
    } catch (err) {
      setError(err instanceof Error ? err.message : '月度产能预测加载失败');
    } finally {
      setLoading(false);
    }
  }, [month]);
  useEffect(() => {
    void load();
  }, [load, reload]);

  if (loading && !data)
    return (
      <Card className="p-5">
        <div className="py-6 text-center text-xs text-slate-500">产能预测加载中…</div>
      </Card>
    );
  if (error)
    return (
      <Card className="p-5">
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 text-sm text-rose-600 dark:text-rose-300"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReload((n) => n + 1)}
            className="rounded-lg border border-slate-200 px-3 py-1 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            重试
          </button>
        </div>
      </Card>
    );
  if (!data)
    return (
      <Card className="p-5">
        <InlineEmpty
          title="当前账号还没有可用于预测的月度数据"
          hint="先在「课时与产能」同步月度概览与逐节考勤，回到这里会按最新月份重算。"
        />
      </Card>
    );
  const task = data.taskAchievement;
  const h = data.hoursForecast;
  return (
    <div className="space-y-4" data-testid="capacity-forecast-panel">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">月度课时与目标产能预测</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              统计月 {data.month} · 预测基准 {data.asOf} · 同比基期 {data.previousYearMonth}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReload((n) => n + 1)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            刷新预测
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi
            label="任务达成额（新签 + 续费）"
            value={money(task.achievement)}
            hint={
              task.targetAmount === null
                ? '学管任务目标待设置；退费 ' + money(task.refundAmount) + ' 单列，不冲减达成。'
                : '任务 ' +
                  money(task.targetAmount) +
                  ' · 达成率 ' +
                  pctText(task.completionPct) +
                  '；退费 ' +
                  money(task.refundAmount) +
                  ' 单列，不冲减达成。'
            }
          />
          <Kpi
            label="退费与净业绩"
            value={money(task.refundAmount)}
            hint={'净业绩 ' + money(task.netAmount) + '；退费仅展示，不影响任务达成率。'}
          />
          <Kpi
            label="本月个性化累计课时"
            value={hoursText(h.actualHours)}
            hint={
              '实际数据截至 ' +
              (h.dataAsOf ?? '—') +
              ' · 目标 ' +
              hoursText(h.targetHours) +
              ' · 完成 ' +
              pctText(h.completionPct)
            }
          >
            <Bar value={h.completionPct} tone="sky" />
          </Kpi>
          <Kpi
            label="预计全月个性化课时"
            value={hoursText(h.projectedHours)}
            hint={
              '预计目标完成 ' +
              pctText(h.projectedCompletionPct) +
              ' · 预计' +
              (h.projectedGapHours === null
                ? '差 —'
                : h.projectedGapHours >= 0
                  ? '超 ' + hoursText(h.projectedGapHours)
                  : '缺 ' + hoursText(Math.abs(h.projectedGapHours)))
            }
          >
            <Bar value={h.projectedCompletionPct} tone="amber" />
          </Kpi>
        </div>
      </Card>

      <Card className="p-5">
        <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">课时目标预测</h4>
        <div className="mt-3 grid gap-2 text-xs text-slate-600 dark:text-slate-300 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            工作日进度：
            <b>
              {h.elapsedWorkingDays}/{h.totalWorkingDays}
            </b>
            （{pctText(h.workingProgressPct)}，截至 {h.progressAsOf}）
          </div>
          <div>
            当前距离目标：<b>{hoursText(h.gapHours)}</b>
          </div>
          <div>
            本周计划课时（排课口径）：<b>{hoursText(h.thisWeekPlanHours)}</b>
          </div>
          <div>
            下周计划课时（排课口径）：<b>{hoursText(h.nextWeekPlanHours)}</b>
          </div>
          <div>
            本周在读计划科次：<b>{h.activePlanPairs === null ? '—' : h.activePlanPairs}</b>
          </div>
          <div>
            较上周新出现的计划科次：<b>{h.newPlanPairs === null ? '—' : h.newPlanPairs}</b>
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          预测式：已同步的个性化月累计课时 ÷ 已过工作日占比。
          {data.attendance
            ? '月报基线仍按工作日线性外推；下方逐节考勤单独按实际扣费节奏观察，两套口径不混算，也不把计划当成已完成课时。'
            : '当前周逐日个性化考勤尚未入库，周计划课时与计划科次只作前瞻参考，不并入预计课时，也不把计划当成已完成课时。'}
        </p>
      </Card>

      {data.attendance ? <PersonalAttendanceCard board={data.attendance} /> : null}

      <Card className="p-5">
        <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          部门当月现金流（新签 + 续费，退费单列）
        </h4>
        <div className="mt-3 overflow-x-auto">
          <table data-testid="forecast-department-table" className="w-full text-xs">
            <thead>
              <tr>
                <th className={TH}>部门</th>
                <th className={TH}>达成额</th>
                <th className={TH}>退费单列</th>
                <th className={TH}>净额</th>
                <th className={TH}>占比</th>
                <th className={TH}>去年同月</th>
                <th className={TH}>同比</th>
              </tr>
            </thead>
            <tbody>
              {data.byDepartment.map((row) => (
                <tr key={row.key} className="border-t border-slate-100 dark:border-slate-800">
                  <td className={TD} title={DEPT_SOURCE[row.classification] ?? row.classification}>
                    {row.label}
                  </td>
                  <td className={TD}>{money(row.amount)}</td>
                  <td className={TD}>{money(row.refundAmount)}</td>
                  <td className={TD}>{money(row.netAmount)}</td>
                  <td className={TD}>{pctText(row.sharePct)}</td>
                  <ComparisonCell value={row.lastYearAmount} yoy={row.yoyPct} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-5">
          <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">科组营收与个性化课时同比</h4>
          <div className="mt-3 overflow-x-auto">
            <table data-testid="forecast-group-table" className="w-full text-xs">
              <thead>
                <tr>
                  <th className={TH}>科组</th>
                  <th className={TH}>营业收入</th>
                  <th className={TH}>占比</th>
                  <th className={TH}>去年同月营收</th>
                  <th className={TH}>营收同比</th>
                  <th className={TH}>个性化课时</th>
                  <th className={TH}>去年同月课时</th>
                  <th className={TH}>课时同比</th>
                </tr>
              </thead>
              <tbody>
                {data.byGroup.map((row) => (
                  <tr key={row.key} className="border-t border-slate-100 dark:border-slate-800">
                    <td className={TD}>{row.label}</td>
                    <td className={TD}>{money(baseLine(row).amount)}</td>
                    <td className={TD}>{pctText(row.sharePct)}</td>
                    <ComparisonCell value={row.lastYearAmount} yoy={row.yoyPct} />
                    <td className={TD}>{hoursText(row.hours)}</td>
                    <td className={TD}>{hoursText(row.lastYearHours)}</td>
                    <td className={TD}>{signedPct(row.hoursYoyPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card className="p-5">
          <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">校区营收与课时同比</h4>
          <div className="mt-3 overflow-x-auto">
            <table data-testid="forecast-campus-table" className="w-full text-xs">
              <thead>
                <tr>
                  <th className={TH}>校区</th>
                  <th className={TH}>实际营收</th>
                  <th className={TH}>占比</th>
                  <th className={TH}>去年同月营收</th>
                  <th className={TH}>营收同比</th>
                  <th className={TH}>个性化课时</th>
                  <th className={TH}>去年同月课时</th>
                  <th className={TH}>课时同比</th>
                </tr>
              </thead>
              <tbody>
                {data.byCampus.map((row) => (
                  <tr key={row.key} className="border-t border-slate-100 dark:border-slate-800">
                    <td className={TD}>{row.label}</td>
                    <td className={TD}>{money(row.amount)}</td>
                    <td className={TD}>{pctText(row.sharePct)}</td>
                    <ComparisonCell value={row.lastYearAmount} yoy={row.yoyPct} />
                    <td className={TD} title={row.hoursAsOf ? 'BI 科组饱和度快照期间：' + row.hoursAsOf : undefined}>
                      {hoursText(row.hours)}
                    </td>
                    <td className={TD}>{hoursText(row.lastYearHours)}</td>
                    <td className={TD}>{signedPct(row.hoursYoyPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.byCampus.some((row) => row.hoursAsOf) ? (
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              校区课时为 BI 科组饱和度快照期间的小计（截至 {data.byCampus.find((row) => row.hoursAsOf)?.hoursAsOf}
              ），不等于整月最终课消；整月预测以个性化实际课时为准。
            </p>
          ) : null}
        </Card>
      </div>

      <Card className="p-5">
        <details open>
          <summary className="cursor-pointer text-xs font-medium text-slate-600 dark:text-slate-300">
            预测口径与数据边界
          </summary>
          <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {data.notes.map((note, index) => (
              <li key={index}>· {note}</li>
            ))}
          </ul>
        </details>
      </Card>
    </div>
  );
}
