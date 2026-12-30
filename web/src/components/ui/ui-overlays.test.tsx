import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from './DropdownMenu';

// jsdom 没有实现 scrollIntoView，命令面板选中项滚动会直接抛错
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

function makeItems(onSelect = vi.fn()) {
  return [
    { id: 'renewal', label: '续费看板', description: '查看续费统计', group: '导航', shortcut: 'mod+1', onSelect },
    { id: 'students', label: '学生档案', description: '按学生查历史', group: '导航', onSelect },
    { id: 'export', label: '导出 CSV', keywords: ['下载', 'csv'], group: '操作', onSelect },
  ];
}

describe('CommandPalette', () => {
  it('关闭时不渲染任何内容', () => {
    const { container } = render(<CommandPalette isOpen={false} onClose={vi.fn()} items={makeItems()} />);
    expect(container.firstChild).toBeNull();
  });

  it('打开时按分组渲染全部命令并标出第一项为选中', () => {
    render(<CommandPalette isOpen onClose={vi.fn()} items={makeItems()} />);
    expect(screen.getByRole('listbox', { name: '命令面板' })).toBeInTheDocument();
    expect(screen.getByText('导航')).toBeInTheDocument();
    expect(screen.getByText('操作')).toBeInTheDocument();
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.querySelector('.font-medium')?.textContent)).toEqual([
      '续费看板',
      '学生档案',
      '导出 CSV',
    ]);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveAttribute('aria-selected', 'false');
  });

  it('搜索匹配 label / description / keywords / 快捷键', () => {
    render(<CommandPalette isOpen onClose={vi.fn()} items={makeItems()} />);
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: '学生' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);

    fireEvent.change(input, { target: { value: '下载' } });
    expect(screen.getByRole('option').textContent).toContain('导出 CSV');

    fireEvent.change(input, { target: { value: 'mod+1' } });
    expect(screen.getByRole('option').textContent).toContain('续费看板');
  });

  it('搜不到时给出空态提示', () => {
    render(<CommandPalette isOpen onClose={vi.fn()} items={makeItems()} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz-不存在' } });
    expect(screen.getByText('没有匹配的命令')).toBeInTheDocument();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('方向键移动选中项，Enter 执行并关闭', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<CommandPalette isOpen onClose={onClose} items={makeItems(onSelect)} />);
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('方向键不会越界到不存在的项', () => {
    render(<CommandPalette isOpen onClose={vi.fn()} items={makeItems()} />);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    for (let i = 0; i < 5; i++) fireEvent.keyDown(window, { key: 'ArrowDown' });
    const options = screen.getAllByRole('option');
    expect(options[options.length - 1]).toHaveAttribute('aria-selected', 'true');
  });

  it('Esc 关闭，点击遮罩关闭', () => {
    const onClose = vi.fn();
    render(<CommandPalette isOpen onClose={onClose} items={makeItems()} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    const overlay = document.querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('点击选项执行并关闭，鼠标移入切换选中', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<CommandPalette isOpen onClose={onClose} items={makeItems(onSelect)} />);
    const options = screen.getAllByRole('option');
    fireEvent.mouseEnter(options[2]);
    expect(screen.getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(options[2]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('快捷键展示做了格式化（mod+k → ⌘K）', () => {
    render(
      <CommandPalette
        isOpen
        onClose={vi.fn()}
        items={[{ id: 'x', label: '打开', shortcut: 'mod+k', onSelect: vi.fn() }]}
      />,
    );
    // 底部提示里也有一个 ⌘K，取第一处（选项右侧的快捷键徽标）
    expect(screen.getAllByText('⌘K')[0]).toBeInTheDocument();
  });
});

describe('DropdownMenu', () => {
  it('点击触发器才展开菜单，菜单通过 portal 挂到 body', () => {
    render(
      <DropdownMenu trigger={<span>分析</span>}>
        <DropdownMenuLabel>续费分析</DropdownMenuLabel>
        <DropdownMenuItem>续科率染色</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem>业绩对账</DropdownMenuItem>
      </DropdownMenu>,
    );
    expect(screen.queryByText('续科率染色')).toBeNull();
    fireEvent.click(screen.getByText('分析'));
    expect(screen.getByText('续科率染色')).toBeInTheDocument();
    // 弹层走 portal，挂在 body 下而不是触发器内部
    expect(screen.getByText('业绩对账').closest('.fixed')?.parentElement).toBe(document.body);
    expect(screen.getByText('续费分析')).toBeInTheDocument();
  });

  it('点击菜单项回调，Esc 与外部点击关闭', () => {
    const onClick = vi.fn();
    render(
      <div>
        <span data-testid="outside">外面</span>
        <DropdownMenu trigger={<span>分析</span>}>
          <DropdownMenuItem onClick={onClick}>性能对账</DropdownMenuItem>
        </DropdownMenu>
      </div>,
    );
    fireEvent.click(screen.getByText('分析'));
    fireEvent.click(screen.getByText('性能对账'));
    expect(onClick).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('性能对账')).toBeNull();

    fireEvent.click(screen.getByText('分析'));
    expect(screen.getByText('性能对账')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(screen.queryByText('性能对账')).toBeNull();
  });

  it('菜单项支持图标、快捷键与危险样式', () => {
    render(
      <DropdownMenu trigger={<span>操作</span>}>
        <DropdownMenuItem icon={<svg data-testid="icon" />} shortcut="⌘D" destructive>
          删除批次
        </DropdownMenuItem>
      </DropdownMenu>,
    );
    fireEvent.click(screen.getByText('操作'));
    expect(screen.getByTestId('icon')).toBeInTheDocument();
    expect(screen.getByText('⌘D')).toBeInTheDocument();
    expect(screen.getByText('删除批次').closest('button')?.className).toContain('text-red-600');
  });
});
