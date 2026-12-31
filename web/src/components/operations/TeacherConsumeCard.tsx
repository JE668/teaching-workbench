import { useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../ui/TableSort';
import { BiStat } from '../renewal/bi/BiCharts';
import BarList from '../renewal/BarList';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import type { OpsTeacherConsumeLive, OpsTeacherConsumeRow } from '../../lib/operations';

function snapshotStamp(value: string | null): string {
  return value ? ' · 快照于 ' + value.slice(0, 16).replace('T', ' ') : '';
}
function hours(value: number): string {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + 'h';
}

interface TeacherConsumeCsvRow extends OpsTeacherConsumeRow {
  month: string;
}
type ConsumeSortKey = 'teacher' | 'group' | 'hours' | 'oneOnOne' | 'oneToMany' | 'students' | 'subjects';

/** 导出当月教师明细；组别/科目合并为文本。 */
export const TEACHER_CONSUME_COLUMNS: CsvColumn<TeacherConsumeCsvRow>[] = [
  { label: '月份', value: (row) => row.month },
  { label: '教师', value: (row) => row.teacher },
  { label: '工号', value: (row) => row.teacherNo },
  { label: '归并科目组', value: (row) => row.groups.join('、') },
  { label: '涉及科目', value: (row) => row.subjects.join('、') },
  { label: '学生课消课时', value: (row) => row.hours },
  { label: '其中1对1课时', value: (row) => row.oneOnOneHours },
  { label: '其中1对多学生课时', value: (row) => row.oneToManyHours },
  { label: '覆盖学生数', value: (row) => row.students },
];

/**
 * 教师课消月度卡：读 BI 个性化辅导科次明细（学生×科目×教师）。
 * 关键边界是学生课时；1对1 可视为教师实际授课时长，1对多及未标明产品不折算。
 */
export default function TeacherConsumeCard({
  teacherConsume,
  baseName,
}: {
  teacherConsume: OpsTeacherConsumeLive;
  baseName?: string;
}) {
  const months = teacherConsume.months;
  const initialMonth =
    teacherConsume.latestMonth && months.some((month) => month.month === teacherConsume.latestMonth)
      ? teacherConsume.latestMonth
      : (months[0]?.month ?? '');
  const [pickedMonth, setPickedMonth] = useState(initialMonth);
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<SortState<ConsumeSortKey> | null>(null);
  const active = months.find((month) => month.month === pickedMonth) ?? months[0];
  const visibleRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const filtered = (active?.rows ?? []).filter(
      (row) =>
        !kw ||
        [row.teacher, row.teacherNo, ...row.groups, ...row.subjects].some((value) =>
          String(value ?? '')
            .toLowerCase()
            .includes(kw),
        ),
    );
    return sortTableRows(filtered, sort, {
      teacher: (row) => row.teacher,
      group: (row) => row.groups.join('、'),
      hours: (row) => row.hours,
      oneOnOne: (row) => row.oneOnOneHours,
      oneToMany: (row) => row.oneToManyHours,
      students: (row) => row.students,
      subjects: (row) => row.subjects.join('、'),
    });
  }, [active, keyword, sort]);
  if (!active) {
    return (
      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">教师课消课时（月度明细）</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{teacherConsume.note}</p>
          <p className="py-5 text-center text-sm text-slate-500 dark:text-slate-400">
            暂无教师课消明细快照；完成「月度数据」同步后显示。
          </p>
        </CardBody>
      </Card>
    );
  }
  const exportRows: TeacherConsumeCsvRow[] = active.rows.map((row) => ({ ...row, month: active.month }));
  const maxGroup = Math.max(...active.byGroup.map((group) => group.hours), 1);
  const groupRows = active.byGroup.map((group) => ({
    label: group.group,
    value: hours(group.hours) + ' · ' + group.share.toFixed(1) + '%',
    rawValue: group.hours,
    ratio: (Math.max(0, group.hours) / maxGroup) * 100,
    hint: group.teachers + ' 位教师',
  }));
  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">教师课消课时（月度明细）</h3>
            <p className="mt-0.5 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {teacherConsume.note}
              {snapshotStamp(active.fetchedAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="按月份查看教师课消"
              value={active.month}
              onChange={(event) => setPickedMonth(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {months.map((month) => (
                <option key={month.month} value={month.month}>
                  {month.month}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  (baseName ? baseName + '-' : '') + '教师课消-' + active.month,
                  TEACHER_CONSUME_COLUMNS,
                  exportRows,
                )
              }
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              导出教师课消明细
            </button>
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <BiStat
            label="学生课消课时合计"
            value={hours(active.hours)}
            tone="sky"
            hint={active.teachers + ' 位教师 · ' + active.students + ' 名学生'}
          />
          <BiStat
            label="1对1 学生课时"
            value={hours(active.oneOnOneHours)}
            tone="emerald"
            hint="等于 1对1 教师实际授课时长"
          />
          <BiStat
            label="1对多 学生课时"
            value={hours(active.oneToManyHours)}
            tone="amber"
            hint="班额未提供，不等于教师授课时长"
          />
        </div>
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
          <div>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">科目归组课时</p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              按所授科目归并，用于看课时结构，不是教师组织架构。
            </p>
            <div className="mt-2">
              <BarList rows={groupRows} compact />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              教师课消明细（{active.rows.length} 位）
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              按学生课消课时降序；1对多单列学生课时，不当作教师授课时长；点表头可改排序。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜教师 / 工号 / 科目组 / 科目"
                aria-label="筛选教师课消明细"
                className="min-w-[220px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-500 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                筛出 {visibleRows.length} / {active.rows.length} 位 · 点表头排序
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
            <div className="mt-2 max-h-96 overflow-auto rounded-xl border border-slate-100 dark:border-slate-800">
              <table aria-label="教师课消明细" className="table-enhance w-full min-w-[720px] text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                  <tr>
                    <SortHeader
                      label="教师"
                      sortKey="teacher"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
                      className="px-3 py-2"
                    />
                    <SortHeader
                      label="归并科目组"
                      sortKey="group"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
                      className="px-3 py-2"
                    />
                    <SortHeader
                      label="学生课消"
                      sortKey="hours"
                      sort={sort}
                      align="right"
                      onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                      className="px-3 py-2 text-right"
                    />
                    <SortHeader
                      label="1对1"
                      sortKey="oneOnOne"
                      sort={sort}
                      align="right"
                      onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                      className="px-3 py-2 text-right"
                    />
                    <SortHeader
                      label="1对多"
                      sortKey="oneToMany"
                      sort={sort}
                      align="right"
                      onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                      className="px-3 py-2 text-right"
                    />
                    <SortHeader
                      label="覆盖学生"
                      sortKey="students"
                      sort={sort}
                      align="right"
                      onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
                      className="px-3 py-2 text-right"
                    />
                    <SortHeader
                      label="科目"
                      sortKey="subjects"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
                      className="px-3 py-2"
                    />
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => (
                    <tr
                      key={row.teacher + '|' + row.teacherNo}
                      className="border-t border-slate-100 align-top tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300"
                    >
                      <td className="px-3 py-1.5">
                        <div className="font-medium text-slate-700 dark:text-slate-200">{row.teacher}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.teacherNo || '工号未提供'}
                        </div>
                      </td>
                      <td className="px-3 py-1.5">{row.groups.join('、')}</td>
                      <td className="px-3 py-1.5 text-right font-medium text-slate-700 dark:text-slate-200">
                        {hours(row.hours)}
                      </td>
                      <td className="px-3 py-1.5 text-right">{hours(row.oneOnOneHours)}</td>
                      <td className="px-3 py-1.5 text-right">{hours(row.oneToManyHours)}</td>
                      <td className="px-3 py-1.5 text-right">{row.students} 人</td>
                      <td className="px-3 py-1.5">{row.subjects.join('、')}</td>
                    </tr>
                  ))}
                  {visibleRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                        没有符合筛选条件的教师
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
