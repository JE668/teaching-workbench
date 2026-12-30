import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ObservationV2List from './ObservationV2List';

const get = vi.fn();
const del = vi.fn();
const success = vi.fn();
const error = vi.fn();

vi.mock('../api/client', () => ({
  api: { get: (...a: unknown[]) => get(...a), delete: (...a: unknown[]) => del(...a) },
}));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ success, error }) }));

const row = (over: Record<string, unknown> = {}) => ({
  id: 1,
  formVersion: 'v2',
  teacherName: '王老师',
  topic: '分式方程',
  lessonType: 'new',
  observedAt: '2026-12-01',
  campus: '小榄龙山学习中心',
  subjectGroup: '数学科组',
  overallGrade: 'good',
  status: 'draft',
  totalScore: 86,
  report: '【总分】86',
  ...over,
});

const mount = () =>
  render(
    <MemoryRouter>
      <ObservationV2List />
    </MemoryRouter>,
  );

beforeEach(() => {
  get.mockReset();
  del.mockReset();
  success.mockReset();
  error.mockReset();
});

describe('ObservationV2List', () => {
  it('只请求新版表数据：带上 formVersion=v2 与页码', async () => {
    get.mockResolvedValue({ observations: [row()], pagination: { total: 1, totalPages: 1 } });
    mount();
    await waitFor(() => expect(screen.getByText('分式方程')).toBeInTheDocument());
    expect(get).toHaveBeenCalledWith('/observations?formVersion=v2&page=1');
  });

  it('总分显示为 N / 100，没有分数时显示「未评分」而不是 0', async () => {
    get.mockResolvedValue({
      observations: [row({ id: 1, topic: 'A', totalScore: 86 }), row({ id: 2, topic: 'B', totalScore: null })],
      pagination: { total: 2, totalPages: 1 },
    });
    mount();
    await waitFor(() => expect(screen.getByText('A')).toBeInTheDocument());
    expect(screen.getByText('86')).toBeInTheDocument();
    expect(screen.getByText('/ 100')).toBeInTheDocument();
    expect(screen.getByText('未评分')).toBeInTheDocument();
  });

  it('课型筛选写进查询参数', async () => {
    get.mockResolvedValue({ observations: [], pagination: { total: 0, totalPages: 1 } });
    mount();
    await waitFor(() => expect(screen.getByText('还没有新版听评课记录')).toBeInTheDocument());
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'review' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/observations?formVersion=v2&lessonType=review&page=1'));
  });

  it('删除需二次确认，确认后调 DELETE 并移除该行', async () => {
    get.mockResolvedValue({ observations: [row()], pagination: { total: 1, totalPages: 1 } });
    del.mockResolvedValue({ ok: true });
    mount();
    await waitFor(() => expect(screen.getByText('分式方程')).toBeInTheDocument());
    fireEvent.click(screen.getByTitle('删除'));
    await waitFor(() => expect(screen.getByText('删除')).toBeInTheDocument());
    fireEvent.click(screen.getByText('删除'));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/observations/1'));
    await waitFor(() => expect(screen.queryByText('分式方程')).toBeNull());
    expect(success).toHaveBeenCalledWith('已删除该听评课记录');
  });

  it('加载失败提示「加载听评课失败：…」', async () => {
    get.mockRejectedValue(new Error('后端挂了'));
    mount();
    await waitFor(() => expect(error).toHaveBeenCalledWith('加载听评课失败：后端挂了'));
  });
});
