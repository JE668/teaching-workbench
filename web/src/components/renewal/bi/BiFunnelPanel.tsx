import { useState, useMemo } from 'react';
import {
  Activity,
  BadgeDollarSign,
  CalendarClock,
  CheckCircle2,
  CircleSlash,
  GraduationCap,
  Users,
} from 'lucide-react';
import { Card, CardBody } from '../../ui/Card';
import { InlineEmpty } from '../../ui/InlineEmpty';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../../ui/TableSort';
import KpiCard from '../KpiCard';
import { count, money2, type RateStudentRow, type SubjectRenewalRow } from '../../../lib/renewal';
import { cn } from '../../../lib/utils';
import { CompareBars, ColumnAxis, Donut, Heatmap, StackedColumns, BiStat, type StackItem } from './BiCharts';
import DailyRenewalCard from './DailyRenewalCard';
import type { DrillPayload } from './DrillDrawer';
import {
  BiOverview,
  FilterKey,
  FILTERS,
  FilterSelect,
  SectionHead,
  PanelTitle,
  hoursBucket,
  buildCrossMatrix,
  heatColumnMany,
  heatVerdict,
  HOUR_COLUMNS,
  gradeRank,
  pctOrDash,
  GRAY,
  PURPLE,
  SKY,
  PAGE_SIZE,
} from './biShared';

export function FunnelPanel({
  data,
  students,
  subjectRows,
  loading,
  onDrill,
}: {
  data: BiOverview;
  students: RateStudentRow[];
  subjectRows: SubjectRenewalRow[];
  loading: boolean;
  onDrill: (payload: DrillPayload) => void;
}) {
  const { funnel, deposit } = data;
  const [filter, setFilter] = useState<FilterKey>('all');
  const [keyword, setKeyword] = useState('');
  const [manager, setManager] = useState('all');
  /** 续生榜是否只显示学管名册内的人；默认开，避免非学管部人员混进榜 */
  const [onlyManagers, setOnlyManagers] = useState(true);
  const [page, setPage] = useState(0);
  /** 续费名单的列排序；null 保持接口给的原始顺序 */
  const [studentSort, setStudentSort] = useState<SortState<
    'student' | 'manager' | 'grade' | 'days' | 'last' | 'state'
  > | null>(null);
  /** 已续生余额名单：学管筛选 / 关键词 / 列排序 */
  const [balanceKeyword, setBalanceKeyword] = useState('');
  const [balanceManager, setBalanceManager] = useState('all');
  const [balanceSort, setBalanceSort] = useState<SortState<'student' | 'manager' | 'grade' | 'hours'>>({
    key: 'hours',
    dir: 'desc',
  });

  const managers = useMemo(() => {
    const names = new Set<string>();
    students.forEach((student) => names.add(student.managerName || '未分配'));
    return [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [students]);

  /** 学生 id → 全部科次剩余小时之和，热力图点进来时用来分档 */
  const studentHours = useMemo(() => {
    const map = new Map<string, number>();
    subjectRows.forEach((row) => {
      const id = row.studentId;
      if (!id) return;
      map.set(id, (map.get(id) ?? 0) + (row.remainingHours || 0));
    });
    return map;
  }, [subjectRows]);

  const foldedGrades = data.heatmap.student.foldedRows ?? [];
  const gradeColumns = useMemo(
    () =>
      [...new Set(students.map((student) => student.grade ?? '未知年级'))].sort((a, b) => gradeRank(a) - gradeRank(b)),
    [students],
  );
  const managerRoster = useMemo(() => new Set(funnel.managerRoster ?? []), [funnel.managerRoster]);
  /** 学管名册过滤后的人与列：续生榜默认隐藏非学管，交叉热力图也必须是同一批人，否则人事归属设了还串台。 */
  const scopedManagerStudents = useMemo(
    () =>
      onlyManagers && managerRoster.size > 0
        ? students.filter((student) => managerRoster.has(student.managerName || '未分配'))
        : students,
    [students, onlyManagers, managerRoster],
  );
  const managerColumns = useMemo(
    () =>
      (onlyManagers && managerRoster.size > 0
        ? (funnel.byManager ?? []).filter((row) => managerRoster.has(row.key))
        : (funnel.byManager ?? [])
      ).map((row) => row.key),
    [funnel.byManager, onlyManagers, managerRoster],
  );
  /** 学管 × 剩余课时：只统计能按学生 ID 关联到科次余额的学生；未续/已续与学管续生榜同分母。 */
  const managerHoursHeat = useMemo(
    () =>
      buildCrossMatrix(
        scopedManagerStudents.flatMap((student) => {
          const id = student.studentId ?? '';
          if (!studentHours.has(id)) return [];
          return [
            { row: student.managerName || '未分配', col: hoursBucket(studentHours.get(id) ?? 0), hit: student.renewed },
          ];
        }),
        managerColumns,
        HOUR_COLUMNS,
      ),
    [scopedManagerStudents, studentHours, managerColumns],
  );
  /** 学管 × 年级：看每个学管究竟在哪个年级漏续，不把低年级和毕业年级混成一个人均值。 */
  const managerGradeHeat = useMemo(
    () =>
      buildCrossMatrix(
        scopedManagerStudents.map((student) => ({
          row: student.managerName || '未分配',
          col: student.grade ?? '未知年级',
          hit: student.renewed,
        })),
        managerColumns,
        gradeColumns,
      ),
    [scopedManagerStudents, managerColumns, gradeColumns],
  );
  /** 已续生但名下还有正余额课时：名单交给学管排课/确认分配，零余额不凑数。 */
  const renewedWithHours = useMemo(
    () =>
      students
        .filter((student) => student.renewed && (studentHours.get(student.studentId ?? '') ?? 0) > 0)
        .sort((a, b) => (studentHours.get(b.studentId ?? '') ?? 0) - (studentHours.get(a.studentId ?? '') ?? 0)),
    [students, studentHours],
  );
  const depositIds = useMemo(() => new Set(deposit.matchedIds ?? []), [deposit.matchedIds]);

  const filtered = useMemo(() => {
    const kw = keyword.trim();
    return students.filter((student) => {
      if (kw && !student.studentName.includes(kw) && !(student.studentId ?? '').includes(kw)) return false;
      if (manager !== 'all' && (student.managerName || '未分配') !== manager) return false;
      if (filter === 'renewed') return student.renewed;
      if (filter === 'pending') return !student.renewed;
      if (filter === 'active') return !student.renewed && student.classLast1 > 0;
      return true;
    });
  }, [students, filter, keyword, manager]);

  const sortedStudents = useMemo(
    () =>
      sortTableRows(filtered, studentSort, {
        student: (student) => student.studentName,
        manager: (student) => student.managerName || '未分配',
        grade: (student) => gradeRank(student.grade ?? '未知年级'),
        days: (student) => student.enrollDays,
        last: (student) => student.classLast1,
        state: (student) => (student.renewed ? 1 : 0),
      }),
    [filtered, studentSort],
  );

  const balanceManagers = useMemo(
    () =>
      [...new Set(renewedWithHours.map((student) => student.managerName || '未分配'))].sort((a, b) =>
        a.localeCompare(b, 'zh-CN'),
      ),
    [renewedWithHours],
  );
  /** 已续生·仍有余额：按学管 / 关键词筛，再按列排序；默认仍是余额从高到低。 */
  const balanceRows = useMemo(() => {
    const kw = balanceKeyword.trim();
    const list = renewedWithHours.filter((student) => {
      if (kw && !student.studentName.includes(kw) && !(student.studentId ?? '').includes(kw)) return false;
      if (balanceManager !== 'all' && (student.managerName || '未分配') !== balanceManager) return false;
      return true;
    });
    return sortTableRows(list, balanceSort, {
      student: (student) => student.studentName,
      manager: (student) => student.managerName || '未分配',
      grade: (student) => gradeRank(student.grade ?? '未知年级'),
      hours: (student) => studentHours.get(student.studentId ?? '') ?? 0,
    });
  }, [renewedWithHours, balanceKeyword, balanceManager, balanceSort, studentHours]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const visible = sortedStudents.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  const gradeBuckets = [...funnel.byGrade]
    .filter((grade) => grade.base > 0 && grade.key !== '其他年级')
    .sort((a, b) => gradeRank(a.key) - gradeRank(b.key) || b.base - a.base);
  const gradeItems: StackItem[] = gradeBuckets.map((grade) => ({
    label: grade.key,
    segments: [
      { label: '已续', value: grade.renewed, color: PURPLE },
      { label: '未续', value: grade.base - grade.renewed, color: GRAY },
    ],
  }));

  const pending = funnel.base - funnel.renewed;
  const lowHours = heatColumnMany(data.heatmap.student, ['0-24 小时']);
  const highHours = heatColumnMany(data.heatmap.student, ['60-80 小时', '80 小时以上']);
  const allManagerRows = [...funnel.byManager].sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.base - a.base);
  const managerRows =
    onlyManagers && managerRoster.size > 0
      ? allManagerRows.filter((row) => managerRoster.has(row.key))
      : allManagerRows;
  const hiddenManagerRows = allManagerRows.length - managerRows.length;

  function drillGrade(row: string) {
    const target = row === '其他年级' ? foldedGrades : [row];
    onDrill({
      kind: 'students',
      title: row + ' · 续生明细',
      subtitle: '年级下钻',
      rows: students.filter((student) => target.includes(student.grade ?? '未知年级')),
    });
  }

  function drillHeat(row: string, col: string) {
    const target = row === '其他年级' ? foldedGrades : [row];
    onDrill({
      kind: 'students',
      title: row + ' × ' + col,
      subtitle: '续生率明细',
      rows: students.filter((student) => {
        const id = student.studentId ?? '';
        if (!target.includes(student.grade ?? '未知年级')) return false;
        if (!studentHours.has(id)) return false;
        return hoursBucket(studentHours.get(id) ?? 0) === col;
      }),
    });
  }

  function drillManagerHeat(kind: 'hours' | 'grade', row: string, col: string) {
    onDrill({
      kind: 'students',
      title: row + ' × ' + col,
      subtitle: '续生率明细',
      rows: students.filter((student) => {
        if ((student.managerName || '未分配') !== row) return false;
        if (kind === 'grade') return (student.grade ?? '未知年级') === col;
        const id = student.studentId ?? '';
        return studentHours.has(id) && hoursBucket(studentHours.get(id) ?? 0) === col;
      }),
    });
  }

  function drillManager(name: string) {
    onDrill({
      kind: 'students',
      title: name + ' · 续费名单',
      subtitle: '学管下钻',
      rows: students.filter((student) => (student.managerName || '未分配') === name),
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="学生基数"
          value={count(funnel.base)}
          unit="人"
          tone="brand"
          icon={<Users className="h-4 w-4" />}
          hint="续生率-学生明细去重，不是学生×科目人次"
        />
        <KpiCard
          label="本月已续费"
          value={count(funnel.renewed)}
          unit="人"
          tone="emerald"
          icon={<CheckCircle2 className="h-4 w-4" />}
          hint="本月是否续费 = 是"
        />
        <KpiCard
          label="带生量"
          value={count(funnel.classLast1)}
          unit="人"
          tone="sky"
          icon={<Activity className="h-4 w-4" />}
          hint="上 1 月有课消，这批最该先跟"
        />
        <KpiCard
          label="未续费"
          value={count(pending)}
          unit="人"
          tone="amber"
          icon={<CircleSlash className="h-4 w-4" />}
          hint={
            '占基数 ' +
            pctOrDash(funnel.base > 0 ? (pending / funnel.base) * 100 : null) +
            ' · 近 1 月有课消 ' +
            students.filter((s) => !s.renewed && s.classLast1 > 0).length +
            ' 人'
          }
        />
      </div>

      <SectionHead index="01" title="转化结构" hint="预存 → 续生，同一批学生的两段转化" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle
            title="预存 × 续生"
            description="已支付定金券覆盖的学生与其他学生的本月续生率对比（按学生 ID 匹配）"
            icon={<BadgeDollarSign className="h-5 w-5 text-sky-500" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            <CompareBars
              rows={[
                {
                  label: '已预存学生',
                  value: deposit.matchedRate,
                  base: deposit.matchedStudents,
                  color: SKY,
                  hint: deposit.matchedRenewed + ' / ' + deposit.matchedStudents + ' 人本月续费',
                },
                {
                  label: '未预存学生',
                  value: deposit.nonDepositRate,
                  base: deposit.nonDepositBase,
                  color: GRAY,
                  hint: deposit.nonDepositRenewed + ' / ' + deposit.nonDepositBase + ' 人本月续费',
                },
              ]}
              onPick={(label) => {
                const rows = students.filter(
                  (student) => depositIds.has(student.studentId ?? '') === (label === '已预存学生'),
                );
                onDrill({ kind: 'students', title: label, subtitle: '预存口径下钻', rows });
              }}
            />
            <div className="mt-4 grid grid-cols-3 gap-2">
              <BiStat
                label="已支付定金券"
                value={count(deposit.paidCount) + ' 张'}
                hint={money2(deposit.paidAmount)}
                tone="sky"
              />
              <BiStat
                label="已核销"
                value={count(deposit.usedCount) + ' 张'}
                hint={money2(deposit.usedAmount)}
                tone="emerald"
              />
              <BiStat
                label="券覆盖学生"
                value={count(deposit.matchedStudents) + ' 人'}
                hint={'全量建券 ' + count(deposit.coupons) + ' 张'}
                tone="violet"
              />
            </div>
            <p className="mt-4 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-700 dark:bg-sky-900/20 dark:text-sky-300">
              {deposit.matchedRate !== null && deposit.nonDepositRate !== null
                ? '已预存学生续生率 ' +
                  pctOrDash(deposit.matchedRate) +
                  '（' +
                  deposit.matchedRenewed +
                  ' / ' +
                  deposit.matchedStudents +
                  ' 人），其他学生 ' +
                  pctOrDash(deposit.nonDepositRate) +
                  '（' +
                  deposit.nonDepositRenewed +
                  ' / ' +
                  deposit.nonDepositBase +
                  ' 人）。这是同期观察性对比，不表示预存导致续费；未匹配到学生的已支付券不计入已预存组。'
                : '等待预存与续生率同时有数据后计算覆盖率与续生率对比。'}
            </p>
          </CardBody>
        </Card>

        <Card>
          <PanelTitle
            title="续费结构"
            description={'分母与分子同源：学生明细 ' + count(funnel.base) + ' 人'}
            icon={<Users className="h-5 w-5 text-violet-500" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            <Donut
              data={[
                { label: '已续费', value: funnel.renewed, color: PURPLE },
                { label: '未续费', value: pending, color: GRAY },
              ]}
              centerValue={pctOrDash(funnel.rate)}
              centerLabel="续生率"
              onPick={(label) =>
                onDrill({
                  kind: 'students',
                  title: label + '学生',
                  subtitle: '续费结构下钻',
                  rows: students.filter((student) => student.renewed === (label === '已续费')),
                })
              }
            />
            <div className="mt-4 grid grid-cols-2 gap-2">
              <BiStat label="上 1 月有课消" value={count(funnel.classLast1)} hint="最该先跟的一批" />
              <BiStat label="上 2 月有课消" value={count(funnel.classLast2)} hint="活跃度基准" />
            </div>
          </CardBody>
        </Card>
      </div>

      <SectionHead index="02" title="结构拆解" hint="年级与课时厚度，先看差异，再落到名单" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle
            title="年级分布"
            description="每根柱 = 该年级学生数，柱内拆已续 / 未续 · 点柱看名单"
            icon={<CalendarClock className="h-5 w-5 text-slate-500 dark:text-slate-400" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            {gradeItems.length === 0 ? (
              <InlineEmpty title="还没有年级数据" />
            ) : (
              <>
                <StackedColumns
                  items={gradeItems}
                  topLabels={gradeBuckets.map((grade) => count(grade.base))}
                  onPick={drillGrade}
                />
                <ColumnAxis labels={gradeItems.map((item) => item.label)} />
                <div className="mt-3 flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: PURPLE }} />
                    已续
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: GRAY }} />
                    未续
                  </span>
                </div>
              </>
            )}
          </CardBody>
        </Card>

        <Card>
          <PanelTitle title="学管续生榜" description="按续生率降序 · 默认只显示学管名册 · 点一行看名单" />
          <CardBody className="space-y-3 px-5 pb-4 pt-2">
            {(managerRoster.size > 0 || hiddenManagerRows > 0) && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>名册内 {managerRoster.size} 人</span>
                <button
                  type="button"
                  onClick={() => setOnlyManagers((v) => !v)}
                  className="rounded-md border border-slate-200 px-1.5 py-0.5 font-medium text-slate-500 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  {onlyManagers ? '显示全部人员' : '只看学管'}
                </button>
              </div>
            )}
            {onlyManagers && hiddenManagerRows > 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                已隐藏 {hiddenManagerRows} 位非学管名册人员
              </p>
            )}
            {managerRows.length === 0 && <InlineEmpty title="还没有学管数据" className="py-4" />}
            {managerRows.map((row) => (
              <div
                key={row.key}
                role="button"
                tabIndex={0}
                onClick={() => drillManager(row.key)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') drillManager(row.key);
                }}
                className="cursor-pointer rounded-lg px-1 py-0.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">{row.key}</span>
                  <span className="tabular-nums text-slate-500 dark:text-slate-400">
                    {row.renewed}/{row.base} ·{' '}
                    <span className="font-semibold text-slate-700 dark:text-slate-200">{pctOrDash(row.rate)}</span>
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="chart-bar-x h-full rounded-full"
                    style={{ width: (row.rate ?? 0) + '%', backgroundColor: PURPLE }}
                  />
                </div>
              </div>
            ))}
          </CardBody>
        </Card>
      </div>

      <Card>
        <PanelTitle
          title="年级 × 剩余课时"
          description="格内是续生率 + 学生数，行尾是该年级整体 · 点一格看这批学生"
          icon={<CalendarClock className="h-5 w-5 text-slate-500 dark:text-slate-400" />}
        />
        <CardBody className="px-5 pb-4 pt-2">
          <Heatmap
            rows={data.heatmap.student.rows}
            cols={data.heatmap.student.cols}
            cells={data.heatmap.student.cells}
            rowTotals={data.heatmap.student.rowTotals}
            foldedRows={data.heatmap.student.foldedRows}
            foldedBase={data.heatmap.student.foldedBase}
            unit="人"
            caption={data.heatmap.note}
            onPick={drillHeat}
          />
          <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-900/50 dark:text-slate-300">
            {heatVerdict(lowHours, highHours, '学生续生率')}
          </p>
        </CardBody>
      </Card>

      <SectionHead index="03" title="学管交叉分析" hint="课时厚度 × 年级 · 点任意格看学生名单" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card data-testid="manager-hours-matrix">
          <PanelTitle
            title="学管 × 剩余课时"
            description="格内是续生率 + 学生数，行尾是该学管合计 · 点一格看学生"
            icon={<Users className="h-5 w-5 text-slate-500 dark:text-slate-400" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            <Heatmap
              rows={managerHoursHeat.rows}
              cols={managerHoursHeat.cols}
              cells={managerHoursHeat.cells}
              rowTotals={managerHoursHeat.rowTotals}
              unit="人"
              caption="按学生 ID 汇总该生全部科次余额；分母只算能关联到余额的学生。"
              onPick={(row, col) => drillManagerHeat('hours', row, col)}
            />
          </CardBody>
        </Card>
        <Card data-testid="manager-grade-matrix">
          <PanelTitle
            title="学管 × 年级"
            description="格内是续生率 + 学生数，行尾是该学管合计 · 点一格看学生"
            icon={<GraduationCap className="h-5 w-5 text-slate-500 dark:text-slate-400" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            <Heatmap
              rows={managerGradeHeat.rows}
              cols={managerGradeHeat.cols}
              cells={managerGradeHeat.cells}
              rowTotals={managerGradeHeat.rowTotals}
              unit="人"
              caption="分母是学管名下该年级学生数，和学管续生榜同源。"
              onPick={(row, col) => drillManagerHeat('grade', row, col)}
            />
          </CardBody>
        </Card>
      </div>
      <Card data-testid="renewed-unallocated-list">
        <PanelTitle
          title="已续生 · 仍有余额课时名单"
          description={
            '共 ' + renewedWithHours.length + ' 人 · 按余额课时从高到低 · 点学生看明细，交给学管确认排课或分配'
          }
        />
        <CardBody className="px-5 pb-4 pt-2">
          {renewedWithHours.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">已续生学生暂时没有正余额课时</p>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <FilterSelect
                  label="学管"
                  value={balanceManager}
                  options={balanceManagers}
                  onChange={setBalanceManager}
                />
                <input
                  value={balanceKeyword}
                  onChange={(event) => setBalanceKeyword(event.target.value)}
                  placeholder="搜学生 / 学生ID"
                  aria-label="筛选已续生余额名单"
                  className="w-40 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                />
                <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">
                  筛出 {balanceRows.length} 人 · 点表头排序
                </span>
              </div>
              {balanceRows.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">没有符合条件的学生</p>
              ) : (
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-white text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                      <tr>
                        <SortHeader
                          label="学生"
                          sortKey="student"
                          sort={balanceSort}
                          onSort={(key) => setBalanceSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2 pr-3"
                        />
                        <SortHeader
                          label="学管"
                          sortKey="manager"
                          sort={balanceSort}
                          onSort={(key) => setBalanceSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2 pr-3"
                        />
                        <SortHeader
                          label="年级"
                          sortKey="grade"
                          sort={balanceSort}
                          onSort={(key) => setBalanceSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2 pr-3"
                        />
                        <SortHeader
                          label="剩余课时合计"
                          sortKey="hours"
                          sort={balanceSort}
                          align="right"
                          onSort={(key) => setBalanceSort((prev) => nextSort(prev, key, 'desc'))}
                          className="py-2 text-right"
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {balanceRows.map((student) => (
                        <tr
                          key={(student.studentId ?? '') + student.sourceRow}
                          className="border-b border-slate-50 last:border-0 dark:border-slate-800"
                        >
                          <td className="py-2 pr-3">
                            <button
                              type="button"
                              className="font-medium text-brand-700 hover:underline dark:text-brand-300"
                              onClick={() => drillManager(student.managerName || '未分配')}
                            >
                              {student.studentName}
                            </button>
                          </td>
                          <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">
                            {student.managerName || '未分配'}
                          </td>
                          <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{student.grade ?? '—'}</td>
                          <td className="py-2 text-right font-medium tabular-nums">
                            {count(studentHours.get(student.studentId ?? '') ?? 0)} h
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </CardBody>
      </Card>

      <SectionHead index="04" title="动作清单" hint="率只是结果，名单才是动作" />
      <Card data-testid="renewal-rate-list">
        <PanelTitle title="续费名单" description={'共 ' + students.length + ' 人 · 率只是结果，名单才是动作'} />
        <CardBody className="px-5 pb-4 pt-2">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setFilter(item.key);
                  setPage(0);
                }}
                className={cn(
                  'rounded-full px-3 py-1 text-xs transition-colors',
                  filter === item.key
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300',
                )}
              >
                {item.label}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-2">
              <FilterSelect
                label="学管"
                value={manager}
                options={managers}
                onChange={(value) => {
                  setManager(value);
                  setPage(0);
                }}
              />
              <input
                value={keyword}
                onChange={(event) => {
                  setKeyword(event.target.value);
                  setPage(0);
                }}
                placeholder="搜学生 / 学生ID"
                className="w-40 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
            </div>
          </div>
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">加载名单…</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <tr className="border-b border-slate-100 dark:border-slate-800">
                      <SortHeader
                        label="学生"
                        sortKey="student"
                        sort={studentSort}
                        onSort={(key) => setStudentSort((prev) => nextSort(prev, key, 'asc'))}
                        className="py-2 pr-3"
                      />
                      <SortHeader
                        label="学管"
                        sortKey="manager"
                        sort={studentSort}
                        onSort={(key) => setStudentSort((prev) => nextSort(prev, key, 'asc'))}
                        className="py-2 pr-3"
                      />
                      <SortHeader
                        label="年级"
                        sortKey="grade"
                        sort={studentSort}
                        onSort={(key) => setStudentSort((prev) => nextSort(prev, key, 'asc'))}
                        className="py-2 pr-3"
                      />
                      <SortHeader
                        label="在读天数"
                        sortKey="days"
                        sort={studentSort}
                        align="right"
                        onSort={(key) => setStudentSort((prev) => nextSort(prev, key, 'desc'))}
                        className="py-2 pr-3 text-right"
                      />
                      <SortHeader
                        label="上 1 月课消"
                        sortKey="last"
                        sort={studentSort}
                        align="right"
                        onSort={(key) => setStudentSort((prev) => nextSort(prev, key, 'desc'))}
                        className="py-2 pr-3 text-right"
                      />
                      <SortHeader
                        label="状态"
                        sortKey="state"
                        sort={studentSort}
                        align="right"
                        onSort={(key) => setStudentSort((prev) => nextSort(prev, key, 'desc'))}
                        className="py-2 text-right"
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((student) => (
                      <tr
                        key={(student.studentId ?? '') + student.sourceRow}
                        className="border-b border-slate-50 last:border-0 even:bg-slate-50/40 dark:border-slate-800/60 dark:even:bg-slate-800/20"
                      >
                        <td className="py-2 pr-3">
                          <span className="font-medium text-slate-700 dark:text-slate-200">{student.studentName}</span>
                          <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {student.studentId}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{student.managerName}</td>
                        <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{student.grade ?? '—'}</td>
                        <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                          {count(student.enrollDays)}
                        </td>
                        <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                          {count(student.classLast1)}
                        </td>
                        <td className="py-2">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]',
                              student.renewed
                                ? 'bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
                                : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
                            )}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: student.renewed ? PURPLE : GRAY }}
                            />
                            {student.renewed ? '已续费' : '未续费'}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {visible.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500 dark:text-slate-400">
                          没有符合条件的学生
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  筛出 {filtered.length} 人 · 第 {current + 1} / {pageCount} 页
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={current === 0}
                    onClick={() => setPage(current - 1)}
                    className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    disabled={current >= pageCount - 1}
                    onClick={() => setPage(current + 1)}
                    className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                  >
                    下一页
                  </button>
                </div>
              </div>
            </>
          )}
        </CardBody>
      </Card>

      <div className="mt-5">
        <DailyRenewalCard
          students={students}
          month={data.month ?? null}
          managerFilter={manager}
          onClearManagerFilter={() => {
            setManager('all');
            setPage(0);
          }}
          onDrill={onDrill}
        />
      </div>
    </div>
  );
}

/** 续科率：紫 / 绿不是两个率，是两种「已续」的证据强度。 */
