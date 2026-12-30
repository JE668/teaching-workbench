import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import PlanPanel from './PlanPanel';
import type { OpsPlanBoard } from '../../lib/operations';

/**
 * 排课实时板的三条底线：
 *  1. 没快照时说「还没同步」，不显示「0 人 0 课时」——Excel 只到已发生，未来课不能凭空是 0；
 *  2. 断档分四桶，「课时用尽」要谈续费、「有课时没排」是排课问题，动作不同不能混；
 *  3. 结课预警报出本周上完还剩多少，红/琥珀两档分开。
 */

const planBoard: OpsPlanBoard = {
  reportId: 4,
  anchor: '2026-12-09',
  fetchedAt: '2026-12-09T02:00:00.000Z',
  thisWeek: { start: '2026-12-07', end: '2026-12-13' },
  lastWeek: { start: '2026-11-30', end: '2026-12-06' },
  nextWeek: { start: '2026-12-14', end: '2026-12-20' },
  summary: {
    students: 128,
    courseNum: 246,
    hours: 492,
    byManager: [
      { key: '郑淼林', label: '郑淼林', students: 66, hours: 250 },
      { key: '林碧桃', label: '林碧桃', students: 40, hours: 160 },
    ],
    bySubject: [
      { subject: '数学', students: 80, hours: 300 },
      { subject: '英语', students: 30, hours: 120 },
    ],
    nextWeekStudents: 96,
    nextWeekHours: 310,
  },
  counts: { exhausted: 1, low: 1, idle: 1, unknown: 1, total: 4 },
  gap: [
    {
      studentId: 'A',
      studentName: '王建颖',
      grade: '初二',
      manager: '郑淼林',
      school: '中山市三鑫学校',
      hours: 4,
      courseNum: 2,
      subjects: ['数学'],
      studentStatus: '在读',
      remainingHours: 0,
      bucket: 'exhausted',
    },
    {
      studentId: 'B',
      studentName: '陈思源',
      grade: '初三',
      manager: '林家琪',
      school: '华辰实验',
      hours: 4,
      courseNum: 2,
      subjects: ['英语'],
      studentStatus: '在读',
      remainingHours: 3,
      bucket: 'low',
    },
    {
      studentId: 'C',
      studentName: '唐语芊',
      grade: '高二',
      manager: '何欣渝',
      school: '中山迪茵公学',
      hours: 2,
      courseNum: 1,
      subjects: ['物理'],
      studentStatus: '在读',
      remainingHours: 40,
      bucket: 'idle',
    },
    {
      studentId: 'D',
      studentName: '李伟豪',
      grade: '高一',
      manager: null,
      school: null,
      hours: 2,
      courseNum: 1,
      subjects: ['化学'],
      studentStatus: '在读',
      remainingHours: null,
      bucket: 'unknown',
    },
  ],
  finish: [
    {
      studentId: 'E',
      studentName: '洪嘉琦',
      grade: '高一',
      manager: '林碧桃',
      school: '小榄镇华侨中学',
      hours: 4,
      courseNum: 2,
      subjects: ['英语'],
      studentStatus: '在读',
      remainingHours: 4,
      afterHours: 0,
      bucket: 'runout',
    },
    {
      studentId: 'F',
      studentName: '卢俊澎',
      grade: '初三',
      manager: '李厚旺',
      school: '中山纪念中学',
      hours: 2,
      courseNum: 1,
      subjects: ['数学'],
      studentStatus: '在读',
      remainingHours: 6,
      afterHours: 4,
      bucket: 'soon',
    },
  ],
  remaining: { source: 'bi', snapshot: '2026-12-08', fetchedAt: '2026-12-09T02:00:00.000Z', subjects: 240 },
  consume: {
    month: '2026-12',
    snapshot: '2026-12-08',
    students: 230,
    courseNum: 310,
    hours: 634.3,
    teacherHours: 601.5,
    teacherHoursPending: 32.8,
    teacherHoursPendingCourses: 18,
    amount: 170086.92,
    bySubject: [
      {
        key: '数学',
        label: '数学',
        courseNum: 120,
        students: 98,
        hours: 240,
        teacherHours: 228,
        multiCourses: 0,
        multiHours: 0,
        amount: 62000,
      },
      {
        key: '英语',
        label: '英语',
        courseNum: 90,
        students: 70,
        hours: 180,
        teacherHours: 170,
        multiCourses: 0,
        multiHours: 0,
        amount: 48000,
      },
    ],
    byManager: [
      {
        key: '郑淼林',
        label: '郑淼林',
        courseNum: 130,
        students: 95,
        hours: 260,
        teacherHours: 246,
        multiCourses: 0,
        multiHours: 0,
        amount: 70000,
      },
      {
        key: '林碧桃',
        label: '林碧桃',
        courseNum: 100,
        students: 80,
        hours: 200,
        teacherHours: 190,
        multiCourses: 0,
        multiHours: 0,
        amount: 52000,
      },
    ],
    byTeacher: [
      {
        key: '许迪麟',
        label: '许迪麟',
        courseNum: 88,
        students: 60,
        hours: 176,
        teacherHours: 168,
        multiCourses: 0,
        multiHours: 0,
        amount: 46000,
      },
      {
        key: '何嘉慧',
        label: '何嘉慧',
        courseNum: 66,
        students: 48,
        hours: 132,
        teacherHours: 125,
        multiCourses: 0,
        multiHours: 0,
        amount: 34000,
      },
    ],
    fetchedAt: '2026-12-09T02:00:00.000Z',
  },
  note: '剩余课时取 BI「学生科目状态统计」2026-12-08 当日的科目余额（在读，不含停课/结课）。',
};

const fetchPlanMock = vi.fn(async () => ({ reportId: 4, hasSnapshot: true, plan: planBoard }));
const syncPlanMock = vi.fn(async () => ({ message: '已同步排课' }));

vi.mock('../../lib/operations', async () => {
  const actual = await vi.importActual<typeof import('../../lib/operations')>('../../lib/operations');
  return {
    ...actual,
    fetchPlanBoard: () => fetchPlanMock(),
    syncPlanBoard: () => syncPlanMock(),
  };
});

describe('PlanPanel', () => {
  it('没有排课快照时提示去同步，不把未来课显示成 0', async () => {
    fetchPlanMock.mockResolvedValueOnce({
      reportId: 4,
      hasSnapshot: false,
      plan: { ...planBoard, fetchedAt: null, summary: { ...planBoard.summary, students: 0, hours: 0 } },
    });
    renderWithProviders(<PlanPanel reportId={4} />);
    expect(await screen.findByText('还没有排课快照')).toBeInTheDocument();
    expect(screen.queryByText('本周排课学生')).toBeNull();
  });

  it('有快照时报本周/下周排课与断档结课数量', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    expect(await screen.findByText('本周排课学生')).toBeInTheDocument();
    expect(screen.getByText('128 人')).toBeInTheDocument();
    expect(screen.getByText('492 h')).toBeInTheDocument();
    expect(screen.getByText('96 人')).toBeInTheDocument();
    expect(screen.getByText('6 人')).toBeInTheDocument();
    expect(screen.getByText(/断档 4 人 · 结课预警 2 人/)).toBeInTheDocument();
    expect(screen.getByText(/2026-12-07 ~ 2026-12-13/)).toBeInTheDocument();
  });

  it('本周排课按学管分组，不按产品（BI 排课报表的产品列只返回汇总）', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    // 本月已辅导那块也有「按学管」一列，所以按学管现在会出现两次；这里只确认排课卡里那份在
    expect(screen.getAllByText('按学管').length).toBeGreaterThan(0);
    expect(screen.queryByText('按产品')).toBeNull();
    expect(screen.getByText('66 人 · 250 h')).toBeInTheDocument();
    expect(screen.getAllByText('郑淼林').length).toBeGreaterThan(1);
  });

  it('断档按四桶筛，课时用尽与有课时未排分开看', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    expect(screen.getByText('王建颖')).toBeInTheDocument();
    expect(screen.getByText('唐语芊')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /课时已用尽 1/ }));
    expect(screen.getByText('王建颖')).toBeInTheDocument();
    expect(screen.queryByText('唐语芊')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /有课时未排 1/ }));
    expect(screen.getByText('唐语芊')).toBeInTheDocument();
    expect(screen.queryByText('王建颖')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /课时未知 1/ }));
    expect(screen.getByText('李伟豪')).toBeInTheDocument();
    expect(screen.getByText('未知')).toBeInTheDocument();
  });

  it('断档默认只摆 5 行，展开后能看到剩下的人', async () => {
    const gap = [...planBoard.gap];
    for (let index = gap.length; index < 7; index += 1) {
      gap.push({
        ...planBoard.gap[0],
        studentId: 'G' + index,
        studentName: '测试学生' + index,
      });
    }
    fetchPlanMock.mockResolvedValueOnce({
      reportId: 4,
      hasSnapshot: true,
      plan: { ...planBoard, gap, counts: { ...planBoard.counts, total: 7 } },
    });
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    expect(screen.getByText('测试学生4')).toBeInTheDocument();
    expect(screen.queryByText('测试学生6')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '展开全部 7 人' }));
    expect(screen.getByText('测试学生6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起' })).toBeInTheDocument();
  });

  it('结课预警给出本周上完剩余，并点开明细', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText(/^结课预警：/);
    expect(screen.getByText('洪嘉琦')).toBeInTheDocument();
    expect(screen.getByText(/共 2 人，其中本周上完归零 1 人/)).toBeInTheDocument();

    const buttons = screen.getAllByRole('button', { name: '明细 / CSV' });
    fireEvent.click(buttons[1]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('aria-label')).toContain('结课预警');
    expect(within(dialog).getAllByText('本周后剩余').length).toBeGreaterThan(0);
  });

  it('剩余课时标出是从 BI 拿的还是退回 Excel，免得两个数字差一个月还以为一样', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    expect(screen.getByText('剩余课时 BI 实时 12-08')).toBeInTheDocument();
  });

  it('BI 没取到课时时角标改成退回 Excel', async () => {
    fetchPlanMock.mockResolvedValueOnce({
      reportId: 4,
      hasSnapshot: true,
      plan: { ...planBoard, remaining: { source: 'excel', snapshot: null, fetchedAt: null, subjects: 236 } },
    });
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    expect(screen.getByText('剩余课时退回 Excel')).toBeInTheDocument();
    expect(screen.queryByText('剩余课时 BI 实时 12-08')).toBeNull();
  });

  it('名单显示在读学校，明细 CSV 也带学校列', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    expect(screen.getAllByText('中山市三鑫学校').length).toBeGreaterThan(0);

    const buttons = screen.getAllByRole('button', { name: '明细 / CSV' });
    fireEvent.click(buttons[1]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('学校')).toBeInTheDocument();
    expect(within(dialog).getByText('小榄镇华侨中学')).toBeInTheDocument();
  });

  it('本月已辅导按 BI 实数给科次与金额，老师维也在', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    expect(screen.getByText('本月已辅导（12 月）')).toBeInTheDocument();
    expect(screen.getByText('310 科次')).toBeInTheDocument();
    expect(screen.getByText('634.3 h')).toBeInTheDocument();
    expect(screen.getByText('230 人')).toBeInTheDocument();
    expect(screen.getByText('17.01 万')).toBeInTheDocument();
    expect(screen.getByText('按老师')).toBeInTheDocument();
    expect(screen.getByText('许迪麟')).toBeInTheDocument();
  });

  it('同步按钮走 BI 并刷新，BI 会话过期时提示重新登录', async () => {
    renderWithProviders(<PlanPanel reportId={4} />);
    await screen.findByText('本周排课学生');
    syncPlanMock.mockRejectedValueOnce(new Error('409 Conflict'));
    fireEvent.click(screen.getByRole('button', { name: '从 BI 同步' }));
    await waitFor(() => expect(syncPlanMock).toHaveBeenCalled());
    expect(await screen.findByText(/BI 登录已过期/)).toBeInTheDocument();
  });
});
