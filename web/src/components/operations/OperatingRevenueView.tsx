import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import { Donut } from '../renewal/bi/BiCharts';
import { fetchOperatingIncome, type OpsOperatingIncome } from '../../lib/operations';
import { wan2 as wan } from '../../lib/money';
import { pct } from '../../lib/renewal';
import TeacherIncomeBoard from './TeacherIncomeBoard';
import DailyFinanceCard from './DailyFinanceCard';
import MonthlyCashflowCard from './MonthlyCashflowCard';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../ui/TableSort';

type RevenueSortKey = 'name' | 'actual' | 'promotion' | 'total' | 'share';

const COLORS = ['#0ea5e9', '#8b5cf6', '#16a34a', '#f59e0b', '#94a3b8'];
const signedPct = (value: number | null) => (value === null ? '—' : (value > 0 ? '+' : '') + value.toFixed(2) + '%');
const yuanExact = (value: number) =>
  '¥' + value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amountOrUnknown = (value: number | null) => (value === null ? '—' : yuanExact(value));

/** 财务确认营业收入。与到账现金流、合同业绩分开展示，月份由本卡片独立选择。 */
export default function OperatingRevenueView({
  initialMonth = null,
  onMonthChange,
}: {
  initialMonth?: string | null;
  /** 实际财务月份回写给经营看板，切到其他页签时继续沿用同一个月。 */
  onMonthChange?: (month: string) => void;
}) {
  const [month, setMonth] = useState<string | null>(initialMonth);
  const onMonthChangeRef = useRef(onMonthChange);
  onMonthChangeRef.current = onMonthChange;
  const [income, setIncome] = useState<OpsOperatingIncome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [campusKeyword, setCampusKeyword] = useState('');
  const [campusSort, setCampusSort] = useState<SortState<RevenueSortKey> | null>(null);
  const [businessKeyword, setBusinessKeyword] = useState('');
  const [businessSort, setBusinessSort] = useState<SortState<RevenueSortKey> | null>(null);
  const [productKeyword, setProductKeyword] = useState('');
  const [productSort, setProductSort] = useState<SortState<RevenueSortKey> | null>(null);

  // 只在入口月份真正变化时跟随；不能因本次请求返回了别的月份就把用户刚选的月份改回去。
  useEffect(() => {
    if (initialMonth !== null) setMonth((previous) => (previous === initialMonth ? previous : initialMonth));
  }, [initialMonth]);

  // 以接口真正返回的财务月份为准（入口没带月份时由后端默认），而不是猜一个日期回写。
  useEffect(() => {
    if (income?.month) onMonthChangeRef.current?.(income.month);
  }, [income?.month]);

  const load = useCallback(async (target: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchOperatingIncome(target);
      setIncome(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : '营业收入读取失败');
      setIncome(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(month);
  }, [load, month, reload]);

  if (loading && !income) {
    return (
      <div
        role="status"
        className="rounded-2xl border border-slate-200 px-4 py-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400"
      >
        正在读取财务营业收入…
      </div>
    );
  }
  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300"
      >
        <p>{error}</p>
        <button type="button" onClick={() => setReload((n) => n + 1)} className="mt-2 text-xs font-medium underline">
          重新读取
        </button>
      </div>
    );
  }
  if (!income) return null;

  const revenueGetters: Record<
    RevenueSortKey,
    (row: {
      label: string;
      actual: number | null;
      promotion: number | null;
      total: number;
      share: number | null;
    }) => string | number | null
  > = {
    name: (row) => row.label,
    actual: (row) => row.actual,
    promotion: (row) => row.promotion,
    total: (row) => row.total,
    share: (row) => row.share,
  };
  const campusKw = campusKeyword.trim().toLowerCase();
  const campusRows = sortTableRows(
    (income.byCampus ?? []).filter((row) => !campusKw || row.label.toLowerCase().includes(campusKw)),
    campusSort,
    revenueGetters,
  );
  const businessKw = businessKeyword.trim().toLowerCase();
  const businessRows = sortTableRows(
    (income.byBusiness ?? []).filter((row) => !businessKw || row.label.toLowerCase().includes(businessKw)),
    businessSort,
    revenueGetters,
  );
  const productKw = productKeyword.trim().toLowerCase();
  const productRows = sortTableRows(
    income.byProduct.filter((row) => !productKw || row.label.toLowerCase().includes(productKw)),
    productSort,
    revenueGetters,
  );
  const setRevenueSort =
    (setter: (update: (prev: SortState<RevenueSortKey> | null) => SortState<RevenueSortKey>) => void) =>
    (key: RevenueSortKey) =>
      setter((prev) => nextSort(prev, key, key === 'name' ? 'asc' : 'desc'));

  const lastYearMonth = String(Number(income.month.slice(0, 4)) - 1).padStart(4, '0') + income.month.slice(4);
  const products = income.byProduct.map((row, index) => ({
    label: row.label,
    value: Math.max(0, row.total),
    color: COLORS[index % COLORS.length],
  }));
  const productSum = income.byProduct.reduce((sum, row) => sum + row.total, 0);
  const adjustmentSum = income.otherAdjustments.reduce((sum, row) => sum + row.value, 0);
  const actualPlusPromotion =
    income.actualTotal === null || income.promotionTotal === null
      ? null
      : Math.round((income.actualTotal + income.promotionTotal) * 100) / 100;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs leading-relaxed text-emerald-900 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200">
        <p role="note" className="max-w-3xl">
          <strong>财务确认口径：</strong>营业收入来自 BI「财务类 / 营业收入」月度报表（小计）。不等同于个人业绩的新签 +
          续费合同额，也不等同于到账现金流；三者在各自位置展示。
        </p>
        <div className="flex items-center gap-2">
          <label htmlFor="operating-income-month" className="font-medium">
            财务月份
          </label>
          <select
            id="operating-income-month"
            aria-label="选择财务月份"
            value={income.month}
            onChange={(event) => setMonth(event.target.value)}
            className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {income.months.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="营业收入（财务确认）"
          value={wan(income.total)}
          tone="emerald"
          hint={
            income.month +
            ' · BI 营业收入小计' +
            (income.fetchedAt ? ' · ' + income.fetchedAt.slice(0, 10) + ' 入库' : '')
          }
        />
        <KpiCard
          label="实际营收总额"
          value={income.actualTotal === null ? '—' : wan(income.actualTotal)}
          tone="sky"
          hint="BI 实收资金扣除实收历史冲销后的营收"
        />
        <KpiCard
          label="优惠营收总额"
          value={income.promotionTotal === null ? '—' : wan(income.promotionTotal)}
          tone="violet"
          hint="BI 优惠资金扣除优惠历史冲销后的营收"
        />
        <KpiCard
          label="营业收入同比增长"
          value={signedPct(income.yoy?.growth ?? null)}
          tone={income.yoy?.growth == null ? 'slate' : income.yoy.growth >= 0 ? 'emerald' : 'red'}
          hint={
            income.yoy
              ? income.yoy.growth === null
                ? income.yoy.month + ' 同比基期为 0，不计算增长率'
                : '去年同月 ' + income.yoy.month + '：' + yuanExact(income.yoy.value)
              : lastYearMonth + ' 尚未同步，增长率暂不展示'
          }
        />
      </div>

      {!income.yoy && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
          同比基期缺失：需要财务营业收入报表的 {lastYearMonth}{' '}
          数据。当前只显示已入库的财务月份，不用合同额或其他系统数字代替基期。
        </p>
      )}

      {income.byCampus?.length || income.byBusiness?.length ? (
        <div className="grid gap-5 xl:grid-cols-2">
          {income.byCampus && income.byCampus.length > 0 && (
            <Card>
              <CardBody>
                <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">实际营收按校区拆分</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  来自 BI 财务营业收入校区明细；只看财务确认的实际营收，不用教师扣费或合同业绩替代校区归属。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={campusKeyword}
                    onChange={(event) => setCampusKeyword(event.target.value)}
                    placeholder="搜校区"
                    aria-label="筛选校区营收"
                    className="min-w-[160px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    筛出 {campusRows.length} / {income.byCampus.length} 行 · 点表头排序
                  </span>
                  {campusKeyword && (
                    <button
                      type="button"
                      onClick={() => setCampusKeyword('')}
                      className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                    >
                      清空搜索
                    </button>
                  )}
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table data-testid="revenue-campus-table" className="w-full min-w-[420px] text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      <tr>
                        <SortHeader
                          label="校区"
                          sortKey="name"
                          sort={campusSort}
                          onSort={setRevenueSort(setCampusSort)}
                          className="px-2 py-2"
                        />
                        <SortHeader
                          label="实际营收"
                          sortKey="actual"
                          sort={campusSort}
                          onSort={setRevenueSort(setCampusSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="优惠营收"
                          sortKey="promotion"
                          sort={campusSort}
                          onSort={setRevenueSort(setCampusSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="营业收入小计"
                          sortKey="total"
                          sort={campusSort}
                          onSort={setRevenueSort(setCampusSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="占小计"
                          sortKey="share"
                          sort={campusSort}
                          onSort={setRevenueSort(setCampusSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {campusRows.map((row) => (
                        <tr key={row.key}>
                          <td className="px-2 py-2.5 font-medium text-slate-700 dark:text-slate-200">{row.label}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{amountOrUnknown(row.actual)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{amountOrUnknown(row.promotion)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{yuanExact(row.total)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            {row.share === null ? '—' : pct(row.share)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardBody>
            </Card>
          )}
          {income.byBusiness && income.byBusiness.length > 0 && (
            <Card>
              <CardBody>
                <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                  实际营收按个性化 / 班课拆分
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  个性化 = 1对1 + 1对多；班课 = 小班；其他单列。与右侧调整项相加并对齐财务实际营收总额。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={businessKeyword}
                    onChange={(event) => setBusinessKeyword(event.target.value)}
                    placeholder="搜业务类型"
                    aria-label="筛选业务类型营收"
                    className="min-w-[160px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    筛出 {businessRows.length} / {income.byBusiness.length} 行 · 点表头排序
                  </span>
                  {businessKeyword && (
                    <button
                      type="button"
                      onClick={() => setBusinessKeyword('')}
                      className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                    >
                      清空搜索
                    </button>
                  )}
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table data-testid="revenue-business-table" className="w-full min-w-[420px] text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      <tr>
                        <SortHeader
                          label="业务类型"
                          sortKey="name"
                          sort={businessSort}
                          onSort={setRevenueSort(setBusinessSort)}
                          className="px-2 py-2"
                        />
                        <SortHeader
                          label="实际营收"
                          sortKey="actual"
                          sort={businessSort}
                          onSort={setRevenueSort(setBusinessSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="优惠营收"
                          sortKey="promotion"
                          sort={businessSort}
                          onSort={setRevenueSort(setBusinessSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="营业收入小计"
                          sortKey="total"
                          sort={businessSort}
                          onSort={setRevenueSort(setBusinessSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="占小计"
                          sortKey="share"
                          sort={businessSort}
                          onSort={setRevenueSort(setBusinessSort)}
                          align="right"
                          className="px-2 py-2 text-right"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {businessRows.map((row) => (
                        <tr key={row.key}>
                          <td className="px-2 py-2.5 font-medium text-slate-700 dark:text-slate-200">{row.label}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{amountOrUnknown(row.actual)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{amountOrUnknown(row.promotion)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{yuanExact(row.total)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            {row.share === null ? '—' : pct(row.share)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {(income.actualAdjustments ?? []).some((row) => Math.abs(row.value) > 0.004) && (
                  <p role="note" className="mt-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                    对账调整（未摊入业务类型）：
                    {(income.actualAdjustments ?? [])
                      .filter((row) => Math.abs(row.value) > 0.004)
                      .map((row) => row.label + ' ' + yuanExact(row.value))
                      .join('；')}
                    。差额保留在调整项，不用比例分摊。
                  </p>
                )}
              </CardBody>
            </Card>
          )}
        </div>
      ) : null}

      {income.daily && <DailyFinanceCard daily={income.daily} />}
      {income.cashflow && <MonthlyCashflowCard cashflow={income.cashflow} month={income.month} />}

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">营业收入产品构成</h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              四项产品小计占营业收入的比例；划归收入、调整项在右侧对账中单列
            </p>
            <div className="mt-3">
              <Donut
                data={products}
                centerValue={wan(income.total)}
                centerLabel="财务营业收入"
                formatValue={(value) => wan(value)}
              />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">收入口径对账</h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              先看实际 + 优惠是否等于营业收入，再看产品 + 调整是否等于总账
            </p>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-600 dark:text-slate-300">实际营收总额 + 优惠营收总额</dt>
                <dd className="tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                  {actualPlusPromotion === null
                    ? '组成待同步'
                    : yuanExact(income.actualTotal!) +
                      ' + ' +
                      yuanExact(income.promotionTotal!) +
                      ' = ' +
                      yuanExact(actualPlusPromotion)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-600 dark:text-slate-300">营业收入小计（BI）</dt>
                <dd className="tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                  {yuanExact(income.total)}
                </dd>
              </div>
              <div className="border-t border-slate-100 pt-3 dark:border-slate-800" />
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-600 dark:text-slate-300">产品小计</dt>
                <dd className="tabular-nums text-slate-700 dark:text-slate-200">{yuanExact(productSum)}</dd>
              </div>
              {income.otherAdjustments.map((row) => (
                <div key={row.key} className="flex items-baseline justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">{row.label}</dt>
                  <dd className="tabular-nums text-slate-700 dark:text-slate-200">{yuanExact(row.value)}</dd>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <dt className="font-medium text-slate-700 dark:text-slate-200">产品 + 调整</dt>
                <dd className="tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {yuanExact(productSum + adjustmentSum)}
                </dd>
              </div>
            </dl>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardBody>
          <h3 className="mb-3 text-base font-semibold text-slate-800 dark:text-slate-100">
            财务营业收入明细 · {income.month}
          </h3>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={productKeyword}
              onChange={(event) => setProductKeyword(event.target.value)}
              placeholder="搜产品"
              aria-label="筛选财务营业收入明细"
              className="min-w-[160px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            />
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              筛出 {productRows.length} / {income.byProduct.length} 行 · 点表头排序（调整项单列，不参与筛选）
            </span>
            {productKeyword && (
              <button
                type="button"
                onClick={() => setProductKeyword('')}
                className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
              >
                清空搜索
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                <tr>
                  <SortHeader
                    label="产品"
                    sortKey="name"
                    sort={productSort}
                    onSort={setRevenueSort(setProductSort)}
                    className="px-2 py-2"
                  />
                  <SortHeader
                    label="营业收入小计"
                    sortKey="total"
                    sort={productSort}
                    onSort={setRevenueSort(setProductSort)}
                    align="right"
                    className="px-2 py-2 text-right"
                  />
                  <SortHeader
                    label="实际营收总额"
                    sortKey="actual"
                    sort={productSort}
                    onSort={setRevenueSort(setProductSort)}
                    align="right"
                    className="px-2 py-2 text-right"
                  />
                  <SortHeader
                    label="优惠营收总额"
                    sortKey="promotion"
                    sort={productSort}
                    onSort={setRevenueSort(setProductSort)}
                    align="right"
                    className="px-2 py-2 text-right"
                  />
                  <SortHeader
                    label="占营业收入"
                    sortKey="share"
                    sort={productSort}
                    onSort={setRevenueSort(setProductSort)}
                    align="right"
                    className="px-2 py-2 text-right"
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {productRows.map((row) => (
                  <tr key={row.key}>
                    <td className="px-2 py-2.5 font-medium text-slate-700 dark:text-slate-200">{row.label}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{yuanExact(row.total)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {amountOrUnknown(row.actual)}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {amountOrUnknown(row.promotion)}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                      {row.share === null ? '—' : pct(row.share)}
                    </td>
                  </tr>
                ))}
                {productRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-2 py-6 text-center text-slate-500">
                      没有符合筛选条件的收入项目
                    </td>
                  </tr>
                )}
                {income.otherAdjustments.map((row) => (
                  <tr key={row.key} className="bg-slate-50/60 dark:bg-slate-800/30">
                    <td className="px-2 py-2.5 text-slate-600 dark:text-slate-300">{row.label}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{yuanExact(row.value)}</td>
                    <td className="px-2 py-2.5 text-right text-slate-500">—</td>
                    <td className="px-2 py-2.5 text-right text-slate-500">—</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                      {income.total === 0 ? '—' : pct((row.value / income.total) * 100)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 font-semibold dark:border-slate-700">
                <tr>
                  <td className="px-2 py-2.5">营业收入合计</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{yuanExact(income.total)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{amountOrUnknown(income.actualTotal)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{amountOrUnknown(income.promotionTotal)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{income.total === 0 ? '—' : '100.0%'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            口径说明：实际营收总额 = 各项实收资金扣除实收历史冲销；优惠营收总额 =
            各项优惠资金扣除优惠历史冲销；营业收入小计 = 实际营收总额 +
            优惠营收总额。部分产品未提供的组成显示「—」，不用 0 填补。
          </p>
        </CardBody>
      </Card>

      <TeacherIncomeBoard key={income.month} month={income.month} />
    </div>
  );
}
