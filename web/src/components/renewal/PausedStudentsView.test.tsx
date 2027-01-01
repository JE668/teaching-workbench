import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PausedStudentsView, { PAUSED_COLUMNS } from './PausedStudentsView';
import type { PausedStudents, PausedUnitRow } from '../../lib/renewal';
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

function unit(overrides: Partial<PausedUnitRow> & { key: string; studentName: string }): PausedUnitRow {
  return {
    studentId: 'STU' + overrides.key,
    grade: null,
    manager: null,
    managerNo: null,
    subject: '数学',
    group: '数学组',
    productType: '一对一',
    remainingHours: 0,
    studentRemainingHours: 0,
    studentStatus: '停课',
    pausedSource: 'subject',
    stopStartDate: null,
    pausedDays: null,
    lastChargedDate: null,
    idleDays: null,
    lastPlanWeekStart: null,
    lastPlanHours: null,
    tier: 'unknown',
    conflict: false,
    ...overrides,
  };
}

const DATA: PausedStudents = {
  rows: [
    unit({
      key: 'a',
      studentName: '韩老师',
      grade: '高二',
      manager: '学管甲',
      managerNo: 'X95089',
      subject: '语文',
      group: '文科组',
      remainingHours: 259.6,
      studentRemainingHours: 259.6,
      stopStartDate: '2026-08-17',
      pausedDays: 123,
      tier: 'high',
    }),
    unit({
      key: 'b',
      studentName: '李梓霖',
      grade: '初三',
      manager: '学管乙',
      managerNo: 'X49763',
      subject: '数学',
      remainingHours: 77,
      studentRemainingHours: 120.5,
      stopStartDate: '2026-09-08',
      pausedDays: 101,
      lastChargedDate: '2026-12-13',
      idleDays: 5,
      lastPlanWeekStart: '2026-12-07',
      lastPlanHours: 2,
      tier: 'high',
      conflict: true,
    }),
    unit({
      key: 'c',
      studentName: '吴沐雨',
      subject: '（整生停课）',
      group: '未归类科组',
      remainingHours: 1.82,
      studentRemainingHours: 1.82,
      pausedSource: 'student',
    }),
  ],
  totals: { units: 3, students: 3, hours: 338.4, withStopDate: 2, over30Days: 2, over30Hours: 336.6 },
  meta: {
    snapshotDate: '2026-12-18',
    balanceSnapshot: '2026-12-18',
    stopEvents: 595,
    lastChargedRows: 259,
    registerPausedStudents: 116,
    registerPausedHours: 3425.5,
    note: '有 1 个停课科次查不到停课事件，停课天数留空而不是按快照日期倒推。',
  },
};

function renderView(initialManager?: string) {
  return render(<PausedStudentsView reportId={9} freshness="recent" initialManager={initialManager} />);
}

beforeEach(() => {
  getMock.mockReset();
  downloadCsvMock.mockReset();
  downloadSheetMock.mockReset();
  getMock.mockResolvedValue(DATA);
});

describe('停课复课清单', () => {
  it('按余额快照列出停课科次，标出超 30 天与需先核对', async () => {
    renderView();
    expect(await screen.findByText('韩老师')).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith('/renewal/analytics/paused-students?reportId=9');

    expect(screen.getAllByText('停课科次').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3').length).toBeGreaterThan(0);
    expect(screen.getByText('台账整生停课 116 人')).toBeInTheDocument();
    expect(screen.getByText('台账口径 3425.5h')).toBeInTheDocument();
    expect(screen.getByText('336.6h · 最该先打')).toBeInTheDocument();

    const table = screen.getByRole('table', { name: '停课复课清单' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual([
      '学生',
      '年级',
      '学管',
      '科目',
      '科组',
      '停课开始',
      '停课天数',
      '该科剩余',
      '学生总剩余',
      '最近课消',
      '最近排课',
      '备注',
    ]);
    expect(screen.getByText('123 天')).toBeInTheDocument();
    expect(screen.getAllByText('259.6h').length).toBeGreaterThanOrEqual(2);
    expect(within(table).getByText('整生停课')).toBeInTheDocument();
    expect(screen.getByText('先核对')).toBeInTheDocument();
    expect(screen.getByText('共 3 个停课科次')).toBeInTheDocument();
    expect(screen.getByText(/有 1 个停课科次查不到停课事件/)).toBeInTheDocument();
  });

  it('按学管、只看超 30 天、只看需核对都能筛，也能一次清空', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('韩老师');

    await user.selectOptions(screen.getByLabelText('按学管筛选'), '学管甲');
    expect(screen.getByText('筛出 1 / 共 3 个停课科次')).toBeInTheDocument();
    expect(screen.queryByText('李梓霖')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '只看超 30 天（2）' }));
    expect(screen.getByText('筛出 1 / 共 3 个停课科次')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText('共 3 个停课科次')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '只看超 30 天（2）' }));
    expect(screen.getByText('筛出 2 / 共 3 个停课科次')).toBeInTheDocument();
    expect(screen.queryByText('吴沐雨')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '只看需核对（1）' }));
    expect(screen.getByText('筛出 1 / 共 3 个停课科次')).toBeInTheDocument();
    expect(screen.getByText('李梓霖')).toBeInTheDocument();
  });

  it('按学管结构条点一下就能筛出该学管，导出按当前排序', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('韩老师');

    await user.click(screen.getByRole('button', { name: '筛选 学管乙' }));
    expect(screen.getByText('筛出 1 / 共 3 个停课科次')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /导出 CSV/ }));
    expect(downloadCsvMock).toHaveBeenLastCalledWith('停课复课清单-2026-12-18.csv', PAUSED_COLUMNS, [DATA.rows[1]]);
  });

  it('从学管台账带过来的学管名会先筛好', async () => {
    renderView('学管乙');
    await screen.findByText('李梓霖');
    expect((screen.getByLabelText('按学管筛选') as HTMLSelectElement).value).toBe('学管乙');
    expect(screen.getByText('筛出 1 / 共 3 个停课科次')).toBeInTheDocument();
    expect(screen.queryByText('韩老师')).not.toBeInTheDocument();
  });

  it('导出图片：按学管分块，筛选范围写进文件名', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('韩老师');

    await user.click(screen.getByRole('button', { name: '只看需核对（1）' }));
    await user.click(screen.getByRole('button', { name: '导出复课清单图片' }));

    const [sheet, filename] = downloadSheetMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('停课复课清单-2026-12-18-只看需核对.png');
    expect(sheet.title).toBe('停课复课清单');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['学管乙']);
    // 只看需核对：只有近两周还有课的李梓霖留在图里，与页面同口径
    expect(sheet.sections[0].rows[0][0]).toBe('李梓霖');
    expect(sheet.sections[0].rows[0][8]).toBe('近两周有课');
  });
});
