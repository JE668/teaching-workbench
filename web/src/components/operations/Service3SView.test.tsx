import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import Service3SView from './Service3SView';
import type { MetricBoard, MetricReport } from '../../lib/metrics';
import type { OpsTeachingServiceBoard } from '../../lib/operations';

const fetchBoard = vi.fn();
const fetchBatches = vi.fn();
const fetchRows = vi.fn();
const syncService = vi.fn();
const fetchDetail = vi.fn();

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
    fetchTeachingService: (...args: unknown[]) => fetchDetail(...args),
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
        key: 'service',
        label: 'S2 服务过程',
        title: 'Service',
        hint: '',
        reports: [
          report({
            code: 'teaching.prepare',
            title: '课前备课（教学平台）',
            rows: 0,
            status: 'pending',
            fetchedAt: null,
          }),
          report({
            code: 'teaching.feedback',
            title: '反馈上传（教学平台）',
            metrics: [
              { key: 'uploadNum', label: '已上传', unit: 'count', value: 36, rows: 12, primary: true },
              { key: 'uploadRate', label: '完成率', unit: 'pct', value: 75, rows: 12, primary: true },
            ],
          }),
          report({
            code: 'teaching.evaluate_analysis',
            title: '阶段评估（教学平台）',
            rows: 5,
            metrics: [{ key: 'evaluateNum', label: '已评估', unit: 'count', value: 8, rows: 5, primary: true }],
          }),
          report({
            code: 'teaching.tutorplan',
            title: '个辅方案（教学平台）',
            rows: 7,
            metrics: [{ key: 'planNum', label: '方案数', unit: 'count', value: 9, rows: 7, primary: true }],
          }),
        ],
      },
      {
        key: 'study',
        label: 'S3 学业成果',
        title: 'Study',
        hint: '',
        reports: [
          report({
            code: 'cashflowOrgViewMon',
            title: '现金流（运营视窗·月）',
            source: 'bi',
            group: 'study',
            status: 'pending',
            rows: 0,
            fetchedAt: null,
          }),
        ],
      },
    ],
    ...overrides,
  };
}

const BATCHES = [
  {
    batchId: 3,
    modelType: 'feedback',
    dept: 'all',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    rows: 412,
    createdAt: '2026-12-08T02:10:00.000Z',
  },
  {
    batchId: 4,
    modelType: 'tutorplan',
    dept: 'math',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    rows: 21,
    createdAt: '2026-12-08T02:20:00.000Z',
  },
];

const DETAIL: OpsTeachingServiceBoard = {
  month: '2026-12',
  hasRows: true,
  groups: [
    {
      key: '数学组',
      label: '数学组',
      rows: 120,
      must: 491,
      done: 335,
      rate: 68.2,
      blocks: [
        { code: 'feedback', label: '课堂反馈', must: 265, done: 180, rate: 67.9 },
        { code: 'tutorplan', label: '个辅方案', must: 6, done: 5, rate: 83.3 },
        { code: 'evaluate_analysis', label: '阶段评估', must: 200, done: 90, rate: 45 },
        { code: 'prepare', label: '课前备课', must: 620, done: 300, rate: 48.4 },
      ],
    },
    {
      key: '文科组',
      label: '文科组',
      rows: 80,
      must: 300,
      done: 190,
      rate: 63.3,
      blocks: [
        { code: 'feedback', label: '课堂反馈', must: 150, done: 100, rate: 66.7 },
        { code: 'tutorplan', label: '个辅方案', must: 3, done: 3, rate: 100 },
        { code: 'evaluate_analysis', label: '阶段评估', must: 130, done: 55, rate: 42.3 },
        { code: 'prepare', label: '课前备课', must: 420, done: 200, rate: 47.6 },
      ],
    },
  ],
  blocks: [
    { code: 'feedback', label: '课堂反馈', must: 415, done: 280, rate: 67.5 },
    { code: 'tutorplan', label: '个辅方案', must: 9, done: 8, rate: 88.9 },
    { code: 'evaluate_analysis', label: '阶段评估', must: 330, done: 145, rate: 43.9 },
    { code: 'prepare', label: '课前备课', must: 1040, done: 500, rate: 48.1 },
  ],
  byTeacher: [
    { teacher: '钱老师', missing: 12, count: 3 },
    { teacher: '吴老师', missing: 4, count: 1 },
  ],
  unfinished: {
    total: 4,
    byModel: [
      { code: 'feedback', label: '课堂反馈', count: 2, missing: 8 },
      { code: 'tutorplan', label: '个辅方案', count: 1, missing: 1 },
      { code: 'evaluate_analysis', label: '阶段评估', count: 1, missing: 7 },
      { code: 'prepare', label: '课前备课', count: 0, missing: 0 },
    ],
    items: [
      {
        model: 'feedback',
        label: '课堂反馈',
        group: '数学组',
        teacher: '钱老师',
        student: '张三',
        subject: '数学',
        date: '2026-12-03',
        state: '已上课',
        must: 2,
        done: 0,
        missing: 2,
      },
      {
        model: 'feedback',
        label: '课堂反馈',
        group: '文科组',
        teacher: '吴老师',
        student: '李四',
        subject: '英语',
        date: '2026-12-05',
        state: '已上课',
        must: 6,
        done: 0,
        missing: 6,
      },
      {
        model: 'tutorplan',
        label: '个辅方案',
        group: '数学组',
        teacher: '钱老师',
        student: '王五',
        subject: '数学',
        date: '2026-12-08',
        state: '待完成',
        must: 1,
        done: 0,
        missing: 1,
      },
      {
        model: 'evaluate_analysis',
        label: '阶段评估',
        group: '数学组',
        teacher: '钱老师',
        student: '赵六',
        subject: '数学',
        date: '—',
        state: '待评估',
        must: 7,
        done: 0,
        missing: 7,
      },
    ],
    truncated: false,
  },
  note: '按教学平台明细行统计。',
};

beforeEach(() => {
  fetchBoard.mockReset();
  fetchBatches.mockReset();
  fetchRows.mockReset();
  syncService.mockReset();
  fetchDetail.mockReset();
  syncService.mockResolvedValue({ month: '2026-11', blocks: [] });
  fetchBatches.mockResolvedValue([]);
  fetchDetail.mockResolvedValue({
    ...DETAIL,
    hasRows: false,
    groups: [],
    blocks: [],
    unfinished: { total: 0, byModel: [], items: [], truncated: false },
  });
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

  it('四块缺口按绝对缺口排，合计给出已完成/应完成', async () => {
    const metric = (key: string, value: number, primary = false) => ({
      key,
      label: key,
      unit: 'count' as const,
      value,
      rows: 1,
      primary,
    });
    fetchBoard.mockResolvedValue(
      board({
        groups: [
          {
            key: 'service',
            label: 'S2 服务过程',
            title: 'Service',
            hint: '',
            reports: [
              report({
                code: 'teaching.feedback',
                title: '反馈上传（教学平台）',
                metrics: [metric('mustUploadNum', 521), metric('uploadNum', 347), metric('uploadRate', 66.6, true)],
              }),
              report({
                code: 'teaching.tutorplan',
                title: '个辅方案（教学平台）',
                metrics: [metric('mustUploadNum', 11), metric('uploadNum', 10), metric('uploadRate', 90.9, true)],
              }),
              report({
                code: 'teaching.evaluate_analysis',
                title: '阶段评估（教学平台）',
                metrics: [metric('mustUploadNum', 416), metric('uploadNum', 179), metric('uploadRate', 43, true)],
              }),
              report({
                code: 'teaching.prepare',
                title: '课前备课（教学平台）',
                metrics: [metric('mustUploadNum', 1318), metric('uploadNum', 625), metric('uploadRate', 47.4, true)],
              }),
            ],
          },
        ],
      }),
    );
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('四块缺口 · 先补哪一块')).toBeInTheDocument();
    expect(screen.getByText('1,161')).toBeInTheDocument();
    expect(screen.getByText(/2,266/)).toBeInTheDocument();
    expect(screen.getByText('1,105')).toBeInTheDocument();
    expect(screen.getByText(/693/)).toBeInTheDocument();
    expect(screen.getByText(/^缺口 1$/)).toBeInTheDocument();
  });

  it('科组完成率把四块摊到数学组/文科组，并给出合计', async () => {
    fetchBoard.mockResolvedValue(board());
    fetchDetail.mockResolvedValue(DETAIL);
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('科组完成率 · 四块横向对比')).toBeInTheDocument();
    expect(screen.getAllByText('数学组').length).toBeGreaterThan(0);
    expect(screen.getByText('68.20%')).toBeInTheDocument();
    expect(screen.getByText('63.30%')).toBeInTheDocument();
    expect(screen.getByText('335 / 491')).toBeInTheDocument();
  });

  it('未完成看板先按老师收口，再按模块筛具体学生', async () => {
    fetchBoard.mockResolvedValue(board());
    fetchDetail.mockResolvedValue(DETAIL);
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('未完成看板 · 谁还欠着')).toBeInTheDocument();
    expect(screen.getByText(/条未完成 · 缺口 16/)).toBeInTheDocument();
    expect(screen.getAllByText(/钱老师/).length).toBeGreaterThan(0);
    expect(screen.getByText('张三')).toBeInTheDocument();
    expect(screen.getByText('王五')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '课堂反馈 2' }));
    expect(screen.getByText('张三')).toBeInTheDocument();
    expect(screen.getByText('李四')).toBeInTheDocument();
    expect(screen.queryByText('王五')).toBeNull();
  });

  it('点科组×模块格子直接下钻到该科组的阶段评估未完成，再点恢复全部', async () => {
    fetchBoard.mockResolvedValue(board());
    fetchDetail.mockResolvedValue(DETAIL);
    renderWithProviders(<Service3SView />);
    const cell = await screen.findByRole('button', { name: '数学组 阶段评估 未完成 110' });
    await userEvent.click(cell);
    expect(cell).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('赵六')).toBeInTheDocument();
    expect(screen.queryByText('张三')).toBeNull();
    expect(screen.queryByText('李四')).toBeNull();
    expect(screen.getByRole('button', { name: '阶段评估 1' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(cell);
    expect(screen.getByText('张三')).toBeInTheDocument();
    expect(screen.getByText('李四')).toBeInTheDocument();
  });

  it('只有汇总没有明细时，说清去哪儿补明细', async () => {
    fetchBoard.mockResolvedValue(board());
    renderWithProviders(<Service3SView />);
    expect(await screen.findByText('这个月只有汇总，没有明细行')).toBeInTheDocument();
    expect(screen.getByText(/去「教学数据提取」把这个月重跑一次/)).toBeInTheDocument();
  });

  it('四个板块按 反馈→个辅→评估→备课 排序，月份可选', async () => {
    fetchBoard.mockResolvedValue(board());
    const { container } = renderWithProviders(<Service3SView />);
    await screen.findByText('反馈上传（教学平台）');
    const titles = Array.from(container.querySelectorAll('p.truncate'))
      .filter((node) => node.className.includes('text-sm') && node.className.includes('font-medium'))
      .map((node) => node.textContent);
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
      groups: [
        {
          key: 'service',
          label: 'S2 服务过程',
          title: 'Service',
          hint: '',
          reports: [
            report({
              code: 'teaching.feedback',
              title: '反馈上传（教学平台）',
              rows: 0,
              status: 'pending',
              metrics: [],
            }),
          ],
        },
      ],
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
      batch: BATCHES[0],
      total: 412,
      rows: [{ batchId: 3, courseDate: '2026-11-05', studentName: '张三', uploadNum: 2 }],
      columns: [
        { key: 'courseDate', label: '上课日期' },
        { key: 'uploadNum', label: '上传数' },
      ],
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

  it('顶部待办卡点一下就下钻到那一块未完成，模块口径一起带过去', async () => {
    fetchBoard.mockResolvedValue(board());
    fetchDetail.mockResolvedValue(DETAIL);
    renderWithProviders(<Service3SView />);
    await screen.findByText('我的教学服务待办 · 今天先看这几件');
    await userEvent.click(screen.getByRole('button', { name: '看阶段测试的未完成明细' }));
    expect(screen.getByText('赵六')).toBeInTheDocument();
    expect(screen.queryByText('张三')).toBeNull();
    expect(screen.getByRole('button', { name: '阶段评估 1' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('待办卡里点老师名字：只留这位老师那几条，模块一起切过去，能清除', async () => {
    fetchBoard.mockResolvedValue(board());
    fetchDetail.mockResolvedValue(DETAIL);
    renderWithProviders(<Service3SView />);
    await screen.findByText('我的教学服务待办 · 今天先看这几件');
    await userEvent.click(screen.getByRole('button', { name: '只看课堂反馈里 吴老师 的未完成' }));
    expect(screen.getByText('李四')).toBeInTheDocument();
    expect(screen.queryByText('张三')).toBeNull();
    expect(screen.getByRole('button', { name: '课堂反馈 2' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: '只看 吴老师 · 清除' }));
    expect(screen.getByText('张三')).toBeInTheDocument();
  });
});
