import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ObservationV2Edit from './ObservationV2Edit';
import { renderWithProviders } from '../test/test-utils';
import { api } from '../api/client';
import { emptyObservationV2Items } from '@shared/observationV2.js';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    downloadFile: vi.fn(),
    streamPost: vi.fn(),
    getToken: vi.fn(() => 'test-token'),
  },
}));

// 草稿同步走 SSE，单测里没有服务端可连：换成空实现，其余逻辑照常跑
vi.mock('../hooks/useObservationDraftSync', () => ({
  useObservationDraftSync: () => ({
    connected: true,
    peerCount: 0,
    markLocalEdit: () => undefined,
    clearRemote: () => undefined,
  }),
}));

const get = api.get as Mock;
const post = api.post as Mock;
const put = api.put as Mock;
const patch = api.patch as Mock;
const streamPost = api.streamPost as Mock;

const RECORD = {
  id: 5,
  teacherId: 3,
  teacherName: '王老师',
  topic: '分式方程',
  lessonType: 'new',
  observedAt: '2026-12-01',
  grade: '初二',
  subject: '数学',
  subjectGroup: '数学科组',
  campus: '小榄龙山学习中心',
  studentName: '基础中等',
  classNotes: '导入用错题切入。',
  overallGrade: 'good',
  status: 'draft',
  teacherReply: '',
  formVersion: 'v2',
  scoreItems: [
    { score: 9, comment: '导入自然' },
    { score: 30, comment: '推导清楚' },
    { score: null, comment: '' },
    { score: null, comment: '' },
    { score: null, comment: '' },
    { score: null, comment: '' },
    { score: null, comment: '' },
    { score: null, comment: '' },
  ],
  totalScore: 39,
  report: '【亮点记录】\n导入好\n\n【待优化点 / 建议】\n多练\n\n【总分】39',
  reportAt: null,
};

function renderNew() {
  return renderWithProviders(<ObservationV2Edit />, { route: '/observations-v2/new', path: '/observations-v2/new' });
}
function renderExisting() {
  return renderWithProviders(<ObservationV2Edit />, { route: '/observations-v2/5', path: '/observations-v2/:id' });
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  get.mockImplementation(async (path: string) =>
    path === '/teachers' ? { teachers: [{ id: 3, name: '王老师' }] } : { observation: RECORD },
  );
  post.mockResolvedValue({ observation: { id: 9 } });
  put.mockResolvedValue({ observation: { id: 5 } });
  patch.mockResolvedValue({ observation: { id: 5 } });
});

describe('ObservationV2Edit：评分表即事实源', () => {
  it('新建页校区默认「小榄龙山学习中心」，8 个板块全部列出并显示满分', async () => {
    renderNew();
    await screen.findByText('评分表');
    expect((screen.getByDisplayValue('小榄龙山学习中心') as HTMLInputElement).value).toBe('小榄龙山学习中心');
    for (const label of [
      '课堂导入',
      '指导建构 · 知识精讲',
      '指导建构 · 精准突破',
      '内化新知',
      '教学语言',
      '课堂氛围',
      '板书设计',
      '教学创新',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText('满分 35')).toBeInTheDocument();
  });

  it('改一个板块的分数，总分立刻跟着变（不另外维护总分 state）', async () => {
    const user = userEvent.setup();
    renderNew();
    await screen.findByText('评分表');
    const inputs = screen.getAllByPlaceholderText('—') as HTMLInputElement[];
    await user.type(inputs[0], '8');
    await waitFor(() => expect(screen.getByText('8')).toBeInTheDocument());
    await user.type(inputs[1], '30');
    await waitFor(() => expect(screen.getByText('38')).toBeInTheDocument());
  });

  it('分数不能超出该板块满分（这里是 10 分板块）', async () => {
    const user = userEvent.setup();
    renderNew();
    await screen.findByText('评分表');
    const inputs = screen.getAllByPlaceholderText('—') as HTMLInputElement[];
    await user.type(inputs[0], '99');
    await waitFor(() => expect((inputs[0] as HTMLInputElement).value).toBe('10'));
  });

  it('没有任何分数与评语时，导出 Word 按钮不可点', async () => {
    renderNew();
    await screen.findByText('评分表');
    expect(screen.getByRole('button', { name: /导出 Word/ })).toBeDisabled();
  });

  it('保存时把 formVersion=v2 与结构化 scoreItems 一起提交，正文走 PATCH 单独落库', async () => {
    const user = userEvent.setup();
    renderNew();
    await screen.findByText('评分表');
    await user.type(screen.getByPlaceholderText('如：分式方程的解法'), '分式方程');
    const inputs = screen.getAllByPlaceholderText('—') as HTMLInputElement[];
    await user.type(inputs[1], '33');
    await user.click(screen.getByRole('button', { name: /保存记录/ }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [url, body] = post.mock.calls[0] as [string, any];
    expect(url).toBe('/observations');
    expect(body.formVersion).toBe('v2');
    expect(body.campus).toBe('小榄龙山学习中心');
    expect(body.scoreItems[1].score).toBe(33);
    expect(body.scoreItems[2].score).toBeNull();
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        '/observations/9/report',
        expect.objectContaining({ report: expect.stringContaining('知识精讲（满分35）：33分') }),
      ),
    );
  });

  it('载入既有记录：有结构化分数时以结构为准，正文只取两块长文本', async () => {
    renderExisting();
    await screen.findByText('评分表');
    const inputs = screen.getAllByPlaceholderText('—') as HTMLInputElement[];
    expect((inputs[0] as HTMLInputElement).value).toBe('9');
    expect((inputs[1] as HTMLInputElement).value).toBe('30');
    // 39 = 9 + 30；未打分的板块按空处理，不拉成 0 分
    expect(screen.getByText('39')).toBeInTheDocument();
    expect(screen.getByDisplayValue('导入好')).toBeInTheDocument();
    expect(screen.getByDisplayValue('多练')).toBeInTheDocument();
  });

  it('改授课老师：界面跟着新老师走，保存的 teacherId 也是新老师', async () => {
    const user = userEvent.setup();
    get.mockImplementation(async (path: string) =>
      path === '/teachers'
        ? {
            teachers: [
              { id: 3, name: '王老师' },
              { id: 4, name: '李老师' },
            ],
          }
        : { observation: RECORD },
    );
    renderExisting();
    await screen.findByText('评分表');
    const select = screen.getByLabelText('授课教师') as HTMLSelectElement;
    expect(select.value).toBe('3');
    await user.selectOptions(select, '4');
    await waitFor(() => expect(select.value).toBe('4'));
    expect(select.selectedOptions[0].textContent).toBe('李老师');
    await user.click(screen.getByRole('button', { name: /保存修改/ }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    const [, body] = put.mock.calls[0] as [string, any];
    expect(body.teacherId).toBe(4);
  });

  it('正文可以直接编辑：改完点「保存正文」，PATCH 发出去的是手改后的文字', async () => {
    const user = userEvent.setup();
    renderExisting();
    await screen.findByText('评分表');
    await user.click(screen.getByRole('button', { name: /编辑正文/ }));
    const box = await screen.findByPlaceholderText(/在这里直接改评课正文/);
    await user.clear(box);
    await user.type(box, '【亮点记录】{enter}导入改成错题复盘{enter}{enter}【待优化点 / 建议】{enter}内化时间加三分钟');
    await user.click(screen.getByRole('button', { name: /保存正文/ }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        '/observations/5/report',
        expect.objectContaining({ report: expect.stringContaining('导入改成错题复盘') }),
      ),
    );
    expect(patch).toHaveBeenCalledWith(
      '/observations/5/report',
      expect.objectContaining({ report: expect.stringContaining('内化时间加三分钟') }),
    );
  });

  it('载入库里人改过的正文时原样显示，不被「按结构重建」覆盖', async () => {
    renderExisting();
    await screen.findByText('评分表');
    // RECORD.report 只有两块长文本 + 总分，与结构化重建结果不同 —— 说明它被手改过
    expect(screen.getByText(/【亮点记录】/)).toBeInTheDocument();
    expect(screen.queryByText(/知识精讲（满分35）：30分/)).toBeNull();
    expect(screen.getByText(/正文已手工改写/)).toBeInTheDocument();
  });

  it('AI 生成后直接用后端返回的 scoreItems 回填打分表，不从正文二次猜', async () => {
    const user = userEvent.setup();
    const filledItems = emptyObservationV2Items().map((it, i) => ({ ...it, score: [10, 33, 14, 14, 5, 4, 4, 9][i] }));
    get.mockImplementation(async (path: string) =>
      path === '/teachers' ? { teachers: [{ id: 3, name: '王老师' }] } : { observation: RECORD },
    );
    put.mockResolvedValue({ observation: { id: 5 } });
    streamPost.mockImplementation(async (_p: string, _b: any, handlers: any) => {
      handlers.onDone?.({ report: RECORD.report, scoreItems: filledItems, totalScore: 93, overallGrade: 'excellent' });
    });
    renderExisting();
    await screen.findByText('评分表');
    await user.click(screen.getByRole('button', { name: /重新生成|AI 生成/ }));
    await waitFor(() => expect(screen.getByText('93')).toBeInTheDocument());
    const inputs = screen.getAllByPlaceholderText('—') as HTMLInputElement[];
    expect((inputs[0] as HTMLInputElement).value).toBe('10');
    expect((inputs[7] as HTMLInputElement).value).toBe('9');
  });
});
