import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('useTheme', () => {
  const mediaListeners: ((e: { matches: boolean }) => void)[] = [];
  let matchesRef = { dark: false };

  beforeEach(() => {
    // jsdom 没有 matchMedia，useTheme 在模块顶层就会用到它
    matchesRef = { dark: false };
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('dark') ? matchesRef.dark : false,
      addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => mediaListeners.push(cb),
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      media: query,
      onchange: null,
    })) as unknown as typeof window.matchMedia;
    mediaListeners.length = 0;
    document.documentElement.className = '';
  });

  it('显式切到 dark 时给 html 挂 dark 类，保留 light 的移除', async () => {
    const { useTheme } = await import('./useTheme');
    useTheme.getState().setTheme('dark');
    expect(useTheme.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);

    useTheme.getState().setTheme('light');
    expect(useTheme.getState().resolvedTheme).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('system 跟随系统偏好，每次 setTheme 都按当前偏好重新解析', async () => {
    const { useTheme } = await import('./useTheme');
    matchesRef.dark = true;
    useTheme.getState().setTheme('system');
    expect(useTheme.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // 系统偏好翻回浅色后，再次应用 system 必须重新读 matchMedia，而不是沿用旧的 resolvedTheme
    matchesRef.dark = false;
    useTheme.getState().setTheme('system');
    expect(useTheme.getState().resolvedTheme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('非 system 时忽略系统主题变化（显式主题不被系统偏好覆盖）', async () => {
    const { useTheme } = await import('./useTheme');
    useTheme.getState().setTheme('light');
    matchesRef.dark = true;
    // 显式 light 状态下，即便系统偏好转暗，setTheme('light') 仍解析为 light
    useTheme.getState().setTheme('light');
    expect(useTheme.getState().resolvedTheme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('toggleTheme 只在 light/dark 之间互换，不会把用户扒回「跟随系统」', async () => {
    const { useTheme } = await import('./useTheme');
    useTheme.getState().setTheme('light');
    useTheme.getState().toggleTheme();
    expect(useTheme.getState().theme).toBe('dark');
    useTheme.getState().toggleTheme();
    expect(useTheme.getState().theme).toBe('light');
  });
});
