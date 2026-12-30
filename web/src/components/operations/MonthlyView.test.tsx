import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MonthlyView from './MonthlyView';
import { renderWithProviders } from '../../test/test-utils';
import { api } from '../../api/client';
import type { OpsMonthlyBoard } from '../../lib/operations';

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    request: vi.fn(),
    upload: vi.fn(),
    delete: vi.fn(),
  },
}));

const get = api.get as Mock;
const post = api.post as Mock;
const request = api.request as Mock;

function board(overrides: Partial<OpsMonthlyBoard> = {}): OpsMonthlyBoard {
  return {
    month: '2026-12',
    months: ['2026-12', '2026-11'],
    dataThrough: '2026-12-12',
    columns: ['数学组', '文科组', '理综组', '校区'],
    rows: [
      {
        key: 'renewFinish',
        label: '当月续结比',
        hint: '续科科次 ÷（续科 + 结课）；BI 原表口径',
        cells: {
          数学组: { value: 98.91, unit: 'pct', detail: '续科 91 ÷（续科 91 + 结课 1）', stale: false },
          文科组: { value: 94.9, unit: 'pct', detail: null, stale: false },
          理综组: { value: 89.1, unit: 'pct', detail: null, stale: false },
          校区: { value: 95.15, unit: 'pct', detail: null, stale: false },
        },
      },
      {
        key: 'activeStop',
        label: '当月激停比',
        hint: '停课科次 ÷ 在册科次；BI 原表口径',
        cells: {
          数学组: { value: 71, unit: 'pct', detail: 'BI 原表：本月新增停课 3 科次、停课激活 0、在册 10', stale: false },
          文科组: { value: null, unit: 'pct', detail: null, stale: true },
          理综组: { value: 67, unit: 'pct', detail: null, stale: false },
          校区: { value: 67, unit: 'pct', detail: null, stale: false },
        },
      },
      {
        key: 'churn',
        label: '当月科次流失率',
        hint: '（新增结课 + 新增停课 − 停课激活）÷ 当月辅导科次',
        cells: {
          数学组: { value: 1.3, unit: 'pct', detail: '结课 1 + 停课 3 − 激活 2 ＝ 2 ÷ 153', stale: false },
          文科组: { value: -5.8, unit: 'pct', detail: null, stale: false },
          理综组: { value: 3.4, unit: 'pct', detail: null, stale: false },
          校区: { value: 0, unit: 'pct', detail: null, stale: false },
        },
      },
    ],
    churn: {
      rate: 0,
      finish: 10,
      stop: 9,
      reactivated: 19,
      subjects: 314,
      byColumn: {
        数学组: { rate: 1.3, finish: 1, stop: 3, reactivated: 2, subjects: 153 },
        文科组: { rate: -5.8, finish: 3, stop: 0, reactivated: 9, subjects: 103 },
        理综组: { rate: 3.4, finish: 6, stop: 4, reactivated: 8, subjects: 58 },
        校区: { rate: 0, finish: 10, stop: 9, reactivated: 19, subjects: 314 },
      },
    },
    revenue: {
      month: '2026-12',
      total: 495496.5,
      byProduct: [
        { label: '1对1', value: 180552, share: 36.4 },
        { label: '小班', value: 240850, share: 48.6 },
      ],
    },
    cashflow: {
      month: '2026-12',
      total: 3575171.5,
      byProduct: [{ label: '一对一', value: 3384545, share: 94.7 }],
      byContract: [{ label: '续费合同', value: 3482766, share: 97.4 }],
      byOrg: [{ label: '小榄龙山学习中心', value: 3575171.5, share: 100 }],
    },
    service: {
      done: 4,
      total: 4,
      missing: [],
      syncedAt: '2026-12-12 18:20',
      blocks: [
        {
          code: 'teaching.feedback',
          label: '课堂反馈',
          rate: 66.6,
          uploaded: 347,
          must: 521,
          rows: 521,
          rateLabel: '完成率',
          status: 'succeeded',
          message: null,
        },
        {
          code: 'teaching.tutorplan',
          label: '个辅方案',
          rate: 90.9,
          uploaded: 10,
          must: 11,
          rows: 11,
          rateLabel: '完成率',
          status: 'succeeded',
          message: null,
        },
        {
          code: 'teaching.evaluate_analysis',
          label: '阶段评估',
          rate: 43,
          uploaded: 179,
          must: 416,
          rows: 416,
          rateLabel: '考核率',
          status: 'succeeded',
          message: null,
        },
        {
          code: 'teaching.prepare',
          label: '课前备课',
          rate: 44.3,
          uploaded: 532,
          must: 1200,
          rows: 1200,
          rateLabel: '完成率',
          status: 'succeeded',
          message: null,
        },
      ],
    },
    consumption: { months: ['2026-11', '2026-12'], hours: [2673.5, 634.3], subjects: [370, 310], students: [265, 230] },
    stale: [],
    ...overrides,
  };
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  request.mockReset();
  request.mockResolvedValue({ months: ['2026-12'], snapshotRows: 0, consume: [] });
  get.mockImplementation(() => Promise.resolve({ board: board() }));
});

describe('MonthlyView', () => {
  it('指标矩阵按列给值，没同步的格子写「待同步」而不是 0', async () => {
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText('当月续结比')).toBeInTheDocument();
    expect(screen.getByText('98.91%')).toBeInTheDocument();
    expect(screen.getByText('95.15%')).toBeInTheDocument();
    // 文科组的激停比 stale：不印百分数，印待同步
    expect(screen.getAllByText('待同步')).toHaveLength(1);
    // 激停比是 BI 原表值，页面上要标出来
    expect(screen.getAllByText('BI 原表').length).toBe(3);
  });

  it('当月没过完时，最后一根柱子标「进行中」，不当成整月', async () => {
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText('634 h')).toBeInTheDocument();
    expect(screen.getByText('进行中')).toBeInTheDocument();
  });

  it('换月份重新取数', async () => {
    renderWithProviders(<MonthlyView reportId={4} />);
    await screen.findByText('当月续结比');
    await userEvent.selectOptions(screen.getByLabelText('月份'), '2026-11');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/monthly?month=2026-11'));
  });

  it('流失率三块可点开看明细', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly/churn')) {
        return Promise.resolve({
          key: 'stop',
          title: '新增停课',
          rows: [{ student: '孙沐羽', subject: '数学', date: '20261209', note: '剩余 66 h' }],
        });
      }
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    await userEvent.click(await screen.findByRole('button', { name: /新增停课 9/ }));
    expect(await screen.findByRole('dialog', { name: /新增停课/ })).toBeInTheDocument();
    expect(screen.getByText('孙沐羽')).toBeInTheDocument();
  });

  it('明细为空时给出为什么空，而不是一张白表', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly/churn')) {
        return Promise.resolve({ key: 'finish', title: '新增结课', rows: [] });
      }
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    await userEvent.click(await screen.findByRole('button', { name: /新增结课 10/ }));
    expect(await screen.findByText(/这个月的明细还没同步/)).toBeInTheDocument();
  });

  it('流失明细按所选科组下钻，并展示科组与事件类型', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly/churn')) {
        return Promise.resolve({
          key: 'stop',
          column: '数学组',
          title: '2026-12 数学组 新增停课',
          rows: [
            {
              student: '孙沐羽',
              subject: '数学',
              group: '数学组',
              event: '新增停课',
              eventKey: 'stop',
              date: '2026-12-09',
              note: '剩余 66 h',
            },
          ],
        });
      }
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    await screen.findByText('当月续结比');
    await userEvent.selectOptions(screen.getByLabelText('流失明细科组'), '数学组');
    await userEvent.click(screen.getByRole('button', { name: /新增停课 3/ }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        '/operations/monthly/churn?month=2026-12&key=stop&group=' + encodeURIComponent('数学组'),
      ),
    );
    const dialog = await screen.findByRole('dialog', { name: /数学组 新增停课/ });
    expect(dialog).toHaveTextContent('科组');
    expect(dialog).toHaveTextContent('事件');
    expect(dialog).toHaveTextContent('孙沐羽');
    expect(dialog).toHaveTextContent('数学组');
  });

  it('从科次流失率矩阵点格子直接按该列打开事件，不再先弹 BI 口径', async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly/churn')) {
        return Promise.resolve({
          key: 'all',
          column: '数学组',
          title: '2026-12 数学组 科次流失事件',
          rows: [
            {
              student: '孙沐羽',
              subject: '数学',
              group: '数学组',
              event: '新增停课',
              eventKey: 'stop',
              date: '2026-12-09',
              note: '剩余 66 h',
            },
          ],
        });
      }
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    await userEvent.click(await screen.findByRole('button', { name: '1.30%' }));
    expect(await screen.findByRole('dialog', { name: /数学组 科次流失事件/ })).toHaveTextContent('孙沐羽');
    expect(get).toHaveBeenCalledWith(
      '/operations/monthly/churn?month=2026-12&key=all&group=' + encodeURIComponent('数学组'),
    );
  });

  it('营业收入与现金流各给结构占比', async () => {
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText('营业收入 · 2026-12')).toBeInTheDocument();
    expect(screen.getByText('49.55 万')).toBeInTheDocument();
    expect(screen.getByText(/48\.60%/)).toBeInTheDocument();
    expect(screen.getByText('续费合同')).toBeInTheDocument();
  });

  it('有没同步的报表时先说明，并且可以一键同步', async () => {
    request.mockResolvedValue({ months: ['2026-12'], snapshotRows: 8000, consume: [] });
    get.mockImplementationOnce(() => Promise.resolve({ board: board({ stale: ['rptXhIncomeCampusMon'] }) }));
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText(/1 项数据还没同步/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /从 BI 同步/ }));
    // 6 个月同步要十几分钟，不能再用 15 秒默认超时：显式给 8 分钟并在体里带 monthCount
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/operations/monthly/sync', {
        method: 'POST',
        body: JSON.stringify({ monthCount: 6 }),
        timeoutMs: 480000,
      }),
    );
  });

  it('教学服务 3S 四块给率与分子分母，不只是一句「有没有数」', async () => {
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText('教学服务 3S · 2026-12')).toBeInTheDocument();
    // pct2 保留两位：0.666 → 66.60%
    expect(screen.getByText('66.60%')).toBeInTheDocument();
    expect(screen.getByText('完成率 347 / 521 · 521 行')).toBeInTheDocument();
    expect(screen.getByText('考核率 179 / 416 · 416 行')).toBeInTheDocument();
    expect(screen.getByText(/上次同步 2026-12-12 18:20/)).toBeInTheDocument();
  });

  it('3S 四个维度各占一行，分别显示三个科组与校区的完成率', async () => {
    const base = board();
    const cell = (
      value: number | null,
      detail: string,
      extra: Partial<OpsMonthlyBoard['rows'][number]['cells']['校区']> = {},
    ) => ({ value, unit: 'pct' as const, detail, stale: false, ...extra });
    const make = (key: string, label: string, rates: [number | null, number | null, number | null, number | null]) => ({
      key: 'service3s:' + key,
      label: '3S · ' + label,
      hint: label + '：已完成 ÷ 应完成',
      cells: {
        数学组: cell(rates[0], '数学组 ' + label),
        文科组: cell(rates[1], '文科组 ' + label),
        理综组: cell(rates[2], '理综组 ' + label),
        校区: cell(rates[3], '校区 ' + label),
      },
    });
    get.mockImplementation(() =>
      Promise.resolve({
        board: board({
          rows: [
            ...base.rows,
            make('feedback', '课堂反馈', [76.1, 80.6, 75.6, 66.6]),
            make('tutorplan', '个辅方案', [100, 100, 80, 90.9]),
            make('evaluate_analysis', '阶段评估', [46.5, 60.6, 64, 43]),
            make('prepare', '课前备课', [66.8, 69.2, 64.1, 47.4]),
          ],
        }),
      }),
    );
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText('3S · 课堂反馈')).toBeInTheDocument();
    expect(screen.getByText('3S · 个辅方案')).toBeInTheDocument();
    expect(screen.getByText('3S · 阶段评估')).toBeInTheDocument();
    expect(screen.getByText('3S · 课前备课')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '76.10%' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '46.50%' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '64.10%' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '47.40%' })).toBeInTheDocument();
  });

  it('3S 格子点开口径后可直接看原始教学明细，区分科组且标出完成判定', async () => {
    const base = board();
    const cell = (value: number | null, extra: Partial<OpsMonthlyBoard['rows'][number]['cells']['校区']> = {}) => ({
      value,
      unit: 'pct' as const,
      detail: '来源说明',
      stale: false,
      ...extra,
    });
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly/detail'))
        return Promise.resolve({
          detail: {
            available: true,
            title: '2026-12 · 3S · 课堂反馈 · 数学组 · 原始明细',
            note: '来源：教学平台原始明细（批 #1，共 2 条）',
            headers: ['上课日期', '教师', '学生', '完成判定'],
            rows: [
              ['2026-12-03', '王老师', '毛同学', '已完成'],
              ['2026-12-05', '王老师', '齐同学', '未完成'],
            ],
            filename: '教学3S.csv',
          },
        });
      return Promise.resolve({
        board: board({
          rows: [
            ...base.rows,
            {
              key: 'service3s:feedback',
              label: '3S · 课堂反馈',
              hint: '已完成 ÷ 应完成',
              cells: { 数学组: cell(50), 文科组: cell(100), 理综组: cell(null, { na: true }), 校区: cell(66.6) },
            },
          ],
        }),
      });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    await userEvent.click(await screen.findByRole('button', { name: '50.00%' }));
    expect(await screen.findByRole('dialog', { name: /3S · 课堂反馈 · 数学组/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '查看逐条教学明细' }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        '/operations/monthly/detail?month=2026-12&row=service3s%3Afeedback&column=' + encodeURIComponent('数学组'),
      ),
    );
    const dialog = await screen.findByRole('dialog', { name: /原始明细/ });
    expect(dialog).toHaveTextContent('毛同学');
    expect(dialog).toHaveTextContent('齐同学');
    expect(dialog).toHaveTextContent('未完成');
  });

  it('普通 BI 汇总指标点开也能看落库明细，读取失败可就地重试', async () => {
    let tries = 0;
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly/detail')) {
        tries += 1;
        if (tries === 1) return Promise.reject(new Error('网络开小差'));
        return Promise.resolve({
          detail: {
            available: true,
            title: '2026-12 · 当月续结比 · 数学组',
            note: '来源：BI；仅中心汇总，本地没有学生逐条记录',
            headers: ['数据维度', '指标字段', '指标值', '单位'],
            rows: [['数学组', 'renew_finish_rate', 98.91, '%']],
            filename: '续结比.csv',
          },
        });
      }
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    await userEvent.click(await screen.findByRole('button', { name: '98.91%' }));
    await userEvent.click(screen.getByRole('button', { name: '查看这一格的明细' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('网络开小差');
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    const dialog = await screen.findByRole('dialog', { name: /当月续结比 · 数学组/ });
    expect(dialog).toHaveTextContent('renew_finish_rate');
    expect(dialog).toHaveTextContent('仅中心汇总');
  });

  it('原始明细超过一页时可翻页，导出仍带上全部行', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ['2026-12-03', '学生' + String(i + 1).padStart(3, '0')]);
    get.mockImplementation((path: string) => {
      if (path.startsWith('/operations/monthly/detail'))
        return Promise.resolve({
          detail: {
            available: true,
            title: '当月续结比 · 校区 · 明细',
            note: '来源：BI',
            headers: ['日期', '学生'],
            rows,
            filename: '续结比.csv',
          },
        });
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    await userEvent.click(await screen.findByRole('button', { name: '95.15%' }));
    await userEvent.click(screen.getByRole('button', { name: '查看这一格的明细' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('第 1–100 条，共 120 条');
    expect(dialog).toHaveTextContent('学生001');
    expect(dialog).not.toHaveTextContent('学生101');
    await userEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(dialog).toHaveTextContent('第 101–120 条，共 120 条');
    expect(dialog).toHaveTextContent('学生120');
    expect(dialog).toHaveTextContent('导出包含全部 120 行');
  });

  it('现金流按业绩部门拆，附一句与续费看板的对账说明', async () => {
    const base = board();
    get.mockImplementation(() =>
      Promise.resolve({
        board: board({
          cashflow: {
            ...base.cashflow,
            byDepartment: [
              { label: '学习管理部', value: 3456765, share: 96.1 },
              { label: '学习规划部', value: 145289, share: 4 },
            ],
          },
        }),
      }),
    );
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText('学习管理部')).toBeInTheDocument();
    expect(screen.getByText(/345\.68 万/)).toBeInTheDocument();
    expect(screen.getByText(/差额是非学管签单，不是数据打架/)).toBeInTheDocument();
  });

  it('没有 access-token 时给输入框，贴上就保存并同步', async () => {
    get.mockImplementation((path: string) => {
      if (path === '/operations/teaching/session') return Promise.resolve({ saved: false, savedAt: null });
      return Promise.resolve({ board: board() });
    });
    post.mockResolvedValue({ month: '2026-12', models: [], syncedAt: '2026-12-12T10:00:00Z' });
    renderWithProviders(<MonthlyView reportId={4} />);
    const input = await screen.findByPlaceholderText('也可以直接粘贴 access-token');
    await userEvent.type(input, 'tok-12345678');
    await userEvent.click(screen.getByRole('button', { name: '保存并同步' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/operations/teaching/sync', {
        method: 'POST',
        body: JSON.stringify({ month: '2026-12', token: 'tok-12345678' }),
        timeoutMs: 180000,
      }),
    );
  });

  it('在数据提取页登录后切回本页，3S 面板自己消失', async () => {
    let saved = false;
    get.mockImplementation((path: string) => {
      if (path === '/operations/teaching/session') {
        return Promise.resolve({ saved, savedAt: saved ? '2026-12-13T02:00:00Z' : null });
      }
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByPlaceholderText('也可以直接粘贴 access-token')).toBeInTheDocument();

    // 用户在旁边的标签页登录完，切回来触发 focus
    saved = true;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(screen.queryByPlaceholderText('也可以直接粘贴 access-token')).not.toBeInTheDocument());
  });

  it('登录态失效时说清是 token 过期，不是数据没有', async () => {
    const expired = board();
    expired.service = {
      done: 2,
      total: 4,
      missing: ['阶段评估', '课前备课'],
      syncedAt: '2026-12-01 09:00',
      blocks: [
        {
          code: 'teaching.feedback',
          label: '课堂反馈',
          rate: 90,
          uploaded: 90,
          must: 100,
          rows: 100,
          rateLabel: '完成率',
          status: 'succeeded',
          message: null,
        },
        {
          code: 'teaching.tutorplan',
          label: '个辅方案',
          rate: null,
          uploaded: null,
          must: null,
          rows: 0,
          rateLabel: '完成率',
          status: 'auth_expired',
          message: '教学平台回了「查询出错」',
        },
      ],
    };
    get.mockImplementation((path: string) => {
      if (path === '/operations/teaching/session')
        return Promise.resolve({ saved: true, savedAt: '2026-12-01T01:00:00Z' });
      return Promise.resolve({ board: expired });
    });
    renderWithProviders(<MonthlyView reportId={4} />);
    expect(await screen.findByText('登录态失效：去「数据接入」页重新登录教学平台后再同步')).toBeInTheDocument();
  });

  it('经营窗口提醒的按钮能切换经营看板的子视图', async () => {
    const onOpenView = vi.fn();
    const opportunities = {
      today: '2026-12-19',
      month: '2026-12',
      hints: [
        {
          key: 'weeklyPlan' as const,
          title: '周均无排课名单',
          eyebrow: '周日 24:00 截止 · 还剩 1 天',
          value: 7,
          unit: '名学生',
          summary: '上周在分母的 20 名学生中，7 人本周排课快照还没有正课时记录。',
          detail: '按学生 ID 做差集。',
          tone: 'urgent' as const,
          view: 'weekly' as const,
          to: null,
          actionLabel: '查看周均无排课',
        },
      ],
    };
    get.mockImplementation((path: string) => {
      if (path === '/operations/opportunity-windows') return Promise.resolve({ board: opportunities });
      if (path === '/operations/teaching/session') return Promise.resolve({ saved: true, savedAt: null });
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} onOpenView={onOpenView} />);
    await userEvent.click(await screen.findByRole('button', { name: /查看周均无排课/ }));
    expect(onOpenView).toHaveBeenCalledWith('weekly');
  });

  it('带入口月份时直接取该月，并把实际月份回报给父级作为期间锚点', async () => {
    const onMonthChange = vi.fn();
    get.mockImplementation((path: string) => {
      if (path === '/operations/opportunities' || path === '/operations/opportunity-windows')
        return Promise.resolve({ board: null });
      if (path === '/operations/teaching/session') return Promise.resolve({ saved: true, savedAt: null });
      const month = path.includes('month=2026-11') ? '2026-11' : '2026-12';
      const base = board();
      return Promise.resolve({
        board: board({
          month,
          months: ['2026-12', '2026-11'],
          revenue: { ...base.revenue, month },
          cashflow: { ...base.cashflow, month },
        }),
      });
    });
    renderWithProviders(<MonthlyView reportId={4} initialMonth="2026-11" onMonthChange={onMonthChange} />);
    expect(await screen.findByText('营业收入 · 2026-11')).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/monthly?month=2026-11'));
    await waitFor(() => expect(onMonthChange).toHaveBeenCalledWith('2026-11'));
  });

  it('营业收入、三张现金流卡和 3S/课时摘要都能带着当前月份下钻', async () => {
    const onOpenView = vi.fn();
    const onOpenCashflow = vi.fn();
    get.mockImplementation((path: string) => {
      if (path === '/operations/opportunities' || path === '/operations/opportunity-windows')
        return Promise.resolve({ board: null });
      if (path === '/operations/teaching/session') return Promise.resolve({ saved: true, savedAt: null });
      return Promise.resolve({ board: board() });
    });
    renderWithProviders(<MonthlyView reportId={4} onOpenView={onOpenView} onOpenCashflow={onOpenCashflow} />);
    await screen.findByText('营业收入 · 2026-12');
    await userEvent.click(screen.getByRole('button', { name: '查看 营业收入 · 2026-12 明细' }));
    expect(onOpenView).toHaveBeenLastCalledWith('revenue', '2026-12');
    await userEvent.click(screen.getByRole('button', { name: '查看 现金流 · 按产品 · 2026-12 明细' }));
    await userEvent.click(screen.getByRole('button', { name: '查看 现金流 · 按合同类型 明细' }));
    await userEvent.click(screen.getByRole('button', { name: '查看 现金流 · 按业绩部门 明细' }));
    expect(onOpenCashflow).toHaveBeenCalledTimes(3);
    expect(onOpenCashflow).toHaveBeenNthCalledWith(1, '2026-12');
    await userEvent.click(screen.getByRole('button', { name: /查看 3S 明细/ }));
    expect(onOpenView).toHaveBeenLastCalledWith('service3s', '2026-12');
    await userEvent.click(screen.getByRole('button', { name: /去课时与产能/ }));
    expect(onOpenView).toHaveBeenLastCalledWith('consumption', '2026-12');
  });
});
