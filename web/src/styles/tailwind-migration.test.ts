import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const indexCss = read('src/index.css');
const tokensCss = read('src/styles/design-tokens.css');
// 直接读配置源码而不是 import：tsconfig 的 include 只有 src，导入 .js 配置会让 tsc 报 TS7016
const configSrc = read('tailwind.config.js');

/** 去掉注释，避免把说明文字里的 @import / var() 当成真的声明 */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** 取 @layer 之前（全局层）的 @import 语句 */
const topLevelImports = (css: string): string[] => {
  const head = stripComments(css).split('@layer')[0];
  return [...head.matchAll(/@import\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
};

/** 取配置里某一段（boxShadow / borderRadius）的源码文本，按花括号配平 */
function section(name: string): string {
  const start = configSrc.indexOf(name + ': {');
  if (start < 0) return '';
  const open = configSrc.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < configSrc.length; i++) {
    if (configSrc[i] === '{') depth++;
    else if (configSrc[i] === '}') {
      depth--;
      if (depth === 0) return configSrc.slice(open, i + 1);
    }
  }
  return '';
}

/** 从某一段里取某个键的字符串值 */
function valueIn(sec: string, key: string): string | null {
  const m = new RegExp("(?:^|[{,\\s])'?" + key + "'?:\\s*'([^']+)'").exec(sec);
  return m ? m[1] : null;
}

const shadows = section('boxShadow');
const radii = section('borderRadius');

/** design-tokens.css 里所有声明（去掉注释后），形如 [变量名, 值] */
function tokenDecls(): Array<[string, string]> {
  return [...stripComments(tokensCss).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(
    (m) => [m[1], m[2].trim()] as [string, string],
  );
}

describe('Tailwind 4 迁移的护栏', () => {
  it('不加载 design-tokens.css —— 它用 --color-*/--radius-*/--shadow-* 这些 Tailwind 保留命名空间，一进产物就会盖掉 @theme', () => {
    // 历史：v3 时代 index.css 把 @import 写在 @tailwind 之后（CSS 规范下非法位置），
    // PostCSS 直接丢弃，所以那份变量表从未进过产物。v4 里如果"顺手修好 import 顺序"，
    // 它会以 :root 优先级盖过 @layer theme，全站底色/品牌色/圆角一起变
    // （实测首屏 diff 打到 24.89%~54.60%）。所以继续不加载。
    expect(topLevelImports(indexCss)).not.toContain('./styles/design-tokens.css');
    expect(stripComments(indexCss)).not.toMatch(/@import\s+['"]\.\/styles\/design-tokens\.css/);
    // 反过来：文件本身必须仍带着那批 Tailwind 命名空间，说明它确实不能直接被加载。
    expect(tokensCss).toMatch(/--color-brand-500:/);
    expect(tokensCss).toMatch(/--radius-sm:/);
  });

  it('design-tokens.css 内部没有自引用（曾经的 --bg-secondary: var(--bg-secondary) 会让变量解析为空）', () => {
    const selfRefs = tokenDecls()
      .filter(([name, value]) => new RegExp('^var\\(\\s*' + name + '\\s*\\)$').test(value))
      .map(([name]) => name);
    expect(selfRefs).toEqual([]);
  });

  it('design-tokens.css 里每个变量只声明一次（:root 与高对比度块各一份，同名重复会互相覆盖）', () => {
    // 高对比度块是"覆盖"，允许同名二次声明；这里只查同一块内部有没有重复。
    const rootBlock = /:root\s*\{([\s\S]*?)\n\}/.exec(stripComments(tokensCss));
    expect(rootBlock).toBeTruthy();
    const names = [...(rootBlock?.[1] ?? '').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
    const dup = names.filter((n, i) => names.indexOf(n) !== i);
    expect(dup).toEqual([]);
  });

  it('index.css 仍然只有一条 @import（v4 的 @config/@source 必须紧跟其后）', () => {
    expect(topLevelImports(indexCss)).toEqual(['tailwindcss']);
    expect(indexCss).toContain("@config '../tailwind.config.js'");
    expect(indexCss).toContain('@source');
  });

  it('补上了裸 border 的默认色（v4 preflight 改成 currentColor，会变深色描边）', () => {
    expect(indexCss).toMatch(/border-color:\s*var\(--color-gray-200/);
  });

  it('阴影刻度钉回 v3 的档位（v4 整体上移一档，旧 shadow 变 shadow-sm）', () => {
    expect(valueIn(shadows, 'sm')).toContain('0 1px 2px 0');
    expect(valueIn(shadows, 'DEFAULT')).toContain('0 1px 3px 0');
    expect(valueIn(shadows, 'md')).toContain('0 4px 6px -1px');
    expect(valueIn(shadows, 'lg')).toContain('0 10px 15px -3px');
    expect(valueIn(shadows, '2xl')).toContain('0 25px 50px -12px');
  });

  it('KpiCard 用的 hover:shadow-card-hover 真的存在（v3 起一直是空转类名）', () => {
    expect(valueIn(shadows, 'card-hover')).toContain('rgb(15 23 42');
  });

  it('rounded-sm 钉回 2px（v4 走 --radius-sm=4px 会把图例小方块磨圆）', () => {
    expect(valueIn(radii, 'sm')).toBe('0.125rem');
  });

  it('打印样式已从 Catalog 挪到全局样式表（否则 v4 下 catalog 整页上移 20px）', () => {
    expect(indexCss).toMatch(/\.print-hide\s*\{\s*display:\s*none/);
    expect(indexCss).toMatch(/\.print-show\s*\{\s*display:\s*block/);
    expect(indexCss).toContain('break-inside: avoid');
  });

  it('index.css 自带 :root 令牌块，补齐 v3 从未落地的运行时变量（72 个中声明 70 个）', () => {
    // 背景：v3 的 design-tokens.css 被 PostCSS 丢弃，index.css 里二十多条活规则引用的变量
    // 一直解析为空。补声明是「让已有样式恢复生效」，不是新增设计。
    const rootBlock = /@layer base\s*\{[\s\S]*?:root\s*\{([\s\S]*?)\n {2}\}/.exec(stripComments(indexCss));
    expect(rootBlock).toBeTruthy();
    const names = new Set([...(rootBlock?.[1] ?? '').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    // 每类抽一个代表：文字 / 背景 / 字号 / 间距 / 动效 / 层级 / 组件尺寸 / 布局 / 渐变 / 阴影
    for (const name of [
      '--text-primary',
      '--bg-secondary',
      '--border-color',
      '--font-size-base',
      '--space-4',
      '--duration-normal',
      '--easing-out',
      '--z-modal',
      '--btn-height-md',
      '--input-height-md',
      '--container-max-width',
      '--gradient-brand',
      '--shadow-card',
      '--radius-full',
    ]) {
      expect(names.has(name), name).toBe(true);
    }
  });

  it(':root 令牌块不碰 Tailwind 的保留命名空间（--color-* / --radius-sm 至 xl / --line-height-*）', () => {
    const rootBlock = /@layer base\s*\{[\s\S]*?:root\s*\{([\s\S]*?)\n {2}\}/.exec(stripComments(indexCss));
    const body = rootBlock?.[1] ?? '';
    // --color-* 由 tailwind.config.js 的 colors 提供，再声明一份就是两套值。
    expect(body).not.toMatch(/--color-[a-z0-9-]+\s*:/);
    // --radius-sm/md/lg/xl 与 theme 同名，声明了会盖掉 config 里钉回的 rounded-sm = 2px。
    for (const r of ['sm', 'md', 'lg', 'xl']) {
      expect(body, '--radius-' + r).not.toMatch(new RegExp('--radius-' + r + '\\s*:'));
    }
    // 行高：补 1.5 会让全站基线整体下移 2px，属独立排版评审，不混进这次改动。
    expect(body).not.toMatch(/--line-height-(normal|relaxed)\s*:/);
  });

  it('--font-family-sans 是完整字体栈，不是 var(--font-sans)', () => {
    // v4 的 theme 只出 --default-font-family，没有 --font-sans。写成 var(--font-sans)
    // 会解析为空 → html/body 的 font-family 整条失效 → 回退浏览器默认栈、字宽全变。
    const m = /--font-family-sans:\s*([^;]+);/.exec(stripComments(indexCss));
    expect(m).toBeTruthy();
    const value = m?.[1] ?? '';
    expect(value).not.toMatch(/var\(/);
    expect(value).toContain('Inter');
    expect(value).toContain('PingFang SC');
    expect(value.trim().endsWith('sans-serif')).toBe(true);
  });

  it('.dark 里重定义了同一批语义令牌（否则遗留的深色组件规则会读到浅色值）', () => {
    const darkBlock = /\.dark\s*\{([\s\S]*?)\n {2}\}/.exec(stripComments(indexCss));
    expect(darkBlock).toBeTruthy();
    const body = darkBlock?.[1] ?? '';
    expect(body).toMatch(/--text-primary:\s*#f1f5f9/);
    expect(body).toMatch(/--bg-secondary:\s*#0f172a/);
    expect(body).toMatch(/--border-color:\s*#1e293b/);
    expect(body).toMatch(/--shadow-card:/);
  });
});
