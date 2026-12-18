import { useEffect, useMemo, useState } from 'react';
import { api } from '../../../api/client';
import type { RenewalRefundTrend } from '../../../lib/renewal';
import { Card, CardBody } from '../../ui/Card';
import { TrendLines } from './BiCharts';

const COLORS = ['#4338ca', '#0ea5e9', '#16a34a', '#d97706', '#db2777', '#7c3aed'];

function PanelTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="px-5 pb-1 pt-4">
      <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
      <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">{description}</p>
    </div>
  );
}

function money(value: number): string {
  if (Math.abs(value) >= 10000) return (value / 10000).toFixed(2) + ' 万';
  return Math.round(value).toLocaleString('zh-CN') + ' 元';
}

function pct(value: number | null): string {
  return value == null ? '—' : value.toFixed(2) + '%';
}

/** 退费月度趋势：学管 / 产品两个维度，只读实时快照（Excel 无退费列） */
/** 点圆点 / 月份下钻时附带的范围：不带 scope = 当月全部，带 scope = 该学管或产品当月 */
export interface RefundMonthScope {
  dimension: 'manager' | 'product';
  key: string;
}

export function RefundTrendCard({ reportId, onPick, onMonthPick }: {
  reportId: number;
  /** 点图例下钻：按学管 / 按产品，只看有退费的合同 */
  onPick?: (dimension: 'manager' | 'product', key: string) => void;
  /** 点某月或折线圆点下钻：列当月退费合同；scope 缺省表示全部，带 key 表示那条线的范围 */
  onMonthPick?: (month: string, scope?: RefundMonthScope) => void;
}) {
  const [trend, setTrend] = useState<RenewalRefundTrend | null>(null);
  const [dimension, setDimension] = useState<'manager' | 'product'>('manager');
  const [months, setMonths] = useState(6);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api.get<{ trend: RenewalRefundTrend }>('/renewal/analytics/refund-trend?reportId=' + reportId + '&months=' + months)
      .then((res) => { if (alive) setTrend(res.trend); })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : '退费趋势加载失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [reportId, months]);

  const series = useMemo(() => {
    if (!trend) return [];
    const source = dimension === 'manager' ? trend.byManager : trend.byProduct;
    return source.slice(0, 6).map((item, index) => ({
      key: item.key,
      color: COLORS[index % COLORS.length],
      values: item.points.map((point) => point.refund),
    }));
  }, [trend, dimension]);

  /** 虚线叠加的是「整体退费率」（全部有退费合同的退费 ÷ 现金流入），不随学管/产品维度切换，缺数月份断线 */
  const rateOverlay = useMemo(() => {
    if (!trend || trend.totals.length === 0) return undefined;
    return {
      key: '整体退费率（右轴）',
      color: '#e11d48',
      values: trend.totals.map((point) => point.refundRate),
      formatValue: (value: number) => pct(value),
    };
  }, [trend]);

  const totals = trend?.totals ?? [];
  const totalRefund = totals.reduce((sum, point) => sum + point.refund, 0);
  const totalGross = totals.reduce((sum, point) => sum + point.gross, 0);
  const latest = totals[totals.length - 1];
  const allSeries = trend ? (dimension === 'manager' ? trend.byManager : trend.byProduct) : [];
  const hidden = Math.max(0, allSeries.length - 6);

  return (
    <Card>
      <PanelTitle title="退费趋势" description="近几个月退费金额怎么走 · 退费率 = 退费 ÷ 现金流入（不扣退费），只统计有退费的合同" />
      <CardBody className="px-5 pb-4 pt-2">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {(['manager', 'product'] as const).map((key) => (
            <button key={key} type="button" onClick={() => setDimension(key)} aria-pressed={dimension === key}
              className={'rounded-full border px-3 py-1 text-[11px] transition-colors ' + (dimension === key
                ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400')}>
              {key === 'manager' ? '按学管' : '按产品'}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-1">
            {[3, 6, 12].map((value) => (
              <button key={value} type="button" onClick={() => setMonths(value)} aria-pressed={months === value}
                className={'rounded-full px-2 py-0.5 text-[11px] transition-colors ' + (months === value
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800')}>
                近 {value} 个月
              </button>
            ))}
          </span>
          <span className="basis-full text-[11px] text-slate-400 dark:text-slate-500 sm:basis-auto">
            {trend ? (trend.centerName ? trend.centerName + ' · ' : '') + trend.months.length + ' 个月' : ''}
          </span>
        </div>

        {loading && <p className="py-8 text-center text-xs text-slate-400">加载退费趋势…</p>}
        {!loading && error && <p className="py-8 text-center text-xs text-rose-500">{error}</p>}
        {!loading && !error && trend && totals.length === 0 && (
          <p className="py-8 text-center text-xs text-slate-400">这个批次还没有可用的实时业绩快照，导一次 BOSS 业绩后这里会出现趋势。</p>
        )}
        {!loading && !error && trend && totals.length > 0 && (
          <>
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg bg-rose-50 px-3 py-2 dark:bg-rose-500/10">
                <div className="text-[10px] text-rose-600 dark:text-rose-300">退费合计</div>
                <div className="text-sm font-semibold tabular-nums text-rose-700 dark:text-rose-200">{money(totalRefund)}</div>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">现金流入合计</div>
                <div className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">{money(totalGross)}</div>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">期间退费率</div>
                <div className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">{pct(totalGross > 0 ? (totalRefund / totalGross) * 100 : null)}</div>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">最新月退费率</div>
                <div className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">{pct(latest?.refundRate ?? null)}</div>
              </div>
            </div>
            <TrendLines labels={trend.months.map((month) => month.slice(5) + ' 月')} series={series} formatValue={money}
              overlay={rateOverlay}
              onSeriesClick={onPick ? (key) => onPick(dimension, key) : undefined}
              onPointClick={onMonthPick ? (index, seriesKey) => {
                const month = trend.months[index];
                if (!month) return;
                if (seriesKey !== undefined) onMonthPick(month, { dimension, key: seriesKey });
                else onMonthPick(month);
              } : undefined} />
            {onMonthPick && (
              <div data-testid="month-drill" className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 dark:text-slate-500">看某月退费合同：</span>
                {trend.months.map((month) => (
                  <button key={month} type="button" onClick={() => onMonthPick(month)}
                    aria-label={'看 ' + month + ' 的退费合同'}
                    title={'看 ' + month + ' 当月全部退费合同'}
                    className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-500 dark:hover:text-slate-200">
                    {month.slice(5)} 月
                  </button>
                ))}
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
              按退费合计降序{hidden > 0 ? '，只画前 6 名（另有 ' + hidden + ' 个未显示）' : ''}；{onMonthPick ? '点圆点看这条线当月退过的合同，点上面月份看当月全部' : '点折线圆点看当月金额'}{onPick ? '，点图例看这个' + (dimension === 'manager' ? '学管' : '产品') + '的退费合同' : ''}。
              虚线是整体退费率，看右轴；没有现金流入的月份不画点。
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}
