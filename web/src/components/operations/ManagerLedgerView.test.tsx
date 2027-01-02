import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import ManagerLedgerView, { LEDGER_CSV_COLUMNS } from './ManagerLedgerView';
import { downloadCsv } from '../../lib/exportCsv';
import {
  fetchManagerLedger,
  type ManagerLedger,
  type ManagerLedgerSubject,
  type ManagerLedgerStudent,
} from '../../lib/operations';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});
vi.mock('../../lib/operations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/operations')>();
  return { ...actual, fetchManagerLedger: vi.fn() };
});

function tableBodyRows(table: HTMLElement): HTMLTableRowElement[] {
  return Array.from((table as HTMLTableElement).tBodies[0]?.rows ?? []);
}

const LEDGER: ManagerLedger = {
  reportId: 210,
  month: '2026-12',
  snapshotAt: '2026-12-18',
  fetchedAt: '2026-12-18T10:54:48.000Z',
  note: '本地快照口径：余额按学生×科聚合，不把同科不同产品的行重复相加。',
  totals: {
    students: 4,
    registerStudents: 3,
    balanceStudents: 3,
    consumeStudents: 3,
    subjectCount: 4,
    balanceRows: 5,
    consumeRows: 4,
    pendingSubjects: 1,
    restHours: 24,
    subjectRestHours: 23,
    unallocatedHours: 1,
    consumeHours: 7.5,
  },
  managers: [
    {
      managerKey: 'no:X1',
      managerNo: 'X1',
      managerName: '林学管',
      students: 2,
      inClassStudents: 1,
      stopStudents: 1,
      pendingStudents: 0,
      unknownStatusStudents: 0,
      subjectCount: 2,
      pendingSubjects: 0,
      restHours: 16,
      subjectRestHours: 15,
      unallocatedHours: 1,
      consumeHours: 4,
      consumeStudents: 1,
      consumeSubjectCount: 1,
      avgConsumeHours: 2,
    },
    {
      managerKey: 'unassigned',
      managerNo: null,
      managerName: null,
      students: 2,
      inClassStudents: 1,
      stopStudents: 0,
      pendingStudents: 1,
      unknownStatusStudents: 1,
      subjectCount: 2,
      pendingSubjects: 1,
      restHours: 8,
      subjectRestHours: 8,
      unallocatedHours: 0,
      consumeHours: 3.5,
      consumeStudents: 2,
      consumeSubjectCount: 2,
      avgConsumeHours: 1.75,
    },
  ],
  students: [
    {
      key: 'S1',
      studentId: 'STU001',
      studentName: '张三',
      grade: '初二',
      managerKey: 'no:X1',
      managerNo: 'X1',
      managerName: '林学管',
      status: '在读',
      restHours: 10,
      restHoursSource: 'register',
      subjectRestHours: 9,
      unallocatedHours: 1,
      subjectCount: 2,
      consumeHours: 4,
      consumeSubjectCount: 1,
      subjects: [
        {
          subject: '数学',
          remainingHours: 8,
          statuses: ['停课', '在读'],
          productTypes: ['1对1', '1对多'],
          lastChangeDate: '2026-12-01',
          consumeHours: 4,
        },
        {
          subject: '英语',
          remainingHours: 1,
          statuses: ['在读'],
          productTypes: ['1对1'],
          lastChangeDate: '2026-12-05',
          consumeHours: 0,
        },
      ],
    },
    {
      key: 'S2',
      studentId: 'STU002',
      studentName: '李四',
      grade: '初一',
      managerKey: 'no:X1',
      managerNo: 'X1',
      managerName: '林学管',
      status: '停课',
      restHours: 6,
      restHoursSource: 'subject-sum',
      subjectRestHours: 6,
      unallocatedHours: 0,
      subjectCount: 1,
      consumeHours: 0,
      consumeSubjectCount: 0,
      subjects: [
        {
          subject: '数学',
          remainingHours: 6,
          statuses: ['停课'],
          productTypes: ['1对1'],
          lastChangeDate: '2026-11-20',
          consumeHours: 0,
        },
      ],
    },
    {
      key: 'S3',
      studentId: 'STU003',
      studentName: '王五',
      grade: '初三',
      managerKey: 'unassigned',
      managerNo: null,
      managerName: null,
      status: '待开课',
      restHours: 8,
      restHoursSource: 'register',
      subjectRestHours: 8,
      unallocatedHours: 0,
      subjectCount: 1,
      consumeHours: 2,
      consumeSubjectCount: 1,
      subjects: [
        {
          subject: '物理',
          remainingHours: 8,
          statuses: ['待开课'],
          productTypes: ['1对1'],
          lastChangeDate: '2026-12-10',
          consumeHours: 2,
        },
      ],
    },
    {
      key: 'S4',
      studentId: 'STU004',
      studentName: '赵六',
      grade: '初三',
      managerKey: 'unassigned',
      managerNo: null,
      managerName: null,
      status: '未知',
      restHours: null,
      restHoursSource: 'none',
      subjectRestHours: 0,
      unallocatedHours: 0,
      subjectCount: 0,
      consumeHours: 1.5,
      consumeSubjectCount: 1,
      subjects: [
        {
          subject: '化学',
          remainingHours: null,
          statuses: [],
          productTypes: [],
          lastChangeDate: null,
          consumeHours: 1.5,
        },
      ],
    },
  ],
};

/** 真实库 reportId=210 的形态：399 名学生、12 名学管，科目字段均为已聚合的数组；含只有月课消/只有在册快照的学生。 */
const REAL_SUBJECT: ManagerLedgerSubject = {
  subject: '数学',
  remainingHours: 106,
  statuses: ['在读'],
  productTypes: ['1对1'],
  lastChangeDate: '20260614',
  consumeHours: 4,
};

function makeRealLedger(): ManagerLedger {
  const students: ManagerLedgerStudent[] = Array.from({ length: 399 }, (_, index) => {
    const no = String(index + 1).padStart(3, '0');
    const studentId = 'STU2605' + no + '0698';
    const registerOnly = index === 398;
    return {
      key: studentId,
      studentId,
      studentName: '学生' + no,
      grade: '六年级',
      managerKey: 'no:X139801',
      managerNo: 'X139801',
      managerName: '学管丙',
      status: '在读',
      restHours: registerOnly ? 60 : 106,
      restHoursSource: 'register',
      subjectRestHours: registerOnly ? 0 : 106,
      unallocatedHours: registerOnly ? 60 : 0,
      subjectCount: registerOnly ? 0 : 1,
      consumeHours: registerOnly ? 0 : 4,
      consumeSubjectCount: registerOnly ? 0 : 1,
      subjects: registerOnly ? [] : [{ ...REAL_SUBJECT }],
    };
  });
  return {
    reportId: 210,
    month: '2026-12',
    snapshotAt: '2026-12-03 13:22:52',
    fetchedAt: '2026-12-03 13:22:52',
    note: '学生剩余课时取自在册学生快照；科目余额取排课余额快照并按学生×科目聚合（同一科目不同产品合并展示）；课消取当月实际课消。',
    managers: [
      {
        managerKey: 'no:X139801',
        managerNo: 'X139801',
        managerName: '学管丙',
        students: 399,
        inClassStudents: 399,
        stopStudents: 0,
        pendingStudents: 0,
        unknownStatusStudents: 0,
        subjectCount: 398,
        pendingSubjects: 0,
        restHours: 398 * 106 + 60,
        subjectRestHours: 398 * 106,
        unallocatedHours: 60,
        consumeHours: 398 * 4,
        consumeStudents: 398,
        consumeSubjectCount: 398,
        avgConsumeHours: 4,
      },
    ],
    students,
    totals: {
      students: 399,
      registerStudents: 399,
      balanceStudents: 398,
      consumeStudents: 398,
      subjectCount: 398,
      balanceRows: 398,
      consumeRows: 398,
      pendingSubjects: 0,
      restHours: 398 * 106 + 60,
      subjectRestHours: 398 * 106,
      unallocatedHours: 60,
      consumeHours: 398 * 4,
    },
  };
}

describe('ManagerLedgerView 学管综合台账', () => {
  beforeEach(() => {
    vi.mocked(downloadCsv).mockClear();
    vi.mocked(fetchManagerLedger).mockReset();
    vi.mocked(fetchManagerLedger).mockResolvedValue(LEDGER);
  });

  it('三层数据完整：KPI、学管汇总、学生明细与本地口径说明', async () => {
    render(<ManagerLedgerView />);
    expect(screen.getByRole('status').textContent).toContain('正在读取学管综合台账');
    expect(await screen.findByRole('heading', { name: '学管综合管理台账' })).toBeTruthy();
    const kpis = screen.getByTestId('ledger-kpis');
    expect(within(kpis).getByText('覆盖学生').parentElement!.textContent).toContain('4');
    expect(within(kpis).getByText('在册余额').parentElement!.textContent).toContain('24.0h');
    expect(within(kpis).getByText('科目余额合计').parentElement!.textContent).toContain('23.0h');
    expect(within(kpis).getByText('未分配余额').parentElement!.textContent).toContain('1.0h');
    expect(within(kpis).getByText('本月课消').parentElement!.textContent).toContain('7.5h');
    expect(within(kpis).getByText('待开课科目').parentElement!.textContent).toContain('1');
    expect(screen.getByText(/本地快照口径/)).toBeTruthy();
    expect(screen.getByText(/统计月份 2026-12 · 余额快照 2026-12-18/)).toBeTruthy();
    const managers = screen.getByRole('table', { name: '学管汇总' });
    const managerRow = within(managers)
      .getByRole('button', { name: /^按学管筛选 林学管/ })
      .closest('tr')!;
    expect(managerRow.textContent).toContain('X1');
    expect(managerRow.textContent).toContain('16.0h');
    expect(managerRow.textContent).toContain('2.0h');
    const students = screen.getByRole('table', { name: '学管台账学生明细' });
    const row = within(students).getByText('张三').closest('tr')!;
    expect(row.textContent).toContain('STU001');
    expect(row.textContent).toContain('10.0h');
    expect(row.textContent).toContain('在册余额');
    expect(row.textContent).toContain('4.0h');
    expect(screen.queryByTestId('ledger-student-detail')).toBeNull();
  });

  it('点学管下钻学生，点开某学生看到学生×科目明细与未分配提示', async () => {
    const user = userEvent.setup();
    render(<ManagerLedgerView />);
    const students = await screen.findByRole('table', { name: '学管台账学生明细' });
    const managerButton = screen.getByRole('button', { name: /^按学管筛选 林学管/ });
    await user.click(managerButton);
    expect(screen.getByTestId('ledger-filter-summary').textContent).toContain('筛出 2 / 共 4 名学生 · 当前学管 林学管');
    expect(managerButton.getAttribute('aria-pressed')).toBe('true');
    expect(within(students).getByText('张三')).toBeTruthy();
    expect(within(students).getByText('李四')).toBeTruthy();
    expect(within(students).queryByText('王五')).toBeNull();
    const zhangsanRow = within(students).getByText('张三').closest('tr')!;
    const openButton = screen.getByRole('button', { name: '查看 张三 的科目明细' });
    expect(openButton.getAttribute('aria-expanded')).toBe('false');
    await user.click(openButton);
    const detail = screen.getByTestId('ledger-student-detail');
    // 第三层明细必须紧贴点击行、位于学生表 tbody 内，而不是整张表末尾
    expect(detail.closest('tbody')).toBe(students.querySelector('tbody'));
    expect(detail.closest('tr')).toBe(zhangsanRow.nextElementSibling);
    expect(openButton.getAttribute('aria-expanded')).toBe('true');
    expect(openButton.getAttribute('aria-controls')).toBe(detail.id);
    expect(within(detail).getByText(/第三层 · 张三 的科目明细/)).toBeTruthy();
    expect(detail.textContent).toContain('未分配余额 1.0h');
    expect(detail.textContent).toContain('合同可能待开课或未分配');
    const math = tableBodyRows(within(detail).getByRole('table', { name: '张三 的科目明细' }))[0];
    expect(math.textContent).toContain('数学');
    expect(math.textContent).toContain('8.0h');
    expect(math.textContent).toContain('停课 / 在读');
    expect(math.textContent).toContain('1对1 / 1对多');
    expect(math.textContent).toContain('2026-12-01');
    expect(math.textContent).toContain('4.0h');
    await user.click(screen.getByRole('button', { name: '查看 张三 的科目明细' }));
    expect(screen.queryByTestId('ledger-student-detail')).toBeNull();
  });

  it('状态、余额、科目、关键词筛选可叠加，按当前结果导出 CSV', async () => {
    const user = userEvent.setup();
    render(<ManagerLedgerView />);
    const table = await screen.findByRole('table', { name: '学管台账学生明细' });
    await user.selectOptions(screen.getByRole('combobox', { name: '按学生状态筛选' }), '待开课');
    expect(screen.getByTestId('ledger-filter-summary').textContent).toContain('筛出 1 / 共 4 名学生');
    expect(within(table).getByText('王五')).toBeTruthy();
    expect(within(table).queryByText('张三')).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByTestId('ledger-filter-summary').textContent).toContain('筛出 4 / 共 4 名学生');
    await user.selectOptions(screen.getByRole('combobox', { name: '按余额情况筛选' }), 'none');
    expect(within(table).getByText('赵六')).toBeTruthy();
    expect(within(table).queryByText('李四')).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '按科目筛选' }), '英语');
    expect(within(table).getByText('张三')).toBeTruthy();
    expect(within(table).queryByText('王五')).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    await user.type(screen.getByRole('searchbox', { name: '搜索学管台账学生' }), '李四');
    expect(screen.getByTestId('ledger-filter-summary').textContent).toContain('筛出 1 / 共 4 名学生');
    await user.click(screen.getByRole('button', { name: '导出当前学生（1）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('学管综合台账-2026-12-筛选结果', LEDGER_CSV_COLUMNS, [
      LEDGER.students[1],
    ]);
    expect(LEDGER_CSV_COLUMNS.find((column) => column.label === '余额来源')!.value(LEDGER.students[1])).toBe(
      '科目余额合计',
    );
    expect(LEDGER_CSV_COLUMNS.find((column) => column.label === '未分配余额(小时)')!.value(LEDGER.students[0])).toBe(1);
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    await user.click(screen.getByRole('button', { name: '导出当前学生（4）' }));
    expect(downloadCsv).toHaveBeenLastCalledWith('学管综合台账-2026-12', LEDGER_CSV_COLUMNS, LEDGER.students);
  });

  it('没有台账给出下一步，读取失败可重试', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchManagerLedger).mockRejectedValueOnce(new Error('数据库暂不可用'));
    render(
      <MemoryRouter>
        <ManagerLedgerView />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('数据库暂不可用')).toBeTruthy();
    vi.mocked(fetchManagerLedger).mockResolvedValueOnce(null);
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('还没有可用的学管台账')).toBeTruthy();
    expect(screen.getByText(/到「数据同步」更新当月的续生率学生明细/)).toBeTruthy();
    await waitFor(() => expect(fetchManagerLedger).toHaveBeenCalledTimes(2));
  });

  it('真实形态：399 名学生长表中，点科目明细在当前行下方就地展开第三层', async () => {
    const user = userEvent.setup();
    const ledger = makeRealLedger();
    vi.mocked(fetchManagerLedger).mockResolvedValue(ledger);
    render(<ManagerLedgerView />);
    const table = await screen.findByRole('table', { name: '学管台账学生明细' });
    expect(within(table).getAllByRole('button', { name: /^查看 .* 的科目明细$/ })).toHaveLength(399);

    const firstButton = within(table).getByRole('button', { name: '查看 学生001 的科目明细' });
    expect(firstButton.getAttribute('aria-expanded')).toBe('false');
    await user.click(firstButton);
    expect(firstButton.getAttribute('aria-expanded')).toBe('true');
    expect(firstButton.getAttribute('aria-controls')).toBe('ledger-student-detail-STU26050010698');

    const tbody = table.querySelector('tbody');
    const detail = screen.getByTestId('ledger-student-detail');
    // 回归核心：明细是点击行的紧邻兄弟行，就在学生表 tbody 内，不用滚到 399 行表格底部才看得到
    expect(detail.closest('tr')).toBe(firstButton.closest('tr')!.nextElementSibling);
    expect(detail.closest('tbody')).toBe(tbody);
    expect(detail.id).toBe(firstButton.getAttribute('aria-controls'));
    expect(detail.textContent).toContain('第三层 · 学生001 的科目明细');
    const subjects = within(detail).getByRole('table', { name: '学生001 的科目明细' });
    const subjectRow = tableBodyRows(subjects)[0];
    expect(subjectRow.textContent).toContain('数学');
    expect(subjectRow.textContent).toContain('106.0h');
    expect(subjectRow.textContent).toContain('在读');
    expect(subjectRow.textContent).toContain('1对1');
    expect(subjectRow.textContent).toContain('20260614');
    expect(subjectRow.textContent).toContain('4.0h');

    // 切到长表最后一名学生：同一时间只展开一行，明细跟随到新点击行下方
    const lastButton = within(table).getByRole('button', { name: '查看 学生399 的科目明细' });
    await user.click(lastButton);
    expect(screen.getAllByTestId('ledger-student-detail')).toHaveLength(1);
    const lastDetail = screen.getByTestId('ledger-student-detail');
    expect(lastDetail.closest('tr')).toBe(lastButton.closest('tr')!.nextElementSibling);
    expect(lastDetail.textContent).toContain('第三层 · 学生399 的科目明细');
    expect(firstButton.getAttribute('aria-expanded')).toBe('false');
    expect(lastButton.getAttribute('aria-expanded')).toBe('true');
    // 真实库里有 7 名只有在册快照、没有科目快照的学生：给出明确空态，不渲染假科目表
    expect(within(lastDetail).queryByRole('table')).toBeNull();
    expect(within(lastDetail).getByTestId('ledger-subject-empty').textContent).toContain('在册快照有余额');

    await user.click(within(lastDetail).getByRole('button', { name: '收起科目明细' }));
    expect(screen.queryByTestId('ledger-student-detail')).toBeNull();
    expect(lastButton.getAttribute('aria-expanded')).toBe('false');
  });

  it('真实形态：只有月课消、无余额快照的科目照常展示，筛选隐藏已展开学生时明细一并隐藏', async () => {
    const user = userEvent.setup();
    render(<ManagerLedgerView />);
    const table = await screen.findByRole('table', { name: '学管台账学生明细' });
    await user.click(within(table).getByRole('button', { name: '查看 赵六 的科目明细' }));
    const detail = screen.getByTestId('ledger-student-detail');
    const subjects = within(detail).getByRole('table', { name: '赵六 的科目明细' });
    const subjectRow = tableBodyRows(subjects)[0];
    expect(subjectRow.textContent).toContain('化学');
    expect(subjectRow.textContent).toContain('—');
    expect(subjectRow.textContent).toContain('1.5h');
    expect(within(detail).queryByText(/未分配余额/)).toBeNull();

    await user.selectOptions(screen.getByRole('combobox', { name: '按学生状态筛选' }), '待开课');
    expect(screen.queryByTestId('ledger-student-detail')).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByTestId('ledger-student-detail')).toBeTruthy();
  });
});
