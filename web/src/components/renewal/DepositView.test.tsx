import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import DepositView from './DepositView';
import type { DepositCouponRow, DepositOverview } from '../../lib/renewal';
import { localDateKey } from '../../lib/localDate';

function makeRow(overrides: Partial<DepositCouponRow> = {}): DepositCouponRow {
  return {
    id: 1,
    employee: '王员工',
    amount: 500,
    createdAt: '2026-11-01',
    useStatus: '正常',
    useRefundAt: null,
    contractNo: null,
    payStatus: '已支付',
    studentId: 'S001',
    studentName: '学生甲',
    grade: '初一',
    intendedGrade: '初二',
    remark: null,
    ...overrides,
  };
}

function makeOverview(overrides: Partial<DepositOverview> = {}): DepositOverview {
  return {
    totalCoupons: 2,
    totalAmount: 1500,
    paid: { count: 1, amount: 500 },
    unpaid: { count: 1, amount: 1000 },
    cancelled: { count: 0, amount: 0 },
    unused: { count: 2, amount: 1500 },
    used: { count: 0, amount: 0 },
    linkedStudents: 2,
    byIntendedGrade: [
      { grade: '初二', count: 1, amount: 500 },
      { grade: '初三', count: 1, amount: 1000 },
    ],
    byPayStatus: [
      { payStatus: '未支付', count: 1, amount: 1000 },
      { payStatus: '已支付', count: 1, amount: 500 },
    ],
    rows: [
      makeRow({ id: 1, employee: '王员工', amount: 500, payStatus: '已支付', useStatus: '正常' }),
      makeRow({
        id: 2,
        employee: '赵员工',
        amount: 1000,
        payStatus: '未支付',
        useStatus: '已使用',
        studentName: '学生乙',
        intendedGrade: '初三',
      }),
    ],
    ...overrides,
  };
}

describe('DepositView', () => {
  it('渲染四张 KPI 卡与关键文案', () => {
    render(<DepositView overview={makeOverview()} />);
    expect(screen.getByText('券面值总额')).toBeInTheDocument();
    // 「已支付」同时出现在 KPI 标签与明细徽标里，用 getAllByText
    expect(screen.getAllByText('已支付').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('未支付待收')).toBeInTheDocument();
    expect(screen.getByText('未使用待转化')).toBeInTheDocument();
    // 面值总额 1500 → ¥1,500（本例无已使用券，未使用待转化同额，故用 getAllByText）
    expect(screen.getAllByText('¥1,500').length).toBeGreaterThanOrEqual(1);
  });

  it('渲染意向年级分布与明细行', () => {
    render(<DepositView overview={makeOverview()} />);
    expect(screen.getByText('意向使用年级分布')).toBeInTheDocument();
    expect(screen.getByText('定金券明细')).toBeInTheDocument();
    // 明细行值；员工名同时出现在「建券员工」榜和明细里
    expect(screen.getAllByText('王员工').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('赵员工').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('学生乙')).toBeInTheDocument();
  });

  it('支付/使用状态渲染为对应徽标', () => {
    const { getAllByText } = render(<DepositView overview={makeOverview()} />);
    // 已支付 出现在 KPI 标签与徽标两处，取至少 1 个
    expect(getAllByText('已支付').length).toBeGreaterThanOrEqual(1);
    // 未支付（徽标）
    expect(screen.getAllByText('未支付').length).toBeGreaterThanOrEqual(1);
    // 待使用（正常 → 待使用 徽标）
    expect(screen.getByText('待使用')).toBeInTheDocument();
    // 已使用（徽标 + 券使用率提示文案）
    expect(screen.getAllByText('已使用').length).toBeGreaterThanOrEqual(1);
  });

  it('按支付状态 / 员工筛选明细，并显示筛出数量', async () => {
    const user = userEvent.setup();
    render(<DepositView overview={makeOverview()} />);

    await user.selectOptions(screen.getByLabelText('按支付状态筛选'), '未支付');
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 张');
    // 学生甲已支付，被筛掉；学生乙仍在
    expect(screen.queryByText('学生甲')).not.toBeInTheDocument();
    expect(screen.getByText('学生乙')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByRole('status')).toHaveTextContent('共 2 张');
    expect(screen.getByText('学生甲')).toBeInTheDocument();
  });

  it('关键字搜索学生姓名与合同号，搜不到时给出提示', async () => {
    const user = userEvent.setup();
    render(<DepositView overview={makeOverview()} />);

    await user.type(screen.getByLabelText('搜索学生或合同号'), '学生乙');
    expect(screen.getByText('学生乙')).toBeInTheDocument();
    expect(screen.queryByText('学生甲')).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText('搜索学生或合同号'));
    await user.type(screen.getByLabelText('搜索学生或合同号'), '不存在');
    expect(screen.getByText('当前筛选条件下没有券，换一个状态或清空筛选。')).toBeInTheDocument();
  });

  it('意向年级交叉表：每个年级的张数、面额、已支付、待收、已核销', () => {
    render(<DepositView overview={makeOverview()} />);
    const matrix = screen.getByTestId('grade-matrix');
    const rows = within(matrix).getAllByRole('row');
    // 表头 + 初二 + 初三 + 合计；按面额降序，初三 1,000 在前
    expect(rows).toHaveLength(4);
    // 列序：年级 / 张数 / 面额 / 已支付 / 待收 / 已核销
    expect(rows[1]).toHaveTextContent('初三1¥1,000¥0¥1,0001 张');
    expect(rows[2]).toHaveTextContent('初二1¥500¥500—0 张');
  });

  it('点交叉表里的年级行也能筛，明细显示券龄（建券至今的天数）', async () => {
    const user = userEvent.setup();
    // 固定在本地中午：券龄按 startOfToday 减建券日再取整，用 UTC 零点会在早 8 点前差一天
    const daysAgo = (days: number) => {
      const date = new Date();
      date.setDate(date.getDate() - days);
      date.setHours(12, 0, 0, 0);
      return localDateKey(date);
    };
    const overview = makeOverview({
      rows: [
        makeRow({
          id: 1,
          employee: '王员工',
          amount: 500,
          payStatus: '已支付',
          useStatus: '正常',
          createdAt: daysAgo(10),
        }),
        makeRow({
          id: 2,
          employee: '赵员工',
          amount: 1000,
          payStatus: '未支付',
          useStatus: '已使用',
          studentName: '学生乙',
          intendedGrade: '初三',
          createdAt: daysAgo(90),
        }),
      ],
    });
    render(<DepositView overview={overview} />);

    expect(screen.getByRole('columnheader', { name: '券龄' })).toBeInTheDocument();
    expect(screen.getByText('10 天')).toBeInTheDocument();
    // 90 天的未支付券同时出现在明细券龄列和下方「未支付券按员工 × 券龄」矩阵的最久列
    expect(screen.getAllByText('90 天')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: '筛出初三' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 张');
    expect(screen.getByLabelText('按意向年级筛选')).toHaveValue('初三');
    await user.click(screen.getByRole('button', { name: '筛出初三' }));
    expect(screen.getByRole('status')).toHaveTextContent('共 2 张');
  });

  it('点明细里的意向年级直接筛该年级，再点取消', async () => {
    const user = userEvent.setup();
    render(<DepositView overview={makeOverview()} />);

    await user.click(screen.getByRole('button', { name: '初三' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 张');
    expect(screen.getByLabelText('按意向年级筛选')).toHaveValue('初三');

    await user.click(screen.getByRole('button', { name: '初三' }));
    expect(screen.getByRole('status')).toHaveTextContent('共 2 张');
  });

  it('年级交叉表底部有合计行，数字和 KPI 对得上', () => {
    render(<DepositView overview={makeOverview()} />);
    const matrix = screen.getByTestId('grade-matrix');
    const total = within(matrix).getByTestId('grade-matrix-total');
    // 2 张 / 面额 1,500 / 已支付 500 / 待收 1,000 / 已核销 1 张（学生乙那张已使用），合计由各行相加而来
    expect(total).toHaveTextContent('合计2¥1,500¥500¥1,0001 张');
  });

  it('点「未支付待收」KPI 直接把明细筛成未支付的券', async () => {
    const user = userEvent.setup();
    render(<DepositView overview={makeOverview()} />);

    await user.click(screen.getByRole('button', { name: /未支付待收/ }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 张');
    expect(screen.getByLabelText('按支付状态筛选')).toHaveValue('未支付');

    await user.click(screen.getByRole('button', { name: /未支付待收/ }));
    expect(screen.getByRole('status')).toHaveTextContent('共 2 张');
  });

  it('按意向年级筛选：下拉与年级榜都能筛，清空恢复', async () => {
    const user = userEvent.setup();
    render(<DepositView overview={makeOverview()} />);

    await user.selectOptions(screen.getByLabelText('按意向年级筛选'), '初三');
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 张');

    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByRole('status')).toHaveTextContent('共 2 张');

    // 点年级榜同样能筛，再点一次取消
    await user.click(screen.getByRole('button', { name: '筛选 初二' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 张');
    await user.click(screen.getByRole('button', { name: '筛选 初二' }));
    expect(screen.getByRole('status')).toHaveTextContent('共 2 张');
  });

  it('建券员工榜带待收金额，点人把明细筛到他的券', async () => {
    const user = userEvent.setup();
    render(<DepositView overview={makeOverview()} />);

    expect(screen.getByText(/待收 ¥1,000/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '筛选 赵员工' }));
    expect(screen.getByText('筛出 1 / 共 2 张')).toBeInTheDocument();
    expect(screen.getAllByText('赵员工').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: '筛选 赵员工' }));
    expect(screen.getByText('共 2 张')).toBeInTheDocument();
  });

  it('导出与复制只带当前筛选结果', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<DepositView overview={makeOverview()} />);

    expect(screen.getByRole('button', { name: /导出 2 张/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('按支付状态筛选'), '未支付');
    expect(screen.getByRole('button', { name: /导出 1 张/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /复制清单/ }));
    const lines = (writeText.mock.calls[0][0] as string).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('建券员工');
    expect(lines[1]).toContain('赵员工');
    expect(lines[1]).not.toContain('王员工');
    expect(screen.getByRole('button', { name: /已复制/ })).toBeInTheDocument();
  });

  it('未支付券按建券员工 × 券龄分档，点员工名筛出他的待收券', async () => {
    const user = userEvent.setup();
    const daysAgo = (days: number) => {
      const date = new Date();
      date.setDate(date.getDate() - days);
      date.setHours(12, 0, 0, 0);
      return localDateKey(date);
    };
    const overview = makeOverview({
      rows: [
        makeRow({
          id: 1,
          employee: '王员工',
          amount: 500,
          payStatus: '已支付',
          useStatus: '正常',
          createdAt: daysAgo(3),
        }),
        makeRow({
          id: 2,
          employee: '王员工',
          amount: 800,
          payStatus: '未支付',
          studentName: '学生乙',
          createdAt: daysAgo(5),
        }),
        makeRow({
          id: 3,
          employee: '赵员工',
          amount: 1000,
          payStatus: '未支付',
          useStatus: '正常',
          studentName: '学生丙',
          createdAt: daysAgo(70),
        }),
      ],
    });
    render(<DepositView overview={overview} />);

    const matrix = screen.getByTestId('unpaid-age-matrix');
    const rows = within(matrix).getAllByRole('row');
    // 表头 + 两名员工 + 合计
    expect(rows).toHaveLength(4);
    // 按待收金额排序：赵员工 ¥1,000 在前
    expect(rows[1]).toHaveTextContent('赵员工1¥1,000———170 天');
    expect(rows[2]).toHaveTextContent('王员工1¥8001———5 天');
    const total = within(matrix).getByTestId('unpaid-age-matrix-total');
    expect(total).toHaveTextContent('合计2¥1,800');
    const totalCells = within(total).getAllByRole('cell');
    // 列序：员工 / 未支付 / 待收 / 0–7 天 / 8–30 天 / 31–60 天 / 60 天以上 / 最久
    expect(totalCells[1]).toHaveTextContent('2');
    expect(totalCells[3]).toHaveTextContent('1');
    expect(totalCells.map((cell) => cell.textContent).join('|')).toBe('合计|2|¥1,800|1|—|—|1|—');

    // 点员工名 → 明细同时筛到「这个人的未支付券」
    await user.click(within(matrix).getByRole('button', { name: '只看 王员工 的未支付券' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 3 张');
    expect(screen.getByLabelText('按支付状态筛选')).toHaveValue('未支付');
    expect(screen.getByLabelText('按建券员工筛选')).toHaveValue('王员工');
    await user.click(within(matrix).getByRole('button', { name: '只看 王员工 的未支付券' }));
    expect(screen.getByRole('status')).toHaveTextContent('共 3 张');
  });

  it('券明细分页：切每页条数后只渲染当前页，翻页到最后一张，导出仍按筛选全量', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 60 }, (_, i) =>
      makeRow({
        id: i + 1,
        employee: '王员工',
        studentName: '学生' + String(i).padStart(2, '0'),
        studentId: 'S' + String(i).padStart(3, '0'),
      }),
    );
    render(<DepositView overview={makeOverview({ totalCoupons: 60, rows: many })} />);

    expect(screen.getByRole('status')).toHaveTextContent('共 60 张');
    expect(screen.queryByText(/第 1 \/ 1 页/)).toBeNull();

    await user.selectOptions(screen.getByLabelText('券明细每页条数'), '50');
    expect(screen.getByRole('status')).toHaveTextContent('共 60 张 · 第 1 / 2 页');
    const table = screen.getByTestId('deposit-detail-table');
    expect(within(table).getAllByRole('row')).toHaveLength(51);

    await user.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByRole('status')).toHaveTextContent('第 2 / 2 页');
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(screen.getByText('学生59')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /导出 60 张/ })).toBeInTheDocument();
  });

  it('无数据时渲染空状态', () => {
    const empty = makeOverview({ totalCoupons: 0, rows: [], totalAmount: 0, byIntendedGrade: [], byPayStatus: [] });
    render(<DepositView overview={empty} />);
    expect(screen.getByText('本批次没有定金券数据')).toBeInTheDocument();
  });
});
