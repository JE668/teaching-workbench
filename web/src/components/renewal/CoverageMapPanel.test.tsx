import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CoverageMapPanel from './CoverageMapPanel';
import { renderWithProviders } from '../../test/test-utils';
import {
  fetchDataCoverageMap,
  type CoverageCell,
  type CoveragePeriod,
  type DataCoverageMap,
} from '../../lib/dataCoverage';

vi.mock('../../lib/dataCoverage', () => ({ fetchDataCoverageMap: vi.fn() }));
const fetchMap = fetchDataCoverageMap as Mock;
const missing = (period: string): CoverageCell => ({ period, state: 'missing', rows: 0, latestAt: null });
const covered = (period: string, rows: number, latestAt = '2026-12-23T09:00:00Z'): CoverageCell => ({
  period,
  state: 'covered',
  rows,
  latestAt,
});
const period = (value: string, current = false): CoveragePeriod => ({
  period: value,
  label: value,
  start: value,
  end: value,
  current,
});
const nov = period('2026-11');
const dec = period('2026-12', true);
const weekA = period('2026-12-14');
const weekB = period('2026-12-21', true);
const dayA = period('2026-12-23');
const dayB = period('2026-12-24', true);
function fixture(): DataCoverageMap {
  return {
    asOf: '2026-12-24',
    sections: [
      {
        cadence: 'month',
        label: '月度数据',
        hint: '近 12 个自然月（含本月）',
        periods: [nov, dec],
        items: [
          {
            key: 'live_perf',
            label: '个人业绩明细',
            domain: 'performance',
            source: 'BOSS',
            scope: 'shared',
            description: '合同级续费业绩',
            cadence: 'month',
            cells: [missing('2026-11'), covered('2026-12', 220)],
            covered: 1,
            missing: 1,
            latestAt: '2026-12-23T09:00:00Z',
          },
          {
            key: 'subject_detail',
            label: '续科率科次明细',
            domain: 'renewal',
            source: 'BI / Excel',
            scope: 'account',
            description: '学生×科目的续科清单',
            cadence: 'month',
            cells: [covered('2026-11', 10), covered('2026-12', 364)],
            covered: 2,
            missing: 0,
            latestAt: '2026-12-22T09:00:00Z',
          },
        ],
      },
      {
        cadence: 'week',
        label: '周度数据',
        hint: '近 8 个自然周',
        periods: [weekA, weekB],
        items: [
          {
            key: 'plan_course',
            label: '排课计划（周）',
            domain: 'schedule',
            source: 'BI',
            scope: 'shared',
            description: '按周留存的排课快照',
            cadence: 'week',
            cells: [covered('2026-12-14', 216), covered('2026-12-21', 224)],
            covered: 2,
            missing: 0,
            latestAt: null,
          },
        ],
      },
      {
        cadence: 'day',
        label: '逐日数据',
        hint: '近 14 个自然日',
        periods: [dayA, dayB],
        items: [
          {
            key: 'daily_income',
            label: '财务日营业收入',
            domain: 'finance',
            source: 'BI',
            scope: 'shared',
            description: '财务确认口径的逐日收入',
            cadence: 'day',
            cells: [covered('2026-12-23', 8), missing('2026-12-24')],
            covered: 1,
            missing: 1,
            latestAt: '2026-12-24T01:00:00Z',
          },
        ],
      },
    ],
    snapshots: [
      {
        key: 'attendance',
        label: '个性化逐节考勤最新快照',
        domain: 'schedule',
        source: 'BI',
        scope: 'account',
        description: '当前账号最新快照',
        status: 'covered',
        snapshotDate: '2026-12-23',
        fetchedAt: '2026-12-23T09:00:00Z',
        rows: 1312,
        range: { from: '2026-12-01', to: '2026-12-23' },
      },
      {
        key: 'plan_balance',
        label: '科目余额快照',
        domain: 'schedule',
        source: 'BI',
        scope: 'shared',
        description: '最近一次余额观测',
        status: 'missing',
        snapshotDate: null,
        fetchedAt: null,
        rows: 0,
        range: null,
      },
    ],
    summary: { calendarDatasets: 4, snapshotDatasets: 2, cellsCovered: 6, cellsMissing: 2, datasetsWithGaps: 2 },
    notes: ['没有记录可能是还没同步、尚未产生业务或表未映射，不等于业务为零。'],
  };
}

describe('CoverageMapPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMap.mockResolvedValue(fixture());
  });

  it('按周期展示行数、缺口、账号与共享口径以及最新快照', async () => {
    renderWithProviders(<CoverageMapPanel />);
    expect(screen.getByRole('status')).toHaveTextContent('正在读取数据覆盖地图');
    const row = await screen.findByTestId('coverage-row-live_perf');
    expect(within(row).getByText('个人业绩明细')).toBeInTheDocument();
    expect(within(row).getByText('共享表')).toBeInTheDocument();
    expect(within(row).getByText('BOSS')).toBeInTheDocument();
    expect(screen.getByTestId('coverage-cell-live_perf-2026-12')).toHaveTextContent('220');
    expect(screen.getByTestId('coverage-cell-live_perf-2026-12')).toHaveAttribute('data-state', 'covered');
    expect(screen.getByTestId('coverage-cell-live_perf-2026-11')).toHaveAttribute('data-state', 'missing');
    expect(screen.getByTestId('coverage-cell-live_perf-2026-11')).toHaveAttribute(
      'title',
      expect.stringContaining('不等于业务为零'),
    );
    expect(within(screen.getByTestId('coverage-row-subject_detail')).getByText('本账号')).toBeInTheDocument();
    expect(within(screen.getByTestId('coverage-section-month')).getAllByText('本期')).toHaveLength(1);
    expect(screen.getByTestId('coverage-cells-covered')).toHaveTextContent('6/ 8 格');
    expect(screen.getByTestId('coverage-cells-missing')).toHaveTextContent('2格');
    expect(screen.getByTestId('coverage-snapshots-covered')).toHaveTextContent('1/ 2 类');
    const snapshot = screen.getByTestId('coverage-snapshot-attendance');
    expect(snapshot).toHaveTextContent('已有快照');
    expect(snapshot).toHaveTextContent('1,312 行');
    expect(snapshot).toHaveTextContent('2026-12-23');
    expect(snapshot).toHaveTextContent('2026-12-01 ~ 2026-12-23');
    expect(within(snapshot).getByText('本账号')).toBeInTheDocument();
    expect(screen.getByTestId('coverage-snapshot-plan_balance')).toHaveTextContent('未见快照');
    expect(screen.getByText(/窗口之外未作判定/)).toBeInTheDocument();
  });

  it('只看有缺口的类别时隐藏完整类别，再点恢复全部', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CoverageMapPanel />);
    await screen.findByTestId('coverage-row-live_perf');
    await user.click(screen.getByRole('button', { name: '只看有缺口的类别' }));
    expect(screen.getByRole('button', { name: '显示全部类别' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('coverage-row-live_perf')).toBeInTheDocument();
    expect(screen.getByTestId('coverage-row-daily_income')).toBeInTheDocument();
    expect(screen.queryByTestId('coverage-row-subject_detail')).not.toBeInTheDocument();
    expect(screen.queryByTestId('coverage-row-plan_course')).not.toBeInTheDocument();
    expect(screen.getByTestId('coverage-section-month')).toHaveTextContent('1 / 2 类');
    await user.click(screen.getByRole('button', { name: '显示全部类别' }));
    expect(screen.getByTestId('coverage-row-subject_detail')).toBeInTheDocument();
    expect(screen.getByTestId('coverage-row-plan_course')).toBeInTheDocument();
  });

  it('读取失败给原因和重试入口，重新读取后显示地图', async () => {
    const user = userEvent.setup();
    fetchMap.mockRejectedValueOnce(new Error('服务暂时不可用')).mockResolvedValueOnce(fixture());
    renderWithProviders(<CoverageMapPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('服务暂时不可用');
    expect(screen.queryByTestId('coverage-row-live_perf')).not.toBeInTheDocument();
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: '重新读取' }));
    await waitFor(() => expect(fetchMap).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('coverage-row-live_perf')).toHaveTextContent('个人业绩明细');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
