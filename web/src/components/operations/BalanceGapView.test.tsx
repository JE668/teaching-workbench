import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BalanceGapView, { BALANCE_GAP_CSV_COLUMNS } from './BalanceGapView';
import { downloadCsv } from '../../lib/exportCsv';
import { fetchBalanceGapBoard, type BalanceGapBoard } from '../../lib/operations';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});
vi.mock('../../lib/operations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/operations')>();
  return { ...actual, fetchBalanceGapBoard: vi.fn() };
});

const BOARD: BalanceGapBoard = {
  status: 'ready',
  reportId: 210,
  month: '2026-12',
  snapshotAt: '2026-12-18',
  today: '2026-12-19',
  thisWeek: { weekStart: '2026-12-14', weekEnd: '2026-12-20' },
  nextWeek: { weekStart: '2026-12-21', weekEnd: '2026-12-27' },
  coverage: {
    thisWeek: {
      weekStart: '2026-12-14',
      weekEnd: '2026-12-20',
      rows: 240,
      activeRows: 190,
      ready: true,
      fetchedAt: '2026-12-18T10:54:48+08:00',
    },
    nextWeek: {
      weekStart: '2026-12-21',
      weekEnd: '2026-12-27',
      rows: 245,
      activeRows: 195,
      ready: true,
      fetchedAt: '2026-12-18T10:54:48+08:00',
    },
  },
  missingWeeks: [],
  totals: {
    studentsWithPositiveBalance: 4,
    positiveSubjects: 6,
    inClassBalanceStudents: 2,
    stoppedBalanceStudents: 1,
    pendingBalanceStudents: 1,
    inClassMissingStudents: 2,
    inClassCompleteMissingStudents: 1,
    inClassMissingSubjects: 3,
    inClassMissingHours: 16,
    inClassCompleteMissingHours: 10,
    stoppedMissingStudents: 1,
    stoppedMissingSubjects: 1,
    stoppedMissingHours: 6,
    pendingMissingStudents: 1,
    pendingMissingSubjects: 1,
    pendingMissingHours: 5,
  },
  managers: [
    {
      managerKey: 'no:X1',
      managerNo: 'X1',
      managerName: '林学管',
      inClassBalanceStudents: 2,
      inClassMissingStudents: 2,
      inClassCompleteMissingStudents: 1,
      inClassMissingSubjects: 3,
      inClassMissingHours: 16,
      inClassCompleteMissingHours: 10,
      stoppedMissingStudents: 0,
      stoppedMissingSubjects: 0,
      stoppedMissingHours: 0,
      pendingMissingStudents: 0,
      pendingMissingSubjects: 0,
      pendingMissingHours: 0,
    },
    {
      managerKey: 'no:X2',
      managerNo: 'X2',
      managerName: '周学管',
      inClassBalanceStudents: 0,
      inClassMissingStudents: 0,
      inClassCompleteMissingStudents: 0,
      inClassMissingSubjects: 0,
      inClassMissingHours: 0,
      inClassCompleteMissingHours: 0,
      stoppedMissingStudents: 1,
      stoppedMissingSubjects: 1,
      stoppedMissingHours: 6,
      pendingMissingStudents: 1,
      pendingMissingSubjects: 1,
      pendingMissingHours: 5,
    },
  ],
  students: [
    {
      key: 'S1',
      studentId: 'STU001',
      studentName: '张三',
      grade: '初二',
      managerKey: 'no:X1',
      managerNo: 'X1',
      managerName: '林学管',
      status: '在读',
      restHours: 12,
      unallocatedHours: 1,
      consumeHours: 4,
      positiveSubjectCount: 2,
      missingSubjects: [
        { subject: '数学', remainingHours: 8, statuses: ['在读'], productTypes: ['1对1'] },
        { subject: '英语', remainingHours: 2, statuses: ['在读'], productTypes: ['1对1'] },
      ],
      missingSubjectCount: 2,
      missingHours: 10,
      completeMissing: true,
      thisWeekPlanHours: 0,
      nextWeekPlanHours: 0,
    },
    {
      key: 'S2',
      studentId: 'STU002',
      studentName: '李四',
      grade: '初三',
      managerKey: 'no:X1',
      managerNo: 'X1',
      managerName: '林学管',
      status: '在读',
      restHours: 9,
      unallocatedHours: 0,
      consumeHours: 2,
      positiveSubjectCount: 2,
      missingSubjects: [{ subject: '数学', remainingHours: 6, statuses: ['在读'], productTypes: ['1对1'] }],
      missingSubjectCount: 1,
      missingHours: 6,
      completeMissing: false,
      thisWeekPlanHours: 2,
      nextWeekPlanHours: 2,
    },
    {
      key: 'S3',
      studentId: 'STU003',
      studentName: '王五',
      grade: '初一',
      managerKey: 'no:X2',
      managerNo: 'X2',
      managerName: '周学管',
      status: '停课',
      restHours: 6,
      unallocatedHours: 0,
      consumeHours: 0,
      positiveSubjectCount: 1,
      missingSubjects: [{ subject: '数学', remainingHours: 6, statuses: ['停课'], productTypes: ['1对1'] }],
      missingSubjectCount: 1,
      missingHours: 6,
      completeMissing: true,
      thisWeekPlanHours: 0,
      nextWeekPlanHours: 0,
    },
    {
      key: 'S4',
      studentId: 'STU004',
      studentName: '赵六',
      grade: '初三',
      managerKey: 'no:X2',
      managerNo: 'X2',
      managerName: '周学管',
      status: '待开课',
      restHours: 5,
      unallocatedHours: 0,
      consumeHours: 0,
      positiveSubjectCount: 1,
      missingSubjects: [{ subject: '英语', remainingHours: 5, statuses: ['待开课'], productTypes: ['1对1'] }],
      missingSubjectCount: 1,
      missingHours: 5,
      completeMissing: true,
      thisWeekPlanHours: 0,
      nextWeekPlanHours: 0,
    },
  ],
  note: '余额来自本地学管台账，本周与下周按同一批次排课快照；多科合并排课行拆科目匹配，计划小时只计一次。',
};

describe('BalanceGapView 余额排课缺口', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
    vi.mocked(fetchBalanceGapBoard).mockReset();
    vi.mocked(fetchBalanceGapBoard).mockResolvedValue(BOARD);
  });

  it('先展示两周排课覆盖、四个互斥 KPI、学管汇总与在读未排明细', async () => {
    render(<BalanceGapView />);
    expect(screen.getByRole('status').textContent).toContain('正在核对余额与两周排课');
    expect(await screen.findByRole('heading', { name: '余额排课缺口' })).toBeTruthy();
    const context = screen.getByTestId('balance-gap-context');
    expect(context.textContent).toContain('统计月份 2026-12 · 余额快照 2026-12-18 · 批次 #210');
    expect(screen.getByText(/本周 12-14 ~ 12-20 · 240 行/)).toBeTruthy();
    expect(screen.getByText(/下周 12-21 ~ 12-27 · 245 行/)).toBeTruthy();
    const kpis = screen.getByTestId('balance-gap-kpis');
    const inClass = within(kpis).getByRole('button', { name: /在读未排/ });
    expect(inClass.textContent).toContain('2 人');
    expect(inClass.textContent).toContain('3 科次 · 16.0h · 在读有余额 2 人');
    expect(within(kpis).getByRole('button', { name: /全部未排/ }).textContent).toContain('1 人');
    expect(within(kpis).getByRole('button', { name: /停课有余额/ }).textContent).toContain('1 人');
    expect(within(kpis).getByRole('button', { name: /待开课有余额/ }).textContent).toContain('1 人');
    const managers = screen.getByRole('table', { name: '学管余额排课汇总' });
    const managerRow = within(managers)
      .getByRole('button', { name: /^按学管筛选 林学管/ })
      .closest('tr')!;
    expect(managerRow.textContent).toContain('2 人 · 3 科');
    expect(managerRow.textContent).toContain('16.0h');
    expect(managerRow.textContent).toContain('1 人');
    const totalRow = within(managers).getByText('合计').closest('tr')!;
    expect(totalRow.textContent).toContain('2 人 · 3 科');
    expect(totalRow.textContent).toContain('16.0h');
    expect(totalRow.textContent!.match(/1 人 \/ 1 科/g)).toHaveLength(2);
    const detail = screen.getByRole('table', { name: '余额排课缺口明细' });
    const zhang = within(detail).getByText('张三').closest('tr')!;
    expect(zhang.textContent).toContain('STU001');
    expect(zhang.textContent).toContain('全部未排');
    expect(zhang.textContent).toContain('12.0h');
    expect(zhang.textContent).toContain('未分配 1.0h');
    expect(zhang.textContent).toContain('数学8.0h');
    expect(zhang.textContent).toContain('英语2.0h');
    expect(zhang.textContent).toContain('10.0h');
    expect(within(detail).getByText('李四')).toBeTruthy();
    expect(within(detail).queryByText('王五')).toBeNull();
    expect(screen.getByText(/多科合并排课行拆科目匹配/)).toBeTruthy();
  });

  it('切名单、点学管、选科目与搜索可叠加，导出当前筛选结果', async () => {
    const user = userEvent.setup();
    render(<BalanceGapView />);
    const detail = await screen.findByRole('table', { name: '余额排课缺口明细' });
    await user.click(within(screen.getByTestId('balance-gap-kpis')).getByRole('button', { name: /全部未排/ }));
    expect(screen.getByTestId('balance-gap-filter-summary').textContent).toContain('筛出 1 / 共 1 名学生');
    expect(within(detail).getByText('张三')).toBeTruthy();
    expect(within(detail).queryByText('李四')).toBeNull();
    expect(screen.getByTestId('gap-tab-complete').getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByTestId('gap-tab-stopped'));
    expect(screen.getByTestId('balance-gap-filter-summary').textContent).toContain('筛出 1 / 共 1 名学生');
    expect(within(detail).getByText('王五')).toBeTruthy();
    await user.click(screen.getByTestId('gap-tab-inClass'));
    const managers = screen.getByRole('table', { name: '学管余额排课汇总' });
    const managerButton = within(managers).getByRole('button', { name: /^按学管筛选 林学管/ });
    await user.click(managerButton);
    expect(managerButton.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('balance-gap-filter-summary').textContent).toContain(
      '筛出 2 / 共 2 名学生 · 当前学管 林学管',
    );
    await user.click(screen.getByTestId('gap-tab-stopped'));
    expect(screen.getByTestId('balance-gap-filter-summary').textContent).toContain(
      '筛出 0 / 共 1 名学生 · 当前学管 林学管',
    );
    expect(screen.queryByRole('table', { name: '余额排课缺口明细' })).toBeNull();
    await user.click(screen.getAllByRole('button', { name: '清空筛选' })[0]);
    expect(within(screen.getByRole('table', { name: '余额排课缺口明细' })).getByText('王五')).toBeTruthy();
    await user.click(screen.getByTestId('gap-tab-inClass'));
    await user.selectOptions(screen.getByRole('combobox', { name: '按未排科目筛选' }), '英语');
    expect(screen.getByTestId('balance-gap-filter-summary').textContent).toContain('筛出 1 / 共 2 名学生 · 科目 英语');
    expect(within(screen.getByRole('table', { name: '余额排课缺口明细' })).getByText('张三')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '导出当前名单（1）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('余额排课缺口-2026-12-在读未排-筛选结果', BALANCE_GAP_CSV_COLUMNS, [
      BOARD.students[0],
    ]);
    expect(BALANCE_GAP_CSV_COLUMNS.find((column) => column.label === '两周均未排科目')!.value(BOARD.students[0])).toBe(
      '数学 8.0h；英语 2.0h',
    );
    expect(BALANCE_GAP_CSV_COLUMNS.find((column) => column.label === '是否全部未排')!.value(BOARD.students[1])).toBe(
      '否',
    );
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    await user.type(screen.getByRole('searchbox', { name: '搜索余额排课学生' }), '李四');
    expect(screen.getByTestId('balance-gap-filter-summary').textContent).toContain('筛出 1 / 共 2 名学生');
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    await user.click(screen.getByRole('button', { name: '导出当前名单（2）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('余额排课缺口-2026-12-在读未排', BALANCE_GAP_CSV_COLUMNS, [
      BOARD.students[0],
      BOARD.students[1],
    ]);
  });

  it('排课快照缺周时只说等待，不把缺快照当成未排课', async () => {
    vi.mocked(fetchBalanceGapBoard).mockResolvedValue({
      ...BOARD,
      status: 'waiting',
      missingWeeks: ['2026-12-28', '2027-01-04'],
      students: [],
      managers: [],
      coverage: { ...BOARD.coverage, thisWeek: { ...BOARD.coverage.thisWeek, ready: false, rows: 0, fetchedAt: null } },
    });
    render(<BalanceGapView />);
    const waiting = await screen.findByTestId('balance-gap-waiting');
    expect(waiting.textContent).toContain('还差排课快照，暂不下缺口结论');
    expect(waiting.textContent).toContain('缺少的排课周：2026-12-28、2027-01-04');
    expect(waiting.textContent).toContain('不会把「没有排课快照」当成「两周未排课」');
    expect(waiting.textContent).toContain('批次 #210');
    expect(screen.queryByTestId('balance-gap-kpis')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: /导出当前名单/ })).toBeNull();
  });

  it('无批次给出下一步，读取失败可重试，刷新会重新取数', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchBalanceGapBoard).mockRejectedValueOnce(new Error('数据库暂不可用'));
    render(<BalanceGapView />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('数据库暂不可用')).toBeTruthy();
    vi.mocked(fetchBalanceGapBoard).mockResolvedValueOnce(null);
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('还没有可核对的余额排课数据')).toBeTruthy();
    expect(screen.getByText(/先导入同一批次的在册余额与预排课程快照/)).toBeTruthy();
    vi.mocked(fetchBalanceGapBoard).mockResolvedValueOnce(BOARD);
    await user.click(screen.getByRole('button', { name: '刷新' }));
    expect(await screen.findByTestId('balance-gap-kpis')).toBeTruthy();
    await waitFor(() => expect(fetchBalanceGapBoard).toHaveBeenCalledTimes(3));
  });
});
