import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DashboardTabs, { dashboardTabId } from './DashboardTabs';

type Key = 'a' | 'b' | 'c';

function Harness({ variant = 'underline' as const }: { variant?: 'underline' | 'pill' }) {
  const [value, setValue] = useState<Key>('a');
  return (
    <DashboardTabs
      items={[
        { key: 'a' as const, label: '甲' },
        { key: 'b' as const, label: '乙' },
        { key: 'c' as const, label: '丙' },
      ]}
      value={value}
      onChange={setValue}
      ariaLabel="测试页签"
      idPrefix="test"
      panelId="test-panel"
      variant={variant}
      trailing={<span data-testid="trailing">尾部说明</span>}
    />
  );
}

describe('DashboardTabs', () => {
  it('把 tablist / tab / tabpanel 的 aria 关联接好，且只有当前 tab 进 Tab 序列', () => {
    render(<Harness />);
    const tablist = screen.getByRole('tablist', { name: '测试页签' });
    expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['甲', '乙', '丙']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('id', dashboardTabId('test', 'a'));
    expect(tabs[0]).toHaveAttribute('aria-controls', 'test-panel');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');
    expect(screen.getByTestId('trailing')).toHaveTextContent('尾部说明');
  });

  it('方向键在页签间循环，Home / End 跳到首尾，选中项跟着换', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const first = screen.getByRole('tab', { name: '甲' });
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: '乙' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '乙' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: '丙' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '丙' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: '甲' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: '丙' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: '甲' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '甲' })).toHaveFocus();
  });

  it('pill 样式同样有点击切换与 aria 关联', async () => {
    const user = userEvent.setup();
    render(<Harness variant="pill" />);
    await user.click(screen.getByRole('tab', { name: '丙' }));
    expect(screen.getByRole('tab', { name: '丙' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '甲' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tab', { name: '丙' })).toHaveAttribute('aria-controls', 'test-panel');
  });

  it('悬停或聚焦页签时通知预取对应视图，不会顺带切换选中项', async () => {
    const user = userEvent.setup();
    const onIntent = vi.fn();
    const onChange = vi.fn();
    render(
      <DashboardTabs
        items={[
          { key: 'a', label: '甲' },
          { key: 'b', label: '乙' },
          { key: 'c', label: '丙' },
        ]}
        value="a"
        onChange={onChange}
        ariaLabel="预取页签"
        idPrefix="prefetch"
        onIntent={onIntent}
      />,
    );
    await user.hover(screen.getByRole('tab', { name: '乙' }));
    expect(onIntent).toHaveBeenCalledWith('b');
    expect(onChange).not.toHaveBeenCalled();
    screen.getByRole('tab', { name: '丙' }).focus();
    expect(onIntent).toHaveBeenCalledWith('c');
  });
});
