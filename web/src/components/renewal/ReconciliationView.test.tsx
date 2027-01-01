import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReconciliationView from './ReconciliationView';
import type { ReconGapLine, RenewalRecon } from '../../lib/renewal';

const put = vi.fn();
vi.mock('../../api/client', () => ({ api: { put: (...args: unknown[]) => put(...args) } }));

beforeEach(() => {
  put.mockReset();
});

function makeRecon(overrides: Partial<RenewalRecon> = {}): RenewalRecon {
  return {
    reportId: 1,
    perfTotal: 100000,
    subjectRenewedHours: 0,
    lines: [
      {
        tier: 'strict',
        label: '业绩合计（续费合同业绩）',
        amount: 100000,
        evidence: ['个人业绩统计 20 行 · 全额计入 KPI'],
      },
      { tier: 'explained', label: '预存转化', amount: 6000, evidence: ['上月预存转续费 12 笔 × 500 元'] },
      { tier: 'pending', label: '待确认差额', amount: 94000, evidence: ['不并入任一口径，等人工核对'] },
    ],
    pending: 88180,
    pendingFromPerf: 88180,
    gapBreakdown: [
      {
        kind: 'extra_product',
        student: '陈思源',
        person: '沈老师',
        productType: '小班',
        amount: 7080,
        reason: '小班不在个性化计划内，属额外签约',
      },
      {
        kind: 'unplanned_student',
        student: '严芷慧',
        person: '学管乙',
        productType: '一对一',
        amount: 500,
        reason: '续费分配里没有这名学生，整笔为超出计划',
      },
    ],
    byProduct: [{ productType: '一对一', amount: 90000, contracts: 15 }],
    byPerson: [{ person: '学管乙', personNo: 'X49763', amount: 90000, contracts: 15 }],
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
    expect(screen.getAllByText('学管乙').length).toBeGreaterThan(0);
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

    await user.selectOptions(screen.getByLabelText('按归人筛选'), '沈老师');
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 条');
    expect(screen.getByTestId('gap-extra_product')).toHaveTextContent('陈思源');
    expect(screen.queryByTestId('gap-unplanned_student')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清空归人' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 2 / 共 2 条');
  });

  it('按业绩人员表点差额条数，直接把拆解筛到这个人', async () => {
    const user = userEvent.setup();
    render(
      <ReconciliationView
        recon={makeRecon({
          byPerson: [{ person: '学管乙(X49763)', personNo: 'X49763', amount: 90000, contracts: 15 }],
        })}
      />,
    );

    // 业绩人员写「姓名(工号)」，差额行的归人只有姓名，两边要能对上
    await user.click(screen.getByRole('button', { name: '看差额 学管乙' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 条');
    expect(screen.getByLabelText('按归人筛选')).toHaveValue('学管乙');

    await user.click(screen.getByRole('button', { name: '看差额 学管乙' }));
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
    const recon = makeRecon({
      perfTotal: 0,
      subjectRenewedHours: 0,
      lines: [],
      pending: 0,
      byProduct: [],
      byPerson: [],
    });
    render(<ReconciliationView recon={recon} />);
    expect(screen.getByText('本批次没有可用于对账的业绩或科次数据')).toBeInTheDocument();
  });
});

const EXTRA_KEY = 'extra_product|陈思源|小班|7080.00';
const UNPLANNED_KEY = 'unplanned_student|严芷慧|一对一|500.00';

function withKeys(status: 'open' | 'explained' = 'open', notes: Record<string, string> = {}): RenewalRecon {
  const base = makeRecon();
  const gapBreakdown: ReconGapLine[] = base.gapBreakdown.map((line) => {
    const key = line.student === '陈思源' ? EXTRA_KEY : UNPLANNED_KEY;
    const st = line.student === '陈思源' ? status : 'open';
    return { ...line, key, noteStatus: st, note: notes[key] ?? '' };
  });
  return { ...base, gapBreakdown };
}

/** 模拟页面：收到 onUpdated 就把本地对账整块换成接口返回的那份 */
function Harness({ initial, onUpdated }: { initial: RenewalRecon; onUpdated: (recon: RenewalRecon) => void }) {
  const [recon, setRecon] = useState(initial);
  return (
    <ReconciliationView
      recon={recon}
      onUpdated={(next) => {
        setRecon(next);
        onUpdated(next);
      }}
    />
  );
}

describe('对账差额逐条核销', () => {
  it('标为已解释：PUT 带行 key，父级用返回的对账刷新，金额口径不动', async () => {
    const user = userEvent.setup();
    const initial = withKeys('open');
    const explained = withKeys('explained');
    put.mockResolvedValueOnce({ recon: explained }).mockResolvedValueOnce({ recon: initial });
    const onUpdated = vi.fn();
    render(<Harness initial={initial} onUpdated={onUpdated} />);

    // 默认全部待确认
    expect(within(screen.getByTestId('gap-extra_product')).getByText('待确认')).toBeInTheDocument();
    expect(screen.getByText('不进任何 KPI，等人工核对')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '标为已解释 陈思源' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/renewal/analytics/recon/gap-note', {
        reportId: 1,
        key: EXTRA_KEY,
        status: 'explained',
        note: '',
      }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '改回待确认 陈思源' })).toBeInTheDocument());
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onUpdated.mock.calls[0][0].gapBreakdown[0].noteStatus).toBe('explained');
    expect(within(screen.getByTestId('gap-extra_product')).getByText('已解释')).toBeInTheDocument();

    // 核销只推进度：标题合计、待确认差额 KPI 与三档金额都保持原值
    expect(screen.getByText(/已解释 1 \/ 待确认 1/)).toBeInTheDocument();
    expect(screen.getByText('1 条已解释 ¥7,080 · 尚未核 ¥500')).toBeInTheDocument();
    expect(screen.getAllByText('¥88,180').length).toBeGreaterThan(0);
    expect(screen.getByTestId('tier-pending')).toHaveTextContent('¥94,000');

    // 点回待确认：发 status=open，行恢复待确认
    await user.click(screen.getByRole('button', { name: '改回待确认 陈思源' }));
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith('/renewal/analytics/recon/gap-note', {
        reportId: 1,
        key: EXTRA_KEY,
        status: 'open',
        note: '',
      }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '标为已解释 陈思源' })).toBeInTheDocument());
    expect(within(screen.getByTestId('gap-extra_product')).getByText('待确认')).toBeInTheDocument();
  });

  it('备注：输入后点保存或回车才发请求，成功后显示落库备注', async () => {
    const user = userEvent.setup();
    const initial = withKeys('explained');
    const saved = withKeys('explained', { [EXTRA_KEY]: '家长确认小班另签' });
    put.mockResolvedValueOnce({ recon: saved });
    const onUpdated = vi.fn();
    render(<Harness initial={initial} onUpdated={onUpdated} />);

    const input = screen.getByLabelText('备注 陈思源');
    const saveButton = screen.getByRole('button', { name: '保存备注 陈思源' });
    expect(saveButton).toBeDisabled(); // 没改动不用保存
    await user.type(input, '家长确认小班另签');
    expect(put).not.toHaveBeenCalled(); // 输入过程中不自动落库
    expect(saveButton).toBeEnabled();
    await user.click(saveButton);
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/renewal/analytics/recon/gap-note', {
        reportId: 1,
        key: EXTRA_KEY,
        status: 'explained',
        note: '家长确认小班另签',
      }),
    );
    await waitFor(() => expect(input).toHaveValue('家长确认小班另签'));
    expect(saveButton).toBeDisabled(); // 已与落库备注一致
    expect(onUpdated).toHaveBeenCalledTimes(1);

    // 回车保存：待确认的行保持待确认，只写备注
    const note = '预存转出，已对流水';
    put.mockResolvedValueOnce({
      recon: withKeys('explained', { [EXTRA_KEY]: '家长确认小班另签', [UNPLANNED_KEY]: note }),
    });
    const other = screen.getByLabelText('备注 严芷慧');
    await user.type(other, note + '{Enter}');
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith('/renewal/analytics/recon/gap-note', {
        reportId: 1,
        key: UNPLANNED_KEY,
        status: 'open',
        note,
      }),
    );
    await waitFor(() => expect(other).toHaveValue(note));
    expect(within(screen.getByTestId('gap-unplanned_student')).getByText('待确认')).toBeInTheDocument();
  });

  it('按核销状态筛选：待确认 / 已解释 / 全部状态，合计跟着变', async () => {
    const user = userEvent.setup();
    render(<ReconciliationView recon={withKeys('explained')} />);

    await user.click(screen.getByRole('button', { name: '待确认 1' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 条');
    expect(screen.queryByTestId('gap-extra_product')).not.toBeInTheDocument();
    expect(screen.getByTestId('gap-unplanned_student')).toHaveTextContent('严芷慧');
    expect(screen.getByRole('button', { name: '待确认 1' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: '已解释 1' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 1 / 共 2 条');
    expect(screen.getByTestId('gap-extra_product')).toHaveTextContent('陈思源');
    expect(screen.queryByTestId('gap-unplanned_student')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '全部状态 2' }));
    expect(screen.getByRole('status')).toHaveTextContent('筛出 2 / 共 2 条');
  });

  it('保存失败：显示接口报错，行状态不变，按钮恢复可点', async () => {
    const user = userEvent.setup();
    put.mockRejectedValueOnce(new Error('差额行不存在，可能批次已更新，请刷新后重试'));
    render(<ReconciliationView recon={withKeys('open')} />);

    const button = screen.getByRole('button', { name: '标为已解释 严芷慧' });
    await user.click(button);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('保存失败：差额行不存在，可能批次已更新，请刷新后重试');
    expect(screen.getByRole('button', { name: '标为已解释 严芷慧' })).toBeEnabled();
    expect(within(screen.getByTestId('gap-unplanned_student')).getByText('待确认')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '改回待确认 严芷慧' })).not.toBeInTheDocument();
  });

  it('未保存的备注草稿按批次隔离，切到别的月份不串', async () => {
    const user = userEvent.setup();
    const recon = withKeys('open');
    const { rerender } = render(<ReconciliationView recon={recon} />);
    await user.type(screen.getByLabelText('备注 陈思源'), '只属于 12 月');
    expect(screen.getByLabelText('备注 陈思源')).toHaveValue('只属于 12 月');

    rerender(<ReconciliationView recon={{ ...recon, reportId: 2 }} />);
    expect(screen.getByLabelText('备注 陈思源')).toHaveValue('');
  });
});

const RULE_KEY = '/renewal/analytics/recon/prepaid-rule';

function withRule(faceAmount = 500, isDefault = true): RenewalRecon {
  return makeRecon({
    prepaidRule: { statMonth: '2026-12', faceAmount, defaultAmount: 500, isDefault },
  });
}

describe('预存转化面额按月配置', () => {
  it('默认显示 500 元且不用保存；改成 800 后 PUT 并整块替换对账，也能恢复默认', async () => {
    const user = userEvent.setup();
    const initial = withRule();
    const custom = withRule(800, false);
    put.mockResolvedValueOnce({ recon: custom }).mockResolvedValueOnce({ recon: initial });
    const onUpdated = vi.fn();
    render(<Harness initial={initial} onUpdated={onUpdated} />);

    const panel = screen.getByTestId('prepaid-rule');
    expect(panel).toHaveTextContent('2026-12 · 默认面额');
    const input = within(panel).getByLabelText('预存转化面额');
    expect(input).toHaveValue(500);
    expect(within(panel).getByRole('button', { name: '保存预存转化规则' })).toBeDisabled();
    expect(within(panel).queryByRole('button', { name: '恢复默认面额' })).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, '800');
    await user.click(within(panel).getByRole('button', { name: '保存预存转化规则' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith(RULE_KEY, { reportId: 1, faceAmount: 800 }));
    await waitFor(() => expect(panel).toHaveTextContent('2026-12 · 自定义面额'));
    expect(input).toHaveValue(800);
    expect(panel).toHaveTextContent('已保存：本月按 ¥800 认定预存转化');
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onUpdated.mock.calls[0][0].prepaidRule.faceAmount).toBe(800);
    const reset = within(panel).getByRole('button', { name: '恢复默认面额' });
    expect(reset).toHaveTextContent('恢复默认 500 元');

    await user.click(reset);
    await waitFor(() => expect(put).toHaveBeenLastCalledWith(RULE_KEY, { reportId: 1, faceAmount: null }));
    await waitFor(() => expect(panel).toHaveTextContent('2026-12 · 默认面额'));
    expect(input).toHaveValue(500);
    expect(panel).toHaveTextContent('已恢复默认面额 ¥500');
    expect(within(panel).queryByRole('button', { name: '恢复默认面额' })).not.toBeInTheDocument();
    expect(onUpdated).toHaveBeenCalledTimes(2);
  });

  it('面额为 0、空值或过大时不发请求，给出错误提示', async () => {
    const user = userEvent.setup();
    render(<ReconciliationView recon={withRule()} />);
    const panel = screen.getByTestId('prepaid-rule');
    const input = within(panel).getByLabelText('预存转化面额');
    const save = within(panel).getByRole('button', { name: '保存预存转化规则' });

    await user.clear(input);
    await user.type(input, '0');
    await user.click(save);
    expect(await within(panel).findByRole('alert')).toHaveTextContent('请输入大于 0 的预存面额');
    expect(put).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '2000000');
    await user.click(save);
    expect(await within(panel).findByRole('alert')).toHaveTextContent('预存面额过大（上限 1,000,000 元）');
    expect(put).not.toHaveBeenCalled();

    await user.clear(input);
    await user.click(save);
    expect(await within(panel).findByRole('alert')).toHaveTextContent('请输入大于 0 的预存面额');
    expect(put).not.toHaveBeenCalled();
  });

  it('保存失败时显示接口报错，输入保留、规则徽标不变', async () => {
    const user = userEvent.setup();
    put.mockRejectedValueOnce(new Error('该批次没有统计月份，不能保存月度规则'));
    render(<ReconciliationView recon={withRule()} />);
    const panel = screen.getByTestId('prepaid-rule');
    const input = within(panel).getByLabelText('预存转化面额');
    await user.clear(input);
    await user.type(input, '800');
    await user.click(within(panel).getByRole('button', { name: '保存预存转化规则' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('保存失败：该批次没有统计月份，不能保存月度规则');
    expect(input).toHaveValue(800);
    expect(panel).toHaveTextContent('2026-12 · 默认面额');
    expect(within(panel).getByRole('button', { name: '保存预存转化规则' })).toBeEnabled();
  });

  it('老接口没有 prepaidRule 时不渲染规则区；切批次时未保存的面额草稿不串月', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ReconciliationView recon={makeRecon()} />);
    expect(screen.queryByTestId('prepaid-rule')).not.toBeInTheDocument();

    rerender(<ReconciliationView recon={withRule()} />);
    const panel = screen.getByTestId('prepaid-rule');
    const input = within(panel).getByLabelText('预存转化面额');
    await user.clear(input);
    await user.type(input, '800');
    expect(input).toHaveValue(800);

    rerender(
      <ReconciliationView
        recon={{
          ...withRule(500, true),
          reportId: 2,
          prepaidRule: { statMonth: '2027-01', faceAmount: 500, defaultAmount: 500, isDefault: true },
        }}
      />,
    );
    const nextPanel = screen.getByTestId('prepaid-rule');
    expect(nextPanel).toHaveTextContent('2027-01 · 默认面额');
    expect(within(nextPanel).getByLabelText('预存转化面额')).toHaveValue(500);
  });
});
