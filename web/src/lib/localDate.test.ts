import { describe, expect, it } from 'vitest';
import { localDateKey, localDaysAgoKey, localStamp, startOfLocalDay } from './localDate';

describe('localDate 本地自然日口径', () => {
  it('凌晨 00:30 仍算当天，不会退到 UTC 的前一天', () => {
    const early = new Date(2026, 0, 1, 0, 30);
    expect(localDateKey(early)).toBe('2026-01-01');
    expect(localDaysAgoKey(0, early)).toBe('2026-01-01');
  });

  it('近 N 天按自然日回退，跨月正确', () => {
    const now = new Date(2026, 2, 1, 7, 59);
    expect(localDaysAgoKey(1, now)).toBe('2026-02-28');
    expect(localDaysAgoKey(30, now)).toBe('2026-01-30');
  });

  it('localStamp 写本地日期与时分，凌晨也不掉到前一天', () => {
    expect(localStamp(new Date(2026, 11, 25, 9, 5))).toBe('2026-12-25 09:05');
    expect(localStamp(new Date(2026, 0, 1, 0, 3))).toBe('2026-01-01 00:03');
  });

  it('startOfLocalDay 落在本地零点', () => {
    const start = new Date(startOfLocalDay(new Date(2026, 5, 15, 23, 10)));
    expect([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours()]).toEqual([2026, 5, 15, 0]);
  });
});
