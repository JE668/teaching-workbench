import { useEffect, useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import { fetchTeacherIncome, type OpsTeacherIncomeOverview, type OpsTeacherIncomeRow } from '../../lib/operations';
import { wan2 as wan } from '../../lib/money';
import TeacherAttributeDialog from './TeacherAttributeDialog';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../ui/TableSort';

function businessDeptOf(row: OpsTeacherIncomeRow): '个性化教学部' | '班课教学部' | '其他' {
  if (row.businessDepartment) return row.businessDepartment;
  if (/个性化/.test(row.lineName)) return '个性化教学部';
  if (/精品课堂|班课|小班/.test(row.lineName)) return '班课教学部';
  return '其他';
}
function personalizedOf(row: OpsTeacherIncomeRow): number {
  return row.personalizedRevenue ?? row.oneOnOne + row.oneToManyExam + row.oneToManyQuality;
}
function classOf(row: OpsTeacherIncomeRow): number {
  return row.classRevenue ?? row.smallClassExam + row.smallClassQuality + row.eliteClass;
}

const yuan = (value: number) =>
  '¥' + value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SOURCE_LABEL: Record<OpsTeacherIncomeRow['groupSource'], string> = {
  manual: '人工设置',
  subject_detail: '教师归属明细',
  department: '按部门名称归类',
  ambiguous: '归属冲突，待确认',
  unclassified: '非科组部门或归属缺失',
};
type Mode = 'month' | 'day';

/** 教师营收。由父级传入财务所选月份并用 key 重置：月汇总和单日明细来自同一张 BI 实时报表。 */
export default function TeacherIncomeBoard({ month }: { month: string }) {
  const [mode, setMode] = useState<Mode>('month');
  const [date, setDate] = useState<string | null>(null);
  const [overview, setOverview] = useState<OpsTeacherIncomeOverview | null>(null);
  const [knownDates, setKnownDates] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [group, setGroup] = useState('全部');
  const [classifyBy, setClassifyBy] = useState<'group' | 'department'>('group');
  const [attrTeacher, setAttrTeacher] = useState<OpsTeacherIncomeRow | null>(null);
  const [groupSort, setGroupSort] = useState<SortState<GroupSortKey> | null>(null);
  const sortedGroups = useMemo(
    () =>
      sortTableRows(overview?.byGroup ?? [], groupSort, {
        group: (row) => row.group,
        oneOnOne: (row) => row.oneOnOne,
        oneToMany: (row) => row.oneToMany,
        smallClass: (row) => row.smallClass,
        total: (row) => row.total,
      }),
    [overview, groupSort],
  );
  const departments = useMemo(() => {
    const map = new Map<string, { count: number; total: number; personalized: number; classRevenue: number }>();
    for (const row of overview?.rows ?? []) {
      const name = businessDeptOf(row);
      const item = map.get(name) ?? { count: 0, total: 0, personalized: 0, classRevenue: 0 };
      item.count += 1;
      item.total += row.total;
      item.personalized += personalizedOf(row);
      item.classRevenue += classOf(row);
      map.set(name, item);
    }
    return ['个性化教学部', '班课教学部', '其他']
      .filter((name) => map.has(name))
      .map((name) => ({ name, ...map.get(name)! }));
  }, [overview]);

  useEffect(() => {
    if (mode === 'day' && !date) {
      setOverview(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOverview(null);
    fetchTeacherIncome(month, mode === 'day' ? date : null)
      .then((next) => {
        if (cancelled) return;
        setOverview(next);
        setKnownDates(next.dates);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '教师营收读取失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // knownDates 只用于保留月视图的日期列表，不参与请求。
  }, [month, mode, date, reload]);

  function chooseClassify(next: 'group' | 'department') {
    setClassifyBy(next);
    setGroup('全部');
  }
  function chooseMonth() {
    setMode('month');
    setDate(null);
    setGroup('全部');
  }
  function chooseDay(nextDate?: string) {
    setMode('day');
    setGroup('全部');
    setDate(nextDate ?? knownDates[0] ?? null);
  }

  return (
    <section aria-label="教师营收" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">教师营收 · 老师与科组</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            BI
            实时教师报表：按老师所上课程的学生扣费归属为机构营收，不是教师个人薪资；可下钻到单个科组、单日和单个老师。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'month' && overview && (
            <div
              className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700"
              role="group"
              aria-label="教师归类方式"
            >
              <button
                type="button"
                aria-pressed={classifyBy === 'group'}
                onClick={() => chooseClassify('group')}
                className={
                  'rounded-md px-3 py-1.5 text-xs ' +
                  (classifyBy === 'group'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300')
                }
              >
                按科组
              </button>
              <button
                type="button"
                aria-pressed={classifyBy === 'department'}
                onClick={() => chooseClassify('department')}
                className={
                  'rounded-md px-3 py-1.5 text-xs ' +
                  (classifyBy === 'department'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300')
                }
              >
                按业务部门
              </button>
            </div>
          )}
          <div
            className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700"
            role="group"
            aria-label="教师营收时间粒度"
          >
            <button
              type="button"
              aria-pressed={mode === 'month'}
              onClick={chooseMonth}
              className={
                'rounded-md px-3 py-1.5 text-xs ' +
                (mode === 'month'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300')
              }
            >
              月汇总
            </button>
            <button
              type="button"
              aria-pressed={mode === 'day'}
              onClick={() => chooseDay()}
              className={
                'rounded-md px-3 py-1.5 text-xs ' +
                (mode === 'day'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300')
              }
            >
              按日
            </button>
          </div>
          {mode === 'day' && knownDates.length > 0 && (
            <select
              aria-label="选择教师营收日期"
              value={date ?? ''}
              onChange={(event) => {
                setGroup('全部');
                setDate(event.target.value);
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {knownDates.map((day) => (
                <option key={day} value={day}>
                  {day}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {loading && (
        <div
          role="status"
          className="rounded-2xl border border-slate-200 px-4 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400"
        >
          正在读取教师营收…
        </div>
      )}
      {!loading && error && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300"
        >
          <p>{error}</p>
          <button type="button" onClick={() => setReload((n) => n + 1)} className="mt-2 text-xs font-medium underline">
            重新读取
          </button>
        </div>
      )}
      {!loading && !error && mode === 'day' && !date && (
        <div className="rounded-xl border border-slate-200 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          这个月还没有逐日的教师营收记录。
        </div>
      )}
      {!loading && !error && overview && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <KpiCard
              label={overview.date ? overview.date + ' 教师营收' : overview.month + ' 教师营收'}
              value={wan(overview.total)}
              tone="sky"
              hint="参与统计的老师所上课程学生实际扣费；与财务小计分开。"
            />
            <KpiCard
              label="报表内的授课老师"
              value={overview.teacherCount + ' 位'}
              tone="violet"
              hint={
                overview.date ? '单日有营收记录的老师，含 0 营收老师' : '本月教师报表返回的全部老师，含本月暂无营收记录'
              }
            />
            <KpiCard
              label="报表最近入库"
              value={overview.fetchedAt ? overview.fetchedAt.slice(0, 10) : '—'}
              tone="emerald"
              hint={
                overview.date
                  ? '已同步的本月可查日期 ' + overview.dates.length + ' 天'
                  : 'BI 实时报表按本次同步的快照展示'
              }
            />
          </div>
          <p
            role="note"
            className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300"
          >
            {overview.scopeNote} {!overview.date && overview.dates.length === 0 ? '本月暂时没有逐日营收记录。' : ''}
          </p>
          {mode === 'month' && (
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">业务部门与课程类型拆分</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                个性化 = 1对1 + 1对多；班课 = 小班 + 精英班。老师属性优先，未设置时按 BI
                业务线自动归类，不改原始营收数据。
              </p>
              <div className="mt-2 overflow-x-auto">
                <table
                  data-testid="teacher-business-table"
                  className="table-enhance w-full min-w-[540px] text-left text-xs"
                >
                  <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    <tr>
                      <th className="px-2 py-2 font-medium">业务部门</th>
                      <th className="px-2 py-2 text-right font-medium">个性化营收</th>
                      <th className="px-2 py-2 text-right font-medium">班课营收</th>
                      <th className="px-2 py-2 text-right font-medium">其他</th>
                      <th className="px-2 py-2 text-right font-medium">营收合计</th>
                      <th className="px-2 py-2 text-right font-medium">老师数</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {departments.map((item) => (
                      <tr key={item.name}>
                        <td className="px-2 py-2.5 font-medium">{item.name}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{yuan(item.personalized)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{yuan(item.classRevenue)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          {yuan(item.total - item.personalized - item.classRevenue)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{yuan(item.total)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{item.count} 位</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {classifyBy === 'group' ? (
            <div className="flex flex-wrap gap-2" aria-label="按科组筛选老师">
              <button
                type="button"
                onClick={() => setGroup('全部')}
                aria-pressed={group === '全部'}
                className={
                  'rounded-lg border px-3 py-2 text-left text-xs ' +
                  (group === '全部'
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')
                }
              >
                <span className="block font-semibold">全部科组</span>
                <span className="mt-1 block tabular-nums">
                  {wan(overview.total)} · {overview.teacherCount} 位
                </span>
              </button>
              {overview.byGroup.map((item) => (
                <button
                  key={item.group}
                  type="button"
                  onClick={() => setGroup(group === item.group ? '全部' : item.group)}
                  aria-pressed={group === item.group}
                  className={
                    'rounded-lg border px-3 py-2 text-left text-xs ' +
                    (group === item.group
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')
                  }
                >
                  <span className="block font-semibold">{item.group}</span>
                  <span className="mt-1 block tabular-nums">
                    {wan(item.total)} · {item.share === null ? '—' : item.share.toFixed(2) + '%'} · {item.teachers} 位
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2" aria-label="按业务部门筛选老师">
              <button
                type="button"
                onClick={() => setGroup('全部')}
                aria-pressed={group === '全部'}
                className={
                  'rounded-lg border px-3 py-2 text-left text-xs ' +
                  (group === '全部'
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')
                }
              >
                <span className="block font-semibold">全部部门</span>
                <span className="mt-1 block tabular-nums">
                  {wan(overview.total)} · {overview.teacherCount} 位
                </span>
              </button>
              {departments.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => setGroup(group === item.name ? '全部' : item.name)}
                  aria-pressed={group === item.name}
                  className={
                    'rounded-lg border px-3 py-2 text-left text-xs ' +
                    (group === item.name
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')
                  }
                >
                  <span className="block font-semibold">{item.name}</span>
                  <span className="mt-1 block tabular-nums">
                    {wan(item.total)} · {item.count} 位
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card>
              <CardBody>
                <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">科组营业收入构成</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  教师归属明细优先；缺失才按部门名称归类，冲突单列，不靠猜。
                </p>
                <div className="mt-3 overflow-x-auto">
                  <table
                    data-testid="teacher-group-table"
                    className="table-enhance w-full min-w-[420px] text-left text-xs"
                  >
                    <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      <tr>
                        <SortHeader
                          label="科组"
                          sortKey="group"
                          sort={groupSort}
                          onSort={(key) => setGroupSort((prev) => nextSort(prev, key, 'asc'))}
                          className="px-2 py-2"
                        />
                        <SortHeader
                          label="1对1"
                          sortKey="oneOnOne"
                          sort={groupSort}
                          align="right"
                          onSort={(key) => setGroupSort((prev) => nextSort(prev, key, 'desc'))}
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="1对多"
                          sortKey="oneToMany"
                          sort={groupSort}
                          align="right"
                          onSort={(key) => setGroupSort((prev) => nextSort(prev, key, 'desc'))}
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="小班"
                          sortKey="smallClass"
                          sort={groupSort}
                          align="right"
                          onSort={(key) => setGroupSort((prev) => nextSort(prev, key, 'desc'))}
                          className="px-2 py-2 text-right"
                        />
                        <SortHeader
                          label="合计"
                          sortKey="total"
                          sort={groupSort}
                          align="right"
                          onSort={(key) => setGroupSort((prev) => nextSort(prev, key, 'desc'))}
                          className="px-2 py-2 text-right"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {sortedGroups.map((item) => (
                        <tr key={item.group}>
                          <td className="px-2 py-2.5 font-medium text-slate-700 dark:text-slate-200">{item.group}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{yuan(item.oneOnOne)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{yuan(item.oneToMany)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{yuan(item.smallClass)}</td>
                          <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{yuan(item.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t-2 border-slate-200 font-semibold dark:border-slate-700">
                      <tr>
                        <td className="px-2 py-2.5">合计</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          {yuan(overview.byGroup.reduce((s, g) => s + g.oneOnOne, 0))}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          {yuan(overview.byGroup.reduce((s, g) => s + g.oneToMany, 0))}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          {yuan(overview.byGroup.reduce((s, g) => s + g.smallClass, 0))}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{yuan(overview.total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">老师营收排行</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  按营收从高到低；点上方科组卡片可筛选。{group !== '全部' ? ' 当前只看 ' + group + '。' : ''}
                </p>
                <TeacherTable
                  rows={overview.rows.filter(
                    (row) =>
                      group === '全部' ||
                      (classifyBy === 'group' ? row.group === group : businessDeptOf(row) === group),
                  )}
                  onEdit={setAttrTeacher}
                />
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  本页教师营收合计与财务营业收入分别来自教师实时报表、财务月度报表，范围不同，不应当作对账差额。
                </p>
              </CardBody>
            </Card>
          </div>
        </>
      )}
      {attrTeacher && (
        <TeacherAttributeDialog
          teacher={attrTeacher}
          onClose={() => setAttrTeacher(null)}
          onSaved={() => {
            setAttrTeacher(null);
            setReload((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

type GroupSortKey = 'group' | 'oneOnOne' | 'oneToMany' | 'smallClass' | 'total';
type TeacherSortKey = 'teacher' | 'group' | 'dept' | 'oneOnOne' | 'oneToMany' | 'smallClass' | 'elite' | 'total';

function TeacherTable({ rows, onEdit }: { rows: OpsTeacherIncomeRow[]; onEdit: (row: OpsTeacherIncomeRow) => void }) {
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<SortState<TeacherSortKey> | null>(null);
  const visible = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const filtered = kw
      ? rows.filter((row) =>
          [row.teacherName, row.teacherNo, row.group, row.department, row.campus, businessDeptOf(row)].some((value) =>
            String(value ?? '')
              .toLowerCase()
              .includes(kw),
          ),
        )
      : rows;
    return sortTableRows(filtered, sort, {
      teacher: (row) => row.teacherName,
      group: (row) => row.group,
      dept: (row) => businessDeptOf(row),
      oneOnOne: (row) => row.oneOnOne,
      oneToMany: (row) => row.oneToManyExam + row.oneToManyQuality,
      smallClass: (row) => row.smallClassExam + row.smallClassQuality,
      elite: (row) => row.eliteClass,
      total: (row) => row.total,
    });
  }, [rows, keyword, sort]);

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜老师 / 工号 / 科组 / 部门"
          aria-label="筛选教师营收明细"
          className="min-w-[220px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        />
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          筛出 {visible.length} / {rows.length} 位老师 · 点表头排序
        </span>
        {keyword && (
          <button
            type="button"
            onClick={() => setKeyword('')}
            className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
          >
            清空搜索
          </button>
        )}
      </div>
      <div className="mt-2 overflow-auto max-h-[560px] rounded-lg border border-slate-100 dark:border-slate-800">
        <table aria-label="教师营收明细" className="table-enhance w-full min-w-[760px] text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
            <tr>
              <SortHeader
                label="老师"
                sortKey="teacher"
                sort={sort}
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
                className="px-2 py-2"
              />
              <SortHeader
                label="科组 / 依据"
                sortKey="group"
                sort={sort}
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
                className="px-2 py-2"
              />
              <SortHeader
                label="业务部门 / 属性"
                sortKey="dept"
                sort={sort}
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
                className="px-2 py-2"
              />
              <SortHeader
                label="1对1"
                sortKey="oneOnOne"
                sort={sort}
                align="right"
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                className="px-2 py-2 text-right"
              />
              <SortHeader
                label="1对多"
                sortKey="oneToMany"
                sort={sort}
                align="right"
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                className="px-2 py-2 text-right"
              />
              <SortHeader
                label="小班"
                sortKey="smallClass"
                sort={sort}
                align="right"
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                className="px-2 py-2 text-right"
              />
              <SortHeader
                label="精英班"
                sortKey="elite"
                sort={sort}
                align="right"
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                className="px-2 py-2 text-right"
              />
              <SortHeader
                label="营收合计"
                sortKey="total"
                sort={sort}
                align="right"
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                className="px-2 py-2 text-right"
              />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {visible.map((row) => (
              <tr key={row.teacherId}>
                <td className="px-2 py-2.5">
                  <div className="font-medium text-slate-700 dark:text-slate-200">{row.teacherName}</div>
                  <div className="text-[11px] text-slate-500">
                    {row.teacherNo || '无工号'}
                    {row.lineName ? ' · ' + row.lineName : ''}
                  </div>
                </td>
                <td className="px-2 py-2.5">
                  <div className="font-medium text-slate-600 dark:text-slate-300">{row.group}</div>
                  <div className="text-[11px] text-slate-500" title={SOURCE_LABEL[row.groupSource]}>
                    {SOURCE_LABEL[row.groupSource]}
                  </div>
                </td>
                <td className="max-w-[220px] whitespace-normal break-words px-2 py-2.5 text-slate-500 dark:text-slate-400">
                  <div>
                    {businessDeptOf(row)} ·{' '}
                    {row.businessDepartmentSource === 'manual'
                      ? '人工设置'
                      : row.businessDepartmentSource === 'line'
                        ? 'BI 业务线'
                        : '未填写'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {row.department || row.campus || '—'}
                    {row.workType ? ' · ' + row.workType : ''}
                  </div>
                  <button
                    type="button"
                    onClick={() => onEdit(row)}
                    aria-label={'设置老师属性 ' + row.teacherName}
                    className="mt-1 text-[11px] font-medium text-sky-600 underline dark:text-sky-400"
                  >
                    设置属性
                  </button>
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">{yuan(row.oneOnOne)}</td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {yuan(row.oneToManyExam + row.oneToManyQuality)}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  {yuan(row.smallClassExam + row.smallClassQuality)}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">{yuan(row.eliteClass)}</td>
                <td className="px-2 py-2.5 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                  {yuan(row.total)}
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                  {rows.length === 0 ? '这个科组在当前时间范围没有授课营收记录。' : '没有符合筛选条件的老师'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
