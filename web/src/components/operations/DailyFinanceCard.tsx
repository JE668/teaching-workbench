import { useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { BiStat, ColumnAxis, StackedColumns } from '../renewal/bi/BiCharts';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../ui/TableSort';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import type { OpsDailyIncomeLive, OpsDailyIncomePoint } from '../../lib/operations';

const SKY = '#0ea5e9';
type DailySortKey =
  | 'date'
  | 'cashReceived'
  | 'cashReversal'
  | 'actualIncome'
  | 'discountReceived'
  | 'discountReversal'
  | 'promotionIncome'
  | 'totalIncome';

function yuanExact(value: number): string {
  const sign = value < 0 ? '-' : '';
  return sign + '¥' + Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function snapshotStamp(value: string | null): string {
  return value ? ' · 快照于 ' + value.slice(0, 16).replace('T', ' ') : '';
}
function sumBy(rows: OpsDailyIncomePoint[], pick: (row: OpsDailyIncomePoint) => number): number {
  return Math.round(rows.reduce((sum, row) => sum + pick(row), 0) * 100) / 100;
}

export const DAILY_INCOME_COLUMNS: CsvColumn<OpsDailyIncomePoint>[] = [
  { label: '日期', value: (row) => row.date },
  { label: '实收资金', value: (row) => row.cashReceived },
  { label: '实收历史冲销', value: (row) => row.cashReversal },
  { label: '实际营收总额', value: (row) => row.actualIncome },
  { label: '优惠资金', value: (row) => row.discountReceived },
  { label: '优惠历史冲销', value: (row) => row.discountReversal },
  { label: '优惠营收总额', value: (row) => row.promotionIncome },
  { label: '营业收入小计', value: (row) => row.totalIncome },
];

/**
 * 财务日营业收入：实收资金、历史冲销和实际/优惠营收分列保留。
 * 卡片只画源表真实返回的日期，不补日期、不把实收资金称为现金流净额。
 */
export default function DailyFinanceCard({ daily }: { daily: OpsDailyIncomeLive }) {
  const rows = daily.rows;
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<SortState<DailySortKey> | null>(null);
  const visibleRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const filtered = rows.filter((row) => !kw || row.date.toLowerCase().includes(kw));
    return sortTableRows(filtered, sort, {
      date: (row) => row.date,
      cashReceived: (row) => row.cashReceived,
      cashReversal: (row) => row.cashReversal,
      actualIncome: (row) => row.actualIncome,
      discountReceived: (row) => row.discountReceived,
      discountReversal: (row) => row.discountReversal,
      promotionIncome: (row) => row.promotionIncome,
      totalIncome: (row) => row.totalIncome,
    });
  }, [rows, keyword, sort]);
  if (rows.length === 0) {
    return (
      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">财务日收入（实收与冲销）</h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            BI 财务类 / 营业收入日表 · {daily.month ?? '所选月'} 暂无日表快照{snapshotStamp(daily.fetchedAt)}
          </p>
          <p className="py-5 text-center text-sm text-slate-500 dark:text-slate-400">
            月度财务收入仍可正常查看；日表缺失不按 0 补。
          </p>
        </CardBody>
      </Card>
    );
  }
  const totalIncome = sumBy(rows, (row) => row.totalIncome);
  const cashReceived = sumBy(rows, (row) => row.cashReceived);
  const cashReversal = sumBy(rows, (row) => row.cashReversal);
  const actualIncome = sumBy(rows, (row) => row.actualIncome);
  const labels = rows.map((row) => row.date.slice(5).replace('-', '/'));
  const items = rows.map((row, index) => ({
    label: labels[index],
    segments: [{ label: '实际营收总额', value: Math.max(0, row.actualIncome), color: SKY }],
  }));
  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">财务日收入（实收与冲销）</h3>
            <p className="mt-0.5 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              BI 财务类 / 营业收入日表 · 仅展示源表返回的日期，缺失日期不补 0；财务确认口径不等同于银行到账或现金流净额
              {snapshotStamp(daily.fetchedAt)}。
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadCsv('财务日营业收入-' + (daily.month ?? '所选月'), DAILY_INCOME_COLUMNS, rows)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            导出财务日明细
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <BiStat
            label="日表营业收入小计合计"
            value={yuanExact(totalIncome)}
            tone="emerald"
            hint={rows.length + ' 天 · ' + rows[0].date + ' ~ ' + rows[rows.length - 1].date}
          />
          <BiStat
            label="实收资金合计"
            value={yuanExact(cashReceived)}
            tone="sky"
            hint="未扣历史冲销，不等于银行到账流水"
          />
          <BiStat
            label="实收历史冲销合计"
            value={yuanExact(cashReversal)}
            tone="amber"
            hint="保留源表符号；负数表示冲减"
          />
          <BiStat label="实际营收合计" value={yuanExact(actualIncome)} tone="violet" hint="实收资金扣除实收历史冲销" />
        </div>
        <div className="mt-5">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            柱高：每日实际营收总额；完整字段（实收、冲销、优惠营收与营业收入小计）见逐日明细。
          </p>
          <div className="mt-2">
            <StackedColumns
              items={items}
              height={165}
              unit="元"
              formatValue={(value) =>
                value >= 10000 ? (value / 10000).toFixed(1) + '万' : Math.round(value).toLocaleString('zh-CN')
              }
            />
            <ColumnAxis labels={labels} />
          </div>
        </div>
        <details className="mt-4 rounded-xl border border-slate-100 dark:border-slate-800">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            逐日财务明细（{rows.length} 天）
          </summary>
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-3 py-2 dark:border-slate-800">
            <input
              type="search"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜日期，如 2026-12-05"
              aria-label="筛选财务日明细"
              className="min-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            />
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              筛出 {visibleRows.length} / {rows.length} 天 · 点表头排序
            </span>
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
              >
                清空搜索
              </button>
            )}
          </div>
          <div className="max-h-80 overflow-auto border-t border-slate-100 dark:border-slate-800">
            <table className="w-full min-w-[950px] text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                <tr>
                  <SortHeader
                    label="日期"
                    sortKey="date"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
                    className="px-3 py-2"
                  />
                  <SortHeader
                    label="实收资金"
                    sortKey="cashReceived"
                    sort={sort}
                    align="right"
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                    className="px-3 py-2 text-right"
                  />
                  <SortHeader
                    label="实收历史冲销"
                    sortKey="cashReversal"
                    sort={sort}
                    align="right"
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                    className="px-3 py-2 text-right"
                  />
                  <SortHeader
                    label="实际营收总额"
                    sortKey="actualIncome"
                    sort={sort}
                    align="right"
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                    className="px-3 py-2 text-right"
                  />
                  <SortHeader
                    label="优惠资金"
                    sortKey="discountReceived"
                    sort={sort}
                    align="right"
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                    className="px-3 py-2 text-right"
                  />
                  <SortHeader
                    label="优惠历史冲销"
                    sortKey="discountReversal"
                    sort={sort}
                    align="right"
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                    className="px-3 py-2 text-right"
                  />
                  <SortHeader
                    label="优惠营收总额"
                    sortKey="promotionIncome"
                    sort={sort}
                    align="right"
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                    className="px-3 py-2 text-right"
                  />
                  <SortHeader
                    label="营业收入小计"
                    sortKey="totalIncome"
                    sort={sort}
                    align="right"
                    onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                    className="px-3 py-2 text-right"
                  />
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr
                    key={row.date}
                    className="border-t border-slate-100 tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300"
                  >
                    <td className="px-3 py-1.5">{row.date}</td>
                    <td className="px-3 py-1.5 text-right">{yuanExact(row.cashReceived)}</td>
                    <td className="px-3 py-1.5 text-right">{yuanExact(row.cashReversal)}</td>
                    <td className="px-3 py-1.5 text-right font-medium text-slate-700 dark:text-slate-200">
                      {yuanExact(row.actualIncome)}
                    </td>
                    <td className="px-3 py-1.5 text-right">{yuanExact(row.discountReceived)}</td>
                    <td className="px-3 py-1.5 text-right">{yuanExact(row.discountReversal)}</td>
                    <td className="px-3 py-1.5 text-right">{yuanExact(row.promotionIncome)}</td>
                    <td className="px-3 py-1.5 text-right font-medium text-emerald-700 dark:text-emerald-400">
                      {yuanExact(row.totalIncome)}
                    </td>
                  </tr>
                ))}
                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                      没有符合筛选条件的日期
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
