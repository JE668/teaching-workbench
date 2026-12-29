import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ViewLoading from './ViewLoading';

describe('ViewLoading', () => {
  it('带页签名时显示正在加载哪个视图', () => {
    render(<ViewLoading label="课时与产能" />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('正在加载课时与产能…');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('没有页签名时退回通用文案', () => {
    render(<ViewLoading />);
    expect(screen.getByRole('status')).toHaveTextContent(/^正在加载…$/);
  });
});
