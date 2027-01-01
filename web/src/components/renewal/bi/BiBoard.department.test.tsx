import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BiBoard, { type BiOverview } from './BiBoard';
import { buildCashSummary } from './BiCashflowPanel';
import type { RateStudentRow } from '../../../lib/renewal';

const get = vi.fn();
const put = vi.fn();
vi.mock('../../../api/client', () => ({
  api: { get: (...args: unknown[]) => get(...args), put: (...args: unknown[]) => put(...args) },
}));

/** 部门筛选：默认学管（学习管理部），可切规划部，也能逐人改归属。 */
function overviewFor(department: string) {
  const planning = department === '学习规划部';
  return {
    funnel: { base: 1, renewed: 1, rate: 100, classLast1: 1, classLast2: 1, byManager: [], byGrade: [] },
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
      matchedRate: 0,
      nonDepositBase: 0,
      nonDepositRenewed: 0,
      nonDepositRate: 0,
    },
    subject: {
      courses: 0,
      students: 0,
      purple: 0,
      purpleStudents: 0,
      green: 0,
      greenStudents: 0,
      none: 0,
      unknown: 0,
      depositCourses: 0,
      depositRenewed: 0,
      depositRate: 0,
      otherCourses: 0,
      otherRenewed: 0,
      otherRate: 0,
      bySubject: [],
      byGrade: [],
      byGroup: [],
    },
    cashflow: {
      department,
      departments: [
        { name: '学习管理部', cashflow: 3459105, contracts: 147, persons: 7, personalized: 3462985, inferred: true },
        { name: '学习规划部', cashflow: 142949, contracts: 4, persons: 14, personalized: 62600, inferred: true },
      ],
      personDepartments: [
        { person: '学管乙', department: '学习管理部', source: 'role' as const, cashflow: 1231580 },
        { person: '朱丽燕', department: '学习规划部', source: 'role' as const, cashflow: 63628 },
      ],
      total: planning ? 142949 : 3459105,
      task: planning ? 0 : 1800000,
      completion: planning ? null : 192.17,
      contracts: planning ? 4 : 147,
      renewedStudents: planning ? 0 : 80,
      tutored: planning ? 0 : 100,
      perStudent: planning ? null : 34591,
      avgOrder: planning ? 35737 : 23531,
      personalized: planning ? 62600 : 3462985,
      perfSource: 'boss' as const,
      byProduct: [],
      byManager: planning
        ? [
            {
              manager: '朱丽燕',
              cashflow: 63628,
              task: 0,
              completion: null,
              contracts: 2,
              renewed: 0,
              base: 0,
              rate: null,
              perStudent: null,
              personalized: 62600,
              perfRenewed: 0,
              perfTutored: null,
            },
          ]
        : [
            {
              manager: '学管乙',
              cashflow: 1231580,
              task: 900000,
              completion: 136.84,
              contracts: 50,
              renewed: 40,
              base: 50,
              rate: 80,
              perStudent: 24632,
              personalized: 1231580,
              perfRenewed: 40,
              perfTutored: 50,
            },
          ],
    },
    heatmap: {
      subject: { rows: [], cols: [], cells: [], rowTotals: [] },
      student: { rows: [], cols: [], cells: [], rowTotals: [] },
      note: '',
    },
  };
}

function mockBi() {
  get.mockImplementation((path: string) => {
    if (path.includes('/analytics/bi')) {
      const department = path.includes(encodeURIComponent('学习规划部')) ? '学习规划部' : '学习管理部';
      return Promise.resolve({ overview: overviewFor(department) });
    }
    if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: [] });
    if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: [] } });
    return Promise.resolve({});
  });
  put.mockResolvedValue({ ok: true, saved: 2 });
}

describe('续费看板 · 归属部门', () => {
  it('默认只看学习管理部，展示学管个性化业绩', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    expect(await screen.findByText('学管个性化业绩')).toBeInTheDocument();
    expect(
      get.mock.calls.some(([path]) => String(path).includes('department=' + encodeURIComponent('学习管理部'))),
    ).toBe(true);
    expect(screen.getByRole('button', { name: /学习管理部/ })).toBeInTheDocument();
    expect(screen.getByText(/带 \* 的部门是按人事主岗位推断的/)).toBeInTheDocument();
  });

  it('切到学习规划部会重新取数，并换成部门口径', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: /学习规划部/ }));
    await waitFor(() =>
      expect(
        get.mock.calls.some(([path]) => String(path).includes('department=' + encodeURIComponent('学习规划部'))),
      ).toBe(true),
    );
    expect(await screen.findByText('个性化现金流')).toBeInTheDocument();
    expect(screen.getByText(/这个部门里谁在扛现金流/)).toBeInTheDocument();
  });

  it('点「全部」按跨部门口径取数，不拿学管目标当分母', async () => {
    mockBi();
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/bi')) {
        const department = path.includes(encodeURIComponent('全部')) ? '全部' : '学习管理部';
        const data = overviewFor('学习管理部');
        return Promise.resolve({
          overview: {
            ...data,
            cashflow: { ...data.cashflow, department, task: 0, completion: null, total: 1300, contracts: 2 },
          },
        });
      }
      return Promise.resolve({ rows: [], overview: { rows: [] } });
    });
    render(<BiBoard reportId={9} view="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: '全部' }));
    await waitFor(() =>
      expect(get.mock.calls.some(([path]) => String(path).includes('department=' + encodeURIComponent('全部')))).toBe(
        true,
      ),
    );
    expect(await screen.findByText('全部业绩（未扣退费）')).toBeInTheDocument();
    expect(screen.queryByText(/达成 —/)).not.toBeInTheDocument();
  });

  it('非学管档不把学生表里的学管补成 0 收款行，分母也不取全部学生', () => {
    const data = overviewFor('学习规划部') as unknown as BiOverview;
    const students = [
      {
        studentId: 'S1',
        studentName: '甲',
        managerName: '学管乙',
        grade: '初一',
        courseProduct: '1对1',
        enrollDays: 10,
        classLast1: 1,
        classLast2: 1,
        renewed: true,
        sourceRow: 1,
      },
      {
        studentId: 'S2',
        studentName: '乙',
        managerName: '学管乙',
        grade: '初二',
        courseProduct: '1对1',
        enrollDays: 10,
        classLast1: 1,
        classLast2: 0,
        renewed: false,
        sourceRow: 2,
      },
    ] as RateStudentRow[];
    const summary = buildCashSummary(data, students);
    expect(summary.rows.map((row) => row.manager)).toEqual(['朱丽燕']);
    expect(summary.totalBase).toBe(0);
    expect(summary.totalRenewed).toBe(0);
  });

  it('续生榜默认只显示学管名册，可手动切回全部人员', async () => {
    const data = overviewFor('学习管理部') as unknown as BiOverview;
    data.funnel.managerRoster = ['学管乙'];
    data.funnel.byManager = [
      { key: '学管乙', base: 50, renewed: 40, rate: 80 },
      { key: '外区顾问', base: 10, renewed: 9, rate: 90 },
    ];
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/bi')) return Promise.resolve({ overview: data });
      return Promise.resolve({ rows: [], overview: { rows: [] } });
    });
    render(<BiBoard reportId={9} view="funnel" />);
    expect((await screen.findAllByText('学管乙')).length).toBeGreaterThan(0);
    expect(screen.queryByText('外区顾问')).toBeNull();
    expect(screen.getByText(/已隐藏 \d+ 位非学管名册人员/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '显示全部人员' }));
    expect(await screen.findByText('外区顾问')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '只看学管' }));
    await waitFor(() => expect(screen.queryByText('外区顾问')).toBeNull());
  });

  it('全部档保留未分配一行，明细分母与顶部漏斗一致', () => {
    const data = overviewFor('学习管理部') as unknown as BiOverview;
    data.cashflow.department = '全部';
    data.cashflow.task = 0;
    data.cashflow.completion = null;
    const students = [
      {
        studentId: 'S1',
        studentName: '甲',
        managerName: '学管乙',
        grade: '初一',
        courseProduct: '1对1',
        enrollDays: 10,
        classLast1: 1,
        classLast2: 1,
        renewed: true,
        sourceRow: 1,
      },
      {
        studentId: 'S2',
        studentName: '乙',
        managerName: '学管乙',
        grade: '初二',
        courseProduct: '1对1',
        enrollDays: 10,
        classLast1: 1,
        classLast2: 0,
        renewed: false,
        sourceRow: 2,
      },
      {
        studentId: 'S3',
        studentName: '丙',
        managerName: '',
        grade: '初三',
        courseProduct: '1对1',
        enrollDays: 10,
        classLast1: 1,
        classLast2: 0,
        renewed: false,
        sourceRow: 3,
      },
    ] as RateStudentRow[];
    const summary = buildCashSummary(data, students);
    expect(summary.rows.map((row) => row.manager)).toContain('未分配');
    expect(summary.totalBase).toBe(3);
    expect(summary.totalRenewed).toBe(1);
  });

  it('四个部门芯片常驻：没有业绩的部门也留 0 元入口，不悄悄消失', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    // 后端只回有业绩的两个部门，芯片仍要补齐个性化教学部与精品课堂部
    expect(await screen.findByRole('button', { name: /个性化教学部/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /精品课堂部/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^其他/ })).not.toBeInTheDocument();
    // 带 * 的提示要写清新的岗位映射（授课老师→个性化教学部，班主任→精品课堂部）
    expect(screen.getByText(/授课老师→个性化教学部/)).toBeInTheDocument();
    expect(screen.getByText(/班主任\/班课负责人请点「设置归属」/)).toBeInTheDocument();
  });

  it('设置归属把人从规划部改回学习管理部并提交', async () => {
    mockBi();
    render(<BiBoard reportId={9} view="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: '设置归属' }));
    expect(await screen.findByText('业绩人员归属部门')).toBeInTheDocument();
    const row = screen.getByText('朱丽燕').closest('label');
    expect(row).not.toBeNull();
    fireEvent.change(within(row as HTMLElement).getByRole('combobox'), { target: { value: '学习管理部' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    const [path, body] = put.mock.calls[0] as [
      string,
      { reportId: number; rows: { person: string; department: string }[] },
    ];
    expect(path).toBe('/renewal/analytics/person-departments');
    expect(body.reportId).toBe(9);
    expect(body.rows).toContainEqual({ person: '朱丽燕', department: '学习管理部' });
  });

  it('学管交叉热力图默认只看学管名册，非学管不能借 byManager 混进学管看板', async () => {
    const data = overviewFor('学习管理部') as unknown as BiOverview;
    data.funnel.managerRoster = ['学管乙'];
    data.funnel.byManager = [
      { key: '学管乙', base: 1, renewed: 1, rate: 100 },
      { key: '外区顾问', base: 1, renewed: 1, rate: 100 },
    ];
    const students = [
      {
        studentId: 'S1',
        studentName: '甲',
        managerName: '学管乙',
        grade: '初一',
        courseProduct: '1对1',
        enrollDays: 10,
        classLast1: 1,
        classLast2: 1,
        renewed: true,
        sourceRow: 1,
      },
      {
        studentId: 'S2',
        studentName: '乙',
        managerName: '外区顾问',
        grade: '初一',
        courseProduct: '1对1',
        enrollDays: 10,
        classLast1: 1,
        classLast2: 1,
        renewed: true,
        sourceRow: 2,
      },
    ] as RateStudentRow[];
    const subjectRows = [
      { studentId: 'S1', remainingHours: 10 },
      { studentId: 'S2', remainingHours: 10 },
    ] as unknown as import('../../../lib/renewal').SubjectRenewalRow[];
    get.mockImplementation((path: string) => {
      if (path.includes('/analytics/bi')) return Promise.resolve({ overview: data });
      if (path.includes('/analytics/rate-students')) return Promise.resolve({ rows: students });
      if (path.includes('/analytics/subject-renewal')) return Promise.resolve({ overview: { rows: subjectRows } });
      return Promise.resolve({});
    });
    render(<BiBoard reportId={9} view="funnel" />);
    const grade = await screen.findByTestId('manager-grade-matrix');
    const hours = screen.getByTestId('manager-hours-matrix');
    expect(grade.textContent).toContain('学管乙');
    expect(grade.textContent).not.toContain('外区顾问');
    expect(hours.textContent).not.toContain('外区顾问');

    fireEvent.click(screen.getByRole('button', { name: '显示全部人员' }));
    await waitFor(() => expect(grade.textContent).toContain('外区顾问'));
    expect(hours.textContent).toContain('外区顾问');
    fireEvent.click(screen.getByRole('button', { name: '只看学管' }));
    await waitFor(() => expect(grade.textContent).not.toContain('外区顾问'));
  });
});
