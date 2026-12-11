import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '../ui/Toast';

const pasteMock = vi.fn();

vi.mock('../../lib/renewalPaste', async () => {
  const actual = await vi.importActual<typeof import('../../lib/renewalPaste')>('../../lib/renewalPaste');
  return { ...actual, pasteActualPerf: (...args: unknown[]) => pasteMock(...args) };
});

import ActualPerfPaste, { gridFromHtml, gridFromText } from './ActualPerfPaste';

function renderPanel(reportId: number | null = 9) {
  return render(
    <ToastProvider>
      <ActualPerfPaste reportId={reportId} />
    </ToastProvider>,
  );
}

const tsv = [
  '业绩人员\t合同类型\t学生\t合同年级\t产品类型\t新签合同业绩\t续费合同业绩\t总业绩',
  '郑淼林(X49763)\t续费合同\t陈致文\t初三\t一对一\t1,000.00\t10,560.00\t11,560.00',
  '郑淼林(X49763)\t续费合同\t陈致文\t初三\t一对多\t0\t1,000.00\t1,000.00',
].join('\n');

beforeEach(() => {
  pasteMock.mockReset();
});

describe('gridFromText / gridFromHtml', () => {
  it('纯文本按行与制表符切，空行丢掉', () => {
    expect(gridFromText('a\tb\n\nc\td')).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('HTML 表格把 colspan 摊平，分组名只留在第一格', () => {
    const html = '<table><tr><td>个人业绩统计</td></tr><tr><td colspan="2">个人业绩</td><td>学生</td></tr></table>';
    const grid = gridFromHtml(html);
    expect(grid[0]).toEqual(['个人业绩统计']);
    expect(grid[1]).toEqual(['个人业绩', '', '学生']);
  });
});

describe('粘贴个人业绩统计', () => {
  it('没有批次时提示先上传，按钮不可点', () => {
    renderPanel(null);
    expect(screen.getByText('先上传一份续费统计表，才有批次可以写入业绩。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /解析并写入/ })).toBeDisabled();
  });

  it('纯文本粘贴后提交 text，成功显示行数/合同数/金额', async () => {
    pasteMock.mockResolvedValue({ reportId: 9, rows: 3, contracts: 2, amount: 21560, persons: 2 });
    const user = userEvent.setup();
    renderPanel();
    const box = screen.getByLabelText('粘贴个人业绩统计');
    fireEvent.paste(box, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? tsv : '') } });
    await user.click(screen.getByRole('button', { name: /解析并写入/ }));
    await waitFor(() => expect(pasteMock).toHaveBeenCalledTimes(1));
    expect(pasteMock.mock.calls[0][0]).toBe(9);
    expect(pasteMock.mock.calls[0][1].text).toContain('郑淼林(X49763)');
    expect(await screen.findByText(/已写入 3 行明细 · 2 份合同 · 2.16 万（2 位业绩人员）/)).toBeInTheDocument();
  });

  it('粘 HTML 表格时提交 grid，并把行数列数标出来', async () => {
    pasteMock.mockResolvedValue({ reportId: 9, rows: 2, contracts: 1, amount: 9000, persons: 1 });
    const user = userEvent.setup();
    renderPanel();
    const html = '<table>'
      + '<tr><td>个人业绩</td><td>个人业绩</td><td>个人业绩</td><td>个人业绩</td></tr>'
      + '<tr><td>集团</td><td>业绩人员</td><td>学生</td><td>总业绩</td></tr>'
      + '<tr><td>小榄龙山</td><td>林碧桃（X138492）</td><td>梁恩旖</td><td>9,000.00</td></tr>'
      + '</table>';
    const box = screen.getByLabelText('粘贴个人业绩统计');
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === 'text/html' ? html : '个人业绩\n集团\t业绩人员\t学生\t总业绩'),
      },
    });
    expect(screen.getByText(/已识别表格 3 行 × 4 列/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /解析并写入/ }));
    await waitFor(() => expect(pasteMock).toHaveBeenCalledTimes(1));
    const payload = pasteMock.mock.calls[0][1];
    expect(payload.grid).toHaveLength(3);
    expect(payload.grid[2][1]).toBe('林碧桃（X138492）');
    expect(await screen.findByText(/已写入 2 行明细 · 1 份合同 · 0.90 万/)).toBeInTheDocument();
  });

  it('服务端报错时把原因显示出来，不清空已粘内容', async () => {
    pasteMock.mockRejectedValue(new Error('没有从粘贴内容里认出业绩行'));
    const user = userEvent.setup();
    renderPanel();
    const box = screen.getByLabelText('粘贴个人业绩统计') as HTMLTextAreaElement;
    fireEvent.paste(box, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? tsv : '') } });
    await user.click(screen.getByRole('button', { name: /解析并写入/ }));
    // 面板里一处、toast 一处，两处都该出现
    expect((await screen.findAllByText('没有从粘贴内容里认出业绩行')).length).toBeGreaterThan(0);
    expect((screen.getByLabelText('粘贴个人业绩统计') as HTMLTextAreaElement).value).toContain('郑淼林');
  });
});
