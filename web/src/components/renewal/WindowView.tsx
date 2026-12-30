import { useMemo, useState } from 'react';
import { AlarmClock, Check, Copy, Download, Hourglass, ImageDown, Users, Wallet } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import ExportButton from '../../components/ui/ExportButton';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { cn } from '../../lib/utils';
import { downloadCsv } from '../../lib/exportCsv';
import { downloadPendingSheetPng } from '../../lib/exportImage';
import { buildWindowSheet, windowSheetFilename } from '../../lib/windowSheet';
import { type RenewalWindowRow, type RenewalWindowSource } from '../../lib/renewal';
import { localDaysAgoKey, localStamp } from '../../lib/localDate';

/** 续费窗口 — 学生×科目 剩余课时明细。
 *  口径：数据只来自本批次最新 BI「科目余额快照 + 在册学生画像」，按剩余课时升序；Excel 在册科次已退役。
 *  阈值 chips 按单科剩余课时过滤；KPI 里的人数口径 = 该生全部科目合计（在读学生）。
 *  阈值之外还有科目 / 学生状态 / 关键字三档筛选，四者同时生效。
 */

type Threshold = 'all' | 't5' | 't10' | 't20';

const ALL = '__all__';
const SELECT_CLASS =
  'h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';

const THRESHOLDS: { key: Threshold; label: string; match: (h: number) => boolean }[] = [
  { key: 'all', label: '全部', match: () => true },
  { key: 't5', label: '≤5 课时', match: (h) => h <= 5 },
  { key: 't10', label: '≤10 课时', match: (h) => h <= 10 },
  { key: 't20', label: '≤20 课时', match: (h) => h <= 20 },
];

const STATUS_BADGE: Record<string, { variant: 'success' | 'warning' | 'info' | 'neutral'; label: string }> = {
  在读: { variant: 'success', label: '在读' },
  停课: { variant: 'warning', label: '停课' },
  待开课: { variant: 'info', label: '待开课' },
};

function statusBadge(status: string | null) {
  const cfg = (status && STATUS_BADGE[status]) || { variant: 'neutral' as const, label: status || '未知' };
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}

/** 课时合计可能带浮点噪声（13019.249999…），统一保留 1 位小数、整数不带小数点。 */
function fmtHours(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

interface Props {
  rows: RenewalWindowRow[];
  /** 数据新鲜度，由看板按报表 uploadedAt 计算传入 */
  freshness?: KpiFreshness;
  /** 实际命中的明细来源；旧调用 / 夹具不传时不展示来源徽标 */
  source?: RenewalWindowSource;
}

/** 首次报读日期比较：空日期永远垫底；newestFirst 控制新→旧还是旧→新 */
/** 首次报读日期是否落在最近 N 天内（含今天）；没有日期的一律不算新签 */
function enrolledWithinDays(date: string | null | undefined, days: number): boolean {
  if (!date) return false;
  return date >= localDaysAgoKey(days);
}

function enrollOrder(a: string | null | undefined, b: string | null | undefined, newestFirst: boolean): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return (a < b ? -1 : a > b ? 1 : 0) * (newestFirst ? -1 : 1);
}

export default function WindowView({ rows, freshness, source }: Props) {
  const [threshold, setThreshold] = useState<Threshold>('all');
  const [subjectFilter, setSubjectFilter] = useState(ALL);
  const [statusFilter, setStatusFilter] = useState(ALL);
  const [managerFilter, setManagerFilter] = useState(ALL);
  // 新签学生才值得优先盯：按首次报读日期切「近 N 天」，老生不参与
  const [enrollFilter, setEnrollFilter] = useState<'all' | '30' | '90' | '180'>('all');
  const [keyword, setKeyword] = useState('');
  // 服务端已按课时升序返回；这里再给一次本地排序，是为了在筛完人之后仍能按人/按课时反着看
  const [sort, setSort] = useState<'hours-asc' | 'hours-desc' | 'student' | 'enroll-desc' | 'enroll-asc'>('hours-asc');

  // 排序入口是下拉框；aria-sort 让读屏用户同样知道当前按哪列、什么方向
  const sortState = (field: 'student' | 'hours' | 'enroll'): 'ascending' | 'descending' | 'none' => {
    if (field === 'student') return sort === 'student' ? 'ascending' : 'none';
    if (field === 'hours') return sort === 'hours-asc' ? 'ascending' : sort === 'hours-desc' ? 'descending' : 'none';
    return sort === 'enroll-asc' ? 'ascending' : sort === 'enroll-desc' ? 'descending' : 'none';
  };
  const [groupBy, setGroupBy] = useState<'row' | 'student'>('row');
  const [copied, setCopied] = useState(false);
  // 大表分页：一个批次上千科次，整表进 DOM 滚动会卡，先按 100 条一页
  const [pageSize, setPageSize] = useState(100);
  const [page, setPage] = useState(1);
  const subjectOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.subject).filter((s): s is string => Boolean(s)))).sort(),
    [rows],
  );
  const statusOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.studentStatus).filter((s): s is string => Boolean(s)))),
    [rows],
  );
  const managerOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.manager).filter((s): s is string => Boolean(s)))).sort(),
    [rows],
  );
  const filtering =
    subjectFilter !== ALL ||
    statusFilter !== ALL ||
    managerFilter !== ALL ||
    enrollFilter !== 'all' ||
    keyword.trim() !== '';

  // KPI 人数口径：只统计「在读」学生，按该生全部科目剩余课时合计分档
  const stats = useMemo(() => {
    const active = new Map<string, number>();
    for (const row of rows) {
      if (row.studentStatus !== '在读') continue;
      const key = row.studentId || row.studentName;
      active.set(key, (active.get(key) ?? 0) + row.remainingHours);
    }
    const totals = Array.from(active.values());
    const hours = (total: number) => (total > 0 ? totals.reduce((s, t) => s + Math.min(t, total), 0) : 0);
    return {
      activeStudents: totals.length,
      t5: totals.filter((t) => t <= 5).length,
      t10: totals.filter((t) => t <= 10).length,
      t20: totals.filter((t) => t <= 20).length,
      totalRemaining: rows.reduce((s, r) => s + r.remainingHours, 0),
      // 新签人数按学生去重：一个学生多科只算一个人
      newStudents: new Set(
        rows.filter((r) => enrolledWithinDays(r.firstEnrollDate, 30)).map((r) => r.studentId || r.studentName),
      ).size,
      allRows: rows.length,
      // 保留给潜在图表：各档「总课时」
      hourT5: hours(5),
      hourT10: hours(10),
    };
  }, [rows]);

  if (rows.length === 0) {
    return (
      <Card className="h-full">
        <CardHeader
          title="续费窗口"
          description="剩余课时明细 · 越靠左越该催"
          icon={<Hourglass className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          <EmptyState
            icon={<Hourglass className="h-7 w-7" />}
            title="本批次没有在册科次数据"
            description="这个批次没有读到 BI 科目余额快照。先到数据接入同步「排课与余额快照」，确认 BI 已返回在读 / 停课 / 待开课科次，再回来查看。"
          />
        </CardBody>
      </Card>
    );
  }

  const activeMatch = THRESHOLDS.find((t) => t.key === threshold) ?? THRESHOLDS[0];
  const needle = keyword.trim().toLowerCase();
  const visible = rows
    .filter((r) => {
      if (!activeMatch.match(r.remainingHours)) return false;
      if (subjectFilter !== ALL && (r.subject ?? '') !== subjectFilter) return false;
      if (statusFilter !== ALL && (r.studentStatus ?? '') !== statusFilter) return false;
      if (managerFilter !== ALL && (r.manager ?? '') !== managerFilter) return false;
      if (enrollFilter !== 'all' && !enrolledWithinDays(r.firstEnrollDate, Number(enrollFilter))) return false;
      if (!needle) return true;
      return [r.studentName, r.studentId, r.school, r.subject].some((v) => (v ?? '').toLowerCase().includes(needle));
    })
    .sort((a, b) =>
      sort === 'student'
        ? a.studentName.localeCompare(b.studentName, 'zh-Hans-CN') ||
          (a.subject ?? '').localeCompare(b.subject ?? '', 'zh-Hans-CN')
        : sort === 'hours-desc'
          ? b.remainingHours - a.remainingHours
          : sort === 'enroll-desc'
            ? enrollOrder(a.firstEnrollDate, b.firstEnrollDate, true)
            : sort === 'enroll-asc'
              ? enrollOrder(a.firstEnrollDate, b.firstEnrollDate, false)
              : a.remainingHours - b.remainingHours,
    );

  const exportColumns = [
    { label: '学生', value: (row: RenewalWindowRow) => row.studentName },
    { label: '学生ID', value: (row: RenewalWindowRow) => row.studentId },
    { label: '年级', value: (row: RenewalWindowRow) => row.grade },
    { label: '首次报读', value: (row: RenewalWindowRow) => row.firstEnrollDate },
    { label: '在读学校', value: (row: RenewalWindowRow) => row.school },
    { label: '科目', value: (row: RenewalWindowRow) => row.subject },
    { label: '剩余课时', value: (row: RenewalWindowRow) => row.remainingHours },
    { label: '学生总课时', value: (row: RenewalWindowRow) => row.studentRemainingHours ?? '' },
    { label: '其中未分配', value: (row: RenewalWindowRow) => row.unallocatedHours ?? '' },
    { label: '学生状态', value: (row: RenewalWindowRow) => row.studentStatus },
    { label: '科目状态', value: (row: RenewalWindowRow) => row.subjectStatus },
    { label: '停课日期', value: (row: RenewalWindowRow) => row.stopDate },
    { label: '学管师', value: (row: RenewalWindowRow) => row.manager },
    { label: '学管师工号', value: (row: RenewalWindowRow) => row.managerNo },
  ];

  // 明细是「学生×科目」，一个学生多科就有多行；学管催续时要的是「这个人还剩多少」，
  // 所以给一个按学生合并的视角。阈值/科目/状态筛选仍在科次层过滤，合并只是显示层聚合。
  const groupedStudents = (() => {
    const map = new Map<
      string,
      {
        key: string;
        studentName: string;
        studentId: string | null;
        grade: string | null;
        school: string | null;
        manager: string | null;
        managerNo: string | null;
        studentStatus: string | null;
        subjects: string[];
        remainingHours: number;
        stopDate: string | null;
        firstEnrollDate: string | null;
        isNew: boolean;
        studentTotal: number | null;
        unallocated: number | null;
        pendingContract: number | null;
      }
    >();
    for (const row of visible) {
      const key = row.studentId || row.studentName;
      const cur = map.get(key);
      if (cur) {
        cur.remainingHours += row.remainingHours;
        if (row.subject && !cur.subjects.includes(row.subject)) cur.subjects.push(row.subject);
        if (!cur.stopDate && row.stopDate) cur.stopDate = row.stopDate;
        if (row.firstEnrollDate && (!cur.firstEnrollDate || row.firstEnrollDate < cur.firstEnrollDate))
          cur.firstEnrollDate = row.firstEnrollDate;
      } else {
        map.set(key, {
          key,
          studentName: row.studentName,
          studentId: row.studentId,
          grade: row.grade,
          school: row.school,
          manager: row.manager,
          managerNo: row.managerNo,
          studentStatus: row.studentStatus,
          subjects: row.subject ? [row.subject] : [],
          remainingHours: row.remainingHours,
          stopDate: row.stopDate,
          firstEnrollDate: row.firstEnrollDate ?? null,
          isNew: enrolledWithinDays(row.firstEnrollDate, 30),
          // 学生总课时 / 未分配是「这个学生」的口径，同组每行相同，只取第一行不累加。
          studentTotal: row.studentRemainingHours ?? null,
          unallocated: row.unallocatedHours ?? null,
          pendingContract: row.pendingContractHours ?? null,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      sort === 'student'
        ? a.studentName.localeCompare(b.studentName, 'zh-Hans-CN')
        : sort === 'hours-desc'
          ? b.remainingHours - a.remainingHours
          : sort === 'enroll-desc'
            ? enrollOrder(a.firstEnrollDate, b.firstEnrollDate, true)
            : sort === 'enroll-asc'
              ? enrollOrder(a.firstEnrollDate, b.firstEnrollDate, false)
              : a.remainingHours - b.remainingHours,
    );
  })();

  // 学管最关心「我手上谁快没课了」：按人聚合一次，点行直接把明细筛到这位学管。
  const managerSummary = (() => {
    const map = new Map<
      string,
      {
        manager: string;
        managerNo: string | null;
        students: Set<string>;
        newStudents: Set<string>;
        courses: number;
        hours: number;
        urgent: number;
      }
    >();
    for (const row of rows) {
      if (!row.manager) continue;
      const cur = map.get(row.manager) ?? {
        manager: row.manager,
        managerNo: row.managerNo,
        students: new Set<string>(),
        newStudents: new Set<string>(),
        courses: 0,
        hours: 0,
        urgent: 0,
      };
      const studentKey = row.studentId || row.studentName;
      cur.students.add(studentKey);
      if (enrolledWithinDays(row.firstEnrollDate, 30)) cur.newStudents.add(studentKey);
      cur.courses += 1;
      cur.hours += row.remainingHours;
      if (row.remainingHours <= 10) cur.urgent += 1;
      map.set(row.manager, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.urgent - a.urgent || b.hours - a.hours);
  })();

  // 分页只切显示层，导出/复制仍用完整 visible，别让人只导到一页
  const pageList = groupBy === 'student' ? groupedStudents : visible;
  const pageCount = Math.max(1, Math.ceil(pageList.length / pageSize));
  const pageIndex = Math.min(page, pageCount);
  const pageStart = (pageIndex - 1) * pageSize;
  const pageStudents = groupedStudents.slice(pageStart, pageStart + pageSize);
  const pageRows = visible.slice(pageStart, pageStart + pageSize);

  const studentColumns = [
    { label: '学生', value: (row: (typeof groupedStudents)[number]) => row.studentName },
    { label: '学生ID', value: (row: (typeof groupedStudents)[number]) => row.studentId },
    { label: '年级', value: (row: (typeof groupedStudents)[number]) => row.grade },
    { label: '首次报读', value: (row: (typeof groupedStudents)[number]) => row.firstEnrollDate },
    { label: '在读学校', value: (row: (typeof groupedStudents)[number]) => row.school },
    { label: '科目数', value: (row: (typeof groupedStudents)[number]) => row.subjects.length },
    { label: '科目', value: (row: (typeof groupedStudents)[number]) => row.subjects.join('、') },
    { label: '剩余课时合计', value: (row: (typeof groupedStudents)[number]) => row.remainingHours },
    { label: '学生总课时', value: (row: (typeof groupedStudents)[number]) => row.studentTotal ?? '' },
    { label: '其中未分配', value: (row: (typeof groupedStudents)[number]) => row.unallocated ?? '' },
    { label: '学生状态', value: (row: (typeof groupedStudents)[number]) => row.studentStatus },
    { label: '最近停课日期', value: (row: (typeof groupedStudents)[number]) => row.stopDate },
    { label: '学管师', value: (row: (typeof groupedStudents)[number]) => row.manager },
    { label: '学管师工号', value: (row: (typeof groupedStudents)[number]) => row.managerNo },
  ];

  // 页头的「导出当前视图」导整份数据，不看这一页的阈值/学管/科目筛选；
  // 学管在这里筛出十几个人之后要的正是这十几行，所以导出必须跟着筛选走。
  function exportVisible() {
    if (groupBy === 'student') {
      if (groupedStudents.length === 0) return;
      downloadCsv('续费窗口-按学生-' + groupedStudents.length + '人.csv', studentColumns, groupedStudents);
      return;
    }
    if (visible.length === 0) return;
    downloadCsv('续费窗口-筛选结果-' + visible.length + '条.csv', exportColumns, visible);
  }

  /** 图片版：按单科剩余课时分档，最紧的一档排最上面，适合发群里催续费。 */
  function exportPng() {
    if (visible.length === 0) return;
    const scope = [
      threshold !== 'all' ? activeMatch.label : '',
      subjectFilter !== ALL ? subjectFilter : '',
      statusFilter !== ALL ? statusFilter : '',
      managerFilter !== ALL ? '学管 ' + managerFilter : '',
      enrollFilter !== 'all' ? '近 ' + enrollFilter + ' 天新签' : '',
      keyword.trim() ? '搜「' + keyword.trim() + '」' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const sheet = buildWindowSheet({
      rows: visible,
      filterText: scope,
      generatedAt: localStamp(),
    });
    downloadPendingSheetPng(sheet, windowSheetFilename(null, scope ? '筛选后' : undefined));
  }

  async function copyVisible() {
    // 两种视角的列类型不同，分开拼 TSV，避免把 value 参数做成联合类型后 TS 报不可调用
    const tsv =
      groupBy === 'student'
        ? groupedStudents.length === 0
          ? null
          : [
              studentColumns.map((column) => column.label).join('\t'),
              ...groupedStudents.map((row) =>
                studentColumns.map((column) => String(column.value(row) ?? '')).join('\t'),
              ),
            ].join('\n')
        : visible.length === 0
          ? null
          : [
              exportColumns.map((column) => column.label).join('\t'),
              ...visible.map((row) => exportColumns.map((column) => String(column.value(row) ?? '')).join('\t')),
            ].join('\n');
    if (!tsv) return;
    try {
      await navigator.clipboard.writeText(tsv);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // 浏览器不给剪贴板权限时退化成导出，不弹失败提示打断催续
      exportVisible();
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <KpiCard
          label="在读学生"
          value={String(stats.activeStudents)}
          tone="brand"
          freshness={freshness}
          icon={<Users className="h-4 w-4" />}
          hint={stats.allRows + ' 个科次 · 按学生×科目'}
          onClick={() => setThreshold('all')}
          pressed={threshold === 'all'}
        />
        <KpiCard
          label="高危 ≤5h"
          value={String(stats.t5)}
          tone="red"
          freshness={freshness}
          icon={<AlarmClock className="h-4 w-4" />}
          hint="剩余课时合计 ≤5 · 本周就该谈"
          onClick={() => setThreshold(threshold === 't5' ? 'all' : 't5')}
          pressed={threshold === 't5'}
        />
        <KpiCard
          label="临期 ≤10h"
          value={String(stats.t10)}
          tone="amber"
          freshness={freshness}
          icon={<Hourglass className="h-4 w-4" />}
          hint="剩余课时合计 ≤10（含高危）"
          onClick={() => setThreshold(threshold === 't10' ? 'all' : 't10')}
          pressed={threshold === 't10'}
        />
        <KpiCard
          label="预警 ≤20h"
          value={String(stats.t20)}
          tone="sky"
          freshness={freshness}
          icon={<Hourglass className="h-4 w-4" />}
          hint="剩余课时合计 ≤20（含临期）"
          onClick={() => setThreshold(threshold === 't20' ? 'all' : 't20')}
          pressed={threshold === 't20'}
        />
        <KpiCard
          label="近30天新签"
          value={String(stats.newStudents)}
          tone="emerald"
          freshness={freshness}
          icon={<Users className="h-4 w-4" />}
          hint="首次报读在近 30 天内 · 点开只看新签"
          onClick={() => setEnrollFilter(enrollFilter === '30' ? 'all' : '30')}
          pressed={enrollFilter === '30'}
        />
        <KpiCard
          label="剩余总课时"
          value={fmtHours(stats.totalRemaining) + 'h'}
          tone="violet"
          freshness={freshness}
          icon={<Wallet className="h-4 w-4" />}
          hint={
            '平均 ' +
            (stats.activeStudents > 0 ? (stats.totalRemaining / stats.activeStudents).toFixed(1) : '0') +
            'h/人（全部科次）'
          }
        />
      </div>

      {managerSummary.length > 0 && (
        <Card>
          <CardHeader
            title="按学管看剩余课时"
            description="点学管名字把下面明细筛到这个人；「≤10h 科次」是他手上本周就该谈的量"
            icon={<Users className="h-5 w-5" />}
          />
          <CardBody className="p-4">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <th className="py-2 pr-4 font-medium">学管师</th>
                    <th className="py-2 pr-4 text-right font-medium">学生</th>
                    <th className="py-2 pr-4 text-right font-medium" title="首次报读日期在最近 30 天内的学生数">
                      近30天新签
                    </th>
                    <th className="py-2 pr-4 text-right font-medium">科次</th>
                    <th className="py-2 pr-4 text-right font-medium">剩余合计</th>
                    <th
                      className="py-2 pr-4 text-right font-medium"
                      title="剩余合计 ÷ 学生数：谁手上单个学生被占得最满"
                    >
                      人均课时
                    </th>
                    <th className="py-2 text-right font-medium">≤10h 科次</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {managerSummary.map((item) => (
                    <tr key={item.manager} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                      <td className="py-2 pr-4">
                        <button
                          type="button"
                          onClick={() => setManagerFilter(managerFilter === item.manager ? ALL : item.manager)}
                          aria-pressed={managerFilter === item.manager}
                          aria-label={'只看' + item.manager}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-sm font-medium underline-offset-2 hover:underline',
                            managerFilter === item.manager
                              ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                              : 'text-slate-700 dark:text-slate-200',
                          )}
                          title={item.managerNo ? '工号 ' + item.managerNo : undefined}
                        >
                          {item.manager}
                        </button>
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {item.students.size}
                      </td>
                      <td
                        className={cn(
                          'py-2 pr-4 text-right tabular-nums',
                          item.newStudents.size > 0
                            ? 'font-medium text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400',
                        )}
                      >
                        {item.newStudents.size}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {item.courses}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums font-medium text-slate-700 dark:text-slate-200">
                        {fmtHours(item.hours)}h
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {(item.students.size > 0 ? item.hours / item.students.size : 0).toFixed(1)}h
                      </td>
                      <td
                        className={cn(
                          'py-2 text-right tabular-nums font-semibold',
                          item.urgent > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400',
                        )}
                      >
                        {item.urgent}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title="剩余课时明细"
          description={
            source?.kind === 'bi'
              ? '来自 BI 在册学生与科目余额快照；按剩余课时升序，阈值按「单科」剩余课时过滤，KPI 人数按「该生全部科目合计」'
              : '按剩余课时升序；阈值按「单科」剩余课时过滤，KPI 人数按「该生全部科目合计」'
          }
          icon={<Hourglass className="h-5 w-5" />}
          action={
            source?.kind === 'bi' ? (
              <span
                data-testid="window-source"
                className="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/30"
                title="来自 BI「在册学生明细」与科目状态实时快照，按学生 ID 对齐；余额为快照日的实时值"
              >
                BI 余额快照 · {source.snapshotDate ?? '日期未知'}
              </span>
            ) : undefined
          }
        />
        <CardBody className="p-4">
          <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="剩余课时阈值筛选">
            {THRESHOLDS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setThreshold(item.key)}
                aria-pressed={threshold === item.key}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
                  threshold === item.key
                    ? 'bg-brand-600 text-white shadow-soft'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="window-keyword">
              搜索学生 / 学校 / 科目
            </label>
            <input
              id="window-keyword"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜学生 / 学校 / 科目"
              className="h-9 w-48 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 placeholder:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            />
            <label className="sr-only" htmlFor="window-subject">
              按科目筛选
            </label>
            <select
              id="window-subject"
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value={ALL}>全部科目</option>
              {subjectOptions.map((subject) => (
                <option key={subject} value={subject}>
                  {subject}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="window-status">
              按学生状态筛选
            </label>
            <select
              id="window-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value={ALL}>全部状态</option>
              {statusOptions.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="window-manager">
              按学管师筛选
            </label>
            <select
              id="window-manager"
              value={managerFilter}
              onChange={(e) => setManagerFilter(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value={ALL}>全部学管</option>
              {managerOptions.map((manager) => (
                <option key={manager} value={manager}>
                  {manager}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="window-enroll">
              按首次报读时间筛选
            </label>
            <select
              id="window-enroll"
              value={enrollFilter}
              onChange={(e) => setEnrollFilter(e.target.value as typeof enrollFilter)}
              className={SELECT_CLASS}
              title="按首次报读日期看新签学生；没有续生率批次的月份这一列是空的"
            >
              <option value="all">报读时间：全部</option>
              <option value="30">近 30 天新签</option>
              <option value="90">近 90 天新签</option>
              <option value="180">近 180 天新签</option>
            </select>
            <label className="sr-only" htmlFor="window-sort">
              排序
            </label>
            <select
              id="window-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className={SELECT_CLASS}
            >
              <option value="hours-asc">课时少→多</option>
              <option value="hours-desc">课时多→少</option>
              <option value="student">按学生姓名</option>
              <option value="enroll-desc">首次报读 新→旧</option>
              <option value="enroll-asc">首次报读 旧→新</option>
            </select>
            <div
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 p-0.5 dark:border-slate-700"
              role="group"
              aria-label="明细视角"
            >
              {(['row', 'student'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setGroupBy(mode)}
                  aria-pressed={groupBy === mode}
                  className={cn(
                    'h-8 rounded-md px-2.5 text-xs font-medium transition-colors',
                    groupBy === mode
                      ? 'bg-brand-600 text-white'
                      : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800',
                  )}
                >
                  {mode === 'row' ? '按科次' : '按学生'}
                </button>
              ))}
            </div>
            {managerOptions.length === 0 && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                本批次明细没有学管师列（老批次），重新导入后可按学管筛选
              </span>
            )}
            {filtering && (
              <button
                type="button"
                onClick={() => {
                  setSubjectFilter(ALL);
                  setStatusFilter(ALL);
                  setManagerFilter(ALL);
                  setEnrollFilter('all');
                  setKeyword('');
                }}
                className="h-9 rounded-lg px-2.5 text-xs font-medium text-slate-500 underline-offset-2 hover:underline dark:text-slate-400"
              >
                清空筛选
              </button>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              <ExportButton
                onClick={exportVisible}
                disabled={visible.length === 0}
                title="导出当前筛选结果（不是整份视图）"
                className="h-9"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                {groupBy === 'student' ? '导出 ' + groupedStudents.length + ' 人' : '导出 ' + visible.length + ' 行'}
              </ExportButton>
              <ExportButton
                onClick={exportPng}
                disabled={visible.length === 0}
                aria-label="导出窗口图片"
                title="按剩余课时分档画成一张图，直接发群"
                className="h-9"
              >
                <ImageDown className="h-3.5 w-3.5" aria-hidden />
                导出图片
              </ExportButton>
              <ExportButton
                onClick={() => void copyVisible()}
                disabled={visible.length === 0}
                title="复制成表格，可直接粘进企业微信/Excel"
                className="h-9"
              >
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? '已复制' : '复制清单'}
              </ExportButton>
            </div>
          </div>

          <div className="max-h-[560px] overflow-auto rounded-lg border border-slate-100 dark:border-slate-800">
            <table data-testid="window-detail-table" className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500 dark:bg-slate-900/95 dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th
                    className="sticky left-0 z-20 bg-slate-50 px-4 py-3 font-medium dark:bg-slate-900"
                    aria-sort={sortState('student')}
                  >
                    学生
                  </th>
                  <th className="px-4 py-3 font-medium">年级</th>
                  <th className="px-4 py-3 font-medium" aria-sort={sortState('enroll')}>
                    首次报读
                  </th>
                  <th className="px-4 py-3 font-medium">学管师</th>
                  <th className="px-4 py-3 font-medium">在读学校</th>
                  <th className="px-4 py-3 font-medium">科目</th>
                  <th className="px-4 py-3 text-right font-medium" aria-sort={sortState('hours')}>
                    {groupBy === 'student' ? '剩余课时合计' : '剩余课时'}
                  </th>
                  <th className="px-4 py-3 text-right font-medium" title="最新在册快照的全科余额，包含未分配合同">
                    学生总课时
                  </th>
                  <th
                    className="px-4 py-3 text-right font-medium"
                    title="学生总课时 − 各科余额合计；有值即含未分配合同"
                  >
                    其中未分配
                  </th>
                  <th className="px-4 py-3 font-medium">学生状态</th>
                  <th className="px-4 py-3 font-medium">{groupBy === 'student' ? '科目数' : '科目状态'}</th>
                  <th className="px-4 py-3 font-medium">停/结课日期</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {groupBy === 'student' &&
                  pageStudents.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                      <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-200">
                        {row.studentName}
                        {row.isNew && (
                          <span
                            className="ml-1.5 rounded bg-emerald-50 px-1 py-0.5 align-middle text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                            title={'首次报读 ' + (row.firstEnrollDate ?? '')}
                          >
                            新签
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.grade || '—'}</td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">
                        {row.firstEnrollDate || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                        {row.manager ? (
                          <span title={row.managerNo ? '工号 ' + row.managerNo : undefined}>{row.manager}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.school || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                        {row.subjects.join('、') || '—'}
                      </td>
                      <td
                        className={cn(
                          'px-4 py-2.5 text-right tabular-nums font-semibold',
                          row.remainingHours <= 5
                            ? 'text-red-600 dark:text-red-400'
                            : row.remainingHours <= 10
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-700 dark:text-slate-200',
                        )}
                      >
                        {fmtHours(row.remainingHours)}h
                      </td>
                      <td
                        className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300"
                        data-testid="window-student-total"
                      >
                        {row.studentTotal === null ? '—' : fmtHours(row.studentTotal) + 'h'}
                      </td>
                      <td
                        className={cn(
                          'px-4 py-2.5 text-right tabular-nums',
                          (row.unallocated ?? 0) > 0.01
                            ? 'font-semibold text-sky-600 dark:text-sky-400'
                            : 'text-slate-500 dark:text-slate-400',
                        )}
                        title={
                          row.pendingContract ? '其中待开课合同 ' + fmtHours(row.pendingContract) + 'h' : undefined
                        }
                        data-testid="window-unallocated"
                      >
                        {row.unallocated === null ? '—' : fmtHours(row.unallocated) + 'h'}
                      </td>
                      <td className="px-4 py-2.5">{statusBadge(row.studentStatus)}</td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">
                        {row.subjects.length} 科
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">
                        {row.stopDate || '—'}
                      </td>
                    </tr>
                  ))}
                {groupBy === 'row' &&
                  pageRows.map((row) => {
                    const key = row.studentId || row.studentName + '|' + (row.subject || '');
                    return (
                      <tr
                        key={key + '|' + row.remainingHours}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50"
                      >
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-200">
                          {row.studentName}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.grade || '—'}</td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">
                          {row.firstEnrollDate || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                          {row.manager ? (
                            <span title={row.managerNo ? '工号 ' + row.managerNo : undefined}>{row.manager}</span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{row.school || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">{row.subject || '—'}</td>
                        <td
                          className={cn(
                            'px-4 py-2.5 text-right tabular-nums font-semibold',
                            row.remainingHours <= 5
                              ? 'text-red-600 dark:text-red-400'
                              : row.remainingHours <= 10
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-200',
                          )}
                        >
                          {fmtHours(row.remainingHours)}h
                        </td>
                        <td
                          className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300"
                          data-testid="window-student-total"
                        >
                          {row.studentRemainingHours === null || row.studentRemainingHours === undefined
                            ? '—'
                            : fmtHours(row.studentRemainingHours) + 'h'}
                        </td>
                        <td
                          className={cn(
                            'px-4 py-2.5 text-right tabular-nums',
                            (row.unallocatedHours ?? 0) > 0.01
                              ? 'font-semibold text-sky-600 dark:text-sky-400'
                              : 'text-slate-500 dark:text-slate-400',
                          )}
                          title={
                            row.pendingContractHours
                              ? '其中待开课合同 ' + fmtHours(row.pendingContractHours) + 'h'
                              : undefined
                          }
                          data-testid="window-unallocated"
                        >
                          {row.unallocatedHours === null || row.unallocatedHours === undefined
                            ? '—'
                            : fmtHours(row.unallocatedHours) + 'h'}
                        </td>
                        <td className="px-4 py-2.5">{statusBadge(row.studentStatus)}</td>
                        <td className="px-4 py-2.5">{statusBadge(row.subjectStatus)}</td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">
                          {row.stopDate || '—'}
                        </td>
                      </tr>
                    );
                  })}
                {(groupBy === 'student' ? groupedStudents.length : visible.length) === 0 && (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      当前筛选条件下没有科次，换个阈值或清空筛选。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            学生总课时 = 最新在册快照的全科余额（含未分配合同）；其中未分配 = 学生总课时 −
            当前各科余额合计。单科「剩余课时」只是这一科的余额，分配课时时请对照这两列。
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <p role="status">
              {groupBy === 'student'
                ? `显示 ${groupedStudents.length} 名学生 / 共 ${rows.length} 个科次`
                : `显示 ${visible.length} / ${rows.length} 个科次`}
              {pageCount > 1 ? ` · 第 ${pageIndex} / ${pageCount} 页` : ''}
            </p>
            <div className="ml-auto flex items-center gap-1.5">
              <label className="flex items-center gap-1">
                每页
                <select
                  aria-label="窗口明细每页条数"
                  value={pageSize}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                  className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  {[50, 100, 200].map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
                条
              </label>
              <button
                type="button"
                onClick={() => setPage(Math.max(1, pageIndex - 1))}
                disabled={pageIndex <= 1}
                className="h-7 rounded-md border border-slate-200 px-2 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                上一页
              </button>
              <button
                type="button"
                onClick={() => setPage(Math.min(pageCount, pageIndex + 1))}
                disabled={pageIndex >= pageCount}
                className="h-7 rounded-md border border-slate-200 px-2 font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                下一页
              </button>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
