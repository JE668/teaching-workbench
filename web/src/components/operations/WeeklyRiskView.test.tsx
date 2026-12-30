import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WeeklyRiskView, {
  WEEKLY_LOW_ACTUAL_COLUMNS,
  WEEKLY_LOW_AVG_COLUMNS,
  WEEKLY_UNLISTED_COLUMNS,
  WEEKLY_UNPLANNED_COLUMNS,
} from './WeeklyRiskView';
import { downloadCsv } from '../../lib/exportCsv';
import { fetchWeeklyRisk, type WeeklyRiskBoard } from '../../lib/weeklyRisk';
import { downloadPendingSheetPng } from '../../lib/exportImage';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});
vi.mock('../../lib/exportImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportImage')>();
  return { ...actual, downloadPendingSheetPng: vi.fn() };
});
vi.mock('../../lib/weeklyRisk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/weeklyRisk')>();
  return { ...actual, fetchWeeklyRisk: vi.fn() };
});

const BOARD: WeeklyRiskBoard = {
  status: 'ready',
  reason: null,
  anchor: '2026-12-19',
  beforeWeek: {
    weekId: 2026121,
    weekName: '2026-12 第1周',
    weekStart: '2026-11-30',
    weekEnd: '2026-12-06',
    studentRows: 2,
    subjectRows: 4,
    fetchedAt: '2026-12-19T03:00:00.000Z',
  },
  week: {
    weekId: 2026122,
    weekName: '2026-12 第2周',
    weekStart: '2026-12-07',
    weekEnd: '2026-12-13',
    studentRows: 3,
    subjectRows: 5,
    fetchedAt: '2026-12-19T04:23:36.000Z',
    subjectAvgCount: 1.69,
  },
  thisWeek: { start: '2026-12-14', end: '2026-12-20' },
  nextWeek: { start: '2026-12-21', end: '2026-12-27' },
  denominatorStudents: 4,
  plannedStudents: 4,
  scheduledStudents: 3,
  riskStudents: [],
  byManager: [],
  planSnapshotAt: '2026-12-18T10:54:48.000Z',
  note: '按学生 ID + 规范化科目取科次。',
  subjectPlan: {
    thisWeek: { start: '2026-12-14', end: '2026-12-20' },
    nextWeek: { start: '2026-12-21', end: '2026-12-27' },
    unplanned: {
      pairCount: 3,
      studentCount: 3,
      denominatorPairs: 5,
      denominatorStudents: 4,
      rows: [
        {
          key: 'S1\u0001数学',
          studentId: 'STU001',
          studentName: '张三',
          grade: '初二',
          manager: '林家琪',
          managerNo: 'X95089',
          statusFlag: '在读',
          productTypes: ['1对1'],
          subject: '数学',
          group: '数学组',
          teachers: ['张老师'],
          remainingHours: 6.5,
          studentRemainingHours: 20,
          studentRemainingSource: 'register',
          unallocatedHours: 2,
          pendingContractHours: 1.5,
          hasUnallocatedContract: true,
        },
        {
          key: 'S2\u0001英语',
          studentId: 'STU002',
          studentName: '李四',
          grade: '初三',
          manager: '郑淼林',
          managerNo: 'X49763',
          statusFlag: '结课',
          productTypes: ['1对1'],
          subject: '英语',
          group: '文科组',
          teachers: ['王老师'],
          remainingHours: 0,
          studentRemainingHours: 8,
          studentRemainingSource: 'subject-sum',
          unallocatedHours: null,
          pendingContractHours: null,
          hasUnallocatedContract: false,
        },
        {
          key: 'S3\u0001物理',
          studentId: 'STU003',
          studentName: '王五',
          grade: '初一',
          manager: '林家琪',
          managerNo: 'X95089',
          statusFlag: '在读',
          productTypes: ['1对1'],
          subject: '物理',
          group: '理综组',
          teachers: [],
          remainingHours: null,
          studentRemainingHours: null,
          studentRemainingSource: 'none',
          unallocatedHours: null,
          pendingContractHours: null,
          hasUnallocatedContract: false,
        },
      ],
    },
    unlisted: {
      pairCount: 3,
      scheduledPairs: 5,
      rows: [
        {
          key: 'S3\u0001数学',
          studentId: 'STU003',
          studentName: '王五',
          grade: '初一',
          manager: '林家琪',
          subject: '数学',
          group: '数学组',
          teachers: ['张老师'],
          productTypes: ['1对1'],
          courseNum: 1,
          planHours: 2,
          reason: 'student',
        },
        {
          key: 'S1\u0001物理',
          studentId: 'STU001',
          studentName: '张三',
          grade: '初二',
          manager: '林家琪',
          subject: '物理',
          group: '理综组',
          teachers: ['李老师'],
          productTypes: ['1对1', '1对多'],
          courseNum: 2,
          planHours: 3.5,
          reason: 'subject',
        },
        {
          key: 'S2\u0001数学',
          studentId: 'STU002',
          studentName: '李四',
          grade: '初三',
          manager: '郑淼林',
          subject: '数学',
          group: '数学组',
          teachers: [],
          productTypes: ['1对1'],
          courseNum: 1,
          planHours: 2,
          reason: 'subject',
        },
      ],
    },
    healthy: {
      status: 'ready',
      reason: null,
      threshold: 2,
      previousWeek: null,
      lastWeek: null,
      rows: [
        {
          key: 'S2\u0001英语',
          studentId: 'STU002',
          studentName: '李四',
          grade: '初三',
          manager: '郑淼林',
          managerNo: 'X49763',
          statusFlag: '在读',
          productTypes: ['1对1'],
          subject: '英语',
          group: '文科组',
          teachers: ['王老师'],
          beforeWeekHours: 3,
          lastWeekHours: 4,
          twoWeekAvg: 3.5,
          remainingHours: 8,
        },
        {
          key: 'S3\u0001数学',
          studentId: 'STU003',
          studentName: '王五',
          grade: '初一',
          manager: '林家琪',
          managerNo: 'X95089',
          statusFlag: '在读',
          productTypes: ['1对1'],
          subject: '数学',
          group: '数学组',
          teachers: ['张老师'],
          beforeWeekHours: 2,
          lastWeekHours: 2,
          twoWeekAvg: 2,
          remainingHours: 12,
        },
      ],
    },
    lowAverage: {
      status: 'ready',
      reason: null,
      threshold: 2,
      previousWeek: null,
      lastWeek: null,
      snapshots: [],
      zeroBothWeeks: 1,
      rows: [
        {
          key: 'S3\u0001化学',
          studentId: 'STU003',
          studentName: '王五',
          grade: '初一',
          manager: '林家琪',
          managerNo: 'X95089',
          statusFlag: '在读',
          productTypes: ['1对1'],
          subject: '化学',
          group: '理综组',
          teachers: ['赵老师'],
          beforeWeekHours: 0,
          lastWeekHours: 0.5,
          twoWeekAvg: 0.25,
          remainingHours: 0,
        },
        {
          key: 'S1\u0001数学',
          studentId: 'STU001',
          studentName: '张三',
          grade: '初二',
          manager: '林家琪',
          managerNo: 'X95089',
          statusFlag: '在读',
          productTypes: ['1对1'],
          subject: '数学',
          group: '数学组',
          teachers: ['张老师'],
          beforeWeekHours: 1.5,
          lastWeekHours: 1,
          twoWeekAvg: 1.25,
          remainingHours: 6.5,
        },
      ],
    },
  },
};

describe('WeeklyRiskView 单科周均调控', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
    vi.mocked(fetchWeeklyRisk).mockReset();
    vi.mocked(fetchWeeklyRisk).mockResolvedValue(BOARD);
  });

  it('默认展示 A 两周都未排：分母、三类计数、剩余课时来源与未分配合同', async () => {
    render(<WeeklyRiskView />);
    expect(screen.getByRole('status').textContent).toContain('正在读取');
    expect(await screen.findByRole('heading', { name: '单科周均调控' })).toBeTruthy();
    expect(screen.getByText(/2026-12 第2周（2026-12-07 ~ 2026-12-13）/)).toBeTruthy();
    expect(screen.getByText(/本周 2026-12-14 ~ 2026-12-20 · 下周 2026-12-21 ~ 2026-12-27/)).toBeTruthy();
    expect(screen.getByText(/周均明细快照 2026-12-19 12:23 · 排课快照 2026-12-18 18:54/)).toBeTruthy();
    expect(screen.getByText('上周单科周均分母')).toBeTruthy();
    expect(screen.getByText('5 个科次')).toBeTruthy();
    expect(screen.getAllByText('3 个科次').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('tab', { name: 'A · 两周都未排（3）' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'B · 本周新排未在上周分母（3）' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'C · 连续两周低周均（2）' })).toBeTruthy();
    expect(screen.getByText(/两周排课计划小时都 < 2h（非财务确认课消）/)).toBeTruthy();
    const table = screen.getByRole('table', { name: 'A · 本周与下周均未排科次名单' });
    const row1 = within(table).getByText('张三').closest('tr')!;
    expect(within(row1).getByText('STU001')).toBeTruthy();
    expect(within(row1).getByText('6.5h')).toBeTruthy();
    expect(within(row1).getByText('20h')).toBeTruthy();
    expect(within(row1).getByText('在册余额')).toBeTruthy();
    expect(within(row1).getByText('未分配 2h')).toBeTruthy();
    expect(within(row1).getByText('待开课 1.5h')).toBeTruthy();
    expect(within(row1).getByText(/先核对未分配\/待开课合同/)).toBeTruthy();
    const row2 = within(table).getByText('李四').closest('tr')!;
    expect(within(row2).getByText('结课')).toBeTruthy();
    expect(within(row2).getByText('科目合计')).toBeTruthy();
    expect(within(row2).getByText(/核实结课状态，确认是否仍有剩余课时/)).toBeTruthy();
    const row3 = within(table).getByText('王五').closest('tr')!;
    expect(within(row3).getAllByText('—').length).toBeGreaterThanOrEqual(4);
    expect(within(row3).getByText(/核实是否漏排，或确认结课\/调整排课/)).toBeTruthy();
    expect(screen.getByText(/「有未分配课时合同」= 在册学生总余额/)).toBeTruthy();
  });

  it('A 名单按学管、未分配合同、关键词筛选，可清空并导出当前结果', async () => {
    const user = userEvent.setup();
    render(<WeeklyRiskView />);
    const table = await screen.findByRole('table', { name: 'A · 本周与下周均未排科次名单' });
    const managerChip = screen.getByRole('button', { name: /^林家琪 2 科次$/ });
    await user.click(managerChip);
    expect(screen.getByText(/筛出 2 \/ 共 3 个科次 · 当前学管 2 个科次/)).toBeTruthy();
    expect(within(table).getByText('张三')).toBeTruthy();
    expect(within(table).getByText('王五')).toBeTruthy();
    expect(within(table).queryByText('李四')).toBeNull();
    await user.click(managerChip);
    expect(screen.getByText(/筛出 3 \/ 共 3 个科次/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '只看有未分配课时合同（1）' }));
    expect(screen.getByText(/筛出 1 \/ 共 3 个科次/)).toBeTruthy();
    expect(within(table).getByText('张三')).toBeTruthy();
    expect(within(table).queryByText('王五')).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText(/筛出 3 \/ 共 3 个科次/)).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: '搜索调控名单' }), '物理');
    expect(screen.getByText(/筛出 1 \/ 共 3 个科次/)).toBeTruthy();
    expect(within(table).getByText('王五')).toBeTruthy();
    expect(within(table).queryByText('张三')).toBeNull();
    await user.click(screen.getByRole('button', { name: '导出筛选结果（1 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-A两周未排-2026-12-14-至-2026-12-27',
      WEEKLY_UNPLANNED_COLUMNS,
      [BOARD.subjectPlan.unplanned.rows[2]],
    );
    await user.clear(screen.getByRole('searchbox', { name: '搜索调控名单' }));
    await user.type(screen.getByRole('searchbox', { name: '搜索调控名单' }), '不存在的老师');
    expect(screen.getByText('没有符合当前筛选条件的科次。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '导出筛选结果（0 个科次）' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    await user.click(screen.getByRole('button', { name: '导出当前名单（3 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-A两周未排-2026-12-14-至-2026-12-27',
      WEEKLY_UNPLANNED_COLUMNS,
      [BOARD.subjectPlan.unplanned.rows[2], BOARD.subjectPlan.unplanned.rows[0], BOARD.subjectPlan.unplanned.rows[1]],
    );
    expect(WEEKLY_UNPLANNED_COLUMNS.map((column) => column.label)).toContain('未分配小时');
    expect(
      WEEKLY_UNPLANNED_COLUMNS.find((column) => column.label === '学生总余额来源')!.value(
        BOARD.subjectPlan.unplanned.rows[1],
      ),
    ).toBe('科目余额合计');
  });

  it('B 名单展示新排科次与差异原因，按新增科目筛选并分原因导出', async () => {
    const user = userEvent.setup();
    render(<WeeklyRiskView />);
    await user.click(await screen.findByRole('tab', { name: 'B · 本周新排未在上周分母（3）' }));
    const table = screen.getByRole('table', { name: 'B · 本周已排但不在上周周均名单的科次' });
    const row1 = within(table).getByText('王五').closest('tr')!;
    expect(within(row1).getByText('上周无该生')).toBeTruthy();
    expect(within(row1).getByText('2h')).toBeTruthy();
    expect(within(row1).getByText('1 次')).toBeTruthy();
    expect(within(row1).getByText(/核对是否首次排课或新增科目/)).toBeTruthy();
    const row2 = within(table).getByText('张三').closest('tr')!;
    expect(within(row2).getByText('新增科目')).toBeTruthy();
    expect(within(row2).getByText('3.5h')).toBeTruthy();
    expect(within(row2).getByText('2 次')).toBeTruthy();
    expect(within(row2).getByText('1对1、1对多')).toBeTruthy();
    expect(
      WEEKLY_UNLISTED_COLUMNS.find((column) => column.label === '与上周差异')!.value(
        BOARD.subjectPlan.unlisted.rows[0],
      ),
    ).toBe('上周无该生');
    await user.click(screen.getByRole('button', { name: '导出当前名单（3 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-B新排科次-2026-12-14-至-2026-12-20',
      WEEKLY_UNLISTED_COLUMNS,
      BOARD.subjectPlan.unlisted.rows,
    );
    await user.click(screen.getByRole('button', { name: '新增科目（2）' }));
    expect(screen.getByText(/筛出 2 \/ 共 3 个科次/)).toBeTruthy();
    expect(within(table).getByText('张三')).toBeTruthy();
    expect(within(table).queryByText('王五')).toBeNull();
    await user.click(screen.getByRole('button', { name: '导出筛选结果（2 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-B新排科次-2026-12-14-至-2026-12-20',
      WEEKLY_UNLISTED_COLUMNS,
      [BOARD.subjectPlan.unlisted.rows[1], BOARD.subjectPlan.unlisted.rows[2]],
    );
  });

  it('C 名单展示两周计划小时与均值，标注不是实际课消，等待态不推断名单', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<WeeklyRiskView />);
    await user.click(await screen.findByRole('tab', { name: 'C · 连续两周低周均（2）' }));
    expect(screen.getByText(/两周单科排课计划小时都严格低于 2h 的科次/)).toBeTruthy();
    const table = screen.getByRole('table', { name: 'C · 连续两周低周均科次名单' });
    const row = within(table).getByText('王五').closest('tr')!;
    expect(within(row).getByText('化学')).toBeTruthy();
    expect(within(row).getAllByText('0h')).toHaveLength(2);
    expect(within(row).getByText('0.5h')).toBeTruthy();
    expect(within(row).getByText('0.25h')).toBeTruthy();
    expect(within(row).getByText(/连续两周低于 2h，核实低频原因/)).toBeTruthy();
    expect(
      WEEKLY_LOW_AVG_COLUMNS.find((column) => column.label === '口径')!.value(BOARD.subjectPlan.lowAverage.rows[0]),
    ).toContain('不是财务确认课消');
    await user.click(screen.getByRole('button', { name: '导出当前名单（2 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-C连续低周均-2026-11-30-至-2026-12-13',
      WEEKLY_LOW_AVG_COLUMNS,
      BOARD.subjectPlan.lowAverage.rows,
    );
    unmount();
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD,
      subjectPlan: {
        ...BOARD.subjectPlan,
        lowAverage: {
          ...BOARD.subjectPlan.lowAverage,
          status: 'waiting',
          reason: '还缺上上周（2026-11-30 ~ 2026-12-06）的单科周平均明细。',
          rows: [],
        },
      },
    });
    render(<WeeklyRiskView />);
    expect((await screen.findAllByText('待补数据')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('tab', { name: 'C · 连续两周低周均（待补）' }));
    expect(screen.getByText('C 名单暂未就绪')).toBeTruthy();
    expect(screen.getByText(/还缺上上周（2026-11-30 ~ 2026-12-06）/)).toBeTruthy();
    expect(screen.getByText(/不会用缺失数据推断为低周均/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: /导出/ })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'A · 两周都未排（3）' }));
    expect(screen.getByRole('table', { name: 'A · 本周与下周均未排科次名单' })).toBeTruthy();
  });

  it('C 两周逐节考勤完整时优先展示已扣费实际小时，并标注快照日期与实际口径导出', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD,
      subjectPlan: {
        ...BOARD.subjectPlan,
        lowAverage: {
          ...BOARD.subjectPlan.lowAverage,
          hoursSource: 'actual_charged',
          multiSubjectUnknown: 0,
          attendanceSnapshots: [
            { weekStart: '2026-11-30', snapshotDate: '2026-12-08' },
            { weekStart: '2026-12-07', snapshotDate: '2026-12-20' },
          ],
          rows: BOARD.subjectPlan.lowAverage.rows.map((row) => ({ ...row, hoursSource: 'actual_charged' as const })),
        },
      },
    });
    render(<WeeklyRiskView />);
    await user.click(await screen.findByRole('tab', { name: 'C · 连续两周低周均（2）' }));
    expect(screen.getByText(/两周逐节考勤的已扣费实际小时都严格低于 2h/)).toBeTruthy();
    expect(screen.getByText('两周已扣费实际小时都 < 2h')).toBeTruthy();
    const source = screen.getByTestId('low-hours-source');
    expect(within(source).getByText('口径：逐节考勤 · 已扣费实际小时')).toBeTruthy();
    expect(within(source).getByText('考勤快照 2026-12-08、2026-12-20')).toBeTruthy();
    expect(screen.queryByText(/已自动回退排课计划小时/)).toBeNull();
    const table = screen.getByRole('table', { name: 'C · 连续两周低周均科次名单' });
    expect(within(table).getByRole('columnheader', { name: '上上周实际' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: '上周实际' })).toBeTruthy();
    expect(within(table).queryByRole('columnheader', { name: '上上周计划' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '导出当前名单（2 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-C连续低周均-2026-11-30-至-2026-12-13',
      WEEKLY_LOW_ACTUAL_COLUMNS,
      BOARD.subjectPlan.lowAverage.rows.map((row) => ({ ...row, hoursSource: 'actual_charged' })),
    );
    expect(WEEKLY_LOW_ACTUAL_COLUMNS.map((column) => column.label)).toContain('上上周已扣费实际小时');
    expect(
      WEEKLY_LOW_ACTUAL_COLUMNS.find((column) => column.label === '口径')!.value(BOARD.subjectPlan.lowAverage.rows[0]),
    ).toContain('已扣费实际小时');
  });

  it('整体快照等待时展示原因且不暴露旧名单', async () => {
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD,
      status: 'waiting',
      reason: '本周与下周的排课快照未齐。',
      subjectPlan: {
        ...BOARD.subjectPlan,
        unplanned: { rows: [], pairCount: 0, studentCount: 0, denominatorPairs: 0, denominatorStudents: 0 },
        unlisted: { rows: [], pairCount: 0, scheduledPairs: 0 },
      },
    });
    render(<WeeklyRiskView />);
    expect(await screen.findByText('名单暂未就绪')).toBeTruthy();
    expect(screen.getByText('本周与下周的排课快照未齐。')).toBeTruthy();
    expect(screen.getByText(/不会拿未就绪的旧周名单充当本周行动清单/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('button', { name: /导出/ })).toBeNull();
  });

  it('缺最新周时可回看上一期：按历史锚点重新取数并标明不是当前待办，也能回到当前周', async () => {
    const user = userEvent.setup();
    const waiting = {
      ...BOARD,
      status: 'waiting' as const,
      reason: '还没有上周（截至 2026-12-20）的单科周平均明细。',
      archiveWeeks: [
        {
          weekId: 2026122,
          weekName: '2026-12 第2周',
          weekStart: '2026-12-07',
          weekEnd: '2026-12-13',
          studentRows: 3,
          subjectRows: 5,
          fetchedAt: '2026-12-19T04:23:36.000Z',
          subjectAvgCount: 1.73,
          viewAnchor: '2026-12-14',
        },
      ],
    };
    vi.mocked(fetchWeeklyRisk)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(BOARD)
      .mockResolvedValueOnce(waiting);
    render(<WeeklyRiskView />);
    expect(await screen.findByText('名单暂未就绪')).toBeTruthy();
    expect(screen.getByText('已有周次可回看（历史名单，不等于本周待办）')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    const archiveButton = screen.getByRole('button', { name: /回看 2026-12-14 ~ 2026-12-20 名单/ });
    expect(archiveButton.textContent).toContain('周均基线 2026-12-07 ~ 2026-12-13 · 单科周均 1.73');
    await user.click(archiveButton);
    await waitFor(() => expect(fetchWeeklyRisk).toHaveBeenLastCalledWith('2026-12-14'));
    expect(await screen.findByText('正在回看历史周 2026-12-14 ~ 2026-12-20 的名单')).toBeTruthy();
    expect(screen.getByText(/这是历史回看，不是当前待办/)).toBeTruthy();
    expect(screen.getByText(/历史对照/).textContent).toContain('2026-12-14 ~ 2026-12-20');
    expect(screen.getByRole('table', { name: 'A · 本周与下周均未排科次名单' })).toBeTruthy();
    expect(screen.queryByText('已有周次可回看（历史名单，不等于本周待办）')).toBeNull();
    await user.click(screen.getByRole('button', { name: '回到当前周' }));
    await waitFor(() => expect(fetchWeeklyRisk).toHaveBeenLastCalledWith(undefined));
    expect(await screen.findByText('名单暂未就绪')).toBeTruthy();
    expect(screen.queryByText(/正在回看历史周/)).toBeNull();
  });

  it('读取失败可重试；refreshKey 变化重新读取，全部有排课时给明确空状态', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchWeeklyRisk).mockRejectedValueOnce(new Error('读取超时'));
    const { rerender } = render(<WeeklyRiskView refreshKey={0} />);
    expect((await screen.findByRole('alert')).textContent).toContain('读取超时');
    vi.mocked(fetchWeeklyRisk).mockResolvedValueOnce(BOARD);
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('table', { name: 'A · 本周与下周均未排科次名单' })).toBeTruthy();
    expect(fetchWeeklyRisk).toHaveBeenCalledTimes(2);
    vi.mocked(fetchWeeklyRisk).mockResolvedValueOnce({
      ...BOARD,
      subjectPlan: {
        ...BOARD.subjectPlan,
        unplanned: { rows: [], pairCount: 0, studentCount: 0, denominatorPairs: 5, denominatorStudents: 4 },
      },
    });
    rerender(<WeeklyRiskView refreshKey={1} />);
    await waitFor(() => expect(fetchWeeklyRisk).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('上周单科周均分母里的科次，本周和下周都有排课计划。')).toBeTruthy();
    expect(screen.getByText(/筛出 0 \/ 共 0 个科次/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '导出当前名单（0 个科次）' }).hasAttribute('disabled')).toBe(true);
  });

  it('B 把多科合计行单列展示不摊到单科；C 标注多科合计未判定，不当作低周均', async () => {
    const user = userEvent.setup();
    const multiRow = {
      ...BOARD.subjectPlan.unlisted.rows[0],
      hasMultiSubjectPlan: true,
      planHours: 0,
      courseNum: 0,
      multiSubjectPlanHours: 4,
      multiSubjectCourseNum: 2,
    };
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD,
      subjectPlan: {
        ...BOARD.subjectPlan,
        unlisted: { ...BOARD.subjectPlan.unlisted, rows: [multiRow, ...BOARD.subjectPlan.unlisted.rows.slice(1)] },
        lowAverage: { ...BOARD.subjectPlan.lowAverage, multiSubjectUnknown: 2 },
      },
    });
    render(<WeeklyRiskView />);
    await screen.findByRole('table', { name: 'A · 本周与下周均未排科次名单' });
    expect(screen.getByText(/另有 2 个多科合计未判定/)).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'B · 本周新排未在上周分母（3）' }));
    const table = screen.getByRole('table', { name: 'B · 本周已排但不在上周周均名单的科次' });
    const row = within(table).getByText('王五').closest('tr')!;
    expect(row.textContent).toContain('多科合计 4h');
    expect(row.textContent).toContain('2 次（含多科合计）');
    expect(row.textContent).not.toContain('0h');
    await user.click(screen.getByRole('button', { name: '导出当前名单（3 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-B新排科次-2026-12-14-至-2026-12-20',
      WEEKLY_UNLISTED_COLUMNS,
      [multiRow, ...BOARD.subjectPlan.unlisted.rows.slice(1)],
    );
    const col = (label: string) => WEEKLY_UNLISTED_COLUMNS.find((column) => column.label === label)!.value(multiRow);
    expect(col('单科排课行计划小时')).toBe(0);
    expect(col('多科合计行计划小时（未摊到单科）')).toBe(4);
    expect(col('单科排课行科次数')).toBe(0);
    expect(col('多科合计行科次数')).toBe(2);
    await user.click(screen.getByRole('tab', { name: 'C · 连续两周低周均（2）' }));
    expect(screen.getByText(/有 2 个科次至少一周只出现在多科合计排课行里/)).toBeTruthy();
    expect(screen.getByText(/无法归属单科小时，暂不判定是否低于 2h/)).toBeTruthy();
  });

  it('D 名单展示良性对照与两周平均，可按科组筛选、按年级排序并单独导出', async () => {
    const user = userEvent.setup();
    render(<WeeklyRiskView />);
    expect(await screen.findByRole('tab', { name: 'D · 周均达标（良性）（2）' })).toBeTruthy();
    expect(screen.getByText('D · 周均达标（良性）')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'D · 周均达标（良性）（2）' }));
    expect(screen.getByText(/但两周单科排课计划小时平均已不低于 2h/)).toBeTruthy();
    const table = screen.getByRole('table', { name: 'D · 两周周均达标科次名单' });
    const row = within(table).getByText('李四').closest('tr')!;
    expect(within(row).getByText('文科组')).toBeTruthy();
    expect(within(row).getByText('3.5h')).toBeTruthy();
    expect(within(row).getByText(/两周平均 3.5h ≥ 2h，作为良性对照/)).toBeTruthy();
    expect(screen.getByText(/筛出 2 \/ 共 2 个科次/)).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: '按科组筛选' }), '数学组');
    expect(screen.getByText(/筛出 1 \/ 共 2 个科次/)).toBeTruthy();
    expect(within(table).queryByText('李四')).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: '按科组筛选' }), '全部');
    await user.selectOptions(screen.getByRole('combobox', { name: '排序方式' }), 'grade');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('王五')).toBeTruthy();
    expect(within(rows[1]).getByText('李四')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '导出当前名单（2 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-D周均达标-2026-11-30-至-2026-12-13',
      WEEKLY_LOW_AVG_COLUMNS,
      [BOARD.subjectPlan.healthy!.rows[1], BOARD.subjectPlan.healthy!.rows[0]],
    );
  });

  it('A 的上次已结算为空时不回退预排周；旧快照的最近排课周单独显示在「上次预排」并标明不是具体日期', async () => {
    const user = userEvent.setup();
    const fallbackRow = {
      ...BOARD.subjectPlan.unplanned.rows[2],
      lastPlanWeekStart: '2026-12-07',
      lastPlanWeekEnd: '2026-12-13',
      lastPlanHours: 1.5,
      lastPlanCourseNum: 1,
    };
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD,
      subjectPlan: {
        ...BOARD.subjectPlan,
        unplanned: {
          ...BOARD.subjectPlan.unplanned,
          rows: [BOARD.subjectPlan.unplanned.rows[0], BOARD.subjectPlan.unplanned.rows[1], fallbackRow],
        },
      },
    });
    render(<WeeklyRiskView />);
    const table = await screen.findByRole('table', { name: 'A · 本周与下周均未排科次名单' });
    const row = within(table).getByText('王五').closest('tr')!;
    const cells = within(row).getAllByRole('cell');
    expect(cells[6].textContent).toBe('—');
    expect(within(cells[7]).getByText('周 2026-12-07~2026-12-13')).toBeTruthy();
    expect(cells[7].getAttribute('title')).toContain('旧排课快照没有具体排课日');
    expect(WEEKLY_UNPLANNED_COLUMNS.find((column) => column.label === '上次已结算日期')!.value(fallbackRow)).toBe('—');
    expect(WEEKLY_UNPLANNED_COLUMNS.find((column) => column.label === '上次预排日期')!.value(fallbackRow)).toBe(
      '周 2026-12-07~2026-12-13',
    );
    expect(WEEKLY_UNPLANNED_COLUMNS.find((column) => column.label === '最近排课周')!.value(fallbackRow)).toBe(
      '2026-12-07 ~ 2026-12-13',
    );
    expect(WEEKLY_UNPLANNED_COLUMNS.find((column) => column.label === '最近排课周计划小时')!.value(fallbackRow)).toBe(
      1.5,
    );
    await user.click(screen.getByRole('button', { name: '导出当前名单（3 个科次）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith(
      '单科周均调控-A两周未排-2026-12-14-至-2026-12-27',
      WEEKLY_UNPLANNED_COLUMNS,
      [fallbackRow, BOARD.subjectPlan.unplanned.rows[0], BOARD.subjectPlan.unplanned.rows[1]],
    );
  });

  it('默认按在读→停课→结课排序，可按状态快捷筛选；有具体排课日时显示日期', async () => {
    const user = userEvent.setup();
    const rows = BOARD.subjectPlan.unplanned.rows.map((row, index) => {
      if (index === 0) return { ...row, lastPlanDate: '2026-12-18' };
      if (index === 2) return { ...row, statusFlag: '停课', lastPlanDate: '2026-12-19' };
      return row;
    });
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD,
      subjectPlan: { ...BOARD.subjectPlan, unplanned: { ...BOARD.subjectPlan.unplanned, rows } },
    });
    render(<WeeklyRiskView />);
    const table = await screen.findByRole('table', { name: 'A · 本周与下周均未排科次名单' });
    const names = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => within(tr).getAllByRole('cell')[0].textContent ?? '');
    expect(names.map((name) => (name.includes('张三') ? '张三' : name.includes('王五') ? '王五' : '李四'))).toEqual([
      '张三',
      '王五',
      '李四',
    ]);
    const row = within(table).getByText('张三').closest('tr')!;
    const cells = within(row).getAllByRole('cell');
    expect(cells[7].textContent).toBe('2026-12-18');
    await user.click(screen.getByRole('button', { name: /^停课\s*1$/ }));
    expect(screen.getByText(/筛出 1 \/ 共 3 个科次/)).toBeTruthy();
    expect(within(table).getByText('王五')).toBeTruthy();
    expect(within(table).queryByText('张三')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^全部状态\s*3$/ }));
    expect(screen.getByText(/筛出 3 \/ 共 3 个科次/)).toBeTruthy();
  });

  it('B 的科目状态取余额快照并参与默认排序', async () => {
    const user = userEvent.setup();
    const rows = BOARD.subjectPlan.unlisted.rows.map((row, index) => ({
      ...row,
      statusFlag: '在读',
      balanceStatuses: index === 0 ? ['结课'] : index === 1 ? ['停课'] : [],
    }));
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD,
      subjectPlan: { ...BOARD.subjectPlan, unlisted: { ...BOARD.subjectPlan.unlisted, rows } },
    });
    render(<WeeklyRiskView />);
    await user.click(await screen.findByRole('tab', { name: 'B · 本周新排未在上周分母（3）' }));
    const table = screen.getByRole('table', { name: 'B · 本周已排但不在上周周均名单的科次' });
    const names = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => within(tr).getAllByRole('cell')[0].textContent ?? '');
    expect(names.map((name) => (name.includes('张三') ? '张三' : name.includes('王五') ? '王五' : '李四'))).toEqual([
      '李四',
      '张三',
      '王五',
    ]);
    const wangwu = within(table).getByText('王五').closest('tr')!;
    expect(within(wangwu).getByText('结课')).toBeTruthy();
    const lisi = within(table).getByText('李四').closest('tr')!;
    expect(within(lisi).getByText('在读')).toBeTruthy();
  });

  it('导出图片：按科组分块画当前 tab 的名单，筛选范围带进文件名', async () => {
    const user = userEvent.setup();
    render(<WeeklyRiskView />);
    await screen.findByRole('table', { name: 'A · 本周与下周均未排科次名单' });
    await user.selectOptions(screen.getByRole('combobox', { name: '按科组筛选' }), '数学组');
    await user.click(screen.getByRole('button', { name: '导出名单图片' }));
    const calls = vi.mocked(downloadPendingSheetPng).mock.calls;
    const [sheet, filename] = calls[calls.length - 1];
    expect(filename).toBe('单科周均调控-A-2026-12-14至2026-12-27-筛选后.png');
    expect(sheet.title).toBe('单科周均调控 · A 两周都未排');
    expect(sheet.subtitle).toContain('数学组');
    expect(sheet.sections).toHaveLength(1);
    expect(sheet.sections[0].heading).toBe('数学组');
    expect(sheet.sections[0].rows[0][0]).toBe('张三');
    expect(sheet.sections[0].rows[0][sheet.sections[0].rows[0].length - 1]).toBe('未分配 2.0h / 待开课 1.5h');
    expect(sheet.sections[0].emphasisColumn).toBe(9);
  });

  it('C 面板说明两周 0h 已归 A、不再重复列出，科组结构条可点选', async () => {
    const user = userEvent.setup();
    render(<WeeklyRiskView />);
    await user.click(await screen.findByRole('tab', { name: 'C · 连续两周低周均（2）' }));
    expect(screen.getByText(/另有 1 个科次两周都是 0h，已经在 A 名单（两周都未排）里，C 不再重复列出/)).toBeTruthy();
    const table = screen.getByRole('table', { name: 'C · 连续两周低周均科次名单' });
    expect(within(table).getAllByText('科组').length).toBeGreaterThan(0);
    expect(screen.getByText('当前名单的结构：科组与年级')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '筛选 数学组' }));
    expect(screen.getByText(/筛出 1 \/ 共 2 个科次/)).toBeTruthy();
    expect(within(table).queryByText('王五')).toBeNull();
  });

  it('数字列的表头和单元格右对齐，和文字列区分开', async () => {
    render(<WeeklyRiskView />);
    const tableA = await screen.findByRole('table', { name: 'A · 本周与下周均未排科次名单' });
    for (const name of ['该科剩余', '学生总剩余', '未分配课时合同', '上次已结算']) {
      expect(within(tableA).getByRole('columnheader', { name }).className, name).toContain('text-right');
    }
    const row = within(tableA).getByText('张三').closest('tr')!;
    expect(within(row).getByText('6.5h').closest('td')!.className).toContain('text-right');
    expect(within(row).getByText('20h').closest('td')!.className).toContain('text-right');
    expect(within(row).getByText('未分配 2h').closest('td')!.className).toContain('text-right');
    expect(within(tableA).getByRole('columnheader', { name: '学管师' }).className).not.toContain('text-right');
  });
});
