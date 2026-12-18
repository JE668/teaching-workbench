import { describe, it, expect } from 'vitest';
import { safeLoginRedirect } from './authRedirect';

describe('登录后回跳地址', () => {
  it('保留站内路径、查询串和锚点', () => {
    expect(safeLoginRedirect('/renewal?tab=action#today')).toBe('/renewal?tab=action#today');
  });
  it('拒绝外链、协议相对链接和登录页自身', () => {
    expect(safeLoginRedirect('https://evil.example')).toBe('/');
    expect(safeLoginRedirect('//evil.example/x')).toBe('/');
    expect(safeLoginRedirect('/login?next=/x')).toBe('/');
    expect(safeLoginRedirect(null)).toBe('/');
  });
});
