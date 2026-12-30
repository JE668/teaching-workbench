import { describe, expect, it } from 'vitest';
import { buildLedgerSheet, ledgerRowCells, ledgerSheetFilename } from './ledgerSheet';
import type { ManagerLedger, ManagerLedgerRow, SubjectTurnover } from './renewal';

function row(overrides: Partial<ManagerLedgerRow> & { manager: string }): ManagerLedgerRow {
  return {
    managerNo: null,
    students: 0,
    hours: 0,
    renewStudents: 0,
    renewed: 0,
    notRenewed: 0,
    renewRate: null,
    depositUnpaid: 0,
    depositCoupons: 0,
    perf: null,
    todos: 0,
    picked: 0,
    notRenewedStudents: [],
    pausedStudents: 0,
    pausedHours: 0,
    pausedStudentList: [],
    consumeHours: 0,
    consumeStudents: 0,
    turnoverRate: null,
    refund: null,
    refundContracts: 0,
    ...overrides,
  };
}

const LEDGER: ManagerLedger = {
  rows: [
    row({
      manager: '郑淼林',
      students: 107,
      hours: 7719.4,
      renewRate: 66.67,
      depositUnpaid: 1200,
      perf: 453000,
      todos: 40,
      pausedHours: 791.7,
      consumeHours: 346.18,
      turnoverRate: 4.5,
      refund: 6200,
      refundContracts: 14,
    }),
    row({
      manager: '林碧桃',
      students: 73,
      hours: 4724.5,
      renewRate: 58.33,
      depositUnpaid: 0,
      perf: 50000,
      todos: 25,
      pausedHours: 0,
      consumeHours: 0,
      turnoverRate: null,
      refund: 0,
    }),
  ],
  totals: {
    students: 180,
    hours: 12443.9,
    renewStudents: 130,
    renewed: 80,
    notRenewed: 50,
    renewRate: 61.54,
    depositUnpaid: 1200,
    depositCoupons: 1,
    perf: 503000,
    todos: 65,
    picked: 12,
    pausedStudents: 44,
    pausedHours: 791.7,
    consumeHours: 346.18,
    consumeStudents: 71,
    turnoverRate: 2.8,
    refund: 6200,
    refundContracts: 14,
  },
  meta: {
    snapshotDate: '2026-12-18',
    couponCount: 1,
    couponAmount: 1200,
    perfSource: 'actual_perf',
    consumeMonth: '2026-12',
    refundMonth: '2026-12',
    notes: [],
  },
};

const TURNOVER: SubjectTurnover = {
  rows: [
    {
      subject: '数学',
      group: '数学组',
      students: 273,
      remainingHours: 11762.3,
      pausedHours: 2073.4,
      consumeHours: 613.3,
      consumeStudents: 171,
      turnoverRate: 5.2,
    },
    {
      subject: '地理',
      group: '文科组',
      students: 1,
      remainingHours: 8.5,
      pausedHours: 0,
      consumeHours: 0,
      consumeStudents: 0,
      turnoverRate: null,
    },
  ],
  totals: {
    students: 274,
    remainingHours: 11770.8,
    pausedHours: 2073.4,
    consumeHours: 613.3,
    consumeStudents: 171,
    turnoverRate: 5.2,
  },
  meta: { snapshotDate: '2026-12-18', consumeMonth: '2026-12', note: '' },
};

describe('ledgerSheet', () => {
  it('一行学管一格一列：课时带 h、空值写破折号、金额带千分位', () => {
    expect(ledgerRowCells(LEDGER.rows[0])).toEqual([
      '郑淼林',
      '7719.4h',
      '791.7h',
      '346.2h',
      '4.5%',
      '107',
      '66.7%',
      '¥1,200',
      '¥453,000',
      '¥6,200（14 单）',
      '40',
    ]);
    expect(ledgerRowCells(LEDGER.rows[1])).toEqual([
      '林碧桃',
      '4724.5h',
      '—',
      '—',
      '—',
      '73',
      '58.3%',
      '¥0',
      '¥50,000',
      '0',
      '25',
    ]);
  });

  it('台账 + 合计 + 科目周转三块，每块用自己的列与右对齐规则', () => {
    const sheet = buildLedgerSheet({
      ledger: LEDGER,
      turnover: TURNOVER,
      filterText: '只看有停课',
      generatedAt: '2026-12-25 08:00',
    });
    expect(sheet.title).toBe('学管综合管理台账');
    expect(sheet.subtitle).toBe('快照 2026-12-18 · 只看有停课 · 2 位学管 · 在册 180 人 / 12443.9h · 续生率 61.5%');
    expect(sheet.sections.map((section) => section.heading)).toEqual([
      '学管台账',
      '合计',
      '科目周转：课时压在哪个科目里',
    ]);
    const [ledgerSection, totalSection, subjectSection] = sheet.sections;
    expect(ledgerSection.subheading).toBe('2 位学管 · 剩余 12443.9h');
    expect(ledgerSection.rows).toHaveLength(2);
    expect(ledgerSection.overflow).toBe(0);
    expect(ledgerSection.headers?.[0]).toBe('学管');
    expect(ledgerSection.emphasisColumn).toBe(4);
    expect(totalSection.rows).toHaveLength(1);
    expect(totalSection.rows[0]).toEqual([
      '合计',
      '12443.9h',
      '791.7h',
      '346.2h',
      '2.8%',
      '180',
      '61.5%',
      '¥1,200',
      '¥503,000',
      '¥6,200（14 单）',
      '65',
    ]);
    expect(subjectSection.headers).toEqual([
      '科目',
      '科组',
      '在册学生',
      '剩余课时',
      '停课课时',
      '本月课消',
      '课消学生',
      '周转率',
    ]);
    expect(subjectSection.numericColumns).toEqual([2, 3, 4, 5, 6, 7]);
    expect(subjectSection.emphasisColumn).toBe(7);
    expect(subjectSection.subheading).toBe('2026-12 · 合计 5.2%');
    expect(subjectSection.rows[1]).toEqual(['地理', '文科组', '1', '8.5h', '—', '—', '—', '—']);
    expect(sheet.footer).toContain('停课课时只算状态为「停课」的学生余额');
    expect(sheet.footer).toContain('生成于 2026-12-25 08:00');
  });

  it('整批没有业绩表时本月退费写破折号，不是 0', () => {
    const bare = {
      ...LEDGER,
      rows: [row({ manager: '郑淼林', hours: 100 })],
      totals: { ...LEDGER.totals, refund: null, refundContracts: 0 },
    };
    expect(ledgerRowCells(bare.rows[0])[9]).toBe('—');
    const sheet = buildLedgerSheet({ ledger: bare });
    expect(sheet.sections[1].rows[0][9]).toBe('—');
    expect(sheet.footer).toContain('没退过写 0、整批没有业绩表写「—」');
  });

  it('学管超过一页时截断并记溢出，没有科目周转就不出那一块', () => {
    const sheet = buildLedgerSheet({ ledger: LEDGER, rowLimit: 1 });
    expect(sheet.sections).toHaveLength(2);
    expect(sheet.sections[0].rows).toHaveLength(1);
    expect(sheet.sections[0].overflow).toBe(1);
    expect(sheet.subtitle).toContain('2 位学管');
  });

  it('文件名带快照日期与筛选范围，非法字符替换成下划线', () => {
    expect(ledgerSheetFilename('2026-12-18')).toBe('学管台账-2026-12-18.png');
    expect(ledgerSheetFilename(null, '搜「郑」')).toBe('学管台账-当月-搜「郑」.png');
    expect(ledgerSheetFilename('2026-12-18', '只看有停课 / 只看有未续')).toBe(
      '学管台账-2026-12-18-只看有停课 _ 只看有未续.png',
    );
  });
});
