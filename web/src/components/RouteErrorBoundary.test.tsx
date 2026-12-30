import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouteErrorBoundary } from './RouteErrorBoundary';

let shouldThrow = false;

function Boom() {
  if (shouldThrow) throw new Error('组件炸了');
  return <div>页面正常</div>;
}

describe('RouteErrorBoundary', () => {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

  beforeEach(() => {
    shouldThrow = false;
    errorSpy.mockClear();
  });

  afterEach(() => {
    shouldThrow = false;
  });

  it('正常渲染子页面', () => {
    render(
      <RouteErrorBoundary>
        <Boom />
      </RouteErrorBoundary>,
    );
    expect(screen.getByText('页面正常')).toBeInTheDocument();
  });

  it('子页面抛错时只替换内容区并给出错误信息', () => {
    shouldThrow = true;
    render(
      <RouteErrorBoundary>
        <Boom />
      </RouteErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('这个页面出错了')).toBeInTheDocument();
    expect(screen.getByText('组件炸了')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /回到工作台/ })).toHaveAttribute('href', '/');
  });

  it('点重试后重新挂载子页面', async () => {
    shouldThrow = true;
    render(
      <RouteErrorBoundary>
        <Boom />
      </RouteErrorBoundary>,
    );
    shouldThrow = false;
    await userEvent.click(screen.getByRole('button', { name: /重试/ }));
    expect(screen.getByText('页面正常')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
