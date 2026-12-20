import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../../api/client';
import { cn } from '../../../lib/utils';
import { wan2 } from '../../../lib/money';
import { pct2 } from '../../../lib/percent';
import { BiStat, CompareBars, Gauge, StackedColumns, ColumnAxis } from './BiCharts';
import { SubjectChurnWarningPanel } from './SubjectChurnWarningPanel';
import CapacityForecastPanel from '../../operations/CapacityForecastPanel';

/**
 * 两块「该谁去做」的板：
 * - 流失预警：续生率里没续的学生，按剩余课时厚度排序，直接给出跟进名单
 * - 产能与预测：教师带生/续科、退费责任、目标外推、预存券账龄
 *
 * 图表只负责「一眼看出哪里不对」，表负责「到底是谁」，所以每块都配一张可筛选的名单。
 */

type RiskStudent = {
  studentId: string | null;
  studentName: string;
  manager: string | null;
  grade: string | null;
  hours: number;
  pendingCourses: number;
  subjects: string[];
  teachers: string[];
  classLast1: number;
  classLast2: number;
  stopped: boolean;
  depositPaid: boolean;
  priority: 'high' | 'normal';
};

type Insights = {
  risk: {
    summary: { pendingStudents: number; highHours: number; hours: number; highHoursAmount: number; stopped: number; depositCovered: number };
    byManager: { manager: string; pending: number; highHours: number; hours: number }[];
    bySubject: { subject: string; pendingCourses: number; hours: number }[];
    students: RiskStudent[];
  };
  refund: {
    summary: { contracts: number; refundContracts: number; renewAmount: number; refundAmount: number; rate: number | null; netAmount: number };
    byManager: { manager: string; renewAmount: number; refundAmount: number; rate: number | null; contracts: number; personalizedRenewAmount?: number; personalizedRefundAmount?: number; personalizedRate?: number | null }[];
    byProduct: { product: string; renewAmount: number; refundAmount: number; rate: number | null }[];
    byGrade: { grade: string; renewAmount: number; refundAmount: number; rate: number | null }[];
    rows: { person: string; student: string; grade: string | null; productType: string; renewAmount: number; refundAmount: number; totalAmount: number }[];
  };
  teacher: {
    summary: { teachers: number; students: number; courses: number; rate: number | null; consumeHours: number };
    rows: { teacher: string; teacherNo: string | null; students: number; courses: number; renewed: number; rate: number | null; remainingHours: number; consumeHours: number; sessions: number; hoursPerStudent: number | null }[];
  };
  forecast: {
    statMonth: string; total: number; task: number; completion: number | null;
    daysInMonth: number; elapsedDays: number; projected: number; projectedCompletion: number | null;
    gap: number; timeProgress: number; paceGap: number; dailyNeed: number | null;
    byManager: { manager: string; cashflow: number; task: number; completion: number | null; gap: number }[];
  };
  deposit: {
    months: { month: string; created: number; paid: number; used: number; createdAmount: number; paidAmount: number; usedAmount: number }[];
    aging: { bucket: string; count: number; amount: number }[];
    summary: { unpaid: number; unpaidAmount: number; paidUnused: number; paidUnusedAmount: number };
  };
};

const yuan = (value: number) => '¥' + Math.round(value).toLocaleString('zh-CN');
/** 金额两位小数，与经营看板 / 现金流块同一把尺（规则在 lib/money.ts） */
const wan = (value: number) => wan2(value);
/** 块内小计常只有几块钱，四舍五入到分的「万」会出现「-0.00 万」，不足百元直接记 0 */
const wan0 = (value: number) => wan(Math.abs(value) < 50 ? 0 : value);
const pct = (value: number | null) => pct2(value);

function SectionHead({ index, title, hint }: { index: string; title: string; hint?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-2">
      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-500 dark:bg-slate-800 dark:text-slate-400">{index}</span>
      <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
      {hint && <p className="text-[11px] text-slate-400 dark:text-slate-500">{hint}</p>}
    </div>
  );
}

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('glass-surface glass-hover rounded-2xl border p-4', className)}>
      {children}
    </section>
  );
}

/** 数量条（不是百分比）：用于「哪个学管待挽回最多」这类计数。 */
function CountBars({ rows, color, unit }: {
  rows: { label: string; value: number; hint?: string }[];
  color: string;
  unit: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-2.5">
      {rows.map((row) => (
        <li key={row.label}>
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <span className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">{row.label}</span>
            <span className="shrink-0 text-xs tabular-nums text-slate-600 dark:text-slate-300">{row.value} {unit}{row.hint ? ' · ' + row.hint : ''}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className="h-full rounded-full" style={{ width: (row.value / max) * 100 + '%', backgroundColor: color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">{text}</p>;
}

const RISK_FILTERS = [
  { key: 'high', label: '高优先 ≥24h / 停课' },
  { key: 'all', label: '全部未续' },
  { key: 'stopped', label: '停课' },
  { key: 'deposit', label: '已预存' },
  { key: 'never', label: '两个月没上课' },
] as const;

type RiskFilter = typeof RISK_FILTERS[number]['key'];

function RiskPanel({ risk }: { risk: Insights['risk'] }) {
  const [filter, setFilter] = useState<RiskFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [limit, setLimit] = useState(30);

  const rows = useMemo(() => {
    const prefix = keyword.trim().toLowerCase();
    return risk.students.filter((student) => {
      if (filter === 'high' && student.priority !== 'high') return false;
      if (filter === 'stopped' && !student.stopped) return false;
      if (filter === 'deposit' && !student.depositPaid) return false;
      if (filter === 'never' && (student.classLast1 === 1 || student.classLast2 === 1)) return false;
      if (!prefix) return true;
      return student.studentName.toLowerCase().includes(prefix)
        || (student.studentId ?? '').toLowerCase().includes(prefix)
        || (student.manager ?? '').toLowerCase().includes(prefix);
    });
  }, [risk.students, filter, keyword]);

  const visible = rows.slice(0, limit);

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span>口径：续生率里「本月未续费」的学生，按科次剩余课时合计排序</span>
          <span className="tabular-nums">待挽回 <b className="text-slate-700 dark:text-slate-200">{risk.summary.pendingStudents}</b> 人</span>
          <span className="tabular-nums">课时合计 <b className="text-slate-700 dark:text-slate-200">{risk.summary.hours.toFixed(1)}</b> 小时</span>
          <span className="tabular-nums">高优先学生课时 <b className="text-rose-600 dark:text-rose-400">{risk.summary.highHoursAmount.toFixed(1)}</b> 小时 <span title="剩余课时 ≥24 小时，或任一科次已停课">ⓘ</span></span>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-4">
        <BiStat label="高优先待续" value={risk.summary.highHours + ' 人'} hint="剩余 ≥24 小时或任一科停课" tone="amber" />
        <BiStat label="停课学生" value={risk.summary.stopped + ' 人'} hint="有科次处于停课" tone="slate" />
        <BiStat label="已预存仍未续" value={risk.summary.depositCovered + ' 人'} hint="有已支付券，钱还在账上" tone="violet" />
        <BiStat label="课时合计" value={risk.summary.hours.toFixed(1) + ' h'} hint="全部未续学生的剩余课时" tone="sky" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHead index="01" title="学管 × 待挽回" hint="大课时人数优先，跟着名单去找人" />
          {risk.byManager.length === 0 ? <Empty text="没有待挽回学生" /> : (
            <CountBars unit="人" color="#f59e0b"
              rows={risk.byManager.slice(0, 8).map((row) => ({ label: row.manager, value: row.highHours, hint: '共 ' + row.pending + ' 人 / ' + row.hours.toFixed(0) + 'h' }))} />
          )}
        </Card>
        <Card>
          <SectionHead index="02" title="科目 × 未续科次" hint="按未续科次降序" />
          {risk.bySubject.length === 0 ? <Empty text="没有未续科次" /> : (
            <CountBars unit="科次" color="#6366f1"
              rows={risk.bySubject.slice(0, 8).map((row) => ({ label: row.subject, value: row.pendingCourses, hint: row.hours.toFixed(0) + 'h' }))} />
          )}
        </Card>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SectionHead index="03" title="待续名单" hint="先处理高优先（≥24h / 停课），再按课时厚度排序" />
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {RISK_FILTERS.map((item) => (
              <button key={item.key} type="button"
                onClick={() => { setFilter(item.key); setLimit(30); }}
                className={cn('rounded-full px-2.5 py-1 text-[11px] transition-colors',
                  filter === item.key
                    ? 'bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300')}>
                {item.label}
              </button>
            ))}
            <input
              value={keyword}
              onChange={(event) => { setKeyword(event.target.value); setLimit(30); }}
              placeholder="搜学生 / ID / 学管"
              aria-label="搜索挽回名单"
              className="w-40 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
        </div>
        <div className="mb-2 text-[11px] text-slate-500 dark:text-slate-400">当前筛选 {rows.length} 人 / 全部未续 {risk.students.length} 人 · 显示 {visible.length} 人</div>
        {visible.length === 0 ? <Empty text="这个筛选下没有学生" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-slate-400 dark:text-slate-500">
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">学生</th>
                  <th className="py-2 pr-3 font-medium">学管</th>
                  <th className="py-2 pr-3 font-medium">年级</th>
                  <th className="py-2 pr-3 text-right font-medium">剩余课时</th>
                  <th className="py-2 pr-3 text-right font-medium">未续科次</th>
                  <th className="py-2 pr-3 font-medium">科目</th>
                  <th className="py-2 pr-3 font-medium">上月上课</th>
                  <th className="py-2 pr-3 font-medium">优先原因 / 建议</th>
                  <th className="py-2 font-medium">标记</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((student) => (
                  <tr key={(student.studentId ?? student.studentName) + '-' + student.pendingCourses}
                    className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                    <td className="py-1.5 pr-3">
                      <span className="font-medium text-slate-800 dark:text-slate-100">{student.studentName}</span>
                      {student.studentId && <span className="ml-1 font-mono text-[10px] text-slate-400">{student.studentId}</span>}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-600 dark:text-slate-300">{student.manager ?? '—'}</td>
                    <td className="py-1.5 pr-3 text-slate-600 dark:text-slate-300">{student.grade ?? '—'}</td>
                    <td className={cn('py-1.5 pr-3 text-right tabular-nums font-medium',
                      student.hours >= 24 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200')}>
                      {student.hours.toFixed(1)}
                    </td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{student.pendingCourses}</td>
                    <td className="py-1.5 pr-3 text-slate-500 dark:text-slate-400">{student.subjects.join(' / ') || '—'}</td>
                    <td className="py-1.5 pr-3 text-slate-500 dark:text-slate-400">
                      {student.classLast1 === 1 ? '有' : student.classLast2 === 1 ? '仅上上月' : '两个月没上'}
                    </td>
                    <td className="max-w-[240px] py-1.5 pr-3 text-[11px] text-slate-600 dark:text-slate-300">
                      {[student.priority === 'high' ? (student.hours >= 24 ? '剩余 ≥24h' : '已停课') : '', student.depositPaid ? '已缴预存仍未续' : '', student.classLast1 !== 1 && student.classLast2 !== 1 ? '连续两月未上课' : ''].filter(Boolean).join(' · ') || '剩余课时待确认'}
                      <div className="text-slate-400">建议：{student.priority === 'high' || student.depositPaid ? '优先回访，核对续费方案与时间' : '确认未续原因与下个学习计划'}</div>
                    </td>
                    <td className="py-1.5">
                      <span className="flex flex-wrap gap-1">
                        {student.stopped && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">停课</span>}
                        {student.depositPaid && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">已预存</span>}
                        {student.classLast1 !== 1 && student.classLast2 !== 1 && (
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">断课</span>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > visible.length && (
          <button type="button" onClick={() => setLimit(rows.length)}
            className="mt-3 w-full rounded-lg border border-slate-200 py-1.5 text-[11px] text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800/50">
            还有 {rows.length - visible.length} 人，展开全部
          </button>
        )}
      </Card>
    </div>
  );
}

function CapacityPanel({ insights }: { insights: Insights }) {
  const { forecast, teacher, refund, deposit } = insights;
  const [minStudents, setMinStudents] = useState(3);

  const teacherRows = useMemo(
    () => teacher.rows.filter((row) => row.students >= minStudents).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1)),
    [teacher.rows, minStudents],
  );

  // 产能预测看个性化续费责任：只用 1对1 / 1对多 的续费作分母，班课与其他不进分母。
  const refundBars = useMemo(
    () => refund.byManager.filter((row) => row.personalizedRate != null && (row.personalizedRenewAmount ?? 0) > 0)
      .sort((a, b) => (b.personalizedRate ?? 0) - (a.personalizedRate ?? 0)).slice(0, 5),
    [refund.byManager],
  );

  const gapRows = useMemo(() => forecast.byManager.filter((row) => row.task > 0), [forecast.byManager]);

  const months = deposit.months.slice(-6);

  return (
    <div className="space-y-4">
      <CapacityForecastPanel month={forecast.statMonth} />
      <Card>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span>口径：达成进度对时间进度（不外推，避免合同提前录满时虚高）；退费取 Boss 合同级退费责任业绩；课耗取月度课耗表</span>
          <span className="tabular-nums">统计月 <b className="text-slate-700 dark:text-slate-200">{forecast.statMonth}</b></span>
          <span className="tabular-nums">已过 <b className="text-slate-700 dark:text-slate-200">{forecast.elapsedDays}/{forecast.daysInMonth}</b> 天</span>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <SectionHead index="01" title="目标达成外推" hint="剩几天、每天要做多少" />
          <Gauge value={forecast.completion ?? 0} label="任务达成" caption={'时间进度 ' + pct(forecast.timeProgress)} />
          <div className="mt-3 grid grid-cols-3 gap-2">
            <BiStat label="已入账" value={wan(forecast.total)} tone="sky" />
            <BiStat label="任务额" value={wan(forecast.task)} tone="slate" />
            <BiStat label="还差任务" value={wan(Math.max(0, forecast.task - forecast.total))} tone={forecast.task > forecast.total ? 'amber' : 'emerald'} />
          </div>
          <p className={cn('mt-2 text-[11px]', forecast.paceGap >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')}>
            {forecast.paceGap >= 0
              ? '业绩进度领先时间进度 ' + forecast.paceGap.toFixed(1) + ' 个点'
              : '业绩进度落后时间进度 ' + Math.abs(forecast.paceGap).toFixed(1) + ' 个点'}
          </p>
          {forecast.dailyNeed !== null && forecast.task > forecast.total && (
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              剩余 {Math.max(0, forecast.daysInMonth - forecast.elapsedDays)} 天，每天需要 <b className="text-slate-700 dark:text-slate-200">{yuan(forecast.dailyNeed)}</b> 才能达标。
            </p>
          )}
        </Card>

        <Card>
          <SectionHead index="02" title="个性化退费责任" hint="合同级退费 ÷ 个性化续费额（仅 1对1 / 1对多；全产品见退费分析）" />
          <div className="grid grid-cols-3 gap-2">
            <BiStat label="全产品退费率" value={pct(refund.summary.rate)} tone={refund.summary.rate && refund.summary.rate > 3 ? 'amber' : 'slate'} hint="全部退费 ÷ 全部续费金额" />
            <BiStat label="退费金额" value={wan(Math.abs(refund.summary.refundAmount))} tone="violet" hint={refund.summary.refundContracts + ' 份合同'} />
            {/* 这不是收款：续费合同额减退费。收款口径在现金流的「目标达成」里，两者差手续费/预存转化，别混着说 */}
            <BiStat label="净合同额" value={wan(refund.summary.netAmount)} tone="emerald" hint="续费合同额 − 退费" />
          </div>
          {refundBars.length === 0 ? <Empty text="这个批次没有退费记录" /> : (
            <div className="mt-3">
              <CompareBars rows={refundBars.map((row) => ({
                label: row.manager,
                value: row.personalizedRate ?? 0,
                base: row.personalizedRenewAmount ?? 0,
                color: '#a855f7',
                hint: '个性化退 ' + wan0(Math.abs(row.personalizedRefundAmount ?? 0)) + ' / 个性化续 ' + wan0(row.personalizedRenewAmount ?? 0),
              }))} />
            </div>
          )}
        </Card>

        <Card>
          <SectionHead index="03" title="预存券账龄" hint="压着没动的钱" />
          <div className="grid grid-cols-2 gap-2">
            <BiStat label="未支付券" value={deposit.summary.unpaid + ' 张'} tone="amber" hint={wan(deposit.summary.unpaidAmount)} />
            <BiStat label="已付未用" value={deposit.summary.paidUnused + ' 张'} tone="violet" hint={wan(deposit.summary.paidUnusedAmount)} />
          </div>
          {months.length === 0 ? <Empty text="这个批次没有预存券" /> : (
            <div className="mt-4">
              <StackedColumns
                height={110}
                items={months.map((month) => ({
                  label: month.month,
                  segments: [
                    { label: '已核销', value: month.used, color: '#16a34a' },
                    { label: '已支付未用', value: month.paid - month.used, color: '#8b5cf6' },
                    { label: '未支付', value: month.created - month.paid, color: '#cbd5e1' },
                  ],
                }))}
                topLabels={months.map((month) => pct(month.created > 0 ? (month.paid / month.created) * 100 : null))}
              />
              <ColumnAxis labels={months.map((month) => month.month.slice(5) + ' 月')} />
              <div className="mt-3 space-y-1">
                {deposit.aging.map((bucket) => (
                  <div key={bucket.bucket} className="flex items-baseline justify-between text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">{bucket.bucket}</span>
                    <span className="tabular-nums text-slate-700 dark:text-slate-200">{bucket.count} 张 · {wan0(bucket.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {/* 这里的科次按老师计次：一个科次两个老师合带会各算一次，所以比续科率 tab 的 193/344 略大 */}
          <SectionHead index="04" title="教师产能" hint={'带生 ' + teacher.summary.students + ' 人次 · 科次 ' + teacher.summary.courses + '（按老师计次）· 整体续科率 ' + pct(teacher.summary.rate)} />
          <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            带生 ≥
            <input
              type="number" min={1} max={50} value={minStudents}
              onChange={(event) => setMinStudents(Math.max(1, Number(event.target.value) || 1))}
              aria-label="教师带生下限"
              className="w-14 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] tabular-nums text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
            人（避免 1 人 100% 霸榜）
          </label>
        </div>
        {teacherRows.length === 0 ? <Empty text="没有达到门槛的教师" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-slate-400 dark:text-slate-500">
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">教师</th>
                  <th className="py-2 pr-3 text-right font-medium">带生</th>
                  <th className="py-2 pr-3 text-right font-medium">科次</th>
                  <th className="py-2 pr-3 text-right font-medium">续科率</th>
                  <th className="py-2 pr-3 text-right font-medium">课耗课时</th>
                  <th className="py-2 pr-3 text-right font-medium">剩余课时</th>
                  <th className="py-2 text-right font-medium">人均剩余</th>
                </tr>
              </thead>
              <tbody>
                {teacherRows.map((row) => (
                  <tr key={row.teacherNo ?? row.teacher} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                    <td className="py-1.5 pr-3">
                      <span className="font-medium text-slate-800 dark:text-slate-100">{row.teacher}</span>
                      {row.teacherNo && <span className="ml-1 font-mono text-[10px] text-slate-400">{row.teacherNo}</span>}
                    </td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.students}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.courses}</td>
                    <td className={cn('py-1.5 pr-3 text-right tabular-nums font-medium',
                      (row.rate ?? 0) >= 60 ? 'text-emerald-600 dark:text-emerald-400' : (row.rate ?? 0) < 40 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200')}>
                      {pct(row.rate)}
                    </td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.consumeHours.toFixed(0)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.remainingHours.toFixed(0)}</td>
                    <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.hoursPerStudent === null ? '—' : row.hoursPerStudent.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHead index="05" title="学管缺口" hint="按「任务 − 已入账」降序，正数是还差" />
          {gapRows.length === 0 ? <Empty text="没有学管任务数据" /> : (
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-slate-400 dark:text-slate-500">
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">学管</th>
                  <th className="py-2 pr-3 text-right font-medium">已入账</th>
                  <th className="py-2 pr-3 text-right font-medium">任务</th>
                  <th className="py-2 text-right font-medium">缺口</th>
                </tr>
              </thead>
              <tbody>
                {gapRows.map((row) => (
                  <tr key={row.manager} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                    <td className="py-1.5 pr-3 font-medium text-slate-800 dark:text-slate-100">{row.manager}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{wan0(row.cashflow)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{wan0(row.task)}</td>
                    <td className={cn('py-1.5 text-right tabular-nums font-medium', row.gap > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400')}>
                      {row.gap > 0 ? wan(row.gap) : '超额 ' + wan(-row.gap)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card>
          <SectionHead index="06" title="退费明细" hint="按退费金额排序，最多 15 条" />
          {refund.rows.length === 0 ? <Empty text="这个批次没有退费记录" /> : (
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-slate-400 dark:text-slate-500">
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">学生</th>
                  <th className="py-2 pr-3 font-medium">学管</th>
                  <th className="py-2 pr-3 font-medium">产品</th>
                  <th className="py-2 text-right font-medium">退费</th>
                </tr>
              </thead>
              <tbody>
                {refund.rows.slice(0, 15).map((row, index) => (
                  <tr key={row.student + '-' + index} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                    <td className="py-1.5 pr-3">
                      <span className="font-medium text-slate-800 dark:text-slate-100">{row.student || '—'}</span>
                      <span className="ml-1 text-[10px] text-slate-400">{row.grade ?? ''}</span>
                    </td>
                    <td className="py-1.5 pr-3 text-slate-600 dark:text-slate-300">{row.person || '—'}</td>
                    <td className="py-1.5 pr-3 text-slate-500 dark:text-slate-400">{row.productType || '—'}</td>
                    <td className="py-1.5 text-right tabular-nums font-medium text-rose-600 dark:text-rose-400">{yuan(row.refundAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function InsightBoard({ reportId, view }: { reportId: number; view: 'risk' | 'capacity' }) {
  const [insights, setInsights] = useState<Insights | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ insights: Insights }>('/renewal/analytics/insights?reportId=' + reportId);
      setInsights(res.insights);
    } catch (err) {
      setError(err instanceof Error ? err.message : '洞察数据加载失败');
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => { void load(); }, [load]);

  if (loading && !insights) {
    return <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">加载中…</div>;
  }
  if (error && !insights) {
    return (
      <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
        <p>{error}</p>
        <button type="button" onClick={() => void load()} className="mt-3 rounded-lg border border-slate-200 px-3 py-1.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">重试</button>
      </div>
    );
  }
  if (!insights) return null;

  if (view === 'capacity') return <CapacityPanel insights={insights} />;
  return (
    <div className="space-y-5">
      <SubjectChurnWarningPanel reportId={reportId} />
      <RiskPanel risk={insights.risk} />
    </div>
  );
}
