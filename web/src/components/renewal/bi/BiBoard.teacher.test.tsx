import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

/** 续生率学生明细：老师列不在这张表里，师生关系只能靠续科率的科次明细 */
function student(id: string, name: string, renewed: boolean, sourceRow: number) {
  return {
    studentId: id, studentName: name, managerName: '李学管', grade: '初二',
    courseProduct: '1对1', enrollDays: 200, classLast1: 1, classLast2: 1, renewed, sourceRow,
  };
}

const STUDENTS = [
  student('S1', '陈一', true, 1),
  student('S2', '陈二', false, 2),
  student('S3', '陈三', true, 3),
  student('S4', '陈四', false, 4),
  student('S5', '陈五', false, 5),
  student('S6', '陈六', true, 6),
];

/** 科次明细只需要学生 ID 与老师：续生率榜的分母从这里取人 */
function course(studentId: string, teacher: string, teacherNo: string, sourceRow: number) {
  return {
    studentId, studentName: '学生' + studentId, teacher, teacherNo, manager: '李学管', grade: '初二',
    subjectGroup: '数学组', subject: '数学', remainingHours: 10, remainingSegment: '0-12',
    lastMonthSubjectStatus: '在读', courseProduct: '1对1', subjectRenewed: 1,
    renewProduct: '未知', renewHours: 0, color: 'purple' as const, nameColor: 'purple' as const, matchedStudent: true, sourceRow,
  };
}

const OVERVIEW = {
  funnel: {
    base: 6, renewed: 3, rate: 50, classLast1: 6, classLast2: 6, byManager: [], byGrade: [],
    byTeacher: [
      { teacher: '张老师', teacherNo: 'T1', students: 6, renewed: 3, pending: 3, courses: 8, rate: 50, remainingHours: 80 },
      { teacher: '李老师', teacherNo: 'T2', students: 2, renewed: 2, pending: 0, courses: 2, rate: 100, remainingHours: 20 },
    ],
  },
  deposit: {
    coupons: 0, amount: 0, paidCount: 0, paidAmount: 0, usedCount: 0, usedAmount: 0,
    linkedStudents: 0, matchedStudents: 0, matchedRenewed: 0, matchedRate: null,
    nonDepositBase: 6, nonDepositRenewed: 3, nonDepositRate: 50,
    byEmployee: [], byIntendedGrade: [],
  },
  subject: {
    courses: 10, students: 6, purple: 10, purpleStudents: 6, green: 0, greenStudents: 0,
    none: 0, unknown: 0, depositCourses: 0, depositRenewed: 0, depositRate: null,
    otherCourses: 10, otherRenewed: 10, otherRate: 100,
    bySubject: [], byGrade: [], byGroup: [], byTeacher: [],
  },
  cashflow: {
    total: 0, task: 0, completion: null, contracts: 0, renewedStudents: 3, tutored: 6,
    perStudent: 0, avgOrder: null, personalized: 0, perfSource: 'live' as const,
    byProduct: [], byManager: [],
  },
  heatmap: {
    subject: { rows: [], cols: [], cells: [], rowTotals: [] },
    student: { rows: [], cols: [], cells: [], rowTotals: [] },
    note: '',
  },
};

const SUBJECT_ROWS = [
  course('S1', '张老师', 'T1', 1),
  course('S2', '张老师', 'T1', 2),
  course('S3', '张老师', 'T1', 3),
  course('S4', '张老师', 'T1', 4),
  course('S5', '张老师', 'T1', 5),
  course('S6', '张老师', 'T1', 6),
  course('S1', '李老师', 'T2', 7),
  course('S3', '李老师', 'T2', 8),
];

function mockAll() {
  get.mockImplementation((path: string) => {
    if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW, compare: null });
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: SUBJECT_ROWS } });
    return Promise.resolve({});
  });
}

describe('续费看板 · 老师续生率榜', () => {
  it('按续生率排序，分母是名下学生而不是科次，样本薄的标出来', async () => {
    mockAll();
    render(<BiBoard reportId={7} view="funnel" />);

    expect(await screen.findByText('老师续生率榜')).toBeInTheDocument();
    const zhang = screen.getByText('张老师').closest('[role="button"]') as HTMLElement;
    // 张老师带 8 个科次，但只有 6 个学生：分母数人
    expect(within(zhang).getByText(/^3\/6/)).toBeInTheDocument();
    expect(within(zhang).getByText('50.00%')).toBeInTheDocument();
    const li = screen.getByText('李老师').closest('[role="button"]') as HTMLElement;
    expect(within(li).getByText(/^2\/2/)).toBeInTheDocument();
    expect(within(li).getByText('样本薄')).toBeInTheDocument();
    // 张老师样本 6 人 ≥ 5，排在 100% 的李老师前面
    expect(zhang.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('点一行给的是这位老师的带生名单，不是全部学生', async () => {
    mockAll();
    render(<BiBoard reportId={7} view="funnel" />);
    const li = (await screen.findByText('李老师')).closest('[role="button"]') as HTMLElement;
    await userEvent.click(li);

    const dialog = await screen.findByRole('dialog', { name: '李老师 · 带生名单' });
    expect(within(dialog).getByText('陈一')).toBeInTheDocument();
    expect(within(dialog).getByText('陈三')).toBeInTheDocument();
    expect(within(dialog).queryByText('陈四')).toBeNull();
  });
});
