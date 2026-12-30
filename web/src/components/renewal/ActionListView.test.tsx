import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ActionListView from './ActionListView';
import type { ActionListItem } from '../../lib/renewalActionList';

const {
  fetchActionLogMock,
  saveActionLogMock,
  fetchActionListMock,
  fetchActionLedgerMock,
  saveActionLedgerMock,
  dossierMock,
} = vi.hoisted(() => ({
  dossierMock: vi.fn(),
  fetchActionLogMock: vi.fn(),
  saveActionLogMock: vi.fn(),
  fetchActionListMock: vi.fn(),
  fetchActionLedgerMock: vi.fn(),
  saveActionLedgerMock: vi.fn(),
}));
vi.mock('../../lib/renewalActionList', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/renewalActionList')>();
  return { ...actual, fetchActionList: (...args: unknown[]) => fetchActionListMock(...args) };
});
vi.mock('../../lib/studentDossier', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/studentDossier')>();
  return { ...actual, fetchStudentDossier: (...args: unknown[]) => dossierMock(...args) };
});
const { downloadPendingSheetPngMock } = vi.hoisted(() => ({ downloadPendingSheetPngMock: vi.fn() }));
vi.mock('../../lib/exportImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportImage')>();
  return { ...actual, downloadPendingSheetPng: (...args: unknown[]) => downloadPendingSheetPngMock(...args) };
});
vi.mock('../../lib/renewalActionLog', () => ({
  fetchActionLog: (...args: unknown[]) => fetchActionLogMock(...args),
  saveActionLog: (...args: unknown[]) => saveActionLogMock(...args),
}));
vi.mock('../../lib/renewalActionLedger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/renewalActionLedger')>();
  return {
    ...actual,
    fetchActionLedger: (...args: unknown[]) => fetchActionLedgerMock(...args),
    saveActionLedger: (...args: unknown[]) => saveActionLedgerMock(...args),
  };
});

function todayKey(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}
function makeItem(overrides: Partial<ActionListItem> = {}): ActionListItem {
  return {
    key: 'hours:id:S1',
    kind: 'hours',
    studentKey: 'id:S1',
    studentName: '张三',
    studentId: 'S1',
    owner: '郑淼林',
    grade: '初二',
    subject: '数学',
    remainingHours: 4,
    planHours: 4,
    afterHours: 0,
    studentStatus: '在读',
    alsoOther: true,
    rank: 0,
    riskReason: '本周排完就归零',
    advice: '立即约谈续费',
    ...overrides,
  };
}
const ITEMS: ActionListItem[] = [
  makeItem(),
  makeItem({
    key: 'noPlan:id:S1',
    kind: 'noPlan',
    subject: null,
    remainingHours: 8,
    planHours: 6,
    afterHours: null,
    rank: 1,
    riskReason: '上周有课、本周未排',
    advice: '确认本周排课',
  }),
  makeItem({
    key: 'unrenewed:id:S2',
    kind: 'unrenewed',
    studentKey: 'id:S2',
    studentName: '李四',
    studentId: 'S2',
    owner: '林碧桃',
    grade: '初三',
    subject: '英语',
    remainingHours: null,
    planHours: null,
    afterHours: null,
    alsoOther: false,
    rank: 2,
    riskReason: '续生率未续',
    advice: '本周约谈续费',
  }),
  makeItem({
    key: 'noPlan:id:S3',
    kind: 'noPlan',
    studentKey: 'id:S3',
    studentName: '王五',
    studentId: 'S3',
    grade: '初一',
    subject: '数学',
    remainingHours: 20,
    planHours: 8,
    afterHours: null,
    alsoOther: false,
    rank: 1,
    riskReason: '上周有课、本周未排',
    advice: '补上本周排课',
  }),
];
function serverList(items = ITEMS) {
  return {
    date: todayKey(),
    items,
    stats: {
      total: items.length,
      students: 3,
      urgent: 1,
      classToday: 0,
      hours: 1,
      hoursRunout: 1,
      unrenewed: 1,
      noPlan: 2,
      multiStudents: 1,
      multiItems: 2,
    },
  };
}
function ledgerPayload(
  records: {
    actionKey: string;
    studentName: string;
    status: 'pending' | 'contacted' | 'scheduled' | 'closed';
    assignee?: string | null;
    channel?: string | null;
    note?: string | null;
    nextFollowDate?: string | null;
    autoClosed?: boolean;
  }[] = [],
) {
  const closed = records.filter((record) => record.status === 'closed').length;
  return {
    reportId: 7,
    date: todayKey(),
    records: records.map((record) => ({
      sourceReportId: 7,
      actionDate: todayKey(),
      studentId: 'S1',
      kind: 'hours',
      owner: '郑淼林',
      assignee: null,
      channel: null,
      note: null,
      nextFollowDate: null,
      lastVerifiedDate: null,
      lastVerifiedReportId: null,
      autoClosed: false,
      closeReason: null,
      closedAt: null,
      openedAt: todayKey() + ' 09:00:00',
      updatedAt: todayKey() + ' 09:00:00',
      ...record,
    })),
    summary: {
      total: records.length,
      open: records.length - closed,
      pending: 0,
      contacted: 0,
      scheduled: 0,
      closed,
      autoClosed: records.filter((record) => record.autoClosed).length,
      overdue: 0,
      dueToday: 0,
      closureRate: records.length > 0 ? Math.round((closed / records.length) * 1000) / 10 : 0,
      trackedCurrent: records.length,
      currentItems: 4,
    },
  };
}
function renderView(reportId: number | null) {
  // 页面里有一条去教学服务待办的 Link，没有 Router 会直接抛错
  return render(
    <MemoryRouter>
      <ActionListView reportId={reportId} freshness="live" />
    </MemoryRouter>,
  );
}
function detailRows() {
  return within(screen.getByTestId('action-table')).getAllByRole('row');
}

describe('ActionListView 今日行动：服务端事实名单与催办', () => {
  beforeEach(() => {
    window.localStorage.clear();
    downloadPendingSheetPngMock.mockReset();
    fetchActionLogMock.mockReset().mockResolvedValue([]);
    saveActionLogMock.mockReset().mockResolvedValue(null);
    fetchActionListMock.mockReset().mockResolvedValue(serverList());
    fetchActionLedgerMock.mockReset().mockResolvedValue(ledgerPayload());
    saveActionLedgerMock.mockReset();
    dossierMock.mockReset();
  });

  it('没有批次时不生成推测名单；服务端成功返回才列出真实三类事项', async () => {
    const first = renderView(null);
    expect(screen.getByText('选择统计月后查看今日行动')).toBeInTheDocument();
    expect(fetchActionListMock).not.toHaveBeenCalled();
    first.unmount();
    renderView(9);
    expect(screen.getByRole('status')).toHaveTextContent('正在生成今日行动');
    expect(await screen.findByText('共 4 条 · 3 名学生')).toBeInTheDocument();
    expect(fetchActionListMock).toHaveBeenCalledWith(9, todayKey(), 5);
    expect(detailRows()).toHaveLength(5);
    expect(detailRows()[1]).toHaveTextContent('紧急');
    expect(detailRows()[1]).toHaveTextContent('本周排完就归零');
    expect(detailRows()[1]).toHaveTextContent('立即约谈续费');
    expect(screen.queryByText(/定金待收/)).not.toBeInTheDocument();
    expect(screen.getByTestId('action-summary-table')).toHaveTextContent('郑淼林');
  });

  it('请求失败显示错误且没有旧窗口或定金兜底；重试后恢复名单', async () => {
    const user = userEvent.setup();
    fetchActionListMock.mockRejectedValueOnce(new Error('offline'));
    renderView(9);
    expect(await screen.findByText('今日行动加载失败')).toBeInTheDocument();
    expect(screen.queryByText('张三')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新加载' }));
    expect(await screen.findByText('共 4 条 · 3 名学生')).toBeInTheDocument();
    expect(fetchActionListMock).toHaveBeenCalledTimes(2);
  });

  it('多类行动按学生合并标记；按负责人筛选后清空恢复全部', async () => {
    const user = userEvent.setup();
    renderView(9);
    await screen.findByText('共 4 条 · 3 名学生');
    const multi = screen.getByText(/1 名学生 · 跨类型线索今天先打/).closest('[role="button"]') as HTMLElement;
    await user.click(multi);
    expect(screen.getByText('筛出 2 / 共 4 条')).toBeInTheDocument();
    expect(detailRows()).toHaveLength(3);
    const actionTable = within(screen.getByTestId('action-table'));
    expect(actionTable.getByText('还涉及：未排课')).toBeInTheDocument();
    expect(actionTable.getByText('还涉及：本周即将结课')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '只看郑淼林' }));
    expect(screen.getByText('筛出 2 / 共 4 条')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText('共 4 条 · 3 名学生')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '只看郑淼林' }));
    expect(screen.getByText('筛出 3 / 共 4 条')).toBeInTheDocument();
  });

  it('复制名单按负责人分组，只包含当前筛选结果及风险建议', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderView(9);
    await screen.findByText('共 4 条 · 3 名学生');
    await user.click(screen.getByText(/1 名学生 · 跨类型线索今天先打/).closest('[role="button"]') as HTMLElement);
    await user.click(screen.getByRole('button', { name: '复制名单' }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0] as string;
    expect(text.split('\n')[0]).toContain('今日行动名单');
    expect(text).toContain('共 2 条 / 1 名学生');
    expect(text).toContain('【郑淼林】2 条');
    expect(text).toContain('张三（初二） · 本周即将结课');
    expect(text).toContain('风险：本周排完就归零 → 建议：立即约谈续费');
    expect(text).not.toContain('李四');
    expect(text).not.toContain('王五');
  });

  it('今天上课并入所有学生的统一行动表，不单列 KPI 或类型标签，复制保留今日课时口径', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    fetchActionListMock.mockResolvedValue(
      serverList([
        makeItem({
          key: 'classToday:id:S1',
          kind: 'classToday',
          remainingHours: null,
          planHours: 3.5,
          afterHours: null,
          alsoOther: false,
          rank: 1,
          subject: '数学、物理',
          riskReason: '今天有 2 次课，共 3.5h（数学、物理）',
          advice: '上课前确认到课安排',
        }),
      ]),
    );
    renderView(9);
    expect(await screen.findByText('共 0 条 · 0 名学生')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^今天上课 \d+/ })).not.toBeInTheDocument();
    expect(screen.queryByText('今天有 2 次课，共 3.5h（数学、物理）')).not.toBeInTheDocument();
    expect(screen.getByText(/今天只有上课提醒，已默认收起/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制名单' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '显示今天上课（1）' }));
    expect(screen.getByText('共 1 条 · 1 名学生')).toBeInTheDocument();
    expect(detailRows()[1]).toHaveTextContent('今天上课');
    expect(detailRows()[1]).toHaveTextContent('今天有 2 次课，共 3.5h（数学、物理）');
    await user.click(screen.getByRole('button', { name: '复制名单' }));
    expect(writeText.mock.calls[0][0]).toContain('今天上课 · 数学、物理 · 今天排 3.5h');
    await user.click(screen.getByRole('button', { name: '隐藏今天上课（1）' }));
    expect(screen.getByText('共 0 条 · 0 名学生')).toBeInTheDocument();
  });

  it('勾选写回服务端；按天缓存、只看未催、清空，并在重新打开后保留当天标记', async () => {
    const user = userEvent.setup();
    saveActionLogMock.mockReset().mockResolvedValue(null);
    const first = renderView(7);
    await screen.findByText('共 4 条 · 3 名学生');
    await user.click(screen.getAllByRole('button', { name: '标记已催 张三' })[0]);
    expect(screen.getByRole('button', { name: '取消已催标记 张三' })).toBeInTheDocument();
    expect(saveActionLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reportId: 7,
        actionDate: todayKey(),
        actionKey: 'hours:id:S1',
        done: true,
        studentName: '张三',
        kind: 'hours',
      }),
    );
    expect(Object.keys(JSON.parse(window.localStorage.getItem('renewal.action.contacted.v1') ?? '{}'))).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /只看未催/ }));
    expect(screen.getByText('筛出 3 / 共 4 条')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空已催标记' }));
    expect(screen.getByText('筛出 4 / 共 4 条')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '标记已催 张三' })).toHaveLength(2);
    expect(saveActionLogMock.mock.calls.some((call) => (call[0] as { done: boolean }).done === false)).toBe(true);
    first.unmount();
    const second = renderView(7);
    await screen.findByText('共 4 条 · 3 名学生');
    await user.click(screen.getAllByRole('button', { name: '标记已催 李四' })[0]);
    second.unmount();
    renderView(7);
    expect(await screen.findByRole('button', { name: '取消已催标记 李四' })).toBeInTheDocument();
  });

  it('有批次时读取服务端今天的记录，状态行标明同步；无记录时仅本机', async () => {
    const user = userEvent.setup();
    fetchActionListMock.mockResolvedValue(serverList());
    fetchActionLogMock.mockResolvedValueOnce([
      {
        reportId: 7,
        actionDate: todayKey(),
        actionKey: 'hours:id:S1',
        studentId: 'S1',
        studentName: '张三',
        kind: 'hours',
        owner: '郑淼林',
        channel: null,
        note: null,
        updatedBy: 42,
        updatedAt: '2026-12-17 09:00:00',
      },
    ]);
    const first = renderView(7);
    expect(await screen.findByRole('button', { name: '取消已催标记 张三' })).toBeInTheDocument();
    expect(fetchActionLogMock).toHaveBeenCalledWith(7, todayKey());
    expect(screen.getByText('已同步到服务端')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空已催标记' }));
    expect(saveActionLogMock).toHaveBeenCalledWith(expect.objectContaining({ actionKey: 'hours:id:S1', done: false }));
    first.unmount();
    fetchActionLogMock.mockRejectedValueOnce(new Error('offline'));
    renderView(7);
    expect(await screen.findByText('仅本机记录')).toBeInTheDocument();
  });

  it('闭环台账显示汇总；可在行内登记状态、负责人、渠道、下次跟进与备注，保存后重新读取', async () => {
    const user = userEvent.setup();
    const record = {
      actionKey: 'hours:id:S1',
      studentName: '张三',
      status: 'scheduled' as const,
      assignee: '王学管',
      channel: 'wechat',
      note: '周六面谈',
      nextFollowDate: '2099-01-01',
      autoClosed: false,
    };
    fetchActionLedgerMock
      .mockReset()
      .mockResolvedValueOnce(ledgerPayload([]))
      .mockResolvedValueOnce(ledgerPayload([record]));
    saveActionLedgerMock.mockResolvedValueOnce(record);
    renderView(7);
    await screen.findByText('共 4 条 · 3 名学生');
    expect(await screen.findByTestId('ledger-total')).toHaveTextContent('0');
    expect(screen.getByTestId('ledger-rate')).toHaveTextContent('0%');
    await user.click(screen.getAllByRole('button', { name: '跟进记录 张三' })[0]);
    const editor = screen.getByTestId('action-ledger-editor');
    await user.selectOptions(within(editor).getByLabelText('跟进状态'), 'scheduled');
    const assignee = within(editor).getByLabelText('跟进负责人');
    await user.clear(assignee);
    await user.type(assignee, '王学管');
    await user.selectOptions(within(editor).getByLabelText('跟进渠道'), 'wechat');
    await user.type(within(editor).getByLabelText('下次跟进日期'), '2099-01-01');
    await user.type(within(editor).getByLabelText('跟进备注'), '周六面谈');
    await user.click(within(editor).getByRole('button', { name: '保存跟进' }));
    expect(saveActionLedgerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reportId: 7,
        date: todayKey(),
        actionKey: 'hours:id:S1',
        status: 'scheduled',
        assignee: '王学管',
        channel: 'wechat',
        nextFollowDate: '2099-01-01',
        note: '周六面谈',
      }),
    );
    expect(await screen.findByTestId('ledger-total')).toHaveTextContent('1');
    expect(fetchActionLedgerMock).toHaveBeenCalledTimes(2);
    expect(
      screen.getAllByRole('button', { name: '跟进记录 张三' }).some((button) => button.textContent?.includes('已约定')),
    ).toBe(true);
    expect(screen.queryByTestId('action-ledger-editor')).not.toBeInTheDocument();
  });

  it('流失科次按学生×科目进入今日行动，沉默与低效可筛选，待核实留在雷达不混入', async () => {
    const user = userEvent.setup();
    const churn = [
      makeItem({
        key: 'churn:silent:id:S4|math',
        kind: 'churn',
        studentKey: 'id:S4',
        studentId: 'S4',
        studentName: '甲同学',
        owner: '林碧桃',
        subject: '数学',
        remainingHours: 12,
        planHours: null,
        afterHours: null,
        alsoOther: false,
        rank: 0,
        riskReason: '连续两个完整周已扣费 0h，且本周、下周均无有效排课',
        advice: '补排正式课',
      }),
      makeItem({
        key: 'churn:low:id:S5|english',
        kind: 'churn',
        studentKey: 'id:S5',
        studentId: 'S5',
        studentName: '乙同学',
        owner: '郑淼林',
        subject: '英语',
        remainingHours: 3,
        planHours: null,
        afterHours: null,
        alsoOther: false,
        rank: 1,
        riskReason: '上上周 0h、上周 1h，均低于2h；已排课',
        advice: '复盘出勤与课消',
      }),
    ];
    fetchActionListMock.mockResolvedValueOnce({
      date: todayKey(),
      items: churn,
      stats: {
        total: 2,
        students: 2,
        urgent: 1,
        classToday: 0,
        hours: 0,
        hoursRunout: 0,
        unrenewed: 0,
        noPlan: 0,
        churn: 2,
        multiStudents: 0,
        multiItems: 0,
      },
    });
    fetchActionLedgerMock.mockResolvedValueOnce(
      ledgerPayload([{ actionKey: churn[0].key, studentName: '甲同学', status: 'closed', autoClosed: true }]).valueOf(),
    );
    renderView(7);
    await screen.findByText('共 2 条 · 2 名学生');
    expect(screen.getByRole('button', { name: '科次流失 2' })).toBeInTheDocument();
    const summary = screen.getByTestId('action-summary-table');
    expect(within(summary).getByRole('columnheader', { name: '科次流失' })).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: '只看林碧桃' }).closest('tr')).toHaveTextContent('1');
    expect(within(screen.getByTestId('action-table')).getAllByText('科次流失')).toHaveLength(2);
    expect(
      within(screen.getByTestId('action-table')).getByText('连续两个完整周已扣费 0h，且本周、下周均无有效排课'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '科次流失 2' }));
    await user.type(screen.getByPlaceholderText('搜学生 / 学管 / 科目 / 风险'), '英语');
    expect(screen.getByText('筛出 1 / 共 2 条')).toBeInTheDocument();
    expect(within(screen.getByTestId('action-table')).getByText('乙同学')).toBeInTheDocument();
  });

  it('行动行可直接查看该生续费档案；未选批次不显示入口', async () => {
    const user = userEvent.setup();
    const noReport = renderView(null);
    await screen.findByText('选择统计月后查看今日行动');
    expect(screen.queryByRole('button', { name: '查看 张三 的续费档案' })).not.toBeInTheDocument();
    noReport.unmount();
    dossierMock.mockReturnValueOnce(new Promise(() => {}));
    renderView(9);
    await screen.findByText('共 4 条 · 3 名学生');
    await user.click(screen.getAllByRole('button', { name: '查看 张三 的续费档案' })[0]);
    expect(dossierMock).toHaveBeenCalledWith(9, 'S1', undefined);
    expect(await screen.findByText('正在汇总各模块档案…')).toBeInTheDocument();
  });

  it('导出图片：按学管分块画当前筛选结果，聚焦说明与筛选范围进副标题', async () => {
    const user = userEvent.setup();
    const focus = {
      quotaPerOwner: 5,
      items: ITEMS,
      deferred: 2,
      byOwner: [{ owner: '郑淼林', total: 3, picked: 3, pending: 0 }],
    };
    fetchActionListMock.mockResolvedValue({ ...serverList(), focus });
    renderView(7);
    await screen.findByTestId('focus-strip');
    await user.click(screen.getByRole('button', { name: '只看郑淼林' }));
    await user.click(screen.getByRole('button', { name: '导出行动图片' }));
    const [sheet, filename] = downloadPendingSheetPngMock.mock.calls[
      downloadPendingSheetPngMock.mock.calls.length - 1
    ] as [
      {
        title: string;
        subtitle: string;
        sections: Array<{ heading: string; rows: string[][] }>;
        footer: string;
      },
      string,
    ];
    expect(filename).toBe('今日行动-' + todayKey() + '-筛选后.png');
    expect(sheet.title).toBe('今日行动 · ' + todayKey());
    expect(sheet.subtitle).toContain('今日聚焦：每位学管 5 条，其余 2 条留在本周池');
    expect(sheet.subtitle).toContain('学管 郑淼林');
    // 聚焦模式下第一块是总表（一页看完谁没排满），第二块才是这位学管的明细
    expect(sheet.sections.map((section) => section.heading)).toEqual([
      '今日聚焦总表 · 谁还没排满、几天能排完',
      '郑淼林',
    ]);
    // 池子排空的人今日配额就写实际条数，「排完还需」写「—」（不是 0 天，也不是 60%）
    expect(sheet.sections[0].rows).toEqual([
      ['郑淼林', '3', '3', '3', '—', '0'],
      ['合计', '3', '3', '3', '—', '0'],
    ]);
    expect(sheet.sections[1].rows[0][1]).toBe('张三');
    expect(sheet.footer).toMatch(/生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });

  it('今日聚焦按每人配额收敛名单：可切全量、可点学管看池子、可改配额', async () => {
    const user = userEvent.setup();
    const focus = {
      quotaPerOwner: 5,
      items: [ITEMS[0]],
      deferred: 3,
      byOwner: [
        { owner: '郑淼林', total: 3, picked: 1, pending: 2 },
        { owner: '林碧桃', total: 1, picked: 0, pending: 1 },
      ],
    };
    fetchActionListMock.mockResolvedValue({ ...serverList(), focus });
    renderView(7);
    const strip = await screen.findByTestId('focus-strip');
    expect(within(strip).getByText('今天先打这 1 个')).toBeInTheDocument();
    expect(within(strip).getByText(/其余 3 条留在本周池/)).toBeInTheDocument();
    expect(screen.getByText('共 1 条 · 1 名学生')).toBeInTheDocument();

    // 点学管配额：只看这位学管今天排到的那一条
    await user.click(within(strip).getByRole('button', { name: /郑淼林 1\/3/ }));
    expect(screen.getByText('筛出 1 / 共 1 条')).toBeInTheDocument();

    // 切全量：回到 4 条完整名单，配额条仍在
    await user.click(within(strip).getByRole('button', { name: '看全部 4 条' }));
    // 学管筛选仍生效：郑淼林在全量里是 3 条
    expect(screen.getByText('筛出 3 / 共 4 条')).toBeInTheDocument();
    expect(within(strip).getByText('全部 4 条 · 已按紧急度排好')).toBeInTheDocument();

    // 切回聚焦
    await user.click(within(strip).getByRole('button', { name: '回到今日聚焦' }));
    expect(screen.getByText('筛出 1 / 共 1 条')).toBeInTheDocument();

    // 改配额：重新取数，配额写进请求
    await user.click(within(strip).getByRole('button', { name: '3 条' }));
    expect(fetchActionListMock).toHaveBeenLastCalledWith(7, todayKey(), 3);
  });
});
