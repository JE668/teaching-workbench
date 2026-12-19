import { useState } from 'react';
import type React from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import TeachPlanCard from './TeachPlanCard';
import ScheduleCapacityCard from './ScheduleCapacityCard';
import TeacherConsumeCard from './TeacherConsumeCard';
import { pct } from '../../lib/renewal';
import { ColumnAxis, StackedColumns, BiStat } from '../renewal/bi/BiCharts';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import {
  OPS_BASIS_LABEL,
  type OpsConsumption,
  type OpsDailyConsume,
  type OpsLive,
  type OpsMonthly,
  type OpsSegment,
  type OpsTargetMonth,
} from '../../lib/operations';

/**
 * 课时消耗视图。
 *
 * 源表只到「月 × 老师」，所以这里没有科目/年级维度 —— 不硬造维度，能看的就是：
 * 用了多少课时、老师之间怎么分、还剩多少库存（还能撑几个月）。
 * 跨批次的多期对照放在趋势卡里：单批次只有 3 个月，看不出季节性。
 */

/** 卡片头：CardHeader 只认 title/description 属性，children 会被丢掉，这里自己写一个能放右侧小字的版本 */
function Head({ title, description, right }: { title: string; description?: string; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-6">
      <div>
        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
        {description ? <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</p> : null}
      </div>
      {right}
    </div>
  );
}

const SKY = '#0ea5e9';
const AMBER = '#f59e0b';
const PURPLE = '#8b5cf6';
const GREEN = '#16a34a';
const GRAY = '#94a3b8';

function hours(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' h';
}

function monthLabel(month: string): string {
  const parts = month.split('-');
  return parts.length === 2 ? parts[1] + '月' : month;
}

/** 快照入库时刻：保留与 BI 页其他卡一致的 UTC 截断写法，避免声称实时。 */
function snapshotStamp(value: string | null): string {
  return value ? ' · 快照于 ' + value.slice(0, 16).replace('T', ' ') : '';
}

const SEGMENT_COLOR: Record<string, string> = {
  '0-12小时': GRAY,
  '12-24小时': SKY,
  '24-40小时': PURPLE,
  '40-60小时': AMBER,
  '60-80小时': GREEN,
  '80小时以上': '#ef4444',
  '未知': '#cbd5e1',
};

/** 本月批次导出：同一份列也用于周报，字段与原表口径一致 */
const MONTH_COLUMNS: CsvColumn<OpsMonthly>[] = [
  { label: '统计月', value: row => row.month },
  { label: '是否进行中', value: row => (row.partial ? '进行中' : '完整月') },
  { label: '节数', value: row => row.sessions },
  { label: '排课小时', value: row => row.scheduledHours },
  { label: '已结算小时', value: row => row.actualHours },
  { label: '未结算小时', value: row => row.unsettledHours },
  { label: '执行率', value: row => (row.execution === null ? '' : row.execution.toFixed(1) + '%') },
  { label: '课均时长', value: row => (row.avgSessionHours === null ? '' : row.avgSessionHours.toFixed(2)) },
];

/** 老师榜一行：名次 + 条形 + 三行小字口径 */
function TeacherRow({ row, rank }: { row: OpsConsumption['byTeacher'][number]; rank: number }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="w-5 text-xs tabular-nums text-slate-400">{rank}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm text-slate-700 dark:text-slate-200">{row.teacher}</span>
          <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">{hours(row.actualHours)}</span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div className="h-full rounded-full" style={{ width: (row.share ?? 0) * 4 + '%', backgroundColor: SKY }} />
        </div>
        <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
          {row.sessions} 节 · 占 {pct(row.share, 1)} · 带 {row.students} 人 · 生均 {hours(row.hoursPerStudent)}
          {row.unsettledHours > 0 ? ' · 未结算 ' + hours(row.unsettledHours) : ''}
        </p>
      </div>
    </li>
  );
}

function ExportButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
    >
      {label}
    </button>
  );
}

const TARGET_COLUMNS: CsvColumn<OpsTargetMonth>[] = [
  { label: '月份', value: row => row.month },
  { label: '消费小时', value: row => row.actualHours },
  { label: '目标小时', value: row => row.targetHours },
  { label: '达成率', value: row => (row.finishPercent === null ? '' : (row.finishPercent * 100).toFixed(1) + '%') },
];

const DAILY_COLUMNS: CsvColumn<OpsDailyConsume>[] = [
  { label: '日期', value: row => row.date },
  { label: '授课老师合计课时', value: row => row.hours },
  { label: '课消金额', value: row => row.amount },
  { label: '带生人数', value: row => row.students },
  { label: '授课老师数', value: row => row.teachers },
];

function TargetCard({ targets, preferredMonth, baseName, fetchedAt }: {
  targets: OpsTargetMonth[];
  preferredMonth?: string | null;
  baseName: string;
  fetchedAt?: string | null;
}) {
  const [picked, setPicked] = useState('');
  const selected = targets.find(item => item.month === picked)
    ?? targets.find(item => item.month === preferredMonth)
    ?? targets[targets.length - 1];
  if (!selected) return null;
  const ratePct = selected.finishPercent === null ? null : selected.finishPercent * 100;
  const [year, monthPart] = selected.month.split('-');
  const prior = targets.find(item => item.month === (Number(year) - 1) + '-' + monthPart);
  const yoy = prior && prior.actualHours > 0 ? (selected.actualHours - prior.actualHours) / prior.actualHours * 100 : null;
  const rateTone = ratePct === null ? 'slate' : ratePct >= 100 ? 'emerald' : ratePct >= 80 ? 'amber' : 'violet';
  const barColor = ratePct === null ? 'bg-slate-300' : ratePct >= 100 ? 'bg-emerald-500' : ratePct >= 80 ? 'bg-amber-500' : 'bg-violet-500';
  return (
    <Card>
      <Head
        title="月度消费目标达成"
        description={'BI 个人课消完成率（月）· 全中心汇总，实际与目标均为个性化月报口径' + snapshotStamp(fetchedAt ?? null)}
        right={
          <div className="flex items-center gap-2">
            <label className="text-[11px] text-slate-500 dark:text-slate-400" htmlFor="ops-target-month">目标月份</label>
            <select
              id="ops-target-month"
              aria-label="消费目标月份"
              value={selected.month}
              onChange={event => setPicked(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              {targets.map(item => <option key={item.month} value={item.month}>{item.month}</option>)}
            </select>
            <ExportButton label="导出目标达成" onClick={() => downloadCsv(baseName + '-消费目标达成', TARGET_COLUMNS, targets)} />
          </div>
        }
      />
      <CardBody>
        <div className="grid gap-3 sm:grid-cols-3">
          <BiStat label={selected.month + ' 实际消费'} value={hours(selected.actualHours)} tone="sky" />
          <BiStat label={selected.month + ' 消费目标'} value={hours(selected.targetHours)} tone="slate" />
          <BiStat label="目标达成率" value={ratePct === null ? '—' : pct(ratePct)} tone={rateTone} />
        </div>
        <div className="mt-4">
          <div className="mb-1.5 flex items-baseline justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>实际 ÷ 目标</span>
            <span>{ratePct === null ? '目标为 0，达成率不计算' : pct(ratePct)}</span>
          </div>
          <div
            role="progressbar"
            aria-label="消费目标达成进度"
            aria-valuemin={0}
            aria-valuemax={Math.max(100, Math.ceil(ratePct ?? 0))}
            aria-valuenow={ratePct ?? 0}
            className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
          >
            <div className={'h-full rounded-full transition-all ' + barColor} style={{ width: Math.min(100, Math.max(0, ratePct ?? 0)) + '%' }} />
          </div>
        </div>
        <p className="mt-3 text-[11px] text-slate-400 dark:text-slate-500">
          {prior ? '去年同月实际 ' + hours(prior.actualHours) + '，目标 ' + hours(prior.targetHours) + (yoy === null ? '；去年实际为 0，不算同比' : '；实际同比 ' + (yoy >= 0 ? '+' : '') + yoy.toFixed(1) + '%') : '库里暂无去年同月快照，补齐基期后再展示同比'}。
        </p>
      </CardBody>
    </Card>
  );
}

function DailyConsumeCard({ live, baseName }: { live: OpsLive; baseName: string }) {
  const daily = live.daily;
  if (daily.length === 0) {
    return (
      <Card>
        <Head title="教师逐日课时（校区合计）" description={'BI 学习中心课消（日）· ' + (live.dailyMonth ?? '所选月') + ' 没有返回逐日教师汇总行' + snapshotStamp(live.dailyFetchedAt)} />
        <CardBody><p className="py-5 text-center text-sm text-slate-400 dark:text-slate-500">目标月报已接入，但所选月暂无日课消快照；缺失不按 0 补。</p></CardBody>
      </Card>
    );
  }
  const totalHours = daily.reduce((sum, row) => sum + row.hours, 0);
  const totalAmount = daily.reduce((sum, row) => sum + row.amount, 0);
  const peak = daily.reduce((best, row) => row.hours > best.hours ? row : best, daily[0]);
  const labels = daily.map(row => row.date.slice(5).replace('-', '/'));
  const items = daily.map((row, index) => ({
    label: labels[index],
    segments: [{ label: '授课老师合计', value: row.hours, color: SKY }],
  }));
  return (
    <Card>
      <Head
        title="教师逐日课时（校区合计）"
        description={'BI 学习中心课消（日）· 授课老师、全产品、全用工类型汇总。只画源表返回的有数据日期；与上方个性化目标月报口径不同，不对减' + snapshotStamp(live.dailyFetchedAt) + '。'}
        right={<ExportButton label="导出逐日明细" onClick={() => downloadCsv(baseName + '-教师逐日课时', DAILY_COLUMNS, daily)} />}
      />
      <CardBody>
        <div className="grid gap-3 sm:grid-cols-3">
          <BiStat label="区间课时合计" value={hours(totalHours)} tone="sky" hint={daily.length + ' 个有数据日 · ' + daily[0].date.slice(5) + ' ~ ' + daily[daily.length - 1].date.slice(5)} />
          <BiStat label="课消金额合计" value={'¥' + totalAmount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} tone="emerald" hint="源表 consume_amount 合计" />
          <BiStat label="单日峰值" value={hours(peak.hours)} tone="amber" hint={peak.date + ' · ' + peak.students + ' 名学生 · ' + peak.teachers + ' 位老师'} />
        </div>
        <div className="mt-5">
          <StackedColumns items={items} height={170} unit="小时" formatValue={value => value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} />
          <ColumnAxis labels={labels} />
        </div>
        <details className="mt-4 rounded-xl border border-slate-100 dark:border-slate-800">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300">逐日明细（{daily.length} 天）</summary>
          <div className="max-h-72 overflow-auto border-t border-slate-100 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                <tr><th className="px-3 py-2 font-medium">日期</th><th className="px-3 py-2 text-right font-medium">授课老师合计课时</th><th className="px-3 py-2 text-right font-medium">课消金额</th><th className="px-3 py-2 text-right font-medium">带生人数</th><th className="px-3 py-2 text-right font-medium">授课老师数</th></tr>
              </thead>
              <tbody>
                {daily.map(row => (
                  <tr key={row.date} className="border-t border-slate-100 tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300">
                    <td className="px-3 py-1.5">{row.date}</td><td className="px-3 py-1.5 text-right">{hours(row.hours)}</td><td className="px-3 py-1.5 text-right">¥{row.amount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</td><td className="px-3 py-1.5 text-right">{row.students}</td><td className="px-3 py-1.5 text-right">{row.teachers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </CardBody>
    </Card>
  );
}

export default function ConsumptionView({
  data,
  meta,
  live,
}: {
  data: OpsConsumption;
  meta?: { centerName: string | null; statMonth: string | null };
  live?: OpsLive;
}) {
  const { total, months, byTeacher, inventory, bySubjectHours } = data;
  /**
   * 「累计课时」以前是整批所有月份相加（4 个月 = 7,688h），很容易被读成「本月」。
   * 现在标签写明几个月，并把最近一个月单独摆一张卡——12 月只有几百小时，就在那张卡上。
   */
  const latest = months.length > 0 ? months[months.length - 1] : null;
  // 累计从每年 9 月 1 日起算：月份轴仍画全部月份，但「本学年累计」只加 9 月以后。
  const schoolMonths = data.schoolYearStart
    ? months.filter(item => item.month >= data.schoolYearStart!)
    : months;
  const schoolSpan = schoolMonths.length > 0
    ? schoolMonths[0].month + ' ~ ' + schoolMonths[schoolMonths.length - 1].month
    : '—';
  const biMonths = months.filter(item => item.basis === 'bi');
  const [execMonth, setExecMonth] = useState<string>('__total');
  const selectedExec = execMonth === '__total' ? null : months.find(item => item.month === execMonth) ?? null;
  const execValue = selectedExec ? selectedExec.execution : total.execution;
  const execMonths = months.filter(item => item.execution !== null);
  const execActual = execMonths.reduce((sum, item) => sum + item.actualHours, 0);
  const execScheduled = execMonths.reduce((sum, item) => sum + item.scheduledHours + item.unsettledHours, 0);
  const execHint = selectedExec
    ? selectedExec.execution === null
      ? selectedExec.month + ' 来自' + OPS_BASIS_LABEL[selectedExec.basis] + '，源表没有排课小时，该月执行率算不出（不拿累计值顶替）'
      : selectedExec.month + ' · 已结算 ' + hours(selectedExec.actualHours) + ' ÷ 排课 ' + hours(selectedExec.scheduledHours + selectedExec.unsettledHours) + '（含未结算）'
    : total.execution === null
      ? '这批没有排课小时（BI 排课字段为空），执行率暂不统计'
      : '只算有排课小时的月份（' + execMonths.map(item => item.month).join('、') + '）：' + hours(execActual) + ' ÷ ' + hours(execScheduled);
  const basisNote = biMonths.length > 0
    ? '其中 ' + biMonths.map(item => item.month).join('、') + ' 来自 BI 已辅导（按月实时，只有上了多少）'
    : null;
  const trendItems = months.map(item => ({
    label: monthLabel(item.month) + (item.partial ? '·进行中' : ''),
    segments: [
      { label: '已结算', value: item.actualHours, color: SKY },
      { label: '未结算', value: item.unsettledHours, color: AMBER },
    ],
  }));
  const trendLabels = months.map(item => monthLabel(item.month) + (item.partial ? '·进行中' : ''));
  // 进行中的月份只跑了几节课，执行率算出来是 100.0%，柱顶印这个数会被当成「本月排的课全上完了」；
  // 改成印「进行中」，比率等结算完再看。
  const trendTop = months.map(item => (item.partial ? '进行中' : item.execution === null ? null : pct(item.execution)));
  const segTotal = inventory.segments.reduce((sum, seg) => sum + seg.hours, 0) || 1;
  const subjectTotal = bySubjectHours.reduce((sum, item) => sum + item.hours, 0) || 1;
  const topTeachers = byTeacher.slice(0, 20);
  const half = Math.ceil(topTeachers.length / 2);

  // 迷你趋势图直接用月份轴：以前借「跨批次」的整批合计，一个批次跨 4 个月就会比单月批次高 10 倍
  const sparkline = months.slice(-8).map(item => item.actualHours);
  const baseName = (meta?.centerName ?? '经营看板') + (meta?.statMonth ? '-' + meta.statMonth : '');

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {/* 环比是「月对月」，挂在累计卡上会被读成「这批比上批涨了多少」——放最近一月那张卡才对 */}
        <KpiCard label="本学年累计课时" value={hours(total.actualHours)}
          hint={(data.schoolYearStart ? data.schoolYearStart + '-01 起 · ' : '') + schoolMonths.length + ' 个月（' + schoolSpan + '）· '
            + total.sessions.toLocaleString('zh-CN') + ' 节 · 平均 ' + hours(total.avgSessionHours) + '/节'}
          sparkline={sparkline.length > 1 ? sparkline : undefined}
          icon={<span className="text-base">⏱</span>} tone="sky" />
        <KpiCard label="最近一月课时" value={hours(latest?.actualHours)}
          trend={total.momReliable && total.mom !== null ? { value: total.mom, label: '比上一个完整月' } : null}
          hint={latest
            ? latest.month + ' · ' + latest.sessions + ' 节 · ' + OPS_BASIS_LABEL[latest.basis] + (latest.partial ? ' · 进行中' : '')
            : '没有月份数据'}
          icon={<span className="text-base">📅</span>} tone="slate" />
        <KpiCard label="课时执行率" value={execValue === null ? '未接入' : pct(execValue)}
          hint={execHint}
          progress={execValue ?? undefined} progressTone="neutral" tone="slate" />
        <KpiCard label="在册学生" value={total.students.toLocaleString('zh-CN') + ' 人'}
          hint={'生均 ' + hours(total.hoursPerStudent)} icon={<span className="text-base">👥</span>} tone="violet" />
        <KpiCard label="剩余课时库存" value={hours(inventory.remainingHours)}
          hint={inventory.monthsCover === null ? '缺月均课时，无法估算' : '按月均消耗约可支撑 ' + inventory.monthsCover + ' 个月'}
          icon={<span className="text-base">📦</span>} tone="amber" />
      </div>

      <Card>
        <Head
          title="月度课时消耗"
          description={'柱内分已结算 / 未结算，柱顶是执行率' + (basisNote ? '。' + basisNote : '') + '。执行率只有校区月级：源表到月×老师，缺科组维度与去年同月批次，暂不展示科组拆分和同比。'}
          right={
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-slate-500 dark:text-slate-400" htmlFor="ops-exec-month">执行率月份</label>
              <select
                id="ops-exec-month"
                value={execMonth}
                onChange={event => setExecMonth(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <option value="__total">累计（有排课月份）</option>
                {months.map(item => (
                  <option key={item.month} value={item.month}>{item.month}{item.execution === null ? '（无排课数据）' : ''}</option>
                ))}
              </select>
              <p className="text-xs text-slate-400 dark:text-slate-500">当月刚开几十节课时标「进行中」</p>
              <ExportButton label="导出 CSV" onClick={() => downloadCsv(baseName + '-课时消耗', MONTH_COLUMNS, months)} />
            </div>
          }
        />
        <CardBody>
          <StackedColumns items={trendItems} topLabels={trendTop} height={190} unit="小时" />
          <ColumnAxis labels={trendLabels} />
          <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: SKY }} />已结算课时</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: AMBER }} />未结算课时</span>
            {total.mom !== null && total.momReliable ? (
              <span className="ml-auto">最近完整月环比 {total.mom >= 0 ? '+' : ''}{total.mom.toFixed(1)}%（{hours(total.lastMonthActual)}）</span>
            ) : (
              <span className="ml-auto text-slate-400 dark:text-slate-500">
                {total.momReliable === false && total.prevMonthSessions !== null
                  ? '上月只有 ' + total.prevMonthSessions + ' 节课，样本太小，环比不作数'
                  : '缺上一个完整月，暂无环比'}
              </span>
            )}
          </div>
        </CardBody>
      </Card>

      {live && live.targets.length > 0 && (
        <TargetCard targets={live.targets} preferredMonth={meta?.statMonth} baseName={baseName} fetchedAt={live.targetFetchedAt} />
      )}
      {live && <DailyConsumeCard live={live} baseName={baseName} />}
      {live?.teacherConsume && <TeacherConsumeCard teacherConsume={live.teacherConsume} baseName={baseName} />}
      {live?.schedule && <ScheduleCapacityCard capacity={live.schedule} baseName={baseName} />}
      {live?.teaching && (
        <TeachPlanCard teaching={live.teaching} preferredMonth={meta?.statMonth} baseName={baseName} />
      )}

      {/* 库存整宽：分段与科目并排，两列各自撑满，右侧不再挂一大块空白 */}
      <Card>
        <Head
          title="课时库存"
          description={'在册 ' + inventory.students + ' 人 · 生均剩余 ' + hours(inventory.avgPerStudent) + (inventory.monthsCover !== null ? ' · 约 ' + inventory.monthsCover + ' 个月消化完' : '')}
          right={
            <div className="flex gap-2">
              <BiStat label="库存课时" value={hours(inventory.remainingHours)} tone="amber" />
              <BiStat label="可支撑月数" value={inventory.monthsCover === null ? '—' : inventory.monthsCover + ' 个月'} tone="sky" />
            </div>
          }
        />
        <CardBody className="grid gap-6 md:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">剩余课时分段</p>
            <ul className="space-y-2">
              {inventory.segments.map((seg: OpsSegment) => (
                <li key={seg.segment}>
                  <div className="flex items-baseline justify-between text-[11px]">
                    <span className="text-slate-600 dark:text-slate-300">{seg.segment}</span>
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">{hours(seg.hours)} · {seg.students} 人</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="h-full rounded-full" style={{ width: (seg.hours / segTotal) * 100 + '%', backgroundColor: SEGMENT_COLOR[seg.segment] ?? GRAY }} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
          {bySubjectHours.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">按科目剩余课时</p>
              <ul className="space-y-2">
                {bySubjectHours.slice(0, 8).map(item => (
                  <li key={item.subject}>
                    <div className="flex items-baseline justify-between text-[11px]">
                      <span className="text-slate-600 dark:text-slate-300">{item.subject}</span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400">{hours(item.hours)} · {item.students} 人</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full" style={{ width: (item.hours / subjectTotal) * 100 + '%', backgroundColor: PURPLE }} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <Head
          title="老师课时榜"
          description={data.byTeacherScope === 'month'
            ? '按 ' + (data.byTeacherMonth ?? '当月') + ' 辅导明细统计（月报没带老师列）；条形长度 = 占比'
            : '按本学年实上课时排，条形长度 = 占比；生均课时看带的是大课还是小课'}
          right={<ExportButton label="导出老师明细" onClick={() => downloadCsv(baseName + '-老师课时',
            [
              { label: '老师', value: row => row.teacher },
              { label: '节数', value: row => row.sessions },
              { label: '排课小时', value: row => row.scheduledHours },
              { label: '已结算小时', value: row => row.actualHours },
              { label: '未结算小时', value: row => row.unsettledHours },
              { label: '执行率', value: row => (row.execution === null ? '' : row.execution.toFixed(1) + '%') },
              { label: '带生人数', value: row => row.students },
              { label: '生均课时', value: row => (row.hoursPerStudent === null ? '' : row.hoursPerStudent.toFixed(1)) },
              { label: '占比', value: row => (row.share === null ? '' : row.share.toFixed(1) + '%') },
            ], byTeacher)} />}
        />
        <CardBody className="px-0 pb-2 pt-0">
          <ul className="grid gap-x-8 px-5 md:grid-cols-2">
            {topTeachers.slice(0, half).map((row, index) => (
              <TeacherRow key={row.teacher} row={row} rank={index + 1} />
            ))}
            {topTeachers.slice(half).map((row, index) => (
              <TeacherRow key={row.teacher} row={row} rank={half + index + 1} />
            ))}
            {topTeachers.length === 0 && (
              <li className="px-5 py-6 text-center text-sm text-slate-400">这份批次没有课时消耗明细</li>
            )}
          </ul>
          {byTeacher.length > topTeachers.length && (
            <p className="px-5 pt-2 text-[11px] text-slate-400 dark:text-slate-500">共 {byTeacher.length} 位老师，此处显示前 {topTeachers.length} 位</p>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
