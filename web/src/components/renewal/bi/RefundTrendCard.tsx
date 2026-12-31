import { useEffect, useMemo, useState } from 'react';
import { api } from '../../../api/client';
import type { RenewalRefundTrend } from '../../../lib/renewal';
import { Card, CardBody } from '../../ui/Card';
import { TrendLines } from './BiCharts';

const COLORS = ['#4338ca', '#0ea5e9', '#16a34a', '#d97706', '#db2777', '#7c3aed'];
/** 与后端 personDepartment.DEPARTMENT_NAMES 同序；卡片自带筛选，默认看全部部门。 */
const DEPARTMENTS = ['全部', '学习管理部', '个性化教学部', '学习规划部', '精品课堂部', '其他'];

function PanelTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="px-5 pb-1 pt-4">
      <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{description}</p>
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

export function RefundTrendCard({
  reportId,
  refreshKey = 0,
  onPick,
  onMonthPick,
}: {
  reportId: number;
  /** 部门归属/目标等设置保存后由上层自增，立即按新归属重取趋势 */
  refreshKey?: number;
  /** 点图例下钻：按学管 / 按产品，只看有退费的合同 */
  onPick?: (dimension: 'manager' | 'product', key: string, department?: string) => void;
  /** 点某月或折线圆点下钻：列当月退费合同；scope 缺省表示全部，带 key 表示那条线的范围；选了部门才带第三个参数 */
  onMonthPick?: (month: string, scope?: RefundMonthScope, department?: string) => void;
}) {
  const [trend, setTrend] = useState<RenewalRefundTrend | null>(null);
  const [dimension, setDimension] = useState<'manager' | 'product'>('manager');
  const [months, setMonths] = useState(6);
  const [department, setDepartment] = useState('全部');
  const [showAllPeople, setShowAllPeople] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const deptQuery = department === '全部' ? '' : '&department=' + encodeURIComponent(department);
    api
      .get<{ trend: RenewalRefundTrend }>(
        '/renewal/analytics/refund-trend?reportId=' + reportId + '&months=' + months + deptQuery,
      )
      .then((res) => {
        if (alive) setTrend(res.trend);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '退费趋势加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reportId, months, department, refreshKey]);

  const series = useMemo(() => {
    if (!trend) return [];
    const source = dimension === 'manager' ? trend.byManager : trend.byProduct;
    // 人员档默认前 6 位保证可读；点「全部 N 位」把其余零退费/小额退费人员也画上。
    const picked = dimension === 'manager' && showAllPeople ? source : source.slice(0, 6);
    return picked.map((item, index) => ({
      key: item.key,
      color: COLORS[index % COLORS.length],
      values: item.points.map((point) => point.refund),
    }));
  }, [trend, dimension, showAllPeople]);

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
  const hidden = Math.max(0, allSeries.length - series.length);
  const departmentArg = department === '全部' ? ([] as const) : ([department] as const);

  return (
    <Card>
      <PanelTitle
        title="退费趋势"
        description="近几个月退费金额怎么走 · 退费率 = 退费 ÷ 现金流入（不扣退费）；人员档含全部业绩人员，零退费也在"
      />
      <CardBody className="px-5 pb-4 pt-2">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {(['manager', 'product'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setDimension(key)}
              aria-pressed={dimension === key}
              className={
                'rounded-full border px-3 py-1 text-[11px] transition-colors ' +
                (dimension === key
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                  : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400')
              }
            >
              {key === 'manager' ? '按学管' : '按产品'}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-1">
            {[3, 6, 12].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setMonths(value)}
                aria-pressed={months === value}
                className={
                  'rounded-full px-2 py-0.5 text-[11px] transition-colors ' +
                  (months === value
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800')
                }
              >
                近 {value} 个月
              </button>
            ))}
          </span>
          <select
            aria-label="按部门筛选退费"
            value={department}
            onChange={(event) => {
              setDepartment(event.target.value);
              setShowAllPeople(false);
            }}
            className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 outline-none transition-colors focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            {DEPARTMENTS.map((name) => (
              <option key={name} value={name}>
                {name === '全部' ? '全部部门' : name}
              </option>
            ))}
          </select>
          <span className="basis-full text-[11px] text-slate-500 dark:text-slate-400 sm:basis-auto">
            {trend
              ? (trend.centerName ? trend.centerName + ' · ' : '') +
                trend.months.length +
                ' 个月' +
                (department === '全部' ? ' · 全部部门' : ' · ' + department)
              : ''}
          </span>
        </div>

        {loading && <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">加载退费趋势…</p>}
        {!loading && error && <p className="py-8 text-center text-xs text-rose-500">{error}</p>}
        {!loading && !error && trend && totals.length === 0 && (
          <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            这个批次还没有可用的实时业绩快照，导一次 BOSS 业绩后这里会出现趋势。
          </p>
        )}
        {!loading && !error && trend && totals.length > 0 && (
          <>
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg bg-rose-50 px-3 py-2 dark:bg-rose-500/10">
                <div className="text-[11px] text-rose-600 dark:text-rose-300">退费合计</div>
                <div className="text-sm font-semibold tabular-nums text-rose-700 dark:text-rose-200">
                  {money(totalRefund)}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">现金流入合计</div>
                <div className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                  {money(totalGross)}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">期间退费率</div>
                <div className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                  {pct(totalGross > 0 ? (totalRefund / totalGross) * 100 : null)}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">最新月退费率</div>
                <div className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                  {pct(latest?.refundRate ?? null)}
                </div>
              </div>
            </div>
            <TrendLines
              labels={trend.months.map((month) => month.slice(5) + ' 月')}
              series={series}
              formatValue={money}
              overlay={rateOverlay}
              onSeriesClick={onPick ? (key) => onPick(dimension, key, ...departmentArg) : undefined}
              onPointClick={
                onMonthPick
                  ? (index, seriesKey) => {
                      const month = trend.months[index];
                      if (!month) return;
                      if (seriesKey !== undefined) onMonthPick(month, { dimension, key: seriesKey }, ...departmentArg);
                      else if (department === '全部') onMonthPick(month);
                      else onMonthPick(month, undefined, department);
                    }
                  : undefined
              }
            />
            {dimension === 'manager' && allSeries.length > 6 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                <button
                  type="button"
                  aria-pressed={showAllPeople}
                  onClick={() => setShowAllPeople((value) => !value)}
                  className={
                    'rounded-full border px-2.5 py-1 transition-colors ' +
                    (showAllPeople
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300')
                  }
                >
                  {showAllPeople ? '只看前 6 位' : '显示全部 ' + allSeries.length + ' 位人员'}
                </button>
                <span className="text-slate-500 dark:text-slate-400">
                  {allSeries.length} 位业绩人员 · {allSeries.filter((item) => item.totalRefund > 0).length} 位有退费
                </span>
              </div>
            )}
            {onMonthPick && (
              <div data-testid="month-drill" className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">看某月退费合同：</span>
                {trend.months.map((month) => (
                  <button
                    key={month}
                    type="button"
                    onClick={() => {
                      if (department === '全部') onMonthPick(month);
                      else onMonthPick(month, undefined, department);
                    }}
                    aria-label={'看 ' + month + ' 的退费合同'}
                    title={'看 ' + month + ' 当月全部退费合同'}
                    className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-500 dark:hover:text-slate-200"
                  >
                    {month.slice(5)} 月
                  </button>
                ))}
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              按退费合计降序
              {hidden > 0
                ? '，只画前 6 名（另有 ' + hidden + ' 个未显示，可点上面「显示全部」）'
                : dimension === 'manager'
                  ? '，已画全部 ' + allSeries.length + ' 位人员'
                  : ''}
              ；{onMonthPick ? '点圆点看这条线当月退过的合同，点上面月份看当月全部' : '点折线圆点看当月金额'}
              {onPick ? '，点图例看这个' + (dimension === 'manager' ? '学管' : '产品') + '的退费合同' : ''}。
              虚线是整体退费率，看右轴；没有现金流入的月份不画点。
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}
