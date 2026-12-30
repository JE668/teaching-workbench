import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FulfillmentMapView, { FULFILLMENT_SESSION_CSV_COLUMNS } from './FulfillmentMapView';
import {
  fetchFulfillmentMap,
  type FulfillmentCell,
  type FulfillmentCellState,
  type FulfillmentCounts,
  type FulfillmentMap,
  type FulfillmentMapResponse,
  type FulfillmentRow,
  type FulfillmentSession,
  type FulfillmentSessionState,
} from '../../lib/fulfillmentMap';
import { downloadCsv } from '../../lib/exportCsv';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});
vi.mock('../../lib/fulfillmentMap', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/fulfillmentMap')>();
  return { ...actual, fetchFulfillmentMap: vi.fn() };
});

function counts(partial: Partial<FulfillmentCounts>): FulfillmentCounts {
  return {
    scheduledSessions: 0,
    scheduledHours: 0,
    dueSessions: 0,
    dueHours: 0,
    attendedSessions: 0,
    attendedHours: 0,
    chargedSessions: 0,
    chargedHours: 0,
    pendingChargeSessions: 0,
    pendingChargeHours: 0,
    overdueSessions: 0,
    overdueHours: 0,
    overdueAttendanceSessions: 0,
    overdueConfirmSessions: 0,
    pendingTodaySessions: 0,
    upcomingSessions: 0,
    upcomingHours: 0,
    missingDurationSessions: 0,
    ...partial,
  };
}
function cell(
  weekStart: string,
  status: FulfillmentCellState,
  partial: Partial<FulfillmentCounts> = {},
): FulfillmentCell {
  return { weekStart, weekEnd: weekStart === '2026-12-07' ? '2026-12-13' : '2026-12-20', ...counts(partial), status };
}
function session(
  id: number,
  date: string,
  state: FulfillmentSessionState,
  hoursValue: number | null,
): FulfillmentSession {
  const attended = state === 'fulfilled' || state === 'pending_charge';
  return {
    id,
    courseId: 'C' + id,
    date,
    time: hoursValue === null ? null : '09:00 - 11:00',
    hours: hoursValue,
    attended,
    charged: state === 'fulfilled',
    paidAt: attended ? date + 'T12:00:00' : null,
    teacherName: '老师甲',
    teachStatus: null,
    teacherSubmitted: !['overdue_attendance', 'pending_today', 'scheduled'].includes(state),
    state,
  };
}
const ZHANG_SESSIONS = [
  session(1, '2026-12-08', 'overdue_attendance', 2),
  session(2, '2026-12-09', 'overdue_confirm', 2),
  session(3, '2026-12-15', 'pending_charge', 1),
  session(4, '2026-12-16', 'pending_today', 2),
  session(5, '2026-12-19', 'scheduled', 2),
];
const ROWS: FulfillmentRow[] = [
  {
    key: 'S1|数学',
    studentKey: 'S1',
    studentId: 'S1',
    studentName: '张三',
    subject: '数学',
    grade: '高一',
    manager: '林学管',
    productTypes: ['1对1'],
    status: 'overdue',
    lastScheduledDate: '2026-12-19',
    monthClosing: false,
    sessions: ZHANG_SESSIONS,
    cells: [
      cell('2026-12-07', 'overdue', {
        scheduledSessions: 2,
        scheduledHours: 4,
        dueSessions: 2,
        dueHours: 4,
        overdueSessions: 2,
        overdueHours: 4,
        overdueAttendanceSessions: 1,
        overdueConfirmSessions: 1,
      }),
      cell('2026-12-14', 'pending_charge', {
        scheduledSessions: 3,
        scheduledHours: 5,
        dueSessions: 2,
        dueHours: 3,
        attendedSessions: 1,
        attendedHours: 1,
        pendingChargeSessions: 1,
        pendingChargeHours: 1,
        pendingTodaySessions: 1,
        upcomingSessions: 1,
        upcomingHours: 2,
      }),
    ],
    ...counts({
      scheduledSessions: 5,
      scheduledHours: 9,
      dueSessions: 4,
      dueHours: 7,
      attendedSessions: 1,
      attendedHours: 1,
      pendingChargeSessions: 1,
      pendingChargeHours: 1,
      overdueSessions: 2,
      overdueHours: 4,
      overdueAttendanceSessions: 1,
      overdueConfirmSessions: 1,
      pendingTodaySessions: 1,
      upcomingSessions: 1,
      upcomingHours: 2,
    }),
  },
  {
    key: 'S2|英语',
    studentKey: 'S2',
    studentId: 'S2',
    studentName: '李四',
    subject: '英语',
    grade: '初三',
    manager: '周学管',
    productTypes: ['1对多'],
    status: 'fulfilled',
    lastScheduledDate: '2026-12-15',
    monthClosing: true,
    sessions: [session(6, '2026-12-15', 'fulfilled', 2)],
    cells: [
      cell('2026-12-07', 'no_class'),
      cell('2026-12-14', 'fulfilled', {
        scheduledSessions: 1,
        scheduledHours: 2,
        dueSessions: 1,
        dueHours: 2,
        attendedSessions: 1,
        attendedHours: 2,
        chargedSessions: 1,
        chargedHours: 2,
      }),
    ],
    ...counts({
      scheduledSessions: 1,
      scheduledHours: 2,
      dueSessions: 1,
      dueHours: 2,
      attendedSessions: 1,
      attendedHours: 2,
      chargedSessions: 1,
      chargedHours: 2,
    }),
  },
  {
    key: 'S3|物理',
    studentKey: 'S3',
    studentId: 'S3',
    studentName: '王五',
    subject: '物理',
    grade: '高一',
    manager: '林学管',
    productTypes: ['1对1'],
    status: 'in_progress',
    lastScheduledDate: '2026-12-20',
    monthClosing: false,
    sessions: [session(7, '2026-12-15', 'fulfilled', 2), session(8, '2026-12-20', 'scheduled', 2)],
    cells: [
      cell('2026-12-07', 'no_class'),
      cell('2026-12-14', 'in_progress', {
        scheduledSessions: 2,
        scheduledHours: 4,
        dueSessions: 1,
        dueHours: 2,
        attendedSessions: 1,
        attendedHours: 2,
        chargedSessions: 1,
        chargedHours: 2,
        upcomingSessions: 1,
        upcomingHours: 2,
      }),
    ],
    ...counts({
      scheduledSessions: 2,
      scheduledHours: 4,
      dueSessions: 1,
      dueHours: 2,
      attendedSessions: 1,
      attendedHours: 2,
      chargedSessions: 1,
      chargedHours: 2,
      upcomingSessions: 1,
      upcomingHours: 2,
    }),
  },
  {
    key: 'S4|化学',
    studentKey: 'S4',
    studentId: 'S4',
    studentName: '赵六',
    subject: '化学',
    grade: '初三',
    manager: '周学管',
    productTypes: [],
    status: 'overdue',
    lastScheduledDate: '2026-12-10',
    monthClosing: false,
    sessions: [session(9, '2026-12-10', 'overdue_attendance', null)],
    cells: [
      cell('2026-12-07', 'overdue', {
        scheduledSessions: 1,
        dueSessions: 1,
        overdueSessions: 1,
        overdueAttendanceSessions: 1,
        missingDurationSessions: 1,
      }),
      cell('2026-12-14', 'no_class'),
    ],
    ...counts({
      scheduledSessions: 1,
      dueSessions: 1,
      overdueSessions: 1,
      overdueAttendanceSessions: 1,
      missingDurationSessions: 1,
    }),
  },
];
const MAP: FulfillmentMap = {
  month: '2026-12',
  monthStart: '2026-12-01',
  monthEnd: '2026-12-31',
  snapshotDate: '2026-12-16',
  fetchedAt: '2026-12-16T08:00:00.000Z',
  asOf: '2026-12-16',
  weeks: [
    { weekStart: '2026-12-07', weekEnd: '2026-12-13', label: '12-07–12-13' },
    { weekStart: '2026-12-14', weekEnd: '2026-12-20', label: '12-14–12-20' },
  ],
  rows: ROWS,
  stats: {
    ...counts({
      scheduledSessions: 9,
      scheduledHours: 15,
      dueSessions: 7,
      dueHours: 11,
      attendedSessions: 3,
      attendedHours: 5,
      chargedSessions: 2,
      chargedHours: 4,
      pendingChargeSessions: 1,
      pendingChargeHours: 1,
      overdueSessions: 3,
      overdueHours: 4,
      overdueAttendanceSessions: 2,
      overdueConfirmSessions: 1,
      pendingTodaySessions: 1,
      upcomingSessions: 2,
      upcomingHours: 4,
      missingDurationSessions: 1,
    }),
    pairs: 4,
    students: 4,
    issuePairs: 2,
    closingPairs: 1,
    chargedRatePct: 36.36,
  },
  notes: ['口径：只统计已经安排的课次，没排课不在这里。', '逐节小时不等同财务月结课消。'],
};
const RESPONSE: FulfillmentMapResponse = {
  map: MAP,
  months: [
    { month: '2026-12', snapshotDate: '2026-12-16', rows: 9 },
    { month: '2026-11', snapshotDate: '2026-11-30', rows: 6 },
  ],
};
const row = (key: string) => screen.queryByTestId('fulfillment-row-' + key);
describe('FulfillmentMapView 排课—考勤—扣费履约地图', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
    vi.mocked(fetchFulfillmentMap).mockReset();
    vi.mocked(fetchFulfillmentMap).mockResolvedValue(RESPONSE);
  });

  it('展示快照与观察基准日、五张KPI及学生×科目×自然周矩阵', async () => {
    render(<FulfillmentMapView />);
    expect(screen.getByRole('status').textContent).toContain('正在汇总逐节课');
    expect(await screen.findByRole('heading', { name: '排课—考勤—扣费履约地图' })).toBeTruthy();
    const monthSelect = screen.getByLabelText('履约月份') as HTMLSelectElement;
    expect(monthSelect.options[monthSelect.selectedIndex].textContent).toContain('快照 2026-12-16');
    expect(screen.getByTestId('fulfillment-snapshot').textContent).toContain('2026-12-16');
    expect(screen.getByTestId('fulfillment-asof').textContent).toContain('2026-12-16');
    expect(screen.getByTestId('fulfillment-kpi-charged').textContent).toContain(
      '4h2/7 节已达应履约 · 应履约 11h · 按小时扣率 36.36%',
    );
    expect(screen.getByTestId('fulfillment-kpi-pending-charge').textContent).toContain('1 节1h · 已考勤、尚未扣费');
    expect(screen.getByTestId('fulfillment-kpi-overdue').textContent).toContain('3 节4h · 老师待考勤 2 · 学管待确认 1');
    expect(screen.getByTestId('fulfillment-kpi-today').textContent).toContain(
      '1 节基准日 2026-12-16 未确认 · 另有 2 节未来待上 4h',
    );
    expect(screen.getByTestId('fulfillment-kpi-closing').textContent).toContain('1 个科次');
    expect(screen.getByRole('note').textContent).toContain('有 1 节课程时间段无法解析');
    expect(screen.getAllByRole('columnheader').some((th) => th.textContent === '12-07–12-13')).toBe(true);
    const zh = row('S1|数学')!;
    expect(zh.textContent).toContain('张三');
    expect(zh.textContent).toContain('高一');
    expect(zh.textContent).toContain('逾期未结');
    expect(zh.textContent).toContain('林学管');
    expect(zh.textContent).toContain('逾期 2 节 · 4h');
    expect(zh.textContent).toContain('待扣 1 节 · 1h');
    const li = row('S2|英语')!;
    expect(li.textContent).toContain('本月收尾');
    expect(li.textContent).toContain('已扣 1 节 · 2h');
    expect(row('S3|物理')!.textContent).toContain('履约中');
    expect(screen.getByText(/筛出 4 \/ 共 4 个科次/)).toBeTruthy();
    expect(screen.getByText('口径：只统计已经安排的课次，没排课不在这里。')).toBeTruthy();
  });

  it('点 KPI 交叉筛选含该问题的科次，再点恢复；下拉也能筛到履约中', async () => {
    const user = userEvent.setup();
    render(<FulfillmentMapView />);
    await screen.findByTestId('fulfillment-row-S1|数学');
    const overdue = screen.getByTestId('fulfillment-kpi-overdue');
    await user.click(overdue);
    expect(row('S1|数学')).toBeTruthy();
    expect(row('S4|化学')).toBeTruthy();
    expect(row('S2|英语')).toBeNull();
    expect(row('S3|物理')).toBeNull();
    expect(overdue.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(/筛出 2 \/ 共 4 个科次（已筛选）/)).toBeTruthy();
    await user.click(screen.getByTestId('fulfillment-kpi-pending-charge'));
    expect(row('S1|数学')).toBeTruthy();
    expect(row('S4|化学')).toBeNull();
    expect(screen.getByTestId('fulfillment-kpi-overdue').getAttribute('aria-pressed')).toBe('false');
    await user.selectOptions(screen.getByLabelText('按履约状态筛选'), 'in_progress');
    expect(row('S3|物理')).toBeTruthy();
    expect(row('S1|数学')).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(row('S2|英语')).toBeTruthy();
    expect(screen.getByText(/筛出 4 \/ 共 4 个科次/)).toBeTruthy();
  });

  it('搜索、学管、科目可组合筛选，无结果时能一次清空', async () => {
    const user = userEvent.setup();
    render(<FulfillmentMapView />);
    await screen.findByTestId('fulfillment-row-S1|数学');
    await user.selectOptions(screen.getByLabelText('按学管筛选'), '林学管');
    expect(row('S1|数学')).toBeTruthy();
    expect(row('S3|物理')).toBeTruthy();
    expect(row('S2|英语')).toBeNull();
    await user.selectOptions(screen.getByLabelText('按科目筛选'), '物理');
    expect(row('S3|物理')).toBeTruthy();
    expect(row('S1|数学')).toBeNull();
    expect(screen.getByText(/筛出 1 \/ 共 4 个科次/)).toBeTruthy();
    await user.type(screen.getByLabelText('搜索履约学生'), '不存在');
    expect(screen.getByText('当前筛选下没有科次。')).toBeTruthy();
    expect(screen.getByText(/筛出 0 \/ 共 4 个科次/)).toBeTruthy();
    const clearButtons = screen.getAllByRole('button', { name: '清空筛选' });
    await user.click(clearButtons[clearButtons.length - 1]);
    expect(row('S1|数学')).toBeTruthy();
    expect((screen.getByLabelText('搜索履约学生') as HTMLInputElement).value).toBe('');
  });

  it('展开逐节明细查看考勤与扣费证据，收尾科次同样明确标出不是合同结课', async () => {
    const user = userEvent.setup();
    render(<FulfillmentMapView />);
    await screen.findByTestId('fulfillment-row-S1|数学');
    const toggle = screen.getByRole('button', { name: '展开 张三 数学 逐节明细' });
    expect(toggle.textContent).toBe('5 节');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    const detail = screen.getByTestId('fulfillment-detail-S1|数学');
    expect(within(detail).getByText('共 5 节 · 9h；缺时长 0 节')).toBeTruthy();
    for (const text of ['逾期未考勤', '逾期 · 待学管确认', '已考勤待扣费', '今日待确认', '待上'])
      expect(within(detail).getAllByText(text).length).toBeGreaterThan(0);
    expect(within(detail).getByText('C3')).toBeTruthy();
    expect(within(detail).getAllByText('2026-12-15 12:00').length).toBe(1);
    expect(within(detail).getAllByText('09:00 - 11:00').length).toBe(5);
    await user.click(screen.getByRole('button', { name: '收起 张三 数学 逐节明细' }));
    expect(screen.queryByTestId('fulfillment-detail-S1|数学')).toBeNull();
    await user.click(screen.getByRole('button', { name: '展开 赵六 化学 逐节明细' }));
    const missing = screen.getByTestId('fulfillment-detail-S4|化学');
    expect(within(missing).getByText('时长未知')).toBeTruthy();
    expect(within(missing).getByText(/缺时长 1 节/)).toBeTruthy();
    const closing = screen.getByTitle('只表示截至基准日已安排课程均已扣清且此后无排课，不是合同结课');
    expect(closing.textContent).toBe('本月收尾');
  });

  it('导出当前筛选后的逐节明细 CSV，不把未显示的学生混入', async () => {
    const user = userEvent.setup();
    render(<FulfillmentMapView />);
    await screen.findByTestId('fulfillment-row-S1|数学');
    await user.selectOptions(screen.getByLabelText('按学管筛选'), '周学管');
    await user.click(screen.getByRole('button', { name: '导出逐节明细 CSV' }));
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [filename, columns, exported] = vi.mocked(downloadCsv).mock.calls[0];
    expect(filename).toBe('履约地图-2026-12-2026-12-16-筛选结果');
    expect(columns).toBe(FULFILLMENT_SESSION_CSV_COLUMNS);
    const rowsOut = exported as Array<{ row: FulfillmentRow; session: FulfillmentSession }>;
    expect(rowsOut.map((item) => item.session.id)).toEqual([6, 9]);
    expect(columns.find((column) => column.label === '课时(小时)')!.value(rowsOut[1])).toBeNull();
    expect(columns.find((column) => column.label === '已确认考勤')!.value(rowsOut[0])).toBe('是');
    expect(columns.find((column) => column.label === '履约状态')!.value(rowsOut[1])).toBe('逾期未考勤');
    expect(columns.find((column) => column.label === '本月收尾科次')!.value(rowsOut[0])).toBe(
      '是（仅本月已安排课程均已扣清）',
    );
    expect(columns.find((column) => column.label === '本月收尾科次')!.value(rowsOut[1])).toBe('否');
  });

  it('切换月份与观察基准日重新请求，失败可重试；没有任何快照有明确空态', async () => {
    const user = userEvent.setup();
    const nov = { ...MAP, month: '2026-11', snapshotDate: '2026-11-30', asOf: '2026-11-30' };
    vi.mocked(fetchFulfillmentMap)
      .mockResolvedValueOnce(RESPONSE)
      .mockResolvedValueOnce({ map: nov, months: RESPONSE.months })
      .mockResolvedValueOnce({ map: nov, months: RESPONSE.months });
    render(<FulfillmentMapView />);
    await screen.findByTestId('fulfillment-row-S1|数学');
    await user.selectOptions(screen.getByLabelText('履约月份'), '2026-11');
    await waitFor(() => expect(fetchFulfillmentMap).toHaveBeenLastCalledWith('2026-11', undefined));
    await waitFor(() => expect(screen.getByTestId('fulfillment-asof')).toHaveTextContent('2026-11-30'));
    fireEvent.change(screen.getByLabelText('履约观察基准日'), { target: { value: '2026-11-10' } });
    await waitFor(() => expect(fetchFulfillmentMap).toHaveBeenLastCalledWith('2026-11', '2026-11-10'));
    vi.mocked(fetchFulfillmentMap).mockRejectedValueOnce(new Error('逐节考勤读取失败'));
    await user.click(screen.getByRole('button', { name: '刷新' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('逐节考勤读取失败');
    expect(screen.getByTestId('fulfillment-row-S1|数学')).toBeTruthy();
    vi.mocked(fetchFulfillmentMap).mockResolvedValue({ map: null, months: [] });
    await user.click(screen.getByRole('button', { name: '重新读取履约地图' }));
    expect(await screen.findByText('还没有逐节考勤快照')).toBeTruthy();
  });
});
