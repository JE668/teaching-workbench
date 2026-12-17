import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ActionListView from './ActionListView';
import type { DepositCouponRow, DepositOverview, RenewalWindowRow } from '../../lib/renewal';

const { fetchActionLogMock, saveActionLogMock, fetchActionListMock } = vi.hoisted(() => ({
  fetchActionLogMock: vi.fn(),
  saveActionLogMock: vi.fn(),
  fetchActionListMock: vi.fn(),
}));
vi.mock('../../lib/renewalActionList', () => ({
  fetchActionList: (...args: unknown[]) => fetchActionListMock(...args),
}));

vi.mock('../../lib/renewalActionLog', () => ({
  fetchActionLog: (...args: unknown[]) => fetchActionLogMock(...args),
  saveActionLog: (...args: unknown[]) => saveActionLogMock(...args),
}));

/** 本地自然日，与组件 todayKey() 同口径 */
function todayKey(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

function makeWindowRow(overrides: Partial<RenewalWindowRow> = {}): RenewalWindowRow {
  return {
    studentName: '学生A',
    studentId: 'S001',
    grade: '初一',
    school: '一中',
    subject: '数学',
    studentStatus: '在读',
    subjectStatus: '在读',
    manager: '王学管',
    managerNo: 'X001',
    remainingHours: 3,
    stopDate: null,
    ...overrides,
  };
}

/** 固定在本地中午，避开「差 0.5 天」的四舍五入抖动：couponAgeDays 用 startOfToday 减建券时刻再 round */
function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(12, 0, 0, 0);
  return date.toISOString();
}

function makeCoupon(overrides: Partial<DepositCouponRow> = {}): DepositCouponRow {
  return {
    id: 1,
    employee: '王学管',
    amount: 500,
    createdAt: daysAgo(10),
    useStatus: '待使用',
    useRefundAt: null,
    contractNo: null,
    payStatus: '未支付',
    studentId: 'S001',
    studentName: '学生A',
    grade: '初一',
    intendedGrade: null,
    remark: null,
    ...overrides,
  };
}

const WINDOW_ROWS: RenewalWindowRow[] = [
  // 张三：4h 高危，同时在预存里有一张未支付定金券 → 两件事
  makeWindowRow({ studentName: '张三', studentId: 'S1', grade: '初二', subject: '数学', remainingHours: 4, manager: '郑淼林' }),
  makeWindowRow({ studentName: '李四', studentId: 'S2', grade: '初三', subject: '英语', remainingHours: 8, manager: '林碧桃' }),
  // 王五 20h 不该进名单
  makeWindowRow({ studentName: '王五', studentId: 'S3', grade: '初一', subject: '数学', remainingHours: 20, manager: '郑淼林' }),
];

const COUPONS: DepositCouponRow[] = [
  makeCoupon({ id: 11, employee: '郑淼林', amount: 500, studentId: 'S1', studentName: '张三', grade: '初二' }),
  makeCoupon({ id: 12, employee: '郑淼林', amount: 1000, studentId: 'S6', studentName: '赵六', grade: '高一', createdAt: daysAgo(2) }),
  makeCoupon({ id: 13, employee: '林碧桃', amount: 300, studentId: 'S7', studentName: '钱七', payStatus: '已支付' }),
];

function makeOverview(rows: DepositCouponRow[]): DepositOverview {
  return {
    totalCoupons: rows.length,
    totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
    paid: { count: 0, amount: 0 },
    unpaid: { count: 0, amount: 0 },
    cancelled: { count: 0, amount: 0 },
    unused: { count: 0, amount: 0 },
    used: { count: 0, amount: 0 },
    linkedStudents: rows.length,
    byIntendedGrade: [],
    byPayStatus: [],
    rows,
  };
}

function renderView(props: { reportId?: number } = {}) {
  return render(<ActionListView windowRows={WINDOW_ROWS} depositOverview={makeOverview(COUPONS)} freshness="live" {...props} />);
}

function detailRows() {
  return within(screen.getByTestId('action-table')).getAllByRole('row');
}

describe('ActionListView 今日该催名单', () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchActionLogMock.mockReset().mockResolvedValue([]);
    saveActionLogMock.mockReset().mockResolvedValue(null);
    fetchActionListMock.mockReset().mockRejectedValue(new Error('no action-list server in tests'));
  });

  it('有批次号时读服务端今天的已催记录：勾选与清空都写回服务端', async () => {
    const user = userEvent.setup();
    fetchActionLogMock.mockResolvedValue([{
      reportId: 7,
      actionDate: todayKey(),
      actionKey: 'hours:id:S1:数学',
      studentId: 'S1',
      studentName: '张三',
      kind: 'hours',
      owner: '郑淼林',
      channel: null,
      note: null,
      updatedBy: 42,
      updatedAt: '2026-12-17 09:00:00',
    }]);
    saveActionLogMock.mockResolvedValue(null);
    renderView({ reportId: 7 });

    // 服务端已经记过张三的课时事项：打开就是已催，且状态行说明记录在服务端
    expect(await screen.findByRole('button', { name: '取消已催标记 张三' })).toBeInTheDocument();
    expect(fetchActionLogMock).toHaveBeenCalledWith(7, todayKey());
    expect(screen.getByText('已同步到服务端')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '标记已催 李四' }));
    expect(saveActionLogMock).toHaveBeenCalledWith(expect.objectContaining({
      reportId: 7,
      actionDate: todayKey(),
      actionKey: 'hours:id:S2:英语',
      done: true,
      studentName: '李四',
      kind: 'hours',
    }));

    saveActionLogMock.mockClear();
    await user.click(screen.getByRole('button', { name: '清空已催标记' }));
    const cleared = saveActionLogMock.mock.calls.map(call => call[0] as { actionKey: string; done: boolean });
    expect(cleared.length).toBeGreaterThan(0);
    expect(cleared.every(item => item.done === false)).toBe(true);
    expect(cleared.map(item => item.actionKey)).toContain('hours:id:S1:数学');
  });

  it('有批次号时以服务端名单为准；请求失败回落本地计算', async () => {
    fetchActionListMock.mockResolvedValueOnce({
      date: todayKey(),
      items: [{
        key: 'hours:id:S1:数学', kind: 'hours', studentKey: 'id:S1', studentName: '张三', studentId: 'S1',
        owner: '郑淼林', grade: '初二', subject: '数学', remainingHours: 4, studentStatus: '在读',
        subjectStatus: '在读', amount: null, ageDays: null, useStatus: null, alsoOther: false, rank: 0, advice: '本周内约谈续科',
      }],
      stats: { urgent5: 1, hours10: 1, hoursStudents: 1, depositCount: 0, depositAmount: 0, oldDeposits: 0, students: 1, bothStudents: 0, bothItems: 0 },
    });
    const first = renderView({ reportId: 9 });
    expect(await screen.findByText('共 1 条 · 1 名学生')).toBeInTheDocument();
    expect(fetchActionListMock).toHaveBeenCalledWith(9, todayKey());
    expect(detailRows()).toHaveLength(2);
    expect(screen.queryByText('李四')).not.toBeInTheDocument();
    first.unmount();

    renderView({ reportId: 9 });
    expect(await screen.findByText('共 4 条 · 3 名学生')).toBeInTheDocument();
  });

  it('没有批次号时只在本机记：不发请求、状态行说明仅本机', () => {
    renderView();
    expect(fetchActionLogMock).not.toHaveBeenCalled();
    expect(screen.getByText('仅本机记录')).toBeInTheDocument();
  });

  it('把课时见底与定金未付合成一张名单，>10h 的科次不进名单', () => {
    renderView();
    expect(screen.getByText('共 4 条 · 3 名学生')).toBeInTheDocument();
    expect(detailRows()).toHaveLength(5);
    expect(screen.queryByText('王五')).not.toBeInTheDocument();
    // 课时 ≤5h 排最前；定金未付排最后，且建券越久越靠前（张三 10 天在赵六 2 天之前）
    expect(detailRows()[1]).toHaveTextContent('高危 ≤5h');
    expect(detailRows()[1]).toHaveTextContent('张三');
    expect(detailRows()[3]).toHaveTextContent('张三');
    expect(detailRows()[3]).toHaveTextContent('¥500');
    expect(detailRows()[3]).toHaveTextContent('建券 10 天');
    expect(detailRows()[4]).toHaveTextContent('赵六');
    expect(detailRows()[4]).toHaveTextContent('建券 2 天');
  });

  it('两件事都有：同一学生两条线索都标出来，KPI 按人计数', async () => {
    const user = userEvent.setup();
    renderView();
    // KPI 卡与下方类型药丸同名，用卡内独有的 hint 文案定位到 KPI 卡
    const card = screen.getByText(/2 条线索/).closest('[role="button"]') as HTMLElement;
    expect(within(card).getByText('1')).toBeInTheDocument();
    expect(within(card).getByText(/2 条线索/)).toBeInTheDocument();

    await user.click(card);
    expect(screen.getByText('筛出 2 / 共 4 条')).toBeInTheDocument();
    expect(detailRows()).toHaveLength(3);
    expect(screen.getAllByText('两件事')).toHaveLength(2);
  });

  it('按负责人筛选，点学管名字只看这个人；清空筛选复位', async () => {
    const user = userEvent.setup();
    renderView();
    await user.click(screen.getByRole('button', { name: '只看郑淼林' }));
    expect(screen.getByText('筛出 3 / 共 4 条')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText('共 4 条 · 3 名学生')).toBeInTheDocument();
  });

  it('复制名单按负责人分组，只带当前筛选结果', async () => {
    // 先 setup 再接管 clipboard：userEvent.setup() 会替换 navigator.clipboard
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderView();

    // 用 KPI 卡独有 hint 定位（药丸按钮「定金待收 2」同名）
    await user.click(screen.getByText(/¥1,500 未支付/).closest('[role="button"]') as HTMLElement);
    await user.click(screen.getByRole('button', { name: /复制名单/ }));

    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0] as string;
    const lines = text.split('\n');
    expect(lines[0]).toContain('今日该催名单');
    expect(lines[0]).toContain('共 2 条 / 2 名学生');
    expect(text).toContain('【郑淼林】2 条');
    expect(text).toContain('张三（初二） · 定金 ¥500 未支付（建券 10 天）');
    expect(text).not.toContain('李四');
  });

  it('标记已催：行置灰、可只看未催、也能一次清空', async () => {
    const user = userEvent.setup();
    renderView();

    await user.click(screen.getAllByRole('button', { name: '标记已催 张三' })[0]);
    expect(screen.getByRole('button', { name: '取消已催标记 张三' })).toBeInTheDocument();
    // 只写当天这一条，隔天读的时候会被丢掉
    expect(Object.keys(JSON.parse(window.localStorage.getItem('renewal.action.contacted.v1') ?? '{}'))).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /只看未催/ }));
    expect(screen.getByText('筛出 3 / 共 4 条')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清空已催标记' }));
    expect(screen.getByText('筛出 4 / 共 4 条')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '标记已催 张三' })).toHaveLength(2);
  });

  it('已催标记写进 localStorage，关掉页面再打开仍在', async () => {
    const user = userEvent.setup();
    const first = renderView();
    const buttons = screen.getAllByRole('button', { name: '标记已催 李四' });
    await user.click(buttons[0]);
    first.unmount();

    renderView();
    expect(screen.getByRole('button', { name: '取消已催标记 李四' })).toBeInTheDocument();
  });
});
