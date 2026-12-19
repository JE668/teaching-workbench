import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WeeklyRiskView, { WEEKLY_RISK_COLUMNS } from './WeeklyRiskView';
import { downloadCsv } from '../../lib/exportCsv';
import { fetchWeeklyRisk, type WeeklyRiskBoard } from '../../lib/weeklyRisk';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});
vi.mock('../../lib/weeklyRisk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/weeklyRisk')>();
  return { ...actual, fetchWeeklyRisk: vi.fn() };
});

const BOARD: WeeklyRiskBoard = {
  status: 'ready',
  reason: null,
  anchor: '2026-12-19',
  week: { weekId: 2026122, weekName: '2026-12 第2周', weekStart: '2026-12-07', weekEnd: '2026-12-13', studentRows: 3, subjectRows: 3, fetchedAt: '2026-12-19T04:23:36.000Z' },
  nextWeek: { start: '2026-12-14', end: '2026-12-20' },
  denominatorStudents: 4,
  plannedStudents: 2,
  scheduledStudents: 1,
  riskStudents: [
    { studentId: 'STU001', studentName: '张三', grade: '初二', manager: '林家琪', managerNo: 'X95089', statusFlag: '在读', productTypes: ['1对1'], subjects: ['数学', '物理'], teachers: ['张老师'], sources: ['student', 'subject'] },
    { studentId: 'STU002', studentName: '李四', grade: '初三', manager: '郑淼林', managerNo: 'X49763', statusFlag: '结课', productTypes: ['1对1', '1对多'], subjects: ['英语'], teachers: ['王老师'], sources: ['student', 'subject'] },
    { studentId: 'STU003', studentName: '王五', grade: '初一', manager: '林家琪', managerNo: 'X95089', statusFlag: '在读', productTypes: ['1对1'], subjects: ['语文'], teachers: [], sources: ['student'] },
  ],
  byManager: [
    { manager: '林家琪', denominatorStudents: 2, riskCount: 2 },
    { manager: '郑淼林', denominatorStudents: 2, riskCount: 1 },
  ],
  planSnapshotAt: '2026-12-18T10:54:48.000Z',
  note: '按学生 ID 取差集。',
};

describe('WeeklyRiskView', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
    vi.mocked(fetchWeeklyRisk).mockReset();
    vi.mocked(fetchWeeklyRisk).mockResolvedValue(BOARD);
  });

  it('展示周均分母、排课对照、学管分工与学生明细，并明确周日前处理', async () => {
    render(<WeeklyRiskView />);
    expect(screen.getByRole('status').textContent).toContain('正在读取');
    expect(await screen.findByRole('heading', { name: '周均无排课名单' })).toBeTruthy();
    expect(screen.getByText(/每周一 0 点后随新一期周均明细更新/)).toBeTruthy();
    expect(screen.getByText(/请在周日 24:00 前核实并完成课时处理/)).toBeTruthy();
    expect(screen.getByText(/2026-12 第2周（2026-12-07 ~ 2026-12-13）/)).toBeTruthy();
    expect(screen.getByText('2026-12-14 ~ 2026-12-20')).toBeTruthy();
    expect(screen.getByText(/周均明细快照 2026-12-19 12:23 · 排课快照 2026-12-18 18:54/)).toBeTruthy();
    expect(screen.getByText('上周周均分母')).toBeTruthy();
    expect(screen.getByText('本周已排课（分母内）')).toBeTruthy();
    expect(screen.getByText('本周无排课风险')).toBeTruthy();
    expect(screen.getByText('涉及学管')).toBeTruthy();
    expect(screen.getByText(/单位 3 行 \/ 单科 3 行/)).toBeTruthy();
    expect(screen.getByText(/本周排课快照共 2 人/)).toBeTruthy();
    const table = screen.getByRole('table', { name: '本周未排课学生名单' });
    const row1 = within(table).getByText('张三').closest('tr')!;
    expect(within(row1).getByText('STU001')).toBeTruthy();
    expect(within(row1).getByText('数学')).toBeTruthy();
    expect(within(row1).getByText('物理')).toBeTruthy();
    expect(within(row1).getByText('张老师')).toBeTruthy();
    expect(within(row1).getByText(/核实是否漏排课/)).toBeTruthy();
    const row2 = within(table).getByText('李四').closest('tr')!;
    expect(within(row2).getByText('结课')).toBeTruthy();
    expect(within(row2).getAllByText(/^1对/).length).toBe(2);
    expect(within(row2).getByText(/核实结课状态，本周内完成课时处理/)).toBeTruthy();
    const row3 = within(table).getByText('王五').closest('tr')!;
    expect(within(row3).getByText('—')).toBeTruthy();
    expect(within(table).getAllByText('未排课').length).toBe(3);
  });

  it('按学管、状态、关键词组合筛选，可清空与再次点击取消', async () => {
    const user = userEvent.setup();
    render(<WeeklyRiskView />);
    await screen.findByRole('table', { name: '本周未排课学生名单' });
    const table = screen.getByRole('table', { name: '本周未排课学生名单' });
    const managerChip = screen.getByRole('button', { name: /林家琪.*2.*待处理/ });
    await user.click(managerChip);
    expect(screen.getByText(/筛出 2 \/ 共 3 人 · 当前学管上周分母 2 人/)).toBeTruthy();
    expect(within(table).getByText('张三')).toBeTruthy();
    expect(within(table).getByText('王五')).toBeTruthy();
    expect(within(table).queryByText('李四')).toBeNull();
    await user.click(managerChip);
    expect(screen.getByText(/筛出 3 \/ 共 3 人/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '结课（1）' }));
    expect(screen.getByText(/筛出 1 \/ 共 3 人/)).toBeTruthy();
    expect(within(table).getByText('李四')).toBeTruthy();
    expect(within(table).queryByText('张三')).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText(/筛出 3 \/ 共 3 人/)).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: '搜索无排课名单' }), '数学');
    expect(screen.getByText(/筛出 1 \/ 共 3 人/)).toBeTruthy();
    expect(within(table).getByText('张三')).toBeTruthy();
    expect(within(table).queryByText('李四')).toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: '搜索无排课名单' }));
    await user.type(screen.getByRole('searchbox', { name: '搜索无排课名单' }), '不存在的老师');
    expect(within(table).getByText('没有符合当前筛选条件的学生。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '导出筛选结果（0 人）' }).hasAttribute('disabled')).toBe(true);
  });

  it('导出当前名单使用完整字段，筛选后只导出筛选结果', async () => {
    const user = userEvent.setup();
    render(<WeeklyRiskView />);
    await screen.findByRole('table', { name: '本周未排课学生名单' });
    expect(WEEKLY_RISK_COLUMNS.map(column => column.label)).toEqual(['学生姓名', '学生ID', '年级', '上周状态', '学管师', '学管师工号', '上周涉及科目', '涉及任课老师', '产品类型', '分母来源', '建议动作']);
    expect(WEEKLY_RISK_COLUMNS.find(column => column.label === '上周涉及科目')!.value(BOARD.riskStudents[0])).toBe('数学、物理');
    expect(WEEKLY_RISK_COLUMNS.find(column => column.label === '分母来源')!.value(BOARD.riskStudents[0])).toBe('单位周平均、单科周平均');
    await user.click(screen.getByRole('button', { name: '导出本周名单（3 人）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('周均无排课名单-2026-12-14-至-2026-12-20', WEEKLY_RISK_COLUMNS, BOARD.riskStudents);
    await user.click(screen.getByRole('button', { name: '结课（1）' }));
    await user.click(screen.getByRole('button', { name: '导出筛选结果（1 人）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('周均无排课名单-2026-12-14-至-2026-12-20', WEEKLY_RISK_COLUMNS, [BOARD.riskStudents[1]]);
  });

  it('周报未更新或本周排课未同步时显示等待原因，不展示旧名单', async () => {
    vi.mocked(fetchWeeklyRisk).mockResolvedValue({
      ...BOARD, status: 'waiting', reason: '还没有上周（截至 2026-12-13）的单科/单位周平均明细。BI 周一 0 点更新后，刷新数据再看。', riskStudents: [], byManager: [], scheduledStudents: 0, plannedStudents: 0, denominatorStudents: 0,
    });
    render(<WeeklyRiskView />);
    expect(await screen.findByText('名单暂未就绪')).toBeTruthy();
    expect(screen.getByText(/还没有上周（截至 2026-12-13）/)).toBeTruthy();
    expect(screen.getByText(/不会拿未就绪的旧周名单充当本周行动清单/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: /导出本周名单/ })).toBeNull();
  });

  it('读取失败可重试；顶层同步后的 refreshKey 变化会重新读取，已全部排课时给明确空状态', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchWeeklyRisk).mockRejectedValueOnce(new Error('读取超时'));
    const { rerender } = render(<WeeklyRiskView refreshKey={0} />);
    expect((await screen.findByRole('alert')).textContent).toContain('读取超时');
    vi.mocked(fetchWeeklyRisk).mockResolvedValueOnce(BOARD);
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('table', { name: '本周未排课学生名单' })).toBeTruthy();
    expect(fetchWeeklyRisk).toHaveBeenCalledTimes(2);
    vi.mocked(fetchWeeklyRisk).mockResolvedValueOnce({ ...BOARD, denominatorStudents: 4, scheduledStudents: 4, plannedStudents: 5, riskStudents: [], byManager: BOARD.byManager.map(row => ({ ...row, riskCount: 0 })) });
    rerender(<WeeklyRiskView refreshKey={1} />);
    await waitFor(() => expect(fetchWeeklyRisk).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('上周周均分母里的学生，本周排课快照里都有正课时记录。')).toBeTruthy();
    expect(screen.getByText(/筛出 0 \/ 共 0 人/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '导出本周名单（0 人）' }).hasAttribute('disabled')).toBe(true);
  });
});
