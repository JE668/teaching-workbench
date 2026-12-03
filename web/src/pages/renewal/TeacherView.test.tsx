import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TeacherView from './TeacherView';
import type { TeacherStatRow } from '../../lib/renewal';

const row = (over: Partial<TeacherStatRow>): TeacherStatRow => ({
  tab: 'stage',
  teacherName: '张三',
  teacherNo: 'X1',
  subjectGroup: '数学',
  baseCount: 40,
  prepaidCount: 30,
  prepaidRate: 75,
  renewedCount: 20,
  renewRate: 50,
  incentiveGap: 0,
  extra: {},
  studentCount: 2,
  students: [
    { name: '学生甲', status: 'renewed', slot: 0 },
    { name: '学生乙', status: 'stopped', slot: 1 },
  ],
  ...over,
});

describe('renewal/TeacherView', () => {
  it('no rows -> 下月开启', () => {
    render(<TeacherView rows={[]} tab="stage" setTab={vi.fn()} expanded={new Set()} toggleTeacher={vi.fn()} />);
    expect(screen.getByText('下月开启')).toBeInTheDocument();
  });

  it('stage tab shows extra columns and falls back to baseCount', () => {
    render(
      <TeacherView
        rows={[row({ extra: {}, studentCount: 0, students: [] }), row({ teacherName: '李四', extra: { junior3Base: 5, junior3Prepaid: 3 } })]}
        tab="stage"
        setTab={vi.fn()}
        expanded={new Set()}
        toggleTeacher={vi.fn()}
      />,
    );
    ['在读-非毕业班', '在读-初三', '预存-初三'].forEach(h => expect(screen.getByText(h)).toBeInTheDocument());
    // 缺 juniorBase 时回落基数 40（基数列 + 非毕业班列各一处）
    expect(screen.getAllByText('40').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('hours tab uses 0-80 / 80+ split', () => {
    render(
      <TeacherView
        rows={[row({ extra: { under80: 30, over80: 10, renew80: 4 } })]}
        tab="hours"
        setTab={vi.fn()}
        expanded={new Set()}
        toggleTeacher={vi.fn()}
      />,
    );
    ['在读 0-80h', '在读 80h+', '续生 80h+'].forEach(h => expect(screen.getByText(h)).toBeInTheDocument());
    expect(screen.getByText('50.0%')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
  });

  it('incentive gap colors: positive amber, negative emerald', () => {
    render(
      <TeacherView
        rows={[row({ teacherName: 'A', incentiveGap: 7 }), row({ teacherName: 'B', incentiveGap: -3 })]}
        tab="incentive"
        setTab={vi.fn()}
        expanded={new Set()}
        toggleTeacher={vi.fn()}
      />,
    );
    expect(screen.getByText('7').className).toContain('text-amber-600');
    // 缺口直接用 Number 渲染（不经 count()），负数保留符号但染成绿色表示已超额
    expect(screen.getByText('-3').className).toContain('text-emerald-600');
  });

  it('teacher name toggles and expanded row shows detail line', () => {
    const toggleTeacher = vi.fn();
    render(<TeacherView rows={[row({})]} tab="mentor" setTab={vi.fn()} expanded={new Set(['张三'])} toggleTeacher={toggleTeacher} />);
    const btn = screen.getByRole('button', { name: /张三/ });
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(btn);
    expect(toggleTeacher).toHaveBeenCalledWith('张三');
    expect(screen.getByText('张三 的学生色块明细')).toBeInTheDocument();
  });

  it('tab click calls setTab', () => {
    const setTab = vi.fn();
    render(<TeacherView rows={[row({})]} tab="stage" setTab={setTab} expanded={new Set()} toggleTeacher={vi.fn()} />);
    fireEvent.click(screen.getByRole('tab', { name: '激励' }));
    expect(setTab).toHaveBeenCalledWith('incentive');
  });
});
