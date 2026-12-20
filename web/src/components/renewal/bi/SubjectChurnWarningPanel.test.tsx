import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubjectChurnWarnings } from '../../../lib/churnWarning';
import { SubjectChurnWarningPanel } from './SubjectChurnWarningPanel';

const get = vi.fn();
vi.mock('../../../api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

const BOARD: SubjectChurnWarnings = {
  reportId: 210,
  asOf: '2026-12-20',
  stopDays: 7,
  thisWeek: { weekStart: '2026-12-14', weekEnd: '2026-12-20' },
  nextWeek: { weekStart: '2026-12-21', weekEnd: '2026-12-27' },
  coverage: {
    balanceSnapshotAt: '2026-12-18',
    planRows: 954,
    planWeekStarts: ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'],
    planWeekEnd: '2026-12-27',
  },
  stop: [
    {
      key: 'S1|数学', studentId: 'S1', studentName: '张三', grade: '高一', manager: '张老师', managerNo: 'T1',
      subject: '数学', status: '在读', statuses: ['在读'], productType: '1对1', productTypes: ['1对1'],
      remainingHours: 10, lastSettledDate: '2026-12-12', daysSinceSettled: 8,
      lastBalanceChangeDate: '20261101', snapshotAt: '2026-12-18',
    },
    {
      key: 'S3|语文', studentId: 'S3', studentName: '王五', grade: '高二', manager: '张老师', managerNo: 'T1',
      subject: '语文', status: '在读', statuses: ['在读'], productType: '1对1', productTypes: ['1对1'],
      remainingHours: 9, lastSettledDate: '2026-11-20', daysSinceSettled: 30,
      lastBalanceChangeDate: '20261101', snapshotAt: '2026-12-18',
    },
    {
      key: 'S6|历史', studentId: 'S6', studentName: '孙八', grade: '高三', manager: '陈老师', managerNo: 'T3',
      subject: '历史', status: '在读 / 停课', statuses: ['在读', '停课'], productType: null, productTypes: ['1对1', '1对多'],
      remainingHours: 3, lastSettledDate: '2026-11-30', daysSinceSettled: 20,
      lastBalanceChangeDate: '20261101', snapshotAt: '2026-12-18',
    },
  ],
  finish: [
    {
      key: 'S2|语文,数学|this', studentId: 'S2', studentName: '李四', grade: '高一', manager: '李老师',
      subject: '语文,数学', teacher: null, productType: '汇总', planHours: 4, courseNum: 2, status: '结课',
      finishWeek: 'this', weekStart: '2026-12-14', weekEnd: '2026-12-20',
    },
    {
      key: 'S8|数学|this', studentId: 'S8', studentName: '孙八', grade: '高一', manager: '张老师',
      subject: '数学', teacher: '李老师 / 张老师', productType: '1对1 / 1对多', planHours: 3, courseNum: 2, status: '结课',
      finishWeek: 'this', weekStart: '2026-12-14', weekEnd: '2026-12-20',
    },
    {
      key: 'S2|英语|next', studentId: 'S2', studentName: '李四', grade: '高一', manager: '李老师',
      subject: '英语', teacher: '王老师', productType: '1对1', planHours: 2, courseNum: 1, status: '结课',
      finishWeek: 'next', weekStart: '2026-12-21', weekEnd: '2026-12-27',
    },
  ],
  stats: { stopPairs: 3, finishPairs: 3, stopHours: 22, finishHours: 9, missingSettlement: 1 },
  notes: [
    '停课：距上次已结算且实际课消 > 0 的授课日严格大于 7 天（UTC 自然日差），且同批次排课快照中无当前或未来活跃排课（计划课时或课次 > 0 且 week_end ≥ asOf）。',
    '结课：仅为本周 / 下周排课快照中的计划 / 状态提示，不代表已实际结课，考勤后是否结课需复核。',
    '余额快照为 2026-12-18；缺少已结算课次的在读有余额科次无法判断，计入 missingSettlement=1，不进入名单。',
  ],
};

function readBlobBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(blob);
  });
}

describe('SubjectChurnWarningPanel', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('加载并展示停课预警明细、汇总与透明口径', async () => {
    get.mockResolvedValue({ warnings: BOARD });
    render(<SubjectChurnWarningPanel reportId={210} />);
    const table = await screen.findByRole('table', { name: '停课预警明细' });
    expect(get).toHaveBeenCalledWith('/renewal/analytics/subject-warnings?reportId=210');
    const t = within(table);
    expect(t.getByText('张三')).toBeTruthy();
    expect(t.getByText('王五')).toBeTruthy();
    expect(t.getByText('孙八')).toBeTruthy();
    expect(t.getByText('数学')).toBeTruthy();
    expect(t.getByText('10 课时')).toBeTruthy();
    expect(t.getByText('2026-12-12')).toBeTruthy();
    expect(t.getByText('8 天')).toBeTruthy();
    expect(t.getByText('30 天')).toBeTruthy();
    expect(t.getByText('在读 / 停课')).toBeTruthy();
    expect(t.getByText('高一')).toBeTruthy();
    expect(t.getAllByText('张老师')).toHaveLength(2);

    expect(screen.getByText('停课预警科次')).toBeTruthy();
    expect(screen.getByText('结课计划科次')).toBeTruthy();
    expect(screen.getAllByText('3 个')).toHaveLength(2);
    expect(screen.getByText('停课涉及剩余课时')).toBeTruthy();
    expect(screen.getByText('22 课时')).toBeTruthy();
    expect(screen.getByText('结课计划课时')).toBeTruthy();
    expect(screen.getAllByText('9 课时').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/另有 1 个在读且有余额/)).toBeTruthy();
    expect(screen.getByText(/覆盖：余额快照 2026-12-18/)).toBeTruthy();
    expect(screen.getByText(/严格大于 7 天/)).toBeTruthy();
    expect(screen.getByText(/不代表已实际结课，考勤后是否结课需复核/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: '结课计划提示明细' })).toBeNull();
  });

  it('切到结课计划提示：本周/下周分组、教师与产品展示，并注明仅为计划提示', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ warnings: BOARD });
    render(<SubjectChurnWarningPanel reportId={210} />);
    await screen.findByRole('table', { name: '停课预警明细' });
    const finishTab = screen.getByRole('tab', { name: /结课计划提示/ });
    expect(finishTab.getAttribute('aria-selected')).toBe('false');
    await user.click(finishTab);
    expect(finishTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('table', { name: '停课预警明细' })).toBeNull();

    const table = screen.getByRole('table', { name: '结课计划提示明细' });
    const t = within(table);
    expect(t.getAllByText('李四')).toHaveLength(2);
    expect(t.getByText('语文,数学')).toBeTruthy();
    expect(t.getByText('英语')).toBeTruthy();
    expect(t.getByText('孙八')).toBeTruthy();
    expect(t.getAllByText('本周（12-14 ~ 12-20）')).toHaveLength(2);
    expect(t.getByText('下周（12-21 ~ 12-27）')).toBeTruthy();
    expect(t.getByText('4 课时')).toBeTruthy();
    expect(t.getByText('3 课时')).toBeTruthy();
    expect(t.getByText('2 课时')).toBeTruthy();
    expect(t.getAllByText('2 节')).toHaveLength(2);
    expect(t.getByText('李老师 / 张老师')).toBeTruthy();
    expect(t.getByText('1对1 / 1对多')).toBeTruthy();
    expect(t.getByText('王老师')).toBeTruthy();
    expect(t.getByText('汇总')).toBeTruthy();
    expect(t.getAllByText('结课')).toHaveLength(3);

    expect(screen.getByText('结课计划科次')).toBeTruthy();
    expect(screen.getByText(/结课仅为排课快照中的计划/)).toBeTruthy();
    expect(screen.getByText(/不代表已实际结课；考勤后是否结课需复核/)).toBeTruthy();
  });

  it('停课筛选：学管、状态、关键字组合生效并可重置', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ warnings: BOARD });
    render(<SubjectChurnWarningPanel reportId={210} />);
    await screen.findByRole('table', { name: '停课预警明细' });

    const managerSelect = screen.getByLabelText('按学管筛选') as HTMLSelectElement;
    const optionValues = Array.from(managerSelect.options).map((option) => option.value);
    expect(optionValues).toEqual(expect.arrayContaining(['all', '张老师', '李老师', '陈老师']));

    await user.selectOptions(managerSelect, '张老师');
    let t = within(screen.getByRole('table', { name: '停课预警明细' }));
    expect(t.getByText('张三')).toBeTruthy();
    expect(t.getByText('王五')).toBeTruthy();
    expect(t.queryByText('孙八')).toBeNull();

    await user.selectOptions(screen.getByLabelText('按状态筛选'), '在读 / 停课');
    expect(screen.getByText('当前筛选下暂无匹配的停课预警。')).toBeTruthy();
    expect(screen.queryByRole('table', { name: '停课预警明细' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '重置筛选' }));
    await user.selectOptions(screen.getByLabelText('按状态筛选'), '在读 / 停课');
    t = within(screen.getByRole('table', { name: '停课预警明细' }));
    expect(t.getByText('孙八')).toBeTruthy();
    expect(t.queryByText('张三')).toBeNull();

    await user.click(screen.getByRole('button', { name: '重置筛选' }));
    await user.type(screen.getByLabelText('关键字筛选'), '物理');
    expect(screen.getByText('当前筛选下暂无匹配的停课预警。')).toBeTruthy();

    await user.clear(screen.getByLabelText('关键字筛选'));
    await user.type(screen.getByLabelText('关键字筛选'), '数学');
    t = within(screen.getByRole('table', { name: '停课预警明细' }));
    expect(t.getByText('张三')).toBeTruthy();
    expect(t.queryByText('王五')).toBeNull();
    expect(screen.getByText('当前显示 1 / 3 条')).toBeTruthy();
  });

  it('结课筛选：周次、学管、关键字组合生效', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ warnings: BOARD });
    render(<SubjectChurnWarningPanel reportId={210} />);
    await screen.findByRole('table', { name: '停课预警明细' });
    await user.click(screen.getByRole('tab', { name: /结课计划提示/ }));

    await user.selectOptions(screen.getByLabelText('按周次筛选'), '下周');
    let t = within(screen.getByRole('table', { name: '结课计划提示明细' }));
    expect(t.getByText('李四')).toBeTruthy();
    expect(t.getByText('英语')).toBeTruthy();
    expect(t.queryByText('语文,数学')).toBeNull();
    expect(t.queryByText('孙八')).toBeNull();

    await user.click(screen.getByRole('button', { name: '重置筛选' }));
    await user.selectOptions(screen.getByLabelText('按周次筛选'), '本周');
    await user.selectOptions(screen.getByLabelText('按学管筛选'), '张老师');
    t = within(screen.getByRole('table', { name: '结课计划提示明细' }));
    expect(t.getByText('孙八')).toBeTruthy();
    expect(t.queryByText('李四')).toBeNull();

    await user.click(screen.getByRole('button', { name: '重置筛选' }));
    await user.type(screen.getByLabelText('关键字筛选'), '王老师');
    t = within(screen.getByRole('table', { name: '结课计划提示明细' }));
    expect(t.getByText('英语')).toBeTruthy();
    expect(t.queryByText('数学')).toBeNull();

    await user.clear(screen.getByLabelText('关键字筛选'));
    await user.type(screen.getByLabelText('关键字筛选'), '1对1 / 1对多');
    t = within(screen.getByRole('table', { name: '结课计划提示明细' }));
    expect(t.getByText('李老师 / 张老师')).toBeTruthy();
    expect(t.queryByText('王老师')).toBeNull();

    await user.clear(screen.getByLabelText('关键字筛选'));
    await user.type(screen.getByLabelText('关键字筛选'), '查无此人');
    expect(screen.getByText('当前筛选下暂无匹配的结课计划提示。')).toBeTruthy();
  });

  it('错误态显示提示并可重试成功', async () => {
    const user = userEvent.setup();
    get.mockRejectedValueOnce(new Error('网络连接失败，请检查网络后重试')).mockResolvedValueOnce({ warnings: BOARD });
    render(<SubjectChurnWarningPanel reportId={210} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('停课 / 结课预警加载失败');
    expect(alert.textContent).toContain('网络连接失败，请检查网络后重试');
    await user.click(within(alert).getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('table', { name: '停课预警明细' })).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenLastCalledWith('/renewal/analytics/subject-warnings?reportId=210');
  });

  it('warnings=null 显示无可用快照空态；名单为空时两个 tab 均给出空态', async () => {
    const user = userEvent.setup();
    get.mockResolvedValueOnce({ warnings: null });
    const first = render(<SubjectChurnWarningPanel reportId={210} />);
    expect(await screen.findByText(/当前批次没有可用的余额快照/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    first.unmount();

    const emptyBoard: SubjectChurnWarnings = {
      ...BOARD,
      reportId: 211,
      stop: [],
      finish: [],
      stats: { stopPairs: 0, finishPairs: 0, stopHours: 0, finishHours: 0, missingSettlement: 0 },
    };
    get.mockResolvedValueOnce({ warnings: emptyBoard });
    render(<SubjectChurnWarningPanel reportId={211} />);
    expect(await screen.findByText(/按当前口径暂无停课预警/)).toBeTruthy();
    expect(screen.queryByText(/另有 \d+ 个/)).toBeNull();
    await user.click(screen.getByRole('tab', { name: /结课计划提示/ }));
    expect(screen.getByText('本周与下周的排课快照中暂无「结课」状态的计划提示。')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(get).toHaveBeenLastCalledWith('/renewal/analytics/subject-warnings?reportId=211');
  });

  it('CSV 导出当前 tab 的筛选结果：中文表头、UTF-8 BOM、文件名带截止日', async () => {
    const user = userEvent.setup();
    const blobs: Blob[] = [];
    const downloads: string[] = [];
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: (blob: Blob) => { blobs.push(blob); return 'blob:subject-warning'; },
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });

    get.mockResolvedValue({ warnings: BOARD });
    render(<SubjectChurnWarningPanel reportId={210} />);
    await screen.findByRole('table', { name: '停课预警明细' });

    await user.type(screen.getByLabelText('关键字筛选'), '数学');
    await user.click(screen.getByRole('button', { name: '导出当前筛选 CSV' }));
    expect(downloads[0]).toBe('科次停课预警_2026-12-20.csv');
    const stopBytes = new Uint8Array(await readBlobBuffer(blobs[0]));
    expect(Array.from(stopBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const stopText = await readBlobText(blobs[0]);
    expect(stopText.replace(/^\ufeff/, '').startsWith('学生,年级,学管,科目,科次状态,产品,剩余课时')).toBe(true);
    expect(stopText).toContain('上次结算日（已结算且实际课消>0）');
    expect(stopText).toContain('超期天数');
    expect(stopText).toContain('张三');
    expect(stopText).not.toContain('王五');
    expect(stopText).not.toContain('孙八');

    await user.clear(screen.getByLabelText('关键字筛选'));
    await user.click(screen.getByRole('tab', { name: /结课计划提示/ }));
    await user.selectOptions(screen.getByLabelText('按周次筛选'), '下周');
    await user.click(screen.getByRole('button', { name: '导出当前筛选 CSV' }));
    expect(downloads[1]).toBe('科次结课计划提示_2026-12-20.csv');
    const finishBytes = new Uint8Array(await readBlobBuffer(blobs[1]));
    expect(Array.from(finishBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const finishText = await readBlobText(blobs[1]);
    expect(finishText.replace(/^\ufeff/, '').startsWith('学生,年级,学管,科目,周次,周开始,周结束,计划课时,计划课次,教师,产品类型')).toBe(true);
    expect(finishText).toContain('计划提示，考勤后需复核');
    expect(finishText).toContain('李四');
    expect(finishText).toContain('英语');
    expect(finishText).toContain('王老师');
    expect(finishText).not.toContain('孙八');
    expect(finishText).not.toContain('语文,数学');
  });
});
