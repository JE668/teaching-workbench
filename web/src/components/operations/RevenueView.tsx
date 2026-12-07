import type React from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import { money, pct } from '../../lib/renewal';
import { ColumnAxis, Donut, StackedColumns, BiStat } from '../renewal/bi/BiCharts';
import type { OpsRevenue, OpsRevenueBucket } from '../../lib/operations';

/**
 * 营业收入视图。
 *
 * 口径：合同确认金额 = 新签 + 续费 − 退费（Boss 实时业绩快照）。
 * 和「现金流」看板的收款口径不是一回事，页面里明写，别让人拿两个数互相打脸。
 */

/** 卡片头：CardHeader 只认 title/description 属性，children 会被丢掉，这里自己写一个能放右侧小字的版本 */
function Head({ title, description, right }: { title: string; description?: string; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-6">
      <div>
        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
        {description ? <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</p> : null}
      </div>
      {right}
    </div>
  );
}

const SKY = '#0ea5e9';
const PURPLE = '#8b5cf6';
const GREEN = '#16a34a';
const AMBER = '#f59e0b';
const GRAY = '#94a3b8';
const RED = '#ef4444';

function wan(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return (value / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' 万';
}

/** 小额条目（几百块、退费冲负）用「万」会印成 −0 万，改回元 */
function tiny(value: number): string {
  if (Math.abs(value) < 10000) return value.toLocaleString('zh-CN', { maximumFractionDigits: 0 }) + ' 元';
  return wan(value);
}

/** 金额条形榜：学管 / 产品 / 年级共用 */
function AmountBars({ rows, color, maxItems = 8 }: { rows: OpsRevenueBucket[]; color: string; maxItems?: number }) {
  const shown = rows.slice(0, maxItems);
  const max = Math.max(1, ...shown.map(row => Math.abs(row.amount)));
  return (
    <ul className="space-y-2.5">
      {shown.map(row => (
        <li key={row.label}>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="truncate text-slate-600 dark:text-slate-300">{row.label}</span>
            <span className={'shrink-0 tabular-nums font-medium ' + (row.amount < 0 ? 'text-red-600' : 'text-slate-700 dark:text-slate-200')}>
              {wan(row.amount)}
              <span className="ml-1 text-[10px] font-normal text-slate-400">{row.contracts} 份</span>
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className="h-full rounded-full" style={{ width: (Math.abs(row.amount) / max) * 100 + '%', backgroundColor: row.amount < 0 ? RED : color }} />
          </div>
        </li>
      ))}
      {shown.length === 0 && <li className="py-4 text-center text-sm text-slate-400">暂无数据</li>}
    </ul>
  );
}

export default function RevenueView({ data }: { data: OpsRevenue }) {
  const productData = data.byProduct.slice(0, 4).map((item, index) => ({
    label: item.label,
    value: Math.max(item.amount, 0),
    color: [SKY, PURPLE, GREEN, GRAY][index % 4],
  }));
  const grades = data.byGrade.slice(0, 10);
  const gradeItems = grades.map(item => ({
    label: item.label,
    segments: [{ label: item.label, value: Math.max(item.amount, 0), color: PURPLE }],
  }));
  const netRate = data.total > 0 ? data.newAmount / data.total * 100 : null;
  const others = data.byPerson.filter(row => !row.isManager).slice(0, 9);
  const topContracts = data.topStudents.slice(0, 10);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="营业收入" value={wan(data.total)}
          hint={'合同 ' + data.contracts + ' 份 · 覆盖 ' + data.students + ' 名学生'} tone="amber" />
        <KpiCard label="单均合同额" value={wan(data.avgOrder)}
          hint={'续费 ' + wan(data.renewAmount) + ' · 新签 ' + wan(data.newAmount)} tone="sky" />
        <KpiCard label="退费金额" value={wan(Math.abs(data.refundAmount))}
          hint={'退费率 ' + pct(data.refundRate) + '（占新签+续费）'} tone={Math.abs(data.refundAmount) > 0 ? 'red' : 'slate'} />
        <KpiCard label="新签占比" value={pct(netRate)}
          hint={data.source === 'live' ? '实时业绩快照' + (data.syncedAt ? ' · ' + data.syncedAt.slice(5, 16) : '') : 'Excel 个人业绩表（非实时）'} tone="violet" />
      </div>

      <Card>
        <Head
          title="收入构成"
          description="新签 + 续费 − 退费 = 营业收入（合同确认口径，不是收款）"
          right={<p className="text-[11px] text-slate-400 dark:text-slate-500">现金流看板数的是到账，这里数的是合同额，两者本来就会差</p>}
        />
        <CardBody>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <BiStat label="新签合同额" value={wan(data.newAmount)} hint={pct(netRate) + ' 的营业收入'} tone="sky" />
            <BiStat label="续费合同额" value={wan(data.renewAmount)} hint="续费合同（含预存转化）" tone="emerald" />
            <BiStat label="退费" value={wan(Math.abs(data.refundAmount))} hint={'退费率 ' + pct(data.refundRate)} tone="amber" />
            <BiStat label="营业收入" value={wan(data.total)} hint="新签 + 续费 − 退费" tone="amber" />
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <Head title="产品结构" description="按合同金额，被退费冲成负数的产品在右侧标「含退费」" />
          <CardBody>
            <Donut data={productData} centerValue={wan(data.total)} centerLabel="营业收入" />
            {data.byProduct.some(item => item.amount < 0) && (
              <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
                {data.byProduct.filter(item => item.amount < 0).map(item => (
                  <li key={item.label} className="flex justify-between">
                    <span>{item.label}（含退费）</span>
                    <span className="tabular-nums text-red-500">{wan(item.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <Head title="年级贡献" description={'合同金额前 ' + grades.length + ' 个年级'} />
          <CardBody>
            <StackedColumns items={gradeItems} height={190} formatValue={value => wan(value)} unit="元" />
            <ColumnAxis labels={grades.map(item => item.label)} />
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <Head title="学管收入榜" description="只算学管签的合同；其他签单人在下方单列" />
          <CardBody>
            <AmountBars rows={data.byManager} color={SKY} />
            {others.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                <p className="mb-2 text-[11px] text-slate-400 dark:text-slate-500">其他签单人 {others.length} 位（非学管，含学习中心与班课签单）</p>
                <ul className="space-y-1.5">
                  {others.map(row => (
                    <li key={row.person} className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="truncate text-slate-600 dark:text-slate-300">{row.person}</span>
                      <span className={'shrink-0 tabular-nums ' + (row.amount < 0 ? 'text-red-600' : 'text-slate-500 dark:text-slate-400')}>
                        {tiny(row.amount)}<span className="ml-1 text-[10px] text-slate-400">{row.contracts} 份</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <Head title="TOP 收入合同" description={'单份合同金额最高的 ' + topContracts.length + ' 份，同一学生多笔会分别列出'} />
          <CardBody className="px-0 pb-2 pt-0">
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {topContracts.map(row => (
                <li key={row.student + row.grade + row.amount} className="flex items-center gap-3 px-5 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-700 dark:text-slate-200">{row.student}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">{row.grade} · {row.product} · {row.manager}</p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">{wan(row.amount)}</span>
                </li>
              ))}
              {topContracts.length === 0 && (
                <li className="px-5 py-6 text-center text-sm text-slate-400">这份批次没有业绩明细</li>
              )}
            </ul>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
