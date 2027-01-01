import { useMemo, useState } from 'react';
import { Activity, BadgeDollarSign, CheckCircle2, CircleSlash, Users } from 'lucide-react';
import { Card, CardBody } from '../../ui/Card';
import Modal from '../../ui/Modal';
import { InlineEmpty } from '../../ui/InlineEmpty';
import { SortHeader, nextSort, sortTableRows, type SortState } from '../../ui/TableSort';
import KpiCard from '../KpiCard';
import { api } from '../../../api/client';
import { cn } from '../../../lib/utils';
import { count, money2, type RateStudentRow, type RenewalRefundMonthDetail } from '../../../lib/renewal';
import { yuanSmall } from '../../../lib/money';
import { pct2 } from '../../../lib/percent';
import { Donut, Gauge, BiStat } from './BiCharts';
import type { DrillPayload, ManagerDrillRow, PerfDealRow } from './DrillDrawer';
import { RefundTrendCard, type RefundMonthScope } from './RefundTrendCard';
import DailyIncomeCard from './DailyIncomeCard';
import { TeacherCommissionCard } from './TeacherCommissionCard';
import { BiOverview, SectionHead, PanelTitle, pctOrDash, GREEN, GRAY, PURPLE, SKY, DEPARTMENTS } from './biShared';

/** 现金流明细的一行：率与单产都按学生口径算，业绩表的两个数只做悬停对照 */
export interface CashRow {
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
 * （学管丁 5/8 对 7/10、卫老师 8/28 对 13/28），同一屏放两个数会让人拿它去考核。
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

export function CashflowPanel({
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
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              没有学管明细，先同步 BI 续生率
            </p>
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
