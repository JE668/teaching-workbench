import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OpportunityWindowsCard from './OpportunityWindowsCard';
import { renderWithProviders } from '../../test/test-utils';
import { api } from '../../api/client';
import type { OpsOpportunityBoard } from '../../lib/operations';

vi.mock('../../api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), request: vi.fn(), upload: vi.fn(), delete: vi.fn() },
}));
const get = api.get as Mock;

function fixture(): OpsOpportunityBoard {
  return {
    today: '2026-12-19',
    month: '2026-12',
    hints: [
      {
        key: 'weeklyPlan',
        title: '周均无排课名单',
        eyebrow: '周日 24:00 截止 · 还剩 1 天',
        value: 7,
        unit: '名学生',
        summary: '上周在分母的 20 名学生中，7 人本周排课快照还没有正课时记录。',
        detail: '按学生 ID 做差集。',
        tone: 'urgent',
        view: 'weekly',
        to: null,
        actionLabel: '查看周均无排课',
      },
      {
        key: 'renewTwelveHour',
        title: '续科 12 小时窗口',
        eyebrow: '月度快照 · 剩余 ≤12h',
        value: 3,
        unit: '个科次',
        summary: '2026-12 续科率统计 9 个科次中，3 个剩余小时 ≤12h。',
        detail: '系统按数据原值展示。',
        tone: 'urgent',
        view: null,
        to: '/renewal?view=window',
        actionLabel: '看续费窗口',
      },
      {
        key: 'service3s',
        title: '教学服务 3S 待补',
        eyebrow: '2026-12 · 1 块待同步',
        value: null,
        unit: '项次',
        summary: '有 3 块还没取到数：个辅方案、阶段评估、课前备课。',
        detail: '只用来排优先级。',
        tone: 'muted',
        view: 'service3s',
        to: null,
        actionLabel: '查看 3S 明细',
      },
      {
        key: 'monthEnd',
        title: '月底停课与激活复核',
        eyebrow: '月度统计 · 12-31 截止 · 还剩 12 天',
        value: 2,
        unit: '科次新增停课',
        summary: '本月新增停课 2 科次、停课激活 1 科次、新增结课 1 科次。',
        detail: '月底前核对仍在停课名单。',
        tone: 'normal',
        view: null,
        to: null,
        actionLabel: null,
      },
    ],
  };
}

beforeEach(() => {
  get.mockReset();
});

describe('OpportunityWindowsCard', () => {
  it('展示四个窗口、待办量和截止日，点击可在经营看板内切换或跳续费窗口', async () => {
    get.mockResolvedValue({ board: fixture() });
    const onOpenView = vi.fn();
    renderWithProviders(<OpportunityWindowsCard onOpenView={onOpenView} />);
    expect(await screen.findByTestId('opportunity-windows')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/operations/opportunity-windows');

    const weekly = screen.getByTestId('window-weeklyPlan');
    expect(within(weekly).getByText('7')).toBeInTheDocument();
    expect(within(weekly).getByText(/还剩 1 天/)).toBeInTheDocument();
    await userEvent.click(within(weekly).getByRole('button', { name: /查看周均无排课/ }));
    expect(onOpenView).toHaveBeenCalledWith('weekly');

    const service = screen.getByTestId('window-service3s');
    expect(within(service).getByText('待同步')).toBeInTheDocument();
    await userEvent.click(within(service).getByRole('button', { name: /查看 3S 明细/ }));
    expect(onOpenView).toHaveBeenCalledWith('service3s');

    expect(screen.getByRole('link', { name: /看续费窗口/ })).toHaveAttribute('href', '/renewal?view=window');
    expect(screen.getByTestId('window-monthEnd')).toHaveTextContent('2科次新增停课');
  });

  it('接口失败时不渲染，也不挡住下面的经营总览', async () => {
    get.mockRejectedValue(new Error('接口暂不可用'));
    renderWithProviders(<OpportunityWindowsCard />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId('opportunity-windows')).not.toBeInTheDocument();
  });
});
