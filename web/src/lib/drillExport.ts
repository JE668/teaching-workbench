/**
 * 下钻抽屉里「学管 / 科目 / 产品 / 合同」四类明细的导出排版。
 *
 * 和学生名单一样拆成纯数据：表格列给 CSV，分块给 PNG（exportImage 直接照数据画）。
 * 规则统一：CSV 给可再计算的原始数字；PNG 只是发群里看的摘要，金额用看板的万/元写法。
 */
import type { PendingSheet, PendingSheetSection } from './pendingSheet';
import type { CsvColumn } from './exportCsv';
import type { ManagerDrillRow, PerfDealRow, ProductDrillRow } from '../components/renewal/bi/DrillDrawer';
import { subjectColorMeta, type SubjectRenewalRow } from './renewal';
import { yuanSmall } from './money';

/** PNG 每块最多画多少行；再多交给 CSV */
export const DRILL_SECTION_LIMIT = 40;
/** 整张图最多画多少行 */
export const DRILL_TOTAL_LIMIT = 120;

const EMPTY = '—';
const UNASSIGNED = '未分配';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 比例：分子 / 分母 × 100，保留两位；分母为 0 时 null（CSV 留空，图上画 —） */
function rateOf(numerator: number, denominator: number): number | null {
  return denominator > 0 ? round2((numerator / denominator) * 100) : null;
}

function text(value: string | null | undefined): string {
  return (value ?? '').trim() || EMPTY;
}

function pctText(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? EMPTY : round2(value).toFixed(2) + '%';
}

function amountText(value: number | null | undefined): string {
  return value === null || value === undefined || Number.isNaN(value) ? EMPTY : yuanSmall(value);
}

function tail(input: { filterText?: string; generatedAt?: string }): string {
  return [input.filterText, input.generatedAt ? '生成于 ' + input.generatedAt + '。' : ''].filter(Boolean).join(' ');
}

interface Carved<T> {
  heading: string;
  list: T[];
  overflow: number;
  count: number;
}

/** 把行按块切分：每块最多 perSection 行，整张图最多 total 行；块内保留原顺序 */
function carve<T>(
  groups: { heading: string; list: T[] }[],
  perSection: number,
  total: number,
): { sections: Carved<T>[]; dropped: number } {
  let room = total;
  let dropped = 0;
  const sections = groups.map((group) => {
    const cap = Math.min(perSection, Math.max(0, room));
    const kept = group.list.slice(0, cap);
    const overflow = group.list.length - kept.length;
    room -= kept.length;
    dropped += overflow;
    return { heading: group.heading, list: kept, overflow, count: group.list.length };
  });
  return { sections, dropped };
}

function overflowNote(dropped: number, unit: string, scope: string): string {
  return dropped > 0
    ? `另有 ${dropped} ${unit}没画进来（${scope}，整张图最多 ${DRILL_TOTAL_LIMIT} ${unit}），完整清单用「导出 CSV」。`
    : '';
}

/* ------------------------------- 学管 ------------------------------- */

export const MANAGER_DRILL_CSV_COLUMNS: CsvColumn<ManagerDrillRow>[] = [
  { label: '学管', value: (row) => row.manager },
  { label: '学管业绩(元)', value: (row) => round2(row.cashflow) },
  { label: '现金流入(元)', value: (row) => round2(row.gross ?? row.cashflow) },
  { label: '退费(元)', value: (row) => round2(row.refund ?? 0) },
  { label: '退费率(%)', value: (row) => (row.refundRate == null ? null : round2(row.refundRate)) },
  { label: '合同数', value: (row) => row.contracts },
  { label: '续生人数', value: (row) => row.renewed },
  { label: '带生人数', value: (row) => row.tutored ?? 0 },
  { label: '续生率(%)', value: (row) => (row.rate == null ? null : round2(row.rate)) },
  { label: '带生单产(元)', value: (row) => (row.perStudent == null ? null : round2(row.perStudent)) },
];

export const MANAGER_DRILL_PNG_HEADERS = [
  '学管',
  '学管业绩',
  '退费',
  '退费率',
  '合同',
  '续生 / 带生',
  '续生率',
  '带生单产',
];

export function buildManagerDrillSheet(input: {
  rows: ManagerDrillRow[];
  title: string;
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const { rows } = input;
  const { sections, dropped } = carve(
    [{ heading: '学管明细', list: rows }],
    input.rowLimit ?? DRILL_SECTION_LIMIT,
    input.totalLimit ?? DRILL_TOTAL_LIMIT,
  );
  const gross = rows.reduce((sum, row) => sum + (row.gross ?? row.cashflow), 0);
  const refund = rows.reduce((sum, row) => sum + (row.refund ?? 0), 0);
  const net = rows.reduce((sum, row) => sum + row.cashflow, 0);
  const renewRate = rateOf(
    rows.reduce((sum, row) => sum + row.renewed, 0),
    rows.reduce((sum, row) => sum + (row.tutored ?? 0), 0),
  );
  const contracts = rows.reduce((sum, row) => sum + row.contracts, 0);
  const sheetSections: PendingSheetSection[] = sections.map((section) => ({
    heading: section.heading,
    subheading: section.count + ' 位学管 · 合同 ' + contracts + ' 份',
    overflow: section.overflow,
    rows: section.list.map((row) => [
      text(row.manager),
      amountText(row.cashflow),
      amountText(row.refund ?? 0),
      pctText(row.refundRate),
      String(row.contracts),
      row.renewed + ' / ' + (row.tutored ?? 0),
      pctText(row.rate),
      row.perStudent == null ? EMPTY : amountText(row.perStudent),
    ]),
  }));
  return {
    title: input.title,
    subtitle: '学管 ' + rows.length + ' 位' + (input.filterText ? ' · ' + input.filterText : ''),
    headers: MANAGER_DRILL_PNG_HEADERS,
    numericColumns: [1, 2, 3, 4, 5, 6, 7],
    emphasisColumn: 1,
    sections: sheetSections,
    footer: [
      '学管业绩 = 现金流入扣退费后的净额；退费率 = 退费 ÷ 现金流入（未扣退费）；续生率 = 续生人数 ÷ 带生人数。',
      `合计：学管业绩 ${yuanSmall(net)} · 现金流入 ${yuanSmall(gross)} · 退费 ${yuanSmall(refund)} · 续生率 ${pctText(renewRate)}。`,
      overflowNote(dropped, '位', '学管顺序不变'),
      tail(input),
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/* ------------------------------- 科目 ------------------------------- */

export const SUBJECT_DRILL_CSV_COLUMNS: CsvColumn<SubjectRenewalRow>[] = [
  { label: '学管', value: (row) => row.manager ?? '' },
  { label: '学生姓名', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade ?? '' },
  { label: '科目', value: (row) => row.subject ?? '' },
  { label: '科组', value: (row) => row.subjectGroup ?? '' },
  { label: '老师', value: (row) => row.teacher },
  { label: '剩余小时', value: (row) => row.remainingHours },
  { label: '续科状态', value: (row) => subjectColorMeta(row.color).label },
];

export const SUBJECT_DRILL_PNG_HEADERS = ['学生', '学生ID', '年级', '科目', '老师', '剩余小时', '续科状态'];

export function buildSubjectDrillSheet(input: {
  rows: SubjectRenewalRow[];
  title: string;
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const buckets = new Map<string, SubjectRenewalRow[]>();
  for (const row of input.rows) {
    const manager = (row.manager ?? '').trim() || UNASSIGNED;
    const list = buckets.get(manager) ?? [];
    list.push(row);
    buckets.set(manager, list);
  }
  const { sections, dropped } = carve(
    [...buckets.entries()].map(([heading, list]) => ({ heading, list })),
    input.rowLimit ?? DRILL_SECTION_LIMIT,
    input.totalLimit ?? DRILL_TOTAL_LIMIT,
  );
  const renewed = input.rows.filter((row) => row.color === 'purple').length;
  const whole = input.rows.filter((row) => row.color === 'green').length;
  const sheetSections: PendingSheetSection[] = sections.map((section) => ({
    heading: section.heading,
    subheading: section.count + ' 条 · 该科已续 ' + section.list.filter((row) => row.color === 'purple').length,
    overflow: section.overflow,
    rows: section.list.map((row) => [
      text(row.studentName),
      text(row.studentId),
      text(row.grade),
      text(row.subject),
      text(row.teacher),
      row.remainingHours == null ? EMPTY : String(round2(row.remainingHours)),
      subjectColorMeta(row.color).label,
    ]),
  }));
  return {
    title: input.title,
    subtitle:
      input.rows.length +
      ' 条科次 / ' +
      buckets.size +
      ' 位学管 · 该科已续 ' +
      renewed +
      ' · 本科未续·整生已续 ' +
      whole,
    headers: SUBJECT_DRILL_PNG_HEADERS,
    numericColumns: [5],
    emphasisColumn: 6,
    sections: sheetSections,
    footer: [
      '该科已续 = 本科次本月续科；本科未续·整生已续 = 科次没续但同一学生续生为是；未续 = 两者都未续。状态口径与续科率表的标色一致。',
      overflowNote(dropped, '条', '按学管分块'),
      tail(input),
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/* ------------------------------- 产品 ------------------------------- */

export function productDrillCsvColumns(product: string): CsvColumn<ProductDrillRow>[] {
  return [
    { label: '学管', value: (row) => row.manager },
    { label: '产品', value: () => product },
    { label: '产品现金流(元)', value: (row) => round2(row.amount) },
    { label: '个人总现金流(元)', value: (row) => round2(row.total) },
    { label: '占其总量(%)', value: (row) => rateOf(row.amount, row.total) },
  ];
}

export const PRODUCT_DRILL_PNG_HEADERS = ['学管', '产品现金流', '占其总量', '个人总现金流'];

export function buildProductDrillSheet(input: {
  rows: ProductDrillRow[];
  product: string;
  title: string;
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const { rows } = input;
  const { sections, dropped } = carve(
    [{ heading: input.product + ' · 学管拆分', list: rows }],
    input.rowLimit ?? DRILL_SECTION_LIMIT,
    input.totalLimit ?? DRILL_TOTAL_LIMIT,
  );
  const sum = rows.reduce((acc, row) => acc + row.amount, 0);
  const sheetSections: PendingSheetSection[] = sections.map((section) => ({
    heading: section.heading,
    subheading: section.count + ' 位学管 · 合计 ' + amountText(sum),
    overflow: section.overflow,
    rows: section.list.map((row) => [
      text(row.manager),
      amountText(row.amount),
      pctText(rateOf(row.amount, row.total)),
      amountText(row.total),
    ]),
  }));
  return {
    title: input.title,
    subtitle:
      rows.length +
      ' 位学管 · ' +
      input.product +
      ' 合计 ' +
      amountText(sum) +
      (input.filterText ? ' · ' + input.filterText : ''),
    headers: PRODUCT_DRILL_PNG_HEADERS,
    numericColumns: [1, 2, 3],
    emphasisColumn: 1,
    sections: sheetSections,
    footer: [
      '产品现金流 = 该产品本月的学管业绩（已扣退费）；占其总量 = 产品现金流 ÷ 个人总现金流。',
      overflowNote(dropped, '位', '按现金流从高到低'),
      tail(input),
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/* ------------------------------- 合同 ------------------------------- */

export const PERF_DRILL_CSV_COLUMNS: CsvColumn<PerfDealRow>[] = [
  { label: '学管', value: (row) => row.person },
  { label: '工号', value: (row) => row.personNo ?? '' },
  { label: '签单人', value: (row) => row.signStaff ?? '' },
  { label: '学生', value: (row) => row.student },
  { label: '年级', value: (row) => row.grade ?? '' },
  { label: '合同类型', value: (row) => row.contractType ?? '' },
  { label: '产品类型', value: (row) => row.productType },
  { label: '新签金额(元)', value: (row) => round2(row.newAmount) },
  { label: '续费金额(元)', value: (row) => round2(row.renewAmount) },
  { label: '退费(元)', value: (row) => round2(row.refundAmount) },
  { label: '合计(元)', value: (row) => round2(row.totalAmount) },
];

export const PERF_DRILL_PNG_HEADERS = ['学生', '学管 / 签单人', '年级', '产品', '续费金额', '退费', '合计'];

export function buildPerfDrillSheet(input: {
  rows: PerfDealRow[];
  title: string;
  summary?: { label: string; value: string }[];
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
  totalLimit?: number;
}): PendingSheet {
  const { rows } = input;
  const { sections, dropped } = carve(
    [{ heading: '合同明细', list: rows }],
    input.rowLimit ?? DRILL_SECTION_LIMIT,
    input.totalLimit ?? DRILL_TOTAL_LIMIT,
  );
  const sum = rows.reduce((acc, row) => acc + row.totalAmount, 0);
  const refund = rows.reduce((acc, row) => acc + row.refundAmount, 0);
  const summaryText =
    input.summary && input.summary.length > 0
      ? input.summary.map((item) => item.label + ' ' + item.value).join(' · ')
      : `合同 ${rows.length} 份 · 现金流 ${amountText(sum)}` + (refund !== 0 ? ' · 含退费 ' + amountText(refund) : '');
  const sheetSections: PendingSheetSection[] = sections.map((section) => ({
    heading: section.heading,
    subheading: section.count + ' 份合同 · 现金流 ' + amountText(sum),
    overflow: section.overflow,
    rows: section.list.map((row) => [
      text(row.student),
      text(row.person) + (row.signStaff && row.signStaff !== row.person ? ' / 签 ' + row.signStaff : ''),
      text(row.grade),
      text(row.productType) + (row.contractType ? ' · ' + row.contractType : ''),
      amountText(row.renewAmount),
      row.refundAmount !== 0 ? amountText(row.refundAmount) : EMPTY,
      amountText(row.totalAmount),
    ]),
  }));
  return {
    title: input.title,
    subtitle:
      '合同 ' + rows.length + ' 份 · 现金流 ' + amountText(sum) + (input.filterText ? ' · ' + input.filterText : ''),
    headers: PERF_DRILL_PNG_HEADERS,
    numericColumns: [4, 5, 6],
    emphasisColumn: 6,
    sections: sheetSections,
    footer: [
      '金额为元；退费列只在有退费时显示金额。一行一份合同，按抽屉当前筛选与顺序导出。',
      summaryText + '。',
      overflowNote(dropped, '份', '保持当前顺序'),
      tail(input),
    ]
      .filter(Boolean)
      .join(' '),
  };
}
