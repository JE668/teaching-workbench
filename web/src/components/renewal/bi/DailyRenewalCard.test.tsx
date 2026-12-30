import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DailyRenewalCard from './DailyRenewalCard';
import type { RateStudentRow } from '../../../lib/renewal';
import type { PendingSheet } from '../../../lib/pendingSheet';

const { downloadCsvMock, downloadPngMock } = vi.hoisted(() => ({ downloadCsvMock: vi.fn(), downloadPngMock: vi.fn() }));
vi.mock('../../../lib/exportCsv', () => ({ downloadCsv: (...args: unknown[]) => downloadCsvMock(...args) }));
vi.mock('../../../lib/exportImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/exportImage')>();
  return { ...actual, downloadPendingSheetPng: (...args: unknown[]) => downloadPngMock(...args) };
});

type ExportedRow = {
  manager: string;
  date: string;
  weekday: string;
  base: number;
  daily: number;
  cumulative: number;
  rate: number | null;
  monthRenewed: number;
  monthRate: number | null;
};
function lastExport(): { filename: string; headers: string[]; rows: ExportedRow[] } {
  const call = downloadCsvMock.mock.calls[downloadCsvMock.mock.calls.length - 1];
  const columns = call[1] as { label: string; value: (row: ExportedRow) => string | number }[];
  const rows = call[2] as ExportedRow[];
  return { filename: call[0] as string, headers: columns.map((column) => column.label), rows };
}

type RosterRow = {
  manager: string;
  studentName: string;
  studentId: string;
  grade: string;
  renewTime: string;
  date: string;
  weekday: string;
  note: string;
};
function lastRoster(): { filename: string; headers: string[]; rows: RosterRow[] } {
  const call = downloadCsvMock.mock.calls[downloadCsvMock.mock.calls.length - 1];
  const columns = call[1] as { label: string; value: (row: RosterRow) => string | number }[];
  const rows = call[2] as RosterRow[];
  return { filename: call[0] as string, headers: columns.map((column) => column.label), rows };
}

function student(partial: Partial<RateStudentRow> & { studentName: string }): RateStudentRow {
  return {
    studentId: partial.studentName,
    managerName: '郑淼林',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 1,
    classLast2: 1,
    renewed: false,
    renewTime: null,
    sourceRow: 1,
    ...partial,
  };
}

const STUDENTS: RateStudentRow[] = [
  student({ studentName: '甲', renewed: true, renewTime: '2026-12-01 09:00:00', sourceRow: 1 }),
  student({ studentName: '乙', renewed: true, renewTime: '2026-12-03 18:00:00', sourceRow: 2 }),
  student({ studentName: '丙', sourceRow: 3 }),
  student({ studentName: '丁', managerName: '林碧桃', renewed: true, renewTime: '2026-12-01 10:00:00', sourceRow: 4 }),
  student({ studentName: '戊', managerName: '林碧桃', sourceRow: 5 }),
  student({ studentName: '己', renewed: true, renewTime: null, sourceRow: 6 }),
  student({ studentName: '庚', renewed: true, renewTime: '2026-11-30 23:00:00', sourceRow: 7 }),
];
const TODAY = new Date(2026, 11, 5, 12, 0, 0);

describe('DailyRenewalCard', () => {
  beforeEach(() => {
    downloadCsvMock.mockReset();
    downloadPngMock.mockReset();
  });

  it('画出当月每天 × 学管，整月列含没日期的已续，点格子下钻当日续费学生', async () => {
    const onDrill = vi.fn();
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} onDrill={onDrill} />);
    const table = screen.getByTestId('daily-renewal-matrix');
    // 学管 + 12/01~12/05 五天 + 整月
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    expect(screen.getByText('当月逐日续生 · 学管 × 日')).toBeTruthy();
    expect(screen.getByText('5 / 7')).toBeTruthy();
    expect(screen.getByRole('button', { name: '郑淼林 2026-12-01 续费 1 人' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '全员 2026-12-01 续费 2 人' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '郑淼林 2026-12-01 续费 1 人' }));
    expect(onDrill).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'students',
        title: '郑淼林 · 2026-12-01 续费学生',
        rows: [expect.objectContaining({ studentName: '甲' })],
      }),
    );
    const cellSubtitle = onDrill.mock.calls[0][0].subtitle as string;
    expect(cellSubtitle).toContain('当日续费 1 人');
    expect(cellSubtitle).toContain('截至当日累计 1/5');
    await user.click(screen.getByRole('button', { name: '查看 郑淼林 当月已续学生' }));
    expect(onDrill).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: '郑淼林 · 当月已续学生',
        rows: expect.arrayContaining([expect.objectContaining({ studentName: '庚' })]),
      }),
    );
    expect(onDrill.mock.calls[onDrill.mock.calls.length - 1][0].rows).toHaveLength(4);
  });

  it('隐藏无续费的日期只留有人续费的那几天；没日期的已续可以单独点开', async () => {
    const onDrill = vi.fn();
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} onDrill={onDrill} />);
    await user.click(screen.getByRole('button', { name: '隐藏无续费的日期' }));
    const table = screen.getByTestId('daily-renewal-matrix');
    // 学管 + 12/01、12/03 两天 + 整月
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4);
    expect(screen.getByRole('button', { name: '显示全部日期' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '没有续费时间 1 人' }));
    expect(onDrill).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '已续但没有续费时间的学生',
        rows: [expect.objectContaining({ studentName: '己' })],
      }),
    );
    await user.click(screen.getByRole('button', { name: '不在本月 1 人' }));
    expect(onDrill).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: '续费时间不在本月的学生',
        rows: [expect.objectContaining({ studentName: '庚' })],
      }),
    );
  });

  it('没有统计月份的批次给出说明而不是画空矩阵', () => {
    render(<DailyRenewalCard students={STUDENTS} month={null} today={TODAY} />);
    expect(screen.getByText(/没有统计月份/)).toBeTruthy();
    expect(screen.queryByTestId('daily-renewal-matrix')).toBeNull();
  });

  it('跟随学管筛选：基数、KPI、矩阵与下钻名单都只看这一位，合计行不再叫「全员」', async () => {
    const onDrill = vi.fn();
    const onClear = vi.fn();
    const user = userEvent.setup();
    render(
      <DailyRenewalCard
        students={STUDENTS}
        month="2026-12"
        today={TODAY}
        managerFilter="郑淼林"
        onClearManagerFilter={onClear}
        onDrill={onDrill}
      />,
    );
    const table = screen.getByTestId('daily-renewal-matrix');
    // 表头 + 郑淼林一行 + 合计行
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).queryByText('林碧桃')).toBeNull();
    expect(screen.getByTestId('daily-renewal-scope').textContent).toContain('当前名册基数 5 人');
    expect(screen.getByText('4 / 5')).toBeTruthy();
    // 11-30 的庚是郑淼林的，仍进整月；合计行不叫「全员」，也不会和学管行的按钮同名
    expect(screen.getByRole('button', { name: '合计 2026-12-01 续费 1 人' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '合计 2026-12-03 续费 1 人' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '合计 2026-12-01 续费 1 人' }));
    expect(onDrill).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'students',
        rows: [expect.objectContaining({ studentName: '甲' })],
      }),
    );
    await user.click(screen.getByRole('button', { name: '郑淼林 整月已续 4 人' }));
    expect(onDrill.mock.calls[onDrill.mock.calls.length - 1][0].rows).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: '看全部学管' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('筛选的学管在名册里没有学生时不画空表，给说明和返回全部入口', async () => {
    const onClear = vi.fn();
    const user = userEvent.setup();
    render(
      <DailyRenewalCard
        students={STUDENTS}
        month="2026-12"
        today={TODAY}
        managerFilter="查无此人"
        onClearManagerFilter={onClear}
      />,
    );
    expect(screen.getByText(/在当前续生名册里没有学生/)).toBeTruthy();
    expect(screen.queryByTestId('daily-renewal-matrix')).toBeNull();
    // 没有矩阵可看时导出按钮不存在，不会导出空文件
    expect(screen.queryByRole('button', { name: /导出当前口径/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /导出已续名单/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: '看全部学管' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('导出当前口径：默认全员整月，每位学管每天一行，文件名带月份', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} />);
    await user.click(screen.getByRole('button', { name: /导出当前口径 CSV/ }));
    expect(downloadCsvMock).toHaveBeenCalledTimes(1);
    const { filename, headers, rows } = lastExport();
    expect(filename).toBe('当月逐日续生-2026-12');
    expect(headers).toEqual([
      '学管',
      '日期',
      '星期',
      '名册基数',
      '当日续费人数',
      '截至当日累计续费人数',
      '截至当日累计续生率(%)',
      '整月已续',
      '整月续生率(%)',
    ]);
    // 2 位学管 × 5 天；合计行不进 CSV（否则各行相加会翻倍）
    expect(rows).toHaveLength(10);
    expect(rows.some((row) => row.manager === '合计' || row.manager === '全员')).toBe(false);
    expect(rows[0]).toEqual({
      manager: '郑淼林',
      date: '2026-12-01',
      weekday: '周二',
      base: 5,
      daily: 1,
      cumulative: 1,
      rate: 20,
      monthRenewed: 4,
      monthRate: 80,
    });
    // 比例列给的是 0-100 的数值（不是「20.00%」文本），Excel 里能直接算
    const columns = downloadCsvMock.mock.calls[0][1] as { label: string; value: (row: ExportedRow) => unknown }[];
    expect(columns[6].value(rows[0])).toBe(20);
    expect(columns[8].value(rows[0])).toBe(80);
    // 整月已续含没日期的己与跨月的庚（4 人），但 12-05 的日累计只有 2 人
    const zhengLast = rows.filter((row) => row.manager === '郑淼林')[4];
    expect(zhengLast).toMatchObject({ date: '2026-12-05', daily: 0, cumulative: 2, rate: 40, monthRenewed: 4 });
  });

  it('导出跟随筛选与隐藏日期：选了学管只导这位，开了隐藏只导有续费的那几天', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" />);
    await user.click(screen.getByRole('button', { name: '隐藏无续费的日期' }));
    await user.click(screen.getByRole('button', { name: /导出当前口径 CSV/ }));
    const { filename, rows } = lastExport();
    expect(filename).toBe('当月逐日续生-2026-12-郑淼林');
    expect(rows.map((row) => row.date)).toEqual(['2026-12-01', '2026-12-03']);
    expect(rows.every((row) => row.manager === '郑淼林')).toBe(true);
    // 12-03 累计仍是 2 人（含被隐藏的 12-01 的 1 人），不会从 0 重数；整月 4 人含没日期和跨月的
    expect(rows[1]).toMatchObject({ daily: 1, cumulative: 2, rate: 40, monthRenewed: 4, monthRate: 80 });
    // 关掉隐藏再导出，回到整月 5 天
    await user.click(screen.getByRole('button', { name: '显示全部日期' }));
    await user.click(screen.getByRole('button', { name: /导出当前口径 CSV/ }));
    expect(lastExport().rows).toHaveLength(5);
  });

  it('导出已续名单：整月已续学生一人一行，含没日期/不在本月的，备注写明原因', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} />);
    await user.click(screen.getByRole('button', { name: /导出已续名单 CSV/ }));
    expect(downloadCsvMock).toHaveBeenCalledTimes(1);
    const { filename, headers, rows } = lastRoster();
    expect(filename).toBe('当月已续名单-2026-12');
    expect(headers).toEqual(['学管', '学生姓名', '学生ID', '年级', '续费时间', '续费日期', '星期', '备注']);
    // 已续 5 人（郑淼林 4 + 林碧桃 1）；没续费的丙、戊不在名单里
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.studentName)).not.toContain('丙');
    expect(rows[0]).toEqual({
      manager: '郑淼林',
      studentName: '甲',
      studentId: '甲',
      grade: '初二',
      renewTime: '2026-12-01 09:00:00',
      date: '2026-12-01',
      weekday: '周二',
      note: '',
    });
    expect(rows.find((row) => row.studentName === '己')).toMatchObject({
      renewTime: '',
      date: '',
      weekday: '',
      note: '没有续费时间',
    });
    // 跨月续费的原文保留，但不冒充本月某一天
    expect(rows.find((row) => row.studentName === '庚')).toMatchObject({
      renewTime: '2026-11-30 23:00:00',
      date: '',
      weekday: '',
      note: '不在本月',
    });
    expect(rows[4]).toMatchObject({
      manager: '林碧桃',
      studentName: '丁',
      date: '2026-12-01',
      weekday: '周二',
      note: '',
    });
  });

  it('导出已续名单跟随学管筛选，不受隐藏无续费日期影响', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" />);
    await user.click(screen.getByRole('button', { name: '隐藏无续费的日期' }));
    await user.click(screen.getByRole('button', { name: /导出已续名单 CSV/ }));
    const { filename, rows } = lastRoster();
    expect(filename).toBe('当月已续名单-2026-12-郑淼林');
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.manager === '郑淼林')).toBe(true);
    // 矩阵隐藏了没人续费的日期，但名单仍是整月已续，没日期的己和跨月的庚都在、备注标明
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ studentName: '己', note: '没有续费时间' }),
        expect.objectContaining({ studentName: '庚', note: '不在本月' }),
      ]),
    );
  });

  it('导出已续名单图片：按学管分块、整月口径不受隐藏日期影响，文件名带学管', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" />);
    await user.click(screen.getByRole('button', { name: '隐藏无续费的日期' }));
    await user.click(screen.getByRole('button', { name: /导出已续名单图片/ }));
    expect(downloadPngMock).toHaveBeenCalledTimes(1);
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('当月已续名单-2026-12-郑淼林.png');
    expect(sheet.title).toBe('当月已续名单 · 2026-12 · 郑淼林');
    expect(sheet.subtitle).toContain('4 人 / 1 位学管');
    expect(sheet.subtitle).toContain('只看学管：郑淼林');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['郑淼林']);
    const cells = sheet.sections[0].rows;
    // 整月已续：12-01 甲、12-03 乙在前；没日期的己、跨月的庚垫底并写明原因；未续费的丙不进名单
    expect(cells.slice(0, 2).map((cell) => cell[0])).toEqual(['甲', '乙']);
    expect(cells.map((cell) => cell[0])).not.toContain('丙');
    expect(cells.find((cell) => cell[0] === '己')?.[6]).toBe('没有续费时间');
    expect(cells.find((cell) => cell[0] === '庚')?.[6]).toBe('不在本月');
    // 没有数字列，备注列加粗强调
    expect(sheet.numericColumns).toEqual([]);
    expect(sheet.emphasisColumn).toBe(6);
    expect(sheet.sections[0].headers).toEqual(['学生', '学生ID', '年级', '续费状态', '续费时间', '归属日', '备注']);
  });

  it('全员图片：按矩阵学管顺序分块，两位学管都在，文件名只带月份', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} />);
    await user.click(screen.getByRole('button', { name: /导出已续名单图片/ }));
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('当月已续名单-2026-12.png');
    expect(sheet.subtitle).toContain('5 人 / 2 位学管');
    expect(sheet.subtitle).toContain('全员 · 整月已续');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['郑淼林', '林碧桃']);
    expect(sheet.sections[0].subheading).toContain('4 人');
    expect(sheet.sections[0].subheading).toContain('有备注 2');
    expect(sheet.sections[1].rows.map((cell) => cell[0])).toEqual(['丁']);
  });

  it('当前名册一个已续的都没有时，导出已续名单的 CSV 与图片按钮都置灰', () => {
    render(
      <DailyRenewalCard students={[student({ studentName: '丙', sourceRow: 3 })]} month="2026-12" today={TODAY} />,
    );
    expect((screen.getByRole('button', { name: /导出已续名单 CSV/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /导出已续名单图片/ }) as HTMLButtonElement).disabled).toBe(true);
    // 口径 CSV 仍可导出（每天都是 0），别把导出按钮一起禁掉
    expect((screen.getByRole('button', { name: /导出当前口径 CSV/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('按日期导出图片：跟随学管筛选、不受隐藏日期影响，按归属日升序成块，没日期的进「未归日」', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" />);
    await user.click(screen.getByRole('button', { name: '隐藏无续费的日期' }));
    await user.click(screen.getByRole('button', { name: /按日期导出图片/ }));
    expect(downloadPngMock).toHaveBeenCalledTimes(1);
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('当月已续名单-按日期-2026-12-郑淼林.png');
    expect(sheet.title).toBe('当月已续名单（按日期） · 2026-12 · 郑淼林');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['2026-12-01 周二', '2026-12-03 周四', '未归日']);
    expect(sheet.sections[0].rows.map((cell) => cell[0])).toEqual(['甲']);
    expect(sheet.sections[1].rows.map((cell) => cell[0])).toEqual(['乙']);
    // 没续费时间的己、跨月的庚都在「未归日」里并写明原因
    const undatedNames = sheet.sections[2].rows.map((cell) => cell[0]);
    expect(undatedNames).toHaveLength(2);
    expect(undatedNames).toEqual(expect.arrayContaining(['己', '庚']));
    expect(sheet.sections[2].subheading).toContain('2 人');
    expect(sheet.sections[2].subheading).toContain('没有续费时间 1');
    expect(sheet.sections[2].subheading).toContain('不在本月 1');
    expect(sheet.sections[2].rows.find((cell) => cell[0] === '庚')?.[6]).toBe('不在本月');
    expect(sheet.footer).toContain('有归属日的按日期升序成块');
  });

  it('按日期导出图片在全员口径下文件名只带月份；没有已续学生时置灰', () => {
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} />);
    const button = screen.getByRole('button', { name: /按日期导出图片/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    expect((downloadPngMock.mock.calls[0] as [PendingSheet, string])[1]).toBe('当月已续名单-按日期-2026-12.png');
  });

  it('未续费催办图片：当前名册里续生为否的学生按学管分块，跟随学管筛选与文件名', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" />);
    await user.click(screen.getByRole('button', { name: /未续费催办图片/ }));
    expect(downloadPngMock).toHaveBeenCalledTimes(1);
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('未续费催办清单-2026-12-郑淼林.png');
    expect(sheet.title).toBe('未续费催办清单 · 2026-12 · 郑淼林');
    expect(sheet.subtitle).toContain('1 人 / 1 位学管');
    expect(sheet.subtitle).toContain('只看学管：郑淼林');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['郑淼林']);
    expect(sheet.sections[0].rows.map((cell) => cell[0])).toEqual(['丙']);
    expect(sheet.sections[0].headers).toEqual(['学生', '学生ID', '年级', '课消产品', '上1月课消', '在读天数']);
    expect(sheet.numericColumns).toEqual([4, 5]);
    expect(sheet.emphasisColumn).toBe(4);
  });

  it('未续费催办图片全员口径包含多位学管，文件名只带月份；全员已续时按钮置灰', async () => {
    const user = userEvent.setup();
    const view = render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} />);
    await user.click(screen.getByRole('button', { name: /未续费催办图片/ }));
    const [sheet, filename] = downloadPngMock.mock.calls[0] as [PendingSheet, string];
    expect(filename).toBe('未续费催办清单-2026-12.png');
    expect(sheet.subtitle).toContain('2 人 / 2 位学管');
    expect(sheet.title).toBe('未续费催办清单 · 2026-12');
    expect(sheet.sections.flatMap((section) => section.rows.map((cell) => cell[0]))).toEqual(['丙', '戊']);
    view.unmount();
    const allRenewed = STUDENTS.map((student) => ({ ...student, renewed: true }));
    render(<DailyRenewalCard students={allRenewed} month="2026-12" today={TODAY} />);
    expect((screen.getByRole('button', { name: /未续费催办图片/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('累计趋势图跟随学管筛选：实线是截至当日累计续费人数，虚线是对应累计续生率', () => {
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" />);
    const svg = screen.getByRole('img', { name: '累计续生趋势' });
    const titles = Array.from(svg.querySelectorAll('circle')).map(
      (circle) => circle.querySelector('title')?.textContent,
    );
    // 郑淼林 5 天：12-01 续 1 人、12-03 续 1 人，累计 1,1,2,2,2，对应 20%/40%
    expect(titles).toEqual([
      '累计续费人数 · 01 · 1 人',
      '累计续费人数 · 02 · 1 人',
      '累计续费人数 · 03 · 2 人',
      '累计续费人数 · 04 · 2 人',
      '累计续费人数 · 05 · 2 人',
      '累计续生率 · 01 · 20.0%',
      '累计续生率 · 02 · 20.0%',
      '累计续生率 · 03 · 40.0%',
      '累计续生率 · 04 · 40.0%',
      '累计续生率 · 05 · 40.0%',
    ]);
    expect(svg.parentElement?.textContent).toContain('累计续费人数');
    expect(svg.parentElement?.textContent).toContain('累计续生率');
    // 图例是最后一个点（当天累计）而不是各点求和
    expect(svg.parentElement?.textContent).toContain('2 人');
    expect(screen.getByTestId('rate-overlay')).toBeTruthy();
  });

  it('累计趋势图随隐藏无续费日期变稀，但累计人数与比例不重算', async () => {
    const user = userEvent.setup();
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} managerFilter="郑淼林" />);
    await user.click(screen.getByRole('button', { name: '隐藏无续费的日期' }));
    const svg = screen.getByRole('img', { name: '累计续生趋势' });
    const titles = Array.from(svg.querySelectorAll('circle')).map(
      (circle) => circle.querySelector('title')?.textContent,
    );
    expect(titles).toEqual([
      '累计续费人数 · 01 · 1 人',
      '累计续费人数 · 03 · 2 人',
      '累计续生率 · 01 · 20.0%',
      '累计续生率 · 03 · 40.0%',
    ]);
    expect(screen.getByTestId('daily-renewal-trend').textContent).toContain('只画屏幕上保留的日期');
  });

  it('全员累计趋势：每人学管筛选都看全员累计，12-01 到 12-05 依次为 2,2,3,3,3 人', () => {
    render(<DailyRenewalCard students={STUDENTS} month="2026-12" today={TODAY} />);
    const svg = screen.getByRole('img', { name: '累计续生趋势' });
    const titles = Array.from(svg.querySelectorAll('circle')).map(
      (circle) => circle.querySelector('title')?.textContent,
    );
    expect(titles.slice(0, 5)).toEqual([
      '累计续费人数 · 01 · 2 人',
      '累计续费人数 · 02 · 2 人',
      '累计续费人数 · 03 · 3 人',
      '累计续费人数 · 04 · 3 人',
      '累计续费人数 · 05 · 3 人',
    ]);
    // 全员基数是 7 人；没有续费时间、不在本月的已续不算进任何一天
    expect(titles.slice(5)).toEqual([
      '累计续生率 · 01 · 28.6%',
      '累计续生率 · 02 · 28.6%',
      '累计续生率 · 03 · 42.9%',
      '累计续生率 · 04 · 42.9%',
      '累计续生率 · 05 · 42.9%',
    ]);
  });
});
