import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TeachingGroupMatrix, TeachingUnfinishedBoard } from './TeachingBreakdown';
import { downloadCsv } from '../../lib/exportCsv';
import { downloadPendingSheetPng } from '../../lib/exportImage';
import type { OpsTeachingServiceBoard, OpsTeachingUnfinishedItem } from '../../lib/operations';

vi.mock('../../lib/exportCsv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportCsv')>();
  return { ...actual, downloadCsv: vi.fn() };
});
const downloadMock = vi.mocked(downloadCsv);

vi.mock('../../lib/exportImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/exportImage')>();
  return { ...actual, downloadPendingSheetPng: vi.fn() };
});
const pngMock = vi.mocked(downloadPendingSheetPng);

function row(student: string, date: string, teacher = '张老师', missing = 1): OpsTeachingUnfinishedItem {
  return {
    model: 'feedback',
    label: '课堂反馈',
    group: '数学组',
    teacher,
    student,
    subject: '数学',
    date,
    state: '待提交',
    must: missing,
    done: 0,
    missing,
  };
}
function board(items: OpsTeachingUnfinishedItem[]): OpsTeachingServiceBoard {
  return {
    month: '2026-12',
    hasRows: true,
    groups: [],
    blocks: [],
    byTeacher: [],
    unfinished: {
      total: items.length,
      byModel: [{ code: 'feedback', label: '课堂反馈', count: items.length, missing: items.length }],
      items,
      truncated: false,
    },
    note: '口径说明',
  };
}
function view(data: OpsTeachingServiceBoard) {
  return render(
    <TeachingUnfinishedBoard
      board={data}
      modelFilter="all"
      groupFilter="all"
      onModelFilter={vi.fn()}
      onGroupFilter={vi.fn()}
      today="2026-12-08"
    />,
  );
}

beforeEach(() => {
  downloadMock.mockClear();
  pngMock.mockClear();
});

describe('3S 未完成：按日期追欠', () => {
  it('今天、本周、已逾期按本地自然日划分；无日期不归入追欠档', async () => {
    view(
      board([
        row('今日学生', '2026-12-08'),
        row('周一学生', '2026-12-07'),
        row('周日学生', '2026-12-13'),
        row('未来本周学生', '2026-12-09'),
        row('下周一学生', '2026-12-14'),
        row('昨日学生', '2026-12-06'),
        row('更早学生', '2026-12-03'),
        row('无日期学生', '—'),
      ]),
    );
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: '全部日期 8' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '今天 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '本周 4' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '已逾期 3' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '今天 1' }));
    expect(screen.getByText('今日学生')).toBeInTheDocument();
    for (const name of ['周一学生', '无日期学生', '昨日学生']) expect(screen.queryByText(name)).toBeNull();
    expect(screen.getByText(/当前筛选 1 条/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '本周 4' }));
    for (const name of ['今日学生', '周一学生', '周日学生', '未来本周学生'])
      expect(screen.getByText(name)).toBeInTheDocument();
    for (const name of ['下周一学生', '昨日学生', '无日期学生']) expect(screen.queryByText(name)).toBeNull();

    await user.click(screen.getByRole('button', { name: '已逾期 3' }));
    expect(screen.getByText('周一学生')).toBeInTheDocument();
    expect(screen.getByText('昨日学生')).toBeInTheDocument();
    expect(screen.getByText('更早学生')).toBeInTheDocument();
    expect(screen.queryByText('今日学生')).toBeNull();
    expect(screen.queryByText('无日期学生')).toBeNull();

    await user.click(screen.getByRole('button', { name: '全部日期 8' }));
    expect(screen.getByText('无日期学生')).toBeInTheDocument();
  });

  it('「上周」只看上周一至上周日：不含本周、上上周和无日期', async () => {
    view(
      board([
        row('上上周学生', '2026-11-29'),
        row('上周一学生', '2026-11-30'),
        row('上周日学生', '2026-12-06'),
        row('本周学生', '2026-12-07'),
        row('下周日学生', '2026-12-13'),
        row('无日期学生', '—'),
      ]),
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '上周 2' }));
    expect(screen.getByText('上周一学生')).toBeInTheDocument();
    expect(screen.getByText('上周日学生')).toBeInTheDocument();
    for (const name of ['上上周学生', '本周学生', '下周日学生', '无日期学生'])
      expect(screen.queryByText(name)).toBeNull();
    expect(screen.getByText(/当前筛选 2 条/)).toBeInTheDocument();
  });

  it('点明细展开这一行的教学平台原始字段，再点收起；无原始快照时说明原因', async () => {
    const detailed = {
      ...row('甲同学', '2026-12-08'),
      model: 'evaluate',
      label: '阶段评估',
      state: '待提交',
      raw: { studentExtId: 'STU001', teacherExtId: 'T100', examTypeName: '期末考试', termType: '秋季' },
    };
    view(board([detailed, row('旧同学', '2026-12-08')]));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '查看 甲同学 阶段评估 明细' }));
    expect(screen.getByText('STU001')).toBeInTheDocument();
    expect(screen.getByText('期末考试')).toBeInTheDocument();
    expect(screen.getByText('秋季')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '收起 甲同学 阶段评估 明细' }));
    expect(screen.queryByText('STU001')).toBeNull();
    await user.click(screen.getByRole('button', { name: '查看 旧同学 课堂反馈 明细' }));
    expect(screen.getByText(/来自旧快照，没有原始字段明细/)).toBeInTheDocument();
  });
});

describe('3S 科组 × 模块矩阵', () => {
  it('每个格子显示未完成缺口，点击返回科组和模块（含 0 缺口）', async () => {
    const onPickBlock = vi.fn();
    render(
      <TeachingGroupMatrix
        groups={[
          {
            key: '数学组',
            label: '数学组',
            rows: 2,
            must: 4,
            done: 3,
            rate: 75,
            blocks: [
              { code: 'feedback', label: '课堂反馈', must: 2, done: 1, missing: 1, rate: 50 },
              { code: 'evaluate', label: '阶段评估', must: 2, done: 2, missing: 0, rate: 100 },
            ],
          },
        ]}
        activeGroup="all"
        onPickGroup={vi.fn()}
        onPickBlock={onPickBlock}
        activeModel="all"
      />,
    );
    const user = userEvent.setup();
    expect(screen.getByText('待补 1')).toBeInTheDocument();
    expect(screen.getByText('已齐')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '数学组 阶段评估 未完成 0' }));
    expect(onPickBlock).toHaveBeenCalledWith('数学组', 'evaluate');
  });
});

describe('3S 未完成：按老师追欠', () => {
  it('列出当前日期范围的全部老师，不只是前 8 位；点名字只留该老师的明细，可清除', async () => {
    const names = ['张老师', '李老师', '王老师', '赵老师', '陈老师', '刘老师', '杨老师', '黄老师', '周老师', '吴老师'];
    const students = [
      '甲同学',
      '乙同学',
      '丙同学',
      '丁同学',
      '戊同学',
      '己同学',
      '庚同学',
      '辛同学',
      '壬同学',
      '癸同学',
    ];
    view(board(names.map((teacher, i) => row(students[i], '2026-12-08', teacher, i + 1))));
    const user = userEvent.setup();
    for (const teacher of names) expect(screen.getByRole('button', { name: new RegExp(teacher) })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '今天 10' }));
    await user.click(screen.getByRole('button', { name: /^\d+\. 李老师/ }));
    expect(screen.getByRole('button', { name: /^\d+\. 李老师/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /只看 李老师/ })).toBeInTheDocument();
    expect(screen.getByText('乙同学')).toBeInTheDocument();
    expect(screen.queryByText('甲同学')).toBeNull();
    expect(screen.getByText(/当前 1 条 · 缺口 2/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    const [filename, , rawRows] = downloadMock.mock.calls[0];
    const rows = rawRows as OpsTeachingUnfinishedItem[];
    expect(filename).toBe('3S-未完成-2026-12-今天-李老师');
    expect(rows.map((item) => item.student)).toEqual(['乙同学']);

    await user.click(screen.getByRole('button', { name: /只看 李老师/ }));
    expect(screen.queryByRole('button', { name: /只看 李老师/ })).toBeNull();
    expect(screen.getByText('甲同学')).toBeInTheDocument();
    expect(screen.getByText('乙同学')).toBeInTheDocument();
    expect(screen.getByText(/当前筛选 10 条/)).toBeInTheDocument();
  });
});

describe('3S 未完成：分页与全量导出', () => {
  it('每页 20 条；翻页不丢记录，CSV 导出当前日期筛选的全部 45 条', async () => {
    const todayRows = Array.from({ length: 45 }, (_, i) => row('学生' + i, '2026-12-08'));
    const overdueRows = Array.from({ length: 5 }, (_, i) => row('逾期' + i, '2026-12-07'));
    view(board([...todayRows, ...overdueRows]));
    const user = userEvent.setup();
    const previous = screen.getByRole('button', { name: '上一页' });
    const next = screen.getByRole('button', { name: '下一页' });
    expect(previous).toBeDisabled();
    expect(screen.getByText('学生0')).toBeInTheDocument();
    expect(screen.getByText('学生19')).toBeInTheDocument();
    expect(screen.queryByText('学生20')).toBeNull();
    expect(screen.getByText('第 1 / 3 页 · 每页 20 条')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '今天 45' }));
    expect(screen.getByText('第 1 / 3 页 · 每页 20 条')).toBeInTheDocument();
    expect(previous).toBeDisabled();
    expect(screen.queryByText('逾期0')).toBeNull();
    await user.click(next);
    expect(screen.getByText('学生20')).toBeInTheDocument();
    expect(screen.getByText('学生39')).toBeInTheDocument();
    expect(screen.queryByText('学生0')).toBeNull();
    expect(previous).toBeEnabled();
    expect(screen.getByText('第 2 / 3 页 · 每页 20 条')).toBeInTheDocument();
    await user.click(next);
    expect(screen.getByText('学生44')).toBeInTheDocument();
    expect(screen.queryByText('学生0')).toBeNull();
    expect(next).toBeDisabled();
    expect(screen.getByText('第 3 / 3 页 · 每页 20 条')).toBeInTheDocument();
    expect(screen.getByText(/当前筛选 45 条/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '导出 CSV' }));
    expect(downloadMock).toHaveBeenCalledTimes(1);
    const [filename, , rawRows] = downloadMock.mock.calls[0];
    const rows = rawRows as OpsTeachingUnfinishedItem[];
    expect(filename).toBe('3S-未完成-2026-12-今天');
    expect(rows).toHaveLength(45);
    expect(rows.map((item) => item.student)).toEqual(todayRows.map((item) => item.student));
  });
});
describe('3S 未完成：按校区 / 科组 / 老师导出图片', () => {
  it('默认按校区分块，可切科组和老师；导出的是当前筛选的名单，文件名跟着口径走', async () => {
    const items = [
      { ...row('甲', '2026-12-08', '张老师', 4), campus: '示例学习中心' },
      { ...row('乙', '2026-12-08', '张老师', 2), campus: '示例学习中心' },
      { ...row('丙', '2026-12-08', '李老师', 3), campus: '古镇' },
      row('丁', '2026-12-08', '李老师', 1),
    ];
    view(board(items));
    const user = userEvent.setup();
    // 明细里多一列校区，没补到的直接写未标注校区，不空着
    expect(screen.getAllByText('示例学习中心')).toHaveLength(2);
    expect(screen.getByText('未标注校区')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '导出图片' }));
    let sheet = pngMock.mock.calls[0][0];
    expect(sheet.sections.map((section) => section.heading)).toEqual(['示例学习中心', '古镇', '未标注校区']);
    expect(sheet.sections[0].rows[0][1]).toBe('甲');
    expect(pngMock.mock.calls[0][1]).toBe('3S-未完成-2026-12-按校区.png');

    await user.click(screen.getByRole('button', { name: '老师' }));
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    sheet = pngMock.mock.calls[1][0];
    expect(sheet.sections.map((section) => section.heading)).toEqual(['张老师', '李老师']);
    expect(pngMock.mock.calls[1][1]).toBe('3S-未完成-2026-12-按老师.png');

    // 点老师收口后，图片只画这位老师的，文件名也带上他
    await user.click(screen.getByRole('button', { name: /^\d+\. 张老师/ }));
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    sheet = pngMock.mock.calls[2][0];
    expect(sheet.subtitle).toContain('只看 张老师');
    expect(sheet.sections.flatMap((section) => section.rows).map((row) => row[1])).toEqual(['甲', '乙']);
    expect(pngMock.mock.calls[2][1]).toBe('3S-未完成-2026-12-按老师-张老师.png');

    await user.click(screen.getByRole('button', { name: /只看 张老师/ }));
    await user.click(screen.getByRole('button', { name: '科组' }));
    await user.click(screen.getByRole('button', { name: '导出图片' }));
    sheet = pngMock.mock.calls[3][0];
    expect(sheet.sections.map((section) => section.heading)).toEqual(['数学组']);
  });
});
