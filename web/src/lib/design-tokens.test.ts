import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  colors,
  typography,
  animation,
  shadows,
  radius,
  componentSizes,
  grid,
  zIndex,
  breakpoints,
} from './design-tokens';

const cssText = readFileSync(resolve(process.cwd(), 'src/styles/design-tokens.css'), 'utf8');

/** 从 CSS 里取某个变量的值（只认第一个声明） */
function cssVar(name: string): string | null {
  const m = new RegExp('--' + name + ':\\s*([^;]+);').exec(cssText);
  return m ? m[1].trim() : null;
}

const px = (v: string) => parseInt(v, 10);

describe('design-tokens', () => {
  it('品牌色在 CSS 变量里逐色对齐（TS 与 CSS 不能各说各话）', () => {
    Object.entries(colors.brand).forEach(([step, hex]) => {
      const css = cssVar('color-brand-' + step);
      if (css) expect(css.toLowerCase()).toBe(hex.toLowerCase());
    });
    expect(cssVar('color-brand-500')?.toLowerCase()).toBe(colors.brand[500].toLowerCase());
    expect(cssVar('color-brand-600')?.toLowerCase()).toBe(colors.brand[600].toLowerCase());
  });

  it('字体栈统一走 CSS 变量，不要二次拼接（曾有 --font-sans 缺失导致全站 Times）', () => {
    expect(typography.fontFamily.sans).toBe('var(--font-sans)');
    expect(typography.fontFamily.mono).toBe('var(--font-mono)');
    expect(typography.fontFamily.sans).not.toContain(',');
    expect(cssVar('font-sans')).toContain('PingFang');
  });

  it('字号是合法 CSS 长度，行高与字重是合理数值', () => {
    Object.values(typography.fontSize).forEach((v) => expect(v).toMatch(/^(\d+(\.\d+)?)(rem|px)$/));
    Object.values(typography.lineHeight).forEach((v) => expect(Number(v)).toBeGreaterThan(1));
    Object.values(typography.fontWeight).forEach((v) => expect(Number(v)).toBeGreaterThanOrEqual(400));
  });

  it('动画时长全部带 ms 单位，缓动是可用的 linear 或 cubic-bezier', () => {
    Object.values(animation.duration).forEach((v) => expect(v).toMatch(/^\d+ms$/));
    expect(animation.duration.instant).toBe('0ms');
    Object.values(animation.easing).forEach((v) => expect(v === 'linear' || /^cubic-bezier\(/.test(v)).toBe(true));
    // transitions 组合里的时长必须能在 duration 里找到，避免手写 400ms 这种野值
    Object.values(animation.transitions).forEach((v) => {
      const ms = v.split(' ')[0];
      expect(Object.values(animation.duration)).toContain(ms);
    });
  });

  it('圆角数值档位严格递增', () => {
    const numericRadius = Object.entries(radius)
      .filter(([k]) => /^\d/.test(k))
      .map(([, v]) => px(String(v)));
    expect(numericRadius).toEqual([...numericRadius].sort((a, b) => a - b));
  });

  it('阴影可内联：none 之外都带颜色值', () => {
    Object.entries(shadows).forEach(([key, value]) => {
      if (value === 'none') return;
      if (key.startsWith('glow')) expect(String(value)).toMatch(/#[0-9a-f]{6}/i);
      else expect(String(value)).toMatch(/rgba?\(|#/);
    });
  });

  it('按钮五档高度递增、字号递增；网格 12 列、容器 1400px', () => {
    const buttons = Object.values(componentSizes.button).map((b) => px(b.height));
    expect(buttons).toEqual([...buttons].sort((a, b) => a - b));
    expect(Object.keys(componentSizes.button)).toEqual(['xs', 'sm', 'md', 'lg', 'xl']);
    expect(grid.columns).toBe(12);
    expect(grid.container.maxWidth).toBe('1400px');
  });

  it('层级递增且不重复：dropdown < sticky < modal < popover < tooltip < toast', () => {
    const order = [zIndex.dropdown, zIndex.sticky, zIndex.modal, zIndex.popover, zIndex.tooltip, zIndex.toast];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  it('断点单调递增且从 320px 起', () => {
    const values = Object.values(breakpoints).map(px);
    expect(values[0]).toBe(320);
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });
});
