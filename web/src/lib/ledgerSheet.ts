import type { ManagerLedger, ManagerLedgerRow, SubjectTurnover } from './renewal';
import type { PendingSheet, PendingSheetSection } from './pendingSheet';

/**
 * 学管台账的图片版：例会一页纸——上面是每位学管一行，中间合计，下面是科目周转。
 * 排版数据在这里算好，画图交给 exportImage.ts；分开是因为 jsdom 没有 canvas，纯数据部分才能进单测。
 */

export const LEDGER_HEADERS = [
  '学管',
  '剩余课时',
  '停课课时',
  '本月课消',
  '周转率',
  '在册学生',
  '续生率',
  '未支付待收',
  '续费业绩',
  '本月退费',
  '今日待办',
];
export const LEDGER_NUMERIC = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
/** 周转率是这张表最该被看见的数：低了说明课时压住了 */
export const LEDGER_EMPHASIS = 4;

export const SUBJECT_HEADERS = ['科目', '科组', '在册学生', '剩余课时', '停课课时', '本月课消', '课消学生', '周转率'];
export const SUBJECT_NUMERIC = [2, 3, 4, 5, 6, 7];
export const SUBJECT_EMPHASIS = 7;

/** 一页最多列多少位学管：再多交给 CSV，图片只做例会摘要 */
export const LEDGER_ROW_LIMIT = 24;

function hrs(value: number): string {
  return value > 0 ? value.toFixed(1) + 'h' : '—';
}

function pct(value: number | null): string {
  return value == null ? '—' : value.toFixed(1) + '%';
}

function money(value: number | null): string {
  return value == null ? '—' : '¥' + Math.round(value).toLocaleString('zh-CN');
}

export function ledgerRowCells(row: ManagerLedgerRow): string[] {
  return [
    row.manager,
    row.hours.toFixed(1) + 'h',
    hrs(row.pausedHours),
    hrs(row.consumeHours),
    pct(row.turnoverRate),
    String(row.students),
    pct(row.renewRate),
    money(row.depositUnpaid),
    money(row.perf),
    refundCell(row),
    String(row.todos),
  ];
}

/** 退费单独一格：有退费的批次里「没退过」写 0，整批没有业绩表才写「—」 */
function refundCell(row: { refund: number | null; refundContracts: number }): string {
  if (row.refund === null) return '—';
  if (row.refund === 0) return '0';
  return money(row.refund) + (row.refundContracts > 1 ? '（' + row.refundContracts + ' 单）' : '');
}

export function buildLedgerSheet(input: {
  ledger: ManagerLedger;
  turnover?: SubjectTurnover | null;
  /** 页面上已经筛过的范围说明，例如「只看有停课」 */
  filterText?: string;
  generatedAt?: string;
  rowLimit?: number;
}): PendingSheet {
  const limit = input.rowLimit ?? LEDGER_ROW_LIMIT;
  const ledger = input.ledger;
  const rows = [...ledger.rows].sort((a, b) => b.hours - a.hours || a.manager.localeCompare(b.manager, 'zh-CN'));
  const totals = ledger.totals;
  const sections: PendingSheetSection[] = [
    {
      heading: '学管台账',
      subheading: rows.length + ' 位学管 · 剩余 ' + totals.hours.toFixed(1) + 'h',
      rows: rows.slice(0, limit).map(ledgerRowCells),
      overflow: Math.max(0, rows.length - limit),
      headers: LEDGER_HEADERS,
      numericColumns: LEDGER_NUMERIC,
      emphasisColumn: LEDGER_EMPHASIS,
    },
    {
      heading: '合计',
      subheading: '在册 ' + totals.students + ' 人 · 待办 ' + totals.todos + ' 条',
      rows: [
        [
          '合计',
          totals.hours.toFixed(1) + 'h',
          hrs(totals.pausedHours),
          hrs(totals.consumeHours),
          pct(totals.turnoverRate),
          String(totals.students),
          pct(totals.renewRate),
          money(totals.depositUnpaid),
          money(totals.perf),
          refundCell(totals),
          String(totals.todos),
        ],
      ],
      overflow: 0,
      headers: LEDGER_HEADERS,
      numericColumns: LEDGER_NUMERIC,
      emphasisColumn: LEDGER_EMPHASIS,
    },
  ];

  const turnover = input.turnover;
  if (turnover && turnover.rows.length > 0) {
    sections.push({
      heading: '科目周转：课时压在哪个科目里',
      subheading: (turnover.meta.consumeMonth ?? '无课消数据') + ' · 合计 ' + pct(turnover.totals.turnoverRate),
      rows: turnover.rows.map((row) => [
        row.subject,
        row.group,
        String(row.students),
        row.remainingHours.toFixed(1) + 'h',
        hrs(row.pausedHours),
        hrs(row.consumeHours),
        row.consumeStudents > 0 ? String(row.consumeStudents) : '—',
        pct(row.turnoverRate),
      ]),
      overflow: 0,
      headers: SUBJECT_HEADERS,
      numericColumns: SUBJECT_NUMERIC,
      emphasisColumn: SUBJECT_EMPHASIS,
    });
  }

  const scope = [ledger.meta.snapshotDate ? '快照 ' + ledger.meta.snapshotDate : '无余额快照', input.filterText]
    .filter(Boolean)
    .join(' · ');
  return {
    title: '学管综合管理台账',
    subtitle:
      scope +
      ' · ' +
      rows.length +
      ' 位学管 · 在册 ' +
      totals.students +
      ' 人 / ' +
      totals.hours.toFixed(1) +
      'h · 续生率 ' +
      pct(totals.renewRate),
    headers: LEDGER_HEADERS,
    numericColumns: LEDGER_NUMERIC,
    emphasisColumn: LEDGER_EMPHASIS,
    sections,
    footer:
      '生成于 ' +
      (input.generatedAt ?? '') +
      ' · 停课课时只算状态为「停课」的学生余额，仍计在剩余课时里；周转率 = 本月课消 ÷ 剩余课时，没有课消数据的批次留空。' +
      ' 本月退费 = 个人业绩统计里该学管名下退费合同金额（取绝对值，括号内为合同数），没退过写 0、整批没有业绩表写「—」。' +
      ' 科目周转只加科目余额行，比台账的在册剩余少一截（没落到科目的课时不在表内），停课课时按科目状态算、比整生停课多。',
  };
}

export function ledgerSheetFilename(snapshotDate: string | null, extra?: string): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');
  return (
    ['学管台账', snapshotDate ?? '当月', extra]
      .filter(Boolean)
      .map((value) => safe(String(value)))
      .join('-') + '.png'
  );
}
