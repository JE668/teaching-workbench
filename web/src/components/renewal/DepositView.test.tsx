import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DepositView from './DepositView';
import type { DepositCouponRow, DepositOverview } from '../../lib/renewal';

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
      makeRow({ id: 2, employee: '赵员工', amount: 1000, payStatus: '未支付', useStatus: '已使用', studentName: '学生乙', intendedGrade: '初三' }),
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

  it('无数据时渲染空状态', () => {
    const empty = makeOverview({ totalCoupons: 0, rows: [], totalAmount: 0, byIntendedGrade: [], byPayStatus: [] });
    render(<DepositView overview={empty} />);
    expect(screen.getByText('本批次没有定金券数据')).toBeInTheDocument();
  });
});
