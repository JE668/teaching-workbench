import type React from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import { pct } from '../../lib/renewal';
import { ColumnAxis, StackedColumns, BiStat } from '../renewal/bi/BiCharts';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import type { OpsConsumption, OpsMonthly, OpsSegment, OpsTrendPoint, OperationsTrend } from '../../lib/operations';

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
  trend,
  meta,
}: {
  data: OpsConsumption;
  trend?: OperationsTrend | null;
  meta?: { centerName: string | null; statMonth: string | null };
}) {
  const { total, months, byTeacher, inventory, bySubjectHours } = data;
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

  /** 跨批次趋势：同一统计月只有一份（后端已去重），这里取最近 6 期做对照 */
  const eras: OpsTrendPoint[] = (trend?.points ?? []).slice(-6);
  const sparkline = (trend?.points ?? []).slice(-8).map(point => point.actualHours);
  const eraItems = eras.map(point => ({
    label: monthLabel(point.month),
    segments: [
      { label: '已结算', value: point.actualHours, color: SKY },
      { label: '未结算', value: point.unsettledHours, color: AMBER },
    ],
  }));
  const eraTop = eras.map(point => (point.execution === null ? null : pct(point.execution)));
  const hasEra = eras.length > 1;
  const baseName = (meta?.centerName ?? '经营看板') + (meta?.statMonth ? '-' + meta.statMonth : '');

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="累计课时" value={hours(total.actualHours)}
          hint={total.sessions.toLocaleString('zh-CN') + ' 节 · 平均 ' + hours(total.avgSessionHours) + '/节'}
          trend={total.momReliable && total.mom !== null ? { value: total.mom, label: '环比上次完整月' } : null}
          sparkline={sparkline.length > 1 ? sparkline : undefined}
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
          right={
            <div className="flex items-center gap-2">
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

      {hasEra && (
        <Card>
          <Head
            title="跨批次课时对照"
            description="同一个月有多份批次时只取最新一份；柱顶是当期执行率"
            right={<span className="text-xs text-slate-400 dark:text-slate-500">最近 {eras.length} 期</span>}
          />
          <CardBody>
            <StackedColumns items={eraItems} topLabels={eraTop} height={170} unit="小时" />
            <ColumnAxis labels={eras.map(point => monthLabel(point.month))} />
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: SKY }} />已结算课时</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: AMBER }} />未结算课时</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: GRAY }} />剩余库存</span>
            </div>
            <ul className="mt-3 grid gap-2 text-[11px] text-slate-500 dark:text-slate-400 sm:grid-cols-2 lg:grid-cols-3">
              {eras.map(point => (
                <li key={point.reportId} className="flex items-baseline justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-800/60">
                  <span className="truncate">
                    {point.month} · {point.sessions} 节
                    <span className="ml-1 text-slate-400 dark:text-slate-500">#{point.reportId}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">剩 {hours(point.remainingHours)}</span>
                </li>
              ))}
            </ul>
            {trend?.note ? <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">{trend.note}</p> : null}
          </CardBody>
        </Card>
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
          description="按实上课时排，条形长度 = 占比；生均课时看带的是大课还是小课"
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
