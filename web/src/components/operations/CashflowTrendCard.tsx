import { useEffect, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { BiStat } from '../renewal/bi/BiCharts';
import { fetchCashflowTrend, type OpsCashflowMonth, type OpsCashflowTrend } from '../../lib/operations';
import { wan2 as wan } from '../../lib/money';

const TREND_COLORS = { new: '#0ea5e9', renewal: '#8b5cf6', actual: '#16a34a', forecast: '#f59e0b' } as const;
const TREND_SERIES: Array<{ key: keyof typeof TREND_COLORS; label: string }> = [
  { key: 'new', label: '新签资金' },
  { key: 'renewal', label: '续费资金' },
  { key: 'actual', label: '实际（新签 + 续费）' },
  { key: 'forecast', label: '线性外推' },
];

function finishRate(row: OpsCashflowMonth): number | null {
  return row.targetAmount > 0 ? (row.totalAmount / row.targetAmount) * 100 : null;
}

function CashflowTrendChart({ trend }: { trend: OpsCashflowTrend }) {
  const history = trend.rows.slice(-12);
  const forecastPoints = trend.forecast.points;
  const labels = [...history.map((row) => row.month), ...forecastPoints.map((point) => point.month)];
  const actualValues = [...history.map((row) => row.totalAmount), ...forecastPoints.map(() => null)];
  const forecastValues = [...history.map(() => null), ...forecastPoints.map((point) => point.totalAmount)];
  const newValues = [...history.map((row) => row.newAmount), ...forecastPoints.map(() => null)];
  const renewalValues = [...history.map((row) => row.renewalAmount), ...forecastPoints.map(() => null)];
  const max = Math.max(
    1,
    ...history.map((row) => Math.max(row.totalAmount, row.newAmount, row.renewalAmount)),
    ...forecastPoints.map((point) => point.high),
  );
  const width = 760;
  const height = 210;
  const left = 56;
  const right = 18;
  const top = 18;
  const bottom = 30;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const xOf = (index: number) => (labels.length <= 1 ? left + plotW / 2 : left + (index / (labels.length - 1)) * plotW);
  const yOf = (value: number) => top + plotH - (Math.max(0, value) / max) * plotH;
  const linePath = (values: Array<number | null>) => {
    let path = '';
    let started = false;
    values.forEach((value, index) => {
      if (value === null || !Number.isFinite(value)) {
        started = false;
        return;
      }
      const command = started ? 'L' : 'M';
      path += command + xOf(index).toFixed(1) + ' ' + yOf(value).toFixed(1) + ' ';
      started = true;
    });
    return path.trim();
  };
  const bandPath = () => {
    if (forecastPoints.length === 0) return '';
    const baseIndex = history.length - 1;
    const topPoints = forecastPoints.map((point, i) => ({ x: xOf(baseIndex + 1 + i), y: yOf(point.high) }));
    const bottomPoints = forecastPoints.map((point, i) => ({ x: xOf(baseIndex + 1 + i), y: yOf(point.low) })).reverse();
    const start = { x: xOf(baseIndex), y: yOf(history[history.length - 1]?.totalAmount ?? 0) };
    return (
      'M' +
      start.x.toFixed(1) +
      ' ' +
      start.y.toFixed(1) +
      ' ' +
      topPoints.map((point) => 'L' + point.x.toFixed(1) + ' ' + point.y.toFixed(1)).join(' ') +
      ' ' +
      bottomPoints.map((point) => 'L' + point.x.toFixed(1) + ' ' + point.y.toFixed(1)).join(' ') +
      ' Z'
    );
  };
  return (
    <div className="overflow-x-auto">
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
        {TREND_SERIES.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: TREND_COLORS[item.key] }} />
            {item.label}
          </span>
        ))}
      </div>
      <svg
        viewBox={'0 0 ' + width + ' ' + height}
        className="h-auto w-full min-w-[640px]"
        role="img"
        aria-label="现金流近 12 个月实际与未来 3 个月线性外推"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = top + plotH - ratio * plotH;
          return (
            <g key={ratio}>
              <line
                x1={left}
                x2={width - right}
                y1={y}
                y2={y}
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-700"
                strokeDasharray="3 4"
              />
              <text x={left - 6} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] dark:fill-slate-500">
                {wan(max * ratio)}
              </text>
            </g>
          );
        })}
        <path d={bandPath()} fill="rgba(245, 158, 11, 0.12)" stroke="none" />
        <path d={linePath(newValues)} fill="none" stroke={TREND_COLORS.new} strokeWidth={1.6} />
        <path d={linePath(renewalValues)} fill="none" stroke={TREND_COLORS.renewal} strokeWidth={1.6} />
        <path d={linePath(actualValues)} fill="none" stroke={TREND_COLORS.actual} strokeWidth={2} />
        <path
          d={linePath(forecastValues)}
          fill="none"
          stroke={TREND_COLORS.forecast}
          strokeWidth={2}
          strokeDasharray="6 4"
        />
        {forecastPoints.length > 0 && history.length > 0 && (
          <line
            x1={xOf(history.length - 1)}
            x2={xOf(labels.length - 1)}
            y1={yOf(history[history.length - 1].totalAmount)}
            y2={yOf(forecastPoints[0].totalAmount)}
            stroke={TREND_COLORS.forecast}
            strokeWidth={1.4}
            strokeDasharray="2 3"
          />
        )}
        {forecastPoints.map((point, i) => (
          <circle
            key={point.month}
            cx={xOf(history.length + i)}
            cy={yOf(point.totalAmount)}
            r={3}
            fill={TREND_COLORS.forecast}
          />
        ))}
        {labels.map((label, index) => {
          if (labels.length > 12 && index % 2 !== 0) return null;
          return (
            <text
              key={label + index}
              x={xOf(index)}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-400 text-[10px] dark:fill-slate-500"
            >
              {label.slice(2)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

/** 现金流趋势与预测：实际值只取已落库月表，未来 3 个月按线性趋势外推，目标与预测分开展示。 */
export default function CashflowTrendCard() {
  const [trend, setTrend] = useState<OpsCashflowTrend | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchCashflowTrend()
      .then((data) => {
        if (!cancelled) setTrend(data);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : '现金流趋势读取失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  if (loading && !trend) {
    return (
      <Card>
        <CardBody>
          <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">正在读取现金流趋势…</p>
        </CardBody>
      </Card>
    );
  }
  if (error && !trend) {
    return (
      <Card>
        <CardBody>
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setReload((n) => n + 1)}
              className="rounded-lg border border-slate-200 px-3 py-1 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              重新读取
            </button>
          </div>
        </CardBody>
      </Card>
    );
  }
  if (!trend) return null;

  const history = trend.rows;
  const latest = history[history.length - 1];
  const forecast = trend.forecast;
  const next = forecast.points[0];
  const rate = latest ? finishRate(latest) : null;

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">现金流趋势与预测</h3>
            <p className="mt-0.5 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              BI 现金流 / 组织现金流月报 · 月级实际（新签 + 续费资金）与目标； 未来 3
              个月按最近月份线性外推，仅供参考，不替代目标与预算，也不是银行流水。
            </p>
          </div>
          {trend.fetchedAt && (
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              快照于 {trend.fetchedAt.slice(0, 16).replace('T', ' ')}
            </span>
          )}
        </div>

        {history.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            暂无现金流月表快照。请先到「数据与口径 → 数据同步」同步 BI 经营指标。
          </p>
        ) : (
          <>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <BiStat
                label="最新月实际现金流"
                value={latest ? wan(latest.totalAmount) : '—'}
                tone="emerald"
                hint={
                  latest
                    ? latest.month + ' · 新签 ' + wan(latest.newAmount) + ' + 续费 ' + wan(latest.renewalAmount)
                    : ''
                }
              />
              <BiStat
                label="最新月目标达成率"
                value={rate === null ? '—' : rate.toFixed(1) + '%'}
                tone={rate === null ? 'slate' : rate >= 100 ? 'emerald' : 'amber'}
                hint={latest && latest.targetAmount > 0 ? '目标 ' + wan(latest.targetAmount) : '目标为 0，不计算达成率'}
              />
              <BiStat
                label="下月预测现金流"
                value={next ? wan(next.totalAmount) : '—'}
                tone="amber"
                hint={next ? next.month + ' · 区间 ' + wan(next.low) + ' ~ ' + wan(next.high) : forecast.note}
              />
              <BiStat
                label="月均变化（趋势斜率）"
                value={
                  forecast.method === 'linear' ? (forecast.slope >= 0 ? '+' : '') + wan(forecast.slope) + ' / 月' : '—'
                }
                tone={forecast.slope >= 0 ? 'emerald' : 'amber'}
                hint={
                  forecast.method === 'linear'
                    ? '最近 ' + forecast.basisMonths.length + ' 个月最小二乘'
                    : '数据不足 3 个月，不外推'
                }
              />
            </div>

            <div className="mt-4">
              <CashflowTrendChart trend={trend} />
            </div>

            {forecast.method === 'insufficient' ? (
              <p
                role="note"
                className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300"
              >
                {forecast.note}
              </p>
            ) : (
              <>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      <tr>
                        <th className="px-2 py-2 font-medium">预测月份</th>
                        <th className="px-2 py-2 text-right font-medium">预测现金流</th>
                        <th className="px-2 py-2 text-right font-medium">下沿（-1σ）</th>
                        <th className="px-2 py-2 text-right font-medium">上沿（+1σ）</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {forecast.points.map((point) => (
                        <tr key={point.month}>
                          <td className="px-2 py-2 font-medium text-slate-700 dark:text-slate-200">{point.month}</td>
                          <td className="px-2 py-2 text-right tabular-nums font-semibold text-amber-700 dark:text-amber-300">
                            {wan(point.totalAmount)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {wan(point.low)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {wan(point.high)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p role="note" className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {forecast.note}
                </p>
              </>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
