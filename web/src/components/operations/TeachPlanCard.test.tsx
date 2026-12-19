import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TeachPlanCard from './TeachPlanCard';
import { downloadCsv } from '../../lib/exportCsv';
import type { OpsTeachLive } from '../../lib/operations';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});

const row = (subjectId: string, subjectName: string, actualHours: number, planHours: number, summary = false) => ({ subjectId, subjectName, summary, actualHours, planHours });
const TEACHING: OpsTeachLive = {
  fetchedAt: '2026-12-19T01:02:30.000Z',
  latestMonth: '2026-12',
  months: [
    { month: '2025-12', summary: row('ALL_ID', '汇总', 200, 400, true), subjects: [row('DAT_MATH', '数学', 150, 250), row('DAT_EN', '英语', 50, 150)] },
    { month: '2026-11', summary: row('ALL_ID', '汇总', 300, 250, true), subjects: [row('DAT_MATH', '数学', 200, 200), row('DAT_EN', '英语', 100, 50)] },
    { month: '2026-12', summary: row('ALL_ID', '汇总', 285, 300, true), subjects: [row('DAT_MATH', '数学', 200, 200), row('DAT_EN', '英语', 75, 100), row('DAT_OLD', '历史', 0, 0)] },
  ],
};

describe('TeachPlanCard', () => {
  beforeEach(() => { vi.mocked(downloadCsv).mockClear(); });

  it('按批次月展示实际÷计划，与去年同月比较实际和执行率', () => {
    render(<TeachPlanCard teaching={TEACHING} preferredMonth="2026-12" baseName="学习中心" />);
    expect(screen.getByRole('heading', { name: '分科课时执行与同比' })).toBeTruthy();
    expect(screen.getByText(/BI 经营总览教学月报 · 实际课时/)).toBeTruthy();
    expect(screen.getByText(/源表与口径不同，不对减/)).toBeTruthy();
    expect(screen.getByText(/最新快照月可能未完成结算/)).toBeTruthy();
    expect(screen.getByText(/快照于 2026-12-19 01:02/)).toBeTruthy();
    expect(screen.getByLabelText('分科执行月份')).toHaveValue('2026-12');
    const table = screen.getByRole('table', { name: '分科计划执行明细' });
    const math = within(table).getByText('数学').closest('tr')!;
    expect(within(math).getAllByText('200 h').length).toBe(2);
    expect(within(math).getByText('100.0%')).toBeTruthy();
    expect(within(math).getByText('150 h')).toBeTruthy();
    expect(within(math).getByText('60.0%')).toBeTruthy();
    expect(within(math).getByText('+33.3%')).toBeTruthy();
    const english = within(table).getByText('英语').closest('tr')!;
    expect(within(english).getByText('75.0%')).toBeTruthy();
    expect(within(english).getByText('33.3%')).toBeTruthy();
    expect(within(english).getByText('+50.0%')).toBeTruthy();
    // 实际和计划都为 0 的科目不进明细
    expect(within(table).queryByText('历史')).toBeNull();
    const total = within(table).getByText('汇总（源表）').closest('tr')!;
    expect(within(total).getByText('95.0%')).toBeTruthy();
    expect(within(total).getByText('50.0%')).toBeTruthy();
    expect(within(total).getByText('+42.5%')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: '分科实际计划进度' })).toHaveAttribute('aria-valuenow', '95');
  });

  it('切换月份后重新计算同比；去年没有基期时不补 0', async () => {
    const user = userEvent.setup();
    render(<TeachPlanCard teaching={TEACHING} preferredMonth="2026-12" baseName="学习中心" />);
    await user.selectOptions(screen.getByLabelText('分科执行月份'), '2026-11');
    const table = screen.getByRole('table', { name: '分科计划执行明细' });
    expect(screen.queryByText(/最新快照月可能未完成结算/)).toBeNull();
    expect(screen.getByText(/库里暂无 2025-11 同月分科快照/)).toBeTruthy();
    const math = within(table).getByText('数学').closest('tr')!;
    expect(within(math).getByText('100.0%')).toBeTruthy();
    expect(within(math).getAllByText('—').length).toBe(3);
    const total = within(table).getByText('汇总（源表）').closest('tr')!;
    expect(within(total).getByText('120.0%')).toBeTruthy();
  });

  it('计划为 0 不算执行率，去年实际为 0 不算同比', () => {
    const edge: OpsTeachLive = {
      latestMonth: '2026-12', fetchedAt: null,
      months: [
        { month: '2025-12', summary: row('ALL_ID', '汇总', 0, 50, true), subjects: [row('DAT_MATH', '数学', 0, 10)] },
        { month: '2026-12', summary: row('ALL_ID', '汇总', 5, 0, true), subjects: [row('DAT_MATH', '数学', 5, 0)] },
      ],
    };
    render(<TeachPlanCard teaching={edge} preferredMonth="2026-12" baseName="学习中心" />);
    const math = within(screen.getByRole('table')).getByText('数学').closest('tr')!;
    // 执行率与同比空着；去年实际 0 h、去年执行率 0.0% 是真实有值，不是缺数
    expect(within(math).getAllByText('—').length).toBe(2);
    expect(within(math).getAllByText('0 h').length).toBe(2);
    expect(within(math).getByText('0.0%')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: '分科实际计划进度' })).toHaveAttribute('aria-valuenow', '0');
  });

  it('导出当前月明细含源表汇总，不重复加总分科行；空快照保留标题', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<TeachPlanCard teaching={TEACHING} preferredMonth="2026-12" baseName="学习中心" />);
    await user.click(screen.getByRole('button', { name: '导出分科执行' }));
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [filename, columns, exported] = vi.mocked(downloadCsv).mock.calls[0];
    expect(filename).toBe('学习中心-分科计划执行-2026-12');
    expect(columns.map(column => column.label)).toEqual(['科目', '实际课时', '计划课时', '实际÷计划', '去年同月实际课时', '去年同月实际÷计划', '实际同比']);
    expect((exported as Array<{ subjectName: string }>).map(entry => entry.subjectName)).toEqual(['汇总（源表）', '数学', '英语']);
    expect(columns.map(column => column.value(exported[1]))).toEqual(['数学', 200, 200, '100.0%', 150, '60.0%', '+33.3%']);
    unmount();
    render(<TeachPlanCard teaching={{ months: [], latestMonth: null, fetchedAt: null }} preferredMonth="2026-12" baseName="学习中心" />);
    expect(screen.getByRole('heading', { name: '分科课时执行与同比' })).toBeTruthy();
    expect(screen.getByText(/所选年暂无分科教学月报快照/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
