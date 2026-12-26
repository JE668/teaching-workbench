import { cleanup, render, screen, within } from '@testing-library/react';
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
    renderManagers([
      manager({ manager: '李学管', cashflow: 50000, gross: 50000, refund: 0, refundRate: null }),
    ]);

    const summary = screen.getByTestId('manager-drill-summary');
    expect(summary).toHaveTextContent('退费率 —');
    const rows = within(screen.getByRole('dialog')).getAllByRole('row');
    expect(within(rows[1]).getAllByText('—').length).toBeGreaterThan(0);
  });
});

describe('DrillDrawer · 退费趋势按月下钻', () => {
  const ROW = {
    person: '张学管', student: '甲', grade: '初三', contractType: '续费合同', productType: '1 对 1',
    newAmount: 0, renewAmount: 1000, refundAmount: 300, totalAmount: 700,
  };
  const SUMMARY = [
    { label: '退费合同', value: '1 份' },
    { label: '当月合同', value: '2 份' },
    { label: '退费合计', value: '300 元', tone: 'rose' as const },
    { label: '现金流入', value: '1,000 元' },
    { label: '退费率', value: '30.00%' },
  ];

  it('用调用方给的当月汇总条，合同金额小额按元显示', () => {
    render(<DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '2026-12 · 退费合同', subtitle: '当月退过费的合同 · 按退费金额降序', rows: [ROW], summary: SUMMARY }} />);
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
    const cells = within(rows[1]).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(['甲', '张学管', '初三', '1 对 1续费合同', '1,000 元', '300 元', '700 元']);
  });

  it('当月没有退费合同时说清楚是这个月没有，而不是搜索无结果', () => {
    render(<DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '2026-09 · 退费合同', rows: [], summary: SUMMARY }} />);
    expect(screen.getByText('这个月没有退费合同')).toBeInTheDocument();
  });

  it('老的个人业绩下钻仍用默认汇总（合同份数 + 含退费）', () => {
    render(<DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '退费明细', rows: [ROW, { ...ROW, student: '乙', refundAmount: 0, totalAmount: 500 }] }} />);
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
    rateStudent({ studentName: '甲', studentId: 'S001', managerName: '郑淼林', grade: '初二', renewed: true, renewTime: '2026-12-01 09:00:00', sourceRow: 1 }),
    rateStudent({ studentName: '乙', studentId: 'S002', managerName: '林碧桃', grade: '初三', renewed: false, sourceRow: 2 }),
    rateStudent({ studentName: '丙', studentId: 'S003', managerName: '郑淼林', renewed: true, renewTime: '2026-11-20 09:00:00', sourceRow: 3 }),
  ];

  beforeEach(() => { downloadCsvMock.mockReset(); downloadPngMock.mockReset(); });

  function renderStudents(extra: { month?: string | null; subtitle?: string; rows?: RateStudentRow[] } = {}) {
    const payload: DrillPayload = {
      kind: 'students', title: '郑淼林 · 续费名单', subtitle: '学管下钻', rows: STUDENTS, month: '2026-12', ...extra,
    };
    return render(<DrillDrawer payload={payload} onClose={() => {}} />);
  }

  function lastCsv(): { filename: string; headers: string[]; rows: Record<string, string | number | null | undefined>[] } {
    const call = downloadCsvMock.mock.calls[downloadCsvMock.mock.calls.length - 1];
    const columns = call[1] as { label: string; value: (row: StudentRosterRow) => string | number | null | undefined }[];
    const exported = call[2] as StudentRosterRow[];
    return {
      filename: call[0] as string,
      headers: columns.map(column => column.label),
      rows: exported.map(row => Object.fromEntries(columns.map(column => [column.label, column.value(row)]))),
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
    const byName = (name: string) => rows.find(row => row['学生姓名'] === name);
    expect(byName('甲')).toEqual({
      '学管': '郑淼林', '学生姓名': '甲', '学生ID': 'S001', '年级': '初二', '续费状态': '已续费',
      '续费时间': '2026-12-01 09:00:00', '续费日期': '2026-12-01', '星期': '周二', '备注': '',
    });
    // 未续费的也带上，状态与备注都写「未续费」
    expect(byName('乙')).toMatchObject({ '学管': '林碧桃', '续费状态': '未续费', '续费日期': '', '备注': '未续费' });
    // 带月份上下文时，跨月续费的放进「不在本月」，不冒充 12 月某天
    expect(byName('丙')).toMatchObject({ '续费状态': '已续费', '续费时间': '2026-11-20 09:00:00', '续费日期': '', '星期': '', '备注': '不在本月' });
    // 学管按名册人数降序：郑淼林（2 人）在 林碧桃（1 人）前面
    expect(rows.map(row => row['学生姓名']).slice(0, 2)).toEqual(['甲', '丙']);
  });

  it('没有月份上下文时（别的下钻入口不带 month）只解析续费日期，不判本月：跨月日期照填', async () => {
    const user = userEvent.setup();
    renderStudents({ month: undefined });
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    const bing = lastCsv().rows.find(row => row['学生姓名'] === '丙');
    expect(bing).toMatchObject({ '续费日期': '2026-11-20', '星期': '周五', '备注': '' });
    // 按钮仍在别的类型下钻里不出现
    cleanup();
    render(<DrillDrawer onClose={() => {}} payload={{ kind: 'perf', title: '退费明细', rows: [] }} />);
    expect(screen.queryByRole('button', { name: '导出 CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: '导出图片' })).toBeNull();
  });

  it('导出跟着搜索框走：搜到的才导，文件名不变，备注说明搜了什么', async () => {
    const user = userEvent.setup();
    renderStudents();
    await user.type(screen.getByPlaceholderText('搜学生 / 学生ID'), '丙');
    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    expect(lastCsv().rows.map(row => row['学生姓名'])).toEqual(['丙']);
    await user.clear(screen.getByPlaceholderText('搜学生 / 学生ID'));
    await user.type(screen.getByPlaceholderText('搜学生 / 学生ID'), '乙');
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('学生名单-郑淼林 · 续费名单.png');
    expect(sheet.subtitle).toContain('学管下钻 · 搜「乙」');
    expect(sheet.sections.map(section => section.heading)).toEqual(['林碧桃']);
    expect(sheet.sections[0].rows.map(cells => cells[0])).toEqual(['乙']);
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
    expect(sheet.sections.map(section => section.heading)).toEqual(['郑淼林', '林碧桃']);
    expect(sheet.sections[0].subheading).toBe('2 人 · 有备注 1');
    expect(sheet.sections[1].subheading).toBe('1 人 · 未续费 1');
    const zheng = sheet.sections[0].rows;
    expect(zheng.map(cells => cells[0])).toEqual(['甲', '丙']);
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
