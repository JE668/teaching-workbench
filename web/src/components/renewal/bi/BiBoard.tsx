import { useEffect, useMemo, useState } from 'react';
import type { OpsDailyIncomeLive } from '../../../lib/operations';
import ChurnRadarPanel from './ChurnRadarPanel';
import { Link } from 'react-router-dom';
import { TrendingUp } from 'lucide-react';
import { Card } from '../../ui/Card';
import { api } from '../../../api/client';
import { downloadCsv } from '../../../lib/exportCsv';
import { cn } from '../../../lib/utils';
import { count, money2, subjectColorMeta, type RateStudentRow, type SubjectRenewalRow } from '../../../lib/renewal';
import { pct2, pt2 } from '../../../lib/percent';
import { type HeatCell, type HeatRowTotal } from './BiCharts';
import DrillDrawer, { type DrillPayload, type ManagerDrillRow } from './DrillDrawer';
import { FunnelPanel } from './BiFunnelPanel';
import { SubjectPanel } from './BiSubjectPanel';
import { CashflowPanel, buildCashSummary, type CashRow } from './BiCashflowPanel';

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

/** 三个科组固定配色：同一个科组在卡片、条形、图例里必须是同一个颜色 */

/** 比例统一走 lib/percent：续费分析这一页里的百分比全是两位小数 */
const pctOrDash = pct2;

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
