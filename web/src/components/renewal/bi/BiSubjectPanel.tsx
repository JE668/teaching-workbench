import { useState, useMemo } from 'react';
import {
  BadgeDollarSign,
  CalendarClock,
  CheckCircle2,
  CircleSlash,
  GraduationCap,
  Info,
  MapPin,
  Users,
} from 'lucide-react';
import { Card, CardBody } from '../../ui/Card';
import { InlineEmpty } from '../../ui/InlineEmpty';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../../ui/TableSort';
import KpiCard from '../KpiCard';
import {
  count,
  SUBJECT_COLOR_META,
  subjectColorMeta,
  type RateStudentRow,
  type SubjectRenewalRow,
} from '../../../lib/renewal';
import { CompareBars, ColumnAxis, Heatmap, StackedColumns, BiStat, type StackItem } from './BiCharts';
import type { DrillPayload } from './DrillDrawer';
import {
  BiOverview,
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
  GREEN,
  GRAY,
  PURPLE,
  SKY,
  GROUP_TONE,
  BiTeacherRow,
  MissingSubjectRenewalRow,
  PAGE_SIZE,
} from './biShared';

/** 续生率：预存与未预存的转化差，是这块板最该被看见的一行。 */
/** 续科率：紫 / 绿不是两个率，是两种「已续」的证据强度。 */
export function SubjectPanel({
  data,
  rows,
  students,
  missingRenewed,
  loading,
  onDrill,
}: {
  data: BiOverview;
  rows: SubjectRenewalRow[];
  students: RateStudentRow[];
  missingRenewed: MissingSubjectRenewalRow[];
  loading: boolean;
  onDrill: (payload: DrillPayload) => void;
}) {
  const { subject, deposit } = data;
  const rate = subject.courses > 0 ? (subject.purple / subject.courses) * 100 : null;
  const [group, setGroup] = useState('all');
  const [teacher, setTeacher] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(0);
  const [teacherSort, setTeacherSort] = useState<'rate' | 'courses' | 'leak'>('rate');
  /** 续生已续 · 续科未录：按学生 / 科目 / 老师筛；默认仍是剩余课时从高到低 */
  const [missingKeyword, setMissingKeyword] = useState('');
  const [missingSubject, setMissingSubject] = useState('all');
  const [missingSort, setMissingSort] = useState<
    SortState<'student' | 'subject' | 'teacher' | 'hours' | 'manager' | 'status'>
  >({ key: 'hours', dir: 'desc' });
  /** 科次明细的列排序；null 保持接口原始顺序 */
  const [detailSort, setDetailSort] = useState<SortState<
    'student' | 'subject' | 'teacher' | 'manager' | 'hours' | 'state'
  > | null>(null);

  const depositIds = useMemo(() => new Set(deposit.matchedIds ?? []), [deposit.matchedIds]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((row) => {
      if (row.subjectGroup) set.add(row.subjectGroup);
    });
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [rows]);
  const groupOrder = useMemo(() => (subject.byGroup ?? []).map((item) => item.group), [subject.byGroup]);
  const subjectGroupLabel = (row: SubjectRenewalRow) => (row.subjectGroup ?? '').trim() || '未标注科组';
  const campusLabel = (row: SubjectRenewalRow) => (row.campus ?? '').trim() || '未识别校区';
  const subjectGradeColumns = useMemo(
    () => [...new Set(rows.map((row) => row.grade ?? '未知年级'))].sort((a, b) => gradeRank(a) - gradeRank(b)),
    [rows],
  );
  const groupHoursHeat = useMemo(
    () =>
      buildCrossMatrix(
        rows.map((row) => ({
          row: subjectGroupLabel(row),
          col: hoursBucket(row.remainingHours || 0),
          hit: row.color === 'purple',
        })),
        groupOrder,
        HOUR_COLUMNS,
      ),
    [rows, groupOrder],
  );
  const groupGradeHeat = useMemo(
    () =>
      buildCrossMatrix(
        rows.map((row) => ({ row: subjectGroupLabel(row), col: row.grade ?? '未知年级', hit: row.color === 'purple' })),
        groupOrder,
        subjectGradeColumns,
      ),
    [rows, groupOrder, subjectGradeColumns],
  );
  const campusOrder = useMemo(() => {
    const order = (subject.byCampus ?? []).map((item) => item.campus);
    const seen = new Set(order);
    rows.forEach((row) => {
      const label = campusLabel(row);
      if (!seen.has(label)) {
        seen.add(label);
        order.push(label);
      }
    });
    return order;
  }, [subject.byCampus, rows]);
  const campusGroupHeat = useMemo(
    () =>
      buildCrossMatrix(
        rows.map((row) => ({ row: campusLabel(row), col: subjectGroupLabel(row), hit: row.color === 'purple' })),
        campusOrder,
        groupOrder,
      ),
    [rows, campusOrder, groupOrder],
  );
  function drillGroupHeat(kind: 'hours' | 'grade', row: string, col: string) {
    const title = row + ' × ' + col;
    const selected = rows.filter((rowItem) => {
      if (subjectGroupLabel(rowItem) !== row) return false;
      if (kind === 'grade') return (rowItem.grade ?? '未知年级') === col;
      return hoursBucket(rowItem.remainingHours || 0) === col;
    });
    onDrill({ kind: 'subjects', title, subtitle: '续科率科次明细', rows: selected });
  }
  function drillCampusHeat(campus: string, col: string) {
    onDrill({
      kind: 'subjects',
      title: campus + ' × ' + col,
      subtitle: '校区续科率明细',
      rows: rows.filter((row) => campusLabel(row) === campus && subjectGroupLabel(row) === col),
    });
  }

  /** 老师列表跟着科组走：选了科组就只列这个科组的老师，避免选到「数学组 + 英语老师」这种空组合 */
  const teachers = useMemo(() => {
    const stat = new Map<string, number>();
    rows.forEach((row) => {
      if (group !== 'all' && row.subjectGroup !== group) return;
      const name = (row.teacher ?? '').trim();
      if (!name) return;
      stat.set(name, (stat.get(name) ?? 0) + 1);
    });
    return [...stat.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [rows, group]);

  const filtered = useMemo(() => {
    const kw = keyword.trim();
    return rows.filter((row) => {
      if (group !== 'all' && row.subjectGroup !== group) return false;
      if (teacher !== 'all' && row.teacher !== teacher) return false;
      if (kw && !row.studentName.includes(kw) && !(row.studentId ?? '').includes(kw)) return false;
      return true;
    });
  }, [rows, group, teacher, keyword]);

  const sortedDetail = useMemo(
    () =>
      sortTableRows(filtered, detailSort, {
        student: (row) => row.studentName,
        subject: (row) => row.subject ?? '',
        teacher: (row) => row.teacher ?? '',
        manager: (row) => row.manager ?? '',
        hours: (row) => row.remainingHours ?? 0,
        state: (row) => (row.color === 'purple' ? 2 : row.color === 'green' ? 1 : 0),
      }),
    [filtered, detailSort],
  );

  const missingSubjects = useMemo(
    () =>
      [...new Set(missingRenewed.map((row) => row.subject).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, 'zh-CN'),
      ),
    [missingRenewed],
  );
  const missingRows = useMemo(() => {
    const kw = missingKeyword.trim();
    const list = missingRenewed.filter((row) => {
      if (missingSubject !== 'all' && row.subject !== missingSubject) return false;
      if (
        kw &&
        !row.studentName.includes(kw) &&
        !(row.studentId ?? '').includes(kw) &&
        !(row.subject ?? '').includes(kw) &&
        !(row.teacher ?? '').includes(kw)
      )
        return false;
      return true;
    });
    return sortTableRows(list, missingSort, {
      student: (row) => row.studentName || row.studentId,
      subject: (row) => row.subject || '',
      teacher: (row) => row.teacher || '',
      hours: (row) => row.remainingHours ?? 0,
      manager: (row) => row.manager || '',
      status: (row) => row.subjectStatus || '',
    });
  }, [missingRenewed, missingKeyword, missingSubject, missingSort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const visible = sortedDetail.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  const bySubject: StackItem[] = subject.bySubject
    .filter((item) => item.courses > 0 && item.subject !== '其他' && item.subject !== '未知')
    .map((item) => ({
      label: item.subject,
      segments: [
        { label: '紫·该科已续', value: item.purple, color: PURPLE },
        { label: '绿·整生已续', value: item.green, color: GREEN },
        { label: '未续', value: item.none, color: GRAY },
      ],
    }));

  const lowHours = heatColumnMany(data.heatmap.subject, ['0-24 小时']);
  const highHours = heatColumnMany(data.heatmap.subject, ['60-80 小时', '80 小时以上']);
  const foldedGrades = data.heatmap.subject.foldedRows ?? [];

  const subjectGradeItems: StackItem[] = [...subject.byGrade]
    .filter((item) => item.courses > 0 && item.grade !== '其他年级')
    .sort((a, b) => gradeRank(a.grade) - gradeRank(b.grade) || b.courses - a.courses)
    .map((item) => ({
      label: item.grade,
      segments: [
        { label: '紫', value: item.purple, color: PURPLE },
        { label: '绿', value: item.green, color: GREEN },
        { label: '未续', value: item.none, color: GRAY },
      ],
    }));

  /** 老师榜：默认按续科率降序，样本 < 5 科次的排后面且不强调，避免 1 科次 100% 霸榜 */
  const teacherRows = subject.byTeacher ?? [];
  /** 老师续科率的分母统一为名下科次总数，含未知：紫色数 ÷ 科次数，与整体续科率同口径 */
  const teacherBase = (item: BiTeacherRow) => item.courses;
  const centerRate = rate;
  const strongTeachers = teacherRows.filter(
    (item) => teacherBase(item) >= 5 && (item.rate ?? -1) >= (centerRate ?? 0),
  ).length;
  const thinTeachers = teacherRows.filter((item) => teacherBase(item) < 5).length;
  const sortedTeachers = useMemo(() => {
    const list = [...(subject.byTeacher ?? [])];
    const score = (item: BiTeacherRow) => (item.courses >= 5 ? 1 : 0);
    if (teacherSort === 'courses') list.sort((a, b) => b.courses - a.courses || (b.rate ?? -1) - (a.rate ?? -1));
    else if (teacherSort === 'leak') list.sort((a, b) => b.green - a.green || b.courses - a.courses);
    else list.sort((a, b) => score(b) - score(a) || (b.rate ?? -1) - (a.rate ?? -1) || b.courses - a.courses);
    return list;
  }, [subject.byTeacher, teacherSort]);
  const maxTeacherRate = Math.max(1, ...teacherRows.map((item) => item.rate ?? 0));

  function drillTeacher(name: string) {
    onDrill({
      kind: 'subjects',
      title: name + ' · 科次明细',
      subtitle: '老师下钻',
      // 合带的科次在明细里是「甲 / 乙」两个人名，按整串相等去比会把这位老师自己的合带课漏掉
      rows: rows.filter((row) => ((row.teacher ?? '').trim() || '未标注教师').split(' / ').includes(name)),
    });
  }

  function drillSubject(subjectName: string) {
    onDrill({
      kind: 'subjects',
      title: subjectName + ' · 科次明细',
      subtitle: '科目下钻',
      rows: rows.filter((row) => row.subject === subjectName),
    });
  }

  function drillGrade(grade: string) {
    const target = grade === '其他年级' ? foldedGrades : [grade];
    onDrill({
      kind: 'subjects',
      title: grade + ' · 科次明细',
      subtitle: '年级下钻',
      rows: rows.filter((row) => target.includes(row.grade ?? '未知年级')),
    });
  }

  function drillHeat(row: string, col: string) {
    const target = row === '其他年级' ? foldedGrades : [row];
    onDrill({
      kind: 'subjects',
      title: row + ' × ' + col,
      subtitle: '续科率明细',
      rows: rows.filter(
        (item) => target.includes(item.grade ?? '未知年级') && hoursBucket(item.remainingHours || 0) === col,
      ),
    });
  }

  function drillDeposit(label: string) {
    const wantDeposit = label.startsWith('已预存');
    onDrill({
      kind: 'subjects',
      title: label,
      subtitle: '预存口径下钻',
      rows: rows.filter((row) => depositIds.has(row.studentId ?? '') === wantDeposit),
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="涉及学生"
          value={count(subject.students)}
          unit="人"
          tone="brand"
          icon={<Users className="h-4 w-4" />}
          hint={
            '续科率 ' +
            pctOrDash(rate) +
            ' · ' +
            subject.courses +
            ' 科次' +
            (subject.rawRows && subject.rawRows > subject.courses ? '（明细 ' + subject.rawRows + ' 行）' : '')
          }
        />
        <KpiCard
          label="紫 · 该科已续"
          value={count(subject.purple)}
          unit="科次"
          tone="violet"
          icon={<CheckCircle2 className="h-4 w-4" />}
          hint={subject.purpleStudents + ' 名学生至少续了一科'}
        />
        <KpiCard
          label="绿 · 整生已续"
          value={count(subject.green)}
          unit="科次"
          tone="emerald"
          icon={<CheckCircle2 className="h-4 w-4" />}
          hint={'该科未续但整生已续费 · ' + subject.greenStudents + ' 人'}
        />
        <KpiCard
          label="未续科次"
          value={count(subject.none)}
          unit="科次"
          tone="amber"
          icon={<CircleSlash className="h-4 w-4" />}
          hint={subject.unknown > 0 ? '另有未知 ' + subject.unknown + ' 科次，未知不算否' : '未知 0 科次'}
        />
      </div>

      {subject.courses > 0 && subject.purple === 0 ? (
        <div
          data-testid="subject-backfill-hint"
          className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>
            本月续科明细还没回填：0 / {count(subject.courses)}{' '}
            科次为「是」，紫色暂时为空，不代表没续。等公司系统里操作完、重新导出这张表再上传，紫标会自动出现。
          </span>
        </div>
      ) : null}

      <Card data-testid="renewed-unrecorded-subjects">
        <PanelTitle
          title="续生已续 · 续科未录"
          description={
            '续生率表已续、但续科率明细还没有「学生 × 科目」记录 · 共 ' +
            missingRenewed.length +
            ' 条 · 科目 / 老师 / 剩余课时取自最新科目余额与教学记录，补录后这些科次才会进续科率'
          }
          icon={<Info className="h-5 w-5 text-amber-500" />}
        />
        <CardBody className="px-5 pb-4 pt-2">
          {missingRenewed.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              没有待补录的续生已续学生，续科率表与续生率表已对齐。
            </p>
          ) : (
            <>
              <p className="mb-3 rounded-lg border border-amber-100 bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                这些学生在续生率表里已续，但续科率明细里还没有对应科次。按剩余课时从高到低排，可优先处理要分配课时的科目；老师优先取该账号该报表月的逐节考勤，其次取本月课消、排课。
              </p>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <FilterSelect
                  label="科目"
                  value={missingSubject}
                  options={missingSubjects}
                  onChange={setMissingSubject}
                />
                <input
                  value={missingKeyword}
                  onChange={(event) => setMissingKeyword(event.target.value)}
                  placeholder="搜学生 / 科目 / 老师"
                  aria-label="筛选续科未录名单"
                  className="w-48 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                />
                <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">
                  筛出 {missingRows.length} / {missingRenewed.length} 条 · 点表头排序
                </span>
              </div>
              {missingRows.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">没有符合条件的学生</p>
              ) : (
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-white text-[11px] text-slate-500 dark:bg-slate-900">
                      <tr>
                        <SortHeader
                          label="学生"
                          sortKey="student"
                          sort={missingSort}
                          onSort={(key) => setMissingSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2 pr-3"
                        />
                        <SortHeader
                          label="科目"
                          sortKey="subject"
                          sort={missingSort}
                          onSort={(key) => setMissingSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2 pr-3"
                        />
                        <SortHeader
                          label="授课老师"
                          sortKey="teacher"
                          sort={missingSort}
                          onSort={(key) => setMissingSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2 pr-3"
                        />
                        <SortHeader
                          label="剩余课时"
                          sortKey="hours"
                          sort={missingSort}
                          align="right"
                          onSort={(key) => setMissingSort((prev) => nextSort(prev, key, 'desc'))}
                          className="py-2 pr-3 text-right"
                        />
                        <SortHeader
                          label="学管"
                          sortKey="manager"
                          sort={missingSort}
                          onSort={(key) => setMissingSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2 pr-3"
                        />
                        <SortHeader
                          label="科目状态"
                          sortKey="status"
                          sort={missingSort}
                          onSort={(key) => setMissingSort((prev) => nextSort(prev, key, 'asc'))}
                          className="py-2"
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {missingRows.map((row, index) => (
                        <tr
                          key={row.studentId + '|' + row.subject + '|' + index}
                          className="border-b border-slate-100 last:border-0 dark:border-slate-800"
                        >
                          <td className="py-2 pr-3">
                            <span className="font-medium text-slate-700 dark:text-slate-200">
                              {row.studentName || row.studentId}
                            </span>
                            {row.grade ? <span className="ml-1.5 text-[11px] text-slate-500">{row.grade}</span> : null}
                          </td>
                          <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">
                            {row.subject || (
                              <span className="text-amber-600 dark:text-amber-400">未匹配到科目余额</span>
                            )}
                          </td>
                          <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{row.teacher || '—'}</td>
                          <td className="py-2 pr-3 text-right font-medium tabular-nums text-slate-700 dark:text-slate-200">
                            {row.remainingHours === null ? '—' : count(row.remainingHours) + ' h'}
                          </td>
                          <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.manager || '—'}</td>
                          <td className="py-2 text-slate-500 dark:text-slate-400">{row.subjectStatus || '—'}</td>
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

      <SectionHead index="01" title="科组" hint="数学组 / 文科组 / 理综组三块，先看哪个科组在拖，再看细分科目" />
      <div className="grid gap-3 md:grid-cols-3">
        {(subject.byGroup ?? [])
          .filter((item) => item.rows > 0)
          .map((item) => {
            const tone = GROUP_TONE[item.group] ?? SKY;
            return (
              <Card key={item.group}>
                <CardBody className="px-4 pb-4 pt-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{item.group}</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.students} 人 / {count(item.rows)} 科次
                    </span>
                  </div>
                  <div className="mt-2 flex items-end gap-2">
                    <span className="text-2xl font-semibold tabular-nums" style={{ color: tone }}>
                      {pctOrDash(item.rate)}
                    </span>
                    <span className="pb-1 text-[11px] text-slate-500 dark:text-slate-400">
                      紫 {count(item.purple)} · 绿 {count(item.green)} · 未续 {count(item.none)}
                      {item.unknown > 0 ? ' · 未知 ' + item.unknown : ''}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="flex h-full">
                      <div
                        style={{ width: (item.purple / Math.max(1, item.rows)) * 100 + '%', backgroundColor: PURPLE }}
                      />
                      <div
                        style={{ width: (item.green / Math.max(1, item.rows)) * 100 + '%', backgroundColor: GREEN }}
                      />
                      <div className="flex-1" style={{ backgroundColor: GRAY, opacity: 0.35 }} />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onDrill({
                        kind: 'subjects',
                        title: item.group + ' · 科次明细',
                        subtitle: '科组下钻',
                        rows: rows.filter((row) => ((row.subjectGroup ?? '').trim() || '未标注科组') === item.group),
                      })
                    }
                    className="mt-3 text-[11px] font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300"
                  >
                    看这个科组的科次明细 →
                  </button>
                </CardBody>
              </Card>
            );
          })}
      </div>
      {(subject.byGroup ?? []).every((item) => item.group === '未标注科组' || item.rows === 0) && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          科组字段还是空的：这批数据的「科组」列没取到，重新同步 BI 明细后就有三块。
        </p>
      )}

      <SectionHead index="02" title="结构拆解" hint="科目、年级、预存三个切面" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle
            title="按科目"
            description="柱高 = 科次数，柱内拆紫 / 绿 / 未续 · 点柱看科次"
            icon={<CalendarClock className="h-5 w-5 text-slate-500" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            {bySubject.length === 0 ? (
              <InlineEmpty title="还没有科目数据" hint="同步续费批次后，这里会按科目汇总续科率与剩余课时。" />
            ) : (
              <>
                <StackedColumns
                  items={bySubject}
                  topLabels={subject.bySubject
                    .filter((item) => item.courses > 0 && item.subject !== '其他' && item.subject !== '未知')
                    .map((item) => (item.courses > 0 ? Math.round((item.purple / item.courses) * 100) + '%' : null))}
                  onPick={drillSubject}
                />
                <ColumnAxis labels={bySubject.map((item) => item.label)} />
                <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: PURPLE }} />紫 · 该科已续
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: GREEN }} />绿 · 整生已续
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
          <PanelTitle
            title="预存 × 续科"
            description="预存过的学生，单科也在续 · 点一条看科次"
            icon={<BadgeDollarSign className="h-5 w-5 text-sky-500" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            <CompareBars
              rows={[
                {
                  label: '已预存学生的科次',
                  value: subject.depositRate,
                  base: subject.depositCourses,
                  color: SKY,
                  hint: subject.depositRenewed + ' / ' + subject.depositCourses + ' 科次已续',
                },
                {
                  label: '未预存学生的科次',
                  value: subject.otherRate,
                  base: subject.otherCourses,
                  color: GRAY,
                  hint: subject.otherRenewed + ' / ' + subject.otherCourses + ' 科次已续',
                },
              ]}
              onPick={drillDeposit}
            />
            <div className="mt-4 grid grid-cols-2 gap-2">
              <BiStat label="涉及学生" value={count(subject.students)} hint="续科率表去重" />
              <BiStat label="预存覆盖学生" value={count(deposit.matchedStudents)} hint="已支付券 ∩ 续生率" />
            </div>
          </CardBody>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <PanelTitle title="年级分布" description="按科次看哪个年级在续，柱内拆紫 / 绿 / 未续 · 点柱看科次" />
          <CardBody className="px-5 pb-4 pt-2">
            {subjectGradeItems.length === 0 ? (
              <InlineEmpty title="还没有年级数据" />
            ) : (
              <>
                <StackedColumns
                  items={subjectGradeItems}
                  height={150}
                  topLabels={subjectGradeItems.map((item) =>
                    count(item.segments.reduce((sum, seg) => sum + seg.value, 0)),
                  )}
                  onPick={drillGrade}
                />
                <ColumnAxis labels={subjectGradeItems.map((item) => item.label)} />
                <div className="mt-3 flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: PURPLE }} />紫 · 该科已续
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: GREEN }} />绿 · 整生已续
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
          <PanelTitle title="染色规则" description="只有两种颜色，因为只有两种已续的证据" />
          <CardBody className="space-y-3 px-5 pb-4 pt-2 text-sm">
            <div className="flex gap-3 rounded-xl border border-violet-100 bg-violet-50/60 p-3 dark:border-violet-900/40 dark:bg-violet-900/20">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: PURPLE }} />
              <div>
                <p className="font-medium text-violet-800 dark:text-violet-300">紫 · 该科已续</p>
                <p className="mt-0.5 text-xs text-violet-700/80 dark:text-violet-300/80">
                  这名学生这一科「本月是否续科 = 是」。同一学生只要有一科紫，整人记紫（紫压绿）。
                </p>
              </div>
            </div>
            <div className="flex gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3 dark:border-emerald-900/40 dark:bg-emerald-900/20">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: GREEN }} />
              <div>
                <p className="font-medium text-emerald-800 dark:text-emerald-300">绿 · 本科未续，整生已续</p>
                <p className="mt-0.5 text-xs text-emerald-700/80 dark:text-emerald-300/80">
                  这一科没续，但同一学生 ID 在续生率里「本月是否续费 = 是」。联表键是学生 ID，不是姓名。
                </p>
              </div>
            </div>
            <div className="flex gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/40">
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: GRAY }} />
              <div>
                <p className="font-medium text-slate-700 dark:text-slate-200">无色 · 未续</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  两表都没有续的记录。「未知」不是「否」，不染色。
                </p>
              </div>
            </div>
          </CardBody>
        </Card>
      </div>

      <SectionHead index="03" title="交叉视图" hint="课时厚度 × 年级，格子越深越该谈" />
      <Card>
        <PanelTitle
          title="年级 × 剩余课时"
          description="格内是该年级这个课时段的续科率 + 科次数，行尾是该年级整体 · 点一格看科次"
          icon={<CalendarClock className="h-5 w-5 text-slate-500" />}
        />
        <CardBody className="px-5 pb-4 pt-2">
          <Heatmap
            rows={data.heatmap.subject.rows}
            cols={data.heatmap.subject.cols}
            cells={data.heatmap.subject.cells}
            rowTotals={data.heatmap.subject.rowTotals}
            foldedRows={data.heatmap.subject.foldedRows}
            foldedBase={data.heatmap.subject.foldedBase}
            unit="科次"
            caption={data.heatmap.note}
            onPick={drillHeat}
          />
          <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-900/50 dark:text-slate-300">
            {heatVerdict(lowHours, highHours, '科次续科率')}
          </p>
        </CardBody>
      </Card>

      <SectionHead index="03" title="科组交叉分析" hint="科组 × 课时厚度 / 年级 · 点格看科次 · 行尾为科组合计" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card data-testid="group-hours-matrix">
          <PanelTitle
            title="科组 × 剩余课时"
            description="续科率按紫科次 ÷ 科次数，行尾是科组合计 · 点一格看科次"
            icon={<CalendarClock className="h-5 w-5 text-slate-500" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            <Heatmap
              rows={groupHoursHeat.rows}
              cols={groupHoursHeat.cols}
              cells={groupHoursHeat.cells}
              rowTotals={groupHoursHeat.rowTotals}
              unit="科次"
              caption="同科多产品行按原有科次口径展示；余额为空的科次归入 0-24 小时。"
              onPick={(row, col) => drillGroupHeat('hours', row, col)}
            />
          </CardBody>
        </Card>
        <Card data-testid="group-grade-matrix">
          <PanelTitle
            title="科组 × 年级"
            description="按年级拆科组 · 行尾是科组合计 · 点一格看科次"
            icon={<GraduationCap className="h-5 w-5 text-slate-500" />}
          />
          <CardBody className="px-5 pb-4 pt-2">
            <Heatmap
              rows={groupGradeHeat.rows}
              cols={groupGradeHeat.cols}
              cells={groupGradeHeat.cells}
              rowTotals={groupGradeHeat.rowTotals}
              unit="科次"
              caption="按原始明细的科组与年级直接汇总，不摇动中心续科率。"
              onPick={(row, col) => drillGroupHeat('grade', row, col)}
            />
          </CardBody>
        </Card>
      </div>

      <Card data-testid="campus-group-matrix">
        <PanelTitle
          title="校区汇总"
          description="把科次按校区汇总，再拆到科组 · 行尾是该校区合计 · 点一格看科次"
          icon={<MapPin className="h-5 w-5 text-slate-500" />}
        />
        <CardBody className="px-5 pb-4 pt-2">
          {campusGroupHeat.rows.length === 0 ? (
            <InlineEmpty
              title={subject.campusNote || '还没有可汇总的校区数据'}
              hint="校区来自该账号该报表月的逐节考勤，同步后自动匹配。"
            />
          ) : (
            <>
              <Heatmap
                rows={campusGroupHeat.rows}
                cols={campusGroupHeat.cols}
                cells={campusGroupHeat.cells}
                rowTotals={campusGroupHeat.rowTotals}
                unit="科次"
                caption={subject.campusNote}
                onPick={drillCampusHeat}
              />
              <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                紫科次 ÷ 科次总数（含未知科次）；校区来自该账号该报表月已同步的逐节考勤，未匹配的科次归「未识别校区」。
              </p>
            </>
          )}
        </CardBody>
      </Card>

      <SectionHead index="04" title="老师个人续科率" hint="每个老师名下的科次续没续 · 点一行看他的科次" />
      <Card>
        <PanelTitle
          title="老师续科率榜"
          description={
            '共 ' +
            teacherRows.length +
            ' 名老师 · 科次续科率 = 紫科次 ÷ 科次总数（含未知）· 合带的科次每位老师各计 1 · 点一行看科次'
          }
          icon={<Users className="h-5 w-5 text-slate-500" />}
        />
        <CardBody className="px-5 pb-4 pt-2">
          <div className="mb-3 grid gap-2 sm:grid-cols-3">
            <BiStat
              label="高于中心续科率"
              value={count(strongTeachers) + ' 人'}
              hint={'中心 ' + pctOrDash(centerRate) + ' · 只算样本 ≥ 5 科次'}
            />
            <BiStat
              label="样本不足 5 科次"
              value={count(thinTeachers) + ' 人'}
              hint="不上强调色，免得 1 科次 100% 霸榜"
            />
            <BiStat label="绿色漏科" value={count(subject.green)} hint="本科没续但整生已续 · 不计入老师分子" />
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {(
              [
                ['rate', '按续科率'],
                ['courses', '按科次量'],
                ['leak', '按漏科数'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTeacherSort(key)}
                className={
                  'rounded-lg border px-2.5 py-1 text-[11px] font-medium ' +
                  (teacherSort === key
                    ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                    : 'border-slate-200 text-slate-500 hover:border-slate-300 dark:border-slate-700 dark:text-slate-400')
                }
              >
                {label}
              </button>
            ))}
            <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">虚线框 = 样本不足，仅参考</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <th className="py-2 pr-3 font-medium">老师</th>
                  <th className="py-2 pr-3 text-right font-medium">科次</th>
                  <th className="py-2 pr-3 text-right font-medium">紫 · 该科已续</th>
                  <th className="py-2 pr-3 text-right font-medium">绿 · 漏科</th>
                  <th className="py-2 pr-3 text-right font-medium">未续</th>
                  <th className="py-2 pr-3 font-medium">科次续科率</th>
                  <th className="py-2 text-right font-medium">名下学生</th>
                </tr>
              </thead>
              <tbody>
                {sortedTeachers.map((item) => {
                  const base = teacherBase(item);
                  const thin = base < 5;
                  const wide = ((item.rate ?? 0) / maxTeacherRate) * 100;
                  return (
                    <tr
                      key={item.teacher}
                      onClick={() => drillTeacher(item.teacher)}
                      className="cursor-pointer border-b border-slate-50 last:border-0 even:bg-slate-50/40 hover:bg-brand-50/50 dark:border-slate-800/60 dark:even:bg-slate-800/20 dark:hover:bg-brand-900/20"
                    >
                      <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">
                        {item.teacher}
                        {item.teacherNo && (
                          <span className="ml-1 text-[11px] font-normal text-slate-500">{item.teacherNo}</span>
                        )}
                        {thin && (
                          <span className="ml-1 rounded border border-dashed border-slate-300 px-1 text-[11px] font-normal text-slate-500 dark:border-slate-600">
                            样本少
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {item.courses}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums font-medium" style={{ color: PURPLE }}>
                        {item.purple}
                      </td>
                      <td
                        className="py-2 pr-3 text-right tabular-nums"
                        style={{ color: item.green > 0 ? GREEN : undefined }}
                      >
                        {item.green}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-500">
                        {item.none}
                        {item.unknown > 0 ? ' / 未知 ' + item.unknown : ''}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2">
                          <div
                            className={
                              'h-1.5 w-24 overflow-hidden rounded-full ' +
                              (thin
                                ? 'border border-dashed border-slate-300 dark:border-slate-600'
                                : 'bg-slate-100 dark:bg-slate-800')
                            }
                          >
                            {!thin && (
                              <div
                                className="h-full rounded-full"
                                style={{ width: wide + '%', backgroundColor: PURPLE }}
                              />
                            )}
                          </div>
                          <span
                            className={
                              'tabular-nums ' +
                              (thin
                                ? 'text-slate-500 dark:text-slate-400'
                                : 'font-medium text-slate-700 dark:text-slate-200')
                            }
                          >
                            {pctOrDash(item.rate)}
                          </span>
                        </div>
                      </td>
                      <td className="py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {item.renewedStudents} / {item.students}
                      </td>
                    </tr>
                  );
                })}
                {sortedTeachers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      这批数据没有老师字段
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            紫色是这名老师自己那一科续了；绿色是「科没续、但学生整体续了」，说明该科被漏掉，所以绿不计进分子。
            「未知」仍计入科次基数（与页面整体续科率同口径），但不算进紫、绿或未续；读数时请对照科次数一起看。
          </p>
        </CardBody>
      </Card>

      <SectionHead index="05" title="明细清单" hint="每一科次都能追到学生、老师和学管" />
      <Card>
        <PanelTitle
          title="科次明细"
          description={
            '共 ' +
            rows.length +
            ' 个科次 · 学生 × 科目粒度（同科的 1对1 / 1对多 已合并）· 可按科组 / 老师筛，点表头排序'
          }
        />
        <CardBody className="px-5 pb-4 pt-2">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <FilterSelect
              label="科组"
              value={group}
              options={groups}
              onChange={(value) => {
                setGroup(value);
                setPage(0);
                // 切科组后，原老师不在这个科组里就清掉，别让两个筛选叠成空结果
                if (
                  value !== 'all' &&
                  teacher !== 'all' &&
                  !rows.some((row) => row.subjectGroup === value && row.teacher === teacher)
                ) {
                  setTeacher('all');
                }
              }}
            />
            <FilterSelect
              label="老师"
              value={teacher}
              options={teachers}
              onChange={(value) => {
                setTeacher(value);
                setPage(0);
              }}
              hint={group === 'all' ? undefined : '仅 ' + group}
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
            <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">筛出 {filtered.length} 科次</span>
          </div>
          <p className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: SUBJECT_COLOR_META.purple.hex }} />
              名字紫 = 该生有科次已续（紫压绿）
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: SUBJECT_COLOR_META.green.hex }} />
              名字绿 = 本科没续、整生续了
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              行尾圆点是「本科次」自己的结论，和名字颜色可以不同
            </span>
          </p>
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">加载明细…</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <tr className="border-b border-slate-100 dark:border-slate-800">
                      <SortHeader
                        label="学生"
                        sortKey="student"
                        sort={detailSort}
                        onSort={(key) => setDetailSort((prev) => nextSort(prev, key, 'asc'))}
                        className="py-2 pr-3"
                      />
                      <SortHeader
                        label="科组 / 科目"
                        sortKey="subject"
                        sort={detailSort}
                        onSort={(key) => setDetailSort((prev) => nextSort(prev, key, 'asc'))}
                        className="py-2 pr-3"
                      />
                      <SortHeader
                        label="老师"
                        sortKey="teacher"
                        sort={detailSort}
                        onSort={(key) => setDetailSort((prev) => nextSort(prev, key, 'asc'))}
                        className="py-2 pr-3"
                      />
                      <SortHeader
                        label="学管"
                        sortKey="manager"
                        sort={detailSort}
                        onSort={(key) => setDetailSort((prev) => nextSort(prev, key, 'asc'))}
                        className="py-2 pr-3"
                      />
                      <SortHeader
                        label="剩余课时"
                        sortKey="hours"
                        sort={detailSort}
                        align="right"
                        onSort={(key) => setDetailSort((prev) => nextSort(prev, key, 'desc'))}
                        className="py-2 pr-3 text-right"
                      />
                      <SortHeader
                        label="本科次"
                        sortKey="state"
                        sort={detailSort}
                        onSort={(key) => setDetailSort((prev) => nextSort(prev, key, 'desc'))}
                        className="py-2 pl-2"
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => {
                      const nameMeta = subjectColorMeta(row.nameColor);
                      const nameColored = nameMeta !== SUBJECT_COLOR_META.none;
                      return (
                        <tr
                          key={row.studentId + row.subject + row.sourceRow}
                          className="border-b border-slate-50 last:border-0 even:bg-slate-50/40 dark:border-slate-800/60 dark:even:bg-slate-800/20"
                        >
                          <td className="py-2 pr-3 font-medium">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: nameMeta.hex }}
                              />
                              <span
                                style={{ color: nameColored ? nameMeta.hex : undefined }}
                                title={'该生整生结论：' + nameMeta.label}
                                className={nameColored ? '' : 'text-slate-700 dark:text-slate-200'}
                              >
                                {row.studentName}
                              </span>
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">
                            {row.subject ?? '—'}
                            <span className="ml-1 text-[11px] text-slate-500">{row.subjectGroup}</span>
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3 text-slate-500 dark:text-slate-400">
                            {row.teacher}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3 text-slate-500 dark:text-slate-400">
                            {row.manager ?? '—'}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {count(row.remainingHours)}
                          </td>
                          <td className="py-2">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: subjectColorMeta(row.color).hex }}
                              />
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {subjectColorMeta(row.color).label}
                              </span>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {visible.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500 dark:text-slate-400">
                          没有符合条件的科次
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  筛出 {filtered.length} 科次 · 第 {current + 1} / {pageCount} 页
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

      <p className="sr-only">{students.length} 名学生参与续科关联</p>
    </div>
  );
}
