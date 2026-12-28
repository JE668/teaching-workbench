import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InlineEmpty } from './InlineEmpty';
import { ExportButton } from './ExportButton';

describe('InlineEmpty', () => {
  it('紧凑空态显示标题、提示和下一步动作', () => {
    render(<InlineEmpty title="还没有年级数据" hint="同步后再看" action={<a href="/renewal">去同步</a>} />);
    expect(screen.getByText('还没有年级数据')).toBeInTheDocument();
    expect(screen.getByText('同步后再看')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '去同步' })).toBeInTheDocument();
  });
});

describe('ExportButton', () => {
  it('统一导出按钮：label / children 都渲染，并可禁用', () => {
    const { rerender } = render(<ExportButton label="导出 CSV" />);
    expect(screen.getByRole('button', { name: '导出 CSV' }).className).toContain('text-xs');
    rerender(<ExportButton disabled>导出当前名单（3）</ExportButton>);
    expect(screen.getByRole('button', { name: '导出当前名单（3）' })).toBeDisabled();
  });
});
