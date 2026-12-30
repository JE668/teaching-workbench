import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import ReconciliationCenterView from './ReconciliationCenterView';
import { api } from '../../api/client';
import type { RenewalRecon } from '../../lib/renewal';
import type { HourConcept, ReconciliationCenter } from '../../lib/reconciliationCenter';

vi.mock('../../api/client', () => ({ api: { get: vi.fn(), put: vi.fn() } }));
const getMock = api.get as unknown as Mock;
const putMock = api.put as unknown as Mock;

function hourSource(key: HourConcept['key'], label: string, value: number | null, progress: string): HourConcept {
  return {
    key,
    label,
    value,
    unit: 'h',
    source: '本地只读库 · ' + label,
    scope: '个性化 · 指定月',
    definition: label + ' 的口径说明',
    asOf: '2026-12-23',
    range: { from: '2026-12-01', to: '2026-12-23' },
    detail: '读取截至 2026-12-23 · ' + progress,
  };
}

function center(month: string): ReconciliationCenter {
  return {
    month,
    months: ['2026-12', '2026-11'],
    generatedAt: '2026-12-24T09:00:00+08:00',
    checks: [
      {
        key: 'cashflow_facts',
        title: '现金流月表 ↔ 月度指标事实',
        question: '两条落库路径金额是否一致？',
        status: 'matched',
        summary: '现金流四项金额全部对上，只说明两条落库路径一致。',
        left: { label: '本地现金流月表', source: 'renewal_ops_cashflow_month', asOf: '2026-12-20' },
        right: { label: '月度指标事实', source: 'rptXhCashflowOrgViewMon', asOf: '2026-12-20T10:00:00Z' },
        metrics: [
          {
            key: 'total',
            label: '现金流合计',
            unit: '元',
            left: 3827743,
            right: 3827743.01,
            delta: -0.01,
            state: 'matched',
          },
          { key: 'target', label: '目标金额', unit: '元', left: 4560000, right: 4560000, delta: 0, state: 'matched' },
        ],
        caveats: ['容差 0.01 元内视为对上；仅核对当前已入库快照。'],
      },
      {
        key: 'consume_counts',
        title: '月报人数、科次 ↔ 消费明细行',
        question: '月报汇总数与明细计数一致吗？',
        status: 'different',
        summary: '人数一致，科次多出 11 个，等待核实。',
        left: { label: '月报汇总', source: 'rptXhPersonConsumeSubjectMon', asOf: '2026-12-19' },
        right: { label: '消费明细', source: 'renewal_month_consume', asOf: '2026-12-19' },
        metrics: [
          { key: 'students', label: '去重学生', unit: '人', left: 258, right: 258, delta: 0, state: 'matched' },
          { key: 'subjects', label: '学生×科目', unit: '科次', left: 353, right: 342, delta: 11, state: 'different' },
          { key: 'hours', label: '消费小时', unit: '课时', left: 1274.68, right: 1274.68, delta: 0, state: 'matched' },
        ],
        caveats: ['明细中的空学生 ID 不计人数、科次，但小时仍照常汇总。'],
      },
      {
        key: 'teaching_detail_sum',
        title: '教学月报分科 ↔ 汇总行',
        question: '同一张表的明细合计能否还原汇总行？',
        status: 'incomplete',
        summary: '教学月报尚无计划课时汇总，缺的一侧不补零。',
        left: { label: '分科明细', source: 'renewal_ops_teach_month · is_summary=0', asOf: '2026-12-22' },
        right: { label: '汇总行', source: 'renewal_ops_teach_month · is_summary=1', asOf: '2026-12-22' },
        metrics: [
          { key: 'actual_hours', label: '实际课时', unit: '课时', left: 1213, right: 1213, delta: 0, state: 'matched' },
          {
            key: 'plan_hours',
            label: '计划课时',
            unit: '课时',
            left: 88,
            right: null,
            delta: null,
            state: 'incomplete',
          },
        ],
        caveats: ['缺汇总行时标为缺数据，0 课时只有明确记录时才按真值处理。'],
      },
    ],
    hours: {
      sources: [
        hourSource('personalized_month', '个性化月报课消', 1274.68, 'report #281 · 353 行'),
        hourSource('teaching_actual', '教学月报实际课时', 1213, '分科明细 10 行'),
        hourSource('plan_full_weeks', '完整自然周排课计划', 1967, '仅 3 个完整周'),
        hourSource('attendance_charged', '逐节考勤已扣费', 1910.5, '959 节'),
      ],
      monthlyComparison: {
        left: 1274.68,
        right: 1213,
        delta: 61.68,
        status: 'different',
        message: '差额 61.68 h 待核实：两份月报的统计范围和截止时间不同，不据此改写任何一方。',
      },
    },
    notes: ['不同口径与时点不强行配平，不写回来源表。', '本页只读本地快照，不触发任何同步。'],
  };
}

function perfRecon(reportId: number, student: string): RenewalRecon {
  return {
    reportId,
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
    pending: 94000,
    pendingFromPerf: 94000,
    gapBreakdown: [
      {
        kind: 'extra_product',
        student,
        person: '林碧桃',
        productType: '小班',
        amount: 7080,
        reason: '小班不在个性化计划内，属额外签约',
      },
    ],
    byProduct: [{ productType: '一对一', amount: 90000, contracts: 15 }],
    byPerson: [{ person: '郑淼林', personNo: 'X49763', amount: 90000, contracts: 15 }],
  };
}

beforeEach(() => {
  getMock.mockReset();
  putMock.mockReset();
});

describe('口径对账中心', () => {
  it('默认月读取三类核对，逐项摆出差额、缺失与四种课时来源，不把差额藏起来', async () => {
    getMock.mockResolvedValueOnce(center('2026-11'));
    render(<ReconciliationCenterView reportId={null} initialMonth="2026-11" />);
    expect(screen.getByRole('status')).toHaveTextContent('正在核对已落库月报与快照');

    expect(await screen.findByTestId('recon-status-counts')).toHaveTextContent(
      '3 项自动核对：1 项对得上 · 1 项有差异 · 1 项缺数据',
    );
    const root = screen.getByTestId('reconciliation-center');
    expect(getMock).toHaveBeenCalledWith('/operations/reconciliation-center?month=2026-11');

    const cash = within(root).getByTestId('recon-check-cashflow_facts');
    expect(within(cash).getByTestId('recon-summary')).toHaveTextContent('两条落库路径一致');
    expect(within(cash).getByTestId('recon-metric-total')).toHaveTextContent('¥3,827,743');
    expect(within(cash).getByTestId('recon-metric-total')).toHaveTextContent('−¥0.01');
    expect(within(cash).getAllByText('对得上')).toHaveLength(3);

    const consume = within(root).getByTestId('recon-check-consume_counts');
    expect(consume).toHaveTextContent('人数一致，科次多出 11 个');
    expect(within(consume).getByTestId('recon-metric-subjects')).toHaveTextContent('353 科次');
    expect(within(consume).getByTestId('recon-metric-subjects')).toHaveTextContent('+11');
    expect(within(consume).getByTestId('recon-metric-subjects')).toHaveTextContent('有差异');

    const teaching = within(root).getByTestId('recon-check-teaching_detail_sum');
    const planRow = within(teaching).getByTestId('recon-metric-plan_hours');
    expect(planRow).toHaveTextContent('88 h');
    expect(planRow).toHaveTextContent('—');
    expect(within(planRow).getByText('缺数据')).toBeInTheDocument();
    expect(teaching).toHaveTextContent('缺的一侧不补零');

    const comparison = within(root).getByTestId('recon-hours-comparison');
    expect(comparison).toHaveAttribute('data-state', 'different');
    expect(comparison).toHaveTextContent('1,274.68 h');
    expect(comparison).toHaveTextContent('1,213 h');
    expect(comparison).toHaveTextContent('+61.68 h');
    expect(comparison).toHaveTextContent('差额 61.68 h 待核实');
    const attendance = within(root).getByTestId('recon-hour-attendance_charged');
    expect(attendance).toHaveTextContent('1,910.5 h');
    expect(attendance).toHaveTextContent('959 节');
    expect(within(root).getByTestId('recon-hour-plan_full_weeks')).toHaveTextContent('仅 3 个完整周');
    expect(root).toHaveTextContent('不写回来源表');

    expect(within(root).getByTestId('reconciliation-performance')).toHaveTextContent('还没有可用的续费批次');
    expect(getMock.mock.calls.some((call) => String(call[0]).startsWith('/renewal/analytics/recon'))).toBe(false);
  });

  it('切月重新读取并回写，刷新失败保留上次结果，重试恢复', async () => {
    const user = userEvent.setup();
    const onMonthChange = vi.fn();
    getMock
      .mockResolvedValueOnce(center('2026-11'))
      .mockResolvedValueOnce(center('2026-12'))
      .mockRejectedValueOnce(new Error('数据库忙'))
      .mockResolvedValueOnce(center('2026-12'));
    render(<ReconciliationCenterView reportId={null} initialMonth="2026-11" onMonthChange={onMonthChange} />);
    await screen.findByText('对账月份 2026-11');
    expect(onMonthChange).toHaveBeenLastCalledWith('2026-11');

    await user.selectOptions(screen.getByLabelText('对账月份'), '2026-12');
    await screen.findByText('对账月份 2026-12');
    await waitFor(() => expect(getMock).toHaveBeenLastCalledWith('/operations/reconciliation-center?month=2026-12'));
    expect(onMonthChange).toHaveBeenLastCalledWith('2026-12');

    await user.click(screen.getByRole('button', { name: '重新读取口径对账' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('读取失败，下方保留上次成功结果：数据库忙');
    expect(screen.getByText('对账月份 2026-12')).toBeInTheDocument();
    expect(screen.getByTestId('recon-metric-subjects')).toHaveTextContent('353 科次');

    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(getMock).toHaveBeenCalledTimes(4);
    expect(screen.getByTestId('reconciliation-center')).toHaveAttribute('aria-busy', 'false');
  });

  it('初次读取失败可直接重试，不需要切换月份', async () => {
    const user = userEvent.setup();
    getMock.mockRejectedValueOnce(new Error('本地库打不开')).mockResolvedValueOnce(center('2026-12'));
    render(<ReconciliationCenterView reportId={null} initialMonth="2026-12" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('本地库打不开');
    await user.click(screen.getByRole('button', { name: '重新读取口径对账' }));
    expect(await screen.findByTestId('reconciliation-center')).toHaveTextContent('对账月份 2026-12');
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('业绩差额核销按当前批次独立读取、出错可重试，换批次时重挂载不沿用旧差额', async () => {
    let failFirst = true;
    getMock.mockImplementation((path: string) => {
      if (path.startsWith('/operations/reconciliation-center')) return Promise.resolve(center('2026-12'));
      if (path === '/renewal/analytics/recon?reportId=210' || path === '/renewal/analytics/recon?reportId=211') {
        if (failFirst) return Promise.reject(new Error('业绩库忙'));
        return Promise.resolve({
          recon: perfRecon(path.endsWith('210') ? 210 : 211, path.endsWith('210') ? '学生甲210' : '学生乙211'),
        });
      }
      return Promise.reject(new Error('unexpected: ' + path));
    });
    const view = render(<ReconciliationCenterView reportId={210} initialMonth="2026-12" />);
    const perfSection = await screen.findByTestId('reconciliation-performance');
    expect(await within(perfSection).findByText('业绩库忙')).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith('/renewal/analytics/recon?reportId=210');

    failFirst = false;
    await userEvent.click(within(perfSection).getByRole('button', { name: '重新读取业绩对账' }));
    expect(await within(perfSection).findByText('学生甲210')).toBeInTheDocument();
    expect(within(perfSection).getByTestId('tier-explained')).toHaveTextContent('预存转化');
    expect(putMock).not.toHaveBeenCalled();

    view.rerender(<ReconciliationCenterView reportId={211} initialMonth="2026-12" />);
    expect(await within(screen.getByTestId('reconciliation-performance')).findByText('学生乙211')).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith('/renewal/analytics/recon?reportId=211');
    expect(screen.queryByText('学生甲210')).not.toBeInTheDocument();
    // 批次切换只影响业绩区，不重拉已选月份的自动核对。
    await waitFor(() =>
      expect(
        getMock.mock.calls.filter((call) => String(call[0]).startsWith('/operations/reconciliation-center')),
      ).toHaveLength(1),
    );
  });
});
