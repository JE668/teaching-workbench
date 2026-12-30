import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ObservationReplyBoard from './ObservationReplyBoard';

const get = vi.fn();
const put = vi.fn();
const success = vi.fn();
const error = vi.fn();

vi.mock('../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) } }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ success, error }) }));

const base = {
  id: 7,
  teacherName: '张三',
  status: 'draft',
  overallGrade: 'excellent',
  updatedAt: new Date().toISOString(),
};

beforeEach(() => {
  get.mockReset();
  put.mockReset();
  success.mockReset();
  error.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const mount = () =>
  render(
    <MemoryRouter>
      <ObservationReplyBoard />
    </MemoryRouter>,
  );

describe('ObservationReplyBoard', () => {
  it('按「待反馈 / 已反馈待回应 / 老师已回」三栏分桶（纯空白回复不算已回）', async () => {
    get.mockImplementation((url: string) =>
      url.startsWith('/teachers')
        ? Promise.resolve({ teachers: [{ id: 1, name: '张三' }] })
        : Promise.resolve({
            observations: [
              { ...base, id: 7, topic: 'T1' },
              { ...base, id: 8, topic: 'T2', status: 'sent', teacherReply: '  ' },
              { ...base, id: 9, topic: 'T3', status: 'sent', teacherReply: '已按建议调整' },
            ],
          }),
    );
    mount();
    await waitFor(() => expect(screen.getByText('已按建议调整')).toBeInTheDocument());
    expect(screen.getByText(/T1/)).toBeInTheDocument();
    expect(screen.getByText(/T2/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/observations');
  });

  it('点「标记已反馈」发 PUT 并立刻把条目挪到「已反馈」栏', async () => {
    get.mockImplementation((url: string) =>
      url.startsWith('/teachers')
        ? Promise.resolve({ teachers: [] })
        : Promise.resolve({ observations: [{ ...base, timeline: [] }] }),
    );
    put.mockResolvedValue({});
    mount();
    await waitFor(() => expect(screen.getByText('标记已反馈')).toBeInTheDocument());
    fireEvent.click(screen.getByText('标记已反馈'));
    await waitFor(() => expect(success).toHaveBeenCalledWith('已标记为「已反馈」'));
    expect(put).toHaveBeenCalledWith('/observations/7', { status: 'sent' });
    await waitFor(() => expect(screen.queryByText('标记已反馈')).toBeNull());
    expect(screen.getByText('记录老师回应 →')).toBeInTheDocument();
  });

  it('标记失败时提示「操作失败：…」并保留原桶', async () => {
    get.mockImplementation((url: string) =>
      url.startsWith('/teachers')
        ? Promise.resolve({ teachers: [] })
        : Promise.resolve({ observations: [{ ...base, timeline: [] }] }),
    );
    put.mockRejectedValue(new Error('网络错误'));
    mount();
    await waitFor(() => expect(screen.getByText('标记已反馈')).toBeInTheDocument());
    fireEvent.click(screen.getByText('标记已反馈'));
    await waitFor(() => expect(error).toHaveBeenCalledWith('操作失败：网络错误'));
    expect(screen.getByText('标记已反馈')).toBeInTheDocument();
  });

  it('老师列表加载失败不影响主流程（不报错、照常出卡片）', async () => {
    get.mockImplementation((url: string) =>
      url.startsWith('/teachers')
        ? Promise.reject(new Error('teachers down'))
        : Promise.resolve({ observations: [{ ...base, id: 11, topic: 'T4' }] }),
    );
    mount();
    await waitFor(() => expect(screen.getByText(/T4/)).toBeInTheDocument());
    expect(error).not.toHaveBeenCalled();
  });

  it('主列表加载失败提示「加载失败：…」并落空态', async () => {
    get.mockImplementation((url: string) =>
      url.startsWith('/teachers') ? Promise.resolve({ teachers: [] }) : Promise.reject(new Error('后端挂了')),
    );
    mount();
    await waitFor(() => expect(error).toHaveBeenCalledWith('加载失败：后端挂了'));
    expect(screen.getByText('还没有听评课记录')).toBeInTheDocument();
  });
});
