import { useEffect, useMemo, useState } from 'react';
import { Activity, CalendarDays, CheckCircle2, PhoneCall, Search, Users, UserX } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { api } from '../../api/client';
import { cn } from '../../lib/utils';
import { count, pct, type FunnelRow, type RateStudentRow } from '../../lib/renewal';
import { CaliberStrip, BoardFoot } from './CaliberStrip';

interface Props {
  rows: FunnelRow[];
  reportId?: number | null;
}

type NumericKey = 'students' | 'classedLast2' | 'classedLast1' | 'renewed';
type ListFilter = 'all' | 'renewed' | 'pending' | 'priority';

function sumKnown(rows: FunnelRow[], key: NumericKey): number | null {
  const values = rows.map(r => r[key]).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) : null;
}

const LIST_FILTERS: { key: ListFilter; label: string; hint: string }[] = [
  { key: 'all', label: '全部', hint: '分母里的每一名学生' },
  { key: 'renewed', label: '已续费', hint: '本月是否续费 = 是' },
  { key: 'pending', label: '未续费', hint: '本月是否续费 = 否' },
  { key: 'priority', label: '近 1 月有课消 · 未续', hint: '还有老师在上课却没续，先打这批' },
];

const PAGE_SIZE = 20;

/**
 * 续生率看板 —— 一名学生一行。
 *
 * 这块看板过去最大的问题是：330 和 225 同时出现且都不标口径。
 * 330 来自教师统计的「学生 × 科目」人次，225 是「续生率-学生明细」去重后的学生数，
 * 续生率只能拿后者当分母（分母必须是人数，不能是人次）。
 * 所以这里把口径写在最上面，并且给出名单：率是结果，名单才是能落地的动作。
 */
export default function FunnelViewEnhanced({ rows, reportId }: Props) {
  const [students, setStudents] = useState<RateStudentRow[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ListFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!reportId) return;
    let cancelled = false;
    setListError(null);
    api.get(`/renewal/analytics/rate-students?reportId=${reportId}`)
      .then((response: unknown) => {
        if (cancelled) return;
        const list = (response as { rows?: RateStudentRow[] }).rows ?? [];
        setStudents(list);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setListError(error instanceof Error ? error.message : '续生率名单加载失败');
      });
    return () => { cancelled = true; };
  }, [reportId]);

  const students_ = sumKnown(rows, 'students');
  const classedLast2 = sumKnown(rows, 'classedLast2');
  const classedLast1 = sumKnown(rows, 'classedLast1');
  const renewed = sumKnown(rows, 'renewed');
  const overallRenewRate = students_ !== null && students_ > 0 && renewed !== null
    ? (renewed / students_) * 100
    : null;

  const pending = students_ !== null && renewed !== null ? students_ - renewed : null;
  // 名单是唯一能看到「谁没续」的来源；接口失败时用聚合值兜底，不显示 0。
  const priorityCount = students.length > 0
    ? students.filter(s => !s.renewed && s.classLast1 > 0).length
    : null;
  const listSum = students.length > 0 ? students.length : null;

  const kpis = [
    { label: '学生基数', value: count(listSum ?? students_), icon: <Users className="h-4 w-4" />, tone: 'brand', hint: '续生率-学生明细 · 每生一行' },
    { label: '本月已续费', value: count(renewed), icon: <CheckCircle2 className="h-4 w-4" />, tone: 'emerald', hint: '「本月是否续费 = 是」的人数' },
    { label: '续生率', value: pct(overallRenewRate), icon: <Activity className="h-4 w-4" />, tone: 'violet', hint: count(renewed) + ' / ' + count(students_) + ' · 分子分母同源' },
    { label: '近 1 月有课消 · 未续', value: count(priorityCount), icon: <PhoneCall className="h-4 w-4" />, tone: 'amber', hint: '最该优先跟进的名单' },
  ];

  const filteredStudents = useMemo(() => {
    const kw = keyword.trim();
    return students.filter(student => {
      if (kw && !student.studentName.includes(kw) && !(student.studentId || '').includes(kw) && !student.managerName.includes(kw)) return false;
      if (filter === 'renewed') return student.renewed;
      if (filter === 'pending') return !student.renewed;
      if (filter === 'priority') return !student.renewed && student.classLast1 > 0;
      return true;
    });
  }, [students, filter, keyword]);

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filteredStudents.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  return (
    <div className="space-y-5">
      <CaliberStrip
        items={[
          { label: '分母', value: '续生率-学生明细', note: '按学生编号去重，一名学生一行' },
          { label: '分子', value: '本月是否续费 = 是', note: '系统里已落续费合同的学生' },
          { label: '与教师统计的差别', value: '330 是「学生×科目」人次', note: '同一学生 2 个科目算 2 人次，不能当人数用' },
          { label: '不看课消的话', value: '上 1/2 月课消是独立指标', note: '不构成阶段漏斗，也不做转化率' },
        ]}
        note="续生率 = 已续费人数 ÷ 学生人数。只要分母换了口径，率值就不可比，所以这里固定用学生明细去重。"
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map(kpi => (
          <div key={kpi.label} className="rounded-xl border border-slate-200/70 bg-white p-4 shadow-card dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between text-slate-400 dark:text-slate-500">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</p>
              {kpi.icon}
            </div>
            <p className={cn(
              'mt-2 text-2xl font-bold tabular-nums',
              kpi.tone === 'emerald' ? 'text-emerald-600' : kpi.tone === 'violet' ? 'text-violet-600' : kpi.tone === 'amber' ? 'text-amber-600' : 'text-slate-800 dark:text-slate-100',
            )}>{kpi.value}</p>
            <p className="mt-1 text-[11px] leading-4 text-slate-400 dark:text-slate-500">{kpi.hint}</p>
          </div>
        ))}
      </div>

      <Card>
        <CardHeader
          title="按学管拆解"
          description="同一分母按学管切开；率低的学管就是需要盯的人"
          icon={<Users className="h-5 w-5" />}
        />
        <CardBody className="p-0">
          {rows.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">暂无续生率明细</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr className="border-b border-slate-200 dark:border-slate-700/60">
                    <th className="px-4 py-3 font-medium">学管</th>
                    <th className="px-4 py-3 text-right font-medium">学生基数</th>
                    <th className="px-4 py-3 text-right font-medium">上 2 月有课消</th>
                    <th className="px-4 py-3 text-right font-medium">上 1 月有课消</th>
                    <th className="px-4 py-3 text-right font-medium">已续费</th>
                    <th className="px-4 py-3 font-medium">续生率</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.map((row, index) => (
                    <tr key={`${row.managerName}:${index}`} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                      <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-200">{row.managerName || '未分配'}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{count(row.students)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{count(row.classedLast2)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{count(row.classedLast1)}</td>
                      <td className="px-4 py-3 text-right tabular-nums font-medium text-slate-700 dark:text-slate-200">{count(row.renewed)}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-2">
                          <span className="tabular-nums text-slate-700 dark:text-slate-200">{pct(row.renewRate)}</span>
                          <span aria-hidden className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <span className="block h-full rounded-full bg-brand-500" style={{ width: Math.min(100, Math.max(0, row.renewRate ?? 0)) + '%' }} />
                          </span>
                        </span>
                      </td>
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
          title="续生率名单"
          description={students.length > 0
            ? `${students.length} 名学生 · 已续 ${count(renewed)} 人 · 未续 ${count(pending)} 人`
            : '每名学生一行，可直接拿去打电话'}
          icon={<UserX className="h-5 w-5" />}
        />
        <CardBody className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {LIST_FILTERS.map(item => (
              <button
                key={item.key}
                type="button"
                title={item.hint}
                onClick={() => { setFilter(item.key); setPage(0); }}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs transition-colors',
                  filter === item.key
                    ? 'border-brand-500 bg-brand-50 font-medium text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                    : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800',
                )}
              >
                {item.label}
                <span className="ml-1 tabular-nums text-slate-400 dark:text-slate-500">
                  {item.key === 'all' ? students.length
                    : item.key === 'renewed' ? students.filter(s => s.renewed).length
                    : item.key === 'pending' ? students.filter(s => !s.renewed).length
                    : students.filter(s => !s.renewed && s.classLast1 > 0).length}
                </span>
              </button>
            ))}
            <label className="ml-auto flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1 dark:border-slate-700">
              <Search className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              <input
                value={keyword}
                onChange={event => { setKeyword(event.target.value); setPage(0); }}
                placeholder="学生 / 学管"
                aria-label="搜索学生或学管"
                className="w-32 bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400 dark:text-slate-200"
              />
            </label>
          </div>

          {listError && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">{listError}</p>
          )}

          {students.length === 0 && !listError ? (
            <EmptyState icon={<CalendarDays className="h-6 w-6" />} title="本批次没有学生明细" description="工作簿缺少「续生率-学生明细」sheet。" />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/50 dark:text-slate-400">
                    <tr className="border-b border-slate-200 dark:border-slate-700/60">
                      <th className="px-4 py-2.5 font-medium">学生</th>
                      <th className="px-4 py-2.5 font-medium">学管</th>
                      <th className="px-4 py-2.5 font-medium">年级</th>
                      <th className="px-4 py-2.5 font-medium">课消产品</th>
                      <th className="px-4 py-2.5 text-right font-medium">报读天数</th>
                      <th className="px-4 py-2.5 text-right font-medium">近 1 月课消</th>
                      <th className="px-4 py-2.5 text-right font-medium">近 2 月课消</th>
                      <th className="px-4 py-2.5 font-medium">续费</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pageRows.map(student => (
                      <tr key={student.sourceRow + ':' + student.studentName} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-200">
                          {student.studentName}
                          {student.studentId && <span className="ml-1.5 text-[11px] text-slate-400 dark:text-slate-500">{student.studentId}</span>}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{student.managerName || '未分配'}</td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{student.grade || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{student.courseProduct || '—'}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">{student.enrollDays === null ? '—' : student.enrollDays}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{student.classLast1 > 0 ? '有' : '无'}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{student.classLast2 > 0 ? '有' : '无'}</td>
                        <td className="px-4 py-2.5">
                          <span className={cn(
                            'inline-flex items-center gap-1 text-xs font-medium',
                            student.renewed ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500',
                          )}>
                            <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', student.renewed ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600')} />
                            {student.renewed ? '已续费' : '未续费'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>第 {safePage + 1} / {totalPages} 页 · 共 {filteredStudents.length} 人</span>
                <span className="flex gap-2">
                  <button type="button" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={safePage === 0}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700">上一页</button>
                  <button type="button" onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))} disabled={safePage >= totalPages - 1}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700">下一页</button>
                </span>
              </div>
            </>
          )}

          <BoardFoot>
            续费状态取自学生明细的「本月是否续费」，不按合同金额推断；名单里出现的学科由「续科率」看板负责，两者不要混算。
          </BoardFoot>
        </CardBody>
      </Card>
    </div>
  );
}
