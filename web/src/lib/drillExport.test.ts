import { describe, expect, it } from 'vitest';
import {
  MANAGER_DRILL_CSV_COLUMNS,
  MANAGER_DRILL_PNG_HEADERS,
  buildManagerDrillSheet,
  SUBJECT_DRILL_CSV_COLUMNS,
  SUBJECT_DRILL_PNG_HEADERS,
  buildSubjectDrillSheet,
  productDrillCsvColumns,
  PRODUCT_DRILL_PNG_HEADERS,
  buildProductDrillSheet,
  PERF_DRILL_CSV_COLUMNS,
  PERF_DRILL_PNG_HEADERS,
  buildPerfDrillSheet,
  DRILL_SECTION_LIMIT,
} from './drillExport';
import type { ManagerDrillRow, PerfDealRow, ProductDrillRow } from '../components/renewal/bi/DrillDrawer';
import type { SubjectRenewalRow } from './renewal';

function manager(overrides: Partial<ManagerDrillRow> & { manager: string }): ManagerDrillRow {
  return { cashflow: 0, task: 0, completion: null, contracts: 0, renewed: 0, tutored: 0, ...overrides };
}

function subject(overrides: Partial<SubjectRenewalRow>): SubjectRenewalRow {
  return {
    studentId: 'S001',
    studentName: '甲',
    teacher: '王老师',
    teacherNo: null,
    manager: '学管乙',
    grade: '初二',
    subjectGroup: '理科',
    subject: '数学',
    remainingHours: 10,
    remainingSegment: '0-12',
    lastMonthSubjectStatus: '在读',
    courseProduct: '1对1',
    subjectRenewed: 1,
    studentRenewed: 1,
    renewProduct: null,
    renewHours: null,
    color: 'purple',
    nameColor: 'purple',
    matchedStudent: true,
    sourceRow: 1,
    ...overrides,
  };
}

describe('drillExport · 学管明细', () => {
  const rows: ManagerDrillRow[] = [
    manager({
      manager: '李学管',
      cashflow: 80000,
      gross: 100000,
      refund: 20000,
      refundRate: 20,
      contracts: 2,
      renewed: 3,
      tutored: 5,
      rate: 60,
      perStudent: 16000,
    }),
    manager({
      manager: '王学管',
      cashflow: 30000,
      gross: 30000,
      refund: 0,
      contracts: 1,
      renewed: 1,
      tutored: 1,
      rate: 100,
      perStudent: 30000,
    }),
  ];

  it('CSV 列：金额为元的原始数字，缺退费率和单产时留空', () => {
    const width = rows[0];
    const value = (col: (typeof MANAGER_DRILL_CSV_COLUMNS)[number], row: ManagerDrillRow) => col.value(row);
    expect(MANAGER_DRILL_CSV_COLUMNS.map((col) => col.label)).toEqual([
      '学管',
      '学管业绩(元)',
      '现金流入(元)',
      '退费(元)',
      '退费率(%)',
      '合同数',
      '续生人数',
      '带生人数',
      '续生率(%)',
      '带生单产(元)',
    ]);
    expect(value(MANAGER_DRILL_CSV_COLUMNS[1], width)).toBe(80000);
    expect(value(MANAGER_DRILL_CSV_COLUMNS[4], width)).toBe(20);
    expect(value(MANAGER_DRILL_CSV_COLUMNS[9], width)).toBe(16000);
    const blank = manager({ manager: '赵学管', cashflow: 1234.567, refundRate: null, rate: null });
    // 没有 gross 时现金流入回退到学管业绩；退费缺省按 0
    expect(value(MANAGER_DRILL_CSV_COLUMNS[2], blank)).toBe(1234.57);
    expect(value(MANAGER_DRILL_CSV_COLUMNS[3], blank)).toBe(0);
    expect(value(MANAGER_DRILL_CSV_COLUMNS[4], blank)).toBeNull();
    expect(value(MANAGER_DRILL_CSV_COLUMNS[9], blank)).toBeNull();
  });

  it('图片：一块学管明细，数字列右对齐，页脚带合计与口径', () => {
    const sheet = buildManagerDrillSheet({
      rows,
      title: '学管业绩下钻',
      filterText: '只看 12 月',
      generatedAt: '2026-12-26 09:00',
    });
    expect(sheet.headers).toBe(MANAGER_DRILL_PNG_HEADERS);
    expect(sheet.subtitle).toContain('学管 2 位');
    expect(sheet.subtitle).toContain('只看 12 月');
    expect(sheet.sections).toHaveLength(1);
    expect(sheet.sections[0].heading).toBe('学管明细');
    expect(sheet.sections[0].subheading).toBe('2 位学管 · 合同 3 份');
    expect(sheet.sections[0].rows[0]).toEqual([
      '李学管',
      '8.00 万',
      '2.00 万',
      '20.00%',
      '2',
      '3 / 5',
      '60.00%',
      '1.60 万',
    ]);
    expect(sheet.sections[0].rows[1].slice(3, 5)).toEqual(['—', '1']);
    expect(sheet.numericColumns).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(sheet.footer).toContain('合计：学管业绩 11.00 万 · 现金流入 13.00 万 · 退费 2.00 万 · 续生率 66.67%。');
    expect(sheet.footer).toContain('生成于 2026-12-26 09:00。');
  });

  it('超过总上限的行不画进来，页脚写明条数与用 CSV；零行也给出 0 位合计', () => {
    const many = Array.from({ length: 5 }, (_, i) => manager({ manager: '学管' + i, cashflow: 1000 }));
    const sheet = buildManagerDrillSheet({ rows: many, title: '学管', totalLimit: 3 });
    expect(sheet.sections[0].rows).toHaveLength(3);
    expect(sheet.sections[0].overflow).toBe(2);
    expect(sheet.footer).toContain('另有 2 位没画进来');
    const empty = buildManagerDrillSheet({ rows: [], title: '学管' });
    expect(empty.sections[0].rows).toEqual([]);
    expect(empty.footer).toContain('续生率 —');
  });
});

describe('drillExport · 科目明细', () => {
  const rows: SubjectRenewalRow[] = [
    subject({ studentName: '甲', color: 'purple' }),
    subject({
      studentName: '乙',
      studentId: 'S002',
      subject: '英语',
      teacher: '李老师',
      color: 'green',
      nameColor: 'green',
      remainingHours: 20.555,
      sourceRow: 2,
    }),
    subject({
      studentName: '丙',
      studentId: 'S003',
      subject: '物理',
      manager: '  ',
      remainingHours: null,
      color: 'none',
      nameColor: 'none',
      sourceRow: 3,
    }),
  ];

  it('CSV 带学管 / 科组 / 剩余小时 / 续科状态，状态文字跟续科率表标色一致', () => {
    expect(SUBJECT_DRILL_CSV_COLUMNS.map((col) => col.label)).toEqual([
      '学管',
      '学生姓名',
      '学生ID',
      '年级',
      '科目',
      '科组',
      '老师',
      '剩余小时',
      '续科状态',
    ]);
    expect(rows.map((row) => SUBJECT_DRILL_CSV_COLUMNS[8].value(row))).toEqual([
      '该科已续',
      '本科未续·整生已续',
      '未续',
    ]);
    expect(SUBJECT_DRILL_CSV_COLUMNS[0].value(rows[2])).toBe('  ');
    expect(SUBJECT_DRILL_CSV_COLUMNS[7].value(rows[2])).toBeNull();
  });

  it('图片按学管分块（空学管归未分配），页脚说明三种颜色的含义', () => {
    const sheet = buildSubjectDrillSheet({ rows, title: '科目续科下钻', generatedAt: '2026-12-26 09:00' });
    expect(sheet.headers).toBe(SUBJECT_DRILL_PNG_HEADERS);
    expect(sheet.sections.map((section) => section.heading)).toEqual(['学管乙', '未分配']);
    expect(sheet.sections[0].subheading).toBe('2 条 · 该科已续 1');
    expect(sheet.sections[0].rows[1]).toEqual(['乙', 'S002', '初二', '英语', '李老师', '20.56', '本科未续·整生已续']);
    expect(sheet.sections[1].rows[0][5]).toBe('—');
    expect(sheet.subtitle).toContain('3 条科次 / 2 位学管 · 该科已续 1 · 本科未续·整生已续 1');
    expect(sheet.numericColumns).toEqual([5]);
    expect(sheet.emphasisColumn).toBe(6);
    expect(sheet.footer).toContain('本科未续·整生已续 = 科次没续但同一学生续生为是');
  });

  it('每块最多画 40 条，超出的记到该块 overflow', () => {
    const many = Array.from({ length: DRILL_SECTION_LIMIT + 2 }, (_, i) =>
      subject({ studentId: 'S' + i, sourceRow: i + 1 }),
    );
    const sheet = buildSubjectDrillSheet({ rows: many, title: '科目' });
    expect(sheet.sections[0].rows).toHaveLength(DRILL_SECTION_LIMIT);
    expect(sheet.sections[0].overflow).toBe(2);
    expect(sheet.footer).toContain('另有 2 条没画进来');
  });
});

describe('drillExport · 产品明细', () => {
  const rows: ProductDrillRow[] = [
    { manager: '李学管', amount: 60000, total: 100000 },
    { manager: '王学管', amount: 20000, total: 50000 },
  ];

  it('CSV 列工厂把产品名写进每一行，占比按个人总现金流算，分母为 0 留空', () => {
    const columns = productDrillCsvColumns('一对一');
    expect(columns.map((col) => col.label)).toEqual([
      '学管',
      '产品',
      '产品现金流(元)',
      '个人总现金流(元)',
      '占其总量(%)',
    ]);
    expect(columns[1].value(rows[0])).toBe('一对一');
    expect(columns[4].value(rows[0])).toBe(60);
    expect(columns[4].value({ manager: '无业绩', amount: 100, total: 0 })).toBeNull();
  });

  it('图片四列：学管 / 产品现金流 / 占其总量 / 个人总现金流', () => {
    const sheet = buildProductDrillSheet({ rows, product: '一对一', title: '一对一 · 现金流下钻' });
    expect(sheet.headers).toBe(PRODUCT_DRILL_PNG_HEADERS);
    expect(sheet.sections[0].heading).toBe('一对一 · 学管拆分');
    expect(sheet.sections[0].subheading).toBe('2 位学管 · 合计 8.00 万');
    expect(sheet.sections[0].rows[0]).toEqual(['李学管', '6.00 万', '60.00%', '10.00 万']);
    expect(sheet.numericColumns).toEqual([1, 2, 3]);
    expect(sheet.footer).toContain('产品现金流 = 该产品本月的学管业绩（已扣退费）');
  });
});

describe('drillExport · 合同明细', () => {
  const rows: PerfDealRow[] = [
    {
      person: '张学管',
      personNo: 'X1',
      student: '甲',
      grade: '初三',
      contractType: '续费合同',
      productType: '1 对 1',
      newAmount: 0,
      renewAmount: 1000,
      refundAmount: 300,
      totalAmount: 700,
      signStaff: '李学管',
    },
    {
      person: '王学管',
      personNo: null,
      student: '乙',
      grade: null,
      contractType: null,
      productType: '小班',
      newAmount: 0,
      renewAmount: 500,
      refundAmount: 0,
      totalAmount: 500,
    },
  ];

  it('CSV 列：学管 / 工号 / 签单人 / 学生 / 年级 / 合同类型 / 产品类型 / 新签 / 续费 / 退费 / 合计', () => {
    expect(PERF_DRILL_CSV_COLUMNS.map((col) => col.label)).toEqual([
      '学管',
      '工号',
      '签单人',
      '学生',
      '年级',
      '合同类型',
      '产品类型',
      '新签金额(元)',
      '续费金额(元)',
      '退费(元)',
      '合计(元)',
    ]);
    expect(PERF_DRILL_CSV_COLUMNS.map((col) => col.value(rows[1]))).toEqual([
      '王学管',
      '',
      '',
      '乙',
      '',
      '',
      '小班',
      0,
      500,
      0,
      500,
    ]);
  });

  it('图片：签单人与学管不同才写出来，退费为 0 画 —，页脚优先用调用方给的汇总', () => {
    const sheet = buildPerfDrillSheet({
      rows,
      title: '2026-12 · 退费合同',
      summary: [
        { label: '退费合同', value: '1 份' },
        { label: '退费合计', value: '300 元' },
      ],
    });
    expect(sheet.headers).toBe(PERF_DRILL_PNG_HEADERS);
    expect(sheet.sections[0].subheading).toBe('2 份合同 · 现金流 1,200 元');
    expect(sheet.sections[0].rows[0]).toEqual([
      '甲',
      '张学管 / 签 李学管',
      '初三',
      '1 对 1 · 续费合同',
      '1,000 元',
      '300 元',
      '700 元',
    ]);
    expect(sheet.sections[0].rows[1]).toEqual(['乙', '王学管', '—', '小班', '500 元', '—', '500 元']);
    expect(sheet.numericColumns).toEqual([4, 5, 6]);
    expect(sheet.emphasisColumn).toBe(6);
    expect(sheet.footer).toContain('退费合同 1 份 · 退费合计 300 元。');
  });

  it('没有调用方汇总时页脚用合同份数 / 现金流 / 含退费；空清单只画表头', () => {
    const sheet = buildPerfDrillSheet({ rows, title: '退费明细' });
    expect(sheet.footer).toContain('合同 2 份 · 现金流 1,200 元 · 含退费 300 元。');
    const empty = buildPerfDrillSheet({ rows: [], title: '退费明细', summary: [{ label: '退费合同', value: '0 份' }] });
    expect(empty.sections[0].rows).toEqual([]);
    expect(empty.footer).toContain('退费合同 0 份。');
  });
});
