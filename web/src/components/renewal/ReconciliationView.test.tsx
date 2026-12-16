import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import ReconciliationView from './ReconciliationView';
import type { RenewalRecon } from '../../lib/renewal';

function makeRecon(overrides: Partial<RenewalRecon> = {}): RenewalRecon {
  return {
    reportId: 1,
    perfTotal: 100000,
    subjectRenewedHours: 0,
    lines: [
      { tier: 'strict', label: '业绩合计（续费合同业绩）', amount: 100000, evidence: ['个人业绩统计 20 行 · 全额计入 KPI'] },
      { tier: 'explained', label: '预存转化', amount: 6000, evidence: ['上月预存转续费 12 笔 × 500 元'] },
      { tier: 'pending', label: '待确认差额', amount: 94000, evidence: ['不并入任一口径，等人工核对'] },
    ],
    pending: 88180,
    pendingFromPerf: 88180,
    gapBreakdown: [
      { kind: 'extra_product', student: '陈思源', person: '林碧桃', productType: '小班', amount: 7080, reason: '小班不在个性化计划内，属额外签约' },
      { kind: 'unplanned_student', student: '严芷慧', person: '郑淼林', productType: '一对一', amount: 500, reason: '续费分配里没有这名学生，整笔为超出计划' },
    ],
    byProduct: [{ productType: '一对一', amount: 90000, contracts: 15 }],
    byPerson: [{ person: '郑淼林', personNo: 'X49763', amount: 90000, contracts: 15 }],
    ...overrides,
  };
}

describe('业绩对账三档', () => {
  it('三档口径分别展示，不合成一个数', () => {
    render(<ReconciliationView recon={makeRecon()} />);
    expect(screen.getByText('业绩合计（续费合同业绩）')).toBeInTheDocument();
    expect(screen.getByTestId('tier-explained')).toHaveTextContent('预存转化');
    expect(screen.getByTestId('tier-pending')).toHaveTextContent('待确认差额');
  });

  it('待确认差额给出「不进 KPI」的处置说明', () => {
    render(<ReconciliationView recon={makeRecon()} />);
    expect(screen.getByText(/待确认差额 .* 暂不并入业绩口径与续生率口径/)).toBeInTheDocument();
  });

  it('按人员与产品拆分，人员带工号', () => {
    render(<ReconciliationView recon={makeRecon()} />);
    expect(screen.getAllByText('郑淼林').length).toBeGreaterThan(0);
    expect(screen.getByText('X49763')).toBeInTheDocument();
    expect(screen.getAllByText('一对一').length).toBeGreaterThan(0);
  });

  it('待确认差额为 0 时不显示处置说明', () => {
    const recon = makeRecon({ pending: 0, lines: makeRecon().lines.slice(0, 2) });
    render(<ReconciliationView recon={recon} />);
    expect(screen.queryByText(/暂不并入业绩口径/)).not.toBeInTheDocument();
  });

  it('差额拆到学生级：计划外产品与无计划签约分别标注成因', () => {
    render(<ReconciliationView recon={makeRecon()} />);
    expect(screen.getByText('差额拆解 · 学生级')).toBeInTheDocument();
    expect(screen.getByTestId('gap-extra_product')).toHaveTextContent('陈思源');
    expect(screen.getByTestId('gap-extra_product')).toHaveTextContent('小班不在个性化计划内');
    expect(screen.getByTestId('gap-unplanned_student')).toHaveTextContent('严芷慧');
  });

  it('按归人筛选：只留这个人的差额行，清空后恢复', async () => {
    const user = userEvent.setup();
    render(<ReconciliationView recon={makeRecon()} />);

    await user.selectOptions(screen.getByLabelText('按归人筛选'), '林碧桃');
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 条');
    expect(screen.getByTestId('gap-extra_product')).toHaveTextContent('陈思源');
    expect(screen.queryByTestId('gap-unplanned_student')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清空归人' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 2 / 共 2 条');
  });

  it('按业绩人员表点差额条数，直接把拆解筛到这个人', async () => {
    const user = userEvent.setup();
    render(<ReconciliationView recon={makeRecon({
      byPerson: [{ person: '郑淼林(X49763)', personNo: 'X49763', amount: 90000, contracts: 15 }],
    })} />);

    // 业绩人员写「姓名(工号)」，差额行的归人只有姓名，两边要能对上
    await user.click(screen.getByRole('button', { name: '看差额 郑淼林' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 条');
    expect(screen.getByLabelText('按归人筛选')).toHaveValue('郑淼林');

    await user.click(screen.getByRole('button', { name: '看差额 郑淼林' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 2 / 共 2 条');
  });

  it('按成因筛选：只留该成因的行，合计跟着变', async () => {
    const user = userEvent.setup();
    render(<ReconciliationView recon={makeRecon()} />);
    expect(screen.getByRole('status')).toHaveTextContent('筛出 2 / 共 2 条');

    await user.click(screen.getByRole('button', { name: /计划外产品 1/ }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 条');
    expect(screen.getByTestId('gap-extra_product')).toHaveTextContent('陈思源');
    expect(screen.queryByTestId('gap-unplanned_student')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /计划外产品 1/ }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 2 / 共 2 条');
  });

  it('拆解可导出当前筛选的条数，人员汇总也能单独导', async () => {
    const user = userEvent.setup();
    render(<ReconciliationView recon={makeRecon()} />);
    expect(screen.getByRole('button', { name: /导出 2 条/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /计划外产品 1/ }));
    expect(screen.getByRole('button', { name: /导出 1 条/ })).toBeInTheDocument();
    // 人员汇总表的导出与筛选无关，一直可点
    expect(screen.getByRole('button', { name: '导出' })).toBeEnabled();
  });

  it('默认按金额从大到小，可以切成从小到大', async () => {
    const user = userEvent.setup();
    render(<ReconciliationView recon={makeRecon()} />);
    const rows = () => screen.queryAllByTestId(/gap-/);
    expect(rows()[0]).toHaveTextContent('陈思源');

    await user.selectOptions(screen.getByLabelText('拆解排序'), 'amount-asc');
    expect(rows()[0]).toHaveTextContent('严芷慧');
  });

  it('没有拆解明细时不渲染拆解卡片，避免空表占位', () => {
    render(<ReconciliationView recon={makeRecon({ gapBreakdown: [] })} />);
    expect(screen.queryByText('差额拆解 · 学生级')).not.toBeInTheDocument();
  });

  it('没有业绩与科次数据时给出空态', () => {
    const recon = makeRecon({ perfTotal: 0, subjectRenewedHours: 0, lines: [], pending: 0, byProduct: [], byPerson: [] });
    render(<ReconciliationView recon={recon} />);
    expect(screen.getByText('本批次没有可用于对账的业绩或科次数据')).toBeInTheDocument();
  });
});
