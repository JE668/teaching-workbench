import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DraftHistoryPanel } from './DraftHistoryPanel';
import type { DraftHistoryPanelState } from '../hooks/useDraftHistoryPanel';
import type { DraftHistoryEntry } from '../types/index';

/**
 * 共用侧栏的呈现语义：空态、条目元信息、删除不触发恢复、清空入口只在有记录时出现。
 */

function entry(id: number, over: Partial<DraftHistoryEntry> = {}): DraftHistoryEntry {
  return {
    id,
    payload: {},
    createdAt: '2026-12-04 10:00:00',
    source: 'auto',
    clientId: null,
    ...over,
  };
}

function makeState(over: Partial<DraftHistoryPanelState> = {}): DraftHistoryPanelState {
  return {
    open: true,
    history: [],
    loading: false,
    toggle: vi.fn(),
    close: vi.fn(),
    reload: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    clearAll: vi.fn(async () => {}),
    formatTime: (s: string) => 'T:' + s,
    ...over,
  };
}

describe('DraftHistoryPanel', () => {
  it('关闭时什么都不渲染', () => {
    const { container } = render(
      <DraftHistoryPanel state={makeState({ open: false })} renderMeta={() => ({ title: 'x', preview: 'y' })} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('加载中显示转圈，不显示空态', () => {
    render(
      <DraftHistoryPanel state={makeState({ loading: true })} renderMeta={() => ({ title: 'x', preview: 'y' })} />,
    );
    expect(screen.queryByText('暂无草稿历史')).toBeNull();
  });

  it('空态：没有记录时不展示「清空全部」', () => {
    render(<DraftHistoryPanel state={makeState()} renderMeta={() => ({ title: 'x', preview: 'y' })} />);
    expect(screen.getByText('暂无草稿历史')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '清空全部' })).toBeNull();
  });

  it('列出记录：标题、时间、来源、预览与自定义 extra 都在', () => {
    const state = makeState({
      history: [entry(2, { source: 'ai' }), entry(1, { source: 'manual' })],
    });
    render(
      <DraftHistoryPanel
        state={state}
        renderMeta={(item) => ({
          title: '草稿 ' + item.id,
          preview: '预览 ' + item.id,
          extra: <span data-testid={'extra-' + item.id}>板块</span>,
        })}
      />,
    );
    expect(screen.getByText('草稿 2')).toBeInTheDocument();
    expect(screen.getByText('预览 1')).toBeInTheDocument();
    expect(screen.getAllByText('T:2026-12-04 10:00:00')).toHaveLength(2);
    expect(screen.getByText('AI')).toBeInTheDocument();
    expect(screen.getByText('手动')).toBeInTheDocument();
    expect(screen.getByTestId('extra-2')).toBeInTheDocument();
  });

  it('点击条目触发恢复，点击删除只触发删除', () => {
    const state = makeState({ history: [entry(5)] });
    render(<DraftHistoryPanel state={state} renderMeta={() => ({ title: '草稿', preview: '预览' })} />);

    // 删除按钮在可点的整行内部：点它不得顺带触发「恢复」
    fireEvent.click(screen.getByRole('button', { name: '删除此历史记录' }));
    expect(state.remove).toHaveBeenCalledWith(5);
    expect(state.restore).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('草稿'));
    expect(state.restore).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }));
  });

  it('有记录时「清空全部」调用 clearAll', () => {
    const state = makeState({ history: [entry(1)] });
    render(<DraftHistoryPanel state={state} renderMeta={() => ({ title: '草稿', preview: '预览' })} />);
    fireEvent.click(screen.getByRole('button', { name: '清空全部' }));
    expect(state.clearAll).toHaveBeenCalled();
  });
});
