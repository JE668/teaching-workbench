import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import MetricNotes from './MetricNotes';
import type { TeacherStatRow } from '../../lib/renewal';

/**
 * 这套说明卡的唯一价值是「说清楚分母是谁」。
 * 之前它把 70.5% / 242 人 / 68.6% 写死在字符串里，换一个批次就变成错误说明，
 * 所以这里锁两件事：数字随明细走，旧常量不再出现。
 */
function row(overrides: Partial<TeacherStatRow>): TeacherStatRow {
  return {
    tab: 'stage',
    teacherName: '甲',
    teacherNo: null,
    subjectGroup: '数学组',
    baseCount: null,
    prepaidCount: null,
    prepaidRate: null,
    renewedCount: null,
    renewRate: null,
    incentiveGap: null,
    extra: {},
    studentCount: 0,
    students: [],
    ...overrides,
  };
}

describe('MetricNotes', () => {
  it('学段口径用当前批次明细现算，不写死上个月的数字', () => {
    render(
      <MetricNotes
        tab="stage"
        rows={[
          row({
            baseCount: 100,
            prepaidCount: 50,
            extra: {
              enroll_nongrad: 80,
              prepaid_nongrad: 35,
              enroll_g9: 12,
              prepaid_g9: 9,
              enroll_g12: 8,
              prepaid_g12: 6,
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText(/非毕业班 35\/80 = 43\.8%/)).toBeInTheDocument();
    expect(screen.getByText(/初三 9\/12 = 75\.0%/)).toBeInTheDocument();
    expect(screen.getByText(/高三 6\/8 = 75\.0%/)).toBeInTheDocument();
    expect(screen.getByText(/100 人次/)).toBeInTheDocument();
    expect(screen.getByText(/50 人次/)).toBeInTheDocument();
    // 旧的写死值必须彻底消失
    expect(screen.queryByText(/70\.5%/)).toBeNull();
    expect(screen.queryByText(/342 人/)).toBeNull();
    expect(screen.queryByText(/242 人/)).toBeNull();
  });

  it('没有明细时只讲公式，不给假数字', () => {
    render(<MetricNotes tab="stage" />);
    expect(screen.getByText('学生在读')).toBeInTheDocument();
    expect(screen.queryByText(/342 人/)).toBeNull();
    expect(screen.getByText(/全校统一分母/)).toBeInTheDocument();
  });

  it('未登记的 tab 不渲染说明卡', () => {
    const { container } = render(<MetricNotes tab="incentive" rows={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
