import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const indexCss = read('src/index.css');
const tokensCss = read('src/styles/design-tokens.css');
// 直接读配置源码而不是 import：tsconfig 的 include 只有 src，导入 .js 配置会让 tsc 报 TS7016
const configSrc = read('tailwind.config.js');

/** 去掉注释，避免把说明文字里的 @import 当成真的导入语句 */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** 取 @layer base 之前（也就是全局层）的 @import 语句 */
function topLevelImports(css: string): string[] {
  const head = stripComments(css).split('@layer')[0];
  return [...head.matchAll(/@import\s+['"]([^'"]+)['"]/g)].map(m => m[1]);
}

/** 取配置里某一段（boxShadow / borderRadius）的源码文本 */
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

describe('Tailwind 4 迁移的护栏', () => {
  it('不加载 design-tokens.css —— 那份变量表里有自引用别名，一旦生效会静默清空全站底色', () => {
    // 历史：v3 时代 index.css 把 @import 写在 @tailwind 指令之后，CSS 规范下非法，
    // PostCSS 直接丢弃，所以那份变量表从未进过产物。v4 里如果"顺手修好 import 顺序"，
    // 会激活 --bg-secondary: var(--bg-secondary) 这类自引用（解析为空）→ body 底色失效。
    expect(topLevelImports(indexCss)).not.toContain('./styles/design-tokens.css');
    expect(stripComments(indexCss)).not.toMatch(/@import\s+['"]\.\/styles\/design-tokens\.css/);

    // 而文件本身确实还留着那些自引用别名，所以"不加载"是当前唯一安全的做法。
    // 哪天有人把别名改成真实值，这条会失败，提醒他可以把 import 加回来了。
    expect(tokensCss).toMatch(/--bg-secondary:\s*var\(--bg-secondary\)/);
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
});
