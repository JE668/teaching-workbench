import { Download } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../ui/Card';
import { BiStat, ColumnAxis, StackedColumns } from './BiCharts';
import { downloadCsv, type CsvColumn } from '../../../lib/exportCsv';
import type { OpsDailyIncomeLive, OpsDailyIncomePoint } from '../../../lib/operations';
import { dateWeekday } from '../../../lib/dailyRenewal';

const SKY = '#0ea5e9';
const AMBER = '#f59e0b';

function yuanExact(value: number): string {
  const sign = value < 0 ? '-' : '';
  return sign + '¥' + Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const DAILY_COLUMNS: CsvColumn<OpsDailyIncomePoint>[] = [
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
 * 现金流页 · 当月逐日经营业绩。
 * 数据源是财务日营业收入日表（全中心、财务确认口径，不是学管个人现金流）。
 * BOSS 个人业绩统计只到月级、没有日期列，所以这里如实说明学管逐日业绩暂无来源，不拿别的数硬凑。
 */
export default function DailyIncomeCard({
  daily,
  month,
}: {
  daily?: OpsDailyIncomeLive | null;
  month?: string | null;
}) {
  const rows = daily?.rows ?? [];
  const monthLabel = daily?.month ?? month ?? null;
  const title = '当月逐日经营业绩 · 财务日营业收入';

  if (rows.length === 0) {
    return (
      <Card data-testid="daily-income-card">
        <CardHeader
          className="px-5 pb-1 pt-4"
          title={title}
          description="财务口径的全中心逐日营业收入；学管个人业绩统计（BOSS）目前只到月级、没有日期列，逐学管逐日业绩暂无来源，下面只看全中心日表。"
        />
        <CardBody className="px-5 pb-5">
          <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
            {monthLabel ? monthLabel + ' ' : ''}还没有逐日财务营业收入快照；缺失的日期不补 0，上方学管月度业绩不受影响。
          </p>
        </CardBody>
      </Card>
    );
  }

  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const sum = (pick: (row: OpsDailyIncomePoint) => number) =>
    round2(sorted.reduce((total, row) => total + pick(row), 0));
  const totalIncome = sum((row) => row.totalIncome);
  const cashReceived = sum((row) => row.cashReceived);
  const actualIncome = sum((row) => row.actualIncome);
  let running = 0;
  const cumulative = sorted.map((row) => {
    running = round2(running + row.totalIncome);
    return running;
  });
  const labels = sorted.map((row) => row.date.slice(5).replace('-', '/'));
  const items = sorted.map((row, index) => ({
    label: labels[index],
    segments: [
      { label: '实际营收总额', value: Math.max(0, row.actualIncome), color: SKY },
      { label: '优惠营收总额', value: Math.max(0, row.promotionIncome), color: AMBER },
    ],
  }));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  return (
    <Card data-testid="daily-income-card">
      <CardHeader
        className="px-5 pb-1 pt-4"
        title={title}
        description="财务确认口径的全中心营业收入日表（实际营收 + 优惠营收）。BOSS 个人业绩统计只到月级、没有签单/收款日期，逐学管逐日业绩暂无来源；这里看每天全中心做了多少，学管维度看上方月度表。"
        action={
          <button
            type="button"
            onClick={() => downloadCsv('逐日财务营业收入-' + (monthLabel ?? '所选月'), DAILY_COLUMNS, sorted)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            导出日明细
          </button>
        }
      />
      <CardBody className="px-5 pb-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <BiStat
            label="营业收入小计合计"
            value={yuanExact(totalIncome)}
            tone="emerald"
            hint={sorted.length + ' 天 · ' + first.date + ' ~ ' + last.date}
          />
          <BiStat
            label="实收资金合计"
            value={yuanExact(cashReceived)}
            tone="sky"
            hint="未扣历史冲销，不等于银行到账流水"
          />
          <BiStat label="实际营收合计" value={yuanExact(actualIncome)} tone="violet" hint="实收资金扣除实收历史冲销" />
          <BiStat
            label="日均营业收入"
            value={yuanExact(round2(totalIncome / sorted.length))}
            tone="amber"
            hint={'有数据的 ' + sorted.length + ' 天平均；缺失日期不补 0'}
          />
        </div>
        <div className="mt-5">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            柱高：每日营业收入（实际营收 + 优惠营收）；缺失的日期不画柱子、不补 0。
          </p>
          <div className="mt-2">
            <StackedColumns
              items={items}
              height={170}
              unit="元"
              formatValue={(value) =>
                value >= 10000 ? (value / 10000).toFixed(1) + '万' : Math.round(value).toLocaleString('zh-CN')
              }
            />
            <ColumnAxis labels={labels} />
          </div>
        </div>
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-800">
          <table className="w-full min-w-[820px] text-left text-xs" data-testid="daily-income-table">
            <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2 font-medium">日期</th>
                <th className="px-3 py-2 font-medium">星期</th>
                <th className="px-3 py-2 text-right font-medium">实收资金</th>
                <th className="px-3 py-2 text-right font-medium">实收历史冲销</th>
                <th className="px-3 py-2 text-right font-medium">实际营收总额</th>
                <th className="px-3 py-2 text-right font-medium">优惠营收总额</th>
                <th className="px-3 py-2 text-right font-medium">营业收入小计</th>
                <th className="px-3 py-2 text-right font-medium">累计营业收入</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, index) => (
                <tr
                  key={row.date}
                  className="border-t border-slate-100 tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300"
                >
                  <td className="px-3 py-1.5">{row.date}</td>
                  <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">{dateWeekday(row.date)}</td>
                  <td className="px-3 py-1.5 text-right">{yuanExact(row.cashReceived)}</td>
                  <td className="px-3 py-1.5 text-right">{yuanExact(row.cashReversal)}</td>
                  <td className="px-3 py-1.5 text-right">{yuanExact(row.actualIncome)}</td>
                  <td className="px-3 py-1.5 text-right">{yuanExact(row.promotionIncome)}</td>
                  <td className="px-3 py-1.5 text-right font-medium text-slate-800 dark:text-slate-100">
                    {yuanExact(row.totalIncome)}
                  </td>
                  <td className="px-3 py-1.5 text-right text-slate-500 dark:text-slate-400">
                    {yuanExact(cumulative[index])}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50/70 font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-200">
                <td className="px-3 py-1.5" colSpan={2}>
                  合计 · {sorted.length} 天
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">{yuanExact(cashReceived)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{yuanExact(sum((row) => row.cashReversal))}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{yuanExact(actualIncome)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{yuanExact(sum((row) => row.promotionIncome))}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{yuanExact(totalIncome)}</td>
                <td className="px-3 py-1.5" />
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          口径说明：财务确认口径的营业收入小计（实际营收 +
          优惠营收），不是银行到账流水、也不是学管个人业绩；源表只返回了 {sorted.length} 天，缺失日期不补 0。
          {daily?.fetchedAt ? '快照于 ' + daily.fetchedAt.slice(0, 16).replace('T', ' ') + '。' : ''}
        </p>
      </CardBody>
    </Card>
  );
}
