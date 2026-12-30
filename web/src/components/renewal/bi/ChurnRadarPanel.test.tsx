import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ChurnRadarPanel from './ChurnRadarPanel';
import type { ChurnRadarPayload, ChurnRadarRow } from '../../../lib/churnRadar';

const { fetchMock, dossierMock } = vi.hoisted(() => ({ fetchMock: vi.fn(), dossierMock: vi.fn() }));
vi.mock('../../../lib/studentDossier', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/studentDossier')>();
  return { ...actual, fetchStudentDossier: (...args: unknown[]) => dossierMock(...args) };
});
vi.mock('../../../lib/churnRadar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/churnRadar')>();
  return { ...actual, fetchChurnRadar: (...args: unknown[]) => fetchMock(...args) };
});

function row(overrides: Partial<ChurnRadarRow>): ChurnRadarRow {
  return {
    key: 'churn:silent:id:S1|math',
    pairKey: 'S1|math',
    studentKey: 'id:S1',
    studentId: 'S1',
    studentName: '甲同学',
    owner: '林碧桃',
    grade: '初二',
    subject: '数学',
    remainingHours: 12,
    previousWeekHours: 0,
    lastWeekHours: 0,
    twoWeekAverageHours: 0,
    lastChargedDate: '2026-11-30',
    zeroChargeWeeks: 2,
    scheduledThisWeek: false,
    scheduledNextWeek: false,
    riskLevel: 'silent',
    riskTags: ['silent', 'low_efficiency'],
    pendingReasons: [],
    riskReason: '连续两个完整周已扣费 0h，且本周、下周均无有效排课',
    advice: '补排正式课',
    ...overrides,
  };
}
function payload(overrides: Partial<ChurnRadarPayload> = {}): ChurnRadarPayload {
  return {
    reportId: 7,
    date: '2026-12-24',
    status: 'ready',
    reason: null,
    balanceSnapshotDate: '2026-12-23',
    weeks: {
      previous: { start: '2026-12-07', end: '2026-12-13' },
      last: { start: '2026-12-14', end: '2026-12-20' },
      current: { start: '2026-12-21', end: '2026-12-27' },
      next: { start: '2026-12-28', end: '2027-01-03' },
    },
    attendanceSnapshots: [
      { weekStart: '2026-12-07', snapshotDate: '2026-12-29' },
      { weekStart: '2026-12-14', snapshotDate: '2026-12-29' },
    ],
    thresholds: { lowHours: 2, highBalanceHours: 10 },
    rows: [
      row({}),
      row({
        key: 'churn:low:id:S2|english',
        pairKey: 'S2|english',
        studentKey: 'id:S2',
        studentId: 'S2',
        studentName: '乙同学',
        owner: '郑淼林',
        subject: '英语',
        remainingHours: 3,
        lastWeekHours: 1,
        twoWeekAverageHours: 0.5,
        lastChargedDate: '2026-12-18',
        zeroChargeWeeks: 0,
        scheduledThisWeek: true,
        scheduledNextWeek: null,
        riskLevel: 'low_efficiency',
        riskTags: ['low_efficiency'],
        pendingReasons: ['缺下周排课快照'],
        riskReason: '上上周 0h、上周 1h，均低于2h；已排课',
        advice: '复盘出勤与课消',
      }),
      row({
        key: '',
        pairKey: 'S3|english',
        studentKey: 'id:S3',
        studentId: 'S3',
        studentName: '丙同学',
        subject: '英语',
        remainingHours: 8,
        lastWeekHours: null,
        previousWeekHours: null,
        twoWeekAverageHours: null,
        zeroChargeWeeks: null,
        scheduledThisWeek: null,
        scheduledNextWeek: null,
        riskLevel: 'pending',
        riskTags: ['pending_coverage'],
        pendingReasons: ['上周考勤为多科合并记录，无法准确归属单科课时'],
        riskReason: '上周考勤为多科合并记录，无法准确归属单科课时',
        advice: '先补齐完整快照再判断',
      }),
    ],
    stats: {
      activePairs: 4,
      activeStudents: 4,
      silentPairs: 1,
      silentStudents: 1,
      silentHours: 12,
      highBalancePairs: 1,
      lowEfficiencyPairs: 1,
      confirmedRiskPairs: 2,
      confirmedRiskStudents: 2,
      pendingPairs: 1,
    },
    generatedAt: '2026-12-24T08:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  dossierMock.mockReset();
});

describe('ChurnRadarPanel 科次流失雷达', () => {
  it('默认只看已确认风险，展示科次、剩余课时、排课与高余额；待核实分开展示并可搜索', async () => {
    const user = userEvent.setup();
    const onOpenAction = vi.fn();
    fetchMock.mockResolvedValueOnce(payload());
    render(<ChurnRadarPanel reportId={7} onOpenAction={onOpenAction} />);
    const card = await screen.findByTestId('churn-radar');
    expect(fetchMock).toHaveBeenCalledWith(7);
    expect(within(card).getByText('沉默风险科次').parentElement).toHaveTextContent('1科次');
    expect(within(card).getByText('涉及学生').parentElement).toHaveTextContent('1人');
    expect(within(card).getByText('占用剩余课时').parentElement).toHaveTextContent('12h');
    expect(within(card).getByText('高余额科次').parentElement).toHaveTextContent('1科次');
    expect(within(card).getByText('待核实科次').parentElement).toHaveTextContent('1科次');
    const table = within(card).getByTestId('churn-radar-table');
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByText('甲同学').closest('tr')).toHaveTextContent(
      /数学.*12h.*高余额.*0h.*0h.*未排.*未排.*2026-11-30/,
    );
    expect(within(table).getByText('乙同学').closest('tr')).toHaveTextContent(
      /低效预警.*英语.*3h.*0h.*1h.*已排.*未同步/,
    );
    expect(within(table).queryByText('丙同学')).not.toBeInTheDocument();
    expect(within(card).getByText(/当前 2 \/ 共 3 科次。沉默与低效已进入续费分析「今日行动」/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: '去今日行动处理确认风险 →' }));
    expect(onOpenAction).toHaveBeenCalledTimes(1);
    await user.click(within(card).getByRole('button', { name: '待核实 1' }));
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('丙同学')).toBeInTheDocument();
    expect(within(table).getByText('待核实：上周考勤为多科合并记录，无法准确归属单科课时')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: '确认风险 2' }));
    await user.type(within(card).getByLabelText('搜索流失风险名单'), '乙');
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('乙同学')).toBeInTheDocument();
    await user.selectOptions(within(card).getByLabelText('按流失风险学管筛选'), '郑淼林');
    expect(within(table).getAllByRole('row')).toHaveLength(2);
  });

  it('无余额快照显式等待，不渲染风险表也不导向今日行动', async () => {
    fetchMock.mockResolvedValueOnce(
      payload({
        status: 'no_balance',
        reason: '这个批次还没有科目余额快照，先同步学生科目状态明细。',
        rows: [],
        balanceSnapshotDate: null,
      }),
    );
    render(<ChurnRadarPanel reportId={7} onOpenAction={() => {}} />);
    expect(await screen.findByText('还没有科目余额快照')).toBeInTheDocument();
    expect(screen.getByText('这个批次还没有科目余额快照，先同步学生科目状态明细。')).toBeInTheDocument();
    expect(screen.queryByTestId('churn-radar-table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /去今日行动/ })).not.toBeInTheDocument();
  });

  it('雷达请求失败不影响续科分析，可单独重试', async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValueOnce(new Error('radar offline')).mockResolvedValueOnce(payload());
    render(<ChurnRadarPanel reportId={7} />);
    expect(await screen.findByText(/科次流失雷达暂时取不到数据：radar offline/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新计算流失风险' }));
    expect(await screen.findByTestId('churn-radar-table')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('风险行按学生 ID 打开续费档案，并把同一评估日传给各模块', async () => {
    const user = userEvent.setup();
    dossierMock.mockReturnValueOnce(new Promise(() => {}));
    fetchMock.mockResolvedValueOnce(payload());
    render(<ChurnRadarPanel reportId={7} />);
    const card = await screen.findByTestId('churn-radar');
    await user.click(within(card).getByRole('button', { name: '查看 甲同学 的续费档案' }));
    expect(dossierMock).toHaveBeenCalledWith(7, 'S1', '2026-12-24');
    expect(await screen.findByText('正在汇总各模块档案…')).toBeInTheDocument();
  });
});
