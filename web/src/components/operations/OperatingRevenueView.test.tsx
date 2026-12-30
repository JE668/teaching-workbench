import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OperatingRevenueView from './OperatingRevenueView';

const get = vi.fn();
vi.mock('../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

const INCOME = {
  month: '2026-12',
  months: ['2026-12', '2026-11'],
  title: '营业收入（财务月度）',
  total: 495496.5,
  actualTotal: 453986.16,
  promotionTotal: 41510.34,
  byProduct: [
    { key: 'one_on_one', label: '1对1', total: 180552, actual: 172131.92, promotion: 8420.08, share: 36.44 },
    { key: 'otm_class', label: '1对多', total: 10574.8, actual: null, promotion: null, share: 2.13 },
    { key: 'small_class', label: '小班', total: 240850, actual: null, promotion: null, share: 48.61 },
    { key: 'others', label: '其他', total: 6415.7, actual: 6415.7, promotion: 0, share: 1.3 },
  ],
  otherAdjustments: [{ key: 'is_normal', label: '划归收入', value: 57104 }],
  yoy: { month: '2025-12', value: 412345.678, growth: 20.17 },
  fetchedAt: '2026-12-12T09:35:38.684Z',
};

const TEACHER = {
  month: '2026-12',
  months: ['2026-12'],
  date: null,
  dates: ['2026-12-17'],
  total: 825110.56,
  teacherCount: 68,
  rows: [],
  byGroup: [],
  scopeNote: '教师营收测试口径',
  fetchedAt: '2026-12-18T09:00:00.000Z',
};
const routeGet = (income: unknown) => (url: string) =>
  Promise.resolve(url.startsWith('/operations/income') ? { income } : { overview: TEACHER });

describe('OperatingRevenueView', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockImplementation(routeGet(INCOME));
  });
  it('教师营收跟随财务所选月份，独立展示教师与科组营收', async () => {
    render(<OperatingRevenueView initialMonth="2026-12" />);
    expect(await screen.findByRole('heading', { name: '教师营收 · 老师与科组' })).toBeTruthy();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/teacher-income?month=2026-12'));
    expect(screen.getAllByRole('note').some((note) => note.textContent?.includes('教师营收测试口径'))).toBe(true);
  });

  it('展示 BI 营业收入和同比，分产品明细保留到分、缺失组成不填 0', async () => {
    const { container } = render(<OperatingRevenueView initialMonth="2026-12" />);
    expect(await screen.findByText('营业收入产品构成')).toBeTruthy();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/income?month=2026-12'));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/teacher-income?month=2026-12'));
    await waitFor(() => expect(screen.getAllByText('49.55 万').length).toBeGreaterThan(0));
    // 教师卡也有自己同金额基数时，下面按作用域查财务内容。
    expect(screen.getAllByText('49.55 万').length).toBeGreaterThan(0);
    expect(screen.getByText('+20.17%')).toBeTruthy();
    expect(screen.getByText(/去年同月 2025-12：¥412,345.68/)).toBeTruthy();
    expect(screen.getAllByRole('note').some((note) => note.textContent?.includes('财务确认口径'))).toBe(true);
    const table = screen.getByText('财务营业收入明细 · 2026-12').closest('div')!.parentElement!.querySelector('table')!;
    const row = within(table).getByText('1对多').closest('tr')!;
    expect(within(row).getAllByText('—').length).toBe(2); // 实际、优惠缺失；占比有分母正常展示，未提供的金额不能伪装成 0。
    expect(within(row).queryByText('¥0.00')).toBeNull();
    expect(within(table).getByText('¥453,986.16')).toBeTruthy();
    expect(within(table).getByText('¥57,104.00')).toBeTruthy();
    for (const amount of ['¥180,552.00', '¥10,574.80', '¥240,850.00', '¥6,415.70'])
      expect(within(table).getAllByText(amount).length).toBeGreaterThan(0);
    expect(container.textContent).toContain('产品 + 调整¥495,496.50');
  });

  it('组成对账：实际 + 优惠等于总账，产品 + 划归收入也等于总账', async () => {
    render(<OperatingRevenueView initialMonth="2026-12" />);
    await screen.findByText('收入口径对账');
    expect(screen.getByText('¥453,986.16 + ¥41,510.34 = ¥495,496.50')).toBeTruthy();
    // 可看到的对账总额中，BI 小计与产品+调整一致。
    expect(screen.getAllByText('¥495,496.50').length).toBeGreaterThanOrEqual(2);
  });

  it('没有去年同月数据时明确说缺失，不造同比；可切换月份重新取数', async () => {
    get.mockImplementation((url: string) => {
      if (url.startsWith('/operations/teacher-income'))
        return Promise.resolve({
          overview: { ...TEACHER, month: url.includes('month=2026-11') ? '2026-11' : '2026-12' },
        });
      if (url.includes('month=2026-11'))
        return Promise.resolve({ income: { ...INCOME, month: '2026-11', months: ['2026-12', '2026-11'], yoy: null } });
      return Promise.resolve({ income: INCOME });
    });
    const user = userEvent.setup();
    render(<OperatingRevenueView initialMonth="2026-12" />);
    await screen.findByText('收入口径对账');
    await user.selectOptions(screen.getByRole('combobox', { name: '选择财务月份' }), '2026-11');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/income?month=2026-11'));
    expect(await screen.findByText(/同比基期缺失：需要财务营业收入报表的 2025-11 数据/)).toBeTruthy();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/operations/teacher-income?month=2026-11'));
    expect(screen.queryByText(/增长率暂不展示，用合同额替代/)).toBeNull();
    await waitFor(() => expect(screen.getAllByText('—').length).toBeGreaterThan(0));
    expect(screen.getByText('营业收入同比增长')).toBeTruthy();
  });

  it('读取失败给出原因和重试，不保留上个月的旧数字', async () => {
    let incomeCalls = 0;
    get.mockImplementation((url: string) => {
      if (url.startsWith('/operations/teacher-income')) return Promise.resolve({ overview: TEACHER });
      incomeCalls++;
      return incomeCalls === 1
        ? Promise.reject(new Error('尚未同步营业收入（财务月度）'))
        : Promise.resolve({ income: INCOME });
    });
    const user = userEvent.setup();
    render(<OperatingRevenueView initialMonth="2026-12" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('尚未同步营业收入（财务月度）');
    expect(screen.queryByText('收入口径对账')).toBeNull();
    await user.click(screen.getByRole('button', { name: '重新读取' }));
    expect(await screen.findByText('收入口径对账')).toBeTruthy();
  });

  it('随财务月份展示日收入快照，切换月份后不保留旧月日期', async () => {
    const decDaily = {
      month: '2026-12',
      fetchedAt: '2026-12-18T10:20:30.000Z',
      rows: [
        {
          date: '2026-12-05',
          cashReceived: 256019.81,
          cashReversal: 0,
          actualIncome: 256019.81,
          discountReceived: 34187.49,
          discountReversal: 0,
          promotionIncome: 34187.49,
          totalIncome: 290207.3,
        },
      ],
    };
    const novDaily = {
      month: '2026-11',
      fetchedAt: '2026-12-01T01:00:00.000Z',
      rows: [
        {
          date: '2026-11-28',
          cashReceived: 100,
          cashReversal: 0,
          actualIncome: 100,
          discountReceived: 0,
          discountReversal: 0,
          promotionIncome: 0,
          totalIncome: 100,
        },
      ],
    };
    get.mockImplementation((url: string) => {
      if (url.startsWith('/operations/teacher-income')) return Promise.resolve({ overview: TEACHER });
      if (url.includes('month=2026-11'))
        return Promise.resolve({
          income: { ...INCOME, month: '2026-11', months: ['2026-12', '2026-11'], yoy: null },
          daily: novDaily,
        });
      return Promise.resolve({ income: INCOME, daily: decDaily });
    });
    const user = userEvent.setup();
    render(<OperatingRevenueView initialMonth="2026-12" />);
    expect(await screen.findByRole('heading', { name: '财务日收入（实收与冲销）' })).toBeTruthy();
    expect(screen.getAllByText('¥290,207.30').length).toBeGreaterThan(0);
    expect(screen.getByText('2026-12-05')).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: '选择财务月份' }), '2026-11');
    await waitFor(() => expect(screen.getByText('2026-11-28')).toBeTruthy());
    expect(screen.queryByText('2026-12-05')).toBeNull();
    expect(screen.getAllByText('¥100.00').length).toBeGreaterThan(0);
  });

  it('月度现金流卡跟随财务所选月份，切换后显示对应月份的新签与续费', async () => {
    const cashflow = {
      fetchedAt: '2026-12-19T00:28:14.000Z',
      rows: [
        { month: '2026-11', newAmount: 100000, renewalAmount: 200000, totalAmount: 300000, targetAmount: 400000 },
        { month: '2026-12', newAmount: 600000, renewalAmount: 400000, totalAmount: 1000000, targetAmount: 800000 },
      ],
    };
    get.mockImplementation((url: string) => {
      if (url.startsWith('/operations/teacher-income')) return Promise.resolve({ overview: TEACHER });
      if (url.includes('month=2026-11'))
        return Promise.resolve({
          income: { ...INCOME, month: '2026-11', months: ['2026-12', '2026-11'], yoy: null },
          cashflow,
        });
      return Promise.resolve({ income: INCOME, cashflow });
    });
    const user = userEvent.setup();
    render(<OperatingRevenueView initialMonth="2026-12" />);
    expect(await screen.findByRole('heading', { name: '月度现金流目标达成（BI 月表）' })).toBeTruthy();
    expect(screen.getByText('新签资金 ¥600,000.00 · 占 60.0%')).toBeTruthy();
    expect(screen.getByText('续费资金 ¥400,000.00 · 占 40.0%')).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: '选择财务月份' }), '2026-11');
    await waitFor(() => expect(screen.getByText('新签资金 ¥100,000.00 · 占 33.3%')).toBeTruthy());
    expect(screen.getByText('续费资金 ¥200,000.00 · 占 66.7%')).toBeTruthy();
    expect(screen.queryByText('¥1,000,000.00')).toBeNull();
  });
  it('展示校区与个性化/班课实际营收拆分，并把业务线外调整单列', async () => {
    const split = {
      ...INCOME,
      byCampus: [
        { key: '校区甲', label: '校区甲', total: 300000, actual: 280000, promotion: 20000, share: 60.55 },
        { key: '校区乙', label: '校区乙', total: 195496.5, actual: 173986.16, promotion: 21510.34, share: 39.45 },
      ],
      byBusiness: [
        { key: 'personalized', label: '个性化', total: 250000, actual: 230000, promotion: 20000, share: 50.45 },
        { key: 'class', label: '班课', total: 240850, actual: 223986.16, promotion: 16863.84, share: 48.61 },
      ],
      actualAdjustments: [{ key: 'business_adjustment', label: '业务线外调整（如划归收入）', value: -320 }],
    };
    get.mockImplementation(routeGet(split));
    render(<OperatingRevenueView initialMonth="2026-12" />);
    const campus = await screen.findByTestId('revenue-campus-table');
    expect(within(campus).getByText('校区甲').closest('tr')!.textContent).toContain(
      '¥280,000.00¥20,000.00¥300,000.0060.5%',
    );
    expect(within(campus).getAllByRole('row')).toHaveLength(3);
    const business = screen.getByTestId('revenue-business-table');
    expect(within(business).getByText('个性化').closest('tr')!.textContent).toContain('¥230,000.00');
    expect(within(business).getByText('班课').closest('tr')!.textContent).toContain('¥223,986.16');
    expect(screen.getByText(/对账调整（未摊入业务类型）：业务线外调整（如划归收入） ¥-320.00/)).toBeTruthy();
  });
});
