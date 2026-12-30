import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { render } from '@testing-library/react';
import Reports from './Reports';
import { ToastProvider } from '../components/ui/Toast';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    request: vi.fn(),
    upload: vi.fn(),
    getToken: vi.fn(() => 'test-token'),
  },
}));

const request = api.request as Mock;

const STUDENTS = [
  { id: 1, name: '李小明', grade: '初二', subject: '物理', phone: '', notes: '' },
  { id: 2, name: '王一可', grade: '初二', subject: '数学', phone: '', notes: '' },
];

let reportSeq = 50;

function makeReport(overrides: Record<string, unknown> = {}) {
  reportSeq += 1;
  return {
    id: reportSeq,
    student_id: 1,
    student_name: '李小明',
    year_month: '2026-09',
    term: '秋季',
    grade: '初二',
    subject: '物理',
    summary_enabled: true,
    plan_enabled: true,
    summary_intro: '',
    plan_intro: '',
    farewell: '',
    item_count: 0,
    created_at: '2026-10-18 10:00:00',
    updated_at: '2026-10-18 10:00:00',
    ...overrides,
  };
}

/** 按页面真实契约 mock：api.request('/reports')、'/students'、DELETE /reports/:id */
function mockApi(list: any[] = []) {
  request.mockImplementation((path: string, init?: any) => {
    if (path.startsWith('/reports?') || path === '/reports') {
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body);
        const stu = STUDENTS.find((s) => s.id === body.studentId);
        const created = makeReport({
          student_id: body.studentId,
          student_name: stu?.name || '',
          year_month: body.yearMonth,
          term: body.term,
          grade: stu?.grade || '',
          subject: stu?.subject || '',
        });
        list.push(created);
        return Promise.resolve({ report: created, duplicated: false });
      }
      let data = list;
      const stu = path.split('studentId=')[1];
      if (stu) data = data.filter((r) => String(r.student_id) === stu);
      return Promise.resolve({ reports: data });
    }
    if (/^\/reports\/\d+$/.test(path) && init?.method === 'DELETE') {
      const before = list.length;
      const idx = list.findIndex((r) => r.id === Number(path.split('/')[2]));
      if (idx >= 0) list.splice(idx, 1);
      return Promise.resolve({ deleted: list.length !== before ? 1 : 0, itemsDeleted: 0 });
    }
    if (path === '/students') return Promise.resolve({ students: STUDENTS });
    return Promise.reject(new Error('unexpected ' + path));
  });
}

/** 页面的学生筛选下拉框也渲染学生名，列表相关断言一律限定在表格行内 */
function reportRow(name: string): HTMLElement {
  const cell = screen.getByText(name, { selector: 'tbody span, tbody td span' });
  return cell.closest('tr')!;
}

/** 页面含 useNavigate 跳转（打开/AI 按钮），用带路由的渲染方便断言落点 */
function renderReportsWithRoutes() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/reports']}>
        <Routes>
          <Route path="/reports" element={<Reports />} />
          <Route path="/reports/:id" element={<div>编辑页</div>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(() => {
  request.mockReset();
});

describe('月度总结规划 · 列表渲染', () => {
  it('显示报表列表（学生/月份/学期/年级学科）', async () => {
    mockApi([makeReport({ id: 51 })]);
    renderReportsWithRoutes();
    await waitFor(() => expect(reportRow('李小明')).toBeInTheDocument());
    // 月份经 formatYearMonth 渲染为中文格式（限定 td：月份筛选下拉的 option 也含同样文本）
    expect(screen.getByText('2026年9月', { selector: 'td' })).toBeInTheDocument();
    expect(screen.getByText('初二 · 物理')).toBeInTheDocument();
    // 学期 Badge（学期下拉的 option 也含"秋季"，用 Badge 样式限定）
    expect(screen.getByText('秋季', { selector: 'span, td span' })).toBeInTheDocument();
  });

  it('空状态显示正确', async () => {
    mockApi([]);
    renderReportsWithRoutes();
    await waitFor(() => expect(screen.getByText('还没有月度报告')).toBeInTheDocument());
  });
});

describe('月度总结规划 · 新建报表', () => {
  it('点击新建月份按钮打开弹窗', async () => {
    const user = userEvent.setup();
    mockApi([]);
    renderReportsWithRoutes();
    await user.click(screen.getByRole('button', { name: /新建月份/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('新建月份报告')).toBeInTheDocument();
  });

  it('选择学生后弹窗内出现该学生选项并可提交创建', async () => {
    const user = userEvent.setup();
    mockApi([]);
    renderReportsWithRoutes();
    await waitFor(() => expect(screen.getByRole('button', { name: /新建月份/ })).toBeInTheDocument());
    await user.click(screen.getAllByRole('button', { name: /新建月份/ })[0]);
    // 弹窗里的控件（页面筛选区也有 aria-label="学生" 的 select，须限定在 dialog 内）
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('学生'), '2');
    // input type=month 对 user.type 不友好，直接设值
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.change(within(dialog).getByLabelText('月份'), { target: { value: '2026-10' } });
    await user.click(within(dialog).getByRole('button', { name: /创建/ }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/reports', expect.objectContaining({ method: 'POST' })));
  });
});

describe('月度总结规划 · 删除报表', () => {
  it('点击删除按钮并在确认框确认后删除', async () => {
    const user = userEvent.setup();
    mockApi([makeReport({ id: 100, student_name: '李小明', year_month: '2026-09' })]);
    renderReportsWithRoutes();
    await waitFor(() => expect(reportRow('李小明')).toBeInTheDocument());
    // 行内删除是 aria-label="删除" 的图标按钮
    await user.click(screen.getByRole('button', { name: '删除' }));
    // ConfirmDialog 弹出（确认按钮文字也是"删除"）
    expect(screen.getByText('删除这块报告？')).toBeInTheDocument();
    const confirmBtn = screen.getAllByRole('button', { name: '删除' }).slice(-1)[0];
    await user.click(confirmBtn);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/reports/100', expect.objectContaining({ method: 'DELETE' })),
    );
  });

  it('取消确认不删除', async () => {
    const user = userEvent.setup();
    mockApi([makeReport({ id: 100, student_name: '李小明', year_month: '2026-09' })]);
    renderReportsWithRoutes();
    await waitFor(() => expect(reportRow('李小明')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '删除' }));
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(request).not.toHaveBeenCalledWith('/reports/100', expect.objectContaining({ method: 'DELETE' }));
  });
});

describe('月度总结规划 · 编辑跳转', () => {
  it('点击打开按钮跳转编辑页', async () => {
    const user = userEvent.setup();
    mockApi([makeReport({ id: 200 })]);
    renderReportsWithRoutes();
    await waitFor(() => expect(reportRow('李小明')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '打开' }));
    expect(screen.getByText('编辑页')).toBeInTheDocument();
  });
});
