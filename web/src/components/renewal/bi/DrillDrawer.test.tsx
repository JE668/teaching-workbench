import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DrillDrawer, { type DrillPayload, type ManagerDrillRow } from './DrillDrawer';
import type { RateStudentRow } from '../../../lib/renewal';
import type { PendingSheet } from '../../../lib/pendingSheet';
import type { StudentRosterRow } from '../../../lib/dailyRenewal';

const { downloadCsvMock, downloadPngMock } = vi.hoisted(() => ({ downloadCsvMock: vi.fn(), downloadPngMock: vi.fn() }));
vi.mock('../../../lib/exportCsv', () => ({ downloadCsv: (...args: unknown[]) => downloadCsvMock(...args) }));
vi.mock('../../../lib/exportImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/exportImage')>();
  return { ...actual, downloadPendingSheetPng: (...args: unknown[]) => downloadPngMock(...args) };
});

function manager(overrides: Partial<ManagerDrillRow> & { manager: string }): ManagerDrillRow {
  return {
    cashflow: 0,
    task: 100000,
    completion: null,
    contracts: 0,
    renewed: 0,
    tutored: 0,
    ...overrides,
  };
}

function renderManagers(rows: ManagerDrillRow[]) {
  const payload: DrillPayload = { kind: 'managers', title: '学管业绩下钻', rows };
  return render(<DrillDrawer payload={payload} onClose={() => {}} />);
}

describe('DrillDrawer · 学管下钻的退费口径', () => {
  it('把学管业绩、退费、退费率分开列，并按现金流入算合计退费率', () => {
    renderManagers([
      manager({ manager: '李学管', cashflow: 80000, gross: 100000, refund: 20000, refundRate: 20, contracts: 2 }),
      manager({ manager: '王学管', cashflow: 40000, gross: 40000, refund: 0, refundRate: 0, contracts: 1 }),
    ]);

    const summary = screen.getByTestId('manager-drill-summary');
    expect(summary).toHaveTextContent('现金流入（未扣退费） 14.00 万');
    expect(summary).toHaveTextContent('退费 2.00 万');
    expect(summary).toHaveTextContent('退费率 14.29%');

    expect(screen.getByRole('columnheader', { name: '学管业绩' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '退费' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '退费率' })).toBeInTheDocument();

    const rows = within(screen.getByRole('dialog')).getAllByRole('row');
    expect(within(rows[1]).getByText('20.00%')).toBeInTheDocument();
    expect(within(rows[2]).getByText('0.00%')).toBeInTheDocument();
  });

  it('没有实时退费快照时退费率显示 —，不把缺数据算成 0%', () => {
    renderManagers([manager({ manager: '李学管', cashflow: 50000, gross: 50000, refund: 0, refundRate: null })]);

    const summary = screen.getByTestId('manager-drill-summary');
    expect(summary).toHaveTextContent('退费率 —');
    const rows = within(screen.getByRole('dialog')).getAllByRole('row');
    expect(within(rows[1]).getAllByText('—').length).toBeGreaterThan(0);
  });
});

describe('DrillDrawer · 退费趋势按月下钻', () => {
  const ROW = {
    person: '张学管',
    student: '甲',
    grade: '初三',
    contractType: '续费合同',
    productType: '1 对 1',
    newAmount: 0,
    renewAmount: 1000,
    refundAmount: 300,
    totalAmount: 700,
  };
  const SUMMARY = [
    { label: '退费合同', value: '1 份' },
    { label: '当月合同', value: '2 份' },
    { label: '退费合计', value: '300 元', tone: 'rose' as const },
    { label: '现金流入', value: '1,000 元' },
    { label: '退费率', value: '30.00%' },
  ];

  it('用调用方给的当月汇总条，合同金额小额按元显示', () => {
    render(
      <DrillDrawer
        onClose={() => {}}
        payload={{
          kind: 'perf',
          title: '2026-12 · 退费合同',
          subtitle: '当月退过费的合同 · 按退费金额降序',
          rows: [ROW],
          summary: SUMMARY,
        }}
      />,
    );
    const summary = screen.getByTestId('perf-drill-summary');
    expect(summary).toHaveTextContent('退费合同 1 份');
    expect(summary).toHaveTextContent('当月合同 2 份');
    expect(summary).toHaveTextContent('退费合计 300 元');
    expect(summary).toHaveTextContent('现金流入 1,000 元');
    expect(summary).toHaveTextContent('退费率 30.00%');
    // 不再用默认的「合同 N 份 / 现金流 / 含退费」（那会把只列退费合同的份数误当全部）
    expect(screen.queryByText(/^合同 \d+ 份$/)).toBeNull();

    const rows = within(screen.getByRole('dialog')).getAllByRole('row');
    expect(rows.length).toBe(2);
    const cells = within(rows[1])
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toEqual(['甲', '张学管', '初三', '1 对 1续费合同', '1,000 元', '300 元', '700 元']);
  });

  it('当月没有退费合同时说清楚是这个月没有，而不是搜索无结果', () => {
    render(
      <DrillDrawer
        onClose={() => {}}
        payload={{ kind: 'perf', title: '2026-09 · 退费合同', rows: [], summary: SUMMARY }}
      />,
    );
    expect(screen.getByText('这个月没有退费合同')).toBeInTheDocument();
  });

  it('老的个人业绩下钻仍用默认汇总（合同份数 + 含退费）', () => {
    render(
      <DrillDrawer
        onClose={() => {}}
        payload={{
          kind: 'perf',
          title: '退费明细',
          rows: [ROW, { ...ROW, student: '乙', refundAmount: 0, totalAmount: 500 }],
        }}
      />,
    );
    expect(screen.queryByTestId('perf-drill-summary')).toBeNull();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('合同 2 份');
    expect(dialog).toHaveTextContent('含退费 300 元');
  });
});

function rateStudent(overrides: Partial<RateStudentRow> & { studentName: string }): RateStudentRow {
  return {
    studentId: overrides.studentName,
    managerName: '郑淼林',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 1,
    classLast2: 1,
    renewed: false,
    renewTime: null,
    sourceRow: 1,
    ...overrides,
  };
}

describe('DrillDrawer · 学生下钻导出当前这批学生', () => {
  const STUDENTS: RateStudentRow[] = [
    rateStudent({
      studentName: '甲',
      studentId: 'S001',
      managerName: '郑淼林',
      grade: '初二',
      renewed: true,
      renewTime: '2026-12-01 09:00:00',
      sourceRow: 1,
    }),
    rateStudent({
      studentName: '乙',
      studentId: 'S002',
      managerName: '林碧桃',
      grade: '初三',
      renewed: false,
      sourceRow: 2,
    }),
    rateStudent({
      studentName: '丙',
      studentId: 'S003',
      managerName: '郑淼林',
      renewed: true,
      renewTime: '2026-11-20 09:00:00',
      sourceRow: 3,
    }),
  ];

  beforeEach(() => {
    downloadCsvMock.mockReset();
    downloadPngMock.mockReset();
  });

  function renderStudents(extra: { month?: string | null; subtitle?: string; rows?: RateStudentRow[] } = {}) {
    const payload: DrillPayload = {
      kind: 'students',
      title: '郑淼林 · 续费名单',
      subtitle: '学管下钻',
      rows: STUDENTS,
      month: '2026-12',
      ...extra,
    };
    return render(<DrillDrawer payload={payload} onClose={() => {}} />);
  }

  function lastCsv(): {
    filename: string;
    headers: string[];
    rows: Record<string, string | number | null | undefined>[];
  } {
    const call = downloadCsvMock.mock.calls[downloadCsvMock.mock.calls.length - 1];
    const columns = call[1] as {
      label: string;
      value: (row: StudentRosterRow) => string | number | null | undefined;
    }[];
    const exported = call[2] as StudentRosterRow[];
    return {
      filename: call[0] as string,
      headers: columns.map((column) => column.label),
      rows: exported.map((row) => Object.fromEntries(columns.map((column) => [column.label, column.value(row)]))),
    };
  }

  it('导出 CSV：当前这批学生一人一行，含未续费；续费状态与备注写清原因', async () => {
    const user = userEvent.setup();
    renderStudents();
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    expect(downloadCsvMock).toHaveBeenCalledTimes(1);
    const { filename, headers, rows } = lastCsv();
    expect(filename).toBe('学生名单-郑淼林 · 续费名单');
    expect(headers).toEqual(['学管', '学生姓名', '学生ID', '年级', '续费状态', '续费时间', '续费日期', '星期', '备注']);
    expect(rows).toHaveLength(3);
    const byName = (name: string) => rows.find((row) => row['学生姓名'] === name);
    expect(byName('甲')).toEqual({
      学管: '郑淼林',
      学生姓名: '甲',
      学生ID: 'S001',
      年级: '初二',
      续费状态: '已续费',
      续费时间: '2026-12-01 09:00:00',
      续费日期: '2026-12-01',
      星期: '周二',
      备注: '',
    });
    // 未续费的也带上，状态与备注都写「未续费」
    expect(byName('乙')).toMatchObject({ 学管: '林碧桃', 续费状态: '未续费', 续费日期: '', 备注: '未续费' });
    // 带月份上下文时，跨月续费的放进「不在本月」，不冒充 12 月某天
    expect(byName('丙')).toMatchObject({
      续费状态: '已续费',
      续费时间: '2026-11-20 09:00:00',
      续费日期: '',
      星期: '',
      备注: '不在本月',
    });
    // 学管按名册人数降序：郑淼林（2 人）在 林碧桃（1 人）前面
    expect(rows.map((row) => row['学生姓名']).slice(0, 2)).toEqual(['甲', '丙']);
  });

  it('没有月份上下文时（别的下钻入口不带 month）只解析续费日期，不判本月：跨月日期照填', async () => {
    const user = userEvent.setup();
    renderStudents({ month: undefined });
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    const bing = lastCsv().rows.find((row) => row['学生姓名'] === '丙');
    expect(bing).toMatchObject({ 续费日期: '2026-11-20', 星期: '周五', 备注: '' });
  });

  it('导出跟着搜索框走：搜到的才导，文件名不变，备注说明搜了什么', async () => {
    const user = userEvent.setup();
    renderStudents();
    await user.type(screen.getByPlaceholderText('搜学生 / 学生ID'), '丙');
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    expect(lastCsv().rows.map((row) => row['学生姓名'])).toEqual(['丙']);
    await user.clear(screen.getByPlaceholderText('搜学生 / 学生ID'));
    await user.type(screen.getByPlaceholderText('搜学生 / 学生ID'), '乙');
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('学生名单-郑淼林 · 续费名单.png');
    expect(sheet.subtitle).toContain('学管下钻 · 搜「乙」');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['林碧桃']);
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['乙']);
  });

  it('导出图片：按学管分块，未续费的也画进去并单独计数；有备注的不混进未续费', async () => {
    const user = userEvent.setup();
    renderStudents();
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    expect(downloadPngMock).toHaveBeenCalledTimes(1);
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('学生名单-郑淼林 · 续费名单.png');
    expect(sheet.title).toBe('郑淼林 · 续费名单');
    expect(sheet.subtitle).toContain('3 人 / 2 位学管');
    expect(sheet.subtitle).toContain('学管下钻');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['郑淼林', '林碧桃']);
    expect(sheet.sections[0].subheading).toBe('2 人 · 有备注 1');
    expect(sheet.sections[1].subheading).toBe('1 人 · 未续费 1');
    const zheng = sheet.sections[0].rows;
    expect(zheng.map((cells) => cells[0])).toEqual(['甲', '丙']);
    expect(zheng[1]).toEqual(['丙', 'S003', '初二', '已续费', '2026-11-20 09:00:00', '—', '不在本月']);
    expect(sheet.sections[1].rows[0]).toEqual(['乙', 'S002', '初三', '未续费', '—', '—', '未续费']);
    expect(sheet.numericColumns).toEqual([]);
    expect(sheet.emphasisColumn).toBe(6);
  });

  it('搜索无结果时两个导出按钮置灰，不给空文件', async () => {
    const user = userEvent.setup();
    renderStudents();
    await user.type(screen.getByPlaceholderText('搜学生 / 学生ID'), '查无此人');
    expect((screen.getByRole('button', { name: '导出 CSV' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '导出图片' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('DrillDrawer · 学管 / 科目 / 产品 / 合同下钻也能导出', () => {
  beforeEach(() => {
    downloadCsvMock.mockReset();
    downloadPngMock.mockReset();
  });

  function lastCsv<T>(): {
    filename: string;
    headers: string[];
    rows: Record<string, string | number | null | undefined>[];
  } {
    const call = downloadCsvMock.mock.calls[downloadCsvMock.mock.calls.length - 1];
    const columns = call[1] as { label: string; value: (row: T) => string | number | null | undefined }[];
    const exported = call[2] as T[];
    return {
      filename: call[0] as string,
      headers: columns.map((column) => column.label),
      rows: exported.map((row) => Object.fromEntries(columns.map((column) => [column.label, column.value(row)]))),
    };
  }

  function lastPng(): { sheet: PendingSheet; filename: string } {
    const call = downloadPngMock.mock.calls[downloadPngMock.mock.calls.length - 1] as [PendingSheet, string];
    return { sheet: call[0], filename: call[1] };
  }

  it('学管下钻：CSV 数字保留原始值，图片按学管明细一块画并带合计', async () => {
    const user = userEvent.setup();
    renderManagers([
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
        cashflow: 40000,
        gross: 40000,
        refund: 0,
        refundRate: null,
        contracts: 1,
        renewed: 1,
        tutored: 2,
        rate: 50,
        perStudent: 20000,
      }),
    ]);
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    const csv = lastCsv<ManagerDrillRow>();
    expect(csv.filename).toBe('下钻明细-学管业绩下钻');
    expect(csv.headers).toEqual([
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
    expect(csv.rows[0]).toMatchObject({
      学管: '李学管',
      '学管业绩(元)': 80000,
      '现金流入(元)': 100000,
      '退费率(%)': 20,
      '带生单产(元)': 16000,
    });
    // 缺实时退费快照时 CSV 留空，不写 0
    expect(csv.rows[1]['退费率(%)']).toBeNull();
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    const { sheet, filename } = lastPng();
    expect(filename).toBe('下钻明细-学管业绩下钻.png');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['学管明细']);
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
    expect(sheet.sections[0].rows[1][3]).toBe('—');
    expect(sheet.footer).toContain('合计：学管业绩 12.00 万 · 现金流入 14.00 万 · 退费 2.00 万 · 续生率 57.14%');
  });

  it('科目下钻：CSV 带续科状态，图片按学管分块、搜索后只导命中的科次', async () => {
    const user = userEvent.setup();
    const subject = (overrides: Record<string, unknown>) =>
      ({
        studentId: 'S001',
        studentName: '甲',
        teacher: '王老师',
        teacherNo: null,
        manager: '郑淼林',
        grade: '初二',
        subjectGroup: '理科',
        subject: '数学',
        remainingHours: 12.5,
        remainingSegment: '12-24',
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
      }) as unknown as import('../../../lib/renewal').SubjectRenewalRow;
    const rows = [
      subject({}),
      subject({
        studentId: 'S002',
        studentName: '乙',
        subject: '英语',
        teacher: '李老师',
        color: 'green',
        nameColor: 'green',
        remainingHours: null,
        sourceRow: 2,
      }),
      subject({
        studentId: 'S003',
        studentName: '丙',
        subject: '物理',
        teacher: '赵教练',
        manager: null,
        color: 'none',
        nameColor: 'none',
        sourceRow: 3,
      }),
    ];
    render(
      <DrillDrawer
        onClose={() => {}}
        payload={{ kind: 'subjects', title: '科目续科下钻', subtitle: '初二 · 数学', rows }}
      />,
    );
    await user.type(screen.getByPlaceholderText('搜学生 / 科目 / 老师 / 科组'), '老师');
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    const csv = lastCsv<unknown>();
    expect(csv.filename).toBe('下钻明细-科目续科下钻');
    expect(csv.headers).toEqual(['学管', '学生姓名', '学生ID', '年级', '科目', '科组', '老师', '剩余小时', '续科状态']);
    expect(csv.rows.map((row) => row['续科状态'])).toEqual(['该科已续', '本科未续·整生已续']);
    expect(csv.rows[0]['剩余小时']).toBe(12.5);
    expect(csv.rows[1]['剩余小时']).toBeNull();
    // 筛掉 物理/赵老师 后，仅剩郑淼林这一块；图片页脚记录搜索词
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    const { sheet, filename } = lastPng();
    expect(filename).toBe('下钻明细-科目续科下钻.png');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['郑淼林']);
    expect(sheet.sections[0].rows).toEqual([
      ['甲', 'S001', '初二', '数学', '王老师', '12.5', '该科已续'],
      ['乙', 'S002', '初二', '英语', '李老师', '—', '本科未续·整生已续'],
    ]);
    expect(sheet.footer).toContain('搜「老师」');
  });

  it('产品下钻：CSV 每行带产品名与占比，图片压成四列', async () => {
    const user = userEvent.setup();
    render(
      <DrillDrawer
        onClose={() => {}}
        payload={{
          kind: 'product',
          title: '一对一 · 现金流下钻',
          product: '一对一',
          rows: [
            { manager: '李学管', amount: 60000, total: 100000 },
            { manager: '王学管', amount: 20000, total: 0 },
          ],
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    const csv = lastCsv<unknown>();
    expect(csv.filename).toBe('下钻明细-一对一 · 现金流下钻');
    expect(csv.headers).toEqual(['学管', '产品', '产品现金流(元)', '个人总现金流(元)', '占其总量(%)']);
    expect(csv.rows[0]).toEqual({
      学管: '李学管',
      产品: '一对一',
      '产品现金流(元)': 60000,
      '个人总现金流(元)': 100000,
      '占其总量(%)': 60,
    });
    expect(csv.rows[1]['占其总量(%)']).toBeNull();
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    const { sheet } = lastPng();
    expect(sheet.sections[0].heading).toBe('一对一 · 学管拆分');
    expect(sheet.sections[0].rows[0]).toEqual(['李学管', '6.00 万', '60.00%', '10.00 万']);
    expect(sheet.sections[0].rows[1][2]).toBe('—');
  });

  it('合同下钻：CSV 含新签/续费/退费/合计，图片带签单人与调用方汇总', async () => {
    const user = userEvent.setup();
    render(
      <DrillDrawer
        onClose={() => {}}
        payload={{
          kind: 'perf',
          title: '2026-12 · 退费合同',
          subtitle: '按退费金额降序',
          rows: [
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
              person: '张学管',
              student: '乙',
              grade: '初一',
              contractType: '续费合同',
              productType: '小班',
              newAmount: 0,
              renewAmount: 500,
              refundAmount: 0,
              totalAmount: 500,
              signStaff: '张学管',
            },
          ],
          summary: [
            { label: '退费合同', value: '1 份' },
            { label: '退费合计', value: '300 元' },
          ],
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    const csv = lastCsv<unknown>();
    expect(csv.filename).toBe('下钻明细-2026-12 · 退费合同');
    expect(csv.headers).toEqual([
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
    expect(csv.rows[0]).toMatchObject({
      学管: '张学管',
      签单人: '李学管',
      '续费金额(元)': 1000,
      '退费(元)': 300,
      '合计(元)': 700,
    });
    expect(csv.rows[1]['工号']).toBe('');
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    const { sheet } = lastPng();
    expect(sheet.sections[0].rows[0]).toEqual([
      '甲',
      '张学管 / 签 李学管',
      '初三',
      '1 对 1 · 续费合同',
      '1,000 元',
      '300 元',
      '700 元',
    ]);
    // 签单人与学管同人时不重复写
    expect(sheet.sections[0].rows[1][1]).toBe('张学管');
    expect(sheet.sections[0].rows[1][5]).toBe('—');
    expect(sheet.footer).toContain('退费合同 1 份 · 退费合计 300 元。');
  });

  it('非学生下钻行数为 0 时（如这个月没有退费合同）两个按钮都在但置灰', () => {
    render(
      <DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '2026-09 · 退费合同', rows: [], summary: [] }} />,
    );
    expect((screen.getByRole('button', { name: '导出 CSV' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '导出图片' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
