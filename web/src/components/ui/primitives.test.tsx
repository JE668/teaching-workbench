import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createRef } from 'react';
import { Avatar, AvatarGroup } from './Avatar';
import { Progress } from './Progress';
import { Spinner } from './Spinner';
import { Input, Textarea, Select, Label } from './Input';
import { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption } from './Table';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './Tabs';

describe('Avatar', () => {
  it('有 src 时渲染图片，尺寸与形状类名跟随 props', () => {
    render(<Avatar src="/a.png" alt="张三" size="lg" shape="square" data-testid="av" />);
    const img = screen.getByRole('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/a.png');
    expect(img.getAttribute('alt')).toBe('张三');
    const box = screen.getByTestId('av');
    expect(box.className).toContain('h-12');
    expect(box.className).toContain('rounded-xl');
  });

  it('图片加载失败后回退到默认图标', () => {
    render(<Avatar src="/bad.png" alt="坏图" data-testid="av" />);
    fireEvent.error(screen.getByRole('img'));
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('没有 src 时直接用 fallback 内容', () => {
    render(<Avatar fallback="字" />);
    expect(screen.getByText('字')).toBeInTheDocument();
  });

  it('AvatarGroup 只显示前 max 个并把余量合成 +N', () => {
    render(
      <AvatarGroup max={2} size="sm">
        <Avatar fallback="甲" />
        <Avatar fallback="乙" />
        <Avatar fallback="丙" />
        <Avatar fallback="丁" />
      </AvatarGroup>,
    );
    expect(screen.getByText('甲')).toBeInTheDocument();
    expect(screen.getByText('乙')).toBeInTheDocument();
    expect(screen.queryByText('丙')).toBeNull();
    expect(screen.getByText('+2')).toBeInTheDocument();
  });
});

describe('Progress', () => {
  it('按 value/max 算宽度，showLabel 时给百分比', () => {
    const { container } = render(<Progress value={45} max={100} showLabel label="续费进度" />);
    expect(screen.getByText('续费进度')).toBeInTheDocument();
    expect(screen.getByText('45%')).toBeInTheDocument();
    const bar = container.querySelector('.rounded-full > div') as HTMLElement;
    expect(bar.style.width).toBe('45%');
  });

  it('越界值被夹紧到 0-100，负数不会画负宽度条', () => {
    const { container, rerender } = render(<Progress value={150} max={100} showLabel />);
    expect(screen.getByText('100%')).toBeInTheDocument();
    rerender(<Progress value={-20} max={100} showLabel />);
    expect(screen.getByText('0%')).toBeInTheDocument();
    expect(container.querySelector('.rounded-full > div')).toBeTruthy();
  });

  it('max 不是 100 时按比例换算，variant 决定配色', () => {
    const { container } = render(<Progress value={3} max={12} variant="danger" showLabel size="lg" />);
    expect(screen.getByText('25%')).toBeInTheDocument();
    const bar = container.querySelector('.rounded-full > div') as HTMLElement;
    expect(bar.className).toContain('from-red-500');
    expect(bar.className).toContain('h-full');
  });
});

describe('Spinner', () => {
  it('作为无障碍 status 暴露，带无障碍文案', () => {
    render(<Spinner size="lg" color="white" />);
    const el = screen.getByRole('status', { name: '加载中' });
    expect(el.className).toContain('h-8');
    expect(el.className).toContain('border-white');
    expect(screen.getByText('加载中...')).toBeInTheDocument();
  });
});

describe('Input / Textarea / Select / Label', () => {
  it('label 与输入框通过 htmlFor 关联，必填带星号', () => {
    render(<Input label="用户名" required value="" onChange={() => {}} />);
    const input = screen.getByLabelText(/用户名/) as HTMLInputElement;
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(screen.getByText('*')).toBeInTheDocument();
  });

  it('错误态用 aria-invalid + role=alert，错误优先于 helper', () => {
    const { rerender } = render(<Input label="用户名" error="必填" helperText="提示" />);
    expect(screen.getByLabelText('用户名').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('必填');
    expect(screen.queryByText('提示')).toBeNull();

    rerender(<Input label="用户名" helperText="提示" />);
    expect(screen.getByLabelText('用户名').getAttribute('aria-invalid')).toBe('false');
    expect(screen.getByText('提示')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('左右图标都存在时输入框留出内边距', () => {
    render(<Input label="搜索" leftIcon={<svg data-testid="l" />} rightIcon={<svg data-testid="r" />} />);
    const input = screen.getByLabelText('搜索');
    expect(input.className).toContain('pl-10');
    expect(input.className).toContain('pr-10');
    expect(screen.getByTestId('l')).toBeInTheDocument();
    expect(screen.getByTestId('r')).toBeInTheDocument();
  });

  it('支持外部 id 与 ref 透传', () => {
    const ref = createRef<HTMLInputElement>();
    render(<Input id="my-input" label="带 id" ref={ref} />);
    expect(screen.getByLabelText('带 id').id).toBe('my-input');
    expect(ref.current?.id).toBe('my-input');
  });

  it('Textarea 同样支持 label/error/helper', () => {
    render(<Textarea label="备注" error="太长了" />);
    expect(screen.getByLabelText('备注').tagName).toBe('TEXTAREA');
    expect(screen.getByRole('alert').textContent).toBe('太长了');
  });

  it('Select 渲染 options，placeholder 是置灰的占位项', () => {
    render(
      <Select
        label="月份"
        placeholder="请选择"
        options={[
          { value: '2026-10', label: '2026-10' },
          { value: '2026-11', label: '2026-11' },
        ]}
        value="2026-11"
        onChange={() => {}}
      />,
    );
    const select = screen.getByLabelText('月份') as HTMLSelectElement;
    expect(select.value).toBe('2026-11');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect((screen.getByText('请选择') as HTMLOptionElement).disabled).toBe(true);
  });

  it('Label 必填星号可开关', () => {
    const { rerender } = render(<Label required>姓名</Label>);
    expect(screen.getByText('*')).toBeInTheDocument();
    rerender(<Label>姓名</Label>);
    expect(screen.queryByText('*')).toBeNull();
  });
});

describe('Table', () => {
  it('渲染完整表格结构，表头与单元格可查询', () => {
    render(
      <Table>
        <TableCaption>本月续费明细</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>学生</TableHead>
            <TableHead>状态</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>张三</TableCell>
            <TableCell>已续费</TableCell>
          </TableRow>
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>合计</TableCell>
            <TableCell>1</TableCell>
          </TableRow>
        </TableFooter>
      </Table>,
    );
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('本月续费明细')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getByRole('cell', { name: '张三' })).toBeInTheDocument();
    expect(screen.getByText('合计').closest('tfoot')).toBeTruthy();
  });
});

describe('Tabs', () => {
  it('非受控模式点触发器切换面板', () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">教师统计</TabsTrigger>
          <TabsTrigger value="b">科组对比</TabsTrigger>
        </TabsList>
        <TabsContent value="a">A 面板</TabsContent>
        <TabsContent value="b">B 面板</TabsContent>
      </Tabs>,
    );
    expect(screen.getByRole('tab', { name: '教师统计' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel').textContent).toBe('A 面板');
    fireEvent.click(screen.getByRole('tab', { name: '科组对比' }));
    expect(screen.getByRole('tab', { name: '科组对比' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel').textContent).toBe('B 面板');
  });

  it('受控模式只认外部 value，回调抛出新值', () => {
    const onValueChange = vi.fn();
    render(
      <Tabs value="a" onValueChange={onValueChange}>
        <TabsList>
          <TabsTrigger value="a">甲</TabsTrigger>
          <TabsTrigger value="b">乙</TabsTrigger>
        </TabsList>
        <TabsContent value="a">甲面板</TabsContent>
      </Tabs>,
    );
    fireEvent.click(screen.getByRole('tab', { name: '乙' }));
    expect(onValueChange).toHaveBeenCalledWith('b');
    // 父组件没更新 value，所以仍然停在甲
    expect(screen.getByRole('tabpanel').textContent).toBe('甲面板');
  });

  it('脱离 Tabs 使用会给出明确报错', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<TabsTrigger value="x">孤立</TabsTrigger>)).toThrow('Tabs components must be used within Tabs');
    spy.mockRestore();
  });
});
