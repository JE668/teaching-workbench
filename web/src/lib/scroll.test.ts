import { describe, it, expect, afterEach } from 'vitest';
import { scrollToHash } from './scroll';

/** 首页待办的链接带 #biz-plan 这类锚点，滚不滚得动就看这个函数 */

const proto = Element.prototype as unknown as { scrollIntoView?: (options?: unknown) => void };
const originalScroll = proto.scrollIntoView;

afterEach(() => {
  if (originalScroll) proto.scrollIntoView = originalScroll;
  else delete proto.scrollIntoView;
  document.body.innerHTML = '';
});

describe('scrollToHash', () => {
  it('锚点对上块就滚过去，给的是块的顶部', () => {
    const seen: Array<{ id: string; options: unknown }> = [];
    proto.scrollIntoView = function stub(this: Element, options?: unknown) {
      seen.push({ id: this.id, options });
    };
    const block = document.createElement('div');
    block.id = 'biz-plan';
    document.body.appendChild(block);

    expect(scrollToHash('#biz-plan')).toBe(true);
    expect(seen).toEqual([{ id: 'biz-plan', options: { behavior: 'smooth', block: 'start' } }]);
  });

  it('不带 # 也认，方便调用方直接传 location.hash 或写死的 id', () => {
    let hit = '';
    proto.scrollIntoView = function stub(this: Element) {
      hit = this.id;
    };
    const block = document.createElement('div');
    block.id = 'biz-metrics';
    document.body.appendChild(block);

    expect(scrollToHash('biz-metrics')).toBe(true);
    expect(hit).toBe('biz-metrics');
  });

  it('块还没画出来时安静返回 false，不抛错', () => {
    proto.scrollIntoView = function stub() {
      throw new Error('不该被调用');
    };
    expect(scrollToHash('#biz-plan')).toBe(false);
  });

  it('空锚点什么都不做', () => {
    proto.scrollIntoView = function stub() {
      throw new Error('不该被调用');
    };
    expect(scrollToHash('')).toBe(false);
    expect(scrollToHash('#')).toBe(false);
  });

  it('环境里没有 scrollIntoView（jsdom / 老浏览器）时返回 false，不改地址栏', () => {
    delete proto.scrollIntoView;
    const block = document.createElement('div');
    block.id = 'biz-plan';
    document.body.appendChild(block);
    expect(scrollToHash('#biz-plan')).toBe(false);
  });
});
