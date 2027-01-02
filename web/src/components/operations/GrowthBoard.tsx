import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';

export interface GrowthRow {
  key: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  netAmount: number;
  share: number;
  prevNetAmount: number | null;
  mom: number | null;
}

export interface GrowthMonthPoint {
  month: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  netAmount: number;
}

export interface GrowthAttribution {
  month: string;
  months: string[];
  total: GrowthRow;
  byDepartment: GrowthRow[];
  byProduct: GrowthRow[];
  byManager: GrowthRow[];
  byCampus: GrowthRow[];
  trend: GrowthMonthPoint[];
  source: 'live' | 'none';
  syncedAt: string | null;
  generatedAt: string;
}

function money(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 10000) return (value / 10000).toFixed(2) + ' 万';
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function pct(value: number | null): string {
  if (value === null) return '—';
  const sign = value > 0 ? '+' : '';
  return sign + (value * 100).toFixed(1) + '%';
}

function momTone(value: number | null): string {
  if (value === null) return 'text-slate-400';
  if (value > 0) return 'text-emerald-600 dark:text-emerald-400';
  if (value < 0) return 'text-red-600 dark:text-red-400';
  return 'text-slate-500';
}

type DimensionKey = 'byDepartment' | 'byProduct' | 'byManager' | 'byCampus';
const DIMENSIONS: { key: DimensionKey; label: string }[] = [
  { key: 'byDepartment', label: '部门' },
  { key: 'byProduct', label: '产品线' },
  { key: 'byManager', label: '业绩人员' },
  { key: 'byCampus', label: '校区' },
];

function BreakdownTable({ rows }: { rows: GrowthRow[] }) {
  if (rows.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">这个维度没有数据。</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            <th className="py-2 pr-3 font-medium">名称</th>
            <th className="py-2 pr-3 text-right font-medium">新签</th>
            <th className="py-2 pr-3 text-right font-medium">续费</th>
            <th className="py-2 pr-3 text-right font-medium">退费</th>
            <th className="py-2 pr-3 text-right font-medium">净额</th>
            <th className="py-2 pr-3 text-right font-medium">占比</th>
            <th className="py-2 text-right font-medium">环比</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
              <td
                className="max-w-[220px] truncate py-2 pr-3 font-medium text-slate-700 dark:text-slate-200"
                title={row.key}
              >
                {row.key}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                {money(row.newAmount)}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                {money(row.renewAmount)}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums text-red-600 dark:text-red-400">
                {money(row.refundAmount)}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                {money(row.netAmount)}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                {(row.share * 100).toFixed(1)}%
              </td>
              <td className={`py-2 text-right tabular-nums ${momTone(row.mom)}`}>{pct(row.mom)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TrendBars({ points }: { points: GrowthMonthPoint[] }) {
  if (points.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">还没有月度趋势数据。</p>;
  }
  const max = Math.max(...points.map((point) => Math.abs(point.netAmount)), 1);
  return (
    <div className="flex items-end gap-1.5 overflow-x-auto pb-1">
      {points.map((point) => {
        const height = Math.max(2, Math.round((Math.abs(point.netAmount) / max) * 120));
        return (
          <div key={point.month} className="flex min-w-[42px] flex-1 flex-col items-center gap-1">
            <span className="text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
              {money(point.netAmount)}
            </span>
            <div
              className={`w-full max-w-[26px] rounded-t-md ${point.netAmount >= 0 ? 'bg-brand-500' : 'bg-red-400'}`}
              style={{ height }}
              title={`${point.month} 净额 ${money(point.netAmount)}`}
            />
            <span className="text-[10px] text-slate-400">{point.month.slice(5)}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function GrowthBoard({ initialMonth }: { initialMonth?: string | null }) {
  const [data, setData] = useState<GrowthAttribution | null>(null);
  const [month, setMonth] = useState<string | null>(initialMonth ?? null);
  const [dimension, setDimension] = useState<DimensionKey>('byDepartment');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const load = useCallback(async (target: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const query = target ? `?month=${encodeURIComponent(target)}` : '';
      const response = await api.get<GrowthAttribution>('/operations/growth' + query);
      setData(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '增长归因读取失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(month);
  }, [load, month, reload]);

  const rows = useMemo(() => (data ? data[dimension] : []), [data, dimension]);

  if (loading && !data) return <p className="py-16 text-center text-sm text-slate-500">增长归因加载中…</p>;
  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
        {error}
        <Button variant="ghost" size="sm" className="ml-2" onClick={() => setReload((value) => value + 1)}>
          重试
        </Button>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm font-medium text-slate-700 dark:text-slate-200" htmlFor="growth-month">
              统计月
            </label>
            <select
              id="growth-month"
              value={data.month}
              onChange={(event) => setMonth(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
            >
              {data.months.length === 0 && <option value={data.month}>{data.month}</option>}
              {data.months.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>来源：BOSS 实时业绩快照（合同口径）</span>
            <Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>
              刷新
            </Button>
          </div>
        </div>
        {data.source === 'none' && (
          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
            还没有业绩数据：请先到「数据与口径 → 数据同步」同步 BOSS 业绩快照。
          </p>
        )}
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">净额</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-800 dark:text-slate-100">
            {money(data.total.netAmount)}
          </p>
          <p className={`mt-1 text-xs tabular-nums ${momTone(data.total.mom)}`}>环比 {pct(data.total.mom)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">新签</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-800 dark:text-slate-100">
            {money(data.total.newAmount)}
          </p>
          <p className="mt-1 text-xs text-slate-400">合同金额</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">续费</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-800 dark:text-slate-100">
            {money(data.total.renewAmount)}
          </p>
          <p className="mt-1 text-xs text-slate-400">合同金额</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">退费</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">
            {money(data.total.refundAmount)}
          </p>
          <p className="mt-1 text-xs text-slate-400">绝对值计入</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">续费占比</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-800 dark:text-slate-100">
            {data.total.netAmount > 0 ? ((data.total.renewAmount / data.total.netAmount) * 100).toFixed(0) + '%' : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-400">续费 ÷ 净额</p>
        </Card>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">近 12 个月净额趋势</h2>
        </div>
        <div className="mt-4">
          <TrendBars points={data.trend} />
        </div>
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">增长来源拆解</h2>
          <div className="ml-auto flex flex-wrap gap-1">
            {DIMENSIONS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setDimension(item.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  dimension === item.key
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
                aria-pressed={dimension === item.key}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4">
          <BreakdownTable rows={rows} />
        </div>
      </Card>

      <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
        口径提示：业绩 = BOSS 实时业绩快照（合同口径），不等于财务确认营业收入，也不等于实际到账；退费按绝对值计入，净额
        = 新签 + 续费 − 退费；部门归属与现金流看板共用人工调岗优先规则。
      </p>
    </div>
  );
}
