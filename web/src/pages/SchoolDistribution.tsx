import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { School, Upload, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/Button';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import ViewLoading from '../components/ui/ViewLoading';
import { StackedColumns, Donut } from '../components/renewal/bi/BiCharts';
import { cn } from '../lib/utils';
import {
  fetchSchoolDistribution,
  uploadSchoolRoster,
  clearSchoolRoster,
  formatAmount,
  formatPercent,
  formatNumber,
  type SchoolDistribution as SchoolDistributionData,
  type SchoolRow,
  type Segment,
  type ProductFilter,
} from '../lib/schoolDistribution';

const BRAND = '#6366f1';
const EMERALD = '#10b981';
const AMBER = '#f59e0b';
const SKY = '#0ea5e9';
const ROSE = '#f43f5e';

const PRODUCT_FILTERS: Array<{ value: ProductFilter; label: string }> = [
  { value: 'all', label: '全部学生' },
  { value: 'personalized', label: '个性化学生' },
  { value: 'class', label: '班课学生' },
  { value: 'both', label: '个性化+班课' },
];

type SortKey = 'students' | 'penetration' | 'netAmount' | 'school';

function compareRows(a: SchoolRow, b: SchoolRow, key: SortKey): number {
  if (key === 'school') return a.school.localeCompare(b.school, 'zh-CN');
  const av = a[key] ?? -1;
  const bv = b[key] ?? -1;
  return av - bv;
}

function StatCard({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white/70 p-4 shadow-soft dark:border-slate-700/60 dark:bg-slate-900/50">
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums', tone ?? 'text-slate-900 dark:text-white')}>{value}</p>
      {hint && <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

/** 帕累托：按学校排名的累计学生占比曲线（前 N 名占全部在读学生的比例） */
function ParetoChart({ points, total }: { points: SchoolDistributionData['pareto']; total: number }) {
  if (points.length === 0 || total <= 0) return <p className="py-8 text-center text-sm text-slate-500">暂无学校数据</p>;
  const width = 640;
  const height = 180;
  const left = 38;
  const right = 14;
  const top = 12;
  const bottom = 26;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const x = (i: number) => left + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => top + plotH - Math.min(1, Math.max(0, v)) * plotH;
  const path = points
    .map((p, i) => (i === 0 ? 'M ' : 'L ') + x(i).toFixed(1) + ' ' + y(p.cumulativeShare).toFixed(1))
    .join(' ');
  return (
    <svg
      viewBox={'0 0 ' + width + ' ' + height}
      width="100%"
      height={height}
      role="img"
      aria-label="学校头部集中度帕累托曲线"
    >
      {[0, 0.5, 1].map((ratio) => (
        <g key={ratio}>
          <line
            x1={left}
            y1={y(ratio)}
            x2={width - right}
            y2={y(ratio)}
            className="stroke-slate-100 dark:stroke-slate-800"
            strokeDasharray={ratio === 0 ? undefined : '3 4'}
          />
          <text
            x={left - 6}
            y={y(ratio) + 3}
            textAnchor="end"
            className="fill-slate-400 dark:fill-slate-500"
            style={{ fontSize: 10 }}
          >
            {Math.round(ratio * 100) + '%'}
          </text>
        </g>
      ))}
      <path d={path} fill="none" stroke={BRAND} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (
        <circle key={p.school} cx={x(i)} cy={y(p.cumulativeShare)} r={2.5} fill={BRAND} stroke="white" strokeWidth={1}>
          <title>{p.school + ' · 累计 ' + p.cumulative + ' 人 · ' + formatPercent(p.cumulativeShare)}</title>
        </circle>
      ))}
      {[...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])].map((i) => (
        <text
          key={i}
          x={x(i)}
          y={height - 8}
          textAnchor="middle"
          className="fill-slate-400 dark:fill-slate-500"
          style={{ fontSize: 10 }}
        >
          {'第 ' + (i + 1) + ' 名'}
        </text>
      ))}
    </svg>
  );
}

export default function SchoolDistribution() {
  const { user } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<SchoolDistributionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [segment, setSegment] = useState<'全部' | Segment>('全部');
  const [product, setProduct] = useState<ProductFilter>('all');
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('students');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const isAdmin = user?.role === 'admin';

  const load = useCallback(
    (filter: ProductFilter = product) => {
      setLoading(true);
      setError(null);
      fetchSchoolDistribution(null, filter)
        .then((res) => setData(res))
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : '在读学校分布读取失败'))
        .finally(() => setLoading(false));
    },
    [product],
  );

  useEffect(() => {
    load();
  }, [load, reload]);

  const rows = useMemo(() => {
    if (!data) return [];
    let list = data.schools;
    if (segment !== '全部') list = list.filter((row) => row.segment[segment] > 0);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((row) => row.school.toLowerCase().includes(q));
    return [...list].sort((a, b) => (sortDir === 'desc' ? -1 : 1) * compareRows(a, b, sortKey));
  }, [data, segment, query, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((dir) => (dir === 'desc' ? 'asc' : 'desc'));
      return;
    }
    setSortKey(key);
    setSortDir(key === 'school' ? 'asc' : 'desc');
  };

  const sortMark = (key: SortKey) => (sortKey === key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '');

  const onPickFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      toast.error('仅支持 .xlsx 格式');
      return;
    }
    setUploading(true);
    try {
      const res = await uploadSchoolRoster(file);
      toast.success('已导入 ' + res.schools + ' 所学校的在校生人数');
      load();
    } catch (cause: unknown) {
      toast.error(cause instanceof Error ? cause.message : '导入失败');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onClear = async () => {
    if (!window.confirm('确定清空已上传的在校生人数吗？渗透率会回到未计算状态。')) return;
    try {
      await clearSchoolRoster();
      toast.success('已清空在校生人数');
      load();
    } catch (cause: unknown) {
      toast.error(cause instanceof Error ? cause.message : '清空失败');
    }
  };

  if (loading && !data) return <ViewLoading label="在读学校分布" />;
  if (error && !data) {
    return (
      <div className="mx-auto max-w-[1500px] space-y-4 p-4 sm:p-6">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
          {error}
          <Button variant="outline" size="sm" className="ml-3" onClick={() => setReload((n) => n + 1)}>
            重试
          </Button>
        </div>
      </div>
    );
  }
  if (!data) return null;

  if (data.schools.length === 0) {
    return (
      <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight heading-gradient">在读学校分布</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            BI 在册学生 + 学管 + BOSS 业绩，按学生 ID 匹配学校信息
          </p>
        </div>
        <Card>
          <CardBody className="p-6">
            <EmptyState
              icon={<School className="h-8 w-8" />}
              title="还没有在读学生数据"
              description="到「数据与口径 → 数据同步」登录并同步 BI 数据后，这里会自动出现在读学生分布。"
            />
          </CardBody>
        </Card>
      </div>
    );
  }

  const totals = data.totals;
  const topSchools = data.schools.slice(0, 15);
  const maxTop = Math.max(1, ...topSchools.map((s) => s.students));
  const gradeItems = data.byGrade.map((g) => ({
    label: g.grade,
    segments: [{ label: '在读', value: g.students, color: BRAND }],
  }));
  const gradeTop = data.byGrade.map((g) => (g.rate != null ? formatPercent(g.rate) : null));
  const productData = data.byProduct.map((p, i) => ({
    label: p.product,
    value: p.students,
    color: [BRAND, EMERALD, AMBER, SKY, ROSE][i % 5],
  }));
  const productTotal = productData.reduce((s, p) => s + p.value, 0);

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight heading-gradient">在读学校分布</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {data.month ? data.month + ' 批次' : '最新批次'}
            {data.snapshotDate ? ' · 快照 ' + data.snapshotDate : ''}
            {totals.status
              ? ' · 在读 ' +
                formatNumber(totals.status.active) +
                ' / 停课 ' +
                formatNumber(totals.status.paused) +
                ' / 待开课 ' +
                formatNumber(totals.status.pending)
              : ''}
            {data.source.miniClass ? ' · 含 BOSS 小班在读' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReload((n) => n + 1)}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            刷新
          </Button>
          {isAdmin && (
            <Button
              variant="gradient"
              size="sm"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              icon={<Upload className="h-3.5 w-3.5" />}
            >
              {uploading ? '导入中…' : '上传在校生人数 Excel'}
            </Button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(event) => void onPickFile(event.target.files?.[0])}
            aria-label="选择在校生人数 Excel"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按产品筛选">
        {PRODUCT_FILTERS.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={product === item.value}
            onClick={() => setProduct(item.value)}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
              product === item.value
                ? 'border-brand-500 bg-brand-500 text-white shadow-soft'
                : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <StatCard
          label="在读学生"
          value={formatNumber(totals.students)}
          hint={'在册 ' + formatNumber(totals.enrolled) + ' 人 · 去重学生 ID'}
        />
        <StatCard
          label="覆盖学校"
          value={formatNumber(totals.schools)}
          hint={'学管 ' + formatNumber(totals.managers) + ' 人'}
        />
        <StatCard
          label="峰值年级"
          value={totals.peakGrade ? totals.peakGrade.grade : '—'}
          hint={totals.peakGrade ? formatNumber(totals.peakGrade.students) + ' 人' : undefined}
        />
        <StatCard label="头部集中度" value={formatPercent(totals.topShare)} hint="前 10% 学校在读占比" />
        <StatCard
          label="最大单校"
          value={totals.largest ? totals.largest.school : '—'}
          hint={totals.largest ? formatNumber(totals.largest.students) + ' 人' : undefined}
        />
        <StatCard
          label="渗透率"
          value={totals.penetration != null ? formatPercent(totals.penetration, 2) : '—'}
          hint={
            totals.rosterTotal != null ? '在读 / 在校生 ' + formatNumber(totals.rosterTotal) : '上传在校生 Excel 后计算'
          }
          tone={totals.penetration != null ? 'text-emerald-600 dark:text-emerald-400' : undefined}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="年级分布" description="按在读学生统计，柱顶为对应年级的渗透率" />
          <CardBody>
            <StackedColumns items={gradeItems} topLabels={gradeTop} formatValue={formatNumber} unit="人" />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="学段结构" description="小学 / 初中 / 高中，附在校生分母与渗透率" />
          <CardBody className="space-y-3">
            {data.bySegment.map((seg) => (
              <div
                key={seg.segment}
                className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/60 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/40"
              >
                <div>
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{seg.segment}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    在读 {formatNumber(seg.students)} 人
                    {seg.roster != null ? ' · 在校生 ' + formatNumber(seg.roster) : ''}
                  </p>
                </div>
                <p className="text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                  {formatPercent(seg.rate)}
                </p>
              </div>
            ))}
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader
            title="在读产品结构"
            description="BI 在册学生（个性化）+ BOSS 小班名单，按学生 ID 去重（在读学生）"
          />
          <CardBody>
            <Donut
              data={productData}
              centerValue={formatNumber(productTotal)}
              centerLabel="在读学生"
              formatValue={formatNumber}
            />
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              同一学生同时有 1 对 1 与 1 对多时计入「两者都有」；同时在个性化与 BOSS 小班在读的计入「个性化+班课」
            </p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="学校规模分层" description="按每校在读学生人数分层" />
          <CardBody>
            {data.byTier.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">暂无分层数据</p>
            ) : (
              <ul className="space-y-3">
                {data.byTier.map((tier) => {
                  const max = Math.max(1, ...data.byTier.map((t) => t.schools));
                  return (
                    <li key={tier.tier}>
                      <div className="mb-1 flex items-baseline justify-between text-sm">
                        <span className="font-medium text-slate-700 dark:text-slate-200">{tier.tier}</span>
                        <span className="tabular-nums text-slate-500 dark:text-slate-400">
                          {tier.schools} 所学校 · {formatNumber(tier.students)} 人
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-brand-500"
                          style={{ width: (tier.schools / max) * 100 + '%' }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title="头部集中度" description="按在读学生从高到低排序，前 10% 学校占全部在读学生的比例" />
          <CardBody>
            <ParetoChart points={data.pareto} total={totals.students} />
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              头部 {Math.max(1, Math.round(totals.schools * 0.1))} 所学校占 {formatPercent(totals.topShare)}，在读 ≤9
              人的长尾学校 {formatNumber(totals.longTail)} 所
            </p>
          </CardBody>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="TOP 15 学校" description="按在读学生人数" />
          <CardBody>
            <ol className="space-y-2">
              {topSchools.map((s, i) => (
                <li key={s.school} className="flex items-center gap-2 text-sm">
                  <span className="w-5 shrink-0 text-right text-xs tabular-nums text-slate-400">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200" title={s.school}>
                    {s.school}
                  </span>
                  <span className="w-10 shrink-0 text-right text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                    {formatNumber(s.students)}
                  </span>
                  <span className="w-20 shrink-0">
                    <span className="block h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <span
                        className="block h-full rounded-full bg-brand-500"
                        style={{ width: (s.students / maxTop) * 100 + '%' }}
                      />
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="学校明细"
          description={
            '共 ' +
            formatNumber(data.schools.length) +
            ' 所学校，BOSS 业绩按学生姓名匹配 ' +
            formatNumber(data.boss.matched) +
            ' / ' +
            formatNumber(data.boss.total) +
            ' 名学生'
          }
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={segment}
                onChange={(event) => setSegment(event.target.value as '全部' | Segment)}
                aria-label="按学段筛选"
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="全部">全部学段</option>
                <option value="小学">小学</option>
                <option value="初中">初中</option>
                <option value="高中">高中</option>
              </select>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索学校名"
                aria-label="搜索学校名"
                className="w-44 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
            </div>
          }
        />
        <CardBody>
          {rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">没有匹配的学校</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    <th className="py-2 pr-2">
                      <button type="button" className="hover:text-brand-600" onClick={() => toggleSort('school')}>
                        学校{sortMark('school')}
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right">
                      <button type="button" className="hover:text-brand-600" onClick={() => toggleSort('students')}>
                        在读{sortMark('students')}
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right">在校生</th>
                    <th className="px-2 py-2 text-right">
                      <button type="button" className="hover:text-brand-600" onClick={() => toggleSort('penetration')}>
                        渗透率{sortMark('penetration')}
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right">学管</th>
                    <th className="px-2 py-2 text-right">新签</th>
                    <th className="px-2 py-2 text-right">续费</th>
                    <th className="px-2 py-2 text-right">退费</th>
                    <th className="px-2 py-2 text-right">
                      <button type="button" className="hover:text-brand-600" onClick={() => toggleSort('netAmount')}>
                        净额{sortMark('netAmount')}
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right">占比</th>
                    <th className="pl-2 py-2 text-right">规模分层</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.school}
                      className="border-b border-slate-100 transition-colors hover:bg-brand-50/40 dark:border-slate-800 dark:hover:bg-slate-800/40"
                    >
                      <td
                        className="max-w-[260px] truncate py-2 pr-2 font-medium text-slate-700 dark:text-slate-200"
                        title={row.school}
                      >
                        {row.school}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                        {formatNumber(row.students)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {row.roster != null ? formatNumber(row.roster) : '—'}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-700 dark:text-slate-200">
                        {formatPercent(row.penetration, 2)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {row.managers}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatAmount(row.newAmount)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-brand-600 dark:text-brand-300">
                        {formatAmount(row.renewAmount)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-rose-600 dark:text-rose-400">
                        {formatAmount(row.refundAmount)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                        {formatAmount(row.netAmount)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {formatPercent(row.share)}
                      </td>
                      <td className="pl-2 py-2 text-right text-xs text-slate-500 dark:text-slate-400">{row.tier}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="在校生分母"
          description="渗透率分母只来自管理员上传的在校生人数 Excel，其余指标全部来自 BI / BOSS"
          action={
            isAdmin ? (
              <div className="flex items-center gap-2">
                {data.roster.importedAt && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void onClear()}
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                  >
                    清空
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  icon={<Upload className="h-3.5 w-3.5" />}
                >
                  重新上传
                </Button>
              </div>
            ) : undefined
          }
        />
        <CardBody className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
          {data.roster.importedAt ? (
            <p>
              已导入 {formatNumber(data.roster.schools)} 所学校 · {data.roster.file || '在校生人数 Excel'} ·{' '}
              {data.roster.importedAt.slice(0, 19).replace('T', ' ')}
            </p>
          ) : (
            <p>尚未上传在校生人数 Excel，渗透率暂不计算。上传后按「学校 × 年级」匹配分母，只统计有在读学生的年级。</p>
          )}
          {data.roster.missingSchools.length > 0 && (
            <p className="text-amber-700 dark:text-amber-300">
              有 {data.roster.missingSchools.length} 所学校在 Excel 里没有匹配到，例如：
              {data.roster.missingSchools.slice(0, 5).join('、')}
              {data.roster.missingSchools.length > 5 ? ' 等' : ''}
            </p>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            口径：在读学生 = BI 在册学生明细（个性化，状态「在读」）与 BOSS 小班在读名单（上课中/新签/在读）按学生 ID
            合并去重； 产品结构 = BI 科目状态月快照 + BOSS 小班名单；业绩 = BOSS 个人业绩按姓名匹配，匹配率{' '}
            {formatNumber(data.boss.matched)} / {formatNumber(data.boss.total)}；头部集中度 = 前 10%
            学校占比；规模分层按每校在读人数。
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
