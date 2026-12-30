import { TrendingUp } from 'lucide-react';
import { CardHeader } from '../../ui/Card';
import { cn } from '../../../lib/utils';
import { count, money2 } from '../../../lib/renewal';
import { pct2, pt2 } from '../../../lib/percent';
import type { HeatCell, HeatRowTotal } from './BiCharts';
import type { OpsDailyIncomeLive } from '../../../lib/operations';
import type { ManagerDrillRow } from './DrillDrawer';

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

export interface BiBucket {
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

export interface BiHeatMatrix {
  rows: string[];
  cols: string[];
  cells: HeatCell[];
  rowTotals: HeatRowTotal[];
  foldedRows?: string[];
  foldedBase?: number;
}

export const PAGE_SIZE = 20;
/** 部门筛选顺序；与后端 personDepartment.DEPARTMENT_NAMES 保持一致 */
export const DEPARTMENTS = ['学习管理部', '个性化教学部', '学习规划部', '精品课堂部', '其他'];
/** 老师续生率榜默认露几行；样本 < 5 人的老师排榜尾并标「样本薄」 */
export const PURPLE = '#8b5cf6';
export const GREEN = '#16a34a';
export const GRAY = '#cbd5e1';
export const SKY = '#0ea5e9';
/** 三个科组固定配色：同一个科组在卡片、条形、图例里必须是同一个颜色 */
export const GROUP_TONE: Record<string, string> = { 数学组: '#6366f1', 文科组: '#f59e0b', 理综组: '#0ea5e9' };

export const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'renewed', label: '已续' },
  { key: 'pending', label: '未续' },
  { key: 'active', label: '近1月有课消·未续' },
] as const;
export type FilterKey = (typeof FILTERS)[number]['key'];

/** 比例统一走 lib/percent：续费分析这一页里的百分比全是两位小数 */
export const pctOrDash = pct2;

/** 剩余小时五档，与后端热力图的列口径一致 */
export function hoursBucket(hours: number) {
  if (hours < 24) return '0-24 小时';
  if (hours < 40) return '24-40 小时';
  if (hours < 60) return '40-60 小时';
  if (hours < 80) return '60-80 小时';
  return '80 小时以上';
}

/** 把任意分组 × 分档的续费明细汇总成和原热力图同口径的矩阵（命中数、样本量、合计）。 */
export function buildCrossMatrix(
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

export const HOUR_COLUMNS = ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上'];

/** 多档合并后的合计率：结论句只比「薄课时」和「厚课时」两端，中间档不单独下结论 */
export function heatColumnMany(matrix: { cells: HeatCell[] }, cols: string[]) {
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
export function heatVerdict(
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
export const GRADE_RANK: Record<string, number> = {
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
export function gradeRank(grade: string) {
  return GRADE_RANK[grade] ?? 99;
}

export function FilterSelect({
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
export function PipelineStrip({ data }: { data: BiOverview }) {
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
export function pointsDelta(
  current: number | null,
  previous: number | null,
): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (current === null || previous === null) return { text: '—', tone: 'flat' };
  const diff = current - previous;
  if (Math.abs(diff) < 0.05) return { text: '持平', tone: 'flat' };
  return { text: pt2(diff), tone: diff > 0 ? 'up' : 'down' };
}

/** 数量类指标（人数 / 科次 / 合同 / 金额）用百分比；上月为 0 时不硬算增长率，只写「上月 0」 */
export function relativeDelta(
  current: number | null,
  previous: number | null,
): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (current === null || previous === null || previous === 0) return { text: '—', tone: 'flat' };
  const diff = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(diff) < 0.05) return { text: '持平', tone: 'flat' };
  return { text: (diff > 0 ? '+' : '−') + Math.abs(diff).toFixed(2) + '%', tone: diff > 0 ? 'up' : 'down' };
}

export const DELTA_TONE = {
  up: 'text-emerald-600 dark:text-emerald-400',
  down: 'text-red-600 dark:text-red-400',
  flat: 'text-slate-500 dark:text-slate-400',
} as const;

/**
 * 环比条：每块 BI 视图只比本视图自己的两三个数，比的是「上一批同口径」。
 * 没有更早的批次时服务端返回 null，这一条整块不出现——不写「暂无环比」占位。
 */
export function CompareStrip({ compare, data, view }: { compare: BiCompare; data: BiOverview; view: BiViewKey }) {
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
export function SectionHead({ index, title, hint }: { index: string; title: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <span className="text-[11px] font-semibold tabular-nums text-brand-500">{index}</span>
      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{title}</span>
      {hint && <span className="hidden text-[11px] text-slate-500 sm:inline dark:text-slate-500">{hint}</span>}
      <span className="h-px flex-1 bg-gradient-to-r from-slate-200 to-transparent dark:from-slate-800" />
    </div>
  );
}

export function PanelTitle({
  title,
  description,
  icon,
}: {
  title: string;
  description: string;
  icon?: React.ReactNode;
}) {
  return <CardHeader title={title} description={description} icon={icon} className="px-5 pb-1 pt-4" />;
}

/** 续生率：预存与未预存的转化差，是这块板最该被看见的一行。 */
