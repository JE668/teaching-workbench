import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import TeachingTodoStrip from './TeachingTodoStrip';
import type { OpsTeachingServiceBoard, OpsTeachingUnfinishedItem } from '../../lib/operations';

// 固定时钟：2026-12-24 的上周是 12-14 ~ 12-20，避免用例随真实日期漂移
const TODAY = '2026-12-24';

function item(
  overrides: Partial<OpsTeachingUnfinishedItem> &
    Pick<OpsTeachingUnfinishedItem, 'model' | 'label' | 'teacher' | 'missing'>,
): OpsTeachingUnfinishedItem {
  return {
    group: '数学组',
    student: '张三',
    subject: '数学',
    date: TODAY,
    state: '待完成',
    must: 1,
    done: 0,
    ...overrides,
  };
}

const BOARD: OpsTeachingServiceBoard = {
  month: '2026-12',
  hasRows: true,
  groups: [],
  blocks: [],
  byTeacher: [],
  unfinished: {
    total: 5,
    byModel: [],
    truncated: false,
    items: [
      item({ model: 'feedback', label: '课堂反馈', teacher: '许迪麟', missing: 2, date: '2026-12-16' }),
      item({
        model: 'feedback',
        label: '课堂反馈',
        teacher: '郑裕玲',
        missing: 6,
        date: '2026-12-17',
        student: '李四',
      }),
      item({
        model: 'feedback',
        label: '课堂反馈',
        teacher: '许迪麟',
        missing: 1,
        date: '2026-12-03',
        student: '王五',
      }),
      item({
        model: 'evaluate_analysis',
        label: '阶段测试',
        teacher: '许迪麟',
        missing: 7,
        date: '—',
        student: '赵六',
      }),
      item({
        model: 'tutorplan',
        label: '个辅方案',
        teacher: '郑裕玲',
        missing: 1,
        date: '2026-12-08',
        student: '孙七',
      }),
    ],
  },
  note: '按教学平台明细行统计。',
};

function renderStrip(onPick = vi.fn(), onPickTeacher = vi.fn()) {
  renderWithProviders(<TeachingTodoStrip board={BOARD} onPick={onPick} onPickTeacher={onPickTeacher} today={TODAY} />);
  return onPick;
}

describe('TeachingTodoStrip 我的教学服务待办', () => {
  it('四块各一张卡，上周欠账、缺口和欠得最多的老师一起说清', () => {
    renderStrip();
    expect(screen.getByText(/上周还欠 2 条（课程日期落在 2026-12-14 ~ 2026-12-20）/)).toBeInTheDocument();

    const feedback = screen.getByTestId('todo-feedback');
    expect(within(feedback).getByText('3')).toBeInTheDocument();
    expect(within(feedback).getByText(/上周 2 条 · 2 位老师/)).toBeInTheDocument();
    // 欠得最多的两位老师是可点的：点谁就只看谁在这个模块欠的
    expect(within(feedback).getByRole('button', { name: '只看课堂反馈里 郑裕玲 的未完成' })).toHaveTextContent(
      '郑裕玲 6',
    );
    expect(within(feedback).getByRole('button', { name: '只看课堂反馈里 许迪麟 的未完成' })).toHaveTextContent(
      '许迪麟 2',
    );

    // 阶段测试没有课程日期：直接说明按整月口径，不假装知道是哪一周的
    const evaluate = screen.getByRole('button', { name: '看阶段测试的未完成明细' });
    expect(within(evaluate).getByText(/无课程日期 · 按整月待完成/)).toBeInTheDocument();

    // 个辅方案有日期但不在上周：照实说 0 条，不拿整月数冒充上周
    const tutorplan = screen.getByRole('button', { name: '看个辅方案的未完成明细' });
    expect(within(tutorplan).getByText(/上周 0 条 · 1 位老师/)).toBeInTheDocument();

    // 课前备课这个月一条都没有：卡片置灰且点不动
    expect(screen.getByRole('button', { name: '看课前备课的未完成明细' })).toBeDisabled();
  });

  it('点卡带着模块和口径去明细，没有课程日期的落到整月', async () => {
    const onPick = renderStrip();
    await userEvent.click(screen.getByRole('button', { name: '看课堂反馈的未完成明细' }));
    expect(onPick).toHaveBeenCalledWith('feedback', 'lastweek');
    await userEvent.click(screen.getByRole('button', { name: '看阶段测试的未完成明细' }));
    expect(onPick).toHaveBeenLastCalledWith('evaluate_analysis', 'all');
  });
  it('点老师名字：模块、日期口径和老师一起交下去，不触发整卡下钻', async () => {
    const onPick = vi.fn();
    const onPickTeacher = vi.fn();
    renderStrip(onPick, onPickTeacher);
    await userEvent.click(screen.getByRole('button', { name: '只看课堂反馈里 郑裕玲 的未完成' }));
    expect(onPickTeacher).toHaveBeenCalledWith('feedback', 'lastweek', '郑裕玲');
    expect(onPick).not.toHaveBeenCalled();
    // 没有课程日期的模块按整月口径交下去
    await userEvent.click(screen.getByRole('button', { name: '只看阶段测试里 许迪麟 的未完成' }));
    expect(onPickTeacher).toHaveBeenLastCalledWith('evaluate_analysis', 'all', '许迪麟');
  });

  it('整月条数按看板汇总算，明细只给几行也不缩水；没汇总时退回明细', () => {
    const sparse: OpsTeachingServiceBoard = {
      ...BOARD,
      unfinished: { ...BOARD.unfinished, byModel: [{ code: 'feedback', label: '课堂反馈', count: 186, missing: 186 }] },
    };
    renderWithProviders(<TeachingTodoStrip board={sparse} onPick={vi.fn()} today={TODAY} />);
    const feedback = screen.getByRole('button', { name: '看课堂反馈的未完成明细' });
    expect(within(feedback).getByText('186')).toBeInTheDocument();
    // 阶段测试没有汇总行，退回按明细条数
    const evaluate = screen.getByRole('button', { name: '看阶段测试的未完成明细' });
    expect(within(evaluate).getByText('1')).toBeInTheDocument();
    // 一条都没有的板块直接说清，不写成「无课程日期」
    expect(
      within(screen.getByRole('button', { name: '看课前备课的未完成明细' })).getByText('这个月没有未完成'),
    ).toBeInTheDocument();
  });

  it('课时和续费动作给出去今日行动的入口', () => {
    renderStrip();
    expect(screen.getByRole('link', { name: /需处理课时 \/ 续费动作/ })).toHaveAttribute(
      'href',
      '/renewal?view=action',
    );
  });
});
