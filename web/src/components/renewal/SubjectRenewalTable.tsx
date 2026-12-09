import { useMemo, useState } from 'react';
import { Palette, Users, Layers, ListTree } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { cn } from '../../lib/utils';
import { CaliberStrip, BoardFoot } from './CaliberStrip';
import {
  SUBJECT_COLOR_META,
  type SubjectColor,
  type SubjectRenewalOverview,
  type SubjectRenewalRow,
} from '../../lib/renewal';

/**
 * 续科率 · 学生×科目染色看板。
 *
 * 口径（唯一口径，勿在前端重算）：
 *   紫 = 该生该科目本月已续科 —— 科目级事实，永远压过绿
 *   绿 = 该科未续，但该生整月已续费
 *   灰点 = 未续且整月未续（正常待跟进）
 *   「未知」既不是是也不是否，绝不染色，单独计数。
 *   紫色按「学生」判定：只要这个人任一科次续科=是，整人记紫，不能按行数数成「0 人」。
 *
 * 颜色之外一律带 ● 圆点 + 文字标签：色盲用户靠形状也能分辨，不能只靠色。
 */

type Filter = 'all' | SubjectColor | 'unknown';
type RowMode = 'student' | 'course';
type SortKey = 'default' | 'hours-asc' | 'hours-desc' | 'name';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'purple', label: '紫 · 该科已续' },
  { key: 'green', label: '绿 · 整生已续' },
  { key: 'none', label: '未续' },
  { key: 'unknown', label: '续科未知' },
];

const PAGE_SIZE = 50;

const SEGMENT_TONE: Record<string, string> = {
  '0-12小时': 'bg-rose-400/80',
  '12-24小时': 'bg-amber-400/80',
  '24-40小时': 'bg-sky-400/80',
  '40-60小时': 'bg-teal-400/80',
  '60-80小时': 'bg-indigo-400/80',
  '80小时以上': 'bg-violet-400/80',
};

function dotClass(color: SubjectColor): string {
  if (color === 'purple') return 'bg-violet-500';
  if (color === 'green') return 'bg-emerald-600';
  return 'bg-slate-300 dark:bg-slate-600';
}

function nameClass(color: SubjectColor): string {
  if (color === 'purple') return 'text-violet-700 dark:text-violet-300 font-semibold';
  if (color === 'green') return 'text-emerald-700 dark:text-emerald-300 font-semibold';
  return 'text-slate-600 dark:text-slate-300';
}

function fmtHours(value: number | null): string {
  if (value === null) return '—';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function yesNo(value: number | null): string {
  if (value === null) return '未知';
  return value === 1 ? '是' : '否';
}

/** 剩余课时：数字 + 一条按分段着色的小条，0-12 红、80+ 紫，扫表就能看出谁快没了 */
function HoursCell({ row }: { row: SubjectRenewalRow }) {
  const hours = row.remainingHours;
  const pct = hours === null ? 0 : Math.min(100, Math.max(2, (hours / 80) * 100));
  const tone = (row.remainingSegment && SEGMENT_TONE[row.remainingSegment]) || 'bg-slate-300 dark:bg-slate-600';
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span className="tabular-nums font-semibold text-slate-700 dark:text-slate-200">{fmtHours(hours)}</span>
      <span aria-hidden className="h-1 w-8 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <span className={cn('block h-full rounded-full', tone)} style={{ width: pct + '%' }} />
      </span>
    </span>
  );
}

interface StudentGroup {
  key: string;
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  teacher: string;
  color: SubjectColor;
  matchedStudent: boolean;
  studentRenewed: number | null;
  courseRows: SubjectRenewalRow[];
}

/** 一人多科时把「上月科目状态」压成「在读2·停课1」，比空写「多科」有用 */
function statusBreakdown(rows: SubjectRenewalRow[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = row.lastMonthSubjectStatus || '未填';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].map(([key, value]) => key + value).join('·');
}

interface Props {
  overview: SubjectRenewalOverview;
}

export default function SubjectRenewalTable({ overview }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [keyword, setKeyword] = useState('');
  const [mode, setMode] = useState<RowMode>('student');
  const [sort, setSort] = useState<SortKey>('default');
  const [page, setPage] = useState(0);

  const s = overview.summary;

  const filtered = useMemo(() => {
    const kw = keyword.trim();
    return overview.rows.filter((row) => {
      if (kw && !row.studentName.includes(kw) && !row.studentId.includes(kw) && !row.teacher.includes(kw)) return false;
      if (filter === 'all') return true;
      if (filter === 'unknown') return row.subjectRenewed === null;
      return row.color === filter;
    });
  }, [overview.rows, filter, keyword]);

  const courseRows = useMemo(() => {
    const rows = [...filtered];
    if (sort === 'hours-asc') rows.sort((a, b) => (a.remainingHours ?? Infinity) - (b.remainingHours ?? Infinity));
    if (sort === 'hours-desc') rows.sort((a, b) => (b.remainingHours ?? -1) - (a.remainingHours ?? -1));
    if (sort === 'name') rows.sort((a, b) => a.studentName.localeCompare(b.studentName, 'zh-Hans-CN'));
    return rows;
  }, [filtered, sort]);

  const studentGroups = useMemo(() => {
    const map = new Map<string, StudentGroup>();
    for (const row of filtered) {
      const existing = map.get(row.studentId);
      if (existing) {
        existing.courseRows.push(row);
        continue;
      }
      map.set(row.studentId, {
        key: row.studentId,
        studentId: row.studentId,
        studentName: row.studentName,
        grade: row.grade,
        manager: row.manager,
        teacher: row.teacher,
        color: row.color,
        matchedStudent: row.matchedStudent,
        studentRenewed: row.studentRenewed,
        courseRows: [row],
      });
    }
    const groups = [...map.values()];
    if (sort === 'name') groups.sort((a, b) => a.studentName.localeCompare(b.studentName, 'zh-Hans-CN'));
    if (sort === 'hours-asc' || sort === 'hours-desc') {
      const total = (g: StudentGroup) => g.courseRows.reduce((sum, r) => sum + (r.remainingHours ?? 0), 0);
      groups.sort((a, b) => (sort === 'hours-asc' ? total(a) - total(b) : total(b) - total(a)));
    }
    return groups;
  }, [filtered, sort]);

  const totalRows = mode === 'student' ? studentGroups.length : courseRows.length;
  const pageCount = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const sliceStart = safePage * PAGE_SIZE;
  const sliceEnd = sliceStart + PAGE_SIZE;
  const pageCourseRows = courseRows.slice(sliceStart, sliceEnd);
  const pageGroups = studentGroups.slice(sliceStart, sliceEnd);

  const resetPage = (fn: () => void) => { fn(); setPage(0); };

  if (s.rows === 0) {
    return (
      <Card className="h-full">
        <CardHeader title="续科率表格" description="学生×科目 · 紫绿染色" icon={<Palette className="h-5 w-5" />} />
        <CardBody className="p-4">
          <EmptyState
            icon={<Palette className="h-7 w-7" />}
            title="本批次没有续科率科次明细"
            description="工作簿缺少「续科率(5分钟)-科次明细」sheet，或该表没有任何带学生ID的科次行。"
          />
        </CardBody>
      </Card>
    );
  }

  const segments = [
    { key: 'purple', label: '紫 · 该科已续', count: s.purpleRows, bar: 'bg-violet-500', text: 'text-violet-700 dark:text-violet-300' },
    { key: 'green', label: '绿 · 整生已续', count: s.greenRows, bar: 'bg-emerald-600', text: 'text-emerald-700 dark:text-emerald-300' },
    { key: 'none', label: '未续', count: s.noneRows, bar: 'bg-slate-300 dark:bg-slate-600', text: 'text-slate-600 dark:text-slate-300' },
    { key: 'unknown', label: '续科未知', count: s.unknownRows, bar: 'bg-amber-400', text: 'text-amber-700 dark:text-amber-300' },
  ].filter(item => item.count > 0 || item.key !== 'unknown');

  return (
    <div className="space-y-4">
      <CaliberStrip
        items={[
          { label: '一格', value: '一名学生的一个科目', note: '学生×科次；同一科被 1对1 / 1对多 拆成多行时已合并成 1 科次' },
          { label: '紫', value: '该科「本月是否续科 = 是」', note: '科目级事实，优先于绿' },
          { label: '绿', value: '该科未续，但整月已续费', note: '学生级事实，来自续生率的学生明细' },
          { label: '联表键', value: '学生 ID', note: '两张表同源导出，ID 直接对齐，不用姓名' },
        ]}
        note="紫 / 绿是「续科」与「续费」两种不同事实：续科看科目，续费看人。一人多科时，紫色按人算一次，科次条里会重复计入。 "
      />

      {s.purpleRows === 0 && (
        <p className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs leading-5 text-slate-500 dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-400">
          本次导出里「本月是否续科」全部为「否」，所以紫色是 0 —— 这是数据还没回填，不是染色失效。等公司系统里把续科标记打完再导出，紫色就会出现。
        </p>
      )}

      {/* 分段条替代 5 张并列 KPI 卡：一屏说清「308 个科次怎么分布」 */}
      <Card>
        <CardBody className="p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">续科率 · 科次构成</p>
              <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-slate-800 dark:text-slate-100">
                {s.rows} <span className="text-sm font-medium text-slate-400 dark:text-slate-500">科次</span>
                <span className="mx-2 text-slate-200 dark:text-slate-700">/</span>
                {s.students} <span className="text-sm font-medium text-slate-400 dark:text-slate-500">学生</span>
              </p>
            </div>
            <div className="text-right text-xs text-slate-500 dark:text-slate-400">
              <p>{s.multiSubjectStudents} 人多科目 · 已匹配续生率 {s.matchedStudents}/{s.students} 人</p>
              <p className="mt-1 text-slate-400 dark:text-slate-500">凡有一科已续即整人记紫 · 紫按人数另计</p>
              {typeof s.rawRows === 'number' && s.rawRows > s.rows && (
                <p className="mt-1 text-slate-400 dark:text-slate-500" title="同一学生同一科在明细里按产品各占一行，统计上一个科次只算一次">
                  {s.rawRows} 行明细 → {s.rows} 科次（同科 1对1 / 1对多 已合并，剩余课时相加）
                </p>
              )}
            </div>
          </div>
          <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="img" aria-label={segments.map(item => item.label + ' ' + item.count + ' 科次').join('，')}>
            {segments.map(item => (
              <div key={item.key} className={item.bar} style={{ width: (item.count / (s.rows || 1)) * 100 + '%' }} />
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {segments.map(item => (
              <div key={item.key} className={cn(item.count === 0 && 'opacity-50')}>
                <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <span aria-hidden className={cn('h-2 w-2 rounded-full', item.bar)} />
                  {item.label}
                </p>
                <p className={cn('mt-0.5 text-lg font-bold tabular-nums', item.text)}>
                  {item.count}
                  <span className="ml-1 text-[11px] font-normal text-slate-400 dark:text-slate-500">科次</span>
                </p>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>紫 · 已续科的学生 <b className="tabular-nums text-violet-700 dark:text-violet-300">{s.purpleStudents}</b> 人</span>
            <span>绿 · 整月已续费 <b className="tabular-nums text-emerald-700 dark:text-emerald-300">{s.greenStudents}</b> 人</span>
            <span>全月已续费学生合计 <b className="tabular-nums text-slate-700 dark:text-slate-200">{s.renewedStudents}</b> 人</span>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="按科目看续科"
          description="同一批科次按科目切开：哪一科的未续最多，就从哪一科开始谈"
          icon={<Layers className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          {overview.bySubject.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">暂无科目维度数据</p>
          ) : (
            <ul className="space-y-2.5">
              {overview.bySubject.map(item => {
                const total = item.rows || 1;
                return (
                  <li key={item.subject}>
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200">{item.subject}</span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400">
                        {item.rows} 科次
                        <span className="mx-1 text-slate-300 dark:text-slate-600">·</span>
                        <span className="text-violet-600 dark:text-violet-400">紫 {item.purple}</span>
                        <span className="mx-1 text-slate-300 dark:text-slate-600">/</span>
                        <span className="text-emerald-600 dark:text-emerald-400">绿 {item.green}</span>
                        <span className="mx-1 text-slate-300 dark:text-slate-600">/</span>
                        <span className="text-slate-500 dark:text-slate-400">未续 {item.none}</span>
                      </span>
                    </div>
                    <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="bg-violet-500" style={{ width: (item.purple / total) * 100 + '%' }} />
                      <div className="bg-emerald-500" style={{ width: (item.green / total) * 100 + '%' }} />
                      <div className="bg-slate-300 dark:bg-slate-600" style={{ width: (item.none / total) * 100 + '%' }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <BoardFoot>条的宽度按科次占比铺满：紫 = 该科已续，绿 = 整月已续费但该科未续，灰 = 未续且未续费。</BoardFoot>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="续科率表格 · 学生×科目"
          description="紫=该科已续；绿=该科未续但整生已续；只按学生ID联表"
          icon={<Palette className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="染色筛选">
              {FILTERS.map(item => {
                const count = item.key === 'all' ? s.rows
                  : item.key === 'purple' ? s.purpleRows
                    : item.key === 'green' ? s.greenRows
                      : item.key === 'none' ? s.noneRows
                        : s.unknownRows;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => resetPage(() => setFilter(item.key))}
                    aria-pressed={filter === item.key}
                    className={cn(
                      'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                      filter === item.key
                        ? 'bg-brand-600 text-white shadow-soft'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50',
                    )}
                  >
                    {item.label}
                    <span className={cn('ml-1.5 tabular-nums text-[11px]', filter === item.key ? 'text-white/70' : 'text-slate-400 dark:text-slate-500')}>{count}</span>
                  </button>
                );
              })}
            </div>
            <input
              value={keyword}
              onChange={e => resetPage(() => setKeyword(e.target.value))}
              placeholder="搜学生 / 学生ID / 老师"
              aria-label="搜索学生或老师"
              className="w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1 text-xs text-slate-700 dark:text-slate-200 focus:border-brand-400 focus:outline-none"
            />
            <select
              value={sort}
              onChange={e => resetPage(() => setSort(e.target.value as SortKey))}
              aria-label="排序"
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 focus:border-brand-400 focus:outline-none"
            >
              <option value="default">按原表顺序</option>
              <option value="hours-asc">剩余课时少→多</option>
              <option value="hours-desc">剩余课时多→少</option>
              <option value="name">按姓名</option>
            </select>
            <div className="ml-auto flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => resetPage(() => setMode('student'))}
                aria-pressed={mode === 'student'}
                className={cn('rounded-md px-2.5 py-1 font-medium transition-colors', mode === 'student' ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-sm' : 'text-slate-500 dark:text-slate-400')}
              >
                <Users className="mr-1 inline h-3 w-3" aria-hidden />学生聚合
              </button>
              <button
                type="button"
                onClick={() => resetPage(() => setMode('course'))}
                aria-pressed={mode === 'course'}
                className={cn('rounded-md px-2.5 py-1 font-medium transition-colors', mode === 'course' ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-sm' : 'text-slate-500 dark:text-slate-400')}
              >
                <ListTree className="mr-1 inline h-3 w-3" aria-hidden />按科次
              </button>
            </div>
          </div>

          <div className="overflow-auto rounded-lg border border-slate-100 dark:border-slate-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/95 dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th className="px-3 py-1.5 text-[11px] font-normal uppercase tracking-wide text-slate-400" colSpan={mode === 'student' ? 3 : 4}>学生信息</th>
                  <th className="border-l border-slate-200 px-3 py-1.5 text-[11px] font-normal uppercase tracking-wide text-slate-400 dark:border-slate-700/60" colSpan={mode === 'student' ? 2 : 3}>学科信息</th>
                  <th className="border-l border-slate-200 px-3 py-1.5 text-[11px] font-normal uppercase tracking-wide text-slate-400 dark:border-slate-700/60" colSpan={5}>续费状态</th>
                </tr>
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th className="px-3 py-2 font-medium whitespace-nowrap">学生</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">学生ID</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">年级</th>
                  {mode === 'course' && <th className="px-3 py-2 font-medium">老师</th>}
                  <th className="border-l border-slate-200 px-3 py-2 font-medium dark:border-slate-700/60">{mode === 'student' ? '科目 / 老师' : '科目'}</th>
                  <th className="px-3 py-2 font-medium">学管师</th>
                  <th className="border-l border-slate-200 px-3 py-2 text-right font-medium dark:border-slate-700/60">剩余课时</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">上月科目状态</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">续科</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">整生续费</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">染色</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {mode === 'course' ? pageCourseRows.map(row => {
                  const meta = SUBJECT_COLOR_META[row.color];
                  return (
                    <tr key={row.studentId + '|' + (row.subject || '') + '|' + row.sourceRow} className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dotClass(row.color))} />
                          <span className={nameClass(row.color)}>{row.studentName}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-xs text-slate-400 dark:text-slate-500">{row.studentId}</td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{row.grade || '—'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{row.teacher || '—'}</td>
                      <td className="border-l border-slate-100 px-3 py-2 text-slate-700 dark:border-slate-800 dark:text-slate-200">{row.subject || '—'}</td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{row.manager || '—'}</td>
                      <td className="border-l border-slate-100 px-3 py-2 text-right dark:border-slate-800"><HoursCell row={row} /></td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{row.lastMonthSubjectStatus || '—'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{yesNo(row.subjectRenewed)}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                        {row.matchedStudent ? yesNo(row.studentRenewed) : <span className="text-amber-600 dark:text-amber-400">{'续生率未匹配'}</span>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: meta.hex }}>
                          <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', dotClass(row.color))} />
                          {meta.label}
                        </span>
                      </td>
                    </tr>
                  );
                }) : pageGroups.map(group => {
                  const meta = SUBJECT_COLOR_META[group.color];
                  const totalHours = group.courseRows.reduce((sum, r) => sum + (r.remainingHours ?? 0), 0);
                  return (
                    <tr key={group.key} className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dotClass(group.color))} />
                          <span className={nameClass(group.color)}>{group.studentName}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums text-xs text-slate-400 dark:text-slate-500">{group.studentId}</td>
                      <td className="px-3 py-2 whitespace-nowrap text-slate-500 dark:text-slate-400">{group.grade || '—'}</td>
                      <td className="border-l border-slate-100 px-3 py-2 dark:border-slate-800">
                        <span className="flex flex-wrap gap-1">
                          {group.courseRows.map(r => (
                            <span
                              key={r.sourceRow}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200/70 dark:bg-slate-800/60 dark:text-slate-300 dark:ring-slate-700/60"
                              title={(r.subject || '—') + ' · ' + (r.teacher || '—') + ' · ' + fmtHours(r.remainingHours) + ' 课时'}
                            >
                              <span aria-hidden className={cn('h-1 w-1 rounded-full', dotClass(r.color))} />
                              {r.subject || '—'}
                              <span className="text-slate-400 dark:text-slate-500">{r.teacher || '—'}</span>
                            </span>
                          ))}
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-slate-500 dark:text-slate-400">{group.manager || '—'}</td>
                      <td className="border-l border-slate-100 px-3 py-2 text-right dark:border-slate-800">
                        <span className="tabular-nums font-semibold text-slate-700 dark:text-slate-200">{fmtHours(totalHours)}</span>
                        <span className="ml-1 text-[11px] text-slate-400 dark:text-slate-500">{group.courseRows.length} 科</span>
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                        {group.courseRows.length === 1
                          ? (group.courseRows[0].lastMonthSubjectStatus || '—')
                          : <span className="text-slate-400 dark:text-slate-500">{statusBreakdown(group.courseRows)}</span>}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                        {group.color === 'purple' ? '是' : (group.courseRows.every(r => r.subjectRenewed === 0) ? '否' : '—')}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                        {group.matchedStudent
                          ? yesNo(group.studentRenewed)
                          : <span className="text-amber-600 dark:text-amber-400">{'续生率未匹配'}</span>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: meta.hex }}>
                          <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', dotClass(group.color))} />
                          {meta.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {totalRows === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                      当前筛选条件下没有科次
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500">
            <span>
              {'显示 ' + (totalRows === 0 ? 0 : sliceStart + 1) + '–' + Math.min(sliceEnd, totalRows) + ' / ' + totalRows + ' ' + (mode === 'student' ? '名学生' : '个科次')}
              {filter !== 'all' || keyword ? '（已筛选，全量 ' + s.rows + ' 科次）' : ''}
              {' · 紫色优先于绿色，两色互斥'}
            </span>
            <span className="flex items-center gap-1">
              <button type="button" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={safePage === 0} className="rounded-md px-2 py-1 ring-1 ring-slate-200 disabled:opacity-40 dark:ring-slate-700">上一页</button>
              <span className="px-1 tabular-nums">{safePage + 1} / {pageCount}</span>
              <button type="button" onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={safePage >= pageCount - 1} className="rounded-md px-2 py-1 ring-1 ring-slate-200 disabled:opacity-40 dark:ring-slate-700">下一页</button>
            </span>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="各科目染色分布" description="按科目看紫/绿/未续科次构成" icon={<Layers className="h-5 w-5" />} />
        <CardBody className="p-4">
          <div className="space-y-2.5">
            {overview.bySubject.map(item => {
              const total = item.rows || 1;
              return (
                <div key={item.subject} className="space-y-1">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{item.subject}</span>
                    <span className="tabular-nums text-slate-400 dark:text-slate-500">
                      {item.rows} 科次 · 紫 {item.purple} · 绿 {item.green} · 未续 {item.none}
                    </span>
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="bg-violet-500" style={{ width: (item.purple / total) * 100 + '%' }} />
                    <div className="bg-emerald-600" style={{ width: (item.green / total) * 100 + '%' }} />
                    <div className="bg-slate-300 dark:bg-slate-600" style={{ width: (item.none / total) * 100 + '%' }} />
                  </div>
                </div>
              );
            })}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
