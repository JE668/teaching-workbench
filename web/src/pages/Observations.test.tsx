import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { render } from '@testing-library/react';
import Observations from './Observations';
import { renderWithProviders } from '../test/test-utils';
import { ToastProvider } from '../components/ui/Toast';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    getToken: vi.fn(() => 'test-token'),
  },
}));

const get = api.get as Mock;
const del = api.delete as Mock;

/** 页面列表接口返回的一条听评课记录（结构与后端 mapObservation 一致） */
const OBSERVATION = {
  id: 1,
  teacherId: 1,
  teacherName: '张老师',
  topic: '三角函数',
  lessonType: 'new',
  observedAt: '2026-10-15',
  grade: '高二',
  subject: '数学',
  level: 'province',
  studentName: '李小明',
  classNotes: '课堂笔记内容...',
  report: '评课报告内容...',
  overallGrade: 'excellent',
  status: 'published',
  teacherReply: '',
  createdAt: '2026-10-15 14:00:00',
  updatedAt: '2026-10-15 14:00:00',
};

/** 路由测试用：带真实路径匹配 + ToastProvider（页面用了 useToast） */
function renderWithRoutes() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/observations']}>
        <Routes>
          <Route path="/observations" element={<Observations />} />
          <Route path="/observations/new" element={<div>新建页</div>} />
          <Route path="/observations/:id" element={<div>编辑页</div>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

/** 按页面真实契约 mock：GET /observations、GET /observations/reply-metrics */
function mockApi(rows = [OBSERVATION]) {
  get.mockImplementation((path: string) => {
    if (path.startsWith('/observations/reply-metrics')) {
      return Promise.resolve({ pending: 0, awaiting: 0, replied: 0, total: 0 });
    }
    if (path.startsWith('/observations?')) {
      return Promise.resolve({
        observations: rows,
        pagination: { page: 1, pageSize: 20, total: rows.length, totalPages: 1 },
      });
    }
    return Promise.reject(new Error('unexpected ' + path));
  });
  del.mockResolvedValue({ success: true });
}

beforeEach(() => {
  get.mockReset();
  del.mockReset();
});

describe('听评课 · 列表渲染', () => {
  it('显示听评课列表（教师、课题）', async () => {
    mockApi();
    renderWithProviders(<Observations />);
    await waitFor(() => expect(screen.getByText('张老师')).toBeInTheDocument());
    expect(screen.getByText('三角函数')).toBeInTheDocument();
  });
});

describe('听评课 · 导航', () => {
  it('点击新建按钮跳转 /observations/new', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithRoutes();
    await waitFor(() => expect(screen.getByText('张老师')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /新建听课记录/ }));
    expect(screen.getByText('新建页')).toBeInTheDocument();
  });

  it('点击课题链接跳转详情/编辑页', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithRoutes();
    await waitFor(() => expect(screen.getByText('张老师')).toBeInTheDocument());
    await user.click(screen.getByText('三角函数'));
    expect(screen.getByText('编辑页')).toBeInTheDocument();
  });
});

describe('听评课 · 删除', () => {
  it('点击删除并在确认框确认后调用 DELETE /observations/:id', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Observations />);
    await waitFor(() => expect(screen.getByText('张老师')).toBeInTheDocument());

    await user.click(screen.getByTitle('删除'));
    // ConfirmDialog 弹出，带标题与描述
    expect(screen.getByText(/删除「张老师 · 三角函数」？/)).toBeInTheDocument();
    // 行内的删除图标按钮也匹配 name"删除"，用 text 精确定位确认框里的确认按钮
    await user.click(screen.getByText('删除', { selector: 'button span, button' }));

    await waitFor(() => expect(del).toHaveBeenCalledWith('/observations/1'));
  });

  it('取消删除不调用接口', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Observations />);
    await waitFor(() => expect(screen.getByText('张老师')).toBeInTheDocument());

    await user.click(screen.getByTitle('删除'));
    await user.click(screen.getByRole('button', { name: '取消' }));

    expect(del).not.toHaveBeenCalled();
  });
});
