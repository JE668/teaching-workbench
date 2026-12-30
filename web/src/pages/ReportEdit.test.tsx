import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { render } from '@testing-library/react';
import ReportEdit from './ReportEdit';
import { ToastProvider } from '../components/ui/Toast';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    request: vi.fn(),
    streamPost: vi.fn(),
    downloadFile: vi.fn(),
    getToken: vi.fn(() => 'test-token'),
  },
}));

const request = api.request as Mock;
const downloadFile = api.downloadFile as Mock;

const REPORT = {
  id: 100,
  student_id: 1,
  student_name: '李小明',
  year_month: '2026-09',
  term: '秋季',
  grade: '初二',
  subject: '物理',
  summary_enabled: true,
  plan_enabled: true,
  summary_intro: '本月总结前言',
  plan_intro: '本月规划前言',
  farewell: '期待下月更好',
  item_count: 2,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-15 10:00:00',
};

const ITEMS = [
  {
    id: 1,
    report_id: 100,
    kind: 'summary',
    seq: 0,
    content: '异分母分数加减法',
    type: 'new',
    score: '',
    difficulty: '',
    scheduled_at: '',
    attendance: 'normal',
    notes_done: '✅',
    mistakes_done: '✅',
    homework_done: '✅',
    exam: '',
    sort: 0,
  },
  {
    id: 2,
    report_id: 100,
    kind: 'plan',
    seq: 1,
    content: '分数乘除法',
    type: 'review',
    score: '',
    difficulty: 'medium',
    scheduled_at: '2026-10-15',
    attendance: '',
    notes_done: '',
    mistakes_done: '',
    homework_done: '',
    exam: '',
    sort: 1,
  },
];

/**
 * 按页面真实契约 mock（api.request，不带 /api 前缀）：
 * - GET  /reports/:id → { report, items }
 * - GET  /reports/:id/undelivered → { prevReportId, undelivered }
 * - PATCH /reports/:id（summaryEnabled/summaryIntro 等驼峰字段）→ { report }
 * - GET  /api/knowledge/*、/api/exam-analysis/*（失败静默，可 404）
 */
function mockApi() {
  request.mockImplementation((path: string, init?: any) => {
    if (path === '/reports/100' && (!init || !init.method)) {
      return Promise.resolve({ report: REPORT, items: ITEMS });
    }
    if (path === '/reports/100/undelivered') {
      return Promise.resolve({ prevReportId: null, undelivered: [] });
    }
    if (path === '/reports/100' && init?.method === 'PATCH') {
      const body = JSON.parse(init.body);
      const updated = { ...REPORT };
      // 后端把驼峰映射回 snake_case 字段
      for (const [k, v] of Object.entries(body)) {
        const snake = k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
        (updated as any)[snake] = v;
      }
      return Promise.resolve({ report: updated });
    }
    if (path.startsWith('/api/knowledge') || path.startsWith('/api/exam-analysis')) {
      return Promise.reject(new Error('not found'));
    }
    return Promise.reject(new Error('unexpected ' + path));
  });
  downloadFile.mockResolvedValue({ blob: new Blob(['x']), filename: '报告.xlsx' });
}

/** 页面依赖 useParams 拿报告 id，用带路由的渲染 */
function renderReportEdit() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/reports/100']}>
        <Routes>
          <Route path="/reports/:id" element={<ReportEdit />} />
          <Route path="/reports" element={<div>列表页</div>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(() => {
  request.mockReset();
  downloadFile.mockReset();
  mockApi();
});

describe('月度报告编辑 · 基础渲染', () => {
  it('显示报告基本信息（学生/月份/年级学科）', async () => {
    renderReportEdit();
    await waitFor(() => expect(screen.getByText('李小明')).toBeInTheDocument());
    expect(screen.getByText('2026年9月')).toBeInTheDocument();
    expect(screen.getByText('初二 · 物理')).toBeInTheDocument();
    expect(screen.getByText('秋季')).toBeInTheDocument();
  });

  it('显示总结与规划开关（role=switch）', async () => {
    renderReportEdit();
    await waitFor(() => expect(screen.getByRole('switch', { name: /月度总结开关/ })).toBeInTheDocument());
    expect(screen.getByRole('switch', { name: /课程规划开关/ })).toBeInTheDocument();
  });

  it('显示课程明细列表（课程内容为可编辑输入框）', async () => {
    renderReportEdit();
    // 课程内容渲染为就地编辑 input，aria-label 为「课程内容 课程内容」
    await waitFor(() => expect(screen.getByLabelText(/异分母分数加减法 课程内容/)).toBeInTheDocument());
    expect(screen.getByLabelText(/分数乘除法 课程内容/)).toBeInTheDocument();
  });
});

describe('月度报告编辑 · 编辑保存', () => {
  it('修改总结前言失焦后 PATCH 保存（summaryIntro 驼峰字段）', async () => {
    const user = userEvent.setup();
    renderReportEdit();
    await waitFor(() => expect(screen.getByText('李小明')).toBeInTheDocument());

    // 总结前言 textarea 的 label 是"本月总结"（页面还有"AI 编写本月总结"按钮，用精确匹配排除）
    const introInput = screen.getByLabelText('本月总结', { exact: true });
    await user.clear(introInput);
    await user.type(introInput, '修改后的总结前言');
    // 保存是失焦触发（onBlur → patchText）
    introInput.blur();

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        '/reports/100',
        expect.objectContaining({
          method: 'PATCH',
        }),
      ),
    );
    const patchCall = request.mock.calls.find((c) => c[0] === '/reports/100' && c[1]?.method === 'PATCH');
    expect(JSON.parse(patchCall![1].body)).toEqual(expect.objectContaining({ summaryIntro: '修改后的总结前言' }));
  });

  it('切换总结开关后 PATCH summaryEnabled=false', async () => {
    const user = userEvent.setup();
    renderReportEdit();
    await waitFor(() => expect(screen.getByRole('switch', { name: /月度总结开关/ })).toBeInTheDocument());

    await user.click(screen.getByRole('switch', { name: /月度总结开关/ }));
    await waitFor(() => {
      const patchCall = request.mock.calls.find((c) => c[0] === '/reports/100' && c[1]?.method === 'PATCH');
      expect(patchCall).toBeTruthy();
      expect(JSON.parse(patchCall![1].body)).toEqual(expect.objectContaining({ summaryEnabled: false }));
    });
  });
});

describe('月度报告编辑 · 课程明细操作', () => {
  it('显示 AI 编写按钮（总结与规划各一个）', async () => {
    renderReportEdit();
    await waitFor(() => expect(screen.getByRole('button', { name: /AI 编写本月总结/ })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /AI 编写本月规划/ })).toBeInTheDocument();
  });

  it('显示导出按钮（Excel 与图片）', async () => {
    renderReportEdit();
    await waitFor(() => expect(screen.getByRole('button', { name: /导出 Excel/ })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /导出图片/ })).toBeInTheDocument();
  });

  it('点击导出 Excel 调用下载接口', async () => {
    const user = userEvent.setup();
    renderReportEdit();
    await waitFor(() => expect(screen.getByRole('button', { name: /导出 Excel/ })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /导出 Excel/ }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('/reports/100/xlsx'));
  });
});
