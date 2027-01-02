import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SyncCenterPanel from './SyncCenterPanel';
import { renderWithProviders } from '../../test/test-utils';
import { fetchSyncCenterStatus, retrySyncCenterRun, startSyncCenterRun } from '../../lib/operations';
import type { SyncCategoryDef, SyncCenterStatus, SyncRunDto, SyncTaskDto } from '../../lib/operations';

vi.mock('../../lib/operations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/operations')>();
  return {
    ...actual,
    fetchSyncCenterStatus: vi.fn(),
    startSyncCenterRun: vi.fn(),
    retrySyncCenterRun: vi.fn(),
    rollbackSyncCenterRun: vi.fn(),
  };
});

const fetchStatus = fetchSyncCenterStatus as Mock;
const startRun = startSyncCenterRun as Mock;
const retryRun = retrySyncCenterRun as Mock;

const CATEGORIES: SyncCategoryDef[] = [
  { key: 'renewal_rates', label: '续科率 / 续生率', source: 'BI', cadence: '月度', description: '续科与续生明细' },
  { key: 'weekly_avg', label: '单科周均分母', source: 'BI', cadence: '周度', description: '已结算周明细与指标' },
  { key: 'ops_cashflow', label: '月度现金流快照', source: 'BI', cadence: '实时快照', description: '当前完整月现金流' },
  {
    key: 'plan_snapshot',
    label: '排课与余额快照',
    source: 'BI',
    cadence: '实时快照',
    description: '本周下周排课与余额',
  },
];

function task(overrides: Partial<SyncTaskDto>): SyncTaskDto {
  return {
    id: 1,
    seq: 1,
    category: 'renewal_rates',
    categoryLabel: '续科率 / 续生率',
    source: 'BI',
    cadence: '月度',
    period: '2026-12',
    status: 'succeeded',
    attempts: 1,
    rows: 308,
    message: '',
    checkpoint: null,
    startedAt: null,
    finishedAt: null,
    updatedAt: '2026-12-19T10:00:00.000Z',
    ...overrides,
  };
}

function run(overrides: Partial<SyncRunDto> = {}): SyncRunDto {
  return {
    id: 9,
    mode: 'incremental',
    status: 'partial',
    params: {},
    createdAt: '2026-12-19T10:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    message: '',
    counts: { total: 4, succeeded: 2, failed: 1, skipped: 1, pending: 0, running: 0 },
    tasks: [
      task({ id: 1, seq: 1, rows: 308, message: '续科 308 行 · 续生 236 行' }),
      task({
        id: 2,
        seq: 2,
        category: 'weekly_avg',
        categoryLabel: '单科周均分母',
        cadence: '周度',
        period: '2026-12-07',
        status: 'failed',
        message: 'BI 会话已过期，请重新登录',
        rows: 0,
      }),
      task({
        id: 3,
        seq: 3,
        category: 'plan_snapshot',
        categoryLabel: '排课与余额快照',
        cadence: '实时快照',
        period: 'latest',
        status: 'skipped',
        message: '没有找到可用的排课批次',
        rows: 0,
      }),
      task({
        id: 4,
        seq: 4,
        category: 'ops_cashflow',
        categoryLabel: '月度现金流快照',
        cadence: '实时快照',
        period: 'latest',
        status: 'succeeded',
        rows: 135,
      }),
    ],
    ...overrides,
  };
}

function center(overrides: Partial<SyncCenterStatus> = {}): SyncCenterStatus {
  return { activeRunId: null, categories: CATEGORIES, runs: [], generatedAt: '2026-12-19T10:00:00.000Z', ...overrides };
}

describe('SyncCenterPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchStatus.mockResolvedValue(center());
  });

  it('最近一次同步逐类展示状态、来源、周期、行数和失败原因', async () => {
    renderWithProviders(<SyncCenterPanel initial={center({ runs: [run()] })} />);
    expect(screen.getByText('统一同步中心')).toBeInTheDocument();
    expect(screen.getByTestId('sync-task-renewal_rates-2026-12-succeeded')).toHaveTextContent('完成');
    expect(screen.getByTestId('sync-task-renewal_rates-2026-12-succeeded')).toHaveTextContent('BI');
    expect(screen.getByTestId('sync-task-renewal_rates-2026-12-succeeded')).toHaveTextContent('2026-12');
    expect(screen.getByTestId('sync-task-renewal_rates-2026-12-succeeded')).toHaveTextContent('308');
    expect(screen.getByTestId('sync-task-weekly_avg-2026-12-07-failed')).toHaveTextContent('失败');
    expect(screen.getByTestId('sync-task-weekly_avg-2026-12-07-failed')).toHaveTextContent('BI 会话已过期，请重新登录');
    expect(screen.getByTestId('sync-task-weekly_avg-2026-12-07-failed')).toHaveTextContent('2026-12-07 起');
    expect(screen.getByTestId('sync-task-plan_snapshot-latest-skipped')).toHaveTextContent('跳过');
    expect(screen.getByTestId('sync-task-plan_snapshot-latest-skipped')).toHaveTextContent('最新快照');
    expect(screen.getByTestId('sync-latest-run')).toHaveTextContent('部分完成');
    expect(screen.getByTestId('sync-latest-run')).toHaveTextContent('2 成功 · 1 失败 · 1 跳过 / 共 4 项');
    expect(screen.getByRole('button', { name: /继续 \/ 重试未完成项（2）/ })).toBeEnabled();
  });

  it('历史回填按所选月数与周数估算任务，并只提交勾选的类别', async () => {
    const user = userEvent.setup();
    startRun.mockResolvedValue({
      run: run({
        id: 10,
        mode: 'backfill',
        status: 'running',
        counts: { total: 3, succeeded: 0, failed: 0, skipped: 0, pending: 10, running: 0 },
        tasks: [],
      }),
    });
    renderWithProviders(<SyncCenterPanel initial={center()} />);
    await user.click(screen.getByRole('button', { name: '历史回填' }));
    expect(screen.queryByRole('button', { name: /月度现金流快照/ })).not.toBeInTheDocument();
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('3');
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('1 类 × 1 个月 + 1 类 × 2 周');

    await user.selectOptions(screen.getByLabelText('月度回填月数'), '3');
    await user.selectOptions(screen.getByLabelText('周度回填周数'), '4');
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('7');
    await user.click(screen.getByRole('button', { name: /单科周均分母/ }));
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('3');
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('1 类 × 3 个月 + 0 类 × 4 周');
    await user.click(screen.getByRole('button', { name: /开始历史回填（3 项）/ }));

    await waitFor(() =>
      expect(startRun).toHaveBeenCalledWith({
        mode: 'backfill',
        categories: ['renewal_rates'],
        monthsBack: 3,
        weekCount: 4,
      }),
    );
  });

  it('快照刷新只列出并提交实时快照类别', async () => {
    const user = userEvent.setup();
    startRun.mockResolvedValue({
      run: run({
        id: 11,
        mode: 'refresh',
        status: 'running',
        counts: { total: 2, succeeded: 0, failed: 0, skipped: 0, pending: 2, running: 0 },
        tasks: [],
      }),
    });
    renderWithProviders(<SyncCenterPanel initial={center()} />);
    await user.click(screen.getByRole('button', { name: '快照刷新' }));
    expect(screen.queryByRole('button', { name: /续科率 \/ 续生率/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /月度现金流快照/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /排课与余额快照/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /刷新最新快照（2 项）/ }));
    await waitFor(() =>
      expect(startRun).toHaveBeenCalledWith({ mode: 'refresh', categories: ['ops_cashflow', 'plan_snapshot'] }),
    );
  });

  it('运行中禁用再次启动并轮询进度，结束后通知外层刷新', async () => {
    const onChanged = vi.fn();
    const running = run({
      id: 12,
      mode: 'refresh',
      status: 'running',
      counts: { total: 2, succeeded: 0, failed: 0, skipped: 0, pending: 1, running: 1 },
      tasks: [],
    });
    const finished = run({
      id: 12,
      mode: 'refresh',
      status: 'succeeded',
      counts: { total: 2, succeeded: 2, failed: 0, skipped: 0, pending: 0, running: 0 },
      tasks: [],
    });
    fetchStatus.mockResolvedValue(center({ activeRunId: null, runs: [finished] }));
    renderWithProviders(
      <SyncCenterPanel initial={center({ activeRunId: 12, runs: [running] })} onChanged={onChanged} />,
    );
    expect(screen.getByRole('button', { name: /同步进行中/ })).toBeDisabled();
    expect(screen.getByTestId('sync-latest-run')).toHaveTextContent('运行中');
    await waitFor(() => expect(fetchStatus).toHaveBeenCalledWith(5), { timeout: 3000 });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.getByTestId('sync-latest-run')).toHaveTextContent('全部完成');
    expect(screen.getByRole('button', { name: /开始增量同步/ })).toBeEnabled();
  });

  it('部分完成后重试只带 includeSkipped，并把同一个任务重新置为运行中', async () => {
    const user = userEvent.setup();
    retryRun.mockResolvedValue({
      run: run({
        id: 9,
        status: 'running',
        counts: { total: 4, succeeded: 2, failed: 0, skipped: 0, pending: 2, running: 0 },
        tasks: [],
      }),
    });
    fetchStatus.mockResolvedValue(
      center({
        activeRunId: null,
        runs: [
          run({
            id: 9,
            status: 'succeeded',
            counts: { total: 4, succeeded: 4, failed: 0, skipped: 0, pending: 0, running: 0 },
            tasks: [],
          }),
        ],
      }),
    );
    renderWithProviders(<SyncCenterPanel initial={center({ runs: [run()] })} />);
    await user.click(screen.getByRole('button', { name: /继续 \/ 重试未完成项（2）/ }));
    await waitFor(() => expect(retryRun).toHaveBeenCalledWith(9, false));
    expect(screen.getByRole('button', { name: /同步进行中/ })).toBeDisabled();
    await waitFor(() => expect(screen.getByTestId('sync-latest-run')).toHaveTextContent('全部完成'), { timeout: 3000 });
  });

  it('启动失败时显示服务端原因，不伪造运行中状态', async () => {
    const user = userEvent.setup();
    startRun.mockRejectedValue(new Error('上一次同步仍在运行，请等它结束或重试失败项'));
    renderWithProviders(<SyncCenterPanel initial={center()} />);
    await user.click(screen.getByRole('button', { name: /开始增量同步（4 项）/ }));
    expect((await screen.findAllByText('上一次同步仍在运行，请等它结束或重试失败项')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('sync-latest-run')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /开始增量同步（4 项）/ })).toBeEnabled();
  });

  it('中断后已完成的项不重跑，直接继续剩下的待执行项', async () => {
    const user = userEvent.setup();
    const interrupted = run({
      id: 9,
      status: 'interrupted',
      message: '上次同步被中断，点「重试失败与中断项」从断点继续',
      counts: { total: 4, succeeded: 2, failed: 0, skipped: 0, pending: 2, running: 0 },
      tasks: [
        task({ id: 1, seq: 1, rows: 308 }),
        task({
          id: 2,
          seq: 2,
          category: 'weekly_avg',
          categoryLabel: '单科周均分母',
          cadence: '周度',
          period: '2026-12-07',
        }),
        task({
          id: 3,
          seq: 3,
          category: 'plan_snapshot',
          categoryLabel: '排课与余额快照',
          cadence: '实时快照',
          period: 'latest',
          status: 'pending',
          rows: 0,
        }),
        task({
          id: 4,
          seq: 4,
          category: 'ops_cashflow',
          categoryLabel: '月度现金流快照',
          cadence: '实时快照',
          period: 'latest',
          status: 'pending',
          rows: 0,
        }),
      ],
    });
    retryRun.mockResolvedValue({
      run: run({
        id: 9,
        status: 'running',
        counts: { total: 4, succeeded: 2, failed: 0, skipped: 0, pending: 2, running: 0 },
        tasks: [],
      }),
    });
    fetchStatus.mockResolvedValue(
      center({
        runs: [
          run({
            id: 9,
            status: 'succeeded',
            counts: { total: 4, succeeded: 4, failed: 0, skipped: 0, pending: 0, running: 0 },
            tasks: [],
          }),
        ],
      }),
    );
    renderWithProviders(<SyncCenterPanel initial={center({ runs: [interrupted] })} />);
    expect(screen.getByTestId('sync-latest-run')).toHaveTextContent('已中断');
    expect(screen.getByTestId('sync-latest-run')).toHaveTextContent('2 成功 · 0 失败 · 0 跳过 · 2 待继续 / 共 4 项');
    await user.click(screen.getByRole('button', { name: /继续 \/ 重试未完成项（2）/ }));
    await waitFor(() => expect(retryRun).toHaveBeenCalledWith(9, false));
  });

  it('全量重拉并覆盖必须看清范围、勾选确认后才提交，取消不触发请求', async () => {
    const user = userEvent.setup();
    startRun.mockResolvedValue({
      run: run({
        id: 13,
        mode: 'overwrite',
        status: 'running',
        counts: { total: 7, succeeded: 0, failed: 0, skipped: 0, pending: 7, running: 0 },
        tasks: [],
      }),
    });
    renderWithProviders(<SyncCenterPanel initial={center()} />);
    await user.click(screen.getByRole('button', { name: '全量重拉并覆盖' }));
    expect(screen.getByRole('button', { name: /月度现金流快照/ })).toHaveAttribute('aria-pressed', 'true');
    await user.selectOptions(screen.getByLabelText('覆盖月度范围'), '3');
    await user.selectOptions(screen.getByLabelText('覆盖周度范围'), '2');
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('7');
    await user.click(screen.getByRole('button', { name: /全量重拉并覆盖（7 项）/ }));
    const confirm = screen.getByTestId('overwrite-confirm');
    expect(confirm).toHaveTextContent('1 类各覆盖最近 3 个月');
    expect(confirm).toHaveTextContent('1 类各覆盖最近 2 个已结算周');
    expect(confirm).toHaveTextContent('2 类重拉最新快照');
    expect(screen.getByRole('button', { name: /确认全量重拉并覆盖（7 项）/ })).toBeDisabled();
    expect(startRun).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByTestId('overwrite-confirm')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /全量重拉并覆盖（7 项）/ }));
    await user.click(screen.getByLabelText('确认覆盖风险'));
    await user.click(screen.getByRole('button', { name: /确认全量重拉并覆盖（7 项）/ }));
    await waitFor(() =>
      expect(startRun).toHaveBeenCalledWith({
        mode: 'overwrite',
        categories: ['renewal_rates', 'weekly_avg', 'ops_cashflow', 'plan_snapshot'],
        monthsBack: 3,
        weekCount: 2,
        confirmOverwrite: true,
      }),
    );
  });

  it('自定义跨年月份与周区间：按实际包含的周期计数，不合法范围不提交', async () => {
    const user = userEvent.setup();
    startRun.mockResolvedValue({
      run: run({
        id: 14,
        mode: 'backfill',
        status: 'running',
        counts: { total: 6, succeeded: 0, failed: 0, skipped: 0, pending: 6, running: 0 },
        tasks: [],
      }),
    });
    renderWithProviders(<SyncCenterPanel initial={center()} />);
    await user.click(screen.getByRole('button', { name: '历史回填' }));
    await user.click(screen.getByRole('button', { name: '自定义起止' }));
    expect(screen.queryByLabelText('月度回填月数')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('起始月份'), { target: { value: '2025-11' } });
    fireEvent.change(screen.getByLabelText('结束月份'), { target: { value: '2026-02' } });
    fireEvent.change(screen.getByLabelText('起始周一'), { target: { value: '2023-12-25' } });
    fireEvent.change(screen.getByLabelText('结束周一'), { target: { value: '2024-01-08' } });
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('7');
    expect(screen.getByText(/本次将生成/).parentElement).toHaveTextContent('1 类 × 4 个月 + 1 类 × 3 周');
    await user.click(screen.getByRole('button', { name: /开始历史回填（7 项）/ }));
    await waitFor(() =>
      expect(startRun).toHaveBeenCalledWith({
        mode: 'backfill',
        categories: ['renewal_rates', 'weekly_avg'],
        months: ['2025-11', '2025-12', '2026-01', '2026-02'],
        weekStarts: ['2023-12-25', '2024-01-01', '2024-01-08'],
      }),
    );
  });

  it('自定义范围倒置或周不是周一时提示原因，覆盖确认显示明确起止', async () => {
    const user = userEvent.setup();
    startRun.mockResolvedValue({
      run: run({
        id: 15,
        mode: 'overwrite',
        status: 'running',
        counts: { total: 7, succeeded: 0, failed: 0, skipped: 0, pending: 7, running: 0 },
        tasks: [],
      }),
    });
    renderWithProviders(<SyncCenterPanel initial={center()} />);
    await user.click(screen.getByRole('button', { name: '全量重拉并覆盖' }));
    await user.click(screen.getByRole('button', { name: '自定义起止' }));
    fireEvent.change(screen.getByLabelText('起始周（周一）'), { target: { value: '2024-01-02' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/周一起始/);
    expect(screen.getByRole('button', { name: /全量重拉并覆盖（\d+ 项）/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('起始月份'), { target: { value: '2024-03' } });
    fireEvent.change(screen.getByLabelText('结束月份'), { target: { value: '2024-02' } });
    fireEvent.change(screen.getByLabelText('起始周一'), { target: { value: '2024-01-01' } });
    fireEvent.change(screen.getByLabelText('结束周一'), { target: { value: '2024-01-15' } });
    expect(screen.getByRole('alert')).toHaveTextContent('起始月份不能晚于结束月份');
    fireEvent.change(screen.getByLabelText('结束月份'), { target: { value: '2024-03' } });
    fireEvent.change(screen.getByLabelText('起始月份'), { target: { value: '2024-02' } });
    await user.click(screen.getByRole('button', { name: /全量重拉并覆盖（7 项）/ }));
    const confirm = screen.getByTestId('overwrite-confirm');
    expect(confirm).toHaveTextContent('1 类各覆盖 2024-02 至 2024-03 共 2 个月');
    expect(confirm).toHaveTextContent('1 类各覆盖 2024-01-01 至 2024-01-15 共 3 个已结算周');
    await user.click(screen.getByLabelText('确认覆盖风险'));
    await user.click(screen.getByRole('button', { name: /确认全量重拉并覆盖（7 项）/ }));
    await waitFor(() =>
      expect(startRun).toHaveBeenCalledWith({
        mode: 'overwrite',
        categories: ['renewal_rates', 'weekly_avg', 'ops_cashflow', 'plan_snapshot'],
        months: ['2024-02', '2024-03'],
        weekStarts: ['2024-01-01', '2024-01-08', '2024-01-15'],
        confirmOverwrite: true,
      }),
    );
  });

  it('新鲜度巡检列出未同步与失败类别，一键补齐只提交这些当前周期', async () => {
    const user = userEvent.setup();
    startRun.mockResolvedValue({
      run: run({
        id: 20,
        status: 'running',
        counts: { total: 2, succeeded: 0, failed: 0, skipped: 0, pending: 2, running: 0 },
        tasks: [],
      }),
    });
    const fresh = {
      items: [
        {
          category: 'renewal_rates',
          categoryLabel: '续科率 / 续生率',
          source: 'BI',
          cadence: '月度',
          period: '2026-12',
          state: 'ok' as const,
          lastRunId: 1,
          lastStatus: 'succeeded' as const,
          lastAttemptAt: '2026-12-20T00:00:00.000Z',
          lastSucceededAt: '2026-12-20T00:00:00.000Z',
          rows: 20,
          message: '',
        },
        {
          category: 'weekly_avg',
          categoryLabel: '单科周均分母',
          source: 'BI',
          cadence: '周度',
          period: '2026-12-14',
          state: 'missing' as const,
          lastRunId: null,
          lastStatus: null,
          lastAttemptAt: null,
          lastSucceededAt: null,
          rows: 0,
          message: '尚未执行',
        },
        {
          category: 'plan_snapshot',
          categoryLabel: '排课与余额快照',
          source: 'BI',
          cadence: '实时快照',
          period: 'latest',
          state: 'failed' as const,
          lastRunId: 2,
          lastStatus: 'failed' as const,
          lastAttemptAt: '2026-12-20T00:00:00.000Z',
          lastSucceededAt: null,
          rows: 0,
          message: 'BI 超时',
        },
      ],
      counts: { ok: 1, missing: 1, failed: 1, running: 0 },
      missingCategories: ['weekly_avg'],
      generatedAt: '2026-12-20T00:00:00.000Z',
    };
    renderWithProviders(<SyncCenterPanel initial={center({ freshness: fresh })} />);
    const panel = screen.getByTestId('sync-freshness');
    expect(panel).toHaveTextContent('1 类已同步');
    expect(panel).toHaveTextContent('2 类待补齐');
    expect(panel).toHaveTextContent('单科周均分母 · 2026-12-14 · 未同步');
    expect(panel).toHaveTextContent('排课与余额快照 · 最新快照 · 上次失败');
    await user.click(within(panel).getByRole('button', { name: /一键补齐缺失周期（2 类）/ }));
    await waitFor(() =>
      expect(startRun).toHaveBeenCalledWith({ mode: 'incremental', categories: ['weekly_avg', 'plan_snapshot'] }),
    );
  });

  it('同步进行中时巡检不显示「全部已完成」', () => {
    const fresh = {
      items: [],
      counts: { ok: 1, missing: 0, failed: 0, running: 1 },
      missingCategories: [],
      generatedAt: '2026-12-20T00:00:00.000Z',
    };
    renderWithProviders(<SyncCenterPanel initial={center({ activeRunId: 21, freshness: fresh })} />);
    const panel = screen.getByTestId('sync-freshness');
    expect(panel).not.toHaveTextContent('全部类别的当前月度、已结算周与最新快照均已完成同步');
    expect(panel).toHaveTextContent('同步进行中');
  });

  it('本地已有历史数据时，巡检 chip 标注「历史已有数据，本次未记录」', async () => {
    const fresh = {
      items: [
        {
          category: 'ops_cashflow',
          categoryLabel: '现金流快照',
          source: 'BI',
          cadence: '实时快照',
          period: 'latest',
          state: 'missing' as const,
          lastRunId: null,
          lastStatus: null,
          lastAttemptAt: null,
          lastSucceededAt: null,
          rows: 0,
          message: '历史同步已有数据（12 行，最近写入 2026-12-19T00:00:00Z），本次周期未记录',
          localRows: 12,
          localLatest: '2026-12-19T00:00:00Z',
        },
      ],
      counts: { ok: 0, missing: 1, failed: 0, running: 0 },
      missingCategories: ['ops_cashflow'],
      generatedAt: '2026-12-20T00:00:00.000Z',
    };
    renderWithProviders(<SyncCenterPanel initial={center({ freshness: fresh })} />);
    const panel = screen.getByTestId('sync-freshness');
    expect(panel).toHaveTextContent('现金流快照 · 最新快照 · 历史已有数据，本次未记录');
    expect(panel).toHaveTextContent('1 类待补齐');
  });
});
