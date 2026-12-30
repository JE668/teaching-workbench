import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const sourcesMock = vi.fn();
vi.mock('../../lib/renewalBi', async () => {
  const actual = await vi.importActual<typeof import('../../lib/renewalBi')>('../../lib/renewalBi');
  return { ...actual, fetchRenewalSources: (...args: unknown[]) => sourcesMock(...args) };
});

import SourceStrip from './SourceStrip';
import type { RenewalSources } from '../../lib/renewalBi';

function reply(overrides: Partial<{ complete: boolean; teaching: 'ok' | 'empty' }> = {}) {
  const teaching = overrides.teaching ?? 'ok';
  return {
    month: '2026-12',
    reportId: 210,
    complete: overrides.complete ?? teaching === 'ok',
    sources: [
      {
        key: 'bi',
        label: 'BI 续费底表',
        state: 'ok',
        status: 'succeeded',
        syncedAt: new Date(Date.now() - 5 * 60000).toISOString(),
        rows: 364,
        detail: '364 科次 / 236 名学生',
        hasSession: true,
      },
      {
        key: 'boss',
        label: 'BOSS 个人业绩',
        state: 'ok',
        status: 'succeeded',
        syncedAt: new Date(Date.now() - 70 * 60000).toISOString(),
        rows: 220,
        detail: '220 条 · ¥3,597,234',
        hasSession: true,
      },
      teaching === 'ok'
        ? {
            key: 'teaching',
            label: '教学平台 3S',
            state: 'ok',
            status: 'succeeded',
            syncedAt: null,
            rows: 521,
            detail: '1 块（课堂反馈 / 个辅方案 / 课前备课 / 阶段评估）',
            hasSession: true,
          }
        : {
            key: 'teaching',
            label: '教学平台 3S',
            state: 'empty',
            status: null,
            syncedAt: null,
            rows: 0,
            detail: '这个月还没同步，去经营看板点「从教学平台同步」',
            hasSession: false,
          },
    ],
  };
}

function renderStrip() {
  return render(
    <MemoryRouter>
      <SourceStrip month="2026-12" />
    </MemoryRouter>,
  );
}

describe('SourceStrip 三源状态', () => {
  beforeEach(() => {
    sourcesMock.mockReset();
  });

  it('三源齐：三个名字都在，不提示去补', async () => {
    sourcesMock.mockResolvedValue(reply());
    renderStrip();
    expect(await screen.findByText('BI 续费底表')).toBeInTheDocument();
    expect(screen.getByText('BOSS 个人业绩')).toBeInTheDocument();
    expect(screen.getByText('教学平台 3S')).toBeInTheDocument();
    expect(screen.queryByText(/去数据同步中心/)).toBeNull();
  });

  it('缺 teaching：点名这块没同步，并给补齐入口', async () => {
    sourcesMock.mockResolvedValue(reply({ complete: false, teaching: 'empty' }));
    renderStrip();
    expect(await screen.findByText(/这个月还没同步/)).toBeInTheDocument();
    expect(screen.getByText(/去数据同步中心/)).toBeInTheDocument();
  });

  it('自动同步没跑过但库里有 Excel 数，状态条说「库里 N 行」', async () => {
    const data = reply({ complete: false, teaching: 'empty' }) as unknown as RenewalSources;
    data.sources[2] = { ...data.sources[2], localRows: 521 };
    sourcesMock.mockResolvedValue(data);
    renderStrip();
    expect(await screen.findByText('库里 521 行')).toBeInTheDocument();
  });

  it('请求失败整条不显示，不占位', async () => {
    sourcesMock.mockRejectedValue(new Error('boom'));
    const { container } = renderStrip();
    await waitFor(() => expect(sourcesMock).toHaveBeenCalled());
    // 等 catch 分支的状态更新落地，否则会以 act 警告的形式泄漏到别的用例
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.textContent).toBe('');
  });
});
