import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DataHubPanel from './DataHubPanel';
import { renderWithProviders } from '../../test/test-utils';
import {
  fetchDataHubStatus,
  fetchSyncCenterStatus,
  retrySyncCenterRun,
  startSyncCenterRun,
} from '../../lib/operations';
import type { DataHubStatus } from '../../lib/operations';
import { fetchDataCoverageMap } from '../../lib/dataCoverage';

vi.mock('../../lib/operations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/operations')>();
  return {
    ...actual,
    fetchDataHubStatus: vi.fn(),
    fetchSyncCenterStatus: vi.fn(),
    startSyncCenterRun: vi.fn(),
    retrySyncCenterRun: vi.fn(),
  };
});

vi.mock('../../lib/dataCoverage', () => ({
  fetchDataCoverageMap: vi.fn(async () => ({
    asOf: '2026-12-24',
    sections: [],
    snapshots: [],
    summary: { calendarDatasets: 0, snapshotDatasets: 0, cellsCovered: 0, cellsMissing: 0, datasetsWithGaps: 0 },
    notes: [],
  })),
}));

vi.mock('./BiSyncButton', () => ({
  default: ({ openSignal }: { openSignal?: number }) => (
    <div>BI-BOSS-登录入口{openSignal ? <span>统一授权面板已打开</span> : null}</div>
  ),
}));

const fetchStatus = fetchDataHubStatus as Mock;
const fetchCenter = fetchSyncCenterStatus as Mock;
const startCenterRun = startSyncCenterRun as Mock;
const retryCenterRun = retrySyncCenterRun as Mock;

function status(overrides: Partial<DataHubStatus> = {}): DataHubStatus {
  return {
    job: null,
    inventory: {
      totalRows: 1234,
      generatedAt: '2026-12-13T10:00:00.000Z',
      items: [
        {
          key: 'subject_detail',
          label: '续科率科次明细',
          source: 'BI',
          domain: 'renewal',
          table: 'renewal_subject_detail',
          rows: 308,
          months: 1,
          range: '2026-12 ~ 2026-12',
          latest: '2026-12-13 09:00:00',
          note: '续科率标紫/标绿的底表',
          cadence: 'month',
          state: 'ok',
          stateLabel: '正常',
          retired: false,
        },
        {
          key: 'live_perf',
          label: '个人业绩明细',
          source: 'BOSS',
          domain: 'performance',
          table: 'renewal_live_perf',
          rows: 926,
          months: 3,
          range: '2026-10 ~ 2026-12',
          latest: '2026-12-13 08:00:00',
          note: '现金流与业绩归属的底表',
          cadence: 'month',
          state: 'ok',
          stateLabel: '正常',
          retired: false,
        },
      ],
      domains: [
        {
          key: 'renewal',
          label: '续费与续生',
          hint: '续科率、续生率与学员明细',
          items: 1,
          rows: 308,
          empty: 0,
          stale: 0,
          archived: 0,
          latest: '2026-12-13 09:00:00',
        },
        {
          key: 'performance',
          label: '业绩与预存',
          hint: '个人业绩、定金券、续费分配',
          items: 1,
          rows: 926,
          empty: 0,
          stale: 0,
          archived: 0,
          latest: '2026-12-13 08:00:00',
        },
      ],
    },
    sources: {
      month: '2026-12',
      reportId: 7,
      complete: false,
      sources: [
        {
          key: 'bi',
          label: 'BI 续科/续生',
          state: 'ok',
          status: 'succeeded',
          syncedAt: '2026-12-13 09:00:00',
          rows: 308,
          detail: '续科 308 科次 / 续生 231 人',
          hasSession: true,
        },
        {
          key: 'boss',
          label: 'BOSS 个人业绩',
          state: 'stale',
          status: 'succeeded',
          syncedAt: '2026-12-10 09:00:00',
          rows: 926,
          detail: '业绩 926 条',
          hasSession: true,
        },
        {
          key: 'teaching',
          label: '教学平台 3S',
          state: 'auth',
          status: null,
          syncedAt: null,
          rows: 0,
          detail: '还没有登录教学平台',
          hasSession: false,
        },
      ],
    },
    generatedAt: '2026-12-13T10:00:00.000Z',
    ...overrides,
  };
}

describe('DataHubPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchStatus.mockResolvedValue(status());
  });

  it('把三源状态与本地库行数摆在一页', async () => {
    renderWithProviders(<DataHubPanel />);
    expect(await screen.findByText('BI 续科/续生')).toBeInTheDocument();
    expect(screen.getByText('BOSS 个人业绩')).toBeInTheDocument();
    expect(screen.getByText('教学平台 3S')).toBeInTheDocument();
    expect(screen.getByText('续科率科次明细')).toBeInTheDocument();
    expect(screen.getByText('个人业绩明细')).toBeInTheDocument();
    expect(screen.getByText(/共 1,234 行/)).toBeInTheDocument();
    expect(screen.getByText('数据平台账号登录（BI / BOSS / 教学平台）')).toBeInTheDocument();
    expect(screen.getAllByText('BI-BOSS-登录入口')).toHaveLength(1);
  });

  it('本地库按业务域分组，点业务域卡片只保留该组', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('续科率科次明细');
    const renewal = screen.getByTestId('data-inventory-section-renewal');
    const performance = screen.getByTestId('data-inventory-section-performance');
    expect(within(renewal).getByText('续费与续生')).toBeInTheDocument();
    expect(within(renewal).getByText('续科率科次明细')).toBeInTheDocument();
    expect(within(performance).getByText('个人业绩明细')).toBeInTheDocument();
    expect(within(renewal).getByText('正常')).toBeInTheDocument();

    const renewalCard = screen.getByTestId('data-inventory-domain-renewal');
    expect(renewalCard).toHaveTextContent('308');
    await user.click(renewalCard);
    expect(screen.getByTestId('data-inventory-section-renewal')).toBeInTheDocument();
    expect(screen.queryByTestId('data-inventory-section-performance')).not.toBeInTheDocument();
    expect(screen.getByText(/正在只看「续费与续生」/)).toBeInTheDocument();

    await user.click(renewalCard);
    expect(screen.getByTestId('data-inventory-section-performance')).toBeInTheDocument();
  });

  it('Excel 退役的旧表单列到历史归档里，不计入空表与过期缺口', async () => {
    const local = status();
    local.inventory!.items.push({
      key: 'close_event',
      label: '续结比事件',
      source: 'Excel',
      domain: 'renewal',
      table: 'renewal_close_event',
      rows: 0,
      months: 0,
      range: '',
      latest: null,
      note: 'Excel 退役：历史归档，只读保留',
      cadence: 'batch',
      state: 'empty',
      stateLabel: '历史归档',
      retired: true,
    });
    local.inventory!.domains![0].archived = 1;
    local.inventory!.domains![0].items = 2;
    local.inventory!.items.push({
      key: 'manager_target',
      label: '学管目标人工覆盖',
      source: '手工录入',
      domain: 'manual',
      table: 'renewal_manager_target',
      rows: 6,
      months: 1,
      range: '2026-12 ~ 2026-12',
      latest: '2026-12-13 09:00:00',
      note: '人工录入的学管目标额',
      cadence: 'manual',
      state: 'ok',
      stateLabel: '正常',
      retired: false,
    });
    local.inventory!.domains!.push({
      key: 'manual',
      label: '人工维护',
      hint: '人工录入的目标与跟进',
      items: 1,
      rows: 6,
      empty: 0,
      stale: 0,
      archived: 0,
      latest: '2026-12-13 09:00:00',
    });
    fetchStatus.mockResolvedValue(local);
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('续科率科次明细');
    const renewal = screen.getByTestId('data-inventory-section-renewal');
    const archive = within(renewal).getByTestId('data-inventory-archive-renewal');
    expect(archive).toHaveTextContent('续结比事件');
    expect(archive).toHaveTextContent('历史归档');
    // 归档表在折叠的历史归档区里，不在主表里
    const archivedRow = within(renewal).getByTestId('data-inventory-item-close_event');
    expect(archivedRow.closest('details')).toBe(archive);
    expect(screen.getByText('学管目标人工覆盖')).toBeInTheDocument();
    expect(screen.getByText('手工录入')).toBeInTheDocument();
    // 该域只有 1 类空（归档表不算缺口）
    expect(renewal).not.toHaveTextContent('暂无数据');
  });

  it('统一同步中心接管同步入口，旧的绕过范围控制的全部同步按钮不再出现', async () => {
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('BI 续科/续生');
    expect(screen.queryByRole('button', { name: '全部同步' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新' })).toBeInTheDocument();
  });

  it('自动同步没跑过但库里有数，卡片写「库里 N 行」而不是 0 行', async () => {
    const local = status();
    local.sources = {
      month: '2026-12',
      reportId: 7,
      complete: false,
      sources: [
        {
          key: 'bi',
          label: 'BI 续费底表',
          state: 'empty',
          status: null,
          syncedAt: null,
          rows: 0,
          localRows: 364,
          detail: 'BI 登录态已失效，需要在经营看板重新授权',
          hasSession: false,
        },
        {
          key: 'boss',
          label: 'BOSS 个人业绩',
          state: 'empty',
          status: null,
          syncedAt: null,
          rows: 0,
          localRows: 216,
          detail: 'BOSS 登录态已失效，需要在经营看板重新授权',
          hasSession: false,
        },
        {
          key: 'teaching',
          label: '教学平台 3S',
          state: 'empty',
          status: null,
          syncedAt: null,
          rows: 0,
          localRows: 0,
          detail: '这个月还没同步',
          hasSession: false,
        },
      ],
    };
    fetchStatus.mockResolvedValue(local);
    renderWithProviders(<DataHubPanel />);
    expect(await screen.findByText('本次没取到 · 库里 364 行')).toBeInTheDocument();
    expect(screen.getByText('本次没取到 · 库里 216 行')).toBeInTheDocument();
    expect(screen.getAllByText('库里有数')).toHaveLength(2);
    // 库里也没有数的那一源保持原样
    expect(screen.getByText('0 行 · 从未同步')).toBeInTheDocument();
  });

  it('教学平台已连接时点重新登录直接打开统一授权面板，不再出现教学平台专用密码表单', async () => {
    const connected = status();
    const base = connected.sources!;
    connected.sources = {
      ...base,
      sources: base.sources.map((source) =>
        source.key === 'teaching'
          ? { ...source, state: 'ok', hasSession: true, rows: 12, detail: '3S 已同步' }
          : source,
      ),
    };
    fetchStatus.mockResolvedValue(connected);
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('教学平台 3S');
    await user.click(screen.getByRole('button', { name: '重新登录教学平台' }));
    expect(await screen.findByText('统一授权面板已打开')).toBeInTheDocument();
    expect(screen.queryByLabelText(/教学平台账号/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '断开连接' })).not.toBeInTheDocument();
  });

  it('数据接入页挂载统一同步中心，可按数据类别查看和发起同步', async () => {
    const withCenter = status({
      syncCenter: {
        activeRunId: null,
        categories: [
          {
            key: 'renewal_rates',
            label: '续科率 / 续生率',
            source: 'BI',
            cadence: '月度',
            description: '续科与续生明细',
          },
          { key: 'weekly_avg', label: '单科周均分母', source: 'BI', cadence: '周度', description: '已结算周明细' },
        ],
        runs: [],
        generatedAt: '2026-12-19T10:00:00.000Z',
      },
    });
    fetchStatus.mockResolvedValue(withCenter);
    fetchCenter.mockResolvedValue(withCenter.syncCenter);
    startCenterRun.mockReturnValue(new Promise(() => {}));
    retryCenterRun.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<DataHubPanel />);
    const panel = await screen.findByTestId('sync-center-panel');
    expect(within(panel).getByText('统一同步中心')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: /续科率 \/ 续生率/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel).getByRole('button', { name: /开始增量同步（2 项）/ })).toBeEnabled();
  });

  it('数据覆盖地图挂在本地库前面，随数据接入页自动读取，只读不启动同步', async () => {
    renderWithProviders(<DataHubPanel />);
    expect(await screen.findByRole('heading', { name: '数据覆盖地图' })).toBeInTheDocument();
    expect(await screen.findByTestId('coverage-asof')).toHaveTextContent('2026-12-24');
    expect(fetchDataCoverageMap).toHaveBeenCalledTimes(1);
    expect(startCenterRun).not.toHaveBeenCalled();
    expect(
      screen
        .getByTestId('coverage-map-panel')
        .compareDocumentPosition(screen.getByTestId('data-inventory-section-renewal')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('教学平台没登录时点登录入口，打开的是同一套数据平台账号登录面板', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('教学平台 3S');
    await user.click(screen.getByRole('button', { name: '登录教学平台' }));
    expect(await screen.findByText('统一授权面板已打开')).toBeInTheDocument();
    expect(screen.queryByText('连接数据平台')).not.toBeInTheDocument();
  });

  it('看板就绪用最新逐节考勤快照显示教学课次行数和快照日期', async () => {
    fetchStatus.mockResolvedValue(
      status({
        readiness: {
          month: '2026-12',
          generatedAt: '2026-12-24T02:00:00.000Z',
          metrics: [],
          boards: [
            {
              id: 'operations',
              label: '经营看板 · 课时 / 排课 / 经营总览',
              state: 'ready',
              missing: [],
              required: [
                {
                  key: 'lesson_session',
                  label: '教学课次（逐节考勤）',
                  source: 'BI',
                  status: 'ok',
                  rows: 1312,
                  message: null,
                  snapshotDate: '2026-12-23',
                  chargedRows: 959,
                },
              ],
            },
          ],
        },
      }),
    );
    renderWithProviders(<DataHubPanel />);
    const asset = await screen.findByTitle('逐节考勤快照 2026-12-23；已扣费 959 行');
    expect(asset).toHaveTextContent('✓ 教学课次（逐节考勤） · 1,312 行 · 快照 2026-12-23');
  });

  it('当前月就绪面板提示月初未出数，非就绪资产直接显示原因', async () => {
    const now = new Date();
    const month = String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0');
    fetchStatus.mockResolvedValue(
      status({
        readiness: {
          month,
          generatedAt: now.toISOString(),
          metrics: [],
          boards: [
            {
              id: 'study',
              label: '月度指标',
              state: 'partial',
              missing: [],
              required: [
                {
                  key: 'cashflowOrgViewMon',
                  label: '现金流（运营视窗·月）',
                  source: 'BI',
                  status: 'missing',
                  rows: 0,
                  message: '该月无数据',
                },
              ],
            },
          ],
        },
      }),
    );
    renderWithProviders(<DataHubPanel />);
    expect(await screen.findByTestId('readiness-current-month-hint')).toHaveTextContent('所选月份是当前月：月报类指标');
    expect(screen.getByText(/该月无数据/)).toBeInTheDocument();
  });
});
