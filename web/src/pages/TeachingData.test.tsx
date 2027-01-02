import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TeachingData from './TeachingData';
import { api } from '../api/client';
import { renderWithProviders } from '../test/test-utils';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client');
  return { ...actual, api: { get: vi.fn(), post: vi.fn(), request: vi.fn(), downloadFile: vi.fn() } };
});
const getMock = api.get as Mock;
const requestMock = api.request as Mock;
const downloadMock = api.downloadFile as Mock;
const CONFIG = {
  campus: { branchId: 'BR001', branchName: '示例分公司', campusId: 'CP001', campusName: '示例学习中心' },
  pageSize: 50,
  maxPages: 200,
  retryTimes: 3,
};
const RESULT = {
  data: [
    {
      所属组: '数学一组',
      统计口径: '按上课次数',
      教师: '陈老师',
      日期: '2026-11-01',
      学生: '李小明',
      状态: '已完成',
      课程标签: '正常',
    },
  ],
  total: 12,
  fetchId: 'fetch-owner-bound',
  warnings: ['理综组第 2 页重试后仍失败，已跳过'],
  stats: { okPages: 3, failedPages: 1, emptyDepartments: [], truncated: [], elapsedSeconds: 1.25 },
};
function fetchCall() {
  return requestMock.mock.calls.find((call) => call[0] === '/teaching-data/fetch');
}
function fetchPayload() {
  const call = fetchCall();
  expect(call).toBeTruthy();
  return JSON.parse(call![1].body);
}
async function ready() {
  await screen.findByText(/单页提取上限 50 条/);
  await screen.findByRole('button', { name: '开始提取数据' });
}

describe('TeachingData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    getMock.mockImplementation(async (path: string) =>
      path === '/operations/teaching/session' ? { saved: true, savedAt: '2026-12-13T04:00:00.000Z' } : CONFIG,
    );
    requestMock.mockResolvedValue(RESULT);
    downloadMock.mockResolvedValue({ blob: new Blob(['xlsx']), filename: '课堂反馈_2026-11.xlsx' });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:teaching-data') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('uses the shared workbench session without logging in again and renders preview, stats and warnings', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TeachingData />);
    await ready();
    expect(screen.queryByLabelText(/教学平台账号|教学平台密码|教学平台 Token/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /连接|断开/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '开始提取数据' }));
    expect(await screen.findByText('数学一组')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('理综组第 2 页重试后仍失败，已跳过')).toBeInTheDocument();
    expect(screen.getByText('页面仅显示前 10 条，下载文件包含全部提取结果')).toBeInTheDocument();
    const options = fetchCall()![1];
    const payload = JSON.parse(options.body);
    expect(options.timeoutMs).toBe(300000);
    expect(payload.token).toBe('');
    expect(payload.modelType).toBe('feedback');
    expect(payload.branchName).toBe('示例分公司');
    expect(payload.courseTags).toEqual([]);
  });

  it('未登录时引导到统一同步页，不在提取页显示登录表单', async () => {
    getMock.mockImplementation(async (path: string) =>
      path === '/operations/teaching/session' ? { saved: false } : CONFIG,
    );
    renderWithProviders(<TeachingData />);
    await screen.findByText(/教学平台登录已统一到/);
    expect(screen.getByRole('link', { name: '去数据同步' })).toHaveAttribute('href', '/data-governance?view=sync');
    expect(screen.queryByLabelText(/教学平台账号|教学平台密码|教学平台 Token/)).not.toBeInTheDocument();
    // 页面只读共享会话；未登录时后台判定后才能提取，数据同步入口独立负责登录。
    expect(getMock).toHaveBeenCalledWith('/operations/teaching/session');
  });

  it('switches to evaluation filters and preserves the dual-sheet both option', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TeachingData />);
    await ready();
    await user.click(screen.getByRole('button', { name: /阶段评估/ }));
    expect(screen.getByLabelText('统计口径')).toHaveValue('both');
    expect(screen.getByLabelText('学年')).toBeInTheDocument();
    expect(screen.queryByLabelText(/开始日期/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('学期'), '3');
    expect(screen.queryByLabelText('考试类型')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '开始提取数据' }));
    await waitFor(() => expect(fetchCall()).toBeTruthy());
    const payload = fetchPayload();
    expect(payload.modelType).toBe('evaluate_analysis');
    expect(payload.colType).toBe('both');
    expect(payload.term).toBe('3');
    expect(payload.examType).toBe('');
  });

  it('blocks an invalid date range before calling the server', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TeachingData />);
    await ready();
    await user.clear(screen.getByLabelText(/开始日期/));
    await user.type(screen.getByLabelText(/开始日期/), '2026-11-30');
    await user.clear(screen.getByLabelText(/结束日期/));
    await user.type(screen.getByLabelText(/结束日期/), '2026-11-01');
    await user.click(screen.getByRole('button', { name: '开始提取数据' }));
    expect(await screen.findByText('开始日期不能晚于结束日期')).toBeInTheDocument();
    expect(requestMock.mock.calls.some((call) => call[0] === '/teaching-data/fetch')).toBe(false);
  });

  it('downloads the complete workbook with the server-provided Chinese filename', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TeachingData />);
    await ready();
    await user.click(screen.getByRole('button', { name: '开始提取数据' }));
    await screen.findByText('数学一组');
    await user.click(screen.getByRole('button', { name: '下载完整 Excel' }));
    await waitFor(() =>
      expect(downloadMock).toHaveBeenCalledWith('/teaching-data/download?fetch_id=fetch-owner-bound'),
    );
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(await screen.findByText('Excel 已下载')).toBeInTheDocument();
  });
});
