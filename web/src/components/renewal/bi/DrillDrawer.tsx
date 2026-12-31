import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, ImageDown, X } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { count, money, subjectColorMeta, type RateStudentRow, type SubjectRenewalRow } from '../../../lib/renewal';
import { pct2 } from '../../../lib/percent';
import { yuanSmall } from '../../../lib/money';
import { downloadCsv, type CsvColumn } from '../../../lib/exportCsv';
import { SortHeader, sortTableRows, nextSort, type SortState, type SortValue } from '../../ui/TableSort';
import { buildStudentRoster, type StudentRosterRow } from '../../../lib/dailyRenewal';
import { buildRosterSheet } from '../../../lib/rosterSheet';
import { downloadPendingSheetPng } from '../../../lib/exportImage';
import { localStamp } from '../../../lib/localDate';
import type { PendingSheet } from '../../../lib/pendingSheet';
import {
  MANAGER_DRILL_CSV_COLUMNS,
  SUBJECT_DRILL_CSV_COLUMNS,
  PERF_DRILL_CSV_COLUMNS,
  productDrillCsvColumns,
  buildManagerDrillSheet,
  buildSubjectDrillSheet,
  buildProductDrillSheet,
  buildPerfDrillSheet,
} from '../../../lib/drillExport';

/** 现金流学管行（后端 /analytics/bi 的 cashflow.byManager 结构） */
export interface ManagerDrillRow {
  manager: string;
  /** 学管业绩：扣退费后的净额 */
  cashflow: number;
  /** 现金流入：不扣退费；旧接口可能缺省 */
  gross?: number;
  refund?: number;
  refundRate?: number | null;
  task: number;
  completion: number | null;
  contracts: number;
  renewed: number;
  tutored?: number;
  rate?: number | null;
  perStudent?: number | null;
  productCashflow?: { one2one: number; one2many: number; small: number; other: number };
}

export interface ProductDrillRow {
  manager: string;
  amount: number;
  total: number;
}

/** 合同级明细（后端 /renewal/analytics/perf-detail）：一行一份合同，才答得上「这笔钱是谁交的」 */
export interface PerfDealRow {
  person: string;
  personNo?: string | null;
  student: string;
  grade: string | null;
  contractType: string | null;
  productType: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  totalAmount: number;
  signStaff?: string | null;
}

/** 下钻抽屉顶部的汇总条：由调用方决定算哪些指标（比如某月退费合同的当月口径） */
export interface DrillSummaryItem {
  label: string;
  value: string;
  tone?: 'default' | 'rose' | 'emerald';
}

export type DrillPayload =
  | {
      kind: 'students';
      title: string;
      subtitle?: string;
      rows: RateStudentRow[];
      /** 这批学生所属统计月（YYYY-MM）；没传时导出只解析续费日期、不判断是否在本月 */ month?: string | null;
    }
  | { kind: 'subjects'; title: string; subtitle?: string; rows: SubjectRenewalRow[] }
  | { kind: 'managers'; title: string; subtitle?: string; rows: ManagerDrillRow[] }
  | { kind: 'product'; title: string; subtitle?: string; product: string; rows: ProductDrillRow[] }
  | { kind: 'perf'; title: string; subtitle?: string; rows: PerfDealRow[]; summary?: DrillSummaryItem[] };

const PAGE = 100;

/** 文件名里不能出现的字符统一替换成下划线 */
function safeFilePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').trim();
}

/** 学生下钻的 CSV 列：续费状态与抽屉里的状态徽标一致，备注里写明没有时间/不在本月/未续费的原因 */
const STUDENT_ROSTER_COLUMNS: CsvColumn<StudentRosterRow>[] = [
  { label: '学管', value: (row) => row.manager },
  { label: '学生姓名', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '续费状态', value: (row) => (row.renewed ? '已续费' : '未续费') },
  { label: '续费时间', value: (row) => row.renewTime },
  { label: '续费日期', value: (row) => row.date },
  { label: '星期', value: (row) => row.weekday },
  { label: '备注', value: (row) => row.note },
];

function pct(value: number | null | undefined) {
  return pct2(value);
}

const HEAD =
  'sticky top-0 bg-white text-[11px] uppercase tracking-wide text-slate-500 dark:bg-slate-900 dark:text-slate-500';

/**
 * 下钻抽屉：图表只负责指出异常，点进来这里才知道是谁。
 * 右侧滑出、Esc 关闭、带关键字过滤；超过 100 行只渲染前 100 行并提示总数。
 */
export default function DrillDrawer({ payload, onClose }: { payload: DrillPayload | null; onClose: () => void }) {
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<SortState<string> | null>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    setKeyword('');
    setSort(null);
    setClosing(false);
  }, [payload]);

  useEffect(() => {
    if (!payload) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [payload, onClose]);

  const handleClose = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, 180);
  };

  const kw = keyword.trim();
  const kind = payload?.kind;

  const studentRows = useMemo(() => {
    if (!payload || payload.kind !== 'students') return [] as RateStudentRow[];
    if (!kw) return payload.rows;
    return payload.rows.filter((row) => row.studentName.includes(kw) || (row.studentId ?? '').includes(kw));
  }, [payload, kw]);

  const subjectRows = useMemo(() => {
    if (!payload || payload.kind !== 'subjects') return [] as SubjectRenewalRow[];
    if (!kw) return payload.rows;
    return payload.rows.filter(
      (row) =>
        row.studentName.includes(kw) ||
        (row.studentId ?? '').includes(kw) ||
        (row.subject ?? '').includes(kw) ||
        row.teacher.includes(kw) ||
        (row.subjectGroup ?? '').includes(kw),
    );
  }, [payload, kw]);

  const managerRows = useMemo(() => {
    if (!payload || payload.kind !== 'managers') return [] as ManagerDrillRow[];
    if (!kw) return payload.rows;
    return payload.rows.filter((row) => row.manager.includes(kw));
  }, [payload, kw]);

  const productRows = useMemo(() => {
    if (!payload || payload.kind !== 'product') return [] as ProductDrillRow[];
    const rows = kw ? payload.rows.filter((row) => row.manager.includes(kw)) : payload.rows;
    return [...rows].sort((a, b) => b.amount - a.amount);
  }, [payload, kw]);

  const perfRows = useMemo(() => {
    if (!payload || payload.kind !== 'perf') return [] as PerfDealRow[];
    if (!kw) return payload.rows;
    const lower = kw.toLowerCase();
    return payload.rows.filter(
      (row) =>
        row.student.toLowerCase().includes(lower) ||
        row.person.toLowerCase().includes(lower) ||
        row.productType.includes(kw),
    );
  }, [payload, kw]);

  // 每类下钻的列排序 getter（列索引作 key，与 SortHeader 的 sortKey 对应）
  const studentGetters: Record<string, (row: RateStudentRow) => SortValue> = {
    '0': (row) => row.studentName,
    '1': (row) => row.managerName,
    '2': (row) => row.grade,
    '3': (row) => row.classLast1,
    '4': (row) => row.enrollDays,
    '5': (row) => (row.renewed ? '已续费' : '未续费'),
  };
  const subjectGetters: Record<string, (row: SubjectRenewalRow) => SortValue> = {
    '0': (row) => row.studentName,
    '1': (row) => row.subject,
    '2': (row) => row.teacher,
    '3': (row) => row.grade,
    '4': (row) => row.remainingHours,
    '5': (row) => subjectColorMeta(row.color).label,
  };
  const managerGetters: Record<string, (row: ManagerDrillRow) => SortValue> = {
    '0': (row) => row.manager,
    '1': (row) => row.cashflow,
    '2': (row) => row.refund ?? 0,
    '3': (row) => row.refundRate,
    '4': (row) => row.contracts,
    '5': (row) => row.renewed,
    '6': (row) => row.rate,
    '7': (row) => row.perStudent,
  };
  const productGetters: Record<string, (row: ProductDrillRow) => SortValue> = {
    '0': (row) => row.manager,
    '1': (row) => row.amount,
    '2': (row) => (row.total > 0 ? (row.amount / row.total) * 100 : null),
    '3': (row) => row.total,
  };
  const perfGetters: Record<string, (row: PerfDealRow) => SortValue> = {
    '0': (row) => row.student,
    '1': (row) => row.person,
    '2': (row) => row.grade,
    '3': (row) => row.productType,
    '4': (row) => row.renewAmount,
    '5': (row) => row.refundAmount,
    '6': (row) => row.totalAmount,
  };

  const sortedStudents = sortTableRows(studentRows, sort, studentGetters);
  const sortedSubjects = sortTableRows(subjectRows, sort, subjectGetters);
  const sortedManagers = sortTableRows(managerRows, sort, managerGetters);
  const sortedProducts = sortTableRows(productRows, sort, productGetters);
  const sortedPerf = sortTableRows(perfRows, sort, perfGetters);

  if (!payload) return null;

  // 导出都只针对抽屉里当前搜索过滤后的这批行，所见即所得。
  function exportStudentsCsv() {
    if (!payload || payload.kind !== 'students' || studentRows.length === 0) return;
    const roster = buildStudentRoster(sortedStudents, payload.month ?? null, {
      onlyRenewed: false,
      strictMonth: payload.month != null && payload.month !== '',
    });
    downloadCsv('学生名单-' + safeFilePart(payload.title), STUDENT_ROSTER_COLUMNS, roster);
  }

  function exportStudentsPng() {
    if (!payload || payload.kind !== 'students' || studentRows.length === 0) return;
    const month = payload.month ?? null;
    const roster = buildStudentRoster(sortedStudents, month, {
      onlyRenewed: false,
      strictMonth: month != null && month !== '',
    });
    const sheet = buildRosterSheet({
      rows: roster,
      title: payload.title,
      filterText: [payload.subtitle, kw ? '搜「' + kw + '」' : ''].filter(Boolean).join(' · '),
      generatedAt: localStamp(),
    });
    downloadPendingSheetPng(sheet, '学生名单-' + safeFilePart(payload.title) + '.png');
  }

  /** 学管 / 科目 / 产品 / 合同四类下钻的 CSV：数字保持原始值，方便再算 */
  function exportFilteredCsv() {
    if (!payload) return;
    const name = '下钻明细-' + safeFilePart(payload.title);
    if (payload.kind === 'managers') downloadCsv(name, MANAGER_DRILL_CSV_COLUMNS, sortedManagers);
    else if (payload.kind === 'subjects') downloadCsv(name, SUBJECT_DRILL_CSV_COLUMNS, sortedSubjects);
    else if (payload.kind === 'product') downloadCsv(name, productDrillCsvColumns(payload.product), sortedProducts);
    else if (payload.kind === 'perf') downloadCsv(name, PERF_DRILL_CSV_COLUMNS, sortedPerf);
  }

  /** 其余四类下钻的图片摘要：按类型排版，整张图最多 120 行，超出部分页脚注明用 CSV */
  function exportFilteredPng() {
    if (!payload) return;
    const shared = {
      title: payload.title,
      filterText: [payload.subtitle, kw ? '搜「' + kw + '」' : ''].filter(Boolean).join(' · '),
      generatedAt: localStamp(),
    };
    let sheet: PendingSheet | undefined;
    if (payload.kind === 'managers') sheet = buildManagerDrillSheet({ rows: sortedManagers, ...shared });
    else if (payload.kind === 'subjects') sheet = buildSubjectDrillSheet({ rows: sortedSubjects, ...shared });
    else if (payload.kind === 'product')
      sheet = buildProductDrillSheet({ rows: sortedProducts, product: payload.product, ...shared });
    else if (payload.kind === 'perf')
      sheet = buildPerfDrillSheet({ rows: sortedPerf, summary: payload.summary, ...shared });
    if (!sheet) return;
    downloadPendingSheetPng(sheet, '下钻明细-' + safeFilePart(payload.title) + '.png');
  }

  const total =
    kind === 'students'
      ? studentRows.length
      : kind === 'subjects'
        ? subjectRows.length
        : kind === 'managers'
          ? managerRows.length
          : kind === 'perf'
            ? perfRows.length
            : productRows.length;

  const placeholder =
    kind === 'students'
      ? '搜学生 / 学生ID'
      : kind === 'subjects'
        ? '搜学生 / 科目 / 老师 / 科组'
        : kind === 'perf'
          ? '搜学生 / 学管 / 产品'
          : '搜学管';

  const perfSum = perfRows.reduce((acc, row) => acc + row.totalAmount, 0);
  const perfRefund = perfRows.reduce((acc, row) => acc + row.refundAmount, 0);

  const visibleStudents = sortedStudents.slice(0, PAGE);
  const visibleSubjects = sortedSubjects.slice(0, PAGE);
  const visibleManagers = sortedManagers.slice(0, PAGE);
  const visibleProducts = sortedProducts.slice(0, PAGE);
  const visiblePerf = sortedPerf.slice(0, PAGE);

  // 学管下钻同样要能把「收了多少钱」和「退了多少」分开看：
  // 现金流入不扣退费，学管业绩扣退费；退费率只在后端给了实时口径时显示，Excel 回落不硬算 0%。
  const managerGross = managerRows.reduce((sum, row) => sum + (row.gross ?? row.cashflow), 0);
  const managerRefund = managerRows.reduce((sum, row) => sum + (row.refund ?? 0), 0);
  const managerHasRefundRate = managerRows.some((row) => row.refundRate != null);
  const managerRefundRate = managerHasRefundRate && managerGross > 0 ? (managerRefund / managerGross) * 100 : null;

  // 抽屉挂到 body：看板外层有 transform / overflow，固定在内部会被页头压住。
  return createPortal(
    <div className="fixed inset-0 z-[1000] flex justify-end">
      <button
        type="button"
        aria-label="关闭明细"
        onClick={handleClose}
        className={
          'absolute inset-0 bg-slate-900/40 backdrop-blur-[2px] ' + (closing ? 'animate-fade-out' : 'animate-fade-in')
        }
      />
      <aside
        role="dialog"
        aria-label={payload.title}
        className={
          'relative flex h-full w-full max-w-3xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 ' +
          (closing ? 'animate-slide-out-right' : 'animate-slide-in-right')
        }
      >
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              明细下钻
            </p>
            <h2 className="mt-1 truncate text-base font-semibold text-slate-800 dark:text-slate-100">
              {payload.title}
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
              {payload.subtitle ? payload.subtitle + ' · ' : ''}共 {count(total)} 条
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 dark:text-slate-400"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={placeholder}
            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          />
          {kind === 'students' && (
            <>
              <button
                type="button"
                onClick={exportStudentsCsv}
                disabled={sortedStudents.length === 0}
                title="当前搜索过滤后的学生，含学管 / 续费状态 / 续费时间"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                导出 CSV
              </button>
              <button
                type="button"
                onClick={exportStudentsPng}
                disabled={sortedStudents.length === 0}
                title="按学管分块的图片版，整张图最多 120 人；完整名单用 CSV"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ImageDown className="h-3.5 w-3.5" />
                导出图片
              </button>
            </>
          )}
          {kind !== 'students' && (
            <>
              <button
                type="button"
                onClick={exportFilteredCsv}
                disabled={total === 0}
                title="当前搜索过滤后的明细，数字保留原始值"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                导出 CSV
              </button>
              <button
                type="button"
                onClick={exportFilteredPng}
                disabled={total === 0}
                title="当前筛选的图片摘要版，整张图最多 120 行；完整明细用 CSV"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ImageDown className="h-3.5 w-3.5" />
                导出图片
              </button>
            </>
          )}
        </div>

        <div className="flex-1 overflow-auto px-5 py-3">
          {kind === 'students' && (
            <table className="w-full text-left text-xs">
              <thead className={HEAD}>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <SortHeader
                    label="学生"
                    sortKey="0"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="学管"
                    sortKey="1"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="年级"
                    sortKey="2"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="上 1 月课消"
                    sortKey="3"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="在读天数"
                    sortKey="4"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="状态"
                    sortKey="5"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2"
                  />
                </tr>
              </thead>
              <tbody>
                {visibleStudents.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500 dark:text-slate-400">
                      这一格没有数据
                    </td>
                  </tr>
                )}
                {visibleStudents.map((row) => (
                  <tr
                    key={(row.studentId ?? '') + row.sourceRow}
                    className="border-b border-slate-50 last:border-0 dark:border-slate-800/60"
                  >
                    <td className="py-2 pr-3">
                      <span className="font-medium text-slate-700 dark:text-slate-200">{row.studentName}</span>
                      <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">{row.studentId}</span>
                    </td>
                    <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.managerName}</td>
                    <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.grade ?? '—'}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                      {count(row.classLast1)}
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                      {count(row.enrollDays)}
                    </td>
                    <td className="py-2">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]',
                          row.renewed
                            ? 'bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
                        )}
                      >
                        {row.renewed ? '已续费' : '未续费'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {kind === 'subjects' && (
            <table className="w-full text-left text-xs">
              <thead className={HEAD}>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <SortHeader
                    label="学生"
                    sortKey="0"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="科目"
                    sortKey="1"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="老师"
                    sortKey="2"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="年级"
                    sortKey="3"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="剩余小时"
                    sortKey="4"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="续科"
                    sortKey="5"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2"
                  />
                </tr>
              </thead>
              <tbody>
                {visibleSubjects.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500 dark:text-slate-400">
                      这一格没有数据
                    </td>
                  </tr>
                )}
                {visibleSubjects.map((row) => (
                  <tr
                    key={(row.studentId ?? '') + row.sourceRow}
                    className="border-b border-slate-50 last:border-0 dark:border-slate-800/60"
                  >
                    <td className="py-2 pr-3">
                      <span className="font-medium text-slate-700 dark:text-slate-200">{row.studentName}</span>
                      <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">{row.studentId}</span>
                    </td>
                    <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">
                      {row.subject ?? '—'}
                      <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">{row.subjectGroup}</span>
                    </td>
                    <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.teacher}</td>
                    <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.grade ?? '—'}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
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
                ))}
              </tbody>
            </table>
          )}

          {kind === 'managers' && (
            <>
              <div
                data-testid="manager-drill-summary"
                className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400"
              >
                <span>
                  现金流入（未扣退费）{' '}
                  <b className="tabular-nums text-slate-700 dark:text-slate-200">{money(managerGross)}</b>
                </span>
                <span>
                  退费 <b className="tabular-nums text-rose-600 dark:text-rose-400">{money(managerRefund)}</b>
                </span>
                <span>
                  退费率 <b className="tabular-nums text-slate-700 dark:text-slate-200">{pct(managerRefundRate)}</b>
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className={HEAD}>
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <SortHeader
                      label="学管"
                      sortKey="0"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="学管业绩"
                      sortKey="1"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                      title="学管业绩 = 已扣退费后的净额"
                    />
                    <SortHeader
                      label="退费"
                      sortKey="2"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="退费率"
                      sortKey="3"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                      title="退费 ÷ 现金流入（未扣退费）"
                    />
                    <SortHeader
                      label="合同"
                      sortKey="4"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="续生 / 带生"
                      sortKey="5"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                      title="分子 = 续生率明细里整生续费的学生数；分母 = 该学管名下学生数"
                    />
                    <SortHeader
                      label="续生率"
                      sortKey="6"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="带生单产"
                      sortKey="7"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2"
                    />
                  </tr>
                </thead>
                <tbody>
                  {visibleManagers.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500 dark:text-slate-400">
                        没有匹配的学管
                      </td>
                    </tr>
                  )}
                  {visibleManagers.map((row) => (
                    <tr key={row.manager} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                      <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">{row.manager}</td>
                      <td className="py-2 pr-3 tabular-nums text-slate-600 dark:text-slate-300">
                        {money(row.cashflow)}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-rose-600 dark:text-rose-400">
                        {money(row.refund ?? 0)}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                        {pct(row.refundRate)}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{row.contracts}</td>
                      <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                        {row.renewed} / {row.tutored ?? 0}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">{pct(row.rate)}</td>
                      <td className="py-2 tabular-nums text-slate-500 dark:text-slate-400">
                        {row.perStudent == null ? '—' : money(row.perStudent)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {kind === 'product' && payload.kind === 'product' && (
            <table className="w-full text-left text-xs">
              <thead className={HEAD}>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  <SortHeader
                    label="学管"
                    sortKey="0"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label={payload.product + ' 现金流'}
                    sortKey="1"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="占其总量"
                    sortKey="2"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2 pr-3"
                  />
                  <SortHeader
                    label="个人总现金流"
                    sortKey="3"
                    sort={sort}
                    onSort={(key) => setSort((prev) => nextSort(prev, key))}
                    className="py-2"
                  />
                </tr>
              </thead>
              <tbody>
                {visibleProducts.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-500 dark:text-slate-400">
                      该产品本月没有现金流
                    </td>
                  </tr>
                )}
                {visibleProducts.map((row) => (
                  <tr key={row.manager} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                    <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">{row.manager}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-600 dark:text-slate-300">{money(row.amount)}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                      {row.total > 0 ? ((row.amount / row.total) * 100).toFixed(1) + '%' : '—'}
                    </td>
                    <td className="py-2 tabular-nums text-slate-500 dark:text-slate-400">{money(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {kind === 'perf' && (
            <>
              {payload.summary && payload.summary.length > 0 ? (
                <div
                  data-testid="perf-drill-summary"
                  className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400"
                >
                  {payload.summary.map((item) => (
                    <span key={item.label}>
                      {item.label}{' '}
                      <b
                        className={cn(
                          'tabular-nums',
                          item.tone === 'rose'
                            ? 'text-rose-600 dark:text-rose-400'
                            : item.tone === 'emerald'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-200',
                        )}
                      >
                        {item.value}
                      </b>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>合同 {count(perfRows.length)} 份</span>
                  <span>
                    现金流 <b className="tabular-nums text-slate-700 dark:text-slate-200">{yuanSmall(perfSum)}</b>
                  </span>
                  {perfRefund !== 0 && (
                    <span className="text-rose-600 dark:text-rose-400">含退费 {yuanSmall(perfRefund)}</span>
                  )}
                </div>
              )}
              <table className="w-full text-left text-xs">
                <thead className={HEAD}>
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <SortHeader
                      label="学生"
                      sortKey="0"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="学管 / 签单人"
                      sortKey="1"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="年级"
                      sortKey="2"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="产品"
                      sortKey="3"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                    />
                    <SortHeader
                      label="续费金额"
                      sortKey="4"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                      align="right"
                    />
                    <SortHeader
                      label="退费"
                      sortKey="5"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2 pr-3"
                      align="right"
                    />
                    <SortHeader
                      label="合计"
                      sortKey="6"
                      sort={sort}
                      onSort={(key) => setSort((prev) => nextSort(prev, key))}
                      className="py-2"
                      align="right"
                    />
                  </tr>
                </thead>
                <tbody>
                  {visiblePerf.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500 dark:text-slate-400">
                        {payload.rows.length === 0 && payload.summary ? '这个月没有退费合同' : '没有匹配的合同'}
                      </td>
                    </tr>
                  )}
                  {visiblePerf.map((row, index) => (
                    <tr
                      key={row.person + row.student + index}
                      className="border-b border-slate-50 last:border-0 dark:border-slate-800/60"
                    >
                      <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">{row.student}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">
                        {row.person}
                        {row.signStaff && row.signStaff !== row.person && (
                          <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">
                            签 {row.signStaff}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">{row.grade ?? '—'}</td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400">
                        {row.productType}
                        {row.contractType && (
                          <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {row.contractType}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {yuanSmall(row.renewAmount)}
                      </td>
                      <td
                        className={cn(
                          'py-2 pr-3 text-right tabular-nums',
                          row.refundAmount !== 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500',
                        )}
                      >
                        {row.refundAmount !== 0 ? yuanSmall(row.refundAmount) : '—'}
                      </td>
                      <td
                        className={cn(
                          'py-2 text-right font-medium tabular-nums',
                          row.totalAmount < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-700 dark:text-slate-200',
                        )}
                      >
                        {yuanSmall(row.totalAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {total > PAGE && (
            <p className="py-3 text-center text-[11px] text-slate-500 dark:text-slate-400">
              只显示前 {PAGE} 条，共 {count(total)} 条，用搜索缩小范围。
            </p>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
