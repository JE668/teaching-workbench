import { useMemo, useState } from 'react';
import { CalendarDays, Download, ImageDown } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../ui/Card';
import { BiStat, TrendLines } from './BiCharts';
import { cn } from '../../../lib/utils';
import { pct2 } from '../../../lib/percent';
import { downloadCsv, type CsvColumn } from '../../../lib/exportCsv';
import {
  buildDailyRenewal,
  buildDailyRenewalExport,
  buildDailyRenewalRoster,
  buildStudentRoster,
  dateWeekday,
  managerKeyOf,
  studentsRenewedBy,
  studentsRenewedOn,
  studentsRenewedOnDate,
  type DailyRenewalDay,
  type DailyRenewalExportRow,
  type DailyRenewalManagerRow,
  type DailyRenewalRosterRow,
} from '../../../lib/dailyRenewal';
import type { RateStudentRow } from '../../../lib/renewal';
import type { DrillPayload } from './DrillDrawer';
import {
  buildRosterSheet,
  rosterSheetFilename,
  buildUnrenewedSheet,
  unrenewedSheetFilename,
} from '../../../lib/rosterSheet';
import { downloadPendingSheetPng } from '../../../lib/exportImage';
import { localStamp } from '../../../lib/localDate';

/** 「导出当前口径 CSV」的列。比例的列名带 (%)，值是 0-100 的数值（两位小数），Excel 里可直接计算。 */
const EXPORT_COLUMNS: CsvColumn<DailyRenewalExportRow>[] = [
  { label: '学管', value: (row) => row.manager },
  { label: '日期', value: (row) => row.date },
  { label: '星期', value: (row) => row.weekday },
  { label: '名册基数', value: (row) => row.base },
  { label: '当日续费人数', value: (row) => row.daily },
  { label: '截至当日累计续费人数', value: (row) => row.cumulative },
  { label: '截至当日累计续生率(%)', value: (row) => row.rate ?? '' },
  { label: '整月已续', value: (row) => row.monthRenewed },
  { label: '整月续生率(%)', value: (row) => row.monthRate ?? '' },
];

/** 「导出已续名单 CSV」的列：一名已续学生一行，给学管留档用。 */
const ROSTER_COLUMNS: CsvColumn<DailyRenewalRosterRow>[] = [
  { label: '学管', value: (row) => row.manager },
  { label: '学生姓名', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '续费时间', value: (row) => row.renewTime },
  { label: '续费日期', value: (row) => row.date },
  { label: '星期', value: (row) => row.weekday },
  { label: '备注', value: (row) => row.note },
];

/** 导出文件名里的学管名/月份去掉路径分隔符等非法字符，避免浏览器改名或出错。 */
function safeFilePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').trim();
}

/**
 * 续生率 · 当月逐日 × 学管 矩阵。
 * 每一格上半是当日续费人数，下半是截至当日的累计续生率；点有续费的格子看当天是谁。
 * 分母固定为整月名册基数（与续生率总览同源），所以累计只增不减；
 * 没有续费时间或续费时间不在本月的已续学生不进任何一天，只在整月合计里。
 */
export default function DailyRenewalCard({
  students,
  month,
  onDrill,
  today,
  managerFilter,
  onClearManagerFilter,
}: {
  students: RateStudentRow[];
  month: string | null;
  onDrill?: (payload: DrillPayload) => void;
  today?: Date;
  /** 跟随续生率页上方的学管下拉；'all' 或空表示全员口径。 */
  managerFilter?: string;
  onClearManagerFilter?: () => void;
}) {
  const activeManager = managerFilter && managerFilter !== 'all' ? managerFilter : null;
  // 先按学管收窄名册，后面的基数、逐日人数、下钻名单都从这一份算，避免某个入口漏过滤。
  const scoped = useMemo(
    () => (activeManager ? students.filter((student) => managerKeyOf(student) === activeManager) : students),
    [students, activeManager],
  );
  const matrix = useMemo(() => buildDailyRenewal(scoped, month, today), [scoped, month, today]);
  const [hideEmpty, setHideEmpty] = useState(false);
  const { rows, total, dates, noDate, outOfMonth } = matrix;
  const visibleIndexes = dates
    .map((date, index) => ({ date, index }))
    .filter(({ index }) => !hideEmpty || (total.days[index]?.daily ?? 0) > 0);
  const lastDay = total.days[total.days.length - 1] ?? null;
  const datedCount = lastDay ? lastDay.cumulative : 0;
  const monthRate = total.base > 0 ? (total.renewed / total.base) * 100 : null;
  // 合计行的口径名：全员时叫「全员」，筛选学管后叫「合计」，避免和学管行同名按钮冲突。
  const totalScope = activeManager ? '合计' : '全员';
  // 催办名单 = 当前学管范围内续生为否的学生；为 0 时催办图片按钮置灰
  const unrenewedCount = useMemo(() => scoped.filter((student) => !student.renewed).length, [scoped]);

  // 导出就是「当前口径」：学管筛选已作用在 scoped/matrix 上，隐藏无续费的日期也照屏幕上的日期导出。
  function exportCurrentView() {
    if (!month || visibleIndexes.length === 0) return;
    const rows = buildDailyRenewalExport(
      matrix,
      visibleIndexes.map(({ date }) => date),
    );
    if (rows.length === 0) return;
    const parts = ['当月逐日续生', safeFilePart(month)];
    if (activeManager) parts.push(safeFilePart(activeManager));
    downloadCsv(parts.join('-'), EXPORT_COLUMNS, rows);
  }

  // 名单是整月口径：只跟学管筛选走，不受「隐藏无续费的日期」影响；没日期/不在本月的也带上，备注里写明原因。
  function exportRoster() {
    if (!month) return;
    const roster = buildDailyRenewalRoster(
      scoped,
      month,
      rows.map((row) => row.manager),
    );
    if (roster.length === 0) return;
    const parts = ['当月已续名单', safeFilePart(month)];
    if (activeManager) parts.push(safeFilePart(activeManager));
    downloadCsv(parts.join('-'), ROSTER_COLUMNS, roster);
  }

  // 图片版：按学管分块，整张图最多 120 人；口径与 CSV 一致（整月已续、只跟学管筛选走）
  function exportRosterPng() {
    if (!month || total.renewed === 0) return;
    const roster = buildStudentRoster(scoped, month, {
      onlyRenewed: true,
      managerOrder: rows.map((row) => row.manager),
      strictMonth: true,
    });
    if (roster.length === 0) return;
    const sheet = buildRosterSheet({
      rows: roster,
      title: '当月已续名单 · ' + month + (activeManager ? ' · ' + activeManager : ''),
      filterText: activeManager
        ? '只看学管：' + activeManager + '（整月已续，不受隐藏日期影响）'
        : '全员 · 整月已续（不受隐藏日期影响）',
      generatedAt: localStamp(),
    });
    downloadPendingSheetPng(sheet, rosterSheetFilename(month, activeManager));
  }

  // 图片版（按日期分块）：同一天的学生放一块，按日期播报/催办用；没有日期或不在本月的统一进「未归日」。
  function exportRosterPngByDate() {
    if (!month || total.renewed === 0) return;
    const roster = buildStudentRoster(scoped, month, {
      onlyRenewed: true,
      managerOrder: rows.map((row) => row.manager),
      strictMonth: true,
    });
    if (roster.length === 0) return;
    const sheet = buildRosterSheet({
      rows: roster,
      groupBy: 'date',
      title: '当月已续名单（按日期） · ' + month + (activeManager ? ' · ' + activeManager : ''),
      filterText: activeManager
        ? '只看学管：' + activeManager + '（整月已续，不受隐藏日期影响）'
        : '全员 · 整月已续（不受隐藏日期影响）',
      generatedAt: localStamp(),
    });
    downloadPendingSheetPng(sheet, rosterSheetFilename(month, activeManager, 'date'));
  }

  // 未续费催办清单：当前名册里续生为否的学生，按学管分块，块内上 1 月课消少的排前。
  function exportUnrenewedPng() {
    if (!month) return;
    const unrenewed = scoped.filter((student) => !student.renewed);
    if (unrenewed.length === 0) return;
    const sheet = buildUnrenewedSheet({
      rows: unrenewed,
      managerOrder: rows.map((row) => row.manager),
      title: '未续费催办清单 · ' + month + (activeManager ? ' · ' + activeManager : ''),
      filterText: activeManager ? '只看学管：' + activeManager : '全员 · 续生为否的学生',
      generatedAt: localStamp(),
    });
    downloadPendingSheetPng(sheet, unrenewedSheetFilename(month, activeManager));
  }

  function openAll(title: string, subtitle: string, rowsToShow: RateStudentRow[]) {
    onDrill?.({ kind: 'students', title, subtitle, rows: rowsToShow, month });
  }

  function openCell(row: DailyRenewalManagerRow, day: DailyRenewalDay) {
    if (!onDrill || day.daily <= 0) return;
    openAll(
      row.manager + ' · ' + day.date + ' 续费学生',
      '当日续费 ' + day.daily + ' 人 · 截至当日累计 ' + day.cumulative + '/' + row.base + '（' + pct2(day.rate) + '）',
      studentsRenewedOn(scoped, row.manager, day.date),
    );
  }

  function openTotalDay(day: DailyRenewalDay) {
    if (!onDrill || day.daily <= 0) return;
    openAll(
      (activeManager ?? '全员') + ' · ' + day.date + ' 续费学生',
      '当日续费 ' +
        day.daily +
        ' 人 · 截至当日' +
        (activeManager ? '' : '全员') +
        '累计 ' +
        day.cumulative +
        '/' +
        total.base +
        '（' +
        pct2(day.rate) +
        '）',
      studentsRenewedOnDate(scoped, day.date),
    );
  }

  return (
    <Card data-testid="daily-renewal-card">
      <CardHeader
        className="px-5 pb-1 pt-4"
        icon={<CalendarDays className="h-5 w-5 text-violet-500" />}
        title="当月逐日续生 · 学管 × 日"
        description="每一格上面是当天续了多少人，下面是截至当天的累计续生率；分母固定为整月名册基数，和上面的续生率同源。点格子看当天续费的学生。表格与下方累计趋势图跟随上方「学管」下拉筛选。"
      />
      <CardBody className="px-5 pb-5">
        {!month ? (
          <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
            这个批次没有统计月份，无法按天归日；续生率总览不受影响。
          </p>
        ) : dates.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
            统计月 {month} 还没到，暂无逐日续生可看。
          </p>
        ) : scoped.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
            <p>学管「{activeManager}」在当前续生名册里没有学生；换一位学管，或返回全部看全员。</p>
            {onClearManagerFilter && (
              <button
                type="button"
                onClick={onClearManagerFilter}
                className="mt-3 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                看全部学管
              </button>
            )}
          </div>
        ) : (
          <>
            {activeManager && (
              <div
                data-testid="daily-renewal-scope"
                className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-violet-100 bg-violet-50/60 px-3 py-2 text-xs text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200"
              >
                <span>
                  只看学管：<strong>{activeManager}</strong> · 当前名册基数 {total.base} 人
                </span>
                {onClearManagerFilter && (
                  <button
                    type="button"
                    onClick={onClearManagerFilter}
                    className="ml-auto rounded-md border border-violet-200 bg-white px-2 py-0.5 text-[11px] font-medium text-violet-700 hover:bg-violet-100 dark:border-violet-500/40 dark:bg-slate-900 dark:text-violet-300"
                  >
                    看全部学管
                  </button>
                )}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <BiStat
                label="当月已续"
                value={total.renewed + ' / ' + total.base}
                tone="violet"
                hint={'整月续生率 ' + pct2(monthRate)}
              />
              <BiStat
                label="已落到具体日期"
                value={String(datedCount)}
                tone="emerald"
                hint={lastDay ? '截至 ' + lastDay.date + ' 累计续生率 ' + pct2(lastDay.rate) : '暂无续费日期'}
              />
              <BiStat
                label="已续但没有续费时间"
                value={String(noDate.length)}
                tone="amber"
                hint="不硬归到任何一天，只计入整月已续"
              />
              <BiStat
                label="续费时间不在本月"
                value={String(outOfMonth.length)}
                tone="sky"
                hint={'不属于 ' + month + ' 的逐日矩阵'}
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-violet-500" />
                  当日续费人数（点格子看是谁）
                </span>
                <span>格底：截至当日累计续生率</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={exportCurrentView}
                  disabled={visibleIndexes.length === 0}
                  title={
                    '按当前筛选导出：学管 = ' +
                    (activeManager ?? '全部') +
                    '，日期 = ' +
                    (hideEmpty ? '屏幕上只保留有续费的日期' : '屏幕上显示的全部日期') +
                    '；每位学管每天一行，不含合计行。比例列是 0-100 的数值。'
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出当前口径 CSV
                </button>
                <button
                  type="button"
                  onClick={exportRoster}
                  disabled={total.renewed === 0}
                  title={
                    '导出当前学管名下的整月已续学生名单（学管 = ' +
                    (activeManager ?? '全部') +
                    '）：一名学生一行，含没有续费时间、续费时间不在本月的（备注里标明）；不受「隐藏无续费的日期」影响。'
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出已续名单 CSV
                </button>
                <button
                  type="button"
                  onClick={exportRosterPng}
                  disabled={total.renewed === 0}
                  title={
                    '把当前学管名下的整月已续学生名单导出成图片（按学管分块，发群里用）：学管 = ' +
                    (activeManager ?? '全部') +
                    '；没有续费时间、续费时间不在本月的单独列在块尾并注明原因；整张图最多 120 人，完整名单用「导出已续名单 CSV」。'
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ImageDown className="h-3.5 w-3.5" />
                  导出已续名单图片
                </button>
                <button
                  type="button"
                  onClick={exportRosterPngByDate}
                  disabled={total.renewed === 0}
                  title={
                    '把整月已续名单按归属日分块导出成图片（同一天的学生放一块，适合按天播报）：学管 = ' +
                    (activeManager ?? '全部') +
                    '；没有续费时间、无法识别或不在本月的统一进「未归日」块并注明原因；整张图最多 120 人。'
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ImageDown className="h-3.5 w-3.5" />
                  按日期导出图片
                </button>
                <button
                  type="button"
                  onClick={exportUnrenewedPng}
                  disabled={!month || unrenewedCount === 0}
                  title={
                    '把当前学管范围内还没续费的学生导出成催办图片（按学管分块，块内上 1 月课消少的排前）：学管 = ' +
                    (activeManager ?? '全部') +
                    '，共 ' +
                    unrenewedCount +
                    ' 人；整张图最多 120 人。'
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ImageDown className="h-3.5 w-3.5" />
                  未续费催办图片
                </button>
                <button
                  type="button"
                  aria-pressed={hideEmpty}
                  onClick={() => setHideEmpty((prev) => !prev)}
                  className={cn(
                    'rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    hideEmpty
                      ? 'border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-300'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
                  )}
                >
                  {hideEmpty ? '显示全部日期' : '隐藏无续费的日期'}
                </button>
              </div>
            </div>

            {visibleIndexes.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                这段时间没有任何一天产生续费；点「显示全部日期」看整月。
              </p>
            ) : (
              <div className="mt-2 overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-800">
                <table className="w-full border-collapse text-left text-xs" data-testid="daily-renewal-matrix">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                      <th className="sticky left-0 z-10 min-w-[104px] bg-slate-50 px-2.5 py-2 font-medium dark:bg-slate-900">
                        学管
                      </th>
                      {visibleIndexes.map(({ date, index }) => (
                        <th key={date} className="min-w-[44px] px-1 py-1.5 text-center font-medium">
                          <span className="block text-[11px] leading-tight text-slate-600 dark:text-slate-300">
                            {total.days[index].day}
                          </span>
                          <span className="block text-[9px] leading-tight text-slate-500 dark:text-slate-400">
                            {dateWeekday(date)}
                          </span>
                        </th>
                      ))}
                      <th className="min-w-[76px] border-l border-slate-100 px-2.5 py-2 text-right font-medium dark:border-slate-800">
                        整月
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.manager} className="border-t border-slate-100 dark:border-slate-800">
                        <th
                          scope="row"
                          className="sticky left-0 z-10 bg-white px-2.5 py-1.5 font-normal dark:bg-slate-900"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onDrill &&
                              openAll(
                                row.manager + ' · 当月已续学生',
                                '整月已续 ' +
                                  row.renewed +
                                  '/' +
                                  row.base +
                                  '（' +
                                  pct2(row.base > 0 ? (row.renewed / row.base) * 100 : null) +
                                  '）',
                                studentsRenewedBy(scoped, row.manager),
                              )
                            }
                            aria-label={'查看 ' + row.manager + ' 当月已续学生'}
                            className="text-left font-medium text-slate-700 underline-offset-2 hover:underline dark:text-slate-200"
                          >
                            {row.manager}
                          </button>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            基数 {row.base} 人
                          </span>
                        </th>
                        {visibleIndexes.map(({ date, index }) => {
                          const day = row.days[index];
                          if (!day) return <td key={date} className="px-1 py-1.5" />;
                          const tip =
                            row.manager +
                            ' · ' +
                            date +
                            '：当日续费 ' +
                            day.daily +
                            ' 人，截至当日累计 ' +
                            day.cumulative +
                            '/' +
                            row.base +
                            '（' +
                            pct2(day.rate) +
                            '）';
                          return (
                            <td key={date} className="p-0 text-center">
                              {day.daily > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => openCell(row, day)}
                                  title={tip}
                                  aria-label={row.manager + ' ' + date + ' 续费 ' + day.daily + ' 人'}
                                  className="block w-full bg-violet-50 px-1 py-1.5 text-center leading-tight transition-colors hover:bg-violet-100 dark:bg-violet-500/10 dark:hover:bg-violet-500/20"
                                >
                                  <span className="block text-[11px] font-semibold tabular-nums text-violet-700 dark:text-violet-300">
                                    {day.daily}
                                  </span>
                                  <span className="block text-[9px] tabular-nums text-violet-500/80 dark:text-violet-300/70">
                                    {pct2(day.rate)}
                                  </span>
                                </button>
                              ) : (
                                <div title={tip} className="px-1 py-1.5 leading-tight">
                                  <span className="block text-[11px] text-slate-300 dark:text-slate-600">·</span>
                                  <span className="block text-[9px] tabular-nums text-slate-300 dark:text-slate-600">
                                    {pct2(day.rate)}
                                  </span>
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="border-l border-slate-100 px-2.5 py-1.5 text-right tabular-nums dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() =>
                              onDrill &&
                              openAll(
                                row.manager + ' · 当月已续学生',
                                '整月已续 ' +
                                  row.renewed +
                                  '/' +
                                  row.base +
                                  '（' +
                                  pct2(row.base > 0 ? (row.renewed / row.base) * 100 : null) +
                                  '）',
                                studentsRenewedBy(scoped, row.manager),
                              )
                            }
                            aria-label={row.manager + ' 整月已续 ' + row.renewed + ' 人'}
                            className="font-semibold text-slate-700 underline-offset-2 hover:underline dark:text-slate-200"
                          >
                            {row.renewed}/{row.base}
                          </button>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            {pct2(row.base > 0 ? (row.renewed / row.base) * 100 : null)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 bg-slate-50/70 text-slate-700 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-200">
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-slate-50 px-2.5 py-1.5 text-left font-semibold dark:bg-slate-900"
                      >
                        合计
                        <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          基数 {total.base} 人
                        </span>
                      </th>
                      {visibleIndexes.map(({ date, index }) => {
                        const day = total.days[index];
                        if (!day) return <td key={date} className="px-1 py-1.5" />;
                        const tip =
                          totalScope +
                          ' · ' +
                          date +
                          '：当日续费 ' +
                          day.daily +
                          ' 人，截至当日累计 ' +
                          day.cumulative +
                          '/' +
                          total.base +
                          '（' +
                          pct2(day.rate) +
                          '）';
                        return (
                          <td key={date} className="p-0 text-center">
                            {day.daily > 0 ? (
                              <button
                                type="button"
                                onClick={() => openTotalDay(day)}
                                title={tip}
                                aria-label={totalScope + ' ' + date + ' 续费 ' + day.daily + ' 人'}
                                className="block w-full px-1 py-1.5 text-center leading-tight hover:bg-violet-50 dark:hover:bg-violet-500/10"
                              >
                                <span className="block text-[11px] font-semibold tabular-nums">{day.daily}</span>
                                <span className="block text-[9px] tabular-nums text-slate-500 dark:text-slate-400">
                                  {pct2(day.rate)}
                                </span>
                              </button>
                            ) : (
                              <div title={tip} className="px-1 py-1.5 leading-tight">
                                <span className="block text-[11px] text-slate-300 dark:text-slate-600">·</span>
                                <span className="block text-[9px] tabular-nums text-slate-300 dark:text-slate-600">
                                  {pct2(day.rate)}
                                </span>
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="border-l border-slate-100 px-2.5 py-1.5 text-right tabular-nums font-semibold dark:border-slate-800">
                        {total.renewed}/{total.base}
                        <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          {pct2(monthRate)}
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {visibleIndexes.length > 0 && (
              <div
                data-testid="daily-renewal-trend"
                className="mt-4 rounded-xl border border-slate-100 px-3 pb-2 pt-3 dark:border-slate-800"
              >
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-slate-600 dark:text-slate-300">
                    累计续生趋势 · {month} · {totalScope}
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    实线：截至当日累计续费人数（左轴）· 虚线：截至当日累计续生率（右轴）
                    {hideEmpty ? ' · 只画屏幕上保留的日期' : ''}
                  </span>
                </div>
                <TrendLines
                  ariaLabel="累计续生趋势"
                  hoverLabel={(_, index) => visibleIndexes[index]?.date ?? ''}
                  legendTotal="last"
                  height={168}
                  unit=" 人"
                  labels={visibleIndexes.map(({ date }) => date.slice(8))}
                  series={[
                    {
                      key: '累计续费人数',
                      color: '#8b5cf6',
                      values: visibleIndexes.map(({ index }) => total.days[index]?.cumulative ?? 0),
                    },
                  ]}
                  overlay={{
                    key: '累计续生率',
                    color: '#f59e0b',
                    formatValue: (value) => value.toFixed(1) + '%',
                    values: visibleIndexes.map(({ index }) => total.days[index]?.rate ?? null),
                  }}
                />
              </div>
            )}
            <div className="mt-3 space-y-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              <p>
                累计续生率 = 截至当日的累计续费人数 ÷ 该学管整月名册基数（合计行除以
                {activeManager ? '当前筛选学管' : '全中心'}基数），不是「当天续费 ÷ 当天新人数」，所以只会逐日上升。
              </p>
              {(noDate.length > 0 || outOfMonth.length > 0) && (
                <p className="flex flex-wrap items-center gap-2">
                  <span>已续但没有续费日期的不硬塞进某一天，只计入「整月」列：</span>
                  {noDate.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        openAll(
                          '已续但没有续费时间的学生',
                          '共 ' + noDate.length + ' 人 · 计入整月已续，不落到具体某天',
                          noDate,
                        )
                      }
                      className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700 underline-offset-2 hover:underline dark:bg-amber-500/10 dark:text-amber-300"
                    >
                      没有续费时间 {noDate.length} 人
                    </button>
                  )}
                  {outOfMonth.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        openAll(
                          '续费时间不在本月的学生',
                          '共 ' + outOfMonth.length + ' 人 · 续费时间不在 ' + month,
                          outOfMonth,
                        )
                      }
                      className="rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-700 underline-offset-2 hover:underline dark:bg-sky-500/10 dark:text-sky-300"
                    >
                      不在本月 {outOfMonth.length} 人
                    </button>
                  )}
                </p>
              )}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
