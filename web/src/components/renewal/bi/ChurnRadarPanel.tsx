import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { Badge } from '../../ui/Badge';
import { Card, CardBody, CardHeader } from '../../ui/Card';
import { EmptyState } from '../../ui/EmptyState';
import { cn } from '../../../lib/utils';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../../ui/TableSort';
import {
  fetchChurnRadar,
  type ChurnRadarPayload,
  type ChurnRadarRow,
  type ChurnRiskLevel,
} from '../../../lib/churnRadar';
import StudentDossierDrawer from '../StudentDossierDrawer';

type RadarTab = 'all_confirmed' | ChurnRiskLevel;
type RadarSortKey =
  | 'level'
  | 'student'
  | 'owner'
  | 'subject'
  | 'remaining'
  | 'previous'
  | 'last'
  | 'thisWeek'
  | 'nextWeek'
  | 'lastCharged'
  | 'reason';
const RADAR_LEVEL_ORDER: Record<ChurnRiskLevel, number> = { silent: 0, low_efficiency: 1, pending: 2 };
const LEVEL_LABEL: Record<ChurnRiskLevel, string> = {
  silent: '沉默风险',
  low_efficiency: '低效预警',
  pending: '待核实',
};
const LEVEL_VARIANT: Record<ChurnRiskLevel, 'danger' | 'warning' | 'info'> = {
  silent: 'danger',
  low_efficiency: 'warning',
  pending: 'info',
};
const TAB_LABEL: Record<RadarTab, string> = {
  all_confirmed: '确认风险',
  silent: '沉默风险',
  low_efficiency: '低效预警',
  pending: '待核实',
};

function hours(value: number | null): string {
  if (value === null) return '—';
  return (Math.round(value * 10) / 10).toString() + 'h';
}
function scheduleText(value: boolean | null): string {
  return value === null ? '未同步' : value ? '已排' : '未排';
}

export default function ChurnRadarPanel({ reportId, onOpenAction }: { reportId: number; onOpenAction?: () => void }) {
  const [data, setData] = useState<ChurnRadarPayload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<RadarTab>('all_confirmed');
  const [owner, setOwner] = useState('__all__');
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<SortState<RadarSortKey> | null>(null);
  const [reload, setReload] = useState(0);
  const [dossierStudent, setDossierStudent] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    fetchChurnRadar(reportId)
      .then((payload) => {
        if (cancelled) return;
        if (!payload || (payload.status !== 'ready' && payload.status !== 'no_balance'))
          throw new Error('返回格式不完整');
        setData(payload);
        setState('ready');
        setMessage('');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState('error');
        setMessage(error instanceof Error ? error.message : '读取失败');
      });
    return () => {
      cancelled = true;
    };
  }, [reportId, reload]);

  const rows = data?.rows ?? [];
  const ownerOptions = useMemo(
    () => Array.from(new Set(rows.map((row) => row.owner))).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [rows],
  );
  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return rows.filter((row) => {
      if (tab === 'all_confirmed' && row.riskLevel === 'pending') return false;
      if (tab !== 'all_confirmed' && row.riskLevel !== tab) return false;
      if (owner !== '__all__' && row.owner !== owner) return false;
      if (
        kw &&
        ![row.studentName, row.studentId, row.subject, row.riskReason, row.advice, row.owner]
          .join(' ')
          .toLowerCase()
          .includes(kw)
      )
        return false;
      return true;
    });
  }, [rows, tab, owner, keyword]);
  const visible = useMemo(
    () =>
      sortTableRows(filtered, sort, {
        level: (row) => RADAR_LEVEL_ORDER[row.riskLevel],
        student: (row) => row.studentName,
        owner: (row) => row.owner,
        subject: (row) => row.subject,
        remaining: (row) => row.remainingHours,
        previous: (row) => row.previousWeekHours,
        last: (row) => row.lastWeekHours,
        thisWeek: (row) => (row.scheduledThisWeek === null ? null : row.scheduledThisWeek ? 1 : 0),
        nextWeek: (row) => (row.scheduledNextWeek === null ? null : row.scheduledNextWeek ? 1 : 0),
        lastCharged: (row) => row.lastChargedDate,
        reason: (row) => row.riskReason,
      }),
    [filtered, sort],
  );

  if (state === 'loading' && !data) {
    return (
      <Card>
        <CardBody>
          <p role="status" className="py-7 text-center text-sm text-slate-500 dark:text-slate-400">
            正在计算科次流失风险…
          </p>
        </CardBody>
      </Card>
    );
  }
  if (state === 'error' && !data) {
    return (
      <Card data-testid="churn-radar">
        <CardBody>
          <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
            科次流失雷达暂时取不到数据：{message || '服务暂不可用'}。下方续科分析仍可正常使用。
          </p>
          <button
            type="button"
            onClick={() => setReload((v) => v + 1)}
            className="mt-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
          >
            重新计算流失风险
          </button>
        </CardBody>
      </Card>
    );
  }
  if (!data) return null;
  const stats = data.stats;
  const kpis = [
    {
      label: '沉默风险科次',
      value: stats.silentPairs,
      unit: '科次',
      hint: '连续两周实际扣费 0h 且本周、下周都无有效排课',
      tone: 'text-red-600 dark:text-red-400',
    },
    {
      label: '涉及学生',
      value: stats.silentStudents,
      unit: '人',
      hint: '至少有一门在册科目处于沉默风险',
      tone: 'text-slate-800 dark:text-slate-100',
    },
    {
      label: '占用剩余课时',
      value: (Math.round(stats.silentHours * 10) / 10).toLocaleString('zh-CN'),
      unit: 'h',
      hint: '沉默风险科次的剩余课时合计，不是折算金额',
      tone: 'text-slate-800 dark:text-slate-100',
    },
    {
      label: '高余额科次',
      value: stats.highBalancePairs,
      unit: '科次',
      hint: '沉默风险中单科剩余不低于 ' + data.thresholds.highBalanceHours + 'h，优先跟进',
      tone: 'text-amber-600 dark:text-amber-400',
    },
    {
      label: '低效预警科次',
      value: stats.lowEfficiencyPairs,
      unit: '科次',
      hint: '两周实际单科均已扣费但不足 ' + data.thresholds.lowHours + 'h/周',
      tone: 'text-amber-600 dark:text-amber-400',
    },
    {
      label: '待核实科次',
      value: stats.pendingPairs,
      unit: '科次',
      hint: '快照或科次归属不全，不按 0h 催办，也不进入今日行动',
      tone: 'text-sky-600 dark:text-sky-400',
    },
  ];

  return (
    <>
      <Card data-testid="churn-radar">
        <CardHeader
          title="科次流失雷达"
          description={
            '在以学生为单位的续科分析之后，把在册余额落到学生 × 科目：先看实际课时有没有发生，再看是否还有正式排课。评价日 ' +
            data.date +
            (data.balanceSnapshotDate ? ' · 余额快照 ' + data.balanceSnapshotDate : '')
          }
          icon={<ShieldAlert className="h-5 w-5" />}
        />
        <CardBody className="space-y-5 p-4">
          {data.status === 'no_balance' ? (
            <EmptyState
              title="还没有科目余额快照"
              description={data.reason ?? '同步学生科目状态明细后会自动生成流失雷达。'}
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                {kpis.map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-slate-200/70 bg-white px-3 py-3 dark:border-slate-700/60 dark:bg-slate-900"
                  >
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</p>
                    <p className={cn('mt-1 text-2xl font-semibold tabular-nums', item.tone)}>
                      {item.value}
                      <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">{item.unit}</span>
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{item.hint}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/70 bg-slate-50/60 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-300">
                <p>
                  口径：沉默风险＝在册有效余额 &gt;0，最近两个完整自然周逐节考勤已扣费均为
                  0h，且本周、下周均无有效排课；低效预警＝最近两次实际单科已扣费都低于 {data.thresholds.lowHours}
                  h/周。缺快照、多科合并无法归属的记录只列为待核实。正常消耗、结课、停课或余额退转需另行确认，本雷达不把它们直接记为确认流失。
                </p>
                {onOpenAction && (
                  <button
                    type="button"
                    onClick={onOpenAction}
                    className="shrink-0 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
                  >
                    去今日行动处理确认风险 →
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="流失风险名单筛选">
                {(['all_confirmed', 'silent', 'low_efficiency', 'pending'] as RadarTab[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={tab === item}
                    onClick={() => setTab(item)}
                    className={cn(
                      'rounded-full px-3 py-1 text-xs font-medium',
                      tab === item
                        ? 'bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300',
                    )}
                  >
                    {TAB_LABEL[item]}{' '}
                    {item === 'all_confirmed'
                      ? stats.confirmedRiskPairs
                      : item === 'pending'
                        ? stats.pendingPairs
                        : item === 'silent'
                          ? stats.silentPairs
                          : stats.lowEfficiencyPairs}
                  </button>
                ))}
                <select
                  aria-label="按流失风险学管筛选"
                  value={owner}
                  onChange={(event) => setOwner(event.target.value)}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="__all__">全部学管</option>
                  {ownerOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="搜索流失风险名单"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="学生 / 科目 / 原因"
                  className="h-8 w-44 rounded-lg border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                {state === 'error' && (
                  <button
                    type="button"
                    onClick={() => setReload((v) => v + 1)}
                    className="inline-flex items-center gap-1 text-xs text-amber-700"
                  >
                    <RefreshCw className="h-3 w-3" />
                    刷新失败，重试
                  </button>
                )}
              </div>
              {visible.length === 0 ? (
                <p role="status" className="py-7 text-center text-sm text-slate-500 dark:text-slate-400">
                  当前筛选下没有科次
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table data-testid="churn-radar-table" className="w-full text-left text-sm">
                    <thead className="text-xs text-slate-500 dark:text-slate-400">
                      <tr className="border-b border-slate-100 dark:border-slate-800">
                        <SortHeader
                          label="风险层级"
                          sortKey="level"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'asc'))}
                          className="whitespace-nowrap py-2 pr-3"
                        />
                        <SortHeader
                          label="学生"
                          sortKey="student"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'asc'))}
                          className="whitespace-nowrap py-2 pr-3"
                        />
                        <SortHeader
                          label="学管"
                          sortKey="owner"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'asc'))}
                          className="whitespace-nowrap py-2 pr-3"
                        />
                        <SortHeader
                          label="科目"
                          sortKey="subject"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'asc'))}
                          className="whitespace-nowrap py-2 pr-3"
                        />
                        <SortHeader
                          label="剩余课时"
                          sortKey="remaining"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'desc'))}
                          className="whitespace-nowrap py-2 pr-3 text-right"
                        />
                        <SortHeader
                          label="上上周"
                          sortKey="previous"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'desc'))}
                          className="whitespace-nowrap py-2 pr-3 text-right"
                        />
                        <SortHeader
                          label="上周"
                          sortKey="last"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'desc'))}
                          className="whitespace-nowrap py-2 pr-3 text-right"
                        />
                        <SortHeader
                          label="本周排课"
                          sortKey="thisWeek"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'desc'))}
                          className="whitespace-nowrap py-2 pr-3 text-right"
                        />
                        <SortHeader
                          label="下周排课"
                          sortKey="nextWeek"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'desc'))}
                          className="whitespace-nowrap py-2 pr-3 text-right"
                        />
                        <SortHeader
                          label="最后扣费"
                          sortKey="lastCharged"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'asc'))}
                          className="whitespace-nowrap py-2 pr-3"
                        />
                        <SortHeader
                          label="风险原因与建议"
                          sortKey="reason"
                          sort={sort}
                          onSort={(k) => setSort((prev) => nextSort(prev, k, 'asc'))}
                          className="whitespace-nowrap py-2 pr-3"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {visible.map((row: ChurnRadarRow) => (
                        <tr
                          key={row.key || row.pairKey}
                          className="align-top hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                        >
                          <td className="whitespace-nowrap py-2.5 pr-3">
                            <Badge variant={LEVEL_VARIANT[row.riskLevel]} size="sm">
                              {LEVEL_LABEL[row.riskLevel]}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3">
                            <span className="font-medium text-slate-800 dark:text-slate-100">{row.studentName}</span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                              {row.grade || '年级未填'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setDossierStudent({ id: row.studentId, name: row.studentName })}
                              aria-label={'查看 ' + row.studentName + ' 的续费档案'}
                              className="mt-1 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-300"
                            >
                              查看档案
                            </button>
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                            {row.owner}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-slate-700 dark:text-slate-200">
                            {row.subject}
                          </td>
                          <td
                            className={cn(
                              'whitespace-nowrap py-2.5 pr-3 text-right font-semibold tabular-nums',
                              row.remainingHours >= data.thresholds.highBalanceHours
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-200',
                            )}
                          >
                            {hours(row.remainingHours)}
                            {row.riskLevel !== 'pending' && row.remainingHours >= data.thresholds.highBalanceHours && (
                              <span className="ml-1 text-[11px] font-medium text-amber-600">高余额</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums">{hours(row.previousWeekHours)}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums">{hours(row.lastWeekHours)}</td>
                          <td
                            className={cn(
                              'whitespace-nowrap py-2.5 pr-3 text-xs',
                              row.scheduledThisWeek === true
                                ? 'text-emerald-600'
                                : row.scheduledThisWeek === null
                                  ? 'text-sky-600'
                                  : 'text-red-600 dark:text-red-400',
                            )}
                          >
                            {scheduleText(row.scheduledThisWeek)}
                          </td>
                          <td
                            className={cn(
                              'whitespace-nowrap py-2.5 pr-3 text-xs',
                              row.scheduledNextWeek === true
                                ? 'text-emerald-600'
                                : row.scheduledNextWeek === null
                                  ? 'text-sky-600'
                                  : 'text-red-600 dark:text-red-400',
                            )}
                          >
                            {scheduleText(row.scheduledNextWeek)}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            {row.lastChargedDate || '无扣费记录'}
                          </td>
                          <td className="min-w-[280px] py-2.5 text-xs text-slate-600 dark:text-slate-300">
                            {row.pendingReasons.length > 0 && (
                              <p className="mb-1 text-sky-700 dark:text-sky-300">
                                待核实：{row.pendingReasons.join('；')}
                              </p>
                            )}
                            <p>{row.riskReason}</p>
                            <p className="mt-1 text-slate-500 dark:text-slate-400">建议：{row.advice}</p>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    当前 {visible.length} / 共 {rows.length}{' '}
                    科次。沉默与低效已进入续费分析「今日行动」，可分配负责人、登记渠道/备注/下次跟进；下一周期重新排课或实际扣费恢复后自动闭环。
                  </p>
                </div>
              )}
            </>
          )}
        </CardBody>
      </Card>
      <StudentDossierDrawer
        reportId={reportId}
        studentId={dossierStudent?.id ?? null}
        studentName={dossierStudent?.name}
        date={data.date}
        onClose={() => setDossierStudent(null)}
      />
    </>
  );
}
