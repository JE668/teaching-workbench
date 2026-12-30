import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SortHeader, nextSort, sortTableRows, type SortState } from './TableSort';

describe('TableSort 共享排序工具', () => {
  it('同一列再点反向，换列时按调用方给的初始方向', () => {
    expect(nextSort(null, 'name', 'asc')).toEqual({ key: 'name', dir: 'asc' });
    expect(nextSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' });
    expect(nextSort({ key: 'name', dir: 'desc' }, 'hours', 'desc')).toEqual({ key: 'hours', dir: 'desc' });
  });

  it('数字与中文文本分别按大小和拼音排，空值始终排最后且不改变原数组', () => {
    const rows = [
      { name: '张老师', hours: 9.5 },
      { name: '李老师', hours: null },
      { name: '陈老师', hours: 4 },
    ];
    const getters = {
      name: (row: (typeof rows)[number]) => row.name,
      hours: (row: (typeof rows)[number]) => row.hours,
    };
    expect(sortTableRows(rows, { key: 'hours', dir: 'desc' }, getters).map((row) => row.name)).toEqual([
      '张老师',
      '陈老师',
      '李老师',
    ]);
    expect(sortTableRows(rows, { key: 'hours', dir: 'asc' }, getters).map((row) => row.name)).toEqual([
      '陈老师',
      '张老师',
      '李老师',
    ]);
    const byName = sortTableRows(rows, { key: 'name', dir: 'asc' }, getters).map((row) => row.name);
    expect(byName[2]).toBe('张老师');
    expect(rows.map((row) => row.name)).toEqual(['张老师', '李老师', '陈老师']);
  });

  it('表头按钮带 aria-sort，点击后在升序与降序之间切换', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [sort, setSort] = useState<SortState<'name' | 'hours'> | null>(null);
      return (
        <table>
          <thead>
            <tr>
              <SortHeader
                label="老师"
                sortKey="name"
                sort={sort}
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'asc'))}
              />
              <SortHeader
                label="课时"
                sortKey="hours"
                sort={sort}
                onSort={(key) => setSort((prev) => nextSort(prev, key, 'desc'))}
              />
            </tr>
          </thead>
        </table>
      );
    }
    render(<Harness />);
    const hours = screen.getByRole('columnheader', { name: /课时/ });
    expect(hours.getAttribute('aria-sort')).toBe('none');
    await user.click(within(hours).getByRole('button'));
    expect(hours.getAttribute('aria-sort')).toBe('descending');
    await user.click(within(hours).getByRole('button'));
    expect(hours.getAttribute('aria-sort')).toBe('ascending');
    const name = screen.getByRole('columnheader', { name: /老师/ });
    await user.click(within(name).getByRole('button'));
    expect(name.getAttribute('aria-sort')).toBe('ascending');
    expect(hours.getAttribute('aria-sort')).toBe('none');
  });
});
