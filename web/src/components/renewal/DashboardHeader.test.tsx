import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import DashboardHeader, { type DashboardViewKey } from './DashboardHeader';
import { describeImportIssue } from '../../lib/renewalWarnings';

const noop = (_view: DashboardViewKey) => {};

function renderHeader(overrides: Partial<Parameters<typeof DashboardHeader>[0]> = {}) {
  return render(
    <MemoryRouter>
      <DashboardHeader
        view="teacher"
        onViewChange={noop}
        labelOf={view => view}
        uploadedAt="2026-12-06 07:36:21"
        warningCount={153}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

describe('DashboardHeader 视图导航', () => {
  const labels: Record<DashboardViewKey, string> = {
    teacher: '教师统计', group: '科组对比', manager: '现金流', funnel: '续生率', risk: '风险清单',
    deposit: '预存', panorama: '续费全景', window: '续费窗口', subject: '续科率', recon: '业绩对账',
    plan: '计划 vs 实际', followup: '流失预警', capacity: '产能预测', action: '今日行动',
  };

  it('主标签放今日行动与五个决策视图，过程表收进「更多分析」', async () => {
    const user = userEvent.setup();
    renderHeader({ view: 'funnel', labelOf: key => labels[key] });
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['今日行动', '续生率', '续科率', '现金流', '流失预警', '产能预测']);

    await user.click(screen.getByRole('button', { name: /更多分析/ }));
    expect(screen.getAllByRole('menuitemradio').map(item => item.textContent)).toEqual([
      '预存', '续费全景', '续费窗口', '教师统计', '科组对比', '业绩对账', '计划 vs 实际',
    ]);
  });

  it('点菜单项切到对应视图，并把当前视图显示在触发按钮上', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    const { rerender } = renderHeader({ view: 'funnel', labelOf: key => labels[key], onViewChange });

    await user.click(screen.getByRole('button', { name: /更多分析/ }));
    await user.click(screen.getByRole('menuitemradio', { name: '预存' }));
    expect(onViewChange).toHaveBeenCalledWith('deposit');

    rerender(
      <MemoryRouter>
        <DashboardHeader view="deposit" onViewChange={onViewChange} labelOf={key => labels[key]} />
      </MemoryRouter>,
    );
    // 停在过程表时，触发按钮本身就是当前位置，不能五个主标签全灰
    expect(screen.getByRole('button', { name: /预存/ })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('DashboardHeader 导入警告气泡', () => {
  it('把 153 条警告拆成按类型分组的影响说明', async () => {
    const user = userEvent.setup();
    renderHeader({
      warningGroups: [
        { severity: 'warning', errorType: 'formula_cache_missing', count: 152 },
        { severity: 'warning', errorType: 'summary_detail_mismatch', count: 1 },
      ],
    });

    await user.click(screen.getByRole('button', { name: /含 153 条警告/ }));

    // 每类都要说清「是什么」和「影响什么」，不能只给一个总数
    expect(screen.getByText('公式没有缓存值')).toBeInTheDocument();
    expect(screen.getByText(/这些单元格按空值导入/)).toBeInTheDocument();
    expect(screen.getByText('小计与明细之和对不上')).toBeInTheDocument();
    expect(screen.getByText(/看板以明细为准/)).toBeInTheDocument();
    expect(screen.getByText('152')).toBeInTheDocument();
  });

  it('超过三类时折叠成「另有 N 类」，不把气泡撑爆', async () => {
    const user = userEvent.setup();
    renderHeader({
      warningGroups: [
        { severity: 'warning', errorType: 'formula_cache_missing', count: 100 },
        { severity: 'warning', errorType: 'summary_detail_mismatch', count: 20 },
        { severity: 'warning', errorType: 'grid_truncated', count: 5 },
        { severity: 'warning', errorType: 'parse_error', count: 3 },
        { severity: 'warning', errorType: 'formula_error', count: 2 },
      ],
    });

    await user.click(screen.getByRole('button', { name: /含 153 条警告/ }));

    expect(screen.getByText('公式没有缓存值')).toBeInTheDocument();
    expect(screen.getByText(/另有 2 类问题、共 5 条/)).toBeInTheDocument();
    expect(screen.queryByText('解析异常')).not.toBeInTheDocument();
  });

  it('未知类型原样展示，不吞掉问题', async () => {
    const user = userEvent.setup();
    renderHeader({
      warningGroups: [{ severity: 'warning', errorType: 'brand_new_problem', count: 2 }],
    });

    await user.click(screen.getByRole('button', { name: /含 153 条警告/ }));
    expect(screen.getByText('brand_new_problem')).toBeInTheDocument();
  });

  it('已知类型有文案，未知类型回落到机器码', () => {
    expect(describeImportIssue('formula_cache_missing').label).toBe('公式没有缓存值');
    expect(describeImportIssue('brand_new_problem').label).toBe('brand_new_problem');
  });
});
