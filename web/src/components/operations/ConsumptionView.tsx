import { useState } from 'react';
import type React from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import { pct } from '../../lib/renewal';
import { ColumnAxis, StackedColumns, BiStat } from '../renewal/bi/BiCharts';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import {
  OPS_BASIS_LABEL,
  type OpsConsumption,
  type OpsMonthly,
  type OpsSegment,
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

export default function ConsumptionView({
  data,
  meta,
}: {
  data: OpsConsumption;
  meta?: { centerName: string | null; statMonth: string | null };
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
