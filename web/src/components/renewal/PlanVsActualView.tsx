import { Check, CircleHelp, Download, Target, Users } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import KpiCard, { type KpiFreshness } from './KpiCard';
import type { PlanVsActualOverview, PlanVsActualRow } from '../../lib/renewal';
import { downloadCsv } from '../../lib/exportCsv';

/**
 * 计划 vs 实际。
 *
 * 为什么单独一屏：续费分配是「月初定下的目标」，个人业绩统计是「月底真实签的」。
 * 两者放在同一张表里并排看，学管才知道是该补缺口还是目标定高了；
 * 只看总数会把「张三分给了没签、李四没分却签了」平均掉，等于什么都没说。
 */

const CNY = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 });

function fmtMoney(n: number): string {
  return CNY.format(n);
}

interface Props {
  overview: PlanVsActualOverview;
  freshness?: KpiFreshness;
}

/** 达成率着色：≥100 绿、≥60 琥珀、其余红——只有「明显滞后」才用红，避免整屏报警。 */
function rateTone(rate: number | null): string {
  if (rate === null) return 'text-slate-400 dark:text-slate-500';
  if (rate >= 100) return 'text-emerald-600 dark:text-emerald-400';
  if (rate >= 60) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}

function barWidth(rate: number | null): number {
  if (rate === null) return 0;
  return Math.min(100, Math.max(0, rate));
}

function ManagerRow({ row }: { row: PlanVsActualRow }) {
  return (
    <tr className="border-b border-slate-100 last:border-0 dark:border-slate-800">
      <td className="py-2.5 pr-3 font-medium text-slate-700 dark:text-slate-200">{row.manager}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{fmtMoney(row.planAmount)}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{fmtMoney(row.actualAmount)}</td>
      <td className={'py-2.5 pr-3 text-right tabular-nums font-semibold ' + (row.gap >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
        {row.gap >= 0 ? '+' : ''}{fmtMoney(row.gap)}
      </td>
      <td className="py-2.5 pr-3 text-right tabular-nums">
        <span className={'font-semibold ' + rateTone(row.rate)}>
          {row.rate === null ? '—' : row.rate + '%'}
        </span>
      </td>
      <td className="w-32 py-2.5 pl-2">
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            className={'h-1.5 rounded-full ' + (row.gap >= 0 ? 'bg-emerald-500' : 'bg-sky-500')}
            style={{ width: barWidth(row.rate) + '%' }}
          />
        </div>
      </td>
      <td className="py-2.5 pl-3 text-right tabular-nums text-xs text-slate-400 dark:text-slate-500">
        {row.planStudents} 人 · {row.planKeci} 科次 · {row.actualContracts} 份合同
      </td>
    </tr>
  );
}

export default function PlanVsActualView({ overview, freshness }: Props) {
  const { rows, totals } = overview;

  if (rows.length === 0) {
    return (
      <Card className="h-full">
        <CardHeader title="计划 vs 实际" description="续费分配 ↔ 个人业绩统计" icon={<Target className="h-5 w-5" />} />
        <CardBody className="p-4">
          <EmptyState
            icon={<Target className="h-7 w-7" />}
            title="本批次没有可对比的分配与业绩数据"
            description="计划 vs 实际要同时有「续费分配」的计划金额和「个人业绩」的实际金额，本批次缺少其中一侧或两侧都没有金额行。"
          />
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard
          label="计划金额"
          value={fmtMoney(totals.planAmount)}
          tone="brand"
          freshness={freshness}
          icon={<Target className="h-4 w-4" />}
          hint={totals.planStudents + ' 名学生 · ' + totals.planKeci + ' 科次 · ' + totals.planHours + ' 课时'}
        />
        <KpiCard
          label="实际签约"
          value={fmtMoney(totals.actualAmount)}
          tone="sky"
          freshness={freshness}
          icon={<Check className="h-4 w-4" />}
          hint={totals.actualContracts + ' 份续费合同'}
        />
        <KpiCard
          label="差额"
          value={(totals.gap >= 0 ? '+' : '') + fmtMoney(totals.gap)}
          tone={totals.gap >= 0 ? 'emerald' : 'amber'}
          freshness={freshness}
          icon={<CircleHelp className="h-4 w-4" />}
          hint={totals.gap >= 0 ? '实际超计划' : '尚未签满，缺口见右侧未认领'}
        />
        <KpiCard
          label="达成率"
          value={totals.rate === null ? '—' : totals.rate + '%'}
          tone="violet"
          freshness={freshness}
          icon={<Users className="h-4 w-4" />}
          hint="实际 ÷ 计划，按学管汇总口径"
        />
      </div>

      <Card>
        <CardHeader
          title="按学管对比"
          description="计划来自「续费分配」，实际来自「个人业绩统计」；两边都按学管姓名聚合"
          icon={<Target className="h-5 w-5" />}
          action={(
            <button
              type="button"
              onClick={() => downloadCsv('续费计划vs实际-按学管.csv', [
                { label: '学管', value: (row: PlanVsActualRow) => row.manager },
                { label: '计划金额', value: (row: PlanVsActualRow) => row.planAmount },
                { label: '实际签约', value: (row: PlanVsActualRow) => row.actualAmount },
                { label: '差额', value: (row: PlanVsActualRow) => row.gap },
                { label: '达成率(%)', value: (row: PlanVsActualRow) => row.rate },
                { label: '计划人数', value: (row: PlanVsActualRow) => row.planStudents },
                { label: '计划科次', value: (row: PlanVsActualRow) => row.planKeci },
                { label: '实际合同数', value: (row: PlanVsActualRow) => row.actualContracts },
              ], rows)}
              disabled={rows.length === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              导出 {rows.length} 人
            </button>
          )}
        />
        <CardBody className="overflow-x-auto p-4">
          <table className="w-full min-w-[880px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                <th className="py-2 pr-3 text-left font-medium">学管</th>
                <th className="py-2 pr-3 text-right font-medium">计划金额</th>
                <th className="py-2 pr-3 text-right font-medium">实际签约</th>
                <th className="py-2 pr-3 text-right font-medium">差额</th>
                <th className="py-2 pr-3 text-right font-medium">达成率</th>
                <th className="py-2 pl-2 text-left font-medium">进度</th>
                <th className="py-2 pl-3 text-right font-medium">计划规模</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => <ManagerRow key={row.manager} row={row} />)}
            </tbody>
          </table>
          {(overview.unclaimedPlanAmount > 0 || overview.unplannedActualAmount > 0) && (
            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
              {overview.unclaimedPlanAmount > 0 && (
                <p>已分配但未签：{fmtMoney(overview.unclaimedPlanAmount)}（留在原学管名下，不摊给别人）</p>
              )}
              {overview.unplannedActualAmount > 0 && (
                <p>已签约但未分配：{fmtMoney(overview.unplannedActualAmount)}（计划表里没有这名学管）</p>
              )}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
