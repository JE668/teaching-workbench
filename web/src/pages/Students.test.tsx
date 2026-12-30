import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Students from './Students';
import { renderWithProviders } from '../test/test-utils';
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
const post = api.post as Mock;
const put = api.put as Mock;
const del = api.delete as Mock;

const STUDENTS = [
  {
    id: 1,
    name: '李小明',
    grade: '小学五年级',
    subject: '数学',
    phone: '13900139000',
    notes: '计算能力较弱',
    createdAt: '2026-10-08 10:00:00',
    updatedAt: '2026-10-08 10:00:00',
  },
  {
    id: 2,
    name: '王思涵',
    grade: '小学六年级',
    subject: '英语',
    phone: '',
    notes: '',
    createdAt: '2026-10-09 10:00:00',
    updatedAt: '2026-10-09 10:00:00',
  },
];

function mockApi(list = [...STUDENTS]) {
  get.mockImplementation((path: string) => {
    if (path === '/students') {
      return Promise.resolve({ students: list });
    }
    if (path.startsWith('/students/search')) {
      // 与后端一致的模糊搜索：姓名/学科/年级
      const kw = decodeURIComponent(path.split('keyword=')[1] || '');
      return Promise.resolve({
        students: list.filter((s: any) => s.name.includes(kw) || s.subject.includes(kw) || s.grade.includes(kw)),
      });
    }
    return Promise.reject(new Error('unexpected ' + path));
  });

  post.mockImplementation((path: string, body: any) => {
    if (path === '/students') {
      const newStudent = { ...body, id: 3, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      list.push(newStudent);
      return Promise.resolve({ student: newStudent });
    }
    return Promise.reject(new Error('unexpected ' + path));
  });

  put.mockImplementation((path: string, body: any) => {
    if (path.startsWith('/students/')) {
      const id = Number(path.split('/')[2]);
      const idx = list.findIndex((s) => s.id === id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...body, updatedAt: new Date().toISOString() };
        return Promise.resolve({ student: list[idx] });
      }
    }
    return Promise.reject(new Error('unexpected ' + path));
  });

  del.mockImplementation((path: string) => {
    if (path.startsWith('/students/')) {
      const id = Number(path.split('/')[2]);
      const before = list.length;
      const idx = list.findIndex((s) => s.id === id);
      if (idx >= 0) list.splice(idx, 1);
      return Promise.resolve({ deleted: list.length !== before ? 1 : 0 });
    }
    return Promise.reject(new Error('unexpected ' + path));
  });
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  put.mockReset();
  del.mockReset();
});

describe('学生管理 · 列表渲染', () => {
  it('显示学生列表', async () => {
    mockApi();
    renderWithProviders(<Students />);
    await waitFor(() => expect(screen.getByText('李小明')).toBeInTheDocument());
    expect(screen.getByText('王思涵')).toBeInTheDocument();
    expect(screen.getByText('小学五年级')).toBeInTheDocument();
    expect(screen.getByText('数学')).toBeInTheDocument();
  });

  it('空状态显示正确', async () => {
    mockApi([]);
    renderWithProviders(<Students />);
    await waitFor(() => expect(screen.getByText('还没有学生')).toBeInTheDocument());
  });

  // 搜索有 300ms 防抖 + 走 /students/search 接口。
  // 注意：本环境 userEvent 与 fake timers 组合会挂起，故用 fireEvent + 手动推进。
  it('搜索功能（防抖后调搜索接口）', async () => {
    vi.useFakeTimers();
    try {
      mockApi();
      const { fireEvent } = await import('@testing-library/react');
      renderWithProviders(<Students />);
      await vi.advanceTimersByTimeAsync(1100);
      await vi.advanceTimersByTimeAsync(100);
      expect(screen.queryByText('李小明')).toBeTruthy();

      fireEvent.change(screen.getByPlaceholderText(/搜索/), { target: { value: '王思' } });
      // 防抖 300ms + 一次额外冲刷微任务
      await vi.advanceTimersByTimeAsync(400);
      await vi.advanceTimersByTimeAsync(100);
      expect(get).toHaveBeenCalledWith(expect.stringContaining('/students/search'));
      expect(screen.queryByText('王思涵')).toBeTruthy();
      expect(screen.queryByText('李小明')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('学生管理 · 新增', () => {
  it('点击添加学生按钮打开弹窗', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Students />);
    await screen.findByText('李小明');
    await user.click(screen.getByRole('button', { name: /添加学生/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // 弹窗标题（heading）显示"添加学生"，页面头部按钮同名，用 heading 区分
    expect(screen.getByRole('heading', { name: '添加学生' })).toBeInTheDocument();
  });

  it('填写表单并提交', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Students />);
    await screen.findByText('李小明');
    await user.click(screen.getByRole('button', { name: /添加学生/ }));
    await user.type(screen.getByLabelText(/姓名/), '赵新生');
    await user.selectOptions(screen.getByLabelText(/年级/), '初一');
    await user.selectOptions(screen.getByLabelText(/学科/), '语文');
    await user.click(screen.getByRole('button', { name: '添加' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/students',
        expect.objectContaining({
          name: '赵新生',
          grade: '初一',
          subject: '语文',
        }),
      ),
    );
  });
});

describe('学生管理 · 编辑', () => {
  it('点击编辑按钮打开预填弹窗', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Students />);
    await screen.findByText('李小明');
    // 两行学生各有一个编辑按钮，第一行是李小明
    await user.click(screen.getAllByTitle('编辑')[0]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '编辑学生' })).toBeInTheDocument();
    expect(screen.getByLabelText(/姓名/)).toHaveValue('李小明');
    expect(screen.getByLabelText(/年级/)).toHaveValue('小学五年级');
  });

  it('修改并提交', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Students />);
    await screen.findByText('李小明');
    await user.click(screen.getAllByTitle('编辑')[0]);
    await user.clear(screen.getByLabelText(/姓名/));
    await user.type(screen.getByLabelText(/姓名/), '李小明(修改)');
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/students/1',
        expect.objectContaining({
          name: '李小明(修改)',
        }),
      ),
    );
  });
});

describe('学生管理 · 删除', () => {
  it('点击删除按钮并在确认框确认后删除', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Students />);
    await screen.findByText('李小明');
    await user.click(screen.getAllByTitle('删除')[0]);
    // ConfirmDialog 弹出
    expect(screen.getByText(/删除学生「李小明」？/)).toBeInTheDocument();
    await user.click(screen.getByText('删除', { selector: 'button span, button' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/students/1'));
    await waitFor(() => expect(screen.queryByText('李小明')).not.toBeInTheDocument());
  });

  it('取消确认不删除', async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(<Students />);
    await screen.findByText('李小明');
    await user.click(screen.getAllByTitle('删除')[0]);
    await user.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.getByText('李小明')).toBeInTheDocument());
    expect(del).not.toHaveBeenCalled();
  });
});
