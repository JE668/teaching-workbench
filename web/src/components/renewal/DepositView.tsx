import { BadgeCheck, Ticket, TicketCheck, Users, Wallet } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import BarList, { type BarListRow } from './BarList';
import { CaliberStrip, BoardFoot } from './CaliberStrip';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { cn } from '../../lib/utils';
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

function DetailRow({ row }: { row: DepositCouponRow }) {
  return (
    <tr className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{row.employee || '—'}</td>
      <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">{row.createdAt || '—'}</td>
      <td className="px-4 py-2.5 text-right tabular-nums font-medium text-slate-700 dark:text-slate-200">¥{row.amount.toLocaleString()}</td>
      <td className="px-4 py-2.5">{payBadge(row.payStatus)}</td>
      <td className="px-4 py-2.5">{useBadge(row.useStatus)}</td>
      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">{row.studentName || <span className="text-slate-400 dark:text-slate-500">未关联</span>}</td>
      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.grade || '—'}</td>
      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.intendedGrade || '—'}</td>
      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.contractNo || '—'}</td>
      <td className="max-w-[160px] truncate px-4 py-2.5 text-slate-500 dark:text-slate-400" title={row.remark || undefined}>{row.remark || '—'}</td>
    </tr>
  );
}

/**
 * 定金券视图 — 定金漏斗 / 回款机会。
 * 数据来自工作簿「定金券」sheet（上传时整表解析入库）。
 * 口径：支付状态（已支付/未支付/已取消）与使用状态（已使用/待使用）互不重叠；
 * 「未支付待收」= 回款跟进对象，「未使用待转化」= 券面值转化机会。
 */
export default function DepositView({ overview, freshness }: Props) {
  if (overview.totalCoupons === 0) {
    return (
      <Card className="h-full">
        <CardHeader title="定金券" description="定金漏斗 · 回款机会" icon={<Ticket className="h-5 w-5" />} />
        <CardBody className="p-4">
          <EmptyState
            icon={<Ticket className="h-7 w-7" />}
            title="本批次没有定金券数据"
            description="工作簿缺少「定金券」sheet 或表中没有有效券记录。"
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
      hint={overview.used.count + ' / ' + overview.totalCoupons + ' 张已核销 · 支付率 ' + (payRate === null ? '—' : Math.round(payRate) + '%')}
    />,
  ];

  const gradeRows = overview.byIntendedGrade.map(item => ({
    label: item.grade,
    value: yuan(item.amount),
    rawValue: item.amount,
    ratio: 0,
    hint: item.count + ' 张券',
  }));

  // 建券员工：谁发出去了券、谁收回了钱。券是学管发出去的，所以这张榜比「年级分布」更能推动回款。
  const byEmployee = new Map<string, { count: number; amount: number; paid: number; used: number }>();
  for (const row of overview.rows) {
    const key = row.employee || '未记录';
    const item = byEmployee.get(key) ?? { count: 0, amount: 0, paid: 0, used: 0 };
    item.count += 1;
    item.amount += row.amount;
    if (row.payStatus === '已支付') item.paid += row.amount;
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
    hint: item.count + ' 张 · 已支付 ' + yuan(item.paid) + ' · 已使用 ' + item.used + ' 张',
  }));


  return (
    <div className="space-y-6">
      <CaliberStrip
        items={[
          { label: '一张券', value: '一名学生的一张定金券', note: '同一学生可能有多张，张数不等于人数' },
          { label: '券面值', value: '建券时填写的定金金额', note: '已支付 / 未支付按券的支付状态切' },
          { label: '已使用', value: '已核销成续费合同', note: '使用率 = 已使用张数 ÷ 总张数' },
          { label: '回款口径', value: '未支付 = 待收金额', note: '已取消不计入待收，单独列示' },
        ]}
        note="券是预付锁客工具：支付率看钱有没有进来，使用率看券有没有变成续费。两个率分母都是张数，不是金额。"
      />

      <div className={cn('grid grid-cols-2 gap-4', kpis.length >= 5 ? 'lg:grid-cols-5' : kpis.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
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
            <BarList rows={employeeRows} barColor="bg-brand-500" />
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
            <BarList rows={gradeRows} barColor="bg-brand-500" />
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="定金券明细"
          description={'共 ' + overview.rows.length + ' 张 · 按建券时间倒序'}
          icon={<Ticket className="h-5 w-5" />}
        />
        <CardBody className="p-0">
          <div className="max-h-[560px] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/95 dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th className="px-4 py-3 font-medium">建券员工</th>
                  <th className="px-4 py-3 font-medium">建券时间</th>
                  <th className="px-4 py-3 text-right font-medium">金额</th>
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
                {overview.rows.map(row => <DetailRow key={row.id} row={row} />)}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
