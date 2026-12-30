import { Card, CardBody } from '../ui/Card';
import { BiStat } from '../renewal/bi/BiCharts';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import type { OpsCashflowLive, OpsCashflowMonth } from '../../lib/operations';

function yuanExact(value: number): string {
  const sign = value < 0 ? '-' : '';
  return sign + '¥' + Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function snapshotStamp(value: string | null): string {
  return value ? ' · 快照于 ' + value.slice(0, 16).replace('T', ' ') : '';
}
function percent(value: number | null): string {
  return value === null ? '—' : value.toFixed(1) + '%';
}
function finishRate(row: OpsCashflowMonth): number | null {
  return row.targetAmount > 0 ? (row.totalAmount / row.targetAmount) * 100 : null;
}

export const CASHFLOW_COLUMNS: CsvColumn<OpsCashflowMonth>[] = [
  { label: '月份', value: (row) => row.month },
  { label: '新签资金', value: (row) => row.newAmount },
  { label: '续费资金', value: (row) => row.renewalAmount },
  { label: '现金流实际', value: (row) => row.totalAmount },
  { label: '月度目标', value: (row) => row.targetAmount },
  {
    label: '目标达成率',
    value: (row) => {
      const rate = finishRate(row);
      return rate === null ? '' : rate.toFixed(1) + '%';
    },
  },
];

/**
 * BI 组织现金流月报：月级新签/续费资金与目标达成。
 * 它既不是财务确认营业收入，也不是银行流水；源表没有逐日粒度，页面不拆日、不补 0。
 */
export default function MonthlyCashflowCard({ cashflow, month }: { cashflow: OpsCashflowLive; month: string }) {
  const rows = cashflow.rows;
  const selected = rows.find((row) => row.month === month);
  if (!selected) {
    return (
      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">月度现金流目标达成（BI 月表）</h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            BI 现金流 / 组织现金流月报 · {month} 暂无月表快照{snapshotStamp(cashflow.fetchedAt)}
          </p>
          <p className="py-5 text-center text-sm text-slate-500 dark:text-slate-400">
            财务营业收入仍可正常查看；现金流只到月级，不用其他报表或逐日数字代替。
          </p>
        </CardBody>
      </Card>
    );
  }
  const prior = rows.find(
    (row) => row.month === String(Number(selected.month.slice(0, 4)) - 1) + selected.month.slice(4),
  );
  const yoy =
    prior && prior.totalAmount > 0 ? ((selected.totalAmount - prior.totalAmount) / prior.totalAmount) * 100 : null;
  const rate = finishRate(selected);
  const rateTone = rate === null ? 'slate' : rate >= 100 ? 'emerald' : rate >= 80 ? 'amber' : 'violet';
  const rateColor =
    rate === null ? 'bg-slate-300' : rate >= 100 ? 'bg-emerald-500' : rate >= 80 ? 'bg-amber-500' : 'bg-violet-500';
  const newShare = selected.totalAmount > 0 ? (selected.newAmount / selected.totalAmount) * 100 : null;
  const renewalShare = selected.totalAmount > 0 ? (selected.renewalAmount / selected.totalAmount) * 100 : null;
  const shareWidth = (share: number | null) => Math.min(100, Math.max(0, share ?? 0)) + '%';
  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
              月度现金流目标达成（BI 月表）
            </h3>
            <p className="mt-0.5 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              BI 现金流 / 组织现金流月报 ·
              新签与续费资金及月度目标；与财务确认营业收入分开，仅月级，不是银行流水或逐日现金流净额
              {snapshotStamp(cashflow.fetchedAt)}。
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadCsv('BI现金流月表', CASHFLOW_COLUMNS, rows)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            导出现金流月表
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <BiStat
            label="现金流实际（新签 + 续费）"
            value={yuanExact(selected.totalAmount)}
            tone="sky"
            hint={selected.month + ' · 源表 funds_amount_real'}
          />
          <BiStat
            label="现金流月度目标"
            value={yuanExact(selected.targetAmount)}
            tone="slate"
            hint="源表 target_value"
          />
          <BiStat
            label="现金流目标达成率"
            value={percent(rate)}
            tone={rateTone}
            hint={rate === null ? '目标为 0，达成率不计算' : '实际 ÷ 目标'}
          />
          <BiStat
            label="现金流同比"
            value={yoy === null ? '—' : (yoy > 0 ? '+' : '') + yoy.toFixed(1) + '%'}
            tone={yoy === null ? 'slate' : yoy >= 0 ? 'emerald' : 'amber'}
            hint={prior ? '去年同月实际 ' + yuanExact(prior.totalAmount) : '去年同月基期缺失'}
          />
        </div>
        <div className="mt-4">
          <div className="mb-1.5 flex items-baseline justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>{selected.month} 目标进度</span>
            <span>{rate === null ? '目标为 0，不计算达成率' : percent(rate)}</span>
          </div>
          <div
            role="progressbar"
            aria-label="现金流目标达成进度"
            aria-valuemin={0}
            aria-valuemax={Math.max(100, Math.ceil(rate ?? 0))}
            aria-valuenow={rate ?? 0}
            className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
          >
            <div
              className={'h-full rounded-full transition-all ' + rateColor}
              style={{ width: Math.min(100, Math.max(0, rate ?? 0)) + '%' }}
            />
          </div>
        </div>
        <div className="mt-4 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div className="flex h-2">
            <div className="bg-sky-500" style={{ width: shareWidth(newShare) }} />
            <div className="bg-violet-500" style={{ width: shareWidth(renewalShare) }} />
          </div>
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
          <span>
            新签资金 {yuanExact(selected.newAmount)} · 占 {percent(newShare)}
          </span>
          <span>
            续费资金 {yuanExact(selected.renewalAmount)} · 占 {percent(renewalShare)}
          </span>
        </div>
        <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
          {prior
            ? '去年同月 ' +
              prior.month +
              ' 现金流实际 ' +
              yuanExact(prior.totalAmount) +
              (yoy === null ? '；去年实际为 0，不算同比' : '；同比 ' + (yoy >= 0 ? '+' : '') + yoy.toFixed(1) + '%')
            : '去年同月基期缺失，不计算同比'}
          。当前 BI 源表只到月级；逐日现金流缺口保留。
        </p>
      </CardBody>
    </Card>
  );
}
