import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 回归：sw.js 里 IMMUTABLE 的正则曾经多写了一个分号（$;/），导致带哈希的静态资源
// 永远不命中缓存优先分支。这里直接读源文件里那条正则，确认它真的能匹配。
const source = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8');

function immutableRegex(): RegExp {
  const line = source.split('\n').find((l) => l.startsWith('const IMMUTABLE = '));
  if (!line) throw new Error('sw.js 里找不到 IMMUTABLE 正则');
  const literal = line.slice('const IMMUTABLE = '.length).replace(/;\s*$/, '');
  const match = literal.match(/^\/(.+)\/([a-z]*)$/);
  if (!match) throw new Error('IMMUTABLE 不是可解析的正则字面量：' + literal);
  return new RegExp(match[1], match[2]);
}

describe('service worker 的静态资源缓存规则', () => {
  it('带哈希的构建产物 / 图标 / manifest 命中缓存优先', () => {
    const re = immutableRegex();
    for (const path of [
      '/assets/index-a1b2c3d4.js',
      '/assets/index-a1b2c3d4.css',
      '/icon-192.png',
      '/apple-touch-icon.png',
      '/manifest.webmanifest',
    ]) {
      expect(re.test(path), path).toBe(true);
    }
  });

  it('API、上传文件、页面导航和根路径不会被当成不可变资源缓存', () => {
    const re = immutableRegex();
    for (const path of ['/api/renewal/reports', '/uploads/a.png', '/', '/renewal', '/index.html', '/sw.js']) {
      expect(re.test(path), path).toBe(false);
    }
  });

  it('缓存版本已升版，能清掉旧的 index.html 缓存', () => {
    expect(source).toContain("const CACHE = 'tw-static-v3'");
  });
});
