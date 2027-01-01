import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ManagerLedgerView from './ManagerLedgerView';
import type { ManagerLedger, ManagerLedgerRow, SubjectTurnover } from '../../lib/renewal';
import type { PendingSheet } from '../../lib/pendingSheet';

const { getMock, downloadCsvMock, downloadSheetMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  downloadCsvMock: vi.fn(),
  downloadSheetMock: vi.fn(),
}));
vi.mock('../../api/client', () => ({ api: { get: (...args: unknown[]) => getMock(...args) } }));
vi.mock('../../lib/exportCsv', () => ({ downloadCsv: (...args: unknown[]) => downloadCsvMock(...args) }));
vi.mock('../../lib/exportImage', () => ({
  downloadPendingSheetPng: (...args: unknown[]) => downloadSheetMock(...args),
}));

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
      manager: '学管乙',
      managerNo: 'X49763',
      students: 3,
      hours: 91,
      renewStudents: 2,
      renewed: 1,
      notRenewed: 1,
      renewRate: 50,
      depositUnpaid: 250,
      depositCoupons: 1,
      perf: 1200,
      todos: 4,
      picked: 2,
      notRenewedStudents: ['张三·初二'],
      pausedStudents: 2,
      pausedHours: 26.5,
      pausedStudentList: ['王五·初三 20.0h', '赵六·高一 6.5h'],
      consumeHours: 42,
      consumeStudents: 2,
      turnoverRate: 46.2,
      refund: 6200,
      refundContracts: 14,
    }),
    row({
      manager: '沈老师',
      managerNo: 'X138492',
      students: 1,
      hours: 8,
      renewStudents: 1,
      renewed: 1,
      renewRate: 100,
      refund: 0,
    }),
  ],
  totals: {
    students: 4,
    hours: 99,
    renewStudents: 3,
    renewed: 2,
    notRenewed: 1,
    renewRate: 66.67,
    depositUnpaid: 250,
    depositCoupons: 1,
    perf: 1200,
    todos: 4,
    picked: 2,
    pausedStudents: 2,
    pausedHours: 26.5,
    consumeHours: 42,
    consumeStudents: 2,
    turnoverRate: 46.2,
    refund: 6200,
    refundContracts: 14,
  },
  meta: {
    snapshotDate: '2026-12-18',
    couponCount: 2,
    couponAmount: 500,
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
      students: 3,
      remainingHours: 100,
      pausedHours: 12.5,
      consumeHours: 30,
      consumeStudents: 2,
      turnoverRate: 30,
    },
  ],
  totals: {
    students: 3,
    remainingHours: 100,
    pausedHours: 12.5,
    consumeHours: 30,
    consumeStudents: 2,
    turnoverRate: 30,
  },
  meta: { snapshotDate: '2026-12-18', consumeMonth: '2026-12', note: '' },
};

/** 台账与科目周转是两个接口：按 URL 分流，否则科目周转卡会拿到台账对象 */
function renderView(ledger: ManagerLedger = LEDGER) {
  getMock.mockImplementation((url: string) => Promise.resolve(url.includes('subject-turnover') ? TURNOVER : ledger));
  return render(<ManagerLedgerView reportId={9} freshness="recent" />);
}

beforeEach(() => {
  getMock.mockReset();
  downloadCsvMock.mockReset();
  downloadSheetMock.mockReset();
});

describe('学管综合管理台账', () => {
  it('一位学管一行：KPI、合计行、空业绩显示破折号，点学管展开未续名单', async () => {
    const user = userEvent.setup();
    renderView();
    expect(await screen.findByText('学管乙')).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith(
      '/renewal/analytics/manager-ledger?reportId=9&department=' + encodeURIComponent('学习管理部'),
    );

    // 99.0h / ¥1,200 同时出现在 KPI 卡、学管行与合计行，属于同一口径的重复呈现
    expect(screen.getAllByText('99.0h')).toHaveLength(2);
    expect(screen.getAllByText('¥1,200').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('¥250')).toHaveLength(3);
    expect(screen.getAllByText('66.67%')).toHaveLength(2);
    expect(screen.getByText('2 / 3 人已续')).toBeInTheDocument();

    // 表头与行单元格必须一一对齐：曾经多出一列「在册学生」把后面所有数字顶错位
    const header = within(screen.getAllByRole('row')[0])
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent?.replace(/[↓↑]/g, ''));
    expect(header).toEqual([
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
    ]);

    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getAllByRole('cell')).toHaveLength(11);
    expect(within(rows[1]).getByText('学管乙')).toBeInTheDocument();
    expect(within(rows[2]).getByText('沈老师')).toBeInTheDocument();
    expect(within(rows[2]).getAllByText('—').length).toBeGreaterThan(0);
    expect(within(rows[3]).getByText('合计')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '展开 学管乙 的未续学生' }));
    expect(screen.getByText('张三·初二')).toBeInTheDocument();
    expect(screen.getByText(/未续学生 1 人/)).toBeInTheDocument();
  });

  it('可按课时升降序、搜学管、只看有未续，也能导出当前名单', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('学管乙');

    await user.click(screen.getByRole('button', { name: '按剩余课时排序' }));
    const ascending = screen.getAllByRole('row');
    expect(within(ascending[1]).getByText('沈老师')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '按剩余课时排序' }));
    expect(within(screen.getAllByRole('row')[1]).getByText('学管乙')).toBeInTheDocument();

    await user.type(screen.getByLabelText('搜索学管'), '沈');
    expect(screen.getByText('筛出 1 / 共 2 位学管')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.queryByText(/筛出 \d+ \/ 共 2 位学管/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '只看有未续' }));
    expect(screen.getByText('筛出 1 / 共 2 位学管')).toBeInTheDocument();
    expect(screen.queryByText('沈老师')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    expect(downloadCsvMock).toHaveBeenCalledTimes(1);
    const [filename, columns, rows] = downloadCsvMock.mock.calls[0] as [string, unknown[], ManagerLedgerRow[]];
    expect(filename).toBe('学管台账-2026-12-18.csv');
    expect(columns).toHaveLength(20);
    const flowColumns = (columns as { label: string }[]).slice(15).map((column) => column.label);
    expect(flowColumns).toEqual(['停课学生', '停课课时', '本月课消', '课消学生', '周转率(%)']);
    expect(rows).toHaveLength(1);
    expect(rows[0].manager).toBe('学管乙');
  });

  it('停课课时与周转率按学管呈现，能只看有停课，也能展开看停课名单', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('学管乙');

    // 停课 26.5h 同时出现在 KPI 卡、学管行与合计行
    expect(screen.getAllByText('26.5h')).toHaveLength(3);
    expect(screen.getAllByText('42.0h').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('46.2%').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('2 人停课 · 占剩余 26.8%')).toBeInTheDocument();
    expect(screen.getByText('2026-12 · 2 人有课消')).toBeInTheDocument();
    // 「2 人」在学管行与合计行各一次
    expect(screen.getAllByText('2 人')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: '只看有停课' }));
    expect(screen.getByText('筛出 1 / 共 2 位学管')).toBeInTheDocument();
    expect(screen.queryByText('沈老师')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText('沈老师')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '展开 学管乙 的未续学生' }));
    expect(screen.getByText(/停课学生 2 人 · 压着 26.5h/)).toBeInTheDocument();
    expect(screen.getByText('王五·初三 20.0h')).toBeInTheDocument();
    expect(screen.getByText('赵六·高一 6.5h')).toBeInTheDocument();
  });

  it('展开停课名单能直接跳到这位学管的复课清单', async () => {
    const user = userEvent.setup();
    const onOpenPaused = vi.fn();
    getMock.mockResolvedValue(LEDGER);
    render(<ManagerLedgerView reportId={9} freshness="recent" onOpenPaused={onOpenPaused} />);
    await screen.findByText('学管乙');
    await user.click(screen.getByRole('button', { name: '展开 学管乙 的未续学生' }));
    await user.click(screen.getByRole('button', { name: '看复课清单 →' }));
    expect(onOpenPaused).toHaveBeenCalledWith('学管乙');
  });

  it('本月退费：有退费的学管标红带单数，没退过的写 0，能按退费排序', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('学管乙');

    // KPI 卡只有金额；学管行与合计行带单数，说明不是简单求和而是带合同数
    expect(screen.getAllByText('¥6,200').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('¥6,200（14 单）')).toHaveLength(2);
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('¥6,200（14 单）')).toHaveClass('text-red-600');
    expect(within(rows[2]).getAllByText('0').length).toBeGreaterThan(0);
    expect(screen.getByText('2026-12 · 14 单退费合同')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '按本月退费排序' }));
    expect(within(screen.getAllByRole('row')[1]).getByText('学管乙')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '按本月退费排序' }));
    expect(within(screen.getAllByRole('row')[1]).getByText('沈老师')).toBeInTheDocument();
  });

  it('没有业绩表时总额显示破折号并说明口径，本月退费也留空而不是填 0', async () => {
    renderView({
      ...LEDGER,
      totals: { ...LEDGER.totals, perf: null, refund: null, refundContracts: 0 },
      meta: {
        ...LEDGER.meta,
        perfSource: 'none',
        refundMonth: null,
        notes: ['这个批次没有业绩表，续费业绩留空而不是填 0'],
      },
    });
    await screen.findByText('学管乙');
    expect(screen.getAllByText('这个批次没有业绩表').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('无业绩表').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/留空而不是填 0/)).toBeInTheDocument();
    expect(screen.getByText('整批没有退费合同')).toBeInTheDocument();
  });

  it('导出图片：台账 + 合计 + 科目周转画进同一张，筛选范围进文件名', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('学管乙');

    await user.click(screen.getByRole('button', { name: '只看有未续' }));
    await user.click(screen.getByRole('button', { name: '导出台账图片' }));

    await waitFor(() => expect(downloadSheetMock).toHaveBeenCalledTimes(1));
    const [sheet, filename] = downloadSheetMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('学管台账-2026-12-18-只看有未续.png');
    expect(sheet.title).toBe('学管综合管理台账');
    expect(sheet.subtitle).toContain('只看有未续');
    expect(sheet.sections.map((section) => section.heading)).toEqual([
      '学管台账',
      '合计',
      '科目周转：课时压在哪个科目里',
    ]);
    // 只看有未续：沈老师没有未续学生，被筛掉，图片与页面同口径
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['学管乙']);
    expect(sheet.sections[2].rows[0][0]).toBe('数学');
  });
});
