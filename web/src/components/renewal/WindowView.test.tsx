import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import WindowView from './WindowView';
import type { RenewalWindowRow } from '../../lib/renewal';
import { localDaysAgoKey } from '../../lib/localDate';

const { downloadPendingSheetPngMock } = vi.hoisted(() => ({ downloadPendingSheetPngMock: vi.fn() }));
vi.mock('../../lib/exportImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportImage')>();
  return { ...actual, downloadPendingSheetPng: (...args: unknown[]) => downloadPendingSheetPngMock(...args) };
});

function makeRow(overrides: Partial<RenewalWindowRow> = {}): RenewalWindowRow {
  return {
    studentName: '学生A',
    studentId: 'S001',
    grade: '初一',
    school: '一中',
    subject: '数学',
    studentStatus: '在读',
    subjectStatus: '在读',
    manager: '王学管',
    managerNo: 'X001',
    remainingHours: 3,
    stopDate: null,
    ...overrides,
  };
}

function makeRows(): RenewalWindowRow[] {
  return [
    makeRow({ studentName: '学生A', subject: '英语', remainingHours: 1, firstEnrollDate: '2025-03-01' }),
    makeRow({ studentName: '学生A', subject: '数学', remainingHours: 2, firstEnrollDate: '2025-03-01' }),
    makeRow({
      studentName: '学生B',
      studentId: 'S002',
      grade: '初二',
      subject: '数学',
      remainingHours: 8,
      studentStatus: '停课',
      subjectStatus: '停课',
      stopDate: '2026-11-20',
      manager: '李学管',
      managerNo: 'X002',
      firstEnrollDate: null,
    }),
    makeRow({
      studentName: '学生C',
      studentId: 'S003',
      grade: '初三',
      subject: '语文',
      remainingHours: 28,
      firstEnrollDate: '2026-09-01',
    }),
    makeRow({
      studentName: '学生D',
      studentId: 'S004',
      grade: '初二',
      subject: '物理',
      remainingHours: 15,
      firstEnrollDate: '2026-11-15',
    }),
    makeRow({
      studentName: '学生E',
      studentId: 'S005',
      grade: '初一',
      subject: '化学',
      remainingHours: 45,
      firstEnrollDate: '2026-08-20',
    }),
  ];
}

describe('WindowView', () => {
  it('渲染五张 KPI 卡（人数口径 = 在读学生，按该生全部科目合计）', () => {
    render(<WindowView rows={makeRows()} />);
    expect(screen.getByText('在读学生')).toBeInTheDocument();
    // 学生A=3h(≤5)、学生C=28h、学生D=15h、学生E=45h；学生B 停课不计
    expect(screen.getAllByText('4').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('高危 ≤5h')).toBeInTheDocument();
    // 「1」同时出现在高危 KPI 值与页脚「显示 1 / 6 个科次」的文本节点里
    expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(1);
    // 临期 ≤10h：只有 学生A
    expect(screen.getByText('临期 ≤10h')).toBeInTheDocument();
    expect(screen.getByText('剩余总课时')).toBeInTheDocument();
    // 全部 6 个科次剩余合计：1+2+8+28+15+45
    expect(screen.getByText('99h')).toBeInTheDocument();
  });

  it('学管汇总带人均课时：剩余合计 ÷ 学生数', () => {
    render(<WindowView rows={makeRows()} />);
    // 王学管 4 名学生 91h → 22.8h；李学管 1 名学生 8h → 8.0h
    expect(screen.getByRole('columnheader', { name: /人均课时/ })).toBeInTheDocument();
    expect(screen.getByText('22.8h')).toBeInTheDocument();
    expect(screen.getByText('8.0h')).toBeInTheDocument();
  });

  it('明细按剩余课时升序，状态渲染为徽标', () => {
    render(<WindowView rows={makeRows()} />);
    expect(screen.getByText('剩余课时明细')).toBeInTheDocument();
    expect(screen.getByText('1h')).toBeInTheDocument();
    expect(screen.getByText('28h')).toBeInTheDocument();
    expect(screen.getAllByText('在读').length).toBeGreaterThanOrEqual(5);
    expect(screen.getAllByText('停课').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('2026-11-20')).toBeInTheDocument();
  });

  it('近 30 天新签筛选只留新学生，学管汇总同步显示新签人数', async () => {
    const user = userEvent.setup();
    const daysAgo = (days: number) => localDaysAgoKey(days);
    const rows = [
      makeRow({
        studentName: '新学生',
        studentId: 'S900',
        remainingHours: 6,
        firstEnrollDate: daysAgo(5),
        manager: '王学管',
      }),
      makeRow({
        studentName: '旧学生',
        studentId: 'S901',
        remainingHours: 7,
        firstEnrollDate: daysAgo(50),
        manager: '李学管',
        managerNo: 'X002',
      }),
      makeRow({
        studentName: '无日期',
        studentId: 'S902',
        remainingHours: 8,
        firstEnrollDate: null,
        manager: '李学管',
        managerNo: 'X002',
      }),
    ];
    render(<WindowView rows={rows} />);

    expect(screen.getByRole('columnheader', { name: '近30天新签' })).toBeInTheDocument();
    const managerRow = screen.getByRole('button', { name: '只看王学管' }).closest('tr');
    // 王学管这一行：学生 1 / 近30天新签 1 / 科次 1 / 剩余 6h / 人均 6.0h / ≤10h 科次 1
    const cells = Array.from(managerRow?.querySelectorAll('td') ?? []).map((td) => td.textContent);
    expect(cells).toEqual(['王学管', '1', '1', '1', '6h', '6.0h', '1']);

    await user.selectOptions(screen.getByLabelText('按首次报读时间筛选'), '30');
    expect(screen.getByRole('status')).toHaveTextContent('显示 1 / 3 个科次');

    await user.click(screen.getByRole('button', { name: /清空筛选/ }));
    expect(screen.getByRole('status')).toHaveTextContent('显示 3 / 3 个科次');

    // KPI 卡同样能一键只看新签，再点取消
    await user.click(screen.getByRole('button', { name: /近30天新签/ }));
    expect(screen.getByRole('status')).toHaveTextContent('显示 1 / 3 个科次');
    await user.click(screen.getByRole('button', { name: /近30天新签/ }));
    expect(screen.getByRole('status')).toHaveTextContent('显示 3 / 3 个科次');

    // 按学生视角里，只有新学生在名字后面带「新签」徽标
    await user.click(screen.getByRole('button', { name: '按学生' }));
    expect(screen.getAllByText('新签')).toHaveLength(1);
  });

  it('可按首次报读日期排序：新→旧，没有日期的学生垫底', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    const detailRows = () => within(screen.getByTestId('window-detail-table')).getAllByRole('row');
    const names = () =>
      detailRows()
        .slice(1)
        .map((row) => row.querySelector('td')?.textContent);
    expect(screen.getByRole('columnheader', { name: '首次报读' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('排序'), 'enroll-desc');
    expect(names()[0]).toBe('学生D');
    expect(names().slice(0, 4)).toEqual(['学生D', '学生C', '学生E', '学生A']);
    expect(names()[names().length - 1]).toBe('学生B');

    await user.selectOptions(screen.getByLabelText('排序'), 'enroll-asc');
    expect(names()[0]).toBe('学生A');
  });

  it('可按课时反序或按姓名排序，筛选后的顺序也跟着变', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    const detailRows = () => within(screen.getByTestId('window-detail-table')).getAllByRole('row');
    const firstCell = () => detailRows()[1].querySelector('td')?.textContent;
    expect(firstCell()).toContain('学生A');

    await user.selectOptions(screen.getByLabelText('排序'), 'hours-desc');
    expect(firstCell()).toContain('学生E');
    expect(detailRows()[1]).toHaveTextContent('45h');

    await user.click(screen.getByRole('button', { name: '≤20 课时' }));
    expect(firstCell()).toContain('学生D');
    expect(screen.getByText('显示 4 / 6 个科次')).toBeInTheDocument();
  });

  it('表头的 aria-sort 跟着排序下拉走，读屏用户也能听出当前方向', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    // 学管汇总表也有「学生」列，必须限定到明细表里找
    const detail = within(screen.getByTestId('window-detail-table'));
    const hours = detail.getByRole('columnheader', { name: '剩余课时' });
    const student = detail.getByRole('columnheader', { name: '学生' });
    const enroll = detail.getByRole('columnheader', { name: '首次报读' });
    expect(hours).toHaveAttribute('aria-sort', 'ascending');
    expect(student).toHaveAttribute('aria-sort', 'none');

    await user.selectOptions(screen.getByLabelText('排序'), 'hours-desc');
    expect(hours).toHaveAttribute('aria-sort', 'descending');

    await user.selectOptions(screen.getByLabelText('排序'), 'enroll-desc');
    expect(hours).toHaveAttribute('aria-sort', 'none');
    expect(enroll).toHaveAttribute('aria-sort', 'descending');

    await user.selectOptions(screen.getByLabelText('排序'), 'student');
    expect(student).toHaveAttribute('aria-sort', 'ascending');
  });

  it('导出与复制只带当前筛选结果，不导整份', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<WindowView rows={makeRows()} />);

    await user.click(screen.getByRole('button', { name: '≤5 课时' }));
    expect(screen.getByRole('button', { name: /导出 2 行/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /复制清单/ }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0] as string;
    const lines = text.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('学生');
    expect(lines[0]).toContain('剩余课时');
    expect(text).toContain('学生A');
    expect(text).not.toContain('学生E');
    expect(screen.getByRole('button', { name: /已复制/ })).toBeInTheDocument();
  });

  it('导出图片：按剩余课时分档画当前筛选结果，筛选范围进文件名', async () => {
    downloadPendingSheetPngMock.mockReset();
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    await user.click(screen.getByRole('button', { name: '≤10 课时' }));
    await user.click(screen.getByRole('button', { name: '导出窗口图片' }));
    const calls = downloadPendingSheetPngMock.mock.calls;
    const [sheet, filename] = calls[calls.length - 1] as [
      {
        title: string;
        subtitle: string;
        footer: string;
        sections: Array<{ heading: string; rows: string[][]; subheading: string }>;
      },
      string,
    ];
    expect(filename).toBe('续费窗口-筛选后.png');
    expect(sheet.title).toContain('续费窗口');
    // 学生A 两科（1h / 2h）+ 学生B 一科（8h）：科次 3、学生 2
    expect(sheet.subtitle).toContain('3 个科次 / 2 名学生');
    expect(sheet.subtitle).toContain('≤10 课时');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['≤ 5 课时 · 本周就会结课', '5 ~ 10 课时']);
    // 学生A 两科 1h / 2h 都在最紧一档，档内升序
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['学生A', '学生A']);
    expect(sheet.sections[1].rows[0][0]).toBe('学生B');
    expect(sheet.footer).toMatch(/生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });

  it('阈值 chips 按单科剩余课时过滤', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    // 行数：全部 6；≤5 → 1h,2h = 2；≤10 → +8h = 3；≤20 → +15h = 4
    expect(screen.getByText('显示 6 / 6 个科次')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '≤5 课时' }));
    expect(screen.getByText('显示 2 / 6 个科次')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '≤10 课时' }));
    expect(screen.getByText('显示 3 / 6 个科次')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '≤20 课时' }));
    expect(screen.getByText('显示 4 / 6 个科次')).toBeInTheDocument();
  });

  it('按科目 / 学生状态筛选会同时收窄明细与计数', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    await user.selectOptions(screen.getByLabelText('按科目筛选'), '数学');
    expect(screen.getByText('显示 2 / 6 个科次')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('按学生状态筛选'), '停课');
    expect(screen.getByText('显示 1 / 6 个科次')).toBeInTheDocument();
    // 只剩停课的学生B，其他科目行不在了
    expect(screen.queryByText('学生D')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText('显示 6 / 6 个科次')).toBeInTheDocument();
  });

  it('按学管师筛选并把学管列在明细里', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    expect(screen.getAllByText('王学管').length).toBeGreaterThan(0);
    await user.selectOptions(screen.getByLabelText('按学管师筛选'), '李学管');
    expect(screen.getByText('显示 1 / 6 个科次')).toBeInTheDocument();
    expect(screen.queryByText('学生A')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.getByText('显示 6 / 6 个科次')).toBeInTheDocument();
  });

  it('关键字能搜学生 / 学校，搜不到时给出可动作的提示', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);
    const box = screen.getByLabelText('搜索学生 / 学校 / 科目');
    await user.type(box, '学生B');
    expect(screen.getByText('显示 1 / 6 个科次')).toBeInTheDocument();
    expect(screen.getByText('2026-11-20')).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, '不存在的学生');
    expect(screen.getByText('当前筛选条件下没有科次，换个阈值或清空筛选。')).toBeInTheDocument();
  });

  it('空数据时只提示没有读到 BI 科目余额快照，不再提及 Excel 在册科次', () => {
    render(<WindowView rows={[]} source={{ kind: 'none', snapshotDate: null, fetchedAt: null }} />);
    expect(screen.getByText('本批次没有在册科次数据')).toBeInTheDocument();
    expect(screen.getByText(/这个批次没有读到 BI 科目余额快照/)).toBeInTheDocument();
    expect(screen.queryByText(/Excel|在册科次明细/)).toBeNull();
    expect(screen.queryByTestId('window-source')).toBeNull();
  });

  it('BI 余额快照显示快照日；没有可用快照时不显示来源徽标', () => {
    const bi = render(
      <WindowView
        rows={makeRows()}
        source={{ kind: 'bi', snapshotDate: '2026-12-18', fetchedAt: '2026-12-18T10:54:48.050Z' }}
      />,
    );
    expect(screen.getByTestId('window-source')).toHaveTextContent('BI 余额快照 · 2026-12-18');
    expect(screen.getByText(/来自 BI 在册学生与科目余额快照/)).toBeInTheDocument();
    bi.unmount();

    render(<WindowView rows={[]} source={{ kind: 'none', snapshotDate: null, fetchedAt: null }} />);
    expect(screen.queryByTestId('window-source')).toBeNull();
    expect(screen.queryByText('本批次在册科次明细')).toBeNull();
  });

  it('按学管汇总课时，点名字把明细筛到该学管', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);

    // 王学管 5 科次 / 5 学生（A 两科算 1 人），李学管 1 科次
    expect(screen.getByRole('button', { name: '只看王学管' })).toBeInTheDocument();
    expect(screen.getByText('按学管看剩余课时')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '只看李学管' }));
    expect(screen.getByText('显示 1 / 6 个科次')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '只看李学管' }));
    expect(screen.getByText('显示 6 / 6 个科次')).toBeInTheDocument();
  });

  it('点 KPI 卡直接联动阈值 chips，再点一次回到全部', async () => {
    const user = userEvent.setup();
    render(<WindowView rows={makeRows()} />);

    await user.click(screen.getByRole('button', { name: /高危 ≤5h/ }));
    expect(screen.getByText('显示 2 / 6 个科次')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '≤5 课时' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: /高危 ≤5h/ }));
    expect(screen.getByText('显示 6 / 6 个科次')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('可切到按学生合并：多科并一行、课时合计、导出复制跟视角走', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<WindowView rows={makeRows()} />);

    // 科次视角下学生A出现两次
    expect(screen.getAllByText('学生A')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: '按学生' }));

    expect(screen.getAllByText('学生A')).toHaveLength(1);
    expect(screen.getByText('英语、数学')).toBeInTheDocument();
    expect(screen.getByText('3h')).toBeInTheDocument();
    expect(screen.getByText('显示 5 名学生 / 共 6 个科次')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /导出 5 人/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /复制清单/ }));
    const lines = (writeText.mock.calls[0][0] as string).split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain('科目数');
    expect(lines[0]).toContain('剩余课时合计');

    // 切回科次视角，页脚与按钮文案回到科次口径
    await user.click(screen.getByRole('button', { name: '按科次' }));
    expect(screen.getByText('显示 6 / 6 个科次')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /导出 6 行/ })).toBeInTheDocument();
  });

  it('大表分页：切每页条数后只渲染当前页，翻页能到最后一条，导出仍是全量', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 60 }, (_, i) =>
      makeRow({
        studentName: '学生' + String(i).padStart(2, '0'),
        studentId: 'S' + String(i).padStart(3, '0'),
        remainingHours: i,
      }),
    );
    render(<WindowView rows={many} />);

    // 默认每页 100 条，60 条一页装得下，不显示页码
    expect(screen.getByText('显示 60 / 60 个科次')).toBeInTheDocument();
    expect(screen.queryByText(/第 1 \/ 1 页/)).toBeNull();

    await user.selectOptions(screen.getByLabelText('窗口明细每页条数'), '50');
    expect(screen.getByText(/第 1 \/ 2 页/)).toBeInTheDocument();
    const table = screen.getByTestId('window-detail-table');
    // 表头 1 行 + 当前页 50 行
    expect(within(table).getAllByRole('row')).toHaveLength(51);

    await user.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByText(/第 2 \/ 2 页/)).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(screen.getByText('学生59')).toBeInTheDocument();

    // 导出始终是全量，不是当前页
    expect(screen.getByRole('button', { name: /导出 60 行/ })).toBeInTheDocument();
  });

  it('剩余课时明细同时显示学生总课时与未分配合同，按学生合并时不重复相加', async () => {
    const user = userEvent.setup();
    const rows = [
      makeRow({
        studentName: '学生A',
        studentId: 'S900',
        subject: '数学',
        remainingHours: 12,
        studentRemainingHours: 30,
        studentRemainingSource: 'register',
        unallocatedHours: 10,
        pendingContractHours: 8,
        hasUnallocatedContract: true,
      }),
      makeRow({
        studentName: '学生A',
        studentId: 'S900',
        subject: '英语',
        remainingHours: 8,
        studentRemainingHours: 30,
        studentRemainingSource: 'register',
        unallocatedHours: 10,
        pendingContractHours: 8,
        hasUnallocatedContract: true,
      }),
      makeRow({
        studentName: '学生B',
        studentId: 'S901',
        subject: '语文',
        remainingHours: 4,
        studentRemainingHours: 4,
        studentRemainingSource: 'subject-sum',
        unallocatedHours: null,
        pendingContractHours: 0,
        hasUnallocatedContract: false,
      }),
    ];
    render(<WindowView rows={rows} />);

    const table = within(screen.getByTestId('window-detail-table'));
    expect(table.getByRole('columnheader', { name: '学生总课时' })).toBeInTheDocument();
    expect(table.getByRole('columnheader', { name: '其中未分配' })).toBeInTheDocument();
    // 默认按单科剩余课时升序：学生B 4h 在前，学生A 两科（8h / 12h）在后
    expect(table.getAllByTestId('window-student-total').map((el) => el.textContent)).toEqual(['4h', '30h', '30h']);
    expect(table.getAllByTestId('window-unallocated').map((el) => el.textContent)).toEqual(['—', '10h', '10h']);
    expect(table.getAllByTestId('window-unallocated')[1]).toHaveAttribute('title', '其中待开课合同 8h');

    await user.click(screen.getByRole('button', { name: '按学生' }));
    expect(table.getByRole('columnheader', { name: '剩余课时合计' })).toBeInTheDocument();
    expect(table.getAllByTestId('window-student-total').map((el) => el.textContent)).toEqual(['4h', '30h']);
    // 两个科次共享同一个学生总课时，未分配不能 10 + 10
    expect(table.getAllByTestId('window-unallocated').map((el) => el.textContent)).toEqual(['—', '10h']);
  });
});
