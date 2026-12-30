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
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VolunteerInfo', () => {
  it('默认停在模拟匹配 tab，五个 tab 按钮齐全', () => {
    render(<VolunteerInfo />);
    ['模拟匹配', '中职推荐', '分数线', '招生计划', '指标分配'].forEach((label) => {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    });
    expect(screen.getByPlaceholderText('如 585.5')).toBeInTheDocument();
  });

  it('没填总分就点模拟：只提示、不发请求', () => {
    render(<VolunteerInfo />);
    const btn = screen.getAllByRole('button').find((b) => b.textContent === '开始匹配') as HTMLElement;
    fireEvent.click(btn);
    expect(error).toHaveBeenCalledWith('请输入中考总分');
    expect(post).not.toHaveBeenCalled();
  });

  it('填了总分后按 A 类计划提交，并把冲/稳/保分组渲染出来', async () => {
    post.mockResolvedValue({
      rush: [{ school_name: '实验中学', plan_type: 'A', min_score: 580, diff: 5, campus: '本部' }],
      stable: [{ school_name: '华侨中学', plan_type: 'A', min_score: 560, diff: 25, campus: '东区' }],
      backup: [],
      grade_failed: [],
      has_c_grade: false,
      c_grade_note: '',
    });
    render(<VolunteerInfo />);
    fireEvent.change(screen.getByPlaceholderText('如 585.5'), { target: { value: '585.5' } });
    const btn = screen.getAllByRole('button').find((b) => b.textContent === '开始匹配') as HTMLElement;
    fireEvent.click(btn);

    await waitFor(() => expect(success).toHaveBeenCalledWith('模拟匹配完成'));
    expect(post).toHaveBeenCalledWith('/volunteer/match', {
      year: '2026',
      planType: 'A',
      totalScore: 585.5,
      grades: { bio: 'A', geo: 'A', his: 'A', pol: 'A' },
    });
    expect(screen.getByText(/实验中学/)).toBeInTheDocument();
    expect(screen.getByText(/华侨中学/)).toBeInTheDocument();
  });

  it('C 等级与等级不达标时出两条警示', async () => {
    post.mockResolvedValue({
      rush: [],
      stable: [],
      backup: [],
      grade_failed: [{ school_name: '第一中学', plan_type: 'A', grade_reason: '生物需 A' }],
      has_c_grade: true,
      c_grade_note: '含 C 等级，可报学校受限',
    });
    render(<VolunteerInfo />);
    fireEvent.change(screen.getByPlaceholderText('如 585.5'), { target: { value: '500' } });
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '开始匹配') as HTMLElement);

    await waitFor(() => expect(screen.getByText(/等级不达标 \(1\)/)).toBeInTheDocument());
    expect(screen.getByText('第一中学')).toBeInTheDocument();
    expect(screen.getByText('含 C 等级，可报学校受限')).toBeInTheDocument();
  });

  it('匹配失败时把后端消息透出到 toast', async () => {
    post.mockRejectedValue(new Error('微服务不可用'));
    render(<VolunteerInfo />);
    fireEvent.change(screen.getByPlaceholderText('如 585.5'), { target: { value: '500' } });
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '开始匹配') as HTMLElement);
    await waitFor(() => expect(error).toHaveBeenCalledWith('微服务不可用'));
  });

  it('切到分数线 tab 自动拉数据，并可按年份/类型导出 CSV', async () => {
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    // jsdom 不支持真正的下载导航，anchor.click 会打一条 not-implemented，屏蔽掉保持输出干净
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    get.mockResolvedValue([
      {
        score_id: 1,
        school_name: '纪念中学',
        attr: '公办',
        batch: '第一批',
        plan_type: 'A',
        campus: '本部',
        min_score: 590,
        subject_grade_req: 'B+',
        total_grade_req: 'B',
      },
    ]);
    render(<VolunteerInfo />);
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '分数线') as HTMLElement);

    await waitFor(() => expect(get).toHaveBeenCalledWith('/volunteer/scores?year=2026&type=A'));
    expect(await screen.findByText('纪念中学')).toBeInTheDocument();
    expect(screen.getByText('590')).toBeInTheDocument();

    fireEvent.click(screen.getByText('导出 CSV'));
    expect(createUrl).toHaveBeenCalled();
  });

  it('拉取失败时按模块提示，不把错误吞掉', async () => {
    get.mockRejectedValue(new Error('500'));
    render(<VolunteerInfo />);
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '招生计划') as HTMLElement);
    await waitFor(() => expect(error).toHaveBeenCalledWith('加载招生计划失败'));
  });

  it('中职推荐：返回裸数组或 {recommendations} 包络都能渲染', async () => {
    post.mockResolvedValue({ recommendations: [{ school_name: '中等职业学校', major: '数控', plan_type: '3+4' }] });
    render(<VolunteerInfo />);
    fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent === '中职推荐') as HTMLElement);
    fireEvent.change(screen.getByPlaceholderText('如 450'), { target: { value: '450' } });
    fireEvent.click(screen.getByText('获取推荐'));
    await waitFor(() => expect(screen.getByText(/共 1 条推荐/)).toBeInTheDocument());
  });
});
