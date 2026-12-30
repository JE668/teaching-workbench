import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { BackToTop } from './BackToTop';

function setScrollY(value: number) {
  Object.defineProperty(window, 'scrollY', { value, writable: true, configurable: true });
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
}

describe('BackToTop', () => {
  beforeEach(() => {
    setScrollY(0);
  });

  afterEach(() => {
    setScrollY(0);
  });

  it('刚进页面不显示，滚过 600px 才出现', () => {
    render(<BackToTop />);
    const button = screen.getByRole('button', { name: '回到顶部' });
    expect(button.className).toContain('opacity-0');

    setScrollY(900);
    expect(button.className).toContain('opacity-100');
  });

  it('点击后平滑滚回顶部', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    setScrollY(1200);
    render(<BackToTop />);
    fireEvent.click(screen.getByRole('button', { name: '回到顶部' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    scrollTo.mockRestore();
  });
});
