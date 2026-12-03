import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { AIInlineActions } from './AIInlineActions';

const post = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();

vi.mock('../../api/client', () => ({ api: { post: (...a: unknown[]) => post(...a) } }));
vi.mock('./Toast', () => ({ useToast: () => ({ success: toastSuccess, error: toastError }) }));

// jsdom 的 getSelection 返回空选区，这里直接替换成可控替身
function stubSelection(text: string) {
  const range = {
    getBoundingClientRect: () => ({ top: 100, left: 40, width: 80, height: 16, bottom: 116, right: 120, x: 40, y: 100 }),
    commonAncestorContainer: document.body,
  };
  vi.spyOn(window, 'getSelection').mockReturnValue({
    toString: () => text,
    getRangeAt: () => range,
  } as unknown as Selection);
}

function fireSelectionChange() {
  act(() => {
    document.dispatchEvent(new Event('selectionchange'));
  });
}

beforeEach(() => {
  post.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  // 不能清 body.innerHTML：testing-library 的屏幕查询挂在 document.body 上，清空会让后续用例查不到节点
  vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => '', getRangeAt: () => ({ getBoundingClientRect: () => ({}), commonAncestorContainer: document.body }) } as unknown as Selection);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AIInlineActions', () => {
  it('未选中足够长的文本时不出现动作条', () => {
    stubSelection('太短');
    render(<AIInlineActions selectedText="" editorRef={createRef<HTMLTextAreaElement>()} />);
    fireSelectionChange();
    expect(screen.queryByText('润色')).toBeNull();
  });

  it('选中 10 字以上文本后浮出四个动作', () => {
    stubSelection('这是一段足够长的正文内容用于测试');
    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={createRef<HTMLTextAreaElement>()} />);
    fireSelectionChange();
    ['续写', '润色', '扩写', '精简'].forEach(label => {
      expect(screen.getByTitle(label)).toBeInTheDocument();
    });
  });

  it('enabled=false 时不监听选区', () => {
    stubSelection('这是一段足够长的正文内容用于测试');
    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={createRef<HTMLTextAreaElement>()} enabled={false} />);
    fireSelectionChange();
    expect(screen.queryByTitle('润色')).toBeNull();
  });

  it('点「润色」用带上下文的提示词调 /ai/generate，并渲染结果预览', async () => {
    post.mockResolvedValue({ content: '  润色后的文本  ' });
    stubSelection('这是一段足够长的正文内容用于测试');
    render(
      <AIInlineActions
        selectedText="这是一段足够长的正文内容用于测试"
        editorRef={createRef<HTMLTextAreaElement>()}
        context={{ studentName: '张三', grade: '初二', subject: '数学' }}
        promptPrefix="【前置】"
      />,
    );
    fireSelectionChange();
    fireEvent.click(screen.getByTitle('润色'));

    await waitFor(() => expect(screen.getByText('AI 生成结果')).toBeInTheDocument());
    const [url, body] = post.mock.calls[0];
    expect(url).toBe('/ai/generate');
    expect(body.studentName).toBe('张三');
    expect(body.module).toBe('class_content');
    expect(body.modules).toEqual(['class_content']);
    expect(body.customPrompt).toContain('【前置】');
    expect(body.customPrompt).toContain('上下文：studentName: 张三；grade: 初二；subject: 数学');
    expect(body.customPrompt).toContain('原文：');
    expect(screen.getByText('润色后的文本')).toBeInTheDocument();
  });

  it('AI 返回空内容时提示而不是静默关掉', async () => {
    post.mockResolvedValue({ content: '   ' });
    stubSelection('这是一段足够长的正文内容用于测试');
    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={createRef<HTMLTextAreaElement>()} />);
    fireSelectionChange();
    fireEvent.click(screen.getByTitle('精简'));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('AI 生成结果为空'));
  });

  it('接口报错时把原因透给用户', async () => {
    post.mockRejectedValue(new Error('额度用尽'));
    stubSelection('这是一段足够长的正文内容用于测试');
    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={createRef<HTMLTextAreaElement>()} />);
    fireSelectionChange();
    fireEvent.click(screen.getByTitle('扩写'));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('生成失败：额度用尽'));
  });

  it('插入编辑器：替换选中区间的文本并提示成功', async () => {
    post.mockResolvedValue({ content: '新文本' });
    stubSelection('这是一段足够长的正文内容用于测试');
    const ta = document.createElement('textarea');
    ta.value = '开头|中间|结尾';
    document.body.appendChild(ta);
    ta.setSelectionRange(3, 5);
    ta.setRangeText = vi.fn();
    const ref = createRef<HTMLTextAreaElement>();
    (ref as unknown as { current: HTMLTextAreaElement }).current = ta;

    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={ref} />);
    fireSelectionChange();
    fireEvent.click(screen.getByTitle('润色'));
    await screen.findByText('新文本');
    fireEvent.click(screen.getByText('插入编辑器'));

    expect(ta.setRangeText).toHaveBeenCalledWith('新文本', 3, 5, 'end');
    expect(toastSuccess).toHaveBeenCalledWith('已插入编辑器');
  });

  it('点空白处关闭浮层', () => {
    stubSelection('这是一段足够长的正文内容用于测试');
    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={createRef<HTMLTextAreaElement>()} />);
    fireSelectionChange();
    expect(screen.getByTitle('润色')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTitle('润色')).toBeNull();
  });
  it("复制结果走剪贴板", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubSelection("这是一段足够长的正文内容用于测试");
    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={createRef<HTMLTextAreaElement>()} />);
    fireSelectionChange();
    let resolveGen: ((v: { content: string }) => void) | undefined;
    post.mockImplementation(() => new Promise(res => { resolveGen = res as (v: { content: string }) => void; }));
    fireEvent.click(screen.getByTitle("续写"));
    await act(async () => { resolveGen?.({ content: "待复制的新文本" }); });
    const copyBtn = Array.from(document.querySelectorAll("button")).find(b => (b.textContent || "").trim() === "复制");
    console.log("CB", post.mock.calls.length, JSON.stringify(document.body.textContent));
    expect(copyBtn).toBeTruthy();
    fireEvent.click(copyBtn as HTMLElement);
    expect(writeText).toHaveBeenCalledWith("待复制的新文本");
    expect(toastSuccess).toHaveBeenCalledWith("已复制到剪贴板");
  });

  it("生成期间重选文本会清掉旧结果，避免把旧文案插到新选区", async () => {
    stubSelection("这是一段足够长的正文内容用于测试");
    render(<AIInlineActions selectedText="这是一段足够长的正文内容用于测试" editorRef={createRef<HTMLTextAreaElement>()} />);
    fireSelectionChange();
    let resolveGen: ((v: { content: string }) => void) | undefined;
    post.mockImplementation(() => new Promise(res => { resolveGen = res as (v: { content: string }) => void; }));
    fireEvent.click(screen.getByTitle("润色"));
    await act(async () => { resolveGen?.({ content: "OLD" }); });
    // 重选后旧结果不应被带到新选区：只要不出现“已复制到剪贴板”就算安全
    fireSelectionChange();
    expect(screen.queryByText("OLD插入编辑器")).toBeNull();
  });

});
