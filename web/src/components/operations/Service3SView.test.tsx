import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import Service3SView from './Service3SView';
import type { MetricBoard } from '../../lib/metrics';

const fetchBoard = vi.fn();
const fetchBatches = vi.fn();
const syncMetrics = vi.fn();

vi.mock('../../lib/metrics', async () => {
  const actual = await vi.importActual<typeof import('../../lib/metrics')>('../../lib/metrics');
  return {
    ...actual,
    fetchMetricBoard: (...args: unknown[]) => fetchBoard(...args),
    fetchTeachingBatches: () => fetchBatches(),
    syncMetrics: (...args: unknown[]) => syncMetrics(...args),
  };
});

function board(overrides: Partial<MetricBoard> = {}): MetricBoard {
  return {
    months: ['2026-12', '2026-11'],
    month: '2026-12',
    coverage: { ready: 3, total: 11 },
    groups: [
      {
        key: 'subject', label: 'S1 学科运营', title: 'Subject', hint: '饱和度与周平均',
        reports: [{
          code: 'subjectGroupSaturationMon', title: '饱和度（科组·月）', group: 'subject', source: 'bi',
          note: '饱和度 = 已排/可排', status: 'succeeded', message: '拿到 3 行', fetchedAt: '2026-12-08T10:00:00.000Z',
          rows: 3,
          metrics: [{ key: 'saturation', label: '饱和度', unit: 'pct', value: 72.5, rows: 3, primary: true }],
          missing: [],
        }],
      },
      {
        key: 'service', label: 'S2 服务过程', title: 'Service', hint: '反馈与备课',
        reports: [{
          code: 'teaching.feedback', title: '反馈上传（教学平台）', group: 'service', source: 'teaching',
          note: '按上课日期归月', status: 'succeeded', message: '', fetchedAt: null, rows: 12,
          metrics: [
            { key: 'uploadNum', label: '已上传', unit: 'count', value: 36, rows: 12, primary: true },
            { key: 'uploadRate', label: '完成率', unit: 'pct', value: 75, rows: 12, primary: true },
          ],
          missing: [],
        }],
      },
      {
        key: 'study', label: 'S3 学业成果', title: 'Study', hint: '续结比与现金流',
        reports: [{
          code: 'cashflowOrgViewMon', title: '现金流（运营视窗·月）', group: 'study', source: 'bi',
          note: '运营视窗的现金流', status: 'pending', message: '', fetchedAt: null, rows: 0,
          metrics: [], missing: [],
        }],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  fetchBoard.mockReset();
  fetchBatches.mockReset();
  syncMetrics.mockReset();
  fetchBatches.mockResolvedValue([]);
});

describe('Service3SView', () => {
  it('没有任何指标时说清两条入口，而不是摆一堆 0', async () => {
    fetchBoard.mockResolvedValue(board({ months: [], month: null, groups: board().groups }));
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('还没有任何 3S 指标')).toBeInTheDocument();
    expect(screen.getByText(/跑一次（跑完自动入库）/)).toBeInTheDocument();
  });

  it('按 3S 分组展示，月份可切换；没同步过的报表标「还没同步」', async () => {
    fetchBoard.mockResolvedValue(board());
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('S1 学科运营')).toBeInTheDocument();
    expect(screen.getByText('S2 服务过程')).toBeInTheDocument();
    expect(screen.getByText('S3 学业成果')).toBeInTheDocument();
    expect(screen.getByText('72.50%')).toBeInTheDocument();
    expect(screen.getByText('36')).toBeInTheDocument();
    expect(screen.getByText('75.00%')).toBeInTheDocument();
    expect(screen.getByText('还没同步')).toBeInTheDocument();
    expect(screen.getByText(/3 \/ 11 张表有数/)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('选择指标月份'), '2026-11');
    await waitFor(() => expect(fetchBoard).toHaveBeenLastCalledWith('2026-11'));
  });

  it('同步遇到 BI 过期：把后端原话显示出来', async () => {
    fetchBoard.mockResolvedValue(board());
    syncMetrics.mockRejectedValue(new Error('BI 会话已过期：在 BI 页面重新登录后，把 Cookie 重新保存一次'));
    renderWithProviders(<Service3SView />);
    await screen.findByText('S1 学科运营');
    await userEvent.click(screen.getByRole('button', { name: '同步最近 6 个月' }));
    expect(await screen.findByText(/BI 会话已过期/)).toBeInTheDocument();
  });

  it('教学数据入库记录列出每次提取的行数', async () => {
    fetchBoard.mockResolvedValue(board());
    fetchBatches.mockResolvedValue([
      { batchId: 3, modelType: 'feedback', dept: 'all', startDate: '2026-11-01', endDate: '2026-11-30', rows: 412, createdAt: '2026-12-08T02:10:00.000Z' },
    ]);
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('教学数据入库记录')).toBeInTheDocument();
    expect(screen.getByText('课堂反馈')).toBeInTheDocument();
    expect(screen.getByText('412')).toBeInTheDocument();
    expect(screen.getByText('2026-11-01 ~ 2026-11-30')).toBeInTheDocument();
  });
});
