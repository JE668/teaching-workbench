import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SubjectTurnoverCard from './SubjectTurnoverCard';
import type { SubjectTurnover } from '../../lib/renewal';

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock('../../api/client', () => ({ api: { get: (...args: unknown[]) => getMock(...args) } }));

const DATA: SubjectTurnover = {
  rows: [
    {
      subject: '数学',
      group: '数学组',
      students: 2,
      remainingHours: 130,
      pausedHours: 30,
      consumeHours: 5,
      consumeStudents: 1,
      turnoverRate: 3.8,
    },
    {
      subject: '英语',
      group: '文科组',
      students: 1,
      remainingHours: 50,
      pausedHours: 0,
      consumeHours: 0,
      consumeStudents: 0,
      turnoverRate: 0,
    },
  ],
  totals: { students: 2, remainingHours: 180, pausedHours: 30, consumeHours: 5, consumeStudents: 1, turnoverRate: 2.8 },
  meta: { snapshotDate: '2026-12-18', consumeMonth: '2026-12', note: '' },
};

describe('SubjectTurnoverCard', () => {
  beforeEach(() => {
    getMock.mockReset();
    getMock.mockResolvedValue(DATA);
  });

  it('按科目列出剩余、停课与本月课消，周转率按科目算并在合计行给全盘', async () => {
    render(<SubjectTurnoverCard reportId={210} />);
    const table = await screen.findByRole('table', { name: '科目周转' });
    const body = within(table).getAllByRole('row');
    expect(body[1].textContent).toContain('数学');
    expect(body[1].textContent).toContain('130.0h');
    expect(body[1].textContent).toContain('3.8%');
    expect(body[2].textContent).toContain('英语');
    // 英语这一科没有课消：课消列与停课列都显示破折号，周转率是 0.0% 而不是空白
    expect(body[2].textContent).toContain('0.0%');
    expect(body[2].textContent).toContain('—');
    // 合计：学生按人去重（2 人），课时与课消相加
    const allRows = within(table).getAllByRole('row');
    const foot = allRows[allRows.length - 1];
    expect(foot.textContent).toContain('合计');
    expect(foot.textContent).toContain('180.0h');
    expect(foot.textContent).toContain('2.8%');
    expect(getMock).toHaveBeenCalledWith('/renewal/analytics/subject-turnover?reportId=210');
  });

  it('没有余额快照时给空态，不摆一排 0', async () => {
    getMock.mockResolvedValue({
      rows: [],
      totals: {
        students: 0,
        remainingHours: 0,
        pausedHours: 0,
        consumeHours: 0,
        consumeStudents: 0,
        turnoverRate: null,
      },
      meta: { snapshotDate: null, consumeMonth: null, note: '' },
    } satisfies SubjectTurnover);
    render(<SubjectTurnoverCard reportId={210} />);
    expect(await screen.findByText(/还没有科目余额快照/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: '科目周转' })).toBeNull();
  });

  it('读不到时给出错原因，并把 note 写进页脚', async () => {
    getMock.mockResolvedValue({
      ...DATA,
      meta: {
        snapshotDate: '2026-12-18',
        consumeMonth: null,
        note: '这个批次没有本月课消数据，科目周转列留空而不是填 0',
      },
    } satisfies SubjectTurnover);
    render(<SubjectTurnoverCard reportId={210} />);
    expect(await screen.findByText(/科目周转列留空而不是填 0/)).toBeTruthy();

    getMock.mockRejectedValue(new Error('boom'));
    render(<SubjectTurnoverCard reportId={211} />);
    expect(await screen.findByText(/科目周转没读到：boom/)).toBeTruthy();
  });
});
