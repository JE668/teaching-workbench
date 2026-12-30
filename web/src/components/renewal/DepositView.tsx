import { useMemo, useState } from 'react';
import { BadgeCheck, Check, Copy, Download, Filter, Ticket, TicketCheck, Users, Wallet } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import BarList, { type BarListRow } from './BarList';
import { CaliberStrip, BoardFoot } from './CaliberStrip';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { cn } from '../../lib/utils';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import { startOfLocalDay } from '../../lib/localDate';
import { type DepositCouponRow, type DepositOverview } from '../../lib/renewal';

/** 定金是几百到千元级，直接用「¥元」展示；money() 的「万」单位在小数下不直观。 */
function yuan(value: number): string {
  return '¥' + Math.round(value).toLocaleString('zh-CN');
}

interface Props {
  overview: DepositOverview;
  /** 数据新鲜度，由看板按报表 uploadedAt 计算传入；缺省 unknown */
  freshness?: KpiFreshness;
}

const PAY_BADGE: Record<string, { variant: 'success' | 'warning' | 'neutral'; label: string }> = {
  已支付: { variant: 'success', label: '已支付' },
  未支付: { variant: 'warning', label: '未支付' },
  已取消: { variant: 'neutral', label: '已取消' },
};

const USE_BADGE: Record<string, { variant: 'info' | 'brand' | 'neutral'; label: string }> = {
  已使用: { variant: 'info', label: '已使用' },
  正常: { variant: 'brand', label: '待使用' },
};

function payBadge(status: string | null) {
  const cfg = (status && PAY_BADGE[status]) || { variant: 'neutral' as const, label: status || '未知' };
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}

function useBadge(status: string | null) {
  const cfg = (status && USE_BADGE[status]) || { variant: 'neutral' as const, label: status || '未知' };
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}

function DetailRow({ row, onGradeClick }: { row: DepositCouponRow; onGradeClick: (grade: string) => void }) {
  return (
    <tr className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{row.employee || '—'}</td>
      <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">{row.createdAt || '—'}</td>
      <td className="px-4 py-2.5 text-right tabular-nums font-medium text-slate-700 dark:text-slate-200">
        ¥{row.amount.toLocaleString()}
      </td>
      <td
        className="px-4 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400"
        title={row.createdAt ? '建券至今 ' + couponAgeDays(row.createdAt) + ' 天' : undefined}
      >
        {row.createdAt ? couponAgeDays(row.createdAt) + ' 天' : '—'}
      </td>
      <td className="px-4 py-2.5">{payBadge(row.payStatus)}</td>
      <td className="px-4 py-2.5">{useBadge(row.useStatus)}</td>
      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
        {row.studentName || <span className="text-slate-500 dark:text-slate-400">未关联</span>}
      </td>
      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.grade || '—'}</td>
      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
        {row.intendedGrade ? (
          <button
            type="button"
            onClick={() => onGradeClick(row.intendedGrade as string)}
            title={'只看意向 ' + row.intendedGrade + ' 的券'}
            className="rounded px-1.5 py-0.5 text-xs text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10"
          >
            {row.intendedGrade}
          </button>
        ) : (
          '—'
        )}
      </td>
      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.contractNo || '—'}</td>
      <td
        className="max-w-[160px] truncate px-4 py-2.5 text-slate-500 dark:text-slate-400"
        title={row.remark || undefined}
      >
        {row.remark || '—'}
      </td>
    </tr>
  );
}

/** 建券到今天的自然日差；日期解析失败按 0 天，不阻塞整行渲染 */
function couponAgeDays(createdAt: string): number {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return 0;
  return Math.max(0, Math.round((startOfLocalDay() - created) / 86400000));
}

/**
 * 定金券视图 — 定金漏斗 / 回款机会。
 * 数据来自 BOSS「优惠方案 → 定金券」：点「同步数据」时按建券窗口（统计月前两个月）整批替换，
 * 本地 Excel 导入的旧券会被同一次同步覆盖，所以这里看到的始终是 BOSS 的最新状态。
 * 口径：支付状态（已支付/未支付/已取消）与使用状态（已使用/待使用）互不重叠；
 * 「未支付待收」= 回款跟进对象，「未使用待转化」= 券面值转化机会。
 */
export default function DepositView({ overview, freshness }: Props) {
  // 明细最多几百张，本页过滤即可：回款跟进时最常问的是「谁还没付款」「某员工发了哪些券」，
  // 每次都去翻全表等于没有筛选。关键字同时匹配学生姓名 / ID / 合同号。
  const [payFilter, setPayFilter] = useState('全部');
  const [useFilter, setUseFilter] = useState('全部');
  const [employeeFilter, setEmployeeFilter] = useState('全部');
  // 一个批次几百张券，整表进 DOM 会拖慢滚动：分页只切显示层
  const [pageSize, setPageSize] = useState(100);
  const [page, setPage] = useState(1);
  const [gradeFilter, setGradeFilter] = useState('全部');
  const [keyword, setKeyword] = useState('');
  const employees = useMemo(
    () => [...new Set(overview.rows.map((row) => row.employee).filter((name): name is string => !!name))].sort(),
    [overview.rows],
  );
  const payOptions = useMemo(
    () => [...new Set(overview.rows.map((row) => row.payStatus).filter((status): status is string => !!status))],
    [overview.rows],
  );
  const useOptions = useMemo(
    () => [...new Set(overview.rows.map((row) => row.useStatus).filter((status): status is string => !!status))],
    [overview.rows],
  );
  const gradeOptions = useMemo(
    () => [...new Set(overview.rows.map((row) => row.intendedGrade || '未填写'))],
    [overview.rows],
  );
  const filteredRows = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return overview.rows.filter((row) => {
      if (payFilter !== '全部' && row.payStatus !== payFilter) return false;
      if (useFilter !== '全部' && row.useStatus !== useFilter) return false;
      if (employeeFilter !== '全部' && row.employee !== employeeFilter) return false;
      // 建券时没选意向年级的券归到「未填写」，和后端 byIntendedGrade 的分组同名
      if (gradeFilter !== '全部' && (row.intendedGrade || '未填写') !== gradeFilter) return false;
      if (!q) return true;
      return [row.studentName, row.studentId, row.contractNo].some((value) => (value ?? '').toLowerCase().includes(q));
    });
  }, [employeeFilter, gradeFilter, keyword, overview.rows, payFilter, useFilter]);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pageIndex = Math.min(page, pageCount);
  const pageRows = filteredRows.slice((pageIndex - 1) * pageSize, pageIndex * pageSize);
  const filtering =
    payFilter !== '全部' ||
    useFilter !== '全部' ||
    employeeFilter !== '全部' ||
    gradeFilter !== '全部' ||
    keyword.trim() !== '';
  const [copied, setCopied] = useState(false);

  // 回款跟进是在筛选之后发生的：学管筛出「未支付 + 自己发的券」就要直接发给对应人核对，
  // 所以导出/复制跟当前筛选走，而不是整批券。
  const exportColumns: CsvColumn<DepositCouponRow>[] = [
    { label: '建券员工', value: (row) => row.employee },
    { label: '建券时间', value: (row) => row.createdAt },
    { label: '金额', value: (row) => row.amount },
    { label: '支付状态', value: (row) => row.payStatus },
    { label: '使用状态', value: (row) => row.useStatus },
    { label: '关联学生', value: (row) => row.studentName },
    { label: '学生ID', value: (row) => row.studentId },
    { label: '年级', value: (row) => row.grade },
    { label: '意向年级', value: (row) => row.intendedGrade },
    { label: '合同编号', value: (row) => row.contractNo },
    { label: '使用/退款时间', value: (row) => row.useRefundAt },
    { label: '备注', value: (row) => row.remark },
  ];

  function exportFiltered() {
    if (filteredRows.length === 0) return;
    downloadCsv('定金券-筛选结果-' + filteredRows.length + '张.csv', exportColumns, filteredRows);
  }

  async function copyFiltered() {
    if (filteredRows.length === 0) return;
    const text = [
      exportColumns.map((column) => column.label).join('\t'),
      ...filteredRows.map((row) => exportColumns.map((column) => String(column.value(row) ?? '')).join('\t')),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      exportFiltered();
    }
  }

  if (overview.totalCoupons === 0) {
    return (
      <Card className="h-full">
        <CardHeader title="定金券" description="定金漏斗 · 回款机会" icon={<Ticket className="h-5 w-5" />} />
        <CardBody className="p-4">
          <EmptyState
            icon={<Ticket className="h-7 w-7" />}
            title="本批次没有定金券数据"
            description="BOSS 在「统计月前两个月」这个建券窗口里没有券，或者还没有点过「同步数据」。同步后这里会按 BOSS 实时值整批刷新。"
          />
        </CardBody>
      </Card>
    );
  }

  const ratio = (n: number) => (overview.totalAmount > 0 ? (n / overview.totalAmount) * 100 : 0);
  const payRate = overview.totalCoupons > 0 ? (overview.paid.count / overview.totalCoupons) * 100 : null;
  const useRate = overview.totalCoupons > 0 ? (overview.used.count / overview.totalCoupons) * 100 : null;

  const kpis = [
    <KpiCard
      key="total"
      label="券面值总额"
      value={yuan(overview.totalAmount)}
      tone="brand"
      freshness={freshness}
      icon={<Wallet className="h-4 w-4" />}
      hint={'共 ' + overview.totalCoupons + ' 张 · 已关联学生 ' + overview.linkedStudents + ' 人'}
    />,
    <KpiCard
      key="paid"
      label="已支付"
      value={yuan(overview.paid.amount)}
      tone="emerald"
      freshness={freshness}
      icon={<BadgeCheck className="h-4 w-4" />}
      progress={ratio(overview.paid.amount)}
      hint={overview.paid.count + ' 张 · 占总面值 ' + Math.round(ratio(overview.paid.amount)) + '%'}
      onClick={() => setPayFilter(payFilter === '已支付' ? '全部' : '已支付')}
      pressed={payFilter === '已支付'}
    />,
    <KpiCard
      key="unpaid"
      label="未支付待收"
      value={yuan(overview.unpaid.amount)}
      tone="amber"
      freshness={freshness}
      icon={<Wallet className="h-4 w-4" />}
      progress={ratio(overview.unpaid.amount)}
      progressTone="warning"
      hint={overview.unpaid.count + ' 张未收款 · 回款跟进对象'}
      onClick={() => setPayFilter(payFilter === '未支付' ? '全部' : '未支付')}
      pressed={payFilter === '未支付'}
    />,
    <KpiCard
      key="unused"
      label="未使用待转化"
      value={yuan(overview.unused.amount)}
      tone="violet"
      freshness={freshness}
      icon={<TicketCheck className="h-4 w-4" />}
      hint={overview.unused.count + ' 张未使用 · 已使用 ' + overview.used.count + ' 张'}
    />,
    <KpiCard
      key="useRate"
      label="券使用率"
      value={useRate === null ? '—' : Math.round(useRate) + '%'}
      tone="sky"
      freshness={freshness}
      icon={<TicketCheck className="h-4 w-4" />}
      progress={useRate ?? 0}
      progressTone="neutral"
      hint={
        overview.used.count +
        ' / ' +
        overview.totalCoupons +
        ' 张已核销 · 支付率 ' +
        (payRate === null ? '—' : Math.round(payRate) + '%')
      }
    />,
  ];

  const gradeRows = overview.byIntendedGrade.map((item) => ({
    label: item.grade,
    value: yuan(item.amount),
    rawValue: item.amount,
    ratio: 0,
    hint: item.count + ' 张券',
  }));

  // 年级分布只看金额回答不了「这个年级收进来多少、还剩多少没付」，
  // 所以补一张年级 × 状态的交叉表：行是意向年级，列是张数、面额、已支付、待收、已核销。
  const gradeMatrix = (() => {
    const map = new Map<
      string,
      { grade: string; count: number; amount: number; paid: number; unpaid: number; used: number }
    >();
    for (const row of overview.rows) {
      const grade = row.intendedGrade || '未填写';
      const item = map.get(grade) ?? { grade, count: 0, amount: 0, paid: 0, unpaid: 0, used: 0 };
      item.count += 1;
      item.amount += row.amount;
      if (row.payStatus === '已支付') item.paid += row.amount;
      if (row.payStatus === '未支付') item.unpaid += row.amount;
      if (row.useStatus === '已使用') item.used += 1;
      map.set(grade, item);
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount);
  })();

  // 建券员工：谁发出去了券、谁收回了钱。券是学管发出去的，所以这张榜比「年级分布」更能推动回款。
  const byEmployee = new Map<string, { count: number; amount: number; paid: number; unpaid: number; used: number }>();
  for (const row of overview.rows) {
    const key = row.employee || '未记录';
    const item = byEmployee.get(key) ?? { count: 0, amount: 0, paid: 0, unpaid: 0, used: 0 };
    item.count += 1;
    item.amount += row.amount;
    if (row.payStatus === '已支付') item.paid += row.amount;
    if (row.payStatus === '未支付') item.unpaid += row.amount;
    if (row.useStatus === '已使用') item.used += 1;
    byEmployee.set(key, item);
  }
  const employeeTotals = [...byEmployee.entries()].sort((a, b) => b[1].amount - a[1].amount);
  const maxEmployeeAmount = employeeTotals.reduce((max, [, item]) => Math.max(max, item.amount), 0);
  const employeeRows: BarListRow[] = employeeTotals.map(([name, item]) => ({
    label: name,
    value: yuan(item.amount),
    rawValue: item.amount,
    ratio: maxEmployeeAmount > 0 ? (item.amount / maxEmployeeAmount) * 100 : 0,
    hint:
      item.count +
      ' 张 · 已支付 ' +
      yuan(item.paid) +
      ' · 待收 ' +
      yuan(item.unpaid) +
      ' · 已使用 ' +
      item.used +
      ' 张',
  }));

  // 未支付券最怕「券发出去没人催」：按建券员工 × 券龄摊开，谁手上压着多少、最久压了多久一眼看到。
  // 券龄用和分析页同一个 couponAgeDays（建券日到今天的整天数），分档边界取 7 / 30 / 60 天。
  const unpaidMatrix = (() => {
    const buckets = ['0–7 天', '8–30 天', '31–60 天', '60 天以上'];
    const map = new Map<
      string,
      { employee: string; count: number; amount: number; buckets: number[]; oldest: number }
    >();
    for (const row of overview.rows) {
      if (row.payStatus !== '未支付') continue;
      const key = row.employee || '未记录';
      const item = map.get(key) ?? { employee: key, count: 0, amount: 0, buckets: [0, 0, 0, 0], oldest: 0 };
      const age = row.createdAt ? couponAgeDays(row.createdAt) : 0;
      item.count += 1;
      item.amount += row.amount;
      item.buckets[age <= 7 ? 0 : age <= 30 ? 1 : age <= 60 ? 2 : 3] += 1;
      item.oldest = Math.max(item.oldest, age);
      map.set(key, item);
    }
    return { buckets, rows: [...map.values()].sort((a, b) => b.amount - a.amount) };
  })();
  const unpaidTotal = unpaidMatrix.rows.reduce(
    (sum, item) => ({
      count: sum.count + item.count,
      amount: sum.amount + item.amount,
      buckets: sum.buckets.map((value, index) => value + item.buckets[index]),
    }),
    { count: 0, amount: 0, buckets: [0, 0, 0, 0] },
  );

  return (
    <div className="space-y-6">
      <CaliberStrip
        items={[
          { label: '一张券', value: '一名学生的一张定金券', note: '同一学生可能有多张，张数不等于人数' },
          { label: '券面值', value: '建券时填写的定金金额', note: '已支付 / 未支付按券的支付状态切' },
          { label: '已使用', value: '已核销成续费合同', note: '使用率 = 已使用张数 ÷ 总张数' },
          { label: '回款口径', value: '未支付 = 待收金额', note: '已取消不计入待收，单独列示' },
        ]}
        note="数据来自 BOSS「优惠方案 → 定金券」，随「同步数据」刷新（建券窗口＝统计月前两个月）。券是预付锁客工具：支付率看钱有没有进来，使用率看券有没有变成续费；两个率分母都是张数，不是金额。"
      />

      <div
        className={cn(
          'grid grid-cols-2 gap-4',
          kpis.length >= 5 ? 'lg:grid-cols-5' : kpis.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3',
        )}
      >
        {kpis}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="建券员工"
            description="谁发的券、谁收回了钱；按券面值排序"
            icon={<Users className="h-5 w-5" />}
          />
          <CardBody className="p-4">
            <BarList
              rows={employeeRows}
              barColor="bg-brand-500"
              onSelect={(name) => {
                // 点榜行把下方明细筛到这个人的券；「未记录」不是真实员工，不参与筛选
                if (name === '未记录') return;
                setEmployeeFilter(employeeFilter === name ? '全部' : name);
              }}
            />
            <BoardFoot>「已支付」按券的支付状态统计，和续费合同的收款不是同一笔，不能相加。</BoardFoot>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="意向使用年级分布"
            description="按券面值汇总；「未填写」是建券时没选意向年级的券"
            icon={<Ticket className="h-5 w-5" />}
          />
          <CardBody className="p-4">
            <BarList
              rows={gradeRows}
              barColor="bg-brand-500"
              onSelect={(grade) => setGradeFilter(gradeFilter === grade ? '全部' : grade)}
            />
            <div className="mt-3 overflow-x-auto border-t border-slate-100 pt-3 dark:border-slate-800">
              <table className="w-full text-left text-xs" data-testid="grade-matrix">
                <thead className="text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-200 dark:border-slate-700/60">
                    <th className="py-2 font-medium">意向年级</th>
                    <th className="py-2 text-right font-medium">张数</th>
                    <th className="py-2 text-right font-medium">面额</th>
                    <th className="py-2 text-right font-medium">已支付</th>
                    <th className="py-2 text-right font-medium">待收</th>
                    <th className="py-2 text-right font-medium">已核销</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {gradeMatrix.map((item) => (
                    <tr key={item.grade}>
                      <td className="py-2 font-medium text-slate-700 dark:text-slate-200">
                        <button
                          type="button"
                          onClick={() => setGradeFilter(gradeFilter === item.grade ? '全部' : item.grade)}
                          aria-label={'筛出' + item.grade}
                          aria-pressed={gradeFilter === item.grade}
                          title={'只看意向 ' + item.grade + ' 的券'}
                          className={cn(
                            'rounded px-1 py-0.5 text-xs font-medium underline-offset-2 hover:underline',
                            gradeFilter === item.grade
                              ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                              : '',
                          )}
                        >
                          {item.grade}
                        </button>
                      </td>
                      <td className="py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">{item.count}</td>
                      <td className="py-2 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                        {yuan(item.amount)}
                      </td>
                      <td className="py-2 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {yuan(item.paid)}
                      </td>
                      <td className="py-2 text-right tabular-nums text-amber-600 dark:text-amber-400">
                        {item.unpaid > 0 ? yuan(item.unpaid) : '—'}
                      </td>
                      <td className="py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {item.used} 张
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="text-slate-600 dark:text-slate-300">
                  <tr className="border-t border-slate-200 dark:border-slate-700/60" data-testid="grade-matrix-total">
                    <td className="py-2 font-medium">合计</td>
                    <td className="py-2 text-right tabular-nums">
                      {gradeMatrix.reduce((sum, item) => sum + item.count, 0)}
                    </td>
                    <td className="py-2 text-right tabular-nums font-semibold">
                      {yuan(gradeMatrix.reduce((sum, item) => sum + item.amount, 0))}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {yuan(gradeMatrix.reduce((sum, item) => sum + item.paid, 0))}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {gradeMatrix.reduce((sum, item) => sum + item.unpaid, 0) > 0
                        ? yuan(gradeMatrix.reduce((sum, item) => sum + item.unpaid, 0))
                        : '—'}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {gradeMatrix.reduce((sum, item) => sum + item.used, 0)} 张
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="未支付定金券 · 按建券员工和券龄"
          description="只算支付状态「未支付」的券；点员工名把明细筛到这个人的待收券"
          icon={<Wallet className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          {unpaidMatrix.rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">没有未支付的定金券，待收为零</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs" data-testid="unpaid-age-matrix">
                <thead className="text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-200 dark:border-slate-700/60">
                    <th className="py-2 pr-3 font-medium">建券员工</th>
                    <th className="py-2 pr-3 text-right font-medium">未支付</th>
                    <th className="py-2 pr-3 text-right font-medium">待收金额</th>
                    {unpaidMatrix.buckets.map((bucket) => (
                      <th key={bucket} className="py-2 pr-3 text-right font-medium">
                        {bucket}
                      </th>
                    ))}
                    <th className="py-2 text-right font-medium" title="这张券建了多久还没付">
                      最久
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {unpaidMatrix.rows.map((item) => (
                    <tr key={item.employee} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                      <td className="py-2 pr-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (employeeFilter === item.employee && payFilter === '未支付') {
                              setEmployeeFilter('全部');
                              setPayFilter('全部');
                            } else {
                              setEmployeeFilter(item.employee === '未记录' ? '全部' : item.employee);
                              setPayFilter('未支付');
                            }
                          }}
                          aria-label={'只看 ' + item.employee + ' 的未支付券'}
                          className="rounded px-1 py-0.5 font-medium text-slate-700 hover:bg-brand-50 hover:text-brand-700 dark:text-slate-200 dark:hover:bg-brand-500/10"
                        >
                          {item.employee}
                        </button>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {item.count}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums font-medium text-amber-600 dark:text-amber-400">
                        {yuan(item.amount)}
                      </td>
                      {item.buckets.map((value, index) => (
                        <td
                          key={index}
                          className={cn(
                            'py-2 pr-3 text-right tabular-nums',
                            index === 3 && value > 0
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : 'text-slate-500 dark:text-slate-400',
                          )}
                        >
                          {value > 0 ? value : '—'}
                        </td>
                      ))}
                      <td className="py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {item.oldest > 0 ? item.oldest + ' 天' : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr
                    className="border-t border-slate-200 dark:border-slate-700/60"
                    data-testid="unpaid-age-matrix-total"
                  >
                    <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">合计</td>
                    <td className="py-2 pr-3 text-right tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                      {unpaidTotal.count}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                      {yuan(unpaidTotal.amount)}
                    </td>
                    {unpaidTotal.buckets.map((value, index) => (
                      <td
                        key={index}
                        className="py-2 pr-3 text-right tabular-nums font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {value > 0 ? value : '—'}
                      </td>
                    ))}
                    <td className="py-2 text-right text-slate-500 dark:text-slate-400">—</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <BoardFoot>
            券龄越久越该催：60 天以上还没付的券基本只剩退款或重新沟通两条路。待收金额按券面值汇总，不等于合同应收。
          </BoardFoot>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="定金券明细"
          description={'共 ' + overview.rows.length + ' 张 · 按建券时间倒序'}
          icon={<Ticket className="h-5 w-5" />}
        />
        <CardBody className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              <Filter className="h-3.5 w-3.5" aria-hidden />
              筛选
            </span>
            <select
              aria-label="按支付状态筛选"
              value={payFilter}
              onChange={(event) => setPayFilter(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <option value="全部">支付状态：全部</option>
              {payOptions.map((status) => (
                <option key={status} value={status}>
                  支付状态：{status}
                </option>
              ))}
            </select>
            <select
              aria-label="按使用状态筛选"
              value={useFilter}
              onChange={(event) => setUseFilter(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <option value="全部">使用状态：全部</option>
              {useOptions.map((status) => (
                <option key={status} value={status}>
                  使用状态：{status}
                </option>
              ))}
            </select>
            <select
              aria-label="按意向年级筛选"
              value={gradeFilter}
              onChange={(event) => setGradeFilter(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <option value="全部">意向年级：全部</option>
              {gradeOptions.map((grade) => (
                <option key={grade} value={grade}>
                  意向年级：{grade}
                </option>
              ))}
            </select>
            <select
              aria-label="按建券员工筛选"
              value={employeeFilter}
              onChange={(event) => setEmployeeFilter(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <option value="全部">建券员工：全部</option>
              {employees.map((name) => (
                <option key={name} value={name}>
                  建券员工：{name}
                </option>
              ))}
            </select>
            <input
              aria-label="搜索学生或合同号"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="学生姓名 / 学生ID / 合同号"
              className="min-w-[10rem] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            />
            <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400" role="status">
              {filtering
                ? '筛出 ' + filteredRows.length + ' / 共 ' + overview.rows.length + ' 张'
                : '共 ' + overview.rows.length + ' 张'}
              {pageCount > 1 ? ' · 第 ' + pageIndex + ' / ' + pageCount + ' 页' : ''}
            </span>
            {filtering && (
              <button
                type="button"
                onClick={() => {
                  setPayFilter('全部');
                  setUseFilter('全部');
                  setEmployeeFilter('全部');
                  setGradeFilter('全部');
                  setKeyword('');
                }}
                className="text-xs text-brand-600 hover:underline dark:text-brand-400"
              >
                清空筛选
              </button>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={exportFiltered}
                disabled={filteredRows.length === 0}
                title="导出当前筛选结果（不是整批券）"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出 {filteredRows.length} 张
              </button>
              <button
                type="button"
                onClick={() => void copyFiltered()}
                disabled={filteredRows.length === 0}
                title="复制成表格，可直接粘进企业微信/Excel"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? '已复制' : '复制清单'}
              </button>
            </div>
          </div>
          <div className="max-h-[560px] overflow-auto">
            <table data-testid="deposit-detail-table" className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/95 dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th className="px-4 py-3 font-medium">建券员工</th>
                  <th className="px-4 py-3 font-medium">建券时间</th>
                  <th className="px-4 py-3 text-right font-medium">金额</th>
                  <th className="px-4 py-3 text-right font-medium" title="建券到今天的天数：久了还没用掉的券最该催">
                    券龄
                  </th>
                  <th className="px-4 py-3 font-medium">支付状态</th>
                  <th className="px-4 py-3 font-medium">使用状态</th>
                  <th className="px-4 py-3 font-medium">关联学生</th>
                  <th className="px-4 py-3 font-medium">年级</th>
                  <th className="px-4 py-3 font-medium">意向年级</th>
                  <th className="px-4 py-3 font-medium">合同编号</th>
                  <th className="px-4 py-3 font-medium">备注</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pageRows.map((row) => (
                  <DetailRow
                    key={row.id}
                    row={row}
                    onGradeClick={(grade) => setGradeFilter(gradeFilter === grade ? '全部' : grade)}
                  />
                ))}
                {filteredRows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                      当前筛选条件下没有券，换一个状态或清空筛选。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <label className="flex items-center gap-1">
              每页
              <select
                aria-label="券明细每页条数"
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
                className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                {[50, 100, 200].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              张
            </label>
            <button
              type="button"
              onClick={() => setPage(Math.max(1, pageIndex - 1))}
              disabled={pageIndex <= 1}
              className="h-7 rounded-md border border-slate-200 px-2 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              上一页
            </button>
            <button
              type="button"
              onClick={() => setPage(Math.min(pageCount, pageIndex + 1))}
              disabled={pageIndex >= pageCount}
              className="h-7 rounded-md border border-slate-200 px-2 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              下一页
            </button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
