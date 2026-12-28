import { useState } from 'react';
import type React from 'react';
import { Card, CardBody } from '../ui/Card';
import { BiStat } from '../renewal/bi/BiCharts';
import { pct } from '../../lib/renewal';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import type { OpsTeachLive, OpsTeachRow } from '../../lib/operations';

/** 和 ConsumptionView 的卡片头一致：CardHeader 会丢 children，这里要放右侧筛选和导出。 */
function Head({ title, description, right }: { title: string; description?: string; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-6">
      <div>
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
        {description ? <p className="mt-0.5 max-w-4xl text-xs text-slate-500 dark:text-slate-400">{description}</p> : null}
      </div>
      {right}
    </div>
  );
}

function snapshotStamp(value: string | null): string {
  return value ? ' · 快照于 ' + value.slice(0, 16).replace('T', ' ') : '';
}
function formatHours(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' h';
}
function executionRate(row: Pick<OpsTeachRow, 'actualHours' | 'planHours'> | null): number | null {
  return row && row.planHours > 0 ? row.actualHours / row.planHours * 100 : null;
}
function yoyRate(actual: number, prior: number | null | undefined): number | null {
  return prior === null || prior === undefined || prior <= 0 ? null : (actual - prior) / prior * 100;
}
function signedPercent(value: number): string {
  return (value >= 0 ? '+' : '') + value.toFixed(1) + '%';
}
function priorMonthOf(month: string): string {
  const [year, monthPart] = month.split('-');
  return (Number(year) - 1) + '-' + monthPart;
}

interface TeachTableRow {
  subjectId: string;
  subjectName: string;
  actualHours: number;
  planHours: number;
  rate: number | null;
  priorActual: number | null;
  priorRate: number | null;
  yoy: number | null;
}

function tableRow(row: Pick<OpsTeachRow, 'subjectId' | 'subjectName' | 'actualHours' | 'planHours'>, prior: Pick<OpsTeachRow, 'actualHours' | 'planHours'> | null): TeachTableRow {
  return {
    subjectId: row.subjectId,
    subjectName: row.subjectName,
    actualHours: row.actualHours,
    planHours: row.planHours,
    rate: executionRate(row),
    priorActual: prior?.actualHours ?? null,
    priorRate: executionRate(prior),
    yoy: yoyRate(row.actualHours, prior?.actualHours),
  };
}

const TEACH_COLUMNS: CsvColumn<TeachTableRow>[] = [
  { label: '科目', value: row => row.subjectName },
  { label: '实际课时', value: row => row.actualHours },
  { label: '计划课时', value: row => row.planHours },
  { label: '实际÷计划', value: row => (row.rate === null ? '' : row.rate.toFixed(1) + '%') },
  { label: '去年同月实际课时', value: row => row.priorActual ?? '' },
  { label: '去年同月实际÷计划', value: row => (row.priorRate === null ? '' : row.priorRate.toFixed(1) + '%') },
  { label: '实际同比', value: row => (row.yoy === null ? '' : signedPercent(row.yoy)) },
];

function rateClass(value: number | null): string {
  if (value === null) return 'text-slate-500 dark:text-slate-400';
  if (value >= 100) return 'text-emerald-600 dark:text-emerald-400';
  if (value >= 80) return 'text-amber-600 dark:text-amber-400';
  return 'text-violet-600 dark:text-violet-400';
}
function yoyClass(value: number | null): string {
  if (value === null || value === 0) return 'text-slate-500 dark:text-slate-400';
  return value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
}

export default function TeachPlanCard({ teaching, preferredMonth, baseName }: {
  teaching: OpsTeachLive;
  preferredMonth?: string | null;
  baseName: string;
}) {
  const [picked, setPicked] = useState('');
  const selectable = teaching.months.filter(item => item.summary !== null);
  const selected = selectable.find(item => item.month === picked)
    ?? selectable.find(item => item.month === preferredMonth)
    ?? selectable[selectable.length - 1];
  if (!selected || !selected.summary) {
    return (
      <Card>
        <Head title="分科课时执行与同比" description={'BI 经营总览教学月报 · ' + (teaching.latestMonth ?? '所选年') + ' 暂无分科快照' + snapshotStamp(teaching.fetchedAt)} />
        <CardBody><p className="py-5 text-center text-sm text-slate-500 dark:text-slate-400">所选年暂无分科教学月报快照；缺失不按 0 补。</p></CardBody>
      </Card>
    );
  }
  const summary = selected.summary;
  const priorKey = priorMonthOf(selected.month);
  const priorMonth = teaching.months.find(item => item.month === priorKey) ?? null;
  const priorSummary = priorMonth?.summary ?? null;
  const totalRate = executionRate(summary);
  const priorRate = executionRate(priorSummary);
  const totalYoy = yoyRate(summary.actualHours, priorSummary?.actualHours);
  const totalTone = totalRate === null ? 'slate' : totalRate >= 100 ? 'emerald' : totalRate >= 80 ? 'amber' : 'violet';
  const barColor = totalRate === null ? 'bg-slate-300' : totalRate >= 100 ? 'bg-emerald-500' : totalRate >= 80 ? 'bg-amber-500' : 'bg-violet-500';
  const activeSubjects = [...selected.subjects]
    .filter(row => row.actualHours !== 0 || row.planHours !== 0)
    .sort((a, b) => b.actualHours - a.actualHours || b.planHours - a.planHours || a.subjectName.localeCompare(b.subjectName, 'zh-CN'));
  const rows = activeSubjects.map(row => tableRow(row, priorMonth?.subjects.find(item => item.subjectId === row.subjectId) ?? null));
  // 汇总只对应去年同月的 summary 行，不在分科数组里
  const totalRow = tableRow({ subjectId: 'ALL_ID', subjectName: '汇总（源表）', actualHours: summary.actualHours, planHours: summary.planHours }, priorSummary);
  const exportRows = [totalRow, ...rows];
  return (
    <Card>
      <Head
        title="分科课时执行与同比"
        description={'BI 经营总览教学月报 · 实际课时（consume_hours）÷ 计划课时（all_plan_hours）；与「月度消费目标达成」源表与口径不同，不对减' + (selected.month === teaching.latestMonth ? ' · 最新快照月可能未完成结算' : '') + snapshotStamp(teaching.fetchedAt) + '。'}
        right={
          <div className="flex items-center gap-2">
            <label className="text-[11px] text-slate-500 dark:text-slate-400" htmlFor="ops-teach-month">分科月份</label>
            <select
              id="ops-teach-month"
              aria-label="分科执行月份"
              value={selected.month}
              onChange={event => setPicked(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              {selectable.map(item => <option key={item.month} value={item.month}>{item.month}</option>)}
            </select>
            <button
              type="button"
              onClick={() => downloadCsv(baseName + '-分科计划执行-' + selected.month, TEACH_COLUMNS, exportRows)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              导出分科执行
            </button>
          </div>
        }
      />
      <CardBody>
        <div className="grid gap-3 sm:grid-cols-3">
          <BiStat label={selected.month + ' 实际课时'} value={formatHours(summary.actualHours)} tone="sky" />
          <BiStat label={selected.month + ' 计划课时'} value={formatHours(summary.planHours)} tone="slate" />
          <BiStat label="实际 ÷ 计划" value={totalRate === null ? '—' : pct(totalRate)} tone={totalTone} />
        </div>
        <div className="mt-4">
          <div className="mb-1.5 flex items-baseline justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>合计实际 ÷ 计划</span>
            <span>{totalRate === null ? '计划为 0，执行率不计算' : pct(totalRate)}</span>
          </div>
          <div
            role="progressbar"
            aria-label="分科实际计划进度"
            aria-valuemin={0}
            aria-valuemax={Math.max(100, Math.ceil(totalRate ?? 0))}
            aria-valuenow={totalRate ?? 0}
            className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
          >
            <div className={'h-full rounded-full transition-all ' + barColor} style={{ width: Math.min(100, Math.max(0, totalRate ?? 0)) + '%' }} />
          </div>
        </div>
        <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
          {priorSummary
            ? '去年同月实际 ' + formatHours(priorSummary.actualHours) + (priorRate === null ? '' : '，执行率 ' + pct(priorRate)) + (totalYoy === null ? '；去年实际为 0，不算同比' : '；实际同比 ' + signedPercent(totalYoy))
            : '库里暂无 ' + priorKey + ' 同月分科快照，补齐基期后再展示同比'}。
        </p>
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-800">
          <table className="w-full min-w-[760px] text-left text-xs" aria-label="分科计划执行明细">
            <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2 font-medium">科目</th>
                <th className="px-3 py-2 text-right font-medium">实际课时</th>
                <th className="px-3 py-2 text-right font-medium">计划课时</th>
                <th className="px-3 py-2 text-right font-medium">执行率</th>
                <th className="px-3 py-2 text-right font-medium">去年同月实际</th>
                <th className="px-3 py-2 text-right font-medium">去年同月执行率</th>
                <th className="px-3 py-2 text-right font-medium">实际同比</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.subjectId} className="border-t border-slate-100 tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300">
                  <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200">{row.subjectName}</td>
                  <td className="px-3 py-2 text-right">{formatHours(row.actualHours)}</td>
                  <td className="px-3 py-2 text-right">{formatHours(row.planHours)}</td>
                  <td className={'px-3 py-2 text-right font-medium ' + rateClass(row.rate)}>{row.rate === null ? '—' : pct(row.rate)}</td>
                  <td className="px-3 py-2 text-right">{row.priorActual === null ? '—' : formatHours(row.priorActual)}</td>
                  <td className="px-3 py-2 text-right">{row.priorRate === null ? '—' : pct(row.priorRate)}</td>
                  <td className={'px-3 py-2 text-right font-medium ' + yoyClass(row.yoy)}>{row.yoy === null ? '—' : signedPercent(row.yoy)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-3 text-center text-slate-500 dark:text-slate-400" colSpan={7}>本月源表只有汇总行，暂无分科明细。</td></tr>
              )}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50/70 tabular-nums text-slate-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200">
              <tr>
                <td className="px-3 py-2 font-medium">汇总（源表）</td>
                <td className="px-3 py-2 text-right font-medium">{formatHours(totalRow.actualHours)}</td>
                <td className="px-3 py-2 text-right">{formatHours(totalRow.planHours)}</td>
                <td className={'px-3 py-2 text-right font-medium ' + rateClass(totalRow.rate)}>{totalRow.rate === null ? '—' : pct(totalRow.rate)}</td>
                <td className="px-3 py-2 text-right">{totalRow.priorActual === null ? '—' : formatHours(totalRow.priorActual)}</td>
                <td className="px-3 py-2 text-right">{totalRow.priorRate === null ? '—' : pct(totalRow.priorRate)}</td>
                <td className={'px-3 py-2 text-right font-medium ' + yoyClass(totalRow.yoy)}>{totalRow.yoy === null ? '—' : signedPercent(totalRow.yoy)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}
