import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowRight, BadgeDollarSign, CalendarClock, CheckCircle2, CircleSlash, Users } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../ui/Card';
import KpiCard from '../KpiCard';
import { api } from '../../../api/client';
import { cn } from '../../../lib/utils';
import { count, money, SUBJECT_COLOR_META, type RateStudentRow, type SubjectRenewalRow } from '../../../lib/renewal';
import {
  CompareBars,
  ColumnAxis,
  Donut,
  Gauge,
  Heatmap,
  StackedColumns,
  BiStat,
  type HeatCell,
  type HeatRowTotal,
  type StackItem,
} from './BiCharts';

export type BiViewKey = 'funnel' | 'subject' | 'manager';

interface BiBucket { key: string; base: number; renewed: number; rate: number | null }

export interface BiOverview {
  funnel: {
    base: number; renewed: number; rate: number | null; classLast1: number; classLast2: number;
    byManager: BiBucket[]; byGrade: BiBucket[];
  };
  deposit: {
    coupons: number; amount: number; paidCount: number; paidAmount: number; usedCount: number; usedAmount: number;
    linkedStudents: number; matchedStudents: number; matchedRenewed: number; matchedRate: number | null;
    nonDepositBase: number; nonDepositRenewed: number; nonDepositRate: number | null;
    byEmployee: { employee: string; coupons: number; amount: number; paid: number; used: number }[];
    byIntendedGrade: { grade: string; coupons: number; amount: number }[];
  };
  subject: {
    courses: number; students: number; purple: number; green: number; none: number; unknown: number;
    purpleStudents: number; greenStudents: number;
    depositCourses: number; depositRenewed: number; depositRate: number | null;
    otherCourses: number; otherRenewed: number; otherRate: number | null;
    bySubject: { subject: string; courses: number; purple: number; green: number; none: number }[];
    byGrade: { grade: string; courses: number; purple: number; green: number; none: number }[];
  };
  cashflow: {
    total: number; task: number; completion: number | null; contracts: number; renewedStudents: number;
    tutored: number; perStudent: number | null; avgOrder: number | null;
    byProduct: { product: string; amount: number }[];
    byManager: { manager: string; cashflow: number; task: number; completion: number | null; contracts: number; renewed: number; perStudent: number | null }[];
  };
  heatmap: {
    subject: BiHeatMatrix;
    student: BiHeatMatrix;
    note: string;
  };
}

interface BiHeatMatrix {
  rows: string[];
  cols: string[];
  cells: HeatCell[];
  rowTotals: HeatRowTotal[];
}

const PAGE_SIZE = 20;
const PURPLE = '#8b5cf6';
const GREEN = '#16a34a';
const GRAY = '#cbd5e1';
const SKY = '#0ea5e9';

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'renewed', label: '已续' },
  { key: 'pending', label: '未续' },
  { key: 'active', label: '近1月有课消·未续' },
] as const;
type FilterKey = typeof FILTERS[number]['key'];

function pctOrDash(value: number | null) { return value === null ? '—' : value.toFixed(1) + '%'; }

/** 热力图某一列的合计率，用来写「课时越多越难续」这类结论句 */
function heatColumn(matrix: { cells: HeatCell[] }, col: string) {
  let base = 0;
  let renewed = 0;
  for (const cell of matrix.cells) {
    if (cell.col !== col) continue;
    base += cell.base;
    renewed += cell.renewed;
  }
  return { base, renewed, rate: base > 0 ? (renewed / base) * 100 : null };
}

/** 两个课时段的差距够不够写结论：不到 8 个百分点就不硬编因果 */
function heatVerdict(
  low: { base: number; rate: number | null },
  high: { base: number; rate: number | null },
  metricLabel: string,
) {
  if (low.rate === null || high.rate === null) return '课时段数据不足，暂不下结论。';
  const gap = low.rate - high.rate;
  const head = '剩余 0-24 小时的' + metricLabel + ' ' + low.rate.toFixed(0) + '%（' + low.base + '），40 小时以上 '
    + high.rate.toFixed(0) + '%（' + high.base + '）。';
  if (Math.abs(gap) < 8) return head + '两段差距不到 8 个百分点，课时厚度对这个口径没有区分力，先看年级和科目。';
  if (gap > 0) return head + '课时囤得越多越难续，课时厚的那批要先谈。';
  return head + '课时多的反而更容易续，续费决策和课时压力关系不大。';
}

/** 年级按学段顺序排，字母序会把「初一」排到「三年级」前面。数据里没有的年级给 99 排最后。 */
const GRADE_RANK: Record<string, number> = {
  三年级: 1, 四年级: 2, 五年级: 3, 六年级: 4,
  初一: 5, 初二: 6, 初三: 7,
  高一: 8, 高二: 9, 高三: 10,
};
function gradeRank(grade: string) { return GRADE_RANK[grade] ?? 99; }

/** 漏斗带：四段共用一条时间轴，预存是续生 / 续科之前的那一步。 */
function PipelineStrip({ data }: { data: BiOverview }) {
  const { deposit, funnel, subject, cashflow } = data;
  const stages = [
    {
      key: 'deposit', tag: '01', label: '预存',
      value: money(deposit.paidAmount), unit: deposit.paidCount + ' 张已支付',
      sub: '建券 ' + deposit.coupons + ' 张 · 覆盖 ' + deposit.matchedStudents + ' 名学生',
      tone: 'text-sky-600 dark:text-sky-400', bar: 'bg-sky-500', width: 100,
    },
    {
      key: 'funnel', tag: '02', label: '续生',
      value: pctOrDash(funnel.rate), unit: funnel.renewed + ' / ' + funnel.base + ' 人',
      sub: '上 1 月有课消 ' + funnel.classLast1 + ' 人 · 未续 ' + (funnel.base - funnel.renewed) + ' 人',
      tone: 'text-violet-600 dark:text-violet-400', bar: 'bg-violet-500', width: funnel.rate ?? 0,
    },
    {
      key: 'subject', tag: '03', label: '续科',
      value: subject.courses > 0 ? pctOrDash((subject.purple / subject.courses) * 100) : '—', unit: subject.purple + ' / ' + subject.courses + ' 科次',
      sub: '紫 ' + subject.purpleStudents + ' 人 · 绿 ' + subject.greenStudents + ' 人',
      tone: 'text-emerald-600 dark:text-emerald-400', bar: 'bg-emerald-500', width: subject.courses > 0 ? (subject.purple / subject.courses) * 100 : 0,
    },
    {
      key: 'cash', tag: '04', label: '现金流',
      value: money(cashflow.total), unit: '达成 ' + pctOrDash(cashflow.completion),
      sub: '目标 ' + money(cashflow.task) + ' · ' + cashflow.contracts + ' 份合同',
      tone: 'text-amber-600 dark:text-amber-400', bar: 'bg-amber-500', width: cashflow.completion ?? 0,
    },
  ];

  return (
    <Card className="overflow-hidden">
      <div className="grid gap-px bg-slate-100 dark:bg-slate-800 sm:grid-cols-2 xl:grid-cols-4">
        {stages.map((stage, index) => (
          <div key={stage.key} className="relative bg-white p-4 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium tracking-wider text-slate-400 dark:text-slate-500">{stage.tag}</span>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{stage.label}</span>
            </div>
            <p className={cn('mt-2 text-2xl font-semibold tabular-nums', stage.tone)}>{stage.value}</p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{stage.unit}</p>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div className={cn('h-full rounded-full', stage.bar)} style={{ width: Math.min(100, stage.width) + '%' }} />
            </div>
            <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">{stage.sub}</p>
            {index < stages.length - 1 && (
              <ArrowRight className="absolute -right-2 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-slate-300 dark:text-slate-600 xl:block" />
            )}
          </div>
        ))}
      </div>
      <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
        预存 → 续生：已支付券覆盖的 {deposit.matchedStudents} 名学生里 {deposit.matchedRenewed} 人本月续费（{pctOrDash(deposit.matchedRate)}）；
        其余 {deposit.nonDepositBase} 人续费 {deposit.nonDepositRenewed} 人（{pctOrDash(deposit.nonDepositRate)}）。
      </div>
    </Card>
  );
}

function PanelTitle({ title, description, icon }: { title: string; description: string; icon?: React.ReactNode }) {
  return <CardHeader title={title} description={description} icon={icon} className="pb-2" />;
}

/** 续生率：预存与未预存的转化差，是这块板最该被看见的一行。 */
function FunnelPanel({ data, students, loading }: { data: BiOverview; students: RateStudentRow[]; loading: boolean }) {
  const { funnel, deposit } = data;
  const [filter, setFilter] = useState<FilterKey>('all');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    const kw = keyword.trim();
    return students.filter((student) => {
      if (kw && !student.studentName.includes(kw) && !(student.studentId ?? '').includes(kw)) return false;
      if (filter === 'renewed') return student.renewed;
      if (filter === 'pending') return !student.renewed;
      if (filter === 'active') return !student.renewed && student.classLast1 > 0;
      return true;
    });
  }, [students, filter, keyword]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const visible = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  const gradeBuckets = [...funnel.byGrade].sort((a, b) => gradeRank(a.key) - gradeRank(b.key) || b.base - a.base);
  const gradeItems: StackItem[] = gradeBuckets.map(grade => ({
    label: grade.key,
    segments: [
      { label: '已续', value: grade.renewed, color: PURPLE },
      { label: '未续', value: grade.base - grade.renewed, color: GRAY },
    ],
  }));

  const pending = funnel.base - funnel.renewed;
  const lowHours = heatColumn(data.heatmap.student, '0-24 小时');
  const highHours = heatColumn(data.heatmap.student, '40 小时以上');

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="学生基数" value={count(funnel.base)} unit="人" tone="brand" icon={<Users className="h-4 w-4" />} hint="续生率-学生明细去重，不是学生×科目人次" />
        <KpiCard label="本月已续费" value={count(funnel.renewed)} unit="人" tone="emerald" icon={<CheckCircle2 className="h-4 w-4" />} hint="本月是否续费 = 是" />
        <KpiCard label="续生率" value={pctOrDash(funnel.rate)} tone="violet" icon={<Activity className="h-4 w-4" />} hint={count(funnel.renewed) + ' / ' + count(funnel.base)} progress={funnel.rate ?? 0} progressTone="brand" />
        <KpiCard label="未续费" value={count(pending)} unit="人" tone="amber" icon={<CircleSlash className="h-4 w-4" />} hint={'其中近 1 月有课消 ' + students.filter(s => !s.renewed && s.classLast1 > 0).length + ' 人'} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle title="预存 × 续生" description="预存是续生之前的一步：已支付定金券的学生，续生率高出数倍" icon={<BadgeDollarSign className="h-5 w-5 text-sky-500" />} />
          <CardBody className="pt-2">
            <CompareBars rows={[
              { label: '已预存学生', value: deposit.matchedRate, base: deposit.matchedStudents, color: SKY, hint: deposit.matchedRenewed + ' / ' + deposit.matchedStudents + ' 人本月续费' },
              { label: '未预存学生', value: deposit.nonDepositRate, base: deposit.nonDepositBase, color: GRAY, hint: deposit.nonDepositRenewed + ' / ' + deposit.nonDepositBase + ' 人本月续费' },
            ]} />
            <div className="mt-4 grid grid-cols-3 gap-2">
              <BiStat label="已支付定金券" value={count(deposit.paidCount) + ' 张'} hint={money(deposit.paidAmount)} tone="sky" />
              <BiStat label="已核销" value={count(deposit.usedCount) + ' 张'} hint={money(deposit.usedAmount)} tone="emerald" />
              <BiStat label="券覆盖学生" value={count(deposit.matchedStudents) + ' 人'} hint={'全量建券 ' + count(deposit.coupons) + ' 张'} tone="violet" />
            </div>
            <p className="mt-4 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-700 dark:bg-sky-900/20 dark:text-sky-300">
              {deposit.matchedRate !== null && deposit.nonDepositRate !== null
                ? '预存学生的续生率是未预存学生的 ' + (deposit.matchedRate / Math.max(deposit.nonDepositRate, 0.1)).toFixed(1) + ' 倍。预存不是收款动作，是锁定续费意向的第一阶段。'
                : '等待预存与续生率同时有数据后计算转化差。'}
            </p>
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="续费结构" description={'分母与分子同源：学生明细 ' + count(funnel.base) + ' 人'} icon={<Users className="h-5 w-5 text-violet-500" />} />
          <CardBody className="pt-2">
            <Donut
              data={[
                { label: '已续费', value: funnel.renewed, color: PURPLE },
                { label: '未续费', value: pending, color: GRAY },
              ]}
              centerValue={pctOrDash(funnel.rate)}
              centerLabel="续生率"
            />
            <div className="mt-4 grid grid-cols-2 gap-2">
              <BiStat label="上 1 月有课消" value={count(funnel.classLast1)} hint="最该先跟的一批" />
              <BiStat label="上 2 月有课消" value={count(funnel.classLast2)} hint="活跃度基准" />
            </div>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle title="年级分布" description="每根柱 = 该年级学生数，柱内拆已续 / 未续" icon={<CalendarClock className="h-5 w-5 text-slate-400" />} />
          <CardBody className="pt-2">
            <StackedColumns items={gradeItems} topLabels={gradeBuckets.map(grade => count(grade.base))} />
            <ColumnAxis labels={gradeItems.map(item => item.label)} />
            <div className="mt-3 flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: PURPLE }} />已续</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: GRAY }} />未续</span>
            </div>
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="学管续生榜" description="按学生基数排序，率只作参考" />
          <CardBody className="space-y-3 pt-2">
            {funnel.byManager.map((row) => (
              <div key={row.key}>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">{row.key}</span>
                  <span className="tabular-nums text-slate-500 dark:text-slate-400">
                    {row.renewed}/{row.base} · <span className="font-semibold text-slate-700 dark:text-slate-200">{pctOrDash(row.rate)}</span>
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div className="h-full rounded-full" style={{ width: (row.rate ?? 0) + '%', backgroundColor: PURPLE }} />
                </div>
              </div>
            ))}
          </CardBody>
        </Card>
      </div>

      <Card>
        <PanelTitle
          title="年级 × 剩余课时"
          description="格内是续生率 + 学生数，行尾是该年级整体"
          icon={<CalendarClock className="h-5 w-5 text-slate-400" />}
        />
        <CardBody className="pt-2">
          <Heatmap
            rows={data.heatmap.student.rows}
            cols={data.heatmap.student.cols}
            cells={data.heatmap.student.cells}
            rowTotals={data.heatmap.student.rowTotals}
            unit="人"
            caption={data.heatmap.note}
          />
          <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-900/50 dark:text-slate-300">
            {heatVerdict(lowHours, highHours, '学生续生率')}
          </p>
        </CardBody>
      </Card>

      <Card>
        <PanelTitle title="续费名单" description={'共 ' + students.length + ' 人 · 率只是结果，名单才是动作'} />
        <CardBody className="pt-2">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {FILTERS.map(item => (
              <button key={item.key} type="button"
                onClick={() => { setFilter(item.key); setPage(0); }}
                className={cn('rounded-full px-3 py-1 text-xs transition-colors',
                  filter === item.key
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300')}>
                {item.label}
              </button>
            ))}
            <input value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage(0); }}
              placeholder="搜学生 / 学生ID"
              className="ml-auto w-44 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" />
          </div>
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">加载名单…</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[11px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                    <tr className="border-b border-slate-100 dark:border-slate-800">
                      <th className="py-2 pr-3 font-medium">学生</th>
                      <th className="py-2 pr-3 font-medium">学管</th>
                      <th className="py-2 pr-3 font-medium">年级</th>
                      <th className="py-2 pr-3 font-medium">在读天数</th>
                      <th className="py-2 pr-3 font-medium">上 1 月课消</th>
                      <th className="py-2 font-medium">状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((student) => (
                      <tr key={(student.studentId ?? '') + student.sourceRow} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                        <td className="py-2 pr-3">
                          <span className="font-medium text-slate-700 dark:text-slate-200">{student.studentName}</span>
                          <span className="ml-1.5 text-[10px] text-slate-400">{student.studentId}</span>
                        </td>
                        <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{student.managerName}</td>
                        <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{student.grade ?? '—'}</td>
                        <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{count(student.enrollDays)}</td>
                        <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{count(student.classLast1)}</td>
                        <td className="py-2">
                          <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px]',
                            student.renewed ? 'bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400')}>
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: student.renewed ? PURPLE : GRAY }} />
                            {student.renewed ? '已续费' : '未续费'}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {visible.length === 0 && (
                      <tr><td colSpan={6} className="py-8 text-center text-slate-400 dark:text-slate-500">没有符合条件的学生</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
                <span>筛出 {filtered.length} 人 · 第 {current + 1} / {pageCount} 页</span>
                <div className="flex gap-2">
                  <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}
                    className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700">上一页</button>
                  <button type="button" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}
                    className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700">下一页</button>
                </div>
              </div>
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/** 续科率：紫 / 绿不是两个率，是两种「已续」的证据强度。 */
function SubjectPanel({ data, rows, loading }: { data: BiOverview; rows: SubjectRenewalRow[]; loading: boolean }) {
  const { subject, deposit } = data;
  const rate = subject.courses > 0 ? (subject.purple / subject.courses) * 100 : null;

  const bySubject: StackItem[] = subject.bySubject.map(item => ({
    label: item.subject,
    segments: [
      { label: '紫·该科已续', value: item.purple, color: PURPLE },
      { label: '绿·整生已续', value: item.green, color: GREEN },
      { label: '未续', value: item.none, color: GRAY },
    ],
  }));

  const lowHours = heatColumn(data.heatmap.subject, '0-24 小时');
  const highHours = heatColumn(data.heatmap.subject, '40 小时以上');

  const subjectGradeItems: StackItem[] = [...subject.byGrade]
    .sort((a, b) => gradeRank(a.grade) - gradeRank(b.grade) || b.courses - a.courses)
    .map(item => ({
      label: item.grade,
      segments: [
        { label: '紫', value: item.purple, color: PURPLE },
        { label: '绿', value: item.green, color: GREEN },
        { label: '未续', value: item.none, color: GRAY },
      ],
    }));

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="续科率" value={pctOrDash(rate)} tone="violet" icon={<Activity className="h-4 w-4" />} hint={subject.purple + ' / ' + subject.courses + ' 科次'} progress={rate ?? 0} progressTone="brand" />
        <KpiCard label="紫 · 该科已续" value={count(subject.purple)} unit="科次" tone="violet" icon={<CheckCircle2 className="h-4 w-4" />} hint={subject.purpleStudents + ' 名学生至少续了一科'} />
        <KpiCard label="绿 · 整生已续" value={count(subject.green)} unit="科次" tone="emerald" icon={<CheckCircle2 className="h-4 w-4" />} hint={'该科未续但整生已续费 · ' + subject.greenStudents + ' 人'} />
        <KpiCard label="未续科次" value={count(subject.none)} unit="科次" tone="amber" icon={<CircleSlash className="h-4 w-4" />} hint={subject.unknown > 0 ? '另有未知 ' + subject.unknown + ' 科次，未知不算否' : '未知 0 科次'} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle title="按科目" description="柱高 = 科次数，柱内拆紫 / 绿 / 未续" icon={<CalendarClock className="h-5 w-5 text-slate-400" />} />
          <CardBody className="pt-2">
            <StackedColumns
              items={bySubject}
              topLabels={subject.bySubject.map(item => item.courses > 0 ? Math.round((item.purple / item.courses) * 100) + '%' : null)}
            />
            <ColumnAxis labels={bySubject.map(item => item.label)} />
            <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: PURPLE }} />紫 · 该科已续</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: GREEN }} />绿 · 整生已续</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: GRAY }} />未续</span>
            </div>
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="预存 × 续科" description="预存过的学生，单科也在续" icon={<BadgeDollarSign className="h-5 w-5 text-sky-500" />} />
          <CardBody className="pt-2">
            <CompareBars rows={[
              { label: '已预存学生的科次', value: subject.depositRate, base: subject.depositCourses, color: SKY, hint: subject.depositRenewed + ' / ' + subject.depositCourses + ' 科次已续' },
              { label: '未预存学生的科次', value: subject.otherRate, base: subject.otherCourses, color: GRAY, hint: subject.otherRenewed + ' / ' + subject.otherCourses + ' 科次已续' },
            ]} />
            <div className="mt-4 grid grid-cols-2 gap-2">
              <BiStat label="涉及学生" value={count(subject.students)} hint="续科率表去重" />
              <BiStat label="预存覆盖学生" value={count(deposit.matchedStudents)} hint="已支付券 ∩ 续生率" />
            </div>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle title="年级分布" description="按科次看哪个年级在续，柱内拆紫 / 绿 / 未续" />
          <CardBody className="pt-2">
            <StackedColumns
              items={subjectGradeItems}
              height={150}
              topLabels={subjectGradeItems.map(item => count(item.segments.reduce((sum, seg) => sum + seg.value, 0)))}
            />
            <ColumnAxis labels={subjectGradeItems.map(item => item.label)} />
            <div className="mt-3 flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: PURPLE }} />紫 · 该科已续</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: GREEN }} />绿 · 整生已续</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: GRAY }} />未续</span>
            </div>
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="染色规则" description="只有两种颜色，因为只有两种已续的证据" />
          <CardBody className="space-y-3 pt-2 text-sm">
            <div className="flex gap-3 rounded-xl border border-violet-100 bg-violet-50/60 p-3 dark:border-violet-900/40 dark:bg-violet-900/20">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: PURPLE }} />
              <div>
                <p className="font-medium text-violet-800 dark:text-violet-300">紫 · 该科已续</p>
                <p className="mt-0.5 text-xs text-violet-700/80 dark:text-violet-300/80">这名学生这一科「本月是否续科 = 是」。同一学生只要有一科紫，整人记紫（紫压绿）。</p>
              </div>
            </div>
            <div className="flex gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3 dark:border-emerald-900/40 dark:bg-emerald-900/20">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: GREEN }} />
              <div>
                <p className="font-medium text-emerald-800 dark:text-emerald-300">绿 · 本科未续，整生已续</p>
                <p className="mt-0.5 text-xs text-emerald-700/80 dark:text-emerald-300/80">这一科没续，但同一学生 ID 在续生率里「本月是否续费 = 是」。联表键是学生 ID，不是姓名。</p>
              </div>
            </div>
            <div className="flex gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/40">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: GRAY }} />
              <div>
                <p className="font-medium text-slate-700 dark:text-slate-200">无色 · 未续</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">两表都没有续的记录。「未知」不是「否」，不染色。</p>
              </div>
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <PanelTitle
          title="年级 × 剩余课时"
          description="格内是该年级这个课时段的续科率 + 科次数，行尾是该年级整体"
          icon={<CalendarClock className="h-5 w-5 text-slate-400" />}
        />
        <CardBody className="pt-2">
          <Heatmap
            rows={data.heatmap.subject.rows}
            cols={data.heatmap.subject.cols}
            cells={data.heatmap.subject.cells}
            rowTotals={data.heatmap.subject.rowTotals}
            unit="科次"
            caption={data.heatmap.note}
          />
          <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-900/50 dark:text-slate-300">
            {heatVerdict(lowHours, highHours, '科次续科率')}
          </p>
        </CardBody>
      </Card>

      <Card>
        <PanelTitle title="科次明细" description={'共 ' + rows.length + ' 行 · 学生 × 科目粒度'} />
        <CardBody className="pt-2">
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">加载明细…</p>
          ) : (
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-white text-[11px] uppercase tracking-wide text-slate-400 dark:bg-slate-900 dark:text-slate-500">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <th className="py-2 pr-3 font-medium">学生</th>
                    <th className="py-2 pr-3 font-medium">科目</th>
                    <th className="py-2 pr-3 font-medium">老师</th>
                    <th className="py-2 pr-3 font-medium">学管</th>
                    <th className="py-2 pr-3 font-medium">剩余课时</th>
                    <th className="py-2 font-medium">染色</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 200).map((row) => (
                    <tr key={row.studentId + row.subject + row.sourceRow} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                      <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">{row.studentName}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.subject ?? '—'}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.teacher}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.manager ?? '—'}</td>
                      <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{count(row.remainingHours)}</td>
                      <td className="py-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: SUBJECT_COLOR_META[row.color].hex }} />
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">{SUBJECT_COLOR_META[row.color].label}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 200 && <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">仅显示前 200 行，完整数据请用「导出当前视图」。</p>}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function CashflowPanel({ data }: { data: BiOverview }) {
  const { cashflow, deposit } = data;
  const maxCash = Math.max(1, ...cashflow.byManager.map(item => item.cashflow));

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="现金流合计" value={money(cashflow.total)} tone="amber" icon={<BadgeDollarSign className="h-4 w-4" />} hint={'目标 ' + money(cashflow.task)} />
        <KpiCard label="目标达成率" value={pctOrDash(cashflow.completion)} tone="emerald" icon={<Activity className="h-4 w-4" />} progress={cashflow.completion ?? 0} hint={cashflow.renewedStudents + ' 名续费学生'} />
        <KpiCard label="续费合同" value={count(cashflow.contracts)} unit="份" tone="brand" icon={<CheckCircle2 className="h-4 w-4" />} hint={'单均 ' + money(cashflow.avgOrder)} />
        <KpiCard label="人均单产" value={money(cashflow.perStudent)} tone="violet" icon={<Users className="h-4 w-4" />} hint={'分母 = 带生 ' + cashflow.tutored + ' 人'} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <PanelTitle title="目标达成" description="现金流 / 有效任务" />
          <CardBody className="pt-1">
            <Gauge value={cashflow.completion} label="达成率" caption={money(cashflow.total) + ' / ' + money(cashflow.task)} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <BiStat label="现金流" value={money(cashflow.total)} tone="amber" />
              <BiStat label="目标" value={money(cashflow.task)} />
            </div>
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="产品结构" description="按现金流金额" />
          <CardBody className="pt-2">
            <Donut
              data={cashflow.byProduct.map((item, index) => ({
                label: item.product,
                value: item.amount,
                color: [SKY, PURPLE, GREEN, GRAY][index % 4],
              }))}
              centerValue={money(cashflow.total)}
              centerLabel="现金流"
            />
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="预存 → 收款" description="定金券是现金流的前置动作" />
          <CardBody className="space-y-2 pt-2">
            <BiStat label="建券总额" value={money(deposit.amount)} hint={deposit.coupons + ' 张'} tone="sky" />
            <BiStat label="已支付" value={money(deposit.paidAmount)} hint={deposit.paidCount + ' 张 · 支付率 ' + pctOrDash(deposit.coupons > 0 ? deposit.paidCount / deposit.coupons * 100 : null)} tone="emerald" />
            <BiStat label="已核销" value={money(deposit.usedAmount)} hint={deposit.usedCount + ' 张 · 核销率 ' + pctOrDash(deposit.paidCount > 0 ? deposit.usedCount / deposit.paidCount * 100 : null)} tone="amber" />
            <p className="pt-1 text-[11px] text-slate-400 dark:text-slate-500">核销率低说明券收了钱但还没转成合同，是销售跟进的缺口。</p>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <PanelTitle title="学管现金流" description="条形 = 实际现金流，右侧写达成率" />
          <CardBody className="space-y-3 pt-2">
            {cashflow.byManager.map((row) => (
              <div key={row.manager}>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">{row.manager}</span>
                  <span className="tabular-nums text-slate-500 dark:text-slate-400">
                    {money(row.cashflow)} / {money(row.task)} · <span className="font-semibold text-slate-700 dark:text-slate-200">{pctOrDash(row.completion)}</span>
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div className="h-full rounded-full" style={{ width: (row.cashflow / maxCash) * 100 + '%', backgroundColor: SKY }} />
                </div>
              </div>
            ))}
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="学管明细" description="合同数来自个人业绩统计，一行一份" />
          <CardBody className="pt-2">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">学管</th>
                  <th className="py-2 pr-3 font-medium">现金流</th>
                  <th className="py-2 pr-3 font-medium">合同</th>
                  <th className="py-2 pr-3 font-medium">续费学生</th>
                  <th className="py-2 font-medium">人均</th>
                </tr>
              </thead>
              <tbody>
                {cashflow.byManager.map((row) => (
                  <tr key={row.manager} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                    <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">{row.manager}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-600 dark:text-slate-300">{money(row.cashflow)}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{row.contracts}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{row.renewed}</td>
                    <td className="py-2 tabular-nums text-slate-500 dark:text-slate-400">{money(row.perStudent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

/** BI 大板：一个取数入口，三块视图共享同一条预存 → 续生 → 续科 → 现金流漏斗。 */
export default function BiBoard({ reportId, view }: { reportId: number; view: BiViewKey }) {
  const [data, setData] = useState<BiOverview | null>(null);
  const [students, setStudents] = useState<RateStudentRow[]>([]);
  const [subjectRows, setSubjectRows] = useState<SubjectRenewalRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      api.get('/renewal/analytics/bi?reportId=' + reportId),
      api.get('/renewal/analytics/rate-students?reportId=' + reportId),
      view === 'subject' ? api.get('/renewal/analytics/subject-renewal?reportId=' + reportId) : Promise.resolve(null),
    ]).then(([biResponse, studentResponse, subjectResponse]) => {
      if (cancelled) return;
      setData((biResponse as { overview: BiOverview }).overview);
      setStudents((studentResponse as { rows?: RateStudentRow[] }).rows ?? []);
      if (subjectResponse) {
        setSubjectRows((subjectResponse as { overview?: { rows?: SubjectRenewalRow[] } }).overview?.rows ?? []);
      }
    }).catch((err: unknown) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'BI 数据加载失败');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [reportId, view]);

  if (error) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm font-medium text-red-600 dark:text-red-400">BI 数据加载失败</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{error}</p>
      </Card>
    );
  }

  if (!data) {
    return <p className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">正在汇总续生 / 续科 / 现金流…</p>;
  }

  return (
    <div className="space-y-5">
      <PipelineStrip data={data} />
      {view === 'funnel' && <FunnelPanel data={data} students={students} loading={loading && students.length === 0} />}
      {view === 'subject' && <SubjectPanel data={data} rows={subjectRows} loading={loading && subjectRows.length === 0} />}
      {view === 'manager' && <CashflowPanel data={data} />}
    </div>
  );
}
