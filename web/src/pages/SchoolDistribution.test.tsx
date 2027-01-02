import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SchoolDistribution from './SchoolDistribution';
import { renderWithProviders } from '../test/test-utils';
import { api } from '../api/client';
import type { SchoolDistribution as SchoolDistributionData } from '../lib/schoolDistribution';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'admin', role: 'admin' } }),
}));

vi.mock('../api/client', () => ({
  api: { get: vi.fn(), upload: vi.fn(), delete: vi.fn(), post: vi.fn() },
}));

const get = api.get as Mock;
const upload = api.upload as Mock;
const del = api.delete as Mock;

function makeDistribution(overrides: Partial<SchoolDistributionData> = {}): SchoolDistributionData {
  return {
    month: '2026-12',
    snapshotDate: '2026-12-18',
    reportId: 210,
    generatedAt: '2026-12-19T00:00:00.000Z',
    totals: {
      students: 30,
      enrolled: 40,
      schools: 2,
      managers: 3,
      peakGrade: { grade: '初三', students: 12 },
      topShare: 0.6,
      longTail: 1,
      largest: { school: '示例中学', students: 18 },
      rosterTotal: 300,
      penetration: 0.1,
      product: { oneOnOne: 20, oneToMany: 5, both: 5, classOnly: 0, personalizedAndClass: 0 },
      status: { active: 30, paused: 8, finished: 2 },
    },
    byGrade: [
      { grade: '初一', students: 8, roster: 100, rate: 0.08 },
      { grade: '初二', students: 10, roster: 100, rate: 0.1 },
      { grade: '初三', students: 12, roster: 100, rate: 0.12 },
    ],
    bySegment: [
      { segment: '小学', students: 0, roster: null, rate: null },
      { segment: '初中', students: 30, roster: 300, rate: 0.1 },
      { segment: '高中', students: 0, roster: null, rate: null },
    ],
    byProduct: [
      { product: '1对1', students: 20, share: 0.6667 },
      { product: '1对多', students: 5, share: 0.1667 },
      { product: '两者都有', students: 5, share: 0.1667 },
    ],
    byTier: [{ tier: '10-49人', schools: 2, students: 30 }],
    pareto: [
      { school: '示例中学', students: 18, cumulative: 18, cumulativeShare: 0.6 },
      { school: '另一中学', students: 12, cumulative: 30, cumulativeShare: 1 },
    ],
    schools: [
      {
        school: '示例中学',
        students: 18,
        enrolled: 25,
        byGrade: [4, 6, 8],
        segment: { 小学: 0, 初中: 18, 高中: 0 },
        product: { oneOnOne: 12, oneToMany: 3, both: 3, classOnly: 0, personalizedAndClass: 0 },
        managers: 2,
        roster: 200,
        rosterByGrade: [50, 50, 100],
        penetration: 0.09,
        share: 0.6,
        tier: '10-49人',
        newAmount: 12000,
        renewAmount: 8000,
        refundAmount: 2000,
        netAmount: 18000,
      },
      {
        school: '另一中学',
        students: 12,
        enrolled: 15,
        byGrade: [4, 4, 4],
        segment: { 小学: 0, 初中: 12, 高中: 0 },
        product: { oneOnOne: 8, oneToMany: 2, both: 2, classOnly: 0, personalizedAndClass: 0 },
        managers: 1,
        roster: null,
        rosterByGrade: null,
        penetration: null,
        share: 0.4,
        tier: '10-49人',
        newAmount: 0,
        renewAmount: 0,
        refundAmount: 0,
        netAmount: 0,
      },
    ],
    roster: {
      importedAt: '2026-12-19T00:00:00.000Z',
      file: '在校生人数.xlsx',
      schools: 1,
      missingSchools: ['另一中学'],
    },
    boss: { matched: 10, total: 12, syncedAt: '2026-12-12 18:45:30' },
    source: { register: true, status: true, boss: true, bossStudent: true },
    ...overrides,
  };
}

beforeEach(() => {
  get.mockReset();
  upload.mockReset();
  del.mockReset();
});

describe('SchoolDistribution', () => {
  it('展示在读学校分布关键指标、明细与来源说明', async () => {
    get.mockResolvedValue(makeDistribution());
    renderWithProviders(<SchoolDistribution />, { route: '/school-distribution' });

    expect(await screen.findByRole('heading', { name: '在读学校分布' })).toBeInTheDocument();
    expect(screen.getAllByText('在读学生').length).toBeGreaterThan(0);
    expect(screen.getByText('覆盖学校')).toBeInTheDocument();
    expect(screen.getAllByText('峰值年级').length).toBeGreaterThan(0);
    expect(screen.getAllByText('头部集中度').length).toBeGreaterThan(0);
    expect(screen.getAllByText('最大单校').length).toBeGreaterThan(0);
    expect(screen.getAllByText('渗透率').length).toBeGreaterThan(0);
    expect(screen.getAllByText('示例中学').length).toBeGreaterThan(0);
    expect(screen.getAllByText('TOP 15 学校').length).toBeGreaterThan(0);
    expect(screen.getAllByText('学校明细').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/BOSS 业绩按学生姓名匹配 10 \/ 12 名学生/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/另一中学/).length).toBeGreaterThan(0);
  });

  it('可按学校名搜索与学段筛选', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue(makeDistribution());
    renderWithProviders(<SchoolDistribution />, { route: '/school-distribution' });
    await screen.findByRole('heading', { name: '在读学校分布' });

    await user.type(screen.getByLabelText('搜索学校名'), '另一');
    await waitFor(() => {
      // 明细表只剩「另一中学」这一行，TOP 榜仍按全量展示
      const table = screen.getByRole('table');
      expect(table).not.toHaveTextContent('示例中学');
      expect(table).toHaveTextContent('另一中学');
    });
  });

  it('管理员可上传在校生 Excel 并重新加载', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue(
      makeDistribution({
        totals: { ...makeDistribution().totals, rosterTotal: null, penetration: null },
        roster: { importedAt: null, file: null, schools: 0, missingSchools: [] },
      }),
    );
    upload.mockResolvedValue({
      ok: true,
      schools: 1,
      file: '在校生人数.xlsx',
      info: { importedAt: '2026-12-19T00:00:00.000Z', file: '在校生人数.xlsx', schools: 1, missingSchools: [] },
    });
    renderWithProviders(<SchoolDistribution />, { route: '/school-distribution' });
    await screen.findByRole('heading', { name: '在读学校分布' });

    const input = screen.getByLabelText('选择在校生人数 Excel');
    await user.upload(
      input,
      new File(['x'], '在校生人数.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    );
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/已导入 1 所学校的在校生人数/)).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it('可快捷切换个性化/班课/个性化+班课筛选并带参请求', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue(makeDistribution());
    renderWithProviders(<SchoolDistribution />, { route: '/school-distribution' });
    await screen.findByRole('heading', { name: '在读学校分布' });
    expect(get).toHaveBeenCalledWith('/operations/school-distribution');

    await user.click(screen.getByRole('button', { name: '班课学生' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/operations/school-distribution?product=class'));
    expect(screen.getByRole('button', { name: '班课学生' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: '个性化+班课' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/operations/school-distribution?product=both'));

    await user.click(screen.getByRole('button', { name: '个性化学生' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/operations/school-distribution?product=personalized'));
  });
});
