import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import MatrixHeatmap from './MatrixHeatmap';
import type { MentorMatrix, TeacherGradeMatrix, GroupGradeMatrix, MatrixCellData } from '../../lib/renewal';

/** 造一个最小可用的教师×学管矩阵：2 教师 × 2 学管，其中一格为空 */
function buildMentorMatrix(): MentorMatrix {
  return {
    teachers: ['张三', '李四'],
    managers: ['王五', '赵六'],
    cells: [
      { teacherName: '张三', managerName: '王五', studentCount: 4, prepaidCount: 3, renewedCount: 2, prepaidRate: 75, renewRate: 66.7, students: [] },
      { teacherName: '张三', managerName: '赵六', studentCount: 2, prepaidCount: 0, renewedCount: 0, prepaidRate: 0, renewRate: null, students: [] },
      { teacherName: '李四', managerName: '王五', studentCount: 6, prepaidCount: 1, renewedCount: 1, prepaidRate: 16.7, renewRate: 100, students: [] },
    ],
  } as unknown as MentorMatrix;
}

function buildGradeMatrix(): TeacherGradeMatrix {
  return {
    teachers: ['张三', '李四'],
    grades: ['初二', '初三'],
    cells: [
      { teacherName: '张三', grade: '初二', studentCount: 3, prepaidCount: 2, renewedCount: 1, prepaidRate: 66.7, renewRate: 50, students: [] },
      { teacherName: '李四', grade: '初三', studentCount: 5, prepaidCount: 4, renewedCount: 4, prepaidRate: 80, renewRate: 100, students: [] },
    ],
  } as unknown as TeacherGradeMatrix;
}

function buildGroupMatrix(): GroupGradeMatrix {
  return {
    subjectGroups: ['理科组'],
    grades: ['高一'],
    cells: [
      { subjectGroup: '理科组', grade: '高一', studentCount: 7, prepaidCount: 5, renewedCount: 3, prepaidRate: 71.4, renewRate: 60, students: [] },
    ],
  } as unknown as GroupGradeMatrix;
}

describe('MatrixHeatmap', () => {
  it('无数据时给出空态而不是空表格', () => {
    render(<MatrixHeatmap matrix={null} type="mentor" />);
    expect(screen.getByText('暂无矩阵数据')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('按教师×学管渲染表头、单元格与合计', () => {
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" showSort={false} />);
    expect(screen.getByText('张三')).toBeInTheDocument();
    expect(screen.getByText('王五')).toBeInTheDocument();
    // 空单元格显示破折号而不是 0
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    // 「合计」在表头列与列合计行各出现一次
    expect(screen.getAllByText('合计')).toHaveLength(2);
  });

  it('教师×年级与科组×年级两种矩阵都能渲染', () => {
    const grade = render(<MatrixHeatmap matrix={buildGradeMatrix()} type="grade" showSort={false} />);
    expect(screen.getByText('初二')).toBeInTheDocument();
    grade.unmount();
    render(<MatrixHeatmap matrix={buildGroupMatrix()} type="group" title="科组矩阵" showSort={false} />);
    expect(screen.getByText('科组矩阵')).toBeInTheDocument();
    expect(screen.getByText('理科组')).toBeInTheDocument();
  });

  it('搜索按行标签过滤，并同步表头计数', () => {
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" showSort={false} />);
    fireEvent.change(screen.getByPlaceholderText('搜索行标签…'), { target: { value: '张' } });
    expect(screen.getByText('(1/2)')).toBeInTheDocument();
    expect(screen.queryByText('李四')).toBeNull();
  });

  it('搜索无命中时给出提示', () => {
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" showSort={false} />);
    fireEvent.change(screen.getByPlaceholderText('搜索行标签…'), { target: { value: '不存在' } });
    expect(screen.getByText(/未找到匹配/)).toBeInTheDocument();
  });

  it('切换着色指标与排序方向都会反映到界面', () => {
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" />);
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'renewRate' } });
    expect(screen.getByLabelText('热力图色阶')).toHaveTextContent('续费率');
    fireEvent.change(selects[1], { target: { value: 'students' } });
    fireEvent.click(screen.getByLabelText('降序'));
    expect(screen.getByLabelText('升序')).toBeInTheDocument();
  });

  it('点击单元格触发回调', () => {
    const onCellClick = vi.fn();
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" showSort={false} onCellClick={onCellClick} />);
    fireEvent.click(screen.getByTitle(/4 人 · 预存 3/));
    expect(onCellClick).toHaveBeenCalledTimes(1);
    const cell = onCellClick.mock.calls[0][0] as MatrixCellData;
    expect(cell.rowKey).toBe('张三');
    expect(cell.studentCount).toBe(4);
  });

  it('键盘 Enter 也能打开单元格', () => {
    const onCellClick = vi.fn();
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" showSort={false} onCellClick={onCellClick} />);
    fireEvent.keyDown(screen.getByTitle(/4 人 · 预存 3/), { key: 'Enter' });
    expect(onCellClick).toHaveBeenCalledTimes(1);
  });

  it('加载态优先于表格渲染', () => {
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" loading />);
    expect(screen.getByText('加载矩阵中…')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('导出按钮创建并释放 blob URL', () => {
    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<MatrixHeatmap matrix={buildMentorMatrix()} type="mentor" showSort={false} showExport />);
    fireEvent.click(screen.getByText('导出 CSV'));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');
  });
});
