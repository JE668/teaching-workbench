import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import BusinessView from './BusinessView';

/**
 * 经营总览的三条底线：
 *  1. 课时/科次按课次月份、金额按业绩统计月，两个月份必须各自写在卡片上，不能被读成一个数；
 *  2. 每张 KPI 都能点开明细（用户要求「点击后出现明细数据且支持导出」）；
 *  3. 断档预警必须分桶——课时用尽和有课时没排是两种动作，不能混成一张名单。
 */

const h = vi.hoisted(() => {
  const business = {
    meta: { centerName: '小榄龙山学习中心', statMonth: '2026-12' },
    month: '2026-11',
    months: [
      { month: '2026-12', sessions: 310, actualHours: 634.3, basis: 'bi', sources: ['bi'], snapshotAt: '2026-12-08', reportId: 4 },
      { month: '2026-11', sessions: 1304, actualHours: 2707.5, basis: 'lesson', sources: ['lesson', 'monthly'], snapshotAt: null, reportId: 4 },
      { month: '2026-10', sessions: 1512, actualHours: 3151, basis: 'lesson', sources: ['lesson', 'monthly'], snapshotAt: null, reportId: 4 },
    ],
    dataThrough: '2026-11-30',
    lessons: {
      sessions: 1304,
      students: 267,
      scheduledHours: 2726.5,
      actualHours: 2707.5,
      execution: 99.3,
      basis: 'lesson',
      byProduct: [
        { key: '1v1', label: '1对1', sessions: 1200, students: 250, scheduledHours: 2500, actualHours: 2483.5, newAmount: 9500, renewAmount: 3177965, refundAmount: 0, totalAmount: 3187465 },
        { key: '1vM', label: '1对多', sessions: 84, students: 40, scheduledHours: 210, actualHours: 208, newAmount: 0, renewAmount: 123640, refundAmount: 0, totalAmount: 123640 },
        { key: 'other', label: '小班/其他', sessions: 20, students: 18, scheduledHours: 16.5, actualHours: 16, newAmount: 51784.5, renewAmount: 19781, refundAmount: 0, totalAmount: 71565.5 },
      ],
    },
    revenue: {
      month: '2026-12',
      source: 'excel',
      syncedAt: null,
      newAmount: 61284.5,
      renewAmount: 3198546,
      refundAmount: 0,
      totalAmount: 3259830.5,
      newPersonal: 9500,
      renewPersonal: 3177965,
      byProduct: [
        { key: '1v1', label: '1对1', sessions: 0, students: 0, scheduledHours: 0, actualHours: 0, newAmount: 9500, renewAmount: 3177965, refundAmount: 0, totalAmount: 3187465 },
        { key: '1vM', label: '1对多', sessions: 0, students: 0, scheduledHours: 0, actualHours: 0, newAmount: 0, renewAmount: 123640, refundAmount: 0, totalAmount: 123640 },
        { key: 'other', label: '小班/其他', sessions: 0, students: 0, scheduledHours: 0, actualHours: 0, newAmount: 51784.5, renewAmount: 19781, refundAmount: 0, totalAmount: 71565.5 },
      ],
    },
    churn: {
      month: '2026-11',
      latestMonth: '2026-11',
      finish: 25,
      stop: 22,
      total: 47,
      finishStudents: 24,
      stopStudents: 20,
      stopHours: 527.6,
      items: [
        { studentName: '陈嘉莹', studentId: 'S1', grade: '初二', subject: '数学', manager: '郑淼林', teacher: '许迪麟', kind: 'finish', kindLabel: '新增结课', date: '2026-11-18', hours: 0 },
        { studentName: '洪嘉琦', studentId: 'S2', grade: '高一', subject: '英语', manager: '林碧桃', teacher: '麦锦聪', kind: 'stop', kindLabel: '新增停课', date: '2026-11-21', hours: 24 },
      ],
    },
    warning: {
      thisWeek: { start: '2026-11-23', end: '2026-11-29' },
      lastWeek: { start: '2026-11-16', end: '2026-11-22' },
      dataThrough: '2026-11-30',
      thisWeekComplete: false,
      counts: { exhausted: 1, low: 2, idle: 20, unknown: 1, total: 24 },
      items: [
        { studentId: 'S3', studentName: '王建颖', grade: '初二', manager: '郑淼林', remainingHours: 0, lastWeekHours: 2, lastLessonDate: '2026-11-20', bucket: 'exhausted' },
        { studentId: 'S4', studentName: '陈思源', grade: '初三', manager: '林家琪', remainingHours: 6, lastWeekHours: 2, lastLessonDate: '2026-11-19', bucket: 'low' },
        { studentId: 'S5', studentName: '唐语芊', grade: '高二', manager: '何欣渝', remainingHours: 14, lastWeekHours: 2, lastLessonDate: '2026-11-18', bucket: 'idle' },
        { studentId: null, studentName: '李伟豪', grade: '高一', manager: null, remainingHours: null, lastWeekHours: 2, lastLessonDate: '2026-11-17', bucket: 'unknown' },
      ],
      note: '本周不足 7 天，数据截至 2026-11-30',
    },
  };
  const lessons = [
    { date: '2026-11-05', studentName: '陈嘉莹', studentId: 'S1', grade: '初二', teacher: '许迪麟', manager: '郑淼林', subject: '数学', productType: '1对1', scheduledHours: 2, actualHours: 2, status: '已结算' },
  ];
  return { business, lessons };
});

const fetchLessonsMock = vi.fn(async (_reportId: number, _month: string, _product?: string | null) => h.lessons);

vi.mock('../../lib/operations', async () => {
  const actual = await vi.importActual<typeof import('../../lib/operations')>('../../lib/operations');
  return {
    ...actual,
    fetchBusiness: vi.fn(async () => h.business),
    fetchBusinessLessons: (reportId: number, month: string, product?: string | null) => fetchLessonsMock(reportId, month, product),
    // 排课实时板自己发 BI 请求，这里给个空快照，免得经营总览的用例被网络层拖走
    fetchPlanBoard: vi.fn(async () => ({ reportId: 4, hasSnapshot: false, plan: h.business.warning && null })),
    syncPlanBoard: vi.fn(async () => ({ message: 'ok' })),
    fetchOpsSources: vi.fn(async () => ({
      reportId: 4,
      months: h.business.months,
      report: { reportId: 4, statMonth: '2026-12', centerName: '小榄龙山学习中心' },
      tables: [
        { table: 'renewal_lesson_session', label: '课次流水（逐节）', rows: 0, months: [], note: '没有这张表：Excel 里没有「预排课程」sheet' },
        { table: 'renewal_month_consume', label: 'BI 已辅导快照', rows: 310, months: ['2026-12'], note: '当月真值，按月覆盖' },
      ],
    })),
  };
});

describe('BusinessView', () => {
  it('六张 KPI 各自报课时/科次/流失/新签现金流，不把课次月份与业绩月份混成一个', async () => {
    renderWithProviders(<BusinessView reportId={4} />);
    expect(await screen.findByText('合计课时')).toBeInTheDocument();
    // 合计课时在 KPI 卡与产品表合计行各出现一次
    expect(screen.getAllByText('2,707.5 h').length).toBeGreaterThan(0);
    expect(screen.getByText('1对1 课时')).toBeInTheDocument();
    expect(screen.getByText('1对多 课时')).toBeInTheDocument();
    expect(screen.getByText('1304 节')).toBeInTheDocument();
    expect(screen.getByText('47 科次')).toBeInTheDocument();
    // 新签个性化现金流 9,500 元 → 0.95 万
    expect(screen.getByText('0.95 万')).toBeInTheDocument();
    // 两个月份口径分别标注
    expect(screen.getAllByText(/课次月份/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/业绩月 2026-12/).length).toBeGreaterThan(0);
  });

  it('课次月份下拉把口径写在选项上，12 月这种只有 BI 的月份也要能选到', async () => {
    renderWithProviders(<BusinessView reportId={4} />);
    await screen.findByText('合计课时');
    expect(screen.getByRole('option', { name: /2026-12 · 310 科次 · BI 已辅导/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /2026-11 · 1304 科次 · Excel 课次流水/ })).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveValue('2026-11');
  });

  it('数据来源体检直接点名空表，缺的那块数不再靠猜', async () => {
    renderWithProviders(<BusinessView reportId={4} />);
    expect(await screen.findByText('数据来源体检')).toBeInTheDocument();
    expect(await screen.findByText(/空表：课次流水（逐节）/)).toBeInTheDocument();
    expect(screen.getByText(/1 \/ 2 张表有数据/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开明细' })).toBeInTheDocument();
  });

  it('点 1对1 课时卡拉逐节课次明细，明细窗口带导出按钮', async () => {
    renderWithProviders(<BusinessView reportId={4} />);
    const card = (await screen.findByText('1对1 课时')).closest('button')!;
    fireEvent.click(card);
    await waitFor(() => expect(fetchLessonsMock).toHaveBeenCalledWith(4, '2026-11', '1v1'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/1对1 课次明细/)).toBeInTheDocument();
    expect(within(dialog).getByText('陈嘉莹')).toBeInTheDocument();
    expect(within(dialog).getByText('导出 CSV')).toBeInTheDocument();
  });

  it('走 BI 口径的 12 月还没有结课事件时，说清最近有数据的是哪个月', async () => {
    const patched = {
      ...h.business,
      month: '2026-12',
      churn: { month: '2026-12', latestMonth: '2026-11', finish: 0, stop: 0, total: 0, finishStudents: 0, stopStudents: 0, stopHours: 0, items: [] },
    };
    const mod = await import('../../lib/operations');
    vi.mocked(mod.fetchBusiness).mockResolvedValueOnce(patched as never);
    renderWithProviders(<BusinessView reportId={4} />);
    await screen.findByText('科次流失');
    expect(screen.getByText('0 科次')).toBeInTheDocument();
    expect(screen.getByText(/最近有数据的是 2026-11/)).toBeInTheDocument();
  });

  it('科次流失卡拆出结课与停课，并给出停课带走的课时', async () => {
    renderWithProviders(<BusinessView reportId={4} />);
    await screen.findByText('科次流失');
    expect(screen.getByText(/结课 25 · 停课 22（带走 527\.6 h）/)).toBeInTheDocument();
    expect(screen.getByText('新增结课')).toBeInTheDocument();
    expect(screen.getByText('新增停课')).toBeInTheDocument();
  });

  it('断档（按已结课次）按课时余额分桶，课时用尽与有课时未排分开筛', async () => {
    renderWithProviders(<BusinessView reportId={4} />);
    await screen.findByText('排课断档（按已结课次）');
    expect(screen.getByText(/11-16~11-22 有课、11-23~11-29 一节课都没排/)).toBeInTheDocument();

    expect(screen.getByText('唐语芊')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /有课时未排 20/ }));
    expect(screen.queryByText('唐语芊')).toBeInTheDocument();
    expect(screen.queryByText('陈思源')).toBeNull();
    expect(screen.queryByText('王建颖')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /课时已用尽 1/ }));
    expect(screen.getByText('王建颖')).toBeInTheDocument();
    expect(screen.queryByText('唐语芊')).toBeNull();
  });

  it('月份下拉默认停在服务端挑的月份，选项里不带没用的角标', async () => {
    renderWithProviders(<BusinessView reportId={4} />);
    const select = (await screen.findByLabelText('课次月份')) as HTMLSelectElement;
    expect(select.value).toBe('2026-11');
    const options = Array.from(select.options).map(option => option.textContent ?? '');
    // 310 科次是整月，不该被标成「刚开几天」；口径标签已经说明它是 BI 的当月数
    expect(options.some(text => text.includes('2026-12') && text.includes('刚开几天'))).toBe(false);
    expect(options.some(text => text.includes('2026-12') && text.includes('BI 已辅导'))).toBe(true);
  });
});
