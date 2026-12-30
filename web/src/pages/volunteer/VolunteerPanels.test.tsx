import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VolunteerInfo from '../VolunteerInfo';

const get = vi.fn();
const post = vi.fn();
const success = vi.fn();
const error = vi.fn();

vi.mock('../../api/client', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));
vi.mock('../../components/ui/Toast', () => ({ useToast: () => ({ success, error }) }));

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  success.mockReset();
  error.mockReset();
  get.mockResolvedValue([]);
  post.mockResolvedValue({});
});

const clickTab = (label: string) => {
  const btn = screen.getAllByRole('button').find((b) => (b.textContent || '').trim() === label);
  if (!btn) throw new Error('missing tab: ' + label);
  fireEvent.click(btn);
};

describe('志愿填报改造后的行为', () => {
  it('A/B 类切换会换掉科目：B 类提交 phy/che，不再提交 his/pol', async () => {
    render(<VolunteerInfo />);
    // A 类默认四科
    expect(screen.getByLabelText('历史等级')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('计划类型'), { target: { value: 'B' } });
    expect(screen.getByLabelText('物理等级')).toBeInTheDocument();
    expect(screen.getByLabelText('化学等级')).toBeInTheDocument();
    expect(screen.queryByLabelText('历史等级')).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('如 585.5'), { target: { value: '500' } });
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '开始匹配') as HTMLElement);

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/volunteer/match', {
        year: '2026',
        planType: 'B',
        totalScore: 500,
        grades: { bio: 'A', geo: 'A', phy: 'A', che: 'A' },
      }),
    );
  });

  it('切年份按新值重新请求（修掉旧的「setState 后读闭包」假筛选）', async () => {
    get.mockResolvedValue([
      { score_id: 1, school_name: '纪念中学', attr: '公办', batch: '第一批', plan_type: 'A', min_score: 590 },
    ]);
    render(<VolunteerInfo />);
    clickTab('分数线');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/volunteer/scores?year=2026&type=A'));

    fireEvent.change(screen.getByLabelText('分数线年份'), { target: { value: '2025' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/volunteer/scores?year=2025&type=A'));
  });

  it('分数线和指标表都能就地搜索，不用整页翻', async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve(
        [
          { score_id: 1, school_name: '纪念中学', attr: '公办', batch: '第一批', plan_type: 'A', min_score: 590 },
          { score_id: 2, school_name: '华侨中学', attr: '公办', batch: '第一批', plan_type: 'A', min_score: 560 },
        ].filter(() => url.startsWith('/volunteer/scores')),
      ),
    );
    render(<VolunteerInfo />);
    clickTab('分数线');
    await screen.findByText('华侨中学');

    fireEvent.change(screen.getByPlaceholderText('搜索学校 / 校区'), { target: { value: '纪念' } });
    expect(screen.queryByText('华侨中学')).not.toBeInTheDocument();
    expect(screen.getByText('纪念中学')).toBeInTheDocument();
  });

  it('匹配结果全量列出，不再在 10 行处截断', async () => {
    const stable = Array.from({ length: 12 }, (_, i) => ({
      school_id: 100 + i,
      school_name: '学校' + (i + 1),
      batch: '第一批',
      plan_type: 'A',
      min_score: 560 + i,
      diff: i,
      prob: 50 + i,
    }));
    post.mockResolvedValue({ rush: [], stable, backup: [], grade_failed: [], has_c_grade: false, c_grade_note: '' });

    render(<VolunteerInfo />);
    fireEvent.change(screen.getByPlaceholderText('如 585.5'), { target: { value: '570' } });
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '开始匹配') as HTMLElement);

    await screen.findByText('学校12');
    expect(screen.getByText('学校1')).toBeInTheDocument();
  });
});
