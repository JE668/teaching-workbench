import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import CellDetailModal, { type CellDetailPage } from './CellDetailModal';
import type { MatrixCellData } from '../../lib/renewal';

function makeCell(over: Partial<MatrixCellData> = {}): MatrixCellData {
  return {
    rowKey: '张三',
    rowLabel: '张三',
    colKey: '王五',
    colLabel: '王五',
    studentCount: 3,
    prepaidCount: 2,
    renewedCount: 1,
    prepaidRate: 66.7,
    renewRate: 50,
    students: [],
    ...over,
  };
}

function makePage(over: Partial<CellDetailPage> = {}): CellDetailPage {
  const rows = [
    {
      studentId: 'S001', studentName: '陈一', status: 'renewed', grade: '初二',
      enrollDays: 120, courseProduct: '一对一', classLast1: 8, classLast2: 0,
      coef: 1, type: '新签', managerName: '王五', subjectGroup: '理科组',
    },
    {
      studentId: null, studentName: '钱二', status: 'stopped', grade: null,
      enrollDays: null, courseProduct: null, classLast1: null, classLast2: null,
      coef: null, type: null, managerName: null, subjectGroup: null,
    },
  ];
  return {
    rows,
    total: 2,
    page: 1,
    pageSize: 50,
    totalPages: 1,
    hasMore: false,
    summary: {
      studentCount: 2, prepaidCount: 1, renewedCount: 1, stoppedCount: 1,
      closedCount: 0, grade3Count: 0, normalCount: 0, prepaidRate: 50, renewRate: 50,
    },
    ...over,
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => makePage() });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// 目标 lib 是 ES2021，没有 Array.prototype.at，用长度取末项
function lastCallArg() {
  const calls = fetchMock.mock.calls;
  const call = calls[calls.length - 1];
  return call ? call[0] : undefined;
}

describe('CellDetailModal', () => {
  it('未打开或没有单元格时不渲染任何内容', () => {
    const { container } = render(
      <CellDetailModal cell={null} type="mentor" onClose={() => {}} reportId={1} isOpen />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('标题按矩阵类型拼出「行 × 列」并请求对应单元格', async () => {
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={7} isOpen />);
    expect(screen.getByRole('heading', { name: '张三（教师） × 王五（学管）' })).toBeInTheDocument();
    await screen.findByText('陈一');
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/api/renewal/analytics/cell-detail?');
    expect(url).toContain('reportId=7');
    expect(url).toContain('type=mentor');
    expect(url).toContain('rowKey=' + encodeURIComponent('张三'));
    expect(url).toContain('colKey=' + encodeURIComponent('王五'));
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'include' });
  });

  it('年级与科组矩阵的标题各自用对维度名', async () => {
    const { unmount } = render(
      <CellDetailModal cell={makeCell({ colKey: '初二', colLabel: '初二' })} type="grade" onClose={() => {}} reportId={1} isOpen />,
    );
    expect(screen.getByRole('heading', { name: '张三（教师） × 初二（年级）' })).toBeInTheDocument();
    await screen.findByText('陈一');
    unmount();

    render(
      <CellDetailModal cell={makeCell({ rowKey: '理科组', rowLabel: '理科组' })} type="group" onClose={() => {}} reportId={1} isOpen />,
    );
    expect(screen.getByRole('heading', { name: '理科组（科组） × 王五（年级）' })).toBeInTheDocument();
    await screen.findByText('陈一');
  });

  it('头部徽标不含模板字符串字面量，人数取接口 total 而非单元格估算', async () => {
    render(<CellDetailModal cell={makeCell({ studentCount: 3 })} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).not.toMatch(/\$\{/);
    expect(within(dialog).getByText('2 人')).toBeInTheDocument();
    expect(within(dialog).getByText('预存 1 (50.0%)')).toBeInTheDocument();
    expect(within(dialog).getByText('续费 1 (50.0%)')).toBeInTheDocument();
  });

  it('数据未到时先显示单元格人数，并给出加载提示', () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<CellDetailModal cell={makeCell({ studentCount: 9 })} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    expect(screen.getByText('9 人')).toBeInTheDocument();
    expect(screen.getByText('加载学生明细中…')).toBeInTheDocument();
  });

  it('占比为空时用破折号而不是 NaN', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => makePage({ summary: { ...makePage().summary, prepaidRate: null, renewRate: null } }),
    });
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    expect(screen.getByText('预存 1 (—%)')).toBeInTheDocument();
    expect(screen.getByText('续费 1 (—%)')).toBeInTheDocument();
  });

  it('状态分布只列出计数大于 0 的状态', async () => {
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    const bar = screen.getByText('状态分布：').parentElement as HTMLElement;
    expect(within(bar).getByText(/已预存/)).toBeInTheDocument();
    expect(within(bar).getByText(/停课/)).toBeInTheDocument();
    expect(within(bar).queryByText(/结课/)).toBeNull();
    expect(within(bar).queryByText(/高三/)).toBeNull();
    expect(bar.textContent).not.toMatch(/\$\{/);
  });

  it('请求失败时只记日志，不把半截数据留在界面上', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await waitFor(() => expect(screen.queryByText('加载学生明细中…')).toBeNull());
    expect(spy).toHaveBeenCalledWith('Failed to fetch cell detail:', expect.any(Error));
    expect(screen.queryByText('陈一')).toBeNull();
  });

  it('搜索按姓名或编号过滤，无命中时给出提示', async () => {
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    const input = screen.getByPlaceholderText('搜索姓名、编号、年级、产品…');

    fireEvent.change(input, { target: { value: 's001' } });
    expect(screen.getByText('陈一')).toBeInTheDocument();
    expect(screen.queryByText('钱二')).toBeNull();

    fireEvent.change(input, { target: { value: '查无此人' } });
    expect(screen.getByText('请尝试调整筛选条件或搜索关键词')).toBeInTheDocument();
  });

  it('点表头切换排序方向并按新排序重新请求', async () => {
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    expect(String(lastCallArg())).toContain('sortDir=asc');

    fireEvent.click(screen.getByText('状态'));
    await waitFor(() => expect(String(lastCallArg())).toContain('sortBy=status'));
    fireEvent.click(screen.getByText('状态'));
    await waitFor(() => expect(String(lastCallArg())).toContain('sortDir=desc'));
  });

  it('切换状态筛选后回到第 1 页并带上 statusFilter', async () => {
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    fireEvent.change(screen.getByDisplayValue('全部状态'), { target: { value: 'stopped' } });
    await waitFor(() => {
      const url = String(lastCallArg());
      expect(url).toContain('statusFilter=stopped');
      expect(url).toContain('page=1');
    });
  });

  it('表格视图可全选与取消全选', async () => {
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    const all = screen.getByLabelText('全选') as HTMLInputElement;
    fireEvent.click(all);
    expect(all.checked).toBe(true);
    fireEvent.click(all);
    expect(all.checked).toBe(false);
  });

  it('卡片视图可切换，且无全选框', async () => {
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    fireEvent.click(screen.getByRole('button', { name: '卡片视图' }));
    expect(screen.queryByLabelText('全选')).toBeNull();
    expect(screen.getByText('钱二')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '表格视图' }));
    expect(screen.getByLabelText('全选')).toBeInTheDocument();
  });

  it('导出 CSV 用中文状态名并释放 blob URL', async () => {
    const createUrl = vi.fn(() => 'blob:cell');
    const revokeUrl = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL: createUrl, revokeObjectURL: revokeUrl });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('陈一');
    fireEvent.click(screen.getByRole('button', { name: /导出 CSV/ }));

    expect(createUrl).toHaveBeenCalledTimes(1);
    const blob = (createUrl.mock.calls[0] as unknown[])[0] as Blob;
    // jsdom 的 Blob 没有 text()，用 FileReader 兜底
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    expect(text).toContain('学生姓名');
    expect(text).toContain('已续费');
    expect(text).toContain('停课');
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeUrl).toHaveBeenCalledWith('blob:cell');
  });

  it('关闭按钮与遮罩都回调 onClose，点内容区不关闭', async () => {
    const onClose = vi.fn();
    const { container } = render(
      <CellDetailModal cell={makeCell()} type="mentor" onClose={onClose} reportId={1} isOpen />,
    );
    await screen.findByText('陈一');
    fireEvent.click(screen.getByRole('heading', { name: '张三（教师） × 王五（学管）' }));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    const overlay = container.firstElementChild as HTMLElement;
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('多页时显示页码并能翻到下一页', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => makePage({ total: 120, totalPages: 3, page: 1 }),
    });
    render(<CellDetailModal cell={makeCell()} type="mentor" onClose={() => {}} reportId={1} isOpen />);
    await screen.findByText('第 1 / 3 页，共 120 条');

    // 翻页按钮是纯图标按钮，只有最近两个 button 是分页器，直接点最后一个（下一页）
    const buttons = Array.from(document.querySelectorAll('button'));
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(c => String(c[0]).includes('page=2'))).toBe(true),
    );
  });
});
