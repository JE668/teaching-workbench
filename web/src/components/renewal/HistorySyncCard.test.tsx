import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import HistorySyncCard from './HistorySyncCard';
import type { HistoryStatus } from '../../lib/renewalBi';

const statusMock = vi.fn();
const triggerMock = vi.fn();

vi.mock('../../lib/renewalBi', () => ({
  fetchHistoryStatus: (...args: unknown[]) => statusMock(...args),
  triggerHistorySync: (...args: unknown[]) => triggerMock(...args),
}));

function status(partial: Partial<HistoryStatus> = {}): HistoryStatus {
  return {
    job: {
      running: false, startedAt: null, finishedAt: null, total: 0, done: 0,
      intervalMs: 2600, months: [], message: '', aborted: false,
    },
    months: [],
    ...partial,
  };
}

beforeEach(() => {
  statusMock.mockReset();
  triggerMock.mockReset();
});

describe('HistorySyncCard', () => {
  it('把每个月拿到什么摊开：成功给行数，无数据、需授权、失败三种分开说', async () => {
    statusMock.mockResolvedValue(status({
      months: [
        { statMonth: '2026-10', bi: { status: 'succeeded', at: '2026-10-31 08:00:00', rows: 308 }, boss: { status: 'succeeded', at: '2026-10-31 08:01:00', rows: 170 } },
        { statMonth: '2026-11', bi: { status: 'empty', at: '2026-11-30 08:00:00', rows: 0 }, boss: null },
        { statMonth: '2026-12', bi: { status: 'auth_expired', at: '2026-12-01 08:00:00', rows: 0 }, boss: { status: 'failed', at: '2026-12-01 08:00:00', rows: 0 } },
      ],
    }));
    render(<HistorySyncCard />);
    expect(await screen.findByText('2026-10')).toBeInTheDocument();
    expect(screen.getByText('✓ 308 行')).toBeInTheDocument();
    expect(screen.getByText('该月无数据')).toBeInTheDocument();
    expect(screen.getByText('未同步')).toBeInTheDocument();
    expect(screen.getByText('需重新授权')).toBeInTheDocument();
    expect(screen.getByText('失败')).toBeInTheDocument();
    // 新版在上面：同屏只有 12 个月的窗口，越新的月份越该先被看到
    const months = screen.getAllByText(/^2026-\d\d$/).map(node => node.textContent);
    expect(months).toEqual(['2026-12', '2026-11', '2026-10']);
  });

  it('中途因授权过期停下时给一句话，说明从停下的月份接着补', async () => {
    statusMock.mockResolvedValue(status({
      job: {
        running: false, startedAt: '2026-12-11 10:00:00', finishedAt: '2026-12-11 10:01:00',
        total: 12, done: 3, intervalMs: 2600, months: [], message: '2026-12 起 BI 授权过期，回填停下', aborted: true,
      },
    }));
    render(<HistorySyncCard />);
    expect(await screen.findByText(/2026-12 起 BI 授权过期，回填停下：重新保存 Cookie 后再点一次/)).toBeInTheDocument();
  });

  it('点按钮启动回填，跑的过程中轮询进度，跑完通知父级刷新批次列表', async () => {
    const running = status({
      job: {
        running: true, startedAt: '2026-12-11 10:00:00', finishedAt: null,
        total: 12, done: 2, intervalMs: 2600, months: [], message: '已回填 2/12 个月', aborted: false,
      },
    });
    // 打开页面时没在跑 → 点按钮 → 后端确认在跑 → 下一拍跑完
    statusMock.mockResolvedValueOnce(status()).mockResolvedValueOnce(running).mockResolvedValue(status());
    triggerMock.mockResolvedValue({ started: true, message: '开始回填 12 个月', job: running.job });
    const onDone = vi.fn();
    render(<HistorySyncCard onDone={onDone} pollMs={20} />);
    const button = await screen.findByRole('button', { name: /回填最近 12 个月/ });
    fireEvent.click(button);
    expect(await screen.findByText('已回填 2/12 个月')).toBeInTheDocument();
    await waitFor(() => expect(triggerMock).toHaveBeenCalledWith({ count: 12 }));
    // 下一拍拿到 running=false，才算这一批跑完
    await waitFor(() => expect(onDone).toHaveBeenCalled(), { timeout: 2000 });
    expect(screen.getByRole('button', { name: /回填最近 12 个月/ })).toBeInTheDocument();
  });

  it('「补齐 2015-01 起」走 all 参数：业绩最早的那个月一路拉到当月', async () => {
    statusMock.mockResolvedValue(status({ earliest: '2022-09', bossEarliest: '2015-01' }));
    triggerMock.mockResolvedValue({ started: true, message: '开始回填 144 个月', job: status().job });
    render(<HistorySyncCard />);
    const button = await screen.findByRole('button', { name: /补齐 2015-01 起/ });
    fireEvent.click(button);
    await waitFor(() => expect(triggerMock).toHaveBeenCalledWith({ all: true }));
  });

  it('2022-09 之前的月只标「BI 无此月」，不罗列成待同步的债', async () => {
    statusMock.mockResolvedValue(status({
      earliest: '2022-09',
      bossEarliest: '2015-01',
      months: [
        { statMonth: '2015-03', bi: null, boss: { status: 'succeeded', at: '2026-12-11 22:14:00', rows: 49 } },
        { statMonth: '2022-09', bi: { status: 'succeeded', at: '2026-12-11 20:20:00', rows: 177 }, boss: { status: 'succeeded', at: '2026-12-11 20:20:00', rows: 66 } },
      ],
    }));
    render(<HistorySyncCard />);
    expect(await screen.findByText('BI 无此月')).toBeInTheDocument();
    expect(screen.queryByText('未同步')).toBeNull();
  });

  it('说清两边不是同一条时间线：BI 到 2022-09，Boss 业绩更早', async () => {
    statusMock.mockResolvedValue(status({ months: [], bossEarliest: '2015-01' }));
    render(<HistorySyncCard />);
    expect(await screen.findByText(/BI 的续科\/续生明细最早只到 2022-09/)).toBeInTheDocument();
    expect(screen.getByText(/Boss 的合同业绩能追到 2015-01/)).toBeInTheDocument();
    // 早年只有业绩，这句要讲明白，否则用户会以为续科数据丢了
    expect(screen.getByText(/2022-09 之前的月份只有业绩、续科那列空着/)).toBeInTheDocument();
  });
});