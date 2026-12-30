import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VolunteerInfo from './VolunteerInfo';

const get = vi.fn();
const post = vi.fn();
const success = vi.fn();
const error = vi.fn();

vi.mock('../api/client', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ success, error }) }));

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  success.mockReset();
  error.mockReset();
  get.mockResolvedValue([]);
  post.mockResolvedValue({});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const clickByText = (text: string) => {
  const btn = screen.getAllByRole('button').find((b) => (b.textContent || '').trim() === text);
  if (!btn) throw new Error('missing button: ' + text);
  fireEvent.click(btn);
};

describe('VolunteerInfo recommend/indicators', () => {
  it('recommend: no score -> toast only, no request', () => {
    render(<VolunteerInfo />);
    clickByText('中职推荐');
    clickByText('获取推荐');
    expect(error).toHaveBeenCalledWith('请输入中考总分');
    expect(post).not.toHaveBeenCalled();
  });

  it('recommend: submits score and renders rows with fallback note and empty major', async () => {
    post.mockResolvedValue({
      recommendations: [
        {
          school_id: 1,
          school_name: '市一中专',
          plan_type: '3+4',
          batch: '第一批',
          major_name: '数控技术',
          min_score: 420,
          diff: 30,
          school_avg: 415,
          fallback_year: 2025,
        },
        {
          school_id: 2,
          school_name: '第二职校',
          plan_type: '中职',
          batch: '第二批',
          major_name: '',
          min_score: 380,
          diff: -10,
          school_avg: null,
          fallback_year: null,
        },
      ],
    });
    render(<VolunteerInfo />);
    clickByText('中职推荐');
    fireEvent.change(screen.getByPlaceholderText('如 450'), { target: { value: '450' } });
    clickByText('获取推荐');

    await waitFor(() => expect(success).toHaveBeenCalledWith('中职推荐完成'));
    expect(post).toHaveBeenCalledWith('/volunteer/recommend', { year: '2026', score: 450 });
    expect(screen.getByText('市一中专')).toBeInTheDocument();
    expect(screen.getByText('回退到 2025 年数据')).toBeInTheDocument();
    expect(screen.getByText('当年数据')).toBeInTheDocument();
  });

  it('recommend: bare array response still renders', async () => {
    post.mockResolvedValue([
      {
        school_id: 9,
        school_name: '技师学院',
        plan_type: '中职',
        batch: '第三批',
        major_name: '机电',
        min_score: 350,
        diff: 40,
        school_avg: 340,
      },
    ]);
    render(<VolunteerInfo />);
    clickByText('中职推荐');
    fireEvent.change(screen.getByPlaceholderText('如 450'), { target: { value: '390' } });
    clickByText('获取推荐');
    await waitFor(() => expect(screen.getByText('技师学院')).toBeInTheDocument());
  });

  it('recommend: error message surfaces', async () => {
    post.mockRejectedValue(new Error('微服务未启动'));
    render(<VolunteerInfo />);
    clickByText('中职推荐');
    fireEvent.change(screen.getByPlaceholderText('如 450'), { target: { value: '400' } });
    clickByText('获取推荐');
    await waitFor(() => expect(error).toHaveBeenCalledWith('微服务未启动'));
  });

  it('indicators: auto loads on tab, null scores render placeholder', async () => {
    get.mockImplementation((url: string) => {
      if (url.startsWith('/volunteer/indicators')) {
        return Promise.resolve({
          rows: [
            {
              indicator_id: 1,
              school_name: '市一中',
              attr: '公办',
              junior_school: '小榄中学',
              quota: 3,
              indicator_score: 512,
              a_score: 500,
            },
            {
              indicator_id: 2,
              school_name: '市二中',
              attr: '公办',
              junior_school: '龙山中学',
              quota: 2,
              indicator_score: null,
              a_score: null,
            },
          ],
        });
      }
      return Promise.resolve([]);
    });
    render(<VolunteerInfo />);
    clickByText('指标分配');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/volunteer/indicators?year=2026'));
    await waitFor(() => expect(screen.getByText('小榄中学')).toBeInTheDocument());
    expect(screen.getAllByText('-').length).toBeGreaterThanOrEqual(2);
  });

  it('indicators: failure toasts and does not throw', async () => {
    get.mockImplementation((url: string) =>
      url.startsWith('/volunteer/indicators') ? Promise.reject(new Error('boom')) : Promise.resolve([]),
    );
    render(<VolunteerInfo />);
    clickByText('指标分配');
    await waitFor(() => expect(error).toHaveBeenCalledWith('加载指标分配失败'));
  });
});
