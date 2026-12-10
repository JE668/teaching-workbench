import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import GroupView from './GroupView';
import ManagerView from './ManagerView';
import RiskView from './RiskView';
import type { GroupSummaryRow, ManagerPerfRow, RiskStudentRow } from '../../lib/renewal';

const groupRow = (over: Partial<GroupSummaryRow>): GroupSummaryRow => ({
  subjectGroup: '数学',
  teacherCount: 2,
  baseCount: 100,
  prepaidCount: 60,
  renewedCount: 40,
  prepaidRate: 60,
  renewRate: 40,
  incentiveGap: null,
  ...over,
});

describe('GroupView', () => {
  it('无数据时给出下月开启的空态', () => {
    render(<GroupView rows={[]} tab="stage" setTab={vi.fn()} />);
    expect(screen.getByText('下月开启')).toBeInTheDocument();
    expect(screen.getByText('该统计表的数据将在下个月录入完成后显示。')).toBeInTheDocument();
  });

  it('有数据时按续科人数出条，并在提示里带上老师数/基数/续科率', () => {
    render(
      <GroupView
        rows={[groupRow({ subjectGroup: '数学', renewedCount: 40 }), groupRow({ subjectGroup: '英语', renewedCount: 12, renewRate: 12 })]}
        tab="stage"
        setTab={vi.fn()}
      />,
    );
    expect(screen.getByText('续科人数排名（学段表）')).toBeInTheDocument();
    expect(screen.getByText('英语')).toBeInTheDocument();
    expect(screen.getByText('2 位老师 · 基数 100 · 续科率 12.0%')).toBeInTheDocument();
    // 没有差额数据时走「未提供」分支
    expect(screen.getByText('当前表未提供80%目标差额数据')).toBeInTheDocument();
  });

  it('有差额数据且全部为负时提示「已达标」', () => {
    render(
      <GroupView
        rows={[groupRow({ subjectGroup: '数学', incentiveGap: 0 }), groupRow({ subjectGroup: '英语', incentiveGap: -5 })]}
        tab="stage"
        setTab={vi.fn()}
      />,
    );
    expect(screen.getByText('所有科组都已达标，没有缺口')).toBeInTheDocument();
  });

  it('有正差额时只列亏空的科组，切换统计表会回调 setTab', () => {
    const setTab = vi.fn();
    render(
      <GroupView
        rows={[groupRow({ subjectGroup: '数学', incentiveGap: 30 }), groupRow({ subjectGroup: '英语', incentiveGap: 5 }), groupRow({ subjectGroup: '物理', incentiveGap: 0 })]}
        tab="stage"
        setTab={setTab}
      />,
    );
    const gapSection = screen.getByText('激励差额（正值 = 还差）').parentElement as HTMLElement;
    expect(gapSection.textContent).toContain('数学');
    expect(gapSection.textContent).toContain('英语');
    expect(gapSection.textContent).not.toContain('物理');

    fireEvent.click(screen.getByRole('tab', { name: '课时' }));
    expect(setTab).toHaveBeenCalledWith('hours');
  });
});

const perfRow = (over: Partial<ManagerPerfRow>): ManagerPerfRow => ({
  managerName: '郑淼林',
  renew: { one2one: 1000, one2many: 0, small: 0, other: 0, total: 1000 },
  newsign: { one2one: 0, one2many: 0, small: 0, other: 0, total: 0 },
  renewedCount: 20,
  tutoredCount: 60,
  renewRate: 33.3,
  taskAmount: 2_000_000,
  cashflowTotal: 1_600_000,
  completionRate: 80,
  actualStudents: 50,
  perStudent: 32_000,
  avgOrder: 800,
  gap80: 0,
  ...over,
});

describe('ManagerView', () => {
  it('无数据时空态说明 sheet 位置', () => {
    render(<ManagerView rows={[]} />);
    expect(screen.getByText('没有解析到学管业绩')).toBeInTheDocument();
  });

  it('渲染表头与完成率进度（100% 以上封顶条宽，缺失值给占位）', () => {
    render(
      <ManagerView
        rows={[
          perfRow({ managerName: '郑淼林', completionRate: 120, renew: { one2one: null, one2many: null, small: null, other: null, total: null }, perStudent: null }),
          perfRow({ managerName: '林碧桃', completionRate: 79, cashflowTotal: 900_000 }),
        ]}
      />,
    );
    expect(screen.getByText('2 位学管')).toBeInTheDocument();
    expect(screen.getByText('现金流合计')).toBeInTheDocument();
    expect(screen.getByText('120.0%')).toBeInTheDocument();
    expect(screen.getAllByText('下月开启').length).toBeGreaterThan(0);
    // 现金流按「元 / 10000 = 万，保留 2 位」展示，与经营看板同一把尺
    expect(screen.getByText('160.00 万')).toBeInTheDocument();
    expect(screen.getAllByText('200.00 万').length).toBeGreaterThanOrEqual(2);
  });
});

const riskRow = (over: Partial<RiskStudentRow>): RiskStudentRow => ({
  studentKey: 'k1',
  sourceRow: 2,
  managerName: '郑淼林',
  studentId: 'S001',
  studentName: '张三',
  grade: '高一',
  enrollDays: 200,
  coef: 1.2,
  type: '个性化',
  courseProduct: '1对1',
  classLast1: 0,
  classLast2: 1,
  ...over,
});

describe('RiskView', () => {
  it('空清单给空态与 0 人徽标', () => {
    render(<RiskView rows={[]} />);
    expect(screen.getByText('下月开启')).toBeInTheDocument();
    expect(screen.getByText('0 人')).toBeInTheDocument();
  });

  it('上月还有课消的标「上月消失」，两月都没有的标「持续沉默」', () => {
    render(
      <RiskView
        rows={[
          riskRow({ studentKey: 'a', studentName: '张三', classLast2: 1 }),
          riskRow({ studentKey: 'b', studentName: '李四', classLast2: 0, managerName: null, studentId: null, grade: null, type: null, courseProduct: null, coef: null }),
        ]}
      />,
    );
    expect(screen.getByText('2 人')).toBeInTheDocument();
    expect(screen.getByText('上月消失')).toBeInTheDocument();
    expect(screen.getByText('持续沉默')).toBeInTheDocument();
    // 空字段统一显示占位符
    expect(screen.getAllByText('-').length).toBeGreaterThanOrEqual(4);
  });
});
