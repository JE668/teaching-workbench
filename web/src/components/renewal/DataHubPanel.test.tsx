import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DataHubPanel from './DataHubPanel';
import { renderWithProviders } from '../../test/test-utils';
import { fetchDataHubStatus, fetchSyncCenterStatus, retrySyncCenterRun, startFullDataSync, startSyncCenterRun } from '../../lib/operations';
import type { DataHubStatus } from '../../lib/operations';

vi.mock('../../lib/operations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/operations')>();
  return {
    ...actual,
    fetchDataHubStatus: vi.fn(),
    startFullDataSync: vi.fn(),
    fetchSyncCenterStatus: vi.fn(),
    startSyncCenterRun: vi.fn(),
    retrySyncCenterRun: vi.fn(),
    saveTeachingToken: vi.fn(),
  };
});

vi.mock('./BiSyncButton', () => ({
  default: () => <div>BI-BOSS-登录入口</div>,
}));

const fetchStatus = fetchDataHubStatus as Mock;
const startSync = startFullDataSync as Mock;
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
        { key: 'subject_detail', label: '续科率科次明细', source: 'BI', domain: 'renewal', table: 'renewal_subject_detail', rows: 308, months: 1, range: '2026-12 ~ 2026-12', latest: '2026-12-13 09:00:00', note: '续科率标紫/标绿的底表', cadence: 'month', state: 'ok', stateLabel: '正常' },
        { key: 'live_perf', label: '个人业绩明细', source: 'BOSS', domain: 'performance', table: 'renewal_live_perf', rows: 926, months: 3, range: '2026-10 ~ 2026-12', latest: '2026-12-13 08:00:00', note: '现金流与业绩归属的底表', cadence: 'month', state: 'ok', stateLabel: '正常' },
      ],
      domains: [
        { key: 'renewal', label: '续费与续生', hint: '续科率、续生率与学员明细', items: 1, rows: 308, empty: 0, stale: 0, latest: '2026-12-13 09:00:00' },
        { key: 'performance', label: '业绩与预存', hint: '个人业绩、定金券、续费分配', items: 1, rows: 926, empty: 0, stale: 0, latest: '2026-12-13 08:00:00' },
      ],
    },
    sources: {
      month: '2026-12', reportId: 7, complete: false,
      sources: [
        { key: 'bi', label: 'BI 续科/续生', state: 'ok', status: 'succeeded', syncedAt: '2026-12-13 09:00:00', rows: 308, detail: '续科 308 科次 / 续生 231 人', hasSession: true },
        { key: 'boss', label: 'BOSS 个人业绩', state: 'stale', status: 'succeeded', syncedAt: '2026-12-10 09:00:00', rows: 926, detail: '业绩 926 条', hasSession: true },
        { key: 'teaching', label: '教学平台 3S', state: 'auth', status: null, syncedAt: null, rows: 0, detail: '还没有登录教学平台', hasSession: false },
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
    startSync.mockResolvedValue({
      started: true,
      job: {
        id: 'job-1', status: 'running', reason: '数据接入页手动全部同步', month: '2026-12', months: 3,
        startedAt: '2026-12-13T10:00:00.000Z', finishedAt: null,
        steps: [
          { key: 'bi', label: 'BI 续科率 / 续生率', status: 'pending', message: '', rows: 0, startedAt: null, finishedAt: null },
        ],
      },
    });
  });

  it('把三源状态与本地库行数摆在一页', async () => {
    renderWithProviders(<DataHubPanel />);
    expect(await screen.findByText('BI 续科/续生')).toBeInTheDocument();
    expect(screen.getByText('BOSS 个人业绩')).toBeInTheDocument();
    expect(screen.getByText('教学平台 3S')).toBeInTheDocument();
    expect(screen.getByText('续科率科次明细')).toBeInTheDocument();
    expect(screen.getByText('个人业绩明细')).toBeInTheDocument();
    expect(screen.getByText(/共 1,234 行/)).toBeInTheDocument();
    expect(screen.getByText('BI / BOSS 账号登录')).toBeInTheDocument();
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

  it('点全部同步启动后台任务并显示步骤', async () => {
    const user = userEvent.setup();
    const running = status();
    running.job = {
      id: 'job-1', status: 'running', reason: '数据接入页手动全部同步', month: '2026-12', months: 3,
      startedAt: '2026-12-13T10:00:00.000Z', finishedAt: null,
      steps: [
        { key: 'bi', label: 'BI 续科率 / 续生率', status: 'running', message: '正在拉续科率 / 续生率', rows: 0, startedAt: '2026-12-13T10:00:00.000Z', finishedAt: null },
      ],
    };
    fetchStatus.mockResolvedValueOnce(status()).mockResolvedValue(running);
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('BI 续科/续生');
    await user.click(screen.getByRole('button', { name: '全部同步' }));
    await waitFor(() => expect(startSync).toHaveBeenCalledWith(expect.objectContaining({ months: 3 })));
    expect(await screen.findByText('正在同步')).toBeInTheDocument();
    expect(screen.getByText('BI 续科率 / 续生率')).toBeInTheDocument();
  });

  it('自动同步没跑过但库里有数，卡片写「库里 N 行」而不是 0 行', async () => {
    const local = status();
    local.sources = {
      month: '2026-12',
      reportId: 7,
      complete: false,
      sources: [
        { key: 'bi', label: 'BI 续费底表', state: 'empty', status: null, syncedAt: null, rows: 0, localRows: 364, detail: 'BI 登录态已失效，需要在经营看板重新授权', hasSession: false },
        { key: 'boss', label: 'BOSS 个人业绩', state: 'empty', status: null, syncedAt: null, rows: 0, localRows: 216, detail: 'BOSS 登录态已失效，需要在经营看板重新授权', hasSession: false },
        { key: 'teaching', label: '教学平台 3S', state: 'empty', status: null, syncedAt: null, rows: 0, localRows: 0, detail: '这个月还没同步', hasSession: false },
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

  it('教学平台已连接时点重新登录直接出现表单，无需先断开', async () => {
    const connected = status();
    const base = connected.sources!;
    connected.sources = { ...base, sources: base.sources.map(source => source.key === 'teaching' ? { ...source, state: 'ok', hasSession: true, rows: 12, detail: '3S 已同步' } : source) };
    fetchStatus.mockResolvedValue(connected);
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('教学平台 3S');
    await user.click(screen.getByRole('button', { name: '重新登录教学平台' }));
    expect(await screen.findByLabelText(/教学平台账号/)).toBeInTheDocument();
    expect(screen.getByLabelText(/教学平台密码/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '断开连接' })).toBeInTheDocument();
  });

  it('数据接入页挂载统一同步中心，可按数据类别查看和发起同步', async () => {
    const withCenter = status({
      syncCenter: {
        activeRunId: null,
        categories: [
          { key: 'renewal_rates', label: '续科率 / 续生率', source: 'BI', cadence: '月度', description: '续科与续生明细' },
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

  it('教学平台没登录时给出登录入口', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataHubPanel />);
    await screen.findByText('教学平台 3S');
    await user.click(screen.getByRole('button', { name: '登录教学平台' }));
    expect(await screen.findByText('连接晓教育平台')).toBeInTheDocument();
  });
});
