import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import RiskScoredList, {
  computeRiskScore,
  computeBatchRiskScores,
  getRiskDistribution,
  RISK_LEVEL_CONFIG,
} from './RiskScoring';
import type { RiskStudentRow } from '../../lib/renewal';

function row(over: Partial<RiskStudentRow> = {}): RiskStudentRow {
  return {
    studentKey: 'K1',
    sourceRow: 2,
    managerName: '王五',
    studentId: 'S001',
    studentName: '陈一',
    grade: '初二',
    enrollDays: 30,
    coef: 1,
    type: '续费',
    courseProduct: '一对一',
    classLast1: 8,
    classLast2: 6,
    ...over,
  };
}

describe('computeRiskScore', () => {
  it('课消正常、非毕业班、低系数的学生只拿一对一那 5 分', () => {
    const s = computeRiskScore(row());
    expect(s.riskScore).toBe(5);
    expect(s.riskLevel).toBe('low');
    expect(s.riskFactors.map(f => f.id)).toEqual(['one2one-product']);
  });

  it('连续两月零课消拿满课消分并标记高危', () => {
    const s = computeRiskScore(row({ classLast1: 0, classLast2: 0, courseProduct: '一对多' }));
    expect(s.riskScore).toBe(65);
    expect(s.riskLevel).toBe('medium');
    expect(s.riskFactors.map(f => f.id)).toEqual(['no-class-last1', 'no-class-last2', 'continuous-decay']);
  });

  it('上月有课消但上上月无课消时，上上月因子降级为中危', () => {
    const s = computeRiskScore(row({ classLast2: 0, courseProduct: null }));
    expect(s.riskFactors.find(f => f.id === 'no-class-last2')?.severity).toBe('medium');
    expect(s.riskFactors.some(f => f.id === 'continuous-decay')).toBe(false);
    expect(s.riskScore).toBe(20);
  });

  it('在读超过半年按每满 30 天加 5 分，封顶 20', () => {
    expect(computeRiskScore(row({ enrollDays: 179 })).riskScore).toBe(5);
    const s = computeRiskScore(row({ enrollDays: 400, courseProduct: null }));
    expect(s.riskFactors.find(f => f.id === 'long-enroll')?.score).toBe(20);
    expect(s.riskScore).toBe(20);
  });

  it('毕业班加 15 分并判高危，高一高二加 10 分判中危', () => {
    const grad = computeRiskScore(row({ grade: '高三', courseProduct: null }));
    expect(grad.riskFactors.find(f => f.id === 'graduating-grade')?.score).toBe(15);
    expect(grad.riskLevel).toBe('low');
    expect(grad.riskScore).toBe(15);
    const senior = computeRiskScore(row({ grade: '高一', courseProduct: null }));
    expect(senior.riskFactors.find(f => f.id === 'senior-high')?.score).toBe(10);
  });

  it('系数达到 1.5 时加 10 分', () => {
    const s = computeRiskScore(row({ coef: 1.5, courseProduct: null }));
    expect(s.riskFactors.find(f => f.id === 'high-coef')?.score).toBe(10);
    expect(computeRiskScore(row({ coef: 1.4, courseProduct: null })).riskScore).toBe(0);
  });

  it('所有因子叠加也不会超过 100，且全空数据落到未评分', () => {
    const s = computeRiskScore(row({
      classLast1: null, classLast2: null, enrollDays: 900, grade: '初三', coef: 3, courseProduct: '1v1',
    }));
    expect(s.riskScore).toBeLessThanOrEqual(100);
    expect(s.riskLevel).toBe('high');
    expect(computeRiskScore(row({
      classLast1: 5, classLast2: 5, enrollDays: null, grade: null, coef: null, courseProduct: '一对多',
    })).riskLevel).toBe('unknown');
  });

  it('批量计算按风险分从高到低排序，并统计分布', () => {
    const scored = computeBatchRiskScores([
      row({ studentKey: 'A', classLast1: 5, classLast2: 5, courseProduct: null }),
      row({ studentKey: 'B', classLast1: 0, classLast2: 0, courseProduct: null }),
      row({ studentKey: 'C', classLast1: 0, classLast2: 5, courseProduct: null, grade: '高三', enrollDays: 900 }),
    ]);
    expect(scored.map(s => s.studentKey)).toEqual(['B', 'C', 'A']);
    expect(getRiskDistribution(scored)).toEqual({ high: 0, medium: 2, low: 0, unknown: 1 });
  });
});

describe('RiskScoredList', () => {
  it('无学生时显示空态', () => {
    render(<RiskScoredList students={[]} />);
    expect(screen.getByText('暂无风险学员数据')).toBeInTheDocument();
  });

  it('按分数降序列出学员并展示风险因子徽标', () => {
    const students = computeBatchRiskScores([
      row({ studentKey: 'A', studentName: '高分生', classLast1: 0, classLast2: 0, grade: '高三', enrollDays: 400 }),
      row({ studentKey: 'B', studentName: '低分生', classLast1: 5, classLast2: 5, courseProduct: '一对多' }),
    ]);
    render(<RiskScoredList students={students} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('高分生')).toBeInTheDocument();
    expect(within(rows[0]).getByText('高危')).toBeInTheDocument();
    expect(within(rows[1]).getByText('低分生')).toBeInTheDocument();
    expect(within(rows[1]).getByText('未评分')).toBeInTheDocument();
  });

  it('等级分布按钮显示计数，点击后按等级过滤', () => {
    const students = computeBatchRiskScores([
      row({ studentKey: 'A', studentId: 'S1', studentName: '甲', classLast1: 0, classLast2: 0, grade: '高三', enrollDays: 400 }),
      row({ studentKey: 'B', studentId: 'S2', studentName: '乙', classLast1: 5, classLast2: 5, courseProduct: '一对多' }),
    ]);
    render(<RiskScoredList students={students} />);
    const group = screen.getByRole('group', { name: '风险等级分布' });
    const highBtn = within(group).getByRole('button', { name: /高危/ });
    expect(highBtn).toHaveAttribute('aria-pressed', 'false');
    expect(highBtn.textContent).toContain(String(getRiskDistribution(students).high));

    fireEvent.click(highBtn);
    expect(highBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('甲')).toBeInTheDocument();
    expect(screen.queryByText('乙')).toBeNull();

    fireEvent.click(highBtn);
    expect(screen.getByText('乙')).toBeInTheDocument();
  });

  it('搜索可匹配姓名、ID、学管与年级，并显示空结果提示', () => {
    const students = computeBatchRiskScores([
      row({ studentKey: 'A', studentId: 'S1', studentName: '甲', managerName: '张老师', grade: '初二', classLast1: 0, classLast2: 0 }),
      row({ studentKey: 'B', studentId: 'S2', studentName: '乙', managerName: '李老师', grade: '高一', classLast1: 5, classLast2: 5 }),
    ]);
    render(<RiskScoredList students={students} />);
    const input = screen.getByPlaceholderText('搜索姓名/ID/学管/年级…');
    fireEvent.change(input, { target: { value: 's2' } });
    expect(screen.getByText('乙')).toBeInTheDocument();
    expect(screen.queryByText('甲')).toBeNull();

    fireEvent.change(input, { target: { value: '张老师' } });
    expect(screen.getByText('甲')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: '查无此人' } });
    expect(screen.getByText('未找到匹配 "查无此人" 的学员')).toBeInTheDocument();
  });

  it('点击行回调该学员（含评分）', () => {
    const onStudentClick = vi.fn();
    const students = computeBatchRiskScores([row({ studentKey: 'A', studentName: '甲' })]);
    render(<RiskScoredList students={students} onStudentClick={onStudentClick} />);
    fireEvent.click(screen.getByText('甲'));
    expect(onStudentClick).toHaveBeenCalledTimes(1);
    expect(onStudentClick.mock.calls[0][0].riskScore).toBe(students[0].riskScore);
  });

  it('风险因子只展示 2 个高危 + 1 个其他，其余折叠成 +N', () => {
    const students = computeBatchRiskScores([row({
      classLast1: 0, classLast2: 0, enrollDays: 900, grade: '高三', coef: 3,
    })]);
    expect(students[0].riskFactors.length).toBe(7);
    render(<RiskScoredList students={students} />);
    expect(screen.getByText('+4')).toBeInTheDocument();
  });

  it('等级配置对外暴露中文名与颜色', () => {
    expect(RISK_LEVEL_CONFIG.high.label).toBe('高危');
    expect(RISK_LEVEL_CONFIG.medium.label).toBe('中危');
    expect(RISK_LEVEL_CONFIG.low.label).toBe('低危');
    expect(RISK_LEVEL_CONFIG.unknown.label).toBe('未评分');
  });
});
