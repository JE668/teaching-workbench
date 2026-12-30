import { useEffect, useMemo, useState } from 'react';
import { RefundTrendCard, type RefundMonthScope } from './RefundTrendCard';
import DailyRenewalCard from './DailyRenewalCard';
import DailyIncomeCard from './DailyIncomeCard';
import type { OpsDailyIncomeLive } from '../../../lib/operations';
import ChurnRadarPanel from './ChurnRadarPanel';
import { TeacherCommissionCard } from './TeacherCommissionCard';
import { Link } from 'react-router-dom';
import {
  Activity,
  BadgeDollarSign,
  CalendarClock,
  CheckCircle2,
  CircleSlash,
  GraduationCap,
  Info,
  MapPin,
  TrendingUp,
  Users,
} from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../ui/Card';
import Modal from '../../ui/Modal';
import { InlineEmpty } from '../../ui/InlineEmpty';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../../ui/TableSort';
import KpiCard from '../KpiCard';
import { api } from '../../../api/client';
import { downloadCsv } from '../../../lib/exportCsv';
import { cn } from '../../../lib/utils';
import {
  count,
  money2,
  SUBJECT_COLOR_META,
  subjectColorMeta,
  type RateStudentRow,
  type RenewalRefundMonthDetail,
  type SubjectRenewalRow,
} from '../../../lib/renewal';
import { yuanSmall } from '../../../lib/money';
import { pct2, pt2 } from '../../../lib/percent';
import {
  CompareBars,
  ColumnAxis,
  Donut,
  Gauge,
  Heatmap,
  StackedColumns,
  BiStat,
  type HeatCell,
  type HeatRowTotal,
  type StackItem,
} from './BiCharts';
import DrillDrawer, { type DrillPayload, type ManagerDrillRow, type PerfDealRow } from './DrillDrawer';

export type BiViewKey = 'funnel' | 'subject' | 'manager';

/** 续生已续但续科率明细还没有的「学生×科目」；匹配不到科目的行 subject 为空 */
export interface MissingSubjectRenewalRow {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  subject: string;
  teacher: string;
  teacherNo: string | null;
  remainingHours: number | null;
  subjectStatus: string | null;
  campus: string | null;
}

interface BiBucket {
  key: string;
  base: number;
  renewed: number;
  rate: number | null;
}

export interface BiOverview {
  /** 这批学生明细的统计月（YYYY-MM），逐日续生与财务日表都按月对齐；旧批次没有该字段 */
  month?: string | null;
  /** 当月逐日财务营业收入（BI 财务日表，全中心口径；不是学管个人现金流） */
  dailyIncome?: OpsDailyIncomeLive;
  funnel: {
    base: number;
    renewed: number;
    rate: number | null;
    classLast1: number;
    classLast2: number;
    byManager: BiBucket[];
    /** 真学管名册：续科率「学管师」列 + 人工设为学习管理部的人 */
    managerRoster?: string[];
    byGrade: BiBucket[];
    /** 老师续生率：学生口径（一个人只算一次），样本薄的排在后面 */
    byTeacher?: BiRenewTeacherRow[];
  };
  deposit: {
    /** 券来自同月同中心的另一批次（旧批次没解析定金券时自动补） */
    fallbackFromReportId?: number | null;
    coupons: number;
    amount: number;
    paidCount: number;
    paidAmount: number;
    usedCount: number;
    usedAmount: number;
    linkedStudents: number;
    matchedStudents: number;
    matchedRenewed: number;
    matchedRate: number | null;
    matchedIds?: string[];
    nonDepositBase: number;
    nonDepositRenewed: number;
    nonDepositRate: number | null;
    byEmployee: { employee: string; coupons: number; amount: number; paid: number; used: number }[];
    byIntendedGrade: { grade: string; coupons: number; amount: number }[];
  };
  subject: {
    /** 科次数：按 (学生 ID, 科目) 去重 */
    courses: number;
    /** 明细原始行数：比 courses 多出来的就是同科被 1对1 / 1对多 拆开的行 */
    rawRows?: number;
    students: number;
    purple: number;
    green: number;
    none: number;
    unknown: number;
    purpleStudents: number;
    greenStudents: number;
    depositCourses: number;
    depositRenewed: number;
    depositRate: number | null;
    otherCourses: number;
    otherRenewed: number;
    otherRate: number | null;
    bySubject: { subject: string; courses: number; purple: number; green: number; none: number }[];
    byGrade: { grade: string; courses: number; purple: number; green: number; none: number }[];
    /** 科组（数学组 / 文科组 / 理综组）：续科率先按三个科组看，再看细分科目 */
    byGroup: {
      group: string;
      rows: number;
      purple: number;
      green: number;
      none: number;
      unknown: number;
      students: number;
      rate: number | null;
    }[];
    /** 老师个人续科率：紫科次 ÷ 科次数（基数含未知） */
    byTeacher?: BiTeacherRow[];
    /** 校区汇总：校区来自该账号该报表月的逐节考勤；未匹配归「未识别校区」 */
    byCampus?: {
      campus: string;
      rows: number;
      purple: number;
      green: number;
      none: number;
      unknown: number;
      students: number;
      rate: number | null;
    }[];
    campusNote?: string;
  };
  cashflow: {
    /** 当前筛选的归属部门；「全部」= 不筛 */
    department?: string;
    departments?: {
      name: string;
      cashflow: number;
      contracts: number;
      persons: number;
      personalized: number;
      inferred: boolean;
    }[];
    personDepartments?: {
      person: string;
      department: string;
      source: 'manual' | 'organization' | 'role';
      cashflow: number;
    }[];
    /** 学管业绩：新签 + 续费 - 退费（净额），沿用旧字段名 */
    total: number;
    task: number;
    completion: number | null;
    contracts: number;
    renewedStudents: number;
    /** 现金流入：新签 + 续费，不扣退费 */
    gross?: number;
    /** 退费金额（正数） */
    refund?: number;
    /** 退费率 = 退费 / 现金流入 */
    refundRate?: number | null;
    tutored: number;
    perStudent: number | null;
    avgOrder: number | null;
    perfSource?: 'live' | 'none' | 'excel' | 'boss';
    perfSyncedAt?: string | null;
    /** 个性化现金流 = 1对1 + 1对多；班课与其他不计入 */
    personalized?: number;
    byProduct: { product: string; amount: number }[];
    byManager: ManagerDrillRow[];
    /** 学管名册外的签单：不进达成率，只在这里说明 */
    offRoster?: { contracts: number; amount: number; persons: string[] };
  };
  heatmap: {
    subject: BiHeatMatrix;
    student: BiHeatMatrix;
    note: string;
  };
}

/** 环比：服务端用上一批跑同一套口径，前端只负责算差值和措辞 */
export interface BiCompare {
  reportId: number;
  statMonth: string | null;
  centerName: string | null;
  funnel: { base: number; renewed: number; rate: number | null };
  subject: { courses: number; purple: number; rate: number | null };
  cashflow: { total: number; task: number; completion: number | null; contracts: number; avgOrder: number | null };
}

/** 老师续生率：分母是这位老师名下的学生，分子是其中整生续费的人 */
export interface BiRenewTeacherRow {
  teacher: string;
  teacherNo: string | null;
  students: number;
  renewed: number;
  pending: number;
  courses: number;
  rate: number | null;
  remainingHours: number;
}

export interface BiTeacherRow {
  teacher: string;
  teacherNo: string | null;
  courses: number;
  purple: number;
  green: number;
  none: number;
  unknown: number;
  students: number;
  renewedStudents: number;
  rate: number | null;
  studentRate: number | null;
  remainingHours: number;
  renewHours: number;
}

interface BiHeatMatrix {
  rows: string[];
  cols: string[];
  cells: HeatCell[];
  rowTotals: HeatRowTotal[];
  foldedRows?: string[];
  foldedBase?: number;
}

const PAGE_SIZE = 20;
/** 部门筛选顺序；与后端 personDepartment.DEPARTMENT_NAMES 保持一致 */
const DEPARTMENTS = ['学习管理部', '个性化教学部', '学习规划部', '精品课堂部', '其他'];
/** 老师续生率榜默认露几行；样本 < 5 人的老师排榜尾并标「样本薄」 */
const PURPLE = '#8b5cf6';
const GREEN = '#16a34a';
const GRAY = '#cbd5e1';
const SKY = '#0ea5e9';
/** 三个科组固定配色：同一个科组在卡片、条形、图例里必须是同一个颜色 */
const GROUP_TONE: Record<string, string> = { 数学组: '#6366f1', 文科组: '#f59e0b', 理综组: '#0ea5e9' };

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'renewed', label: '已续' },
  { key: 'pending', label: '未续' },
  { key: 'active', label: '近1月有课消·未续' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

/** 比例统一走 lib/percent：续费分析这一页里的百分比全是两位小数 */
const pctOrDash = pct2;

/** 剩余小时五档，与后端热力图的列口径一致 */
function hoursBucket(hours: number) {
  if (hours < 24) return '0-24 小时';
  if (hours < 40) return '24-40 小时';
  if (hours < 60) return '40-60 小时';
  if (hours < 80) return '60-80 小时';
  return '80 小时以上';
}

/** 把任意分组 × 分档的续费明细汇总成和原热力图同口径的矩阵（命中数、样本量、合计）。 */
function buildCrossMatrix(
  points: Array<{ row: string; col: string; hit: boolean }>,
  rowOrder: string[],
  colOrder: string[],
): BiHeatMatrix {
  const knownRows = new Set(points.map((point) => point.row));
  const knownCols = new Set(points.map((point) => point.col));
  const rows = rowOrder
    .filter((row) => knownRows.has(row))
    .concat([...knownRows].filter((row) => !rowOrder.includes(row)));
  const cols = colOrder.concat([...knownCols].filter((col) => !colOrder.includes(col)));
  const buckets = new Map<string, { base: number; renewed: number }>();
  for (const point of points) {
    const key = point.row + '\u0001' + point.col;
    const item = buckets.get(key) ?? { base: 0, renewed: 0 };
    item.base += 1;
    if (point.hit) item.renewed += 1;
    buckets.set(key, item);
  }
  const cells: HeatCell[] = [];
  const rowTotals: HeatRowTotal[] = [];
  for (const row of rows) {
    let base = 0;
    let renewed = 0;
    for (const col of cols) {
      const item = buckets.get(row + '\u0001' + col);
      if (!item || item.base === 0) continue;
      cells.push({ row, col, base: item.base, renewed: item.renewed, rate: (item.renewed / item.base) * 100 });
      base += item.base;
      renewed += item.renewed;
    }
    if (base > 0) rowTotals.push({ row, base, renewed, rate: (renewed / base) * 100 });
  }
  return { rows, cols, cells, rowTotals };
}

const HOUR_COLUMNS = ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上'];

/** 多档合并后的合计率：结论句只比「薄课时」和「厚课时」两端，中间档不单独下结论 */
function heatColumnMany(matrix: { cells: HeatCell[] }, cols: string[]) {
  let base = 0;
  let renewed = 0;
  for (const cell of matrix.cells) {
    if (!cols.includes(cell.col)) continue;
    base += cell.base;
    renewed += cell.renewed;
  }
  return { base, renewed, rate: base > 0 ? (renewed / base) * 100 : null };
}

/** 两个课时段的差距够不够写结论：不到 8 个百分点就不硬编因果 */
function heatVerdict(
  low: { base: number; rate: number | null },
  high: { base: number; rate: number | null },
  metricLabel: string,
  highLabel = '60 小时以上',
) {
  if (low.rate === null || high.rate === null) return '课时段数据不足，暂不下结论。';
  const gap = low.rate - high.rate;
  const head =
    '剩余 0-24 小时的' +
    metricLabel +
    ' ' +
    low.rate.toFixed(0) +
    '%（' +
    low.base +
    '），' +
    highLabel +
    ' ' +
    high.rate.toFixed(0) +
    '%（' +
    high.base +
    '）。';
  if (Math.abs(gap) < 8) return head + '两段差距不到 8 个百分点，课时厚度对这个口径没有区分力，先看年级和科目。';
  if (gap > 0) return head + '课时囤得越多越难续，课时厚的那批要先谈。';
  return head + '课时多的反而更容易续，续费决策和课时压力关系不大。';
}

/** 年级按学段顺序排，字母序会把「初一」排到「三年级」前面。数据里没有的年级给 99 排最后。 */
const GRADE_RANK: Record<string, number> = {
  一年级: 0,
  二年级: 0.5,
  三年级: 1,
  四年级: 2,
  五年级: 3,
  六年级: 4,
  初一: 5,
  初二: 6,
  初三: 7,
  高一: 8,
  高二: 9,
  高三: 10,
};
function gradeRank(grade: string) {
  return GRADE_RANK[grade] ?? 99;
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  hint?: string;
}) {
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
      {label}
      <select
        value={value}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
      >
        <option value="all">全部</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      {hint && <span className="text-[11px] text-slate-300 dark:text-slate-600">{hint}</span>}
    </label>
  );
}

/** 漏斗带：四段共用一条时间轴，预存是续生 / 续科之前的那一步。浅色卡 + 顶部四色标尺，和白版面同色系。 */
function PipelineStrip({ data }: { data: BiOverview }) {
  const { deposit, funnel, subject, cashflow } = data;
  const stages = [
    {
      key: 'deposit',
      tag: '01',
      label: '预存覆盖率',
      value: funnel.base > 0 ? pctOrDash((deposit.matchedStudents / funnel.base) * 100) : '—',
      unit: deposit.matchedStudents + ' / ' + funnel.base + ' 名学生已预存',
      sub:
        '已支付券面额 ' +
        money2(deposit.paidAmount) +
        ' · ' +
        deposit.paidCount +
        ' 张已支付 · 建券 ' +
        deposit.coupons +
        ' 张',
      dot: 'bg-sky-500',
      bar: 'bg-sky-500',
      width: funnel.base > 0 ? Math.min(100, (deposit.matchedStudents / funnel.base) * 100) : 0,
    },
    {
      key: 'funnel',
      tag: '02',
      label: '续生',
      value: pctOrDash(funnel.rate),
      unit: funnel.renewed + ' / ' + funnel.base + ' 人',
      sub: '上 1 月有课消 ' + funnel.classLast1 + ' 人 · 未续 ' + (funnel.base - funnel.renewed) + ' 人',
      dot: 'bg-violet-500',
      bar: 'bg-violet-500',
      width: funnel.rate ?? 0,
    },
    {
      key: 'subject',
      tag: '03',
      label: '续科',
      value: subject.courses > 0 ? pctOrDash((subject.purple / subject.courses) * 100) : '—',
      unit: subject.purple + ' / ' + subject.courses + ' 科次',
      sub: '紫 ' + subject.purpleStudents + ' 人 · 绿 ' + subject.greenStudents + ' 人',
      dot: 'bg-emerald-500',
      bar: 'bg-emerald-500',
      width: subject.courses > 0 ? (subject.purple / subject.courses) * 100 : 0,
    },
    {
      key: 'cash',
      tag: '04',
      label: '现金流（未扣退费）',
      // 主值口径 = 新签 + 续费；达成率按扣退费后的净业绩计算，单位行必须明确写出，避免净额达成和毛额并排误读。
      value: money2(cashflow.gross ?? cashflow.total),
      unit:
        cashflow.department == null || cashflow.department === '学习管理部'
          ? '扣退费净业绩 ' + money2(cashflow.total) + ' · 达成 ' + pctOrDash(cashflow.completion)
          : '扣退费净业绩 ' + money2(cashflow.total),
      sub:
        (cashflow.department == null || cashflow.department === '学习管理部'
          ? '目标 ' + money2(cashflow.task) + ' · '
          : '') +
        '退费 ' +
        money2(cashflow.refund ?? 0) +
        '（退费率 ' +
        pctOrDash(cashflow.refundRate ?? null) +
        '，分母为未扣退费现金流入）' +
        ' · ' +
        cashflow.contracts +
        ' 份合同',
      dot: 'bg-amber-500',
      bar: 'bg-amber-500',
      width: cashflow.department == null || cashflow.department === '学习管理部' ? (cashflow.completion ?? 0) : 0,
    },
  ];

  return (
    <div className="glass-surface overflow-hidden rounded-2xl border">
      <div className="flex h-1 w-full">
        <span className="h-full flex-1 bg-sky-400" />
        <span className="h-full flex-1 bg-violet-400" />
        <span className="h-full flex-1 bg-emerald-400" />
        <span className="h-full flex-1 bg-amber-400" />
      </div>
      <div className="grid divide-y divide-slate-100 sm:grid-cols-2 xl:grid-cols-4 xl:divide-x xl:divide-y-0 dark:divide-slate-800">
        {stages.map((stage) => (
          <div key={stage.key} className="px-5 py-4">
            <div className="flex items-center gap-2">
              <span className={cn('h-1.5 w-1.5 rounded-full', stage.dot)} />
              <span className="text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400">
                {stage.label}
              </span>
              <span className="ml-auto text-[11px] font-semibold tracking-[0.2em] text-slate-300 dark:text-slate-600">
                {stage.tag}
              </span>
            </div>
            <p className="mt-2.5 text-[28px] font-semibold leading-none tabular-nums text-slate-900 dark:text-white">
              {stage.value}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">{stage.unit}</p>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className={cn('h-full rounded-full', stage.bar)}
                style={{ width: Math.min(100, stage.width) + '%' }}
              />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{stage.sub}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-100 bg-slate-50/70 px-5 py-2.5 text-[11px] leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
        <span className="font-medium text-slate-700 dark:text-slate-200">预存覆盖 → 续生（观察性对比）</span>
        <span>
          已支付券覆盖 {deposit.matchedStudents} 人，续费 {deposit.matchedRenewed} 人
        </span>
        <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold tabular-nums text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
          {pctOrDash(deposit.matchedRate)}
        </span>
        <span className="text-slate-300 dark:text-slate-600">|</span>
        <span>
          未覆盖 {deposit.nonDepositBase} 人，续费 {deposit.nonDepositRenewed} 人
        </span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold tabular-nums text-slate-600 dark:bg-slate-700/50 dark:text-slate-300">
          {pctOrDash(deposit.nonDepositRate)}
        </span>
      </div>
      {deposit.coupons === 0 && (
        <div className="border-t border-amber-100 bg-amber-50/70 px-5 py-2.5 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
          这一批没有定金券明细，所以预存段是 0。BI
          月批次本身不带券；如果原始工作簿里有「定金券」sheet，重新导入一次就会补齐。
        </div>
      )}
      {deposit.fallbackFromReportId ? (
        <div className="border-t border-sky-100 bg-sky-50/70 px-5 py-2 text-[11px] leading-relaxed text-sky-700 dark:border-sky-900/40 dark:bg-sky-900/20 dark:text-sky-300">
          这一批本身没有定金券，券来自同月同中心的 #{deposit.fallbackFromReportId} 批次（旧批次导入时还没解析定金券）。
        </div>
      ) : null}
    </div>
  );
}

/** 比例类指标（续生率 / 续科率 / 达成率）用百分点：56.1% → 57.5% 说「+1.4 pt」，不说「+2.5%」 */
function pointsDelta(current: number | null, previous: number | null): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (current === null || previous === null) return { text: '—', tone: 'flat' };
  const diff = current - previous;
  if (Math.abs(diff) < 0.05) return { text: '持平', tone: 'flat' };
  return { text: pt2(diff), tone: diff > 0 ? 'up' : 'down' };
}

/** 数量类指标（人数 / 科次 / 合同 / 金额）用百分比；上月为 0 时不硬算增长率，只写「上月 0」 */
function relativeDelta(
  current: number | null,
  previous: number | null,
): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (current === null || previous === null || previous === 0) return { text: '—', tone: 'flat' };
  const diff = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(diff) < 0.05) return { text: '持平', tone: 'flat' };
  return { text: (diff > 0 ? '+' : '−') + Math.abs(diff).toFixed(2) + '%', tone: diff > 0 ? 'up' : 'down' };
}

const DELTA_TONE = {
  up: 'text-emerald-600 dark:text-emerald-400',
  down: 'text-red-600 dark:text-red-400',
  flat: 'text-slate-500 dark:text-slate-400',
} as const;

/**
 * 环比条：每块 BI 视图只比本视图自己的两三个数，比的是「上一批同口径」。
 * 没有更早的批次时服务端返回 null，这一条整块不出现——不写「暂无环比」占位。
 */
function CompareStrip({ compare, data, view }: { compare: BiCompare; data: BiOverview; view: BiViewKey }) {
  const chips: { label: string; current: string; previous: string; delta: ReturnType<typeof pointsDelta> }[] = [];
  if (view === 'funnel') {
    chips.push(
      {
        label: '续生率',
        current: pctOrDash(data.funnel.rate),
        previous: pctOrDash(compare.funnel.rate),
        delta: pointsDelta(data.funnel.rate, compare.funnel.rate),
      },
      {
        label: '已续人数',
        current: count(data.funnel.renewed) + ' 人',
        previous: count(compare.funnel.renewed) + ' 人',
        delta: relativeDelta(data.funnel.renewed, compare.funnel.renewed),
      },
      {
        label: '学生基数',
        current: count(data.funnel.base) + ' 人',
        previous: count(compare.funnel.base) + ' 人',
        delta: relativeDelta(data.funnel.base, compare.funnel.base),
      },
    );
  } else if (view === 'subject') {
    const rate = data.subject.courses > 0 ? (data.subject.purple / data.subject.courses) * 100 : null;
    chips.push(
      {
        label: '续科率',
        current: pctOrDash(rate),
        previous: pctOrDash(compare.subject.rate),
        delta: pointsDelta(rate, compare.subject.rate),
      },
      {
        label: '已续科次',
        current: count(data.subject.purple) + ' 科次',
        previous: count(compare.subject.purple) + ' 科次',
        delta: relativeDelta(data.subject.purple, compare.subject.purple),
      },
      {
        label: '科次总数',
        current: count(data.subject.courses) + ' 科次',
        previous: count(compare.subject.courses) + ' 科次',
        delta: relativeDelta(data.subject.courses, compare.subject.courses),
      },
    );
  } else {
    chips.push(
      {
        label: '现金流',
        current: money2(data.cashflow.total),
        previous: money2(compare.cashflow.total),
        delta: relativeDelta(data.cashflow.total, compare.cashflow.total),
      },
      {
        label: '达成率',
        current: pctOrDash(data.cashflow.completion),
        previous: pctOrDash(compare.cashflow.completion),
        delta: pointsDelta(data.cashflow.completion, compare.cashflow.completion),
      },
      {
        label: '合同数',
        current: count(data.cashflow.contracts) + ' 份',
        previous: count(compare.cashflow.contracts) + ' 份',
        delta: relativeDelta(data.cashflow.contracts, compare.cashflow.contracts),
      },
      {
        label: '单均合同',
        current: money2(data.cashflow.avgOrder),
        previous: money2(compare.cashflow.avgOrder),
        delta: relativeDelta(data.cashflow.avgOrder, compare.cashflow.avgOrder),
      },
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl border border-slate-200/70 bg-slate-50/60 px-4 py-2 text-[11px] leading-relaxed dark:border-slate-800 dark:bg-slate-800/30">
      <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
        <TrendingUp className="h-3 w-3" />
        环比 {compare.statMonth ?? '上一批'}
      </span>
      {chips.map((chip) => (
        <span key={chip.label} className="inline-flex items-baseline gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">{chip.label}</span>
          <span className={cn('font-semibold tabular-nums', DELTA_TONE[chip.delta.tone])}>{chip.delta.text}</span>
          <span className="tabular-nums text-slate-500 dark:text-slate-400">
            {chip.previous} → {chip.current}
          </span>
        </span>
      ))}
      <span className="ml-auto text-slate-500 dark:text-slate-400">
        对比批次 #{compare.reportId}
        {compare.centerName ? ' · ' + compare.centerName : ''} · 同口径重算
      </span>
    </div>
  );
}

/** 板块之间的小节标题：给大屏一个从上到下的阅读顺序，不抢卡片标题。 */
function SectionHead({ index, title, hint }: { index: string; title: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <span className="text-[11px] font-semibold tabular-nums text-brand-500">{index}</span>
      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{title}</span>
      {hint && <span className="hidden text-[11px] text-slate-500 sm:inline dark:text-slate-500">{hint}</span>}
      <span className="h-px flex-1 bg-gradient-to-r from-slate-200 to-transparent dark:from-slate-800" />
    </div>
  );
}

function PanelTitle({ title, description, icon }: { title: string; description: string; icon?: React.ReactNode }) {
  return <CardHeader title={title} description={description} icon={icon} className="px-5 pb-1 pt-4" />;
}

/** 续生率：预存与未预存的转化差，是这块板最该被看见的一行。 */
function FunnelPanel({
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
            icon={<CalendarClock className="h-5 w-5 text-slate-500" />}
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
          icon={<CalendarClock className="h-5 w-5 text-slate-500" />}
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
            icon={<Users className="h-5 w-5 text-slate-500" />}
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
            icon={<GraduationCap className="h-5 w-5 text-slate-500" />}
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
            <p className="py-6 text-center text-xs text-slate-500">已续生学生暂时没有正余额课时</p>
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
                <p className="py-6 text-center text-xs text-slate-500">没有符合条件的学生</p>
              ) : (
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-white text-[11px] text-slate-500 dark:bg-slate-900">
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
                          <td className="py-2 pr-3 text-slate-500">{student.managerName || '未分配'}</td>
                          <td className="py-2 pr-3 text-slate-500">{student.grade ?? '—'}</td>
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
                          <span className="ml-1.5 text-[11px] text-slate-500">{student.studentId}</span>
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
function SubjectPanel({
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

/** 现金流明细的一行：率与单产都按学生口径算，业绩表的两个数只做悬停对照 */
interface CashRow {
  manager: string;
  cashflow: number;
  gross: number;
  refund: number;
  refundRate: number | null;
  task: number;
  completion: number | null;
  personalized: number | null;
  contracts: number;
  /** 学生口径分母：该学管名下的学生数（续生率-学生明细） */
  base: number;
  renewed: number;
  rate: number | null;
  perStudent: number | null;
  /** 业绩表口径，只用于 tooltip */
  perfRenewed: number;
  perfTutored: number | null;
}

/**
 * 学管明细的聚合结果：率与单产都按学生口径算，行里再带业绩表的两个数做悬停对照。
 * 提到组件外面是为了让导出的 CSV 和屏幕上的表格用同一份行数据：
 * 早先页头那颗「导出当前视图」读的是 Excel 业绩表的行，屏幕读的是 /analytics/bi，
 * Boss 业绩同步之后两边就不是同一个数了。
 */
export interface CashSummary {
  rows: CashRow[];
  totalBase: number;
  totalRenewed: number;
  totalRate: number | null;
  totalPerStudent: number | null;
  hasRoster: boolean;
}

/**
 * 续生率只有一个口径：续生率-学生明细（一人一行，renewed 是该生的整生续费标志）。
 * 业绩表（manager_perf）里的 renewed/tutored 是学管自报的带生量，和这张学生表对不上
 * （李文梅 5/8 对 7/10、李厚旺 8/28 对 13/28），同一屏放两个数会让人拿它去考核。
 * 所以明细表按学生表聚合，业绩表那两个数只留作悬停对照。
 */
export function buildCashSummary(data: BiOverview, students: RateStudentRow[]): CashSummary {
  const cashflow = data.cashflow;
  const roster = new Map<string, { base: number; renewed: number }>();
  for (const student of students) {
    const key = (student.managerName || '').trim() || '未分配';
    const cell = roster.get(key) ?? { base: 0, renewed: 0 };
    cell.base += 1;
    if (student.renewed) cell.renewed += 1;
    roster.set(key, cell);
  }
  const hasRoster = students.length > 0;
  const managerView = cashflow.department == null || cashflow.department === '学习管理部';
  /** 学生表里有、业绩表里没有的学管（只剩「未分配」这类挂账学生）：补一行 0 收款，合计才对得上顶部漏斗带。
      「全部」也要把未分配带上，否则明细 235 会和顶部漏斗 236 对不上；
      规划部/精品课堂部只看本部门签单人，不掺学管名册。 */
  const includeUnassigned = managerView || cashflow.department === '全部';
  const extraManagers =
    hasRoster && includeUnassigned
      ? [...roster.keys()].filter((name) => !cashflow.byManager.some((row) => (row.manager || '').trim() === name))
      : [];
  /** 明细行：学生口径的分子分母 + 业绩表那两个数当悬停对照，另加「未分配」这类只在学生表里的行 */
  const rows: CashRow[] = cashflow.byManager.map((row) => {
    const cell = roster.get((row.manager || '').trim() || '未分配');
    const base = cell?.base ?? row.tutored ?? 0;
    const renewed = cell?.renewed ?? row.renewed ?? 0;
    const gross = row.gross ?? row.cashflow;
    const refund = row.refund ?? 0;
    return {
      manager: row.manager,
      cashflow: row.cashflow,
      gross,
      refund,
      // 后端给了 null 就是「这个月没有实时退费口径」，沿用 null 显示 —；
      // 只有老接口完全没这个字段时才退回用毛额与退费现算。
      refundRate: row.refundRate !== undefined ? row.refundRate : gross > 0 ? (refund / gross) * 100 : null,
      task: row.task,
      completion: row.completion,
      personalized: row.productCashflow ? row.productCashflow.one2one + row.productCashflow.one2many : null,
      contracts: row.contracts,
      base,
      renewed,
      rate: base > 0 ? (renewed / base) * 100 : null,
      perStudent: base > 0 ? row.cashflow / base : null,
      perfRenewed: row.renewed ?? 0,
      perfTutored: row.tutored ?? null,
    };
  });
  for (const name of extraManagers) {
    const cell = roster.get(name);
    if (!cell) continue;
    rows.push({
      manager: name,
      cashflow: 0,
      gross: 0,
      refund: 0,
      refundRate: null,
      task: 0,
      completion: null,
      personalized: 0,
      contracts: 0,
      base: cell.base,
      renewed: cell.renewed,
      rate: cell.base > 0 ? (cell.renewed / cell.base) * 100 : null,
      perStudent: null,
      perfRenewed: 0,
      perfTutored: null,
    });
  }
  // 学管档的分母是全部学生（含未分配）；非学管档的分母只能是当前部门这几行，
  // 否则规划部会显示 0 收款 / 236 人，续生率被拉到 61%。
  const totalBase = managerView
    ? hasRoster
      ? [...roster.values()].reduce((sum, cell) => sum + cell.base, 0)
      : cashflow.tutored
    : rows.reduce((sum, row) => sum + row.base, 0);
  const totalRenewed = managerView
    ? hasRoster
      ? [...roster.values()].reduce((sum, cell) => sum + cell.renewed, 0)
      : cashflow.renewedStudents
    : rows.reduce((sum, row) => sum + row.renewed, 0);
  const totalRate = totalBase > 0 ? (totalRenewed / totalBase) * 100 : null;
  const totalPerStudent = totalBase > 0 ? cashflow.total / totalBase : null;
  return { rows, totalBase, totalRenewed, totalRate, totalPerStudent, hasRoster };
}

function CashflowPanel({
  data,
  summary,
  reportId,
  refreshKey,
  department,
  onDepartment,
  onDrill,
  onSaved,
}: {
  data: BiOverview;
  summary: CashSummary;
  reportId: number;
  refreshKey?: number;
  department: string;
  onDepartment: (value: string) => void;
  onDrill: (payload: DrillPayload) => void;
  onSaved?: () => void;
}) {
  const { cashflow, deposit } = data;
  const maxCash = Math.max(1, ...cashflow.byManager.map((item) => item.cashflow));
  const [perfBusy, setPerfBusy] = useState(false);
  const [targetOpen, setTargetOpen] = useState(false);
  /** 目标按「万元」编辑，存库换算成元；空串 = 清除覆盖，回到无目标 */
  const [targetDraft, setTargetDraft] = useState<Record<string, string>>({});
  const [targetBusy, setTargetBusy] = useState(false);
  const [targetError, setTargetError] = useState<string | null>(null);
  /** 归属部门的人工覆盖：BOSS 只回学习中心，先按人事主岗位推断，再让人改 */
  const [deptOpen, setDeptOpen] = useState(false);
  const [deptDraft, setDeptDraft] = useState<Record<string, string>>({});
  const [deptBusy, setDeptBusy] = useState(false);
  const [deptError, setDeptError] = useState<string | null>(null);
  const { rows: managerRows, totalBase, totalRenewed, totalRate, totalPerStudent, hasRoster } = summary;
  /** 只有学管（学习管理部）才有目标额与带生量；「全部」是跨部门总览，不套学管目标 */
  const managerScope = department === '学习管理部';
  const scopeName = department === '' ? '全部' : department;
  const personalizedShare = cashflow.total > 0 ? ((cashflow.personalized ?? 0) / cashflow.total) * 100 : null;
  /** 业绩人员明细：按姓名筛 + 点表头排序（仅影响表格，不动合计与导出） */
  const [managerKeyword, setManagerKeyword] = useState('');
  const [managerSort, setManagerSort] = useState<SortState<
    'manager' | 'cashflow' | 'personalized' | 'contracts' | 'refundRate' | 'renewed' | 'rate' | 'perStudent'
  > | null>(null);
  const tableRows = useMemo(() => {
    const kw = managerKeyword.trim();
    const list = kw ? managerRows.filter((row) => row.manager.includes(kw)) : managerRows;
    return sortTableRows(list, managerSort, {
      manager: (row) => row.manager,
      cashflow: (row) => row.cashflow,
      personalized: (row) => row.personalized,
      contracts: (row) => row.contracts,
      refundRate: (row) => row.refundRate,
      renewed: (row) => (row.base > 0 ? row.renewed / row.base : null),
      rate: (row) => row.rate,
      perStudent: (row) => row.perStudent,
    });
  }, [managerRows, managerKeyword, managerSort]);

  /**
   * 合同级下钻：聚合卡片说的是「某学管做了多少钱」，
   * 点进来必须能落到每一个学生、每一份合同，否则看板只是好看。
   */
  async function openPerf(
    title: string,
    opts: { person?: string; product?: string; refundOnly?: boolean; department?: string } = {},
  ) {
    if (perfBusy) return;
    setPerfBusy(true);
    try {
      const query = new URLSearchParams({ reportId: String(reportId) });
      if (opts.person) query.set('person', opts.person);
      if (opts.product) query.set('product', opts.product);
      if (opts.department) query.set('department', opts.department);
      const res = await api.get<{ rows: PerfDealRow[] }>('/renewal/analytics/perf-detail?' + query.toString());
      // 退费下钻只要退过钱的合同：业绩明细是合同级数据，有退费的通常只有几行，
      // 在已经按人筛过的结果上再过滤，不必为此多开一个后端接口。
      const rows = (res.rows ?? []).filter((row) => !opts.refundOnly || row.refundAmount > 0);
      onDrill({
        kind: 'perf',
        title,
        subtitle: opts.refundOnly ? '只含退费合同 · 按金额降序' : '学生级续费明细 · 按金额降序',
        rows,
      });
    } catch (err) {
      onDrill({ kind: 'perf', title, subtitle: '取数失败：' + (err as Error).message, rows: [] });
    } finally {
      setPerfBusy(false);
    }
  }

  /**
   * 按月下钻：退费趋势某个点（或某条线某个点）对应的当月退费合同。
   * 口径与趋势同一个接口家族（refund-trend/contracts），summary 能对回图上那个月的退费、现金流入、退费率。
   * 范围缺省 = 当月全部；带 scope = 该学管或产品当月（点某条线的圆点）。
   */
  async function openRefundMonth(month: string, scope?: RefundMonthScope, departmentFilter?: string) {
    if (perfBusy) return;
    setPerfBusy(true);
    const title = scope ? scope.key + ' · ' + month + ' 退费合同' : month + ' · 退费合同';
    try {
      const query = new URLSearchParams({ reportId: String(reportId), month });
      if (scope?.dimension === 'manager') query.set('person', scope.key);
      if (scope?.dimension === 'product') query.set('product', scope.key);
      if (departmentFilter) query.set('department', departmentFilter);
      const res = await api.get<{ detail: RenewalRefundMonthDetail }>(
        '/renewal/analytics/refund-trend/contracts?' + query.toString(),
      );
      const detail = res.detail;
      const s = detail.summary;
      const rows: PerfDealRow[] = detail.rows ?? [];
      onDrill({
        kind: 'perf',
        title,
        subtitle:
          month +
          (scope
            ? ' · 只含该' + (scope.dimension === 'manager' ? '学管' : '产品') + '当月退过费的合同'
            : ' · 当月退过费的合同') +
          ' · 按退费金额降序',
        rows,
        summary: [
          { label: '退费合同', value: count(s.refundContracts) + ' 份' },
          { label: '当月合同', value: count(s.monthContracts) + ' 份' },
          { label: '退费合计', value: yuanSmall(s.refundTotal), tone: 'rose' },
          { label: '现金流入', value: yuanSmall(s.grossTotal) },
          { label: '退费率', value: pct2(s.refundRate) },
        ],
      });
    } catch (err) {
      onDrill({
        kind: 'perf',
        title,
        subtitle: '取数失败：' + (err instanceof Error ? err.message : '取数失败'),
        rows: [],
      });
    } finally {
      setPerfBusy(false);
    }
  }

  /**
   * 名册外那段说明拼成一整句：JSX 里跨行写中文会在换行处塞进空格（「6.77 万 收款」「， 是」），
   * 拼好再塞进去，排版才是干净的。
   */
  const offRosterNote = (() => {
    const off = cashflow.offRoster;
    if (!off || off.contracts <= 0) return '';
    const names =
      off.persons.length > 0
        ? off.persons.slice(0, 3).join('、') + (off.persons.length > 3 ? ' 等 ' + off.persons.length + ' 人' : '')
        : '其他签单人';
    return (
      '名册外另有 ' +
      money2(off.amount) +
      ' 收款（续费合同 ' +
      off.contracts +
      ' 份），是' +
      names +
      '签的。这些签单人不在学管表里，不计入达成率与生均单产。'
    );
  })();

  function drillManagers(title: string, rows: ManagerDrillRow[]) {
    onDrill({ kind: 'managers', title, subtitle: '学管现金流', rows });
  }

  function openTargets() {
    const draft: Record<string, string> = {};
    // 「未分配」不是学管，设目标也没有归属人；后端也会拒，这里先不列出来
    for (const row of managerRows.filter((row) => row.manager !== '' && row.manager !== '未分配')) {
      draft[row.manager] = row.task > 0 ? String(Math.round((row.task / 10000) * 100) / 100) : '';
    }
    setTargetDraft(draft);
    setTargetError(null);
    setTargetOpen(true);
  }

  function openDepartments() {
    const draft: Record<string, string> = {};
    for (const row of cashflow.personDepartments ?? []) {
      draft[row.person] = row.department;
    }
    setDeptDraft(draft);
    setDeptError(null);
    setDeptOpen(true);
  }

  /** 空串 = 删除人工覆盖，回到按人事主岗位推断 */
  async function saveDepartments() {
    if (deptBusy) return;
    setDeptBusy(true);
    setDeptError(null);
    try {
      const rows = Object.entries(deptDraft).map(([person, department]) => ({ person, department }));
      await api.put('/renewal/analytics/person-departments', { reportId, rows });
      setDeptOpen(false);
      onSaved?.();
    } catch (err) {
      setDeptError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setDeptBusy(false);
    }
  }

  /** 目标额是「现金流 / 有效任务」的分母：不设目标，达成率永远是 — */
  async function saveTargets() {
    if (targetBusy) return;
    setTargetBusy(true);
    setTargetError(null);
    try {
      const targets = Object.entries(targetDraft).map(([managerName, raw]) => {
        const text = raw.trim();
        const wan = text === '' ? null : Number(text);
        if (wan !== null && (!Number.isFinite(wan) || wan < 0)) throw new Error(managerName + ' 的目标要填非负数字');
        return { managerName, targetAmount: wan === null ? null : Math.round(wan * 10000) };
      });
      await api.put('/renewal/analytics/manager-targets', { reportId, targets });
      setTargetOpen(false);
      onSaved?.();
    } catch (err) {
      setTargetError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setTargetBusy(false);
    }
  }

  // 部门芯片固定按总部四部门列，没有业绩的部门也留一个 0 元入口：
  // 这样「这个月班主任一分钱没收」看得出来，而不是芯片直接消失让人以为口径没覆盖。
  const presentDepts = new Map((cashflow.departments ?? []).map((item) => [item.name, item]));
  const deptChips = DEPARTMENTS.filter((name) => name !== '其他' || presentDepts.has(name)).map(
    (name) =>
      presentDepts.get(name) ?? { name, cashflow: 0, contracts: 0, persons: 0, personalized: 0, inferred: false },
  );

  return (
    <div className="space-y-4">
      {/* 部门筛选：BOSS 的归属部门只回学习中心，这里用「人工设定 > 组织名 > 人事主岗位」的三层归属，
          学管默认落在学习管理部，首页先看学管的个性化业绩。 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">归属部门</span>
        <button
          type="button"
          onClick={() => onDepartment('')}
          className={
            'rounded-full border px-2.5 py-1 text-[11px] transition-colors ' +
            (department === ''
              ? 'border-slate-800 bg-slate-800 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
              : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800')
          }
        >
          全部
        </button>
        {deptChips.map((item) => (
          <button
            key={item.name}
            type="button"
            onClick={() => onDepartment(item.name)}
            title={item.name + ' · ' + item.persons + ' 人 · 合同 ' + item.contracts + ' 份'}
            className={
              'rounded-full border px-2.5 py-1 text-[11px] transition-colors ' +
              (department === item.name
                ? 'border-slate-800 bg-slate-800 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800')
            }
          >
            {item.name}
            {item.inferred ? '*' : ''}
            <span className="ml-1 tabular-nums opacity-60">{money2(item.cashflow)}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={openDepartments}
          className="ml-auto rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          设置归属
        </button>
      </div>
      {(cashflow.departments ?? []).some((item) => item.inferred) && (
        <p className="-mt-2 text-[11px] text-slate-500 dark:text-slate-400">
          带 *
          的部门是按人事主岗位推断的（学管师→学习管理部，授课老师→个性化教学部，学规师→学习规划部，其余签单人→学习规划部；班主任/班课负责人请点「设置归属」手动设到精品课堂部）。
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <KpiCard
          label={
            managerScope
              ? '学管业绩（未扣退费）'
              : department === ''
                ? '全部业绩（未扣退费）'
                : scopeName + '业绩（未扣退费）'
          }
          value={money2(cashflow.gross ?? cashflow.total)}
          tone="amber"
          icon={<Activity className="h-4 w-4" />}
          hint={
            '扣退费净业绩 ' +
            money2(cashflow.total) +
            (managerScope
              ? ' · 目标 ' + money2(cashflow.task) + ' · 缺口 ' + money2(Math.max(0, cashflow.task - cashflow.total))
              : '') +
            (department === '' ? ' · 所有部门' : '') +
            ' · 退费 ' +
            money2(cashflow.refund ?? 0) +
            ' · 退费率 ' +
            pctOrDash(cashflow.refundRate ?? null)
          }
        />
        <KpiCard
          label="退费率"
          value={pctOrDash(cashflow.refundRate ?? null)}
          tone="red"
          icon={<CircleSlash className="h-4 w-4" />}
          onClick={
            managerScope && (cashflow.refund ?? 0) > 0 ? () => openPerf('退费明细', { refundOnly: true }) : undefined
          }
          hint={
            '退费 ' +
            money2(cashflow.refund ?? 0) +
            ' / 现金流入 ' +
            money2(cashflow.gross ?? cashflow.total) +
            '（不扣退费）'
          }
        />
        {/* 个性化现金流单列一张卡：1对1 + 1对多 才是这门业务的收款主力，班课与其他不混进来 */}
        <KpiCard
          label={managerScope ? '学管个性化业绩' : '个性化现金流'}
          value={money2(cashflow.personalized ?? 0)}
          tone="sky"
          icon={<BadgeDollarSign className="h-4 w-4" />}
          hint={
            '1对1 + 1对多 · 占' +
            (managerScope ? '学管' : department !== '' ? '部门' : '') +
            '现金流 ' +
            pctOrDash(personalizedShare) +
            (personalizedShare != null && personalizedShare > 100 ? '（班课/其他退费冲抵）' : '')
          }
        />
        <KpiCard
          label="单均合同"
          value={money2(cashflow.avgOrder)}
          tone="emerald"
          icon={<CheckCircle2 className="h-4 w-4" />}
          hint={'分母 = ' + cashflow.contracts + (managerScope ? ' 份续费合同' : ' 份合同')}
        />
        <KpiCard
          label={managerScope ? '续费合同' : '合同份数'}
          value={count(cashflow.contracts)}
          unit="份"
          tone="brand"
          icon={<CheckCircle2 className="h-4 w-4" />}
          hint={
            cashflow.perfSource === 'live'
              ? managerScope
                ? '学管名册内 · 同生同年级并一单'
                : '新签 + 续费 · 合同级去重'
              : '同生同年级并一单'
          }
        />
        {/* 分母跟明细表同源：学管名下学生数；没有续生率明细时才退回业绩表的带生量 */}
        <KpiCard
          label={managerScope ? '生均单产' : '人均单产'}
          value={money2(
            managerScope
              ? (totalPerStudent ?? cashflow.perStudent)
              : cashflow.byManager.length > 0
                ? cashflow.total / cashflow.byManager.length
                : null,
          )}
          tone="violet"
          icon={<Users className="h-4 w-4" />}
          hint={
            managerScope
              ? hasRoster
                ? '分母 = 学管名册内 ' + totalBase + ' 人'
                : '分母 = 业绩表带生 ' + cashflow.tutored + ' 人'
              : '分母 = 当前部门 ' + cashflow.byManager.length + ' 人'
          }
        />
      </div>

      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        {cashflow.perfSource === 'live'
          ? '业绩口径：Boss 实时快照' +
            (cashflow.perfSyncedAt ? '（' + cashflow.perfSyncedAt + '）' : '') +
            '，合同级明细可直接下钻'
          : '业绩尚未同步：金额、合同、产品结构与达成计算暂为空；请到「经营看板」同步 BOSS 业绩快照。'}
        。合同按「业绩人员 + 学生 + 年级」去重：同一笔续费被产品拆成 1对1 / 小班 / 其他
        多行的，只算一单，否则单均合同会被摊薄。
        {managerScope ? '' : '部门口径的合同数含新签合同，学管口径只数续费合同。'}
        {offRosterNote !== '' && <> {offRosterNote}</>}
      </p>

      {managerScope && cashflow.task <= 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <span>这个月还没设目标，达成率会一直显示「—」。</span>
          <button
            type="button"
            onClick={openTargets}
            className="font-medium underline underline-offset-2 hover:no-underline"
          >
            现在设目标
          </button>
        </div>
      )}

      <SectionHead
        index="01"
        title={managerScope ? '达成与结构' : '结构与预存'}
        hint={managerScope ? '目标缺口、产品构成与预存前置动作' : '这个部门的产品构成与预存前置动作'}
      />
      {/* 三张卡同一行：高度由最高的那张决定，图表区各占一份 flex，底部数字贴底，避免高低不齐 */}
      <div className={'grid gap-4 ' + (managerScope ? 'xl:grid-cols-3' : 'xl:grid-cols-2')}>
        {managerScope && (
          <Card className="flex h-full flex-col">
            <div className="flex items-start justify-between gap-2">
              <PanelTitle title="目标达成" description="学管净业绩（已扣退费）/ 有效任务 · 点仪表看学管明细" />
              <button
                type="button"
                onClick={openTargets}
                className="mr-4 mt-4 shrink-0 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                设目标
              </button>
            </div>
            <CardBody className="flex flex-1 flex-col px-5 pb-4 pt-2">
              <div className="flex flex-1 items-center justify-center">
                <Gauge
                  value={cashflow.completion}
                  label="达成率"
                  caption={'净业绩 ' + money2(cashflow.total) + ' / 目标 ' + money2(cashflow.task)}
                  onPick={() =>
                    drillManagers(
                      '目标达成 · 学管明细',
                      managerRows.map((row) => ({
                        manager: row.manager,
                        cashflow: row.cashflow,
                        task: row.task,
                        completion: row.completion,
                        contracts: row.contracts,
                        renewed: row.renewed,
                        tutored: row.base,
                        rate: row.rate,
                        perStudent: row.perStudent,
                      })),
                    )
                  }
                />
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <BiStat
                  label="已扣退费净业绩"
                  value={money2(cashflow.total)}
                  tone="amber"
                  hint={
                    '未扣退费 ' + money2(cashflow.gross ?? cashflow.total) + ' · 退费 ' + money2(cashflow.refund ?? 0)
                  }
                />
                <BiStat
                  label="退费率"
                  value={pctOrDash(cashflow.refundRate ?? null)}
                  tone="amber"
                  hint={'退费 ÷ 未扣退费现金流入'}
                />
              </div>
            </CardBody>
          </Card>
        )}

        <Card className="flex h-full flex-col">
          <PanelTitle title="产品结构" description="按学管净业绩（已扣退费）· 点一段看学生级合同明细" />
          <CardBody className="flex flex-1 items-center px-5 pb-4 pt-2">
            <Donut
              data={cashflow.byProduct.map((item, index) => ({
                // 退费可能把某个产品冲成负数（常见于产品类型缺失的退费单），
                // 图例上标出来，别让人以为算错了。
                label: item.amount < 0 ? item.product + '（含退费）' : item.product,
                value: item.amount,
                color: [SKY, PURPLE, GREEN, GRAY][index % 4],
              }))}
              centerValue={money2(cashflow.total)}
              centerLabel={managerScope ? '学管净业绩' : '净业绩'}
              formatValue={(value) => money2(value)}
              onPick={(label) => openPerf('产品结构 · ' + label, { product: label.replace('（含退费）', '') })}
            />
          </CardBody>
        </Card>

        <Card className="flex h-full flex-col">
          <PanelTitle title="定金券：建券 → 已支付 → 已使用" description="券状态进度 · 全局口径，不随部门筛选" />
          <CardBody className="flex flex-1 flex-col px-5 pb-4 pt-2">
            <div className="flex flex-1 flex-col justify-center gap-2">
              <BiStat label="建券面额" value={money2(deposit.amount)} hint={deposit.coupons + ' 张'} tone="sky" />
              <BiStat
                label="已支付"
                value={money2(deposit.paidAmount)}
                hint={
                  deposit.paidCount +
                  ' 张 · 支付率 ' +
                  pctOrDash(deposit.coupons > 0 ? (deposit.paidCount / deposit.coupons) * 100 : null)
                }
                tone="emerald"
              />
              <BiStat
                label="已使用（核销）"
                value={money2(deposit.usedAmount)}
                hint={
                  deposit.usedCount +
                  ' 张 · 使用率 ' +
                  pctOrDash(deposit.paidCount > 0 ? (deposit.usedCount / deposit.paidCount) * 100 : null)
                }
                tone="amber"
              />
            </div>
            <p className="pt-2 text-[11px] text-slate-500 dark:text-slate-400">
              券面额与后续合同业绩不直接等值；「已使用」仅表示券已核销，不等同于已转合同或已收款。
            </p>
          </CardBody>
        </Card>
      </div>

      <SectionHead
        index="02"
        title={managerScope ? '学管拆解' : department === '' ? '人员拆解' : scopeName + '拆解'}
        hint={
          managerScope
            ? '谁在扛现金流，谁的带生效率更高'
            : department === ''
              ? '所有部门里谁在扛现金流'
              : '这个部门里谁在扛现金流'
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <PanelTitle
            title={managerScope ? '学管业绩' : department === '' ? '人员业绩' : scopeName + '业绩'}
            description={
              managerScope
                ? '条形 = 学管业绩（扣退费），右侧写达成率 · 点一行看学生级合同'
                : '条形 = 学管业绩（扣退费）· 点一行看学生级合同'
            }
          />
          <CardBody className="space-y-3 px-5 pb-4 pt-2">
            {cashflow.byManager.map((row) => (
              <div
                key={row.manager}
                role="button"
                tabIndex={0}
                onClick={() => openPerf(row.manager + ' · 学生续费明细', { person: row.manager })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ')
                    openPerf(row.manager + ' · 学生续费明细', { person: row.manager });
                }}
                className="cursor-pointer rounded-lg px-1 py-0.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">{row.manager}</span>
                  <span className="tabular-nums text-slate-500 dark:text-slate-400">
                    {managerScope ? (
                      <>
                        {money2(row.cashflow)} / {money2(row.task)} ·{' '}
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {pctOrDash(row.completion)}
                        </span>
                      </>
                    ) : (
                      <>
                        {money2(row.cashflow)} / {row.contracts} 份
                      </>
                    )}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: Math.max(0, Math.min(100, (row.cashflow / maxCash) * 100)) + '%',
                      backgroundColor: SKY,
                    }}
                  />
                </div>
              </div>
            ))}
          </CardBody>
        </Card>

        <Card>
          <PanelTitle
            title={managerScope ? '学管明细' : department === '' ? '人员明细' : scopeName + '明细'}
            description={
              managerScope
                ? '续生率与单产同分母：该学管名下学生数（续生率明细）· 合同数按「人 + 学生 + 年级」去重'
                : department === ''
                  ? '跨部门全部业绩人员（含未分配）；合同数按「人 + 学生 + 年级」去重'
                  : '这些人员不在学管名册里，续生率留空；合同数按「人 + 学生 + 年级」去重'
            }
          />
          <CardBody className="px-5 pb-4 pt-2">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <input
                value={managerKeyword}
                onChange={(event) => setManagerKeyword(event.target.value)}
                placeholder={managerScope ? '搜学管' : '搜人员'}
                aria-label="筛选业绩人员明细"
                className="w-40 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">
                筛出 {tableRows.length} / {managerRows.length} 人 · 点表头排序
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <SortHeader
                      label={managerScope ? '学管' : '人员'}
                      sortKey="manager"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'asc'))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="学管业绩"
                      title="学管业绩 = 新签 + 续费 − 退费 · 点表头排序"
                      sortKey="cashflow"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'desc'))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="个性化"
                      sortKey="personalized"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'desc'))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="合同"
                      sortKey="contracts"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'desc'))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="退费率"
                      title="退费 ÷ 现金流入（新签 + 续费，不扣退费）· 点表头排序"
                      sortKey="refundRate"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'desc'))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="续生 / 带生"
                      title="分子 = 续生率明细里「本月是否续费 = 是」的学生数；分母 = 该学管名下学生数 · 点表头按续生比分排序"
                      sortKey="renewed"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'desc'))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="续生率"
                      sortKey="rate"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'desc'))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="带生单产"
                      sortKey="perStudent"
                      sort={managerSort}
                      onSort={(key) => setManagerSort((prev) => nextSort(prev, key, 'desc'))}
                      className="py-2"
                    />
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((row) => {
                    const quiet = row.cashflow === 0 && row.contracts === 0;
                    return (
                      <tr
                        key={row.manager}
                        className="border-b border-slate-50 transition-colors last:border-0 hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/40"
                      >
                        <td
                          className={cn(
                            'py-2 pr-3 font-medium',
                            quiet ? 'text-slate-500 dark:text-slate-400' : 'text-slate-700 dark:text-slate-200',
                          )}
                        >
                          {quiet ? (
                            <span title="这批学生没有分配学管，收款不计在任何学管名下">{row.manager}</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openPerf(row.manager + ' · 学生续费明细', { person: row.manager })}
                              title="查看该学管的合同级明细"
                              className="rounded font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300"
                            >
                              {row.manager}
                            </button>
                          )}
                        </td>
                        <td className="py-2 pr-3 tabular-nums text-slate-600 dark:text-slate-300">
                          {money2(row.cashflow)}
                        </td>
                        {/* 个性化 = 该学管 1对1 + 1对多 的收款，班课与其他不放进来 */}
                        <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                          {row.personalized == null ? '—' : money2(row.personalized)}
                        </td>
                        <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{row.contracts}</td>
                        <td
                          className="py-2 pr-3 tabular-nums"
                          title={'退费 ' + money2(row.refund) + ' / 现金流入 ' + money2(row.gross)}
                        >
                          {row.refund > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                openPerf(row.manager + ' · 退费明细', { person: row.manager, refundOnly: true })
                              }
                              className="rounded text-rose-600 underline-offset-2 hover:underline dark:text-rose-400"
                            >
                              {pctOrDash(row.refundRate)}
                            </button>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">{pctOrDash(row.refundRate)}</span>
                          )}
                        </td>
                        <td
                          className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400"
                          title={'业绩表口径：续费 ' + row.perfRenewed + ' / 带生 ' + (row.perfTutored ?? '—')}
                        >
                          {row.renewed} / {row.base}
                        </td>
                        <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                          {pctOrDash(row.rate)}
                        </td>
                        <td className="py-2 tabular-nums text-slate-500 dark:text-slate-400">
                          {row.perStudent == null ? '—' : money2(row.perStudent)}
                        </td>
                      </tr>
                    );
                  })}
                  {managerRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        {managerScope
                          ? '还没有学管业绩数据'
                          : department === ''
                            ? '还没有业绩数据'
                            : '这个部门还没有业绩数据'}
                      </td>
                    </tr>
                  )}
                  {managerRows.length > 0 && tableRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        没有符合条件的人员
                      </td>
                    </tr>
                  )}
                </tbody>
                {tableRows.length > 0 && (
                  <tfoot>
                    {/* 合计行：分子分母都学生口径，跟顶部漏斗带同一个数；对不上的话这一行会自己暴露 */}
                    <tr className="border-t border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200">
                      <td className="py-2 pr-3 font-medium">合计</td>
                      <td className="py-2 pr-3 font-semibold tabular-nums">{money2(cashflow.total)}</td>
                      <td className="py-2 pr-3 font-semibold tabular-nums">{money2(cashflow.personalized ?? 0)}</td>
                      <td className="py-2 pr-3 font-semibold tabular-nums">{cashflow.contracts}</td>
                      <td className="py-2 pr-3 font-semibold tabular-nums">{pctOrDash(cashflow.refundRate ?? null)}</td>
                      <td className="py-2 pr-3 font-semibold tabular-nums">
                        {totalRenewed} / {totalBase}
                      </td>
                      <td className="py-2 pr-3 font-semibold tabular-nums">{pctOrDash(totalRate)}</td>
                      <td className="py-2 font-semibold tabular-nums">
                        {totalPerStudent == null ? '—' : money2(totalPerStudent)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </CardBody>
        </Card>
      </div>

      <div className="mt-5">
        <DailyIncomeCard daily={data.dailyIncome} month={data.month ?? null} />
      </div>

      <div className="mt-5">
        <RefundTrendCard
          reportId={reportId}
          refreshKey={refreshKey}
          onPick={(dimension, key, departmentFilter) => {
            if (dimension === 'manager')
              openPerf(key + ' · 退费明细', { person: key, refundOnly: true, department: departmentFilter });
            else openPerf(key + ' · 退费明细', { product: key, refundOnly: true, department: departmentFilter });
          }}
          onMonthPick={(month, scope, departmentFilter) => {
            void openRefundMonth(month, scope, departmentFilter);
          }}
        />
      </div>

      <div className="mt-5">
        <TeacherCommissionCard reportId={reportId} refreshKey={refreshKey} />
      </div>

      <Modal
        open={targetOpen}
        onClose={() => {
          if (!targetBusy) setTargetOpen(false);
        }}
        size="md"
        title="本月业绩目标"
        description="按学管填万元，空着表示这个月不设目标；保存后达成率与目标缺口立刻按新分母算。"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setTargetOpen(false)}
              disabled={targetBusy}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="button"
              onClick={saveTargets}
              disabled={targetBusy}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              {targetBusy ? '保存中…' : '保存'}
            </button>
          </div>
        }
      >
        <div className="space-y-2">
          {managerRows
            .filter((row) => row.manager !== '' && row.manager !== '未分配')
            .map((row) => (
              <label key={row.manager} className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
                <span className="w-24 shrink-0 truncate">{row.manager}</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={targetDraft[row.manager] ?? ''}
                  onChange={(event) => setTargetDraft((prev) => ({ ...prev, [row.manager]: event.target.value }))}
                  placeholder="0"
                  className="w-32 rounded-lg border border-slate-200 px-2 py-1 text-right tabular-nums dark:border-slate-700 dark:bg-slate-900"
                />
                <span className="text-slate-500 dark:text-slate-400">万</span>
                <span className="ml-auto tabular-nums text-slate-500 dark:text-slate-400">
                  已收 {money2(row.cashflow)}
                </span>
              </label>
            ))}
          {managerRows.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">没有学管明细，先同步 BI 续生率</p>
          )}
          {targetError !== null && <p className="pt-1 text-xs text-red-600 dark:text-red-400">{targetError}</p>}
        </div>
      </Modal>

      <Modal
        open={deptOpen}
        onClose={() => {
          if (!deptBusy) setDeptOpen(false);
        }}
        size="lg"
        title="业绩人员归属部门"
        description="BOSS 的「归属部门」只回学习中心，所以先按人事主岗位推断；这里可以逐人改。班主任/班主任组长/班课负责人和运营主任不在 BOSS 字段里，请在这里手动设定。"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeptOpen(false)}
              disabled={deptBusy}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="button"
              onClick={saveDepartments}
              disabled={deptBusy}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              {deptBusy ? '保存中…' : '保存'}
            </button>
          </div>
        }
      >
        <div className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-1">
          {(cashflow.personDepartments ?? []).map((row) => (
            <label key={row.person} className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="w-24 shrink-0 truncate">{row.person}</span>
              <span className="w-20 shrink-0 text-right tabular-nums text-slate-500 dark:text-slate-400">
                {money2(row.cashflow)}
              </span>
              <select
                value={deptDraft[row.person] ?? ''}
                onChange={(event) => setDeptDraft((prev) => ({ ...prev, [row.person]: event.target.value }))}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">按岗位推断</option>
                {DEPARTMENTS.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">
                {row.source === 'manual' ? '人工' : row.source === 'organization' ? '组织名' : '推断'}
              </span>
            </label>
          ))}
          {(cashflow.personDepartments ?? []).length === 0 && (
            <InlineEmpty title="还没有业绩人员，先同步 BOSS 业绩" className="py-4" />
          )}
          {deptError !== null && <p className="pt-1 text-xs text-red-600 dark:text-red-400">{deptError}</p>}
        </div>
      </Modal>
    </div>
  );
}

const VIEW_TITLE: Record<BiViewKey, { title: string; hint: string }> = {
  funnel: { title: '续生率', hint: '同一批学生，预存过的人续费概率高数倍' },
  subject: { title: '续科率', hint: '紫 = 该科已续，绿 = 本科未续但整生已续' },
  manager: { title: '现金流', hint: '学管维度的收款、达成与带生效率' },
};

/** BI 大板：一个取数入口，三块视图共享同一条预存 → 续生 → 续科 → 现金流漏斗。 */
export default function BiBoard({
  reportId,
  view,
  refreshKey = 0,
  onOpenAction,
}: {
  reportId: number;
  view: BiViewKey;
  refreshKey?: number;
  onOpenAction?: () => void;
}) {
  const [data, setData] = useState<BiOverview | null>(null);
  /** 上一批的同口径数；没有更早的批次时为 null，整条环比不渲染 */
  const [compare, setCompare] = useState<BiCompare | null>(null);
  const [students, setStudents] = useState<RateStudentRow[]>([]);
  const [subjectRows, setSubjectRows] = useState<SubjectRenewalRow[]>([]);
  const [missingRenewed, setMissingRenewed] = useState<MissingSubjectRenewalRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [drill, setDrill] = useState<DrillPayload | null>(null);
  /** 失败后点「重试」自增，和 reportId / refreshKey 一起触发重新取数 */
  const [reload, setReload] = useState(0);
  /** 现金流默认看学管（学习管理部）；空串 = 全部部门 */
  const [department, setDepartment] = useState('学习管理部');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDrill(null);
    Promise.all([
      api.get(
        '/renewal/analytics/bi?reportId=' +
          reportId +
          '&department=' +
          encodeURIComponent(department === '' ? '全部' : department),
      ),
      api.get('/renewal/analytics/rate-students?reportId=' + reportId),
      api.get('/renewal/analytics/subject-renewal?reportId=' + reportId),
    ])
      .then(([biResponse, studentResponse, subjectResponse]) => {
        if (cancelled) return;
        setData((biResponse as { overview: BiOverview }).overview);
        setCompare((biResponse as { compare?: BiCompare | null }).compare ?? null);
        setStudents((studentResponse as { rows?: RateStudentRow[] }).rows ?? []);
        setSubjectRows((subjectResponse as { overview?: { rows?: SubjectRenewalRow[] } }).overview?.rows ?? []);
        setMissingRenewed((subjectResponse as { missingRenewed?: MissingSubjectRenewalRow[] }).missingRenewed ?? []);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'BI 数据加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // 同步之后同一份报表的行内容会变（Boss 实时业绩覆盖金额），只按 reportId 取数会继续看旧数；
    // refreshKey 由页面在「同步完成 / 点刷新」时自增；reload 是失败重试。
  }, [reportId, refreshKey, reload, department]);

  // 学管明细的聚合（率与单产同口径）要在提前 return 之前算好，导出也复用这一份
  const cashSummary = useMemo(() => (data ? buildCashSummary(data, students) : null), [data, students]);

  if (error) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm font-medium text-red-600 dark:text-red-400">BI 数据加载失败</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{error}</p>
        {/* 洞察看板早就给了重试，这里原先只有一行死文案，只能靠页头刷新绕一圈 */}
        <button
          type="button"
          onClick={() => setReload((value) => value + 1)}
          className="mt-3 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          重试
        </button>
      </Card>
    );
  }

  if (!data) {
    return (
      <p className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">正在汇总续生 / 续科 / 现金流…</p>
    );
  }

  const head = VIEW_TITLE[view];
  const cash = cashSummary ?? buildCashSummary(data, students);

  // 早年的月份（2015～2022-08）只有 Boss 的业绩，BI 里没有续科/续生明细。
  // 这种月如果照常画一屏，会看到「续生率 0.00% / 现金流 0.00 万」——把「没这张表」
  // 显示成「一个月一个学生都没续」，比空着更误导。
  if (!loading && data.funnel.base === 0 && data.subject.courses === 0 && data.cashflow.total === 0) {
    return (
      <Card className="p-10 text-center">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">这个统计月没有续科 / 续生明细</p>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          BI 的续科率、续生率明细最早只到 2022-09，再往前的月份系统里没有这两张表。 这个月的合同业绩是真有的（Boss
          能追到 2015-01），去经营看板按同一批次看。
        </p>
        <Link
          to="/operations"
          className="mt-4 inline-block rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          去经营看板 →
        </Link>
      </Card>
    );
  }

  /**
   * 导出和屏幕同源：三块 BI 大板的 CSV 都在这里出，读的就是屏幕上这几份数据。
   * 页头那颗「导出当前视图」在 BI 视图里隐藏（见 RenewalDashboard），
   * 否则同一屏点导出拿到的行来自 Excel 业绩表，和屏幕上的数不是一套。
   */
  const exportCurrent = () => {
    const stamp = '续费BI-' + head.title + '-报表' + reportId;
    if (view === 'manager') {
      downloadCsv(
        stamp + '-学管明细',
        [
          { label: '学管', value: (row: CashRow) => row.manager },
          { label: '学管业绩（扣退费净额）', value: (row: CashRow) => row.cashflow },
          { label: '现金流入（未扣退费）', value: (row: CashRow) => row.gross },
          { label: '退费', value: (row: CashRow) => row.refund },
          {
            label: '退费率（%）',
            value: (row: CashRow) => (row.refundRate == null ? null : Math.round(row.refundRate * 10) / 10),
          },
          { label: '个性化', value: (row: CashRow) => row.personalized },
          { label: '合同', value: (row: CashRow) => row.contracts },
          { label: '续生', value: (row: CashRow) => row.renewed },
          { label: '带生', value: (row: CashRow) => row.base },
          { label: '续生率（%）', value: (row: CashRow) => (row.rate == null ? null : Math.round(row.rate * 10) / 10) },
          { label: '带生单产', value: (row: CashRow) => row.perStudent },
        ],
        cash.rows,
      );
      return;
    }
    if (view === 'subject') {
      downloadCsv(
        stamp + '-科次明细',
        [
          { label: '学生', value: (row: SubjectRenewalRow) => row.studentName },
          { label: '学生ID', value: (row: SubjectRenewalRow) => row.studentId },
          { label: '学管', value: (row: SubjectRenewalRow) => row.manager },
          { label: '年级', value: (row: SubjectRenewalRow) => row.grade },
          { label: '科目', value: (row: SubjectRenewalRow) => row.subject },
          { label: '老师', value: (row: SubjectRenewalRow) => row.teacher },
          { label: '剩余小时', value: (row: SubjectRenewalRow) => row.remainingHours },
          { label: '上月末科目状态', value: (row: SubjectRenewalRow) => row.lastMonthSubjectStatus },
          {
            label: '本月续科',
            value: (row: SubjectRenewalRow) =>
              row.subjectRenewed === 1 ? '是' : row.subjectRenewed === 0 ? '否' : '—',
          },
          { label: '续费小时', value: (row: SubjectRenewalRow) => row.renewHours },
          { label: '标色', value: (row: SubjectRenewalRow) => subjectColorMeta(row.color).label },
        ],
        subjectRows,
      );
      return;
    }
    downloadCsv(
      stamp + '-学生明细',
      [
        { label: '学生', value: (row: RateStudentRow) => row.studentName },
        { label: '学生ID', value: (row: RateStudentRow) => row.studentId },
        { label: '学管', value: (row: RateStudentRow) => row.managerName },
        { label: '年级', value: (row: RateStudentRow) => row.grade },
        { label: '课程', value: (row: RateStudentRow) => row.courseProduct },
        { label: '上1个月课消', value: (row: RateStudentRow) => row.classLast1 },
        { label: '上2个月课消', value: (row: RateStudentRow) => row.classLast2 },
        { label: '本月是否续费', value: (row: RateStudentRow) => (row.renewed ? '是' : '否') },
        { label: '来源行', value: (row: RateStudentRow) => row.sourceRow },
      ],
      students,
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-brand-500">Renewal BI</p>
          <h2 className="mt-1 text-base font-semibold text-slate-800 dark:text-slate-100">{head.title}</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{head.hint}</p>
        </div>
        <div className="flex items-center gap-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            点任意图表 / 榜单 / 表格行可下钻到学生与科次明细
          </p>
          <button
            type="button"
            onClick={exportCurrent}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            导出本页明细
          </button>
        </div>
      </div>

      <PipelineStrip data={data} />
      {compare && <CompareStrip compare={compare} data={data} view={view} />}
      {view === 'funnel' && (
        <FunnelPanel data={data} students={students} subjectRows={subjectRows} loading={loading} onDrill={setDrill} />
      )}
      {view === 'subject' && (
        <>
          <SubjectPanel
            data={data}
            rows={subjectRows}
            students={students}
            missingRenewed={missingRenewed}
            loading={loading}
            onDrill={setDrill}
          />
          <ChurnRadarPanel reportId={reportId} onOpenAction={onOpenAction} />
        </>
      )}
      {view === 'manager' && (
        <CashflowPanel
          data={data}
          summary={cash}
          reportId={reportId}
          refreshKey={refreshKey + reload}
          department={department}
          onDepartment={setDepartment}
          onDrill={setDrill}
          onSaved={() => setReload((value) => value + 1)}
        />
      )}

      <DrillDrawer payload={drill} onClose={() => setDrill(null)} />
    </div>
  );
}
