import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import ConsumeBlock from './ConsumeBlock';
import type { OpsPlanConsume } from '../../lib/operations';

/**
 * 本月已辅导的三条底线：
 *  1. 三个维度（老师 / 学管 / 科目）都要有，老师是这张报表的原始颗粒，不能只给学管和科目；
 *  2. 科次、课时、金额要跟维度一起走，不能只给科次让人以为课消金额也是按科目平摊的；
 *  3. 点任意一行能拿到这一组的逐条明细并导出 CSV。
 */

function bucket(
  key: string,
  courseNum: number,
  students: number,
  hours: number,
  amount: number,
  teacherHours: number = hours,
  multiCourses: number = 0,
  multiHours: number = 0,
) {
  return { key, label: key, courseNum, students, hours, teacherHours, multiCourses, multiHours, amount };
}

const consume: OpsPlanConsume = {
  month: '2026-12',
  snapshot: '2026-12-08',
  students: 230,
  courseNum: 310,
  hours: 634.3,
  teacherHours: 601.5,
  teacherHoursPending: 32.8,
  teacherHoursPendingCourses: 18,
  amount: 170086.92,
  bySubject: [bucket('数学', 120, 98, 240, 62000), bucket('英语', 90, 70, 180, 48000)],
  byManager: [bucket('郑淼林', 130, 95, 260, 70000), bucket('林碧桃', 100, 80, 200, 52000)],
  byTeacher: [bucket('许迪麟', 88, 60, 176, 46000), bucket('何嘉慧', 66, 48, 132, 34000)],
  fetchedAt: '2026-12-09T02:00:00.000Z',
};

const rowsMock = vi.fn(async (_id: number, _group: string, _key?: string | null) => ({
  truncated: false,
  rows: [
    {
      studentId: 'A',
      studentName: '王建颖',
      school: '中山市三鑫学校',
      subject: '数学',
      teacher: '许迪麟',
      teacherNo: 'T1',
      manager: '郑淼林',
      hours: 4,
      teacherHours: 2,
      amount: 800,
    },
    {
      studentId: 'B',
      studentName: '陈思源',
      school: null,
      subject: '英语',
      teacher: '许迪麟',
      teacherNo: 'T1',
      manager: '林碧桃',
      hours: 2,
      teacherHours: 2,
      amount: 400,
    },
  ],
}));

vi.mock('../../lib/operations', async () => {
  const actual = await vi.importActual<typeof import('../../lib/operations')>('../../lib/operations');
  return {
    ...actual,
    fetchPlanConsumeRows: (id: number, group: string, key?: string | null) => rowsMock(id, group, key),
  };
});

describe('ConsumeBlock', () => {
  it('老师、学管、科目三列都给，科次与金额一起显示', () => {
    renderWithProviders(<ConsumeBlock reportId={4} consume={consume} />);
    expect(screen.getByText('本月已辅导（12 月）')).toBeInTheDocument();
    expect(screen.getByText('按老师')).toBeInTheDocument();
    expect(screen.getByText('按学管')).toBeInTheDocument();
    expect(screen.getByText('按科目')).toBeInTheDocument();
    expect(screen.getByText('许迪麟')).toBeInTheDocument();
    expect(screen.getByText('郑淼林')).toBeInTheDocument();
    expect(screen.getByText('310 科次')).toBeInTheDocument();
    expect(screen.getByText('230 人')).toBeInTheDocument();
    expect(screen.getByText('17.01 万')).toBeInTheDocument();
    expect(screen.getByText('634.3 h')).toBeInTheDocument();
    expect(screen.getByText('601.5 h')).toBeInTheDocument();
  });

  it('1对多的组在行内标出教师课时未折算，纯 1对1 的组不重复写', () => {
    const mixed: OpsPlanConsume = {
      ...consume,
      bySubject: [bucket('数学', 2, 2, 4, 800, 2, 2, 2), bucket('英语', 1, 1, 2, 400, 2)],
    };
    renderWithProviders(<ConsumeBlock reportId={4} consume={mixed} />);
    // 数学：4 h 学生里有 2 h 是 1对多 的，折不出教师课时
    expect(screen.getByText('（师 2 h）')).toBeInTheDocument();
    expect(screen.queryAllByText('（师 2 h）')).toHaveLength(1);
    // 英语 2 h 学生 = 2 h 教师，行内不重复写，所以只有数学那一行有「师」
    expect(screen.getByText('英语')).toBeInTheDocument();
  });

  it('教师课时只算 1对1：合计旁边标出未折算的 1对多', () => {
    renderWithProviders(<ConsumeBlock reportId={4} consume={consume} />);
    expect(screen.getByText('学生课时')).toBeInTheDocument();
    expect(screen.getByText('教师课时')).toBeInTheDocument();
    expect(screen.getByText('含 1对1 · 1对多 18 科次未折算')).toBeInTheDocument();
  });

  it('全是 1对1 时直接说两边相等，不提未折算', () => {
    renderWithProviders(
      <ConsumeBlock
        reportId={4}
        consume={{ ...consume, teacherHours: 634.3, teacherHoursPending: 0, teacherHoursPendingCourses: 0 }}
      />,
    );
    expect(screen.getByText('明细全是 1对1，与学生课时相等')).toBeInTheDocument();
    expect(screen.queryByText(/未折算$/)).not.toBeInTheDocument();
  });

  it('点老师行按这一组拉明细，带学校与课消金额', async () => {
    renderWithProviders(<ConsumeBlock reportId={4} consume={consume} />);
    fireEvent.click(screen.getByText('许迪麟'));
    await waitFor(() => expect(rowsMock).toHaveBeenCalledWith(4, 'teacher', '许迪麟'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-label', '老师 · 许迪麟（2026-12）');
    // 弹窗必须挂到 body：留在内容区里会被侧栏的 z-30 压住，最左边一列（学生）整列看不见
    expect(dialog.parentElement).toBe(document.body);
    expect(screen.getByText('王建颖')).toBeInTheDocument();
    expect(screen.getByText('中山市三鑫学校')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('共 2 行');
  });

  it('明细超过 3000 行时提示分开导，不让人以为导出的是全量', async () => {
    rowsMock.mockResolvedValueOnce({ truncated: true, rows: [] });
    renderWithProviders(<ConsumeBlock reportId={4} consume={consume} />);
    fireEvent.click(screen.getByRole('button', { name: '明细 / CSV' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('超过 3000 行只给前 3000 行');
  });
});
