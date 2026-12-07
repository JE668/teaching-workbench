import type React from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import { pct } from '../../lib/renewal';
import { ColumnAxis, StackedColumns, BiStat } from '../renewal/bi/BiCharts';
import type { OpsConsumption, OpsSegment } from '../../lib/operations';

/**
 * 课时消耗视图。
 *
 * 源表只到「月 × 老师」，所以这里没有科目/年级维度 —— 不硬造维度，能看的就是：
 * 用了多少课时、老师之间怎么分、还剩多少库存（还能撑几个月）。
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

export default function ConsumptionView({ data }: { data: OpsConsumption }) {
  const { total, months, byTeacher, inventory, bySubjectHours } = data;
  const trendItems = months.map(item => ({
    label: monthLabel(item.month) + (item.partial ? '·进行中' : ''),
    segments: [
      { label: '已结算', value: item.actualHours, color: SKY },
      { label: '未结算', value: item.unsettledHours, color: AMBER },
    ],
  }));
  const trendLabels = months.map(item => monthLabel(item.month));
  const trendTop = months.map(item => (item.execution === null ? null : pct(item.execution)));
  const segTotal = inventory.segments.reduce((sum, seg) => sum + seg.hours, 0) || 1;
  const subjectTotal = bySubjectHours.reduce((sum, item) => sum + item.hours, 0) || 1;
  const topTeachers = byTeacher.slice(0, 20);
  const half = Math.ceil(topTeachers.length / 2);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="累计课时" value={hours(total.actualHours)}
          hint={total.sessions.toLocaleString('zh-CN') + ' 节 · 平均 ' + hours(total.avgSessionHours) + '/节'}
          icon={<span className="text-base">⏱</span>} tone="sky" />
        <KpiCard label="课时执行率" value={pct(total.execution)}
          hint={'排课 ' + hours(total.scheduledHours) + (total.unsettledHours > 0 ? ' · 另有 ' + hours(total.unsettledHours) + ' 未结算' : '')}
          progress={total.execution ?? 0} progressTone="neutral" tone="slate" />
        <KpiCard label="在册学生" value={total.students.toLocaleString('zh-CN') + ' 人'}
          hint={'生均 ' + hours(total.hoursPerStudent)} icon={<span className="text-base">👥</span>} tone="violet" />
        <KpiCard label="剩余课时库存" value={hours(inventory.remainingHours)}
          hint={inventory.monthsCover === null ? '缺月均课时，无法估算' : '按月均消耗约可支撑 ' + inventory.monthsCover + ' 个月'}
          icon={<span className="text-base">📦</span>} tone="amber" />
      </div>

      <Card>
        <Head
          title="月度课时消耗"
          description="柱内分已结算 / 未结算，柱顶是执行率"
          right={<p className="text-xs text-slate-400 dark:text-slate-500">当月刚开几十节课时标「进行中」，环比只比完整月</p>}
        />
        <CardBody>
          <StackedColumns items={trendItems} topLabels={trendTop} height={190} unit="小时" />
          <ColumnAxis labels={trendLabels} />
          <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: SKY }} />已结算课时</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: AMBER }} />未结算课时</span>
            {total.mom !== null && (
              <span className="ml-auto">最近完整月环比 {total.mom >= 0 ? '+' : ''}{total.mom.toFixed(1)}%（{hours(total.lastMonthActual)}）</span>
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
        <Head title="老师课时榜" description="按实上课时排，条形长度 = 占比；生均课时看带的是大课还是小课" />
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
