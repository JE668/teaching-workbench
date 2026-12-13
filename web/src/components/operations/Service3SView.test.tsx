import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import Service3SView from './Service3SView';
import type { MetricBoard, MetricReport } from '../../lib/metrics';

const fetchBoard = vi.fn();
const fetchBatches = vi.fn();
const fetchRows = vi.fn();
const syncService = vi.fn();

vi.mock('../../lib/metrics', async () => {
  const actual = await vi.importActual<typeof import('../../lib/metrics')>('../../lib/metrics');
  return {
    ...actual,
    fetchMetricBoard: (...args: unknown[]) => fetchBoard(...args),
    fetchTeachingBatches: () => fetchBatches(),
    fetchTeachingRows: (...args: unknown[]) => fetchRows(...args),
  };
});

vi.mock('../../lib/operations', async () => {
  const actual = await vi.importActual<typeof import('../../lib/operations')>('../../lib/operations');
  return {
    ...actual,
    syncTeachingService: (...args: unknown[]) => syncService(...args),
  };
});

function report(overrides: Partial<MetricReport> & Pick<MetricReport, 'code' | 'title'>): MetricReport {
  return {
    group: 'service',
    source: 'teaching',
    note: '',
    status: 'succeeded',
    message: '',
    fetchedAt: '2026-12-08T10:00:00.000Z',
    rows: 12,
    metrics: [],
    missing: [],
    ...overrides,
  };
}

// 故意乱序：页面应按 课堂反馈 → 个辅方案 → 阶段评估 → 课前备课 排
function board(overrides: Partial<MetricBoard> = {}): MetricBoard {
  return {
    months: ['2026-12', '2026-11'],
    month: '2026-12',
    coverage: { ready: 2, total: 10 },
    groups: [
      {
        key: 'service', label: 'S2 服务过程', title: 'Service', hint: '',
        reports: [
          report({
            code: 'teaching.prepare', title: '课前备课（教学平台）', rows: 0,
            status: 'pending', fetchedAt: null,
          }),
          report({
            code: 'teaching.feedback', title: '反馈上传（教学平台）',
            metrics: [
              { key: 'uploadNum', label: '已上传', unit: 'count', value: 36, rows: 12, primary: true },
              { key: 'uploadRate', label: '完成率', unit: 'pct', value: 75, rows: 12, primary: true },
            ],
          }),
          report({
            code: 'teaching.evaluate_analysis', title: '阶段评估（教学平台）', rows: 5,
            metrics: [{ key: 'evaluateNum', label: '已评估', unit: 'count', value: 8, rows: 5, primary: true }],
          }),
          report({
            code: 'teaching.tutorplan', title: '个辅方案（教学平台）', rows: 7,
            metrics: [{ key: 'planNum', label: '方案数', unit: 'count', value: 9, rows: 7, primary: true }],
          }),
        ],
      },
      {
        key: 'study', label: 'S3 学业成果', title: 'Study', hint: '',
        reports: [report({
          code: 'cashflowOrgViewMon', title: '现金流（运营视窗·月）', source: 'bi', group: 'study',
          status: 'pending', rows: 0, fetchedAt: null,
        })],
      },
    ],
    ...overrides,
  };
}

const BATCHES = [
  { batchId: 3, modelType: 'feedback', dept: 'all', startDate: '2026-11-01', endDate: '2026-11-30', rows: 412, createdAt: '2026-12-08T02:10:00.000Z' },
  { batchId: 4, modelType: 'tutorplan', dept: 'math', startDate: '2026-11-01', endDate: '2026-11-30', rows: 21, createdAt: '2026-12-08T02:20:00.000Z' },
];

beforeEach(() => {
  fetchBoard.mockReset();
  fetchBatches.mockReset();
  fetchRows.mockReset();
  syncService.mockReset();
  syncService.mockResolvedValue({ month: '2026-11', blocks: [] });
  fetchBatches.mockResolvedValue([]);
});

describe('Service3SView', () => {
  it('只摆教学服务的四件事，BI 指标不混进来', async () => {
    fetchBoard.mockResolvedValue(board());
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('反馈上传（教学平台）')).toBeInTheDocument();
    expect(screen.getByText('个辅方案（教学平台）')).toBeInTheDocument();
    expect(screen.getByText('阶段评估（教学平台）')).toBeInTheDocument();
    expect(screen.getByText('课前备课（教学平台）')).toBeInTheDocument();
    expect(screen.queryByText('现金流（运营视窗·月）')).not.toBeInTheDocument();
    expect(screen.getByText('75.00%')).toBeInTheDocument();
    // 四块里两块有数
    expect(screen.getByText(/这个共 3 \/ 4 个板块有数/)).toBeInTheDocument();
  });

  it('四个板块按 反馈→个辅→评估→备课 排序，月份可选', async () => {
    fetchBoard.mockResolvedValue(board());
    const { container } = renderWithProviders(<Service3SView />);
    await screen.findByText('反馈上传（教学平台）');
    const titles = Array.from(container.querySelectorAll('p.truncate'))
      .filter(node => node.className.includes('text-sm') && node.className.includes('font-medium'))
      .map(node => node.textContent);
    expect(titles).toEqual([
      '反馈上传（教学平台）',
      '个辅方案（教学平台）',
      '阶段评估（教学平台）',
      '课前备课（教学平台）',
    ]);

    await userEvent.selectOptions(screen.getByLabelText('选择指标月份'), '2026-11');
    await waitFor(() => expect(fetchBoard).toHaveBeenLastCalledWith('2026-11'));
  });

  it('切到还没同步过的月份：自动抓一次，抓完重新读指标', async () => {
    const empty = board({
      month: '2026-11',
      months: ['2026-12', '2026-11'],
      groups: [{
        key: 'service', label: 'S2 服务过程', title: 'Service', hint: '',
        reports: [report({ code: 'teaching.feedback', title: '反馈上传（教学平台）', rows: 0, status: 'pending', metrics: [] })],
      }],
    });
    fetchBoard
      .mockResolvedValueOnce(board())
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(board({ month: '2026-11' }));
    renderWithProviders(<Service3SView />);
    await screen.findByText('反馈上传（教学平台）');

    await userEvent.selectOptions(screen.getByLabelText('选择指标月份'), '2026-11');
    await waitFor(() => expect(syncService).toHaveBeenCalledWith('2026-11'));
    await waitFor(() => expect(fetchBoard).toHaveBeenCalledTimes(3));
    expect(fetchBoard).toHaveBeenLastCalledWith('2026-11');
  });

  it('点「看明细」取那一批的落库行，并按月份筛', async () => {
    fetchBoard.mockResolvedValue(board({ month: '2026-11', months: ['2026-11', '2026-10'] }));
    fetchBatches.mockResolvedValue(BATCHES);
    fetchRows.mockResolvedValue({
      batch: BATCHES[0],
      total: 412,
      rows: [
        { batchId: 3, courseDate: '2026-11-05', studentName: '张三', uploadNum: 2 },
        { batchId: 3, courseDate: '2026-10-28', studentName: '李四', uploadNum: 1 },
      ],
      columns: [
        { key: 'courseDate', label: '上课日期' },
        { key: 'studentName', label: '学生' },
        { key: 'uploadNum', label: '上传数' },
      ],
    });
    renderWithProviders(<Service3SView />);
    await screen.findByText('反馈上传（教学平台）');

    await userEvent.click(screen.getAllByRole('button', { name: '看明细 →' })[0]);
    expect(await screen.findByText('反馈上传（教学平台） · 明细')).toBeInTheDocument();
    expect(fetchRows).toHaveBeenCalledWith(3, 500);
    expect(screen.getByText('张三')).toBeInTheDocument();
    // 10 月那行被月份筛掉
    expect(screen.queryByText('李四')).not.toBeInTheDocument();
  });

  it('这个板块还没跑过提取：点明细直接说清去哪儿跑', async () => {
    fetchBoard.mockResolvedValue(board());
    fetchBatches.mockResolvedValue([]);
    renderWithProviders(<Service3SView />);
    await screen.findByText('反馈上传（教学平台）');
    await userEvent.click(screen.getAllByRole('button', { name: '看明细 →' })[0]);
    expect(await screen.findByText(/课堂反馈 还没有入库记录/)).toBeInTheDocument();
    expect(fetchRows).not.toHaveBeenCalled();
  });

  it('四块全空时说清入口，而不是摆一堆 0', async () => {
    fetchBoard.mockResolvedValue(board({ months: [], month: null, groups: [] }));
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('这四个板块还没有数据')).toBeInTheDocument();
    expect(screen.getByText(/去「教学数据提取」跑一次/)).toBeInTheDocument();
  });

  it('教学数据入库记录列出每次提取的行数，并能看这一批明细', async () => {
    fetchBoard.mockResolvedValue(board({ months: [], month: null, groups: [] }));
    fetchBatches.mockResolvedValue(BATCHES);
    fetchRows.mockResolvedValue({
      batch: BATCHES[0], total: 412,
      rows: [{ batchId: 3, courseDate: '2026-11-05', studentName: '张三', uploadNum: 2 }],
      columns: [{ key: 'courseDate', label: '上课日期' }, { key: 'uploadNum', label: '上传数' }],
    });
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('教学数据入库记录')).toBeInTheDocument();
    expect(screen.getAllByText('课堂反馈').length).toBeGreaterThan(0);
    expect(screen.getByText('412')).toBeInTheDocument();
    expect(screen.getAllByText('2026-11-01 ~ 2026-11-30').length).toBeGreaterThan(0);

    await userEvent.click(screen.getAllByRole('button', { name: '明细' })[0]);
    expect(await screen.findByText('课堂反馈 · 明细')).toBeInTheDocument();
    expect(fetchRows).toHaveBeenCalledWith(3, 500);
  });
});
