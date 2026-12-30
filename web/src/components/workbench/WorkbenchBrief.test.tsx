import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import WorkbenchBrief from './WorkbenchBrief';
import type { WorkbenchDigest } from '../../lib/workbench';

/**
 * 首页「今日经营」这块只做三件事：把数摆出来、把要盯的人排在前面、拉不到就整块消失。
 * 首页的主人是课后回访，这块不能红着脸把整页拖垮。
 */

const fetchWorkbench = vi.fn();
vi.mock('../../lib/workbench', () => ({
  fetchWorkbench: (...args: unknown[]) => fetchWorkbench(...args),
}));

function digest(overrides: Partial<WorkbenchDigest> = {}): WorkbenchDigest {
  return {
    today: '2026-12-12',
    report: {
      reportId: 4,
      statMonth: '2026-12',
      centerName: '小榄龙山学习中心',
      uploadedAt: '2026-12-07 09:00:00',
      biSyncedAt: '2026-12-11 08:30:00',
    },
    freshness: { latestSyncAt: '2026-12-11 08:30:00', tables: [], emptyTables: [] },
    renew: { base: 220, renewed: 134, rate: 60.909, purpleStudents: 0, greenStudents: 96 },
    cash: { total: 319400, task: 320000, completion: 99.81, renewedStudents: 134, perfSource: 'live' },
    consume: { sessions: 310, students: 230, hours: 634.3 },
    teaching: { ready: 3, total: 4, blocks: [] },
    teacherWatch: [],
    managerWatch: [],
    todos: [],
    alerts: [],
    ...overrides,
  };
}

beforeEach(() => {
  fetchWorkbench.mockReset();
});

describe('WorkbenchBrief', () => {
  it('四块数摆在一行：续生率、现金流、本月辅导、教学环节', async () => {
    fetchWorkbench.mockResolvedValue(digest());
    renderWithProviders(<WorkbenchBrief />);

    await waitFor(() => expect(screen.getByText('今日经营')).toBeInTheDocument());
    expect(screen.getByText('2026-12-12 · 小榄龙山学习中心')).toBeInTheDocument();
    expect(screen.getByText('2026-12 续生率')).toBeInTheDocument();
    expect(screen.getByText('60.91%')).toBeInTheDocument();
    expect(screen.getByText('已续 134 / 220 人')).toBeInTheDocument();
    expect(screen.getByText('31.94 万')).toBeInTheDocument();
    expect(screen.getByText('目标 32.00 万 · 达成 99.81%')).toBeInTheDocument();
    expect(screen.getByText('310 节')).toBeInTheDocument();
    expect(screen.getByText('230 人 · 634.3 h')).toBeInTheDocument();
    expect(screen.getByText('3 / 4')).toBeInTheDocument();
    expect(screen.getByText('2026-12-11 08:30:00')).toBeInTheDocument();
  });

  it('待办带数量与跳转：点「未续」去续费漏斗，点断档去经营看板', async () => {
    fetchWorkbench.mockResolvedValue(
      digest({
        todos: [
          {
            key: 'not-renewed',
            title: '还有 86 人没续',
            detail: '点开看是谁、剩多少课时',
            count: 86,
            href: '/renewal?view=funnel',
            tone: 'warning',
          },
          {
            key: 'idle',
            title: '23 人课时还在但没排课',
            detail: '排课断了，续费前先把课上起来',
            count: 23,
            href: '/operations?view=business#biz-plan',
            tone: 'danger',
          },
        ],
      }),
    );
    renderWithProviders(<WorkbenchBrief />);

    const notRenewed = await screen.findByText('还有 86 人没续');
    expect(notRenewed.closest('a')).toHaveAttribute('href', '/renewal?view=funnel');
    expect(screen.getByText('23').closest('a')).toHaveAttribute('href', '/operations?view=business#biz-plan');
  });

  it('没有要盯的人时给一句安心话，不摆一张空表', async () => {
    fetchWorkbench.mockResolvedValue(digest());
    renderWithProviders(<WorkbenchBrief />);

    expect(await screen.findByText(/这个月暂时没有要盯的人/)).toBeInTheDocument();
  });

  it('提醒条带链接时可点，不带链接时是纯文字', async () => {
    fetchWorkbench.mockResolvedValue(
      digest({
        alerts: [
          {
            key: 'no-plan',
            text: '还没有排课快照：断档与结课预警要靠它。',
            tone: 'info',
            href: '/operations?view=business#biz-plan',
          },
          { key: 'bi-empty', text: '这个月没有续科 / 续生明细。', tone: 'warning' },
        ],
      }),
    );
    renderWithProviders(<WorkbenchBrief />);

    const linked = await screen.findByText('还没有排课快照：断档与结课预警要靠它。');
    expect(linked.closest('a')).toHaveAttribute('href', '/operations?view=business#biz-plan');
    const plain = screen.getByText('这个月没有续科 / 续生明细。');
    expect(plain.closest('a')).toBeNull();
  });

  it('接口挂了就整块不渲染，首页照旧', async () => {
    fetchWorkbench.mockRejectedValue(new Error('boom'));
    const { container } = renderWithProviders(<WorkbenchBrief />);

    await waitFor(() => expect(fetchWorkbench).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('没有批次时说清楚去哪儿建，不显示一排 0', async () => {
    fetchWorkbench.mockResolvedValue(
      digest({
        report: null,
        renew: null,
        cash: null,
        consume: null,
        teaching: null,
        freshness: { latestSyncAt: null, tables: [], emptyTables: [] },
        alerts: [{ key: 'no-report', text: '还没有上传任何续费统计表。', tone: 'warning', href: '/renewal/upload' }],
      }),
    );
    renderWithProviders(<WorkbenchBrief />);

    expect(await screen.findByText(/还没有批次：去「续费数据接入」/)).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(4);
  });
});
