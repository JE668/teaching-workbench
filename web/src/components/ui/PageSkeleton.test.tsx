import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { PageSkeleton } from './PageSkeleton';

describe('PageSkeleton', () => {
  it('渲染骨架块并带上自定义类名', () => {
    const { container } = render(<PageSkeleton className="mt-10" />);
    expect(container.firstElementChild?.className).toContain('mt-10');
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(3);
  });

  it('骨架里的静态文案给出页面正在加载的语义（标题/待回访/近期回访）', () => {
    const { container } = render(<PageSkeleton />);
    const text = container.textContent || '';
    expect(text).toContain('待回访');
    expect(text).toContain('近期回访');
    expect(text).toContain('数据洞察');
  });

  it('无 className 时不会渲染出 undefined 字符串', () => {
    const { container } = render(<PageSkeleton />);
    expect(container.innerHTML).not.toContain('undefined');
  });
});
