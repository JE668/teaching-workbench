import { describe, expect, it } from 'vitest';
import { describeSyncState, formatSyncAge, isAuthExpiredError, type BiSyncSummary } from './renewalBi';

function summary(patch: Partial<BiSyncSummary> = {}): BiSyncSummary {
  return {
    status: 'succeeded',
    message: null,
    statMonth: '2026-12',
    reportId: 3,
    syncedAt: '2026-12-06 18:20:00',
    subjectRows: 352,
    studentRows: 233,
    durationMs: 688,
    ageMinutes: 12,
    hasSession: true,
    sessionSavedAt: '2026-12-06 18:00:00',
    running: false,
    ...patch,
  };
}

describe('formatSyncAge', () => {
  it('从未成功同步时明确说未同步，而不是显示 0 分钟', () => {
    expect(formatSyncAge(null)).toBe('未同步');
  });

  it('分钟、小时、天三档都读得懂', () => {
    expect(formatSyncAge(0.3)).toBe('刚刚');
    expect(formatSyncAge(12)).toBe('12 分钟前');
    expect(formatSyncAge(90)).toBe('1.5 小时前');
    expect(formatSyncAge(60 * 30)).toBe('1 天前');
  });
});

describe('describeSyncState', () => {
  it('没有会话时优先报未授权，因为这时候点同步一定失败', () => {
    expect(describeSyncState(summary({ hasSession: false, status: 'auth_expired' }))).toEqual({
      text: 'BI 未授权',
      tone: 'warn',
    });
  });

  it('正在跑的时候显示同步中，避免人以为没反应', () => {
    expect(describeSyncState(summary({ running: true })).text).toBe('同步中…');
  });

  it('授权过期与失败分别给出不同措辞', () => {
    expect(describeSyncState(summary({ status: 'auth_expired' })).text).toBe('BI 授权已过期');
    expect(describeSyncState(summary({ status: 'failed' })).text).toBe('上次同步失败');
  });

  it('超过一天降级为警告色，但文字仍说清多久以前', () => {
    expect(describeSyncState(summary({ ageMinutes: 60 * 26 }))).toEqual({ text: '续科/续生 1 天前', tone: 'warn' });
    expect(describeSyncState(summary({ ageMinutes: 30 }))).toEqual({ text: '续科/续生 30 分钟前', tone: 'ok' });
  });

  it('文字自带数据源名词，和业绩并列时不至于左边无从指认', () => {
    expect(describeSyncState(summary({ ageMinutes: 0 })).text).toBe('续科/续生 刚刚');
  });
});

describe('isAuthExpiredError', () => {
  it('同时认后端话术与状态码字样', () => {
    expect(isAuthExpiredError('BI 会话已过期，需要重新授权')).toBe(true);
    expect(isAuthExpiredError('请求失败（401）')).toBe(true);
    expect(isAuthExpiredError('本月行数波动 62%，疑似口径变化')).toBe(false);
  });
});
