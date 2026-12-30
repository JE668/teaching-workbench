import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ObservationTeacherManager from './ObservationTeacherManager';
import { api } from '../api/client';
import { renderWithProviders } from '../test/test-utils';
vi.mock('../api/client', () => ({ api: { get: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
const get = api.get as Mock;
const patch = api.patch as Mock;
const remove = api.delete as Mock;
const ROWS = [
  { teacherId: 1, teacherName: '张老师', subject: '数学', obsCount: 2 },
  { teacherId: 2, teacherName: '错拼老师', subject: '英语', obsCount: 0 },
];
beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ teachers: ROWS });
  patch.mockResolvedValue({ teacher: { id: 1, name: '张明老师' } });
  remove.mockResolvedValue({ success: true });
});
function view(onChanged = vi.fn()) {
  renderWithProviders(<ObservationTeacherManager open onClose={() => {}} onChanged={onChanged} />);
  return onChanged;
}
describe('听评课老师管理', () => {
  it('改名提交 PATCH，刷新档案并通知列表更新关联记录；重名错误留在弹窗', async () => {
    const user = userEvent.setup();
    const changed = view();
    const edit = await screen.findByRole('button', { name: '修改老师姓名 张老师' });
    await user.click(edit);
    const input = screen.getByLabelText('新姓名 张老师');
    await user.clear(input);
    await user.type(input, '张明老师');
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/teachers/1', { name: '张明老师' }));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '修改老师姓名 张明老师' })).toBeInTheDocument();
    patch.mockRejectedValueOnce(new Error('已有同名老师，请先处理重名条目再改名'));
    await user.click(screen.getByRole('button', { name: '修改老师姓名 张明老师' }));
    await user.clear(screen.getByLabelText('新姓名 张明老师'));
    await user.type(screen.getByLabelText('新姓名 张明老师'), '张老师');
    await user.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('已有同名老师，请先处理重名条目再改名')).toBeInTheDocument();
    expect(screen.getByLabelText('新姓名 张明老师')).toHaveValue('张老师');
  });
  it('有听评课记录的不能删，无记录的确认后才删除', async () => {
    const user = userEvent.setup();
    const changed = view();
    const used = await screen.findByRole('button', { name: '删除老师 张老师' });
    expect(used).toBeDisabled();
    expect(used).toHaveAttribute('title', expect.stringContaining('还有 2 条'));
    await user.click(screen.getByRole('button', { name: '删除老师 错拼老师' }));
    expect(await screen.findByText('删除老师「错拼老师」？')).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('/teachers/2'));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '删除老师 错拼老师' })).not.toBeInTheDocument();
  });
});
