import { useState } from 'react';
import { Activity, BadgeCheck, Hourglass, Target, TrendingUp } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import BarList from './BarList';
import { CaliberStrip, BoardFoot } from './CaliberStrip';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { cn } from '../../lib/utils';
import { type PanoramaOverview } from '../../lib/renewal';

/** 续费计划是万元级，沿用「¥元」整数字符串，避免「万」单位在小数下失真。 */
function yuan(value: number): string {
  return '¥' + Math.round(value).toLocaleString('zh-CN');
}

function pct(value: number | null): string {
  return value === null ? '—' : Math.round(value * 100) + '%';
}

interface Props {
  overview: PanoramaOverview;
  /** 数据新鲜度，由看板按报表 uploadedAt 计算传入 */
  freshness?: KpiFreshness;
}

/**
 * 续费全景 — 把 5 张「计划/结果」sheet 合成一张作战地图：
 * 计划(续费分配) vs 实际(个人业绩) 达成、续结比(结课/续费事件)、
 * 待续费窗口(在册科次剩余课时) 与课消趋势(预排课程)。
 */
type AlignFilter = 'all' | 'below' | 'met' | 'noplan';

const ALIGN_FILTERS: { key: AlignFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'below', label: '未达成' },
  { key: 'met', label: '已达成' },
  { key: 'noplan', label: '无计划' },
];

export default function PanoramaView({ overview, freshness }: Props) {
  const { plan, actual, achievement, closeEvents, window: win, consumption } = overview;
  const [alignFilter, setAlignFilter] = useState<AlignFilter>('all');

  if (
    plan.amount === 0 && actual.amount === 0 && closeEvents.total === 0 &&
    win.subjectRows === 0 && consumption.totalSessions === 0
  ) {
    return (
      <Card className="h-full">
        <CardHeader title="续费全景" description="计划 vs 实际 · 续结比 · 待续费窗口 · 课消趋势" icon={<Target className="h-5 w-5" />} />
        <CardBody className="p-4">
          <EmptyState
            icon={<Target className="h-7 w-7" />}
            title="本批次没有全景数据"
            description="这个统计月的批次里，续费分配 / 个人业绩 / 续结比 / 在册科次 / 预排课程五项都没有有效数据。确认该月批次已导入后再看。"
          />
        </CardBody>
      </Card>
    );
  }

  // 计划 vs 实际：按「学管/业绩人员」名字并集对齐（同一批人，两个 sheet 命名一致）
  const names = new Set<string>([
    ...plan.byManager.map(item => item.manager),
    ...actual.byPerson.map(item => item.person),
  ]);
  const planByName = new Map(plan.byManager.map(item => [item.manager, item]));
  const actualByName = new Map(actual.byPerson.map(item => [item.person, item]));
  const alignRows = Array.from(names).map(name => {
    const p = planByName.get(name);
    const a = actualByName.get(name);
    return {
      name,
      planAmount: p?.amount ?? 0,
      planStudents: p?.students ?? 0,
      actualAmount: a?.amount ?? 0,
      contracts: a?.contracts ?? 0,
      rate: p && p.amount > 0 ? (a?.amount ?? 0) / p.amount : null,
    };
  }).sort((a, b) => b.actualAmount - a.actualAmount || b.planAmount - a.planAmount);

  const maxAlign = Math.max(...alignRows.map(r => Math.max(r.planAmount, r.actualAmount)), 1);
  const alignCounts = {
    below: alignRows.filter(r => r.rate !== null && r.rate < 1).length,
    met: alignRows.filter(r => r.rate !== null && r.rate >= 1).length,
    noplan: alignRows.filter(r => r.rate === null).length,
  };
  const visibleAlign = alignRows.filter(row => {
    if (alignFilter === 'below') return row.rate !== null && row.rate < 1;
    if (alignFilter === 'met') return row.rate !== null && row.rate >= 1;
    if (alignFilter === 'noplan') return row.rate === null;
    return true;
  });
  const bucketRows = win.buckets.map(b => ({
    label: b.label,
    value: b.count + ' 人',
    rawValue: b.count,
    ratio: 0,
    hint: '在读学生 · 按该生全部科目剩余课时合计',
  }));
  const monthRows = closeEvents.byMonth.map(m => ({
    label: m.month,
    value: m.renewals + ' 续 / ' + m.closes + ' 结',
    rawValue: m.renewals + m.closes,
    ratio: 0,
    hint: m.closes > 0 ? '续结比 ' + Math.round((m.renewals / m.closes) * 100) + '%' : '本月无新增结课',
  }));
  const consumeMonthRows = consumption.byMonth.map(m => ({
    label: m.month,
    value: m.actualHours + 'h / ' + m.scheduledHours + 'h',
    rawValue: m.actualHours,
    ratio: 0,
    hint: m.sessions + ' 节已结算 · 未结算 ' + m.unsettled + ' 节 / ' + m.unsettledHours + 'h',
  }));
  const teacherRows = consumption.topTeachers.map(t => ({
    label: t.teacher,
    value: t.actualHours + 'h',
    rawValue: t.actualHours,
    ratio: 0,
    hint: t.sessions + ' 节',
  }));

  const achievementTone = achievement === null ? 'slate' : achievement >= 1 ? 'emerald' : achievement >= 0.8 ? 'amber' : 'red';

  return (
    <div className="space-y-6">
      <CaliberStrip
        items={[
          { label: '计划', value: '续费分配（学管的计划）', note: '金额、科次、课时均来自计划表' },
          { label: '实际', value: '个人业绩统计（已签合同）', note: '含预存转化，按合同金额全额计' },
          { label: '续结比', value: '新增续费 : 新增结课', note: '月度事件，不是学生存量' },
          { label: '课耗', value: '已结算课时', note: '「扣费时间」归月；未结算的排课单独列，不计入课耗' },
        ]}
        note="全景是「环节」视图：计划、实际、续结、窗口、课耗各说一件事，不做跨口径的加总校验。"
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <KpiCard
          label="计划目标"
          value={yuan(plan.amount)}
          tone="brand"
          freshness={freshness}
          icon={<Target className="h-4 w-4" />}
          hint={plan.students + ' 人 · ' + plan.keci + ' 科次 · ' + plan.keshi + ' 课时'}
        />
        <KpiCard
          label="已签实际"
          value={yuan(actual.amount)}
          tone="emerald"
          freshness={freshness}
          icon={<BadgeCheck className="h-4 w-4" />}
          hint={actual.contracts + ' 份合同'}
        />
        <KpiCard
          label="目标达成率"
          value={pct(achievement)}
          tone={achievementTone}
          freshness={freshness}
          icon={<TrendingUp className="h-4 w-4" />}
          progress={achievement === null ? undefined : Math.min(100, Math.round(achievement * 100))}
          progressTone={achievement !== null && achievement >= 1 ? 'success' : 'warning'}
          hint={achievement === null ? '计划金额为 0，无法计算' : '实际 / 计划'}
        />
        <KpiCard
          label="续结比"
          value={closeEvents.renewals + ' : ' + closeEvents.closes}
          tone="amber"
          freshness={freshness}
          icon={<Hourglass className="h-4 w-4" />}
          hint={'新增续费 : 新增结课 · 比率 ' + pct(closeEvents.rate)}
        />
        <KpiCard
          label="待续费窗口"
          value={win.activeStudents + ' 人'}
          tone="sky"
          freshness={freshness}
          icon={<Activity className="h-4 w-4" />}
          hint={win.subjectRows + ' 个科次 · ≤5h ' + (win.buckets[0]?.count ?? 0) + ' 人高危'}
        />
      </div>

      <Card>
        <CardHeader
          title="计划 vs 实际（按学管）"
          description="左条为续费分配的计划金额，右条为个人业绩的已签合同金额；达成率按人单独计算"
          icon={<Target className="h-5 w-5" />}
        />
        <CardBody className="p-0">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-4 py-3 dark:border-slate-800" role="group" aria-label="按达成情况筛选">
            {ALIGN_FILTERS.map(item => {
              const count = item.key === 'all' ? alignRows.length : alignCounts[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setAlignFilter(item.key)}
                  aria-pressed={alignFilter === item.key}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    alignFilter === item.key
                      ? 'bg-brand-600 text-white shadow-soft'
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-900/50',
                  )}
                >
                  {item.label} {count}
                </button>
              );
            })}
          </div>
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/95 dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th className="px-4 py-3 font-medium">学管 / 业绩人员</th>
                  <th className="px-4 py-3 text-right font-medium">计划金额</th>
                  <th className="px-4 py-3 text-right font-medium">实际金额</th>
                  <th className="px-4 py-3 text-right font-medium">合同数</th>
                  <th className="px-4 py-3 text-right font-medium">达成率</th>
                  <th className="w-[36%] px-4 py-3 font-medium">对比</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleAlign.map(row => (
                  <tr key={row.name} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                    <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-200">{row.name}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.planAmount > 0 ? yuan(row.planAmount) : '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-medium text-slate-700 dark:text-slate-200">{row.actualAmount > 0 ? yuan(row.actualAmount) : '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">{row.contracts > 0 ? row.contracts + ' 份' : '—'}</td>
                    <td className={cn(
                      'px-4 py-2.5 text-right tabular-nums font-medium',
                      row.rate === null ? 'text-slate-400 dark:text-slate-500'
                        : row.rate >= 1 ? 'text-emerald-600 dark:text-emerald-400'
                        : row.rate >= 0.8 ? 'text-amber-600 dark:text-amber-400'
                        : 'text-red-600 dark:text-red-400',
                    )}>
                      {pct(row.rate)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-col gap-1">
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                          <div className="h-full rounded-full bg-brand-500" style={{ width: (row.planAmount / maxAlign) * 100 + '%' }} />
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                          <div className="h-full rounded-full bg-emerald-500" style={{ width: (row.actualAmount / maxAlign) * 100 + '%' }} />
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
                {visibleAlign.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                      这个筛选下没有人，换一个筛选看。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="续结比（按月）" description="新增续费 : 新增结课；比率越高说明流失越可控" icon={<Hourglass className="h-5 w-5" />} />
          <CardBody className="p-4">
            {monthRows.length > 0
              ? <BarList rows={monthRows} barColor="bg-amber-500" />
              : <div className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">本批次没有续结比事件</div>}
            {closeEvents.byManager.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                {closeEvents.byManager.map(m => (
                  <Badge key={m.manager} variant="neutral">{m.manager} {m.renewals}续/{m.closes}结</Badge>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="课消趋势（按月）" description="只统计已结算课时；未结算的排课不计入课消" icon={<Activity className="h-5 w-5" />} />
          <CardBody className="space-y-4 p-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-sky-50 px-2 py-2 dark:bg-sky-900/20">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">已结算课时</p>
                <p className="text-lg font-bold tabular-nums text-sky-600 dark:text-sky-400">{consumption.totalActual}h</p>
              </div>
              <div className="rounded-lg bg-amber-50 px-2 py-2 dark:bg-amber-900/20">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">未结算课时</p>
                <p className="text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">{consumption.totalUnsettledHours}h</p>
              </div>
              <div className="rounded-lg bg-slate-50 px-2 py-2 dark:bg-slate-900/60">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">课时执行率</p>
                <p className="text-lg font-bold tabular-nums text-slate-700 dark:text-slate-200">{pct(consumption.hoursRate)}</p>
              </div>
            </div>
            {consumeMonthRows.length > 0
              ? <BarList rows={consumeMonthRows} barColor="bg-sky-500" />
              : <div className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">本批次没有预排课程数据</div>}
            <BoardFoot>
              课耗只认已结算的扣费记录；预排课导出里还有未上课的占位行，把它们算进去会让课耗虚高（历史口径曾把 2800 多行空占位计入）。
            </BoardFoot>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="待续费窗口分布" description="在读学生按「全部科目剩余课时合计」分档；越左越紧迫" icon={<Hourglass className="h-5 w-5" />} />
          <CardBody className="p-4">
            <BarList rows={bucketRows} barColor="bg-violet-500" />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="课消 Top 教师" description="按实际课消课时排序（前 10 名）" icon={<TrendingUp className="h-5 w-5" />} />
          <CardBody className="p-4">
            {teacherRows.length > 0
              ? <BarList rows={teacherRows} barColor="bg-emerald-500" />
              : <div className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">本批次没有课消数据</div>}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
