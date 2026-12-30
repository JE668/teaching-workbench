import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

const OVERVIEW = {
  funnel: {
    base: 3,
    renewed: 1,
    rate: 33.3,
    classLast1: 2,
    classLast2: 2,
    byManager: [{ key: '李学管', base: 3, renewed: 1, rate: 33.3 }],
    byGrade: [],
    byTeacher: [],
  },
  deposit: {
    coupons: 0,
    amount: 0,
    paidCount: 0,
    paidAmount: 0,
    usedCount: 0,
    usedAmount: 0,
    linkedStudents: 0,
    matchedStudents: 0,
    matchedRenewed: 0,
    matchedRate: null,
    nonDepositBase: 3,
    nonDepositRenewed: 1,
    nonDepositRate: 33.3,
    byEmployee: [],
    byIntendedGrade: [],
  },
  subject: {
    courses: 3,
    students: 2,
    purple: 1,
    purpleStudents: 1,
    green: 0,
    greenStudents: 0,
    none: 2,
    unknown: 0,
    depositCourses: 0,
    depositRenewed: 0,
    depositRate: null,
    otherCourses: 3,
    otherRenewed: 1,
    otherRate: 33.3,
    bySubject: [],
    byGrade: [],
    byGroup: [
      { group: '数学组', rows: 2, purple: 1, green: 0, none: 1, unknown: 0, students: 1, rate: 50 },
      { group: '文科组', rows: 1, purple: 0, green: 0, none: 1, unknown: 0, students: 1, rate: 0 },
    ],
    byTeacher: [],
  },
  cashflow: {
    total: 0,
    task: 0,
    completion: null,
    contracts: 0,
    renewedStudents: 0,
    tutored: 0,
    perStudent: null,
    avgOrder: null,
    perfSource: 'none',
    byProduct: [],
    byManager: [],
  },
  heatmap: {
    subject: { rows: [], cols: [], cells: [], rowTotals: [] },
    student: { rows: [], cols: [], cells: [], rowTotals: [] },
    note: '',
  },
};

const STUDENTS = [
  {
    studentId: 'S1',
    studentName: '甲',
    managerName: '李学管',
    grade: '初二',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: true,
    sourceRow: 1,
  },
  {
    studentId: 'S2',
    studentName: '乙',
    managerName: '李学管',
    grade: '初二',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: false,
    sourceRow: 2,
  },
  {
    studentId: 'S3',
    studentName: '丙',
    managerName: '李学管',
    grade: '初三',
    enrollDays: 30,
    classLast1: 2,
    classLast2: 2,
    renewed: false,
    sourceRow: 3,
  },
];

const SUBJECTS = [
  {
    studentId: 'S1',
    studentName: '甲',
    grade: '初二',
    subjectGroup: '数学组',
    subject: '数学',
    remainingHours: 30,
    color: 'purple',
    subjectRenewed: 1,
    studentRenewed: 1,
    teacher: '王老师',
    sourceRow: 1,
  },
  {
    studentId: 'S2',
    studentName: '乙',
    grade: '初二',
    subjectGroup: '数学组',
    subject: '数学',
    remainingHours: 30,
    color: 'none',
    subjectRenewed: 0,
    studentRenewed: 0,
    teacher: '王老师',
    sourceRow: 2,
  },
  {
    studentId: 'S3',
    studentName: '丙',
    grade: '初三',
    subjectGroup: '文科组',
    subject: '英语',
    remainingHours: 10,
    color: 'none',
    subjectRenewed: 0,
    studentRenewed: 0,
    teacher: '赵老师',
    sourceRow: 3,
  },
];

function mockBi() {
  get.mockImplementation((path: string) => {
    if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW });
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: SUBJECTS } });
    return Promise.resolve({});
  });
}

describe('续费看板 · 交叉矩阵与已续余量名单', () => {
  it('续生率按学管拆剩余课时和年级，合计与格内数值同源，点格带出该学管学生', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="funnel" />);
    const hours = await screen.findByTestId('manager-hours-matrix');
    expect(within(hours).getByText('合计')).toBeInTheDocument();
    const cell = await within(hours).findByRole('button', { name: /李学管 · 24-40 小时，2 人，续 1 人/ });
    await userEvent.click(cell);
    expect(await screen.findByText('李学管 × 24-40 小时')).toBeInTheDocument();
    const grade = screen.getByTestId('manager-grade-matrix');
    expect(await within(grade).findByRole('button', { name: /李学管 · 初二，2 人，续 1 人/ })).toBeInTheDocument();
    const list = screen.getByTestId('renewed-unallocated-list');
    expect(within(list).getByText('共 1 人', { exact: false })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: '甲' })).toBeInTheDocument();
  });
  it('续科率按科组拆剩余课时和年级，只按该科已续计命中，保留行合计', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="subject" />);
    const hours = await screen.findByTestId('group-hours-matrix');
    expect(within(hours).getByRole('button', { name: /数学组 · 24-40 小时，2 科次，续 1 科次/ })).toBeInTheDocument();
    expect(within(hours).getAllByText('50%').length).toBeGreaterThan(0);
    const grade = screen.getByTestId('group-grade-matrix');
    expect(within(grade).getByRole('button', { name: /文科组 · 初三，1 科次，续 0 科次/ })).toBeInTheDocument();
  });
});
