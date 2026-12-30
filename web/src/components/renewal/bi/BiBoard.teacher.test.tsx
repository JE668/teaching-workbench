import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BiBoard from './BiBoard';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

/** 续生率学生明细：老师列不在这张表里，师生关系只能靠续科率的科次明细 */
function student(id: string, name: string, renewed: boolean, sourceRow: number) {
  return {
    studentId: id,
    studentName: name,
    managerName: '李学管',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 200,
    classLast1: 1,
    classLast2: 1,
    renewed,
    sourceRow,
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

/** 科次明细：老师续科率榜从这里取老师与科次 */
function course(studentId: string, teacher: string, teacherNo: string, sourceRow: number) {
  return {
    studentId,
    studentName: '学生' + studentId,
    teacher,
    teacherNo,
    manager: '李学管',
    grade: '初二',
    subjectGroup: '数学组',
    subject: '数学',
    remainingHours: 10,
    remainingSegment: '0-12',
    lastMonthSubjectStatus: '在读',
    courseProduct: '1对1',
    subjectRenewed: 1,
    renewProduct: '未知',
    renewHours: 0,
    color: 'purple' as const,
    nameColor: 'purple' as const,
    matchedStudent: true,
    sourceRow,
  };
}

const OVERVIEW = {
  funnel: {
    base: 6,
    renewed: 3,
    rate: 50,
    classLast1: 6,
    classLast2: 6,
    byManager: [{ key: '李学管', base: 6, renewed: 3, rate: 50 }],
    byGrade: [],
    byTeacher: [
      {
        teacher: '张老师',
        teacherNo: 'T1',
        students: 6,
        renewed: 3,
        pending: 3,
        courses: 8,
        rate: 50,
        remainingHours: 80,
      },
      {
        teacher: '李老师',
        teacherNo: 'T2',
        students: 2,
        renewed: 2,
        pending: 0,
        courses: 2,
        rate: 100,
        remainingHours: 20,
      },
    ],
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
    nonDepositBase: 6,
    nonDepositRenewed: 3,
    nonDepositRate: 50,
    byEmployee: [],
    byIntendedGrade: [],
  },
  subject: {
    courses: 10,
    students: 6,
    purple: 10,
    purpleStudents: 6,
    green: 0,
    greenStudents: 0,
    none: 0,
    unknown: 0,
    depositCourses: 0,
    depositRenewed: 0,
    depositRate: null,
    otherCourses: 10,
    otherRenewed: 10,
    otherRate: 100,
    bySubject: [],
    byGrade: [],
    byGroup: [],
    byTeacher: [],
  },
  cashflow: {
    total: 0,
    task: 0,
    completion: null,
    contracts: 0,
    renewedStudents: 3,
    tutored: 6,
    perStudent: 0,
    avgOrder: null,
    personalized: 0,
    perfSource: 'live' as const,
    byProduct: [],
    byManager: [],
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

describe('续费看板 · 续生率榜只剩学管口径', () => {
  it('老师续生率榜已移除，学管续生榜照常显示人数口径的续生率', async () => {
    mockAll();
    render(<BiBoard reportId={7} view="funnel" />);

    expect(await screen.findByText('学管续生榜')).toBeInTheDocument();
    expect(screen.queryByText('老师续生率榜')).toBeNull();
    // 学管姓名也会出现在明细和筛选里，这里只要榜单里的那一行
    const manager = screen
      .getAllByText('李学管')
      .map((element) => element.closest('[role="button"]'))
      .find((element): element is HTMLElement => element !== null)!;
    // 学管榜仍是学生人数口径：3 / 6 人，不是科次
    expect(within(manager).getByText(/^3\/6/)).toBeInTheDocument();
    expect(within(manager).getByText('50.00%')).toBeInTheDocument();
  });

  it('点学管一行给的是这位学管的续费名单', async () => {
    mockAll();
    render(<BiBoard reportId={7} view="funnel" />);
    await screen.findByText('学管续生榜');
    const manager = screen
      .getAllByText('李学管')
      .map((element) => element.closest('[role="button"]'))
      .find((element): element is HTMLElement => element !== null)!;
    await userEvent.click(manager);

    const dialog = await screen.findByRole('dialog', { name: '李学管 · 续费名单' });
    expect(within(dialog).getByText('陈一')).toBeInTheDocument();
    expect(within(dialog).getByText('陈四')).toBeInTheDocument();
  });
});

describe('续费看板 · 续生已续但续科未录', () => {
  const MISSING = [
    {
      studentId: 'S9',
      studentName: '待补录甲',
      grade: '初三',
      manager: '李学管',
      subject: '物理',
      teacher: '王老师',
      teacherNo: 'T9',
      remainingHours: 12,
      subjectStatus: '在读',
      campus: '东城',
    },
    {
      studentId: 'S10',
      studentName: '待补录乙',
      grade: '初二',
      manager: '',
      subject: '',
      teacher: '',
      teacherNo: null,
      remainingHours: null,
      subjectStatus: null,
      campus: null,
    },
  ];

  it('续科率页列出续生已续但续科率表还没有的学生、科目、老师与剩余课时', async () => {
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW, compare: null });
      if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
      if (path.includes('/analytics/subject-renewal'))
        return Promise.resolve({ overview: { rows: SUBJECT_ROWS }, missingRenewed: MISSING });
      return Promise.resolve({});
    });
    render(<BiBoard reportId={7} view="subject" />);

    const card = await screen.findByTestId('renewed-unrecorded-subjects');
    expect(within(card).getByText('续生已续 · 续科未录')).toBeInTheDocument();
    expect(within(card).getByText(/共 2 条/)).toBeInTheDocument();
    // 表格里才找字段：科目筛选下拉也有「物理」这个 option
    const table = within(card).getByRole('table');
    expect(within(table).getByText('待补录甲')).toBeInTheDocument();
    expect(within(table).getByText('物理')).toBeInTheDocument();
    expect(within(table).getByText('王老师')).toBeInTheDocument();
    expect(within(table).getByText('12 h')).toBeInTheDocument();
    expect(within(table).getByText('初三')).toBeInTheDocument();
    expect(within(table).getByText('待补录乙')).toBeInTheDocument();
    expect(within(table).getByText('未匹配到科目余额')).toBeInTheDocument();
    const empty = within(table).getByText('待补录乙').closest('tr')!;
    expect(within(empty).getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  it('没有待补录时给出对齐空态，不显示空表', async () => {
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/bi')) return Promise.resolve({ overview: OVERVIEW, compare: null });
      if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: STUDENTS });
      if (path.includes('/analytics/subject-renewal'))
        return Promise.resolve({ overview: { rows: SUBJECT_ROWS }, missingRenewed: [] });
      return Promise.resolve({});
    });
    render(<BiBoard reportId={7} view="subject" />);
    const card = await screen.findByTestId('renewed-unrecorded-subjects');
    expect(within(card).getByText('没有待补录的续生已续学生，续科率表与续生率表已对齐。')).toBeInTheDocument();
    expect(within(card).queryByRole('table')).toBeNull();
  });
});
