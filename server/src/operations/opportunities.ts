import { renewalDb } from '../renewal/db.js';
import { isoToday } from '../renewal/biPlan.js';
import { getMonthlyBoard } from './monthly.js';
import { getWeeklyRisk } from './weeklyRisk.js';

export type OpportunityTone = 'urgent' | 'soon' | 'normal' | 'calm' | 'muted';
export type OpportunityView = 'weekly' | 'service3s';

export interface OpportunityHint {
  key: 'weeklyPlan' | 'renewTwelveHour' | 'service3s' | 'monthEnd';
  title: string;
  /** 截止节点或统计口径，放在标题上方 */
  eyebrow: string;
  value: number | null;
  unit: string;
  summary: string;
  detail: string;
  tone: OpportunityTone;
  view: OpportunityView | null;
  /** 站内跨模块链接（续费看板）；与 view 二选一 */
  to: string | null;
  actionLabel: string | null;
}

export interface OpportunityBoard {
  today: string;
  month: string;
  hints: OpportunityHint[];
}

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(iso + 'T00:00:00Z') / 86_400_000);
}

function daysBetween(from: string, to: string): number {
  return Math.max(0, dayNumber(to) - dayNumber(from));
}

function lastDayOfMonth(month: string): string {
  const [yearText, monthText] = month.split('-').map(Number);
  return new Date(Date.UTC(yearText, monthText, 0)).toISOString().slice(0, 10);
}

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayOf(iso: string): string {
  return WEEKDAY[new Date(iso + 'T00:00:00Z').getUTCDay()] ?? '';
}

function daysText(days: number): string {
  return days === 0 ? '今天截止' : '还剩 ' + days + ' 天';
}

/**
 * 经营窗口提醒：只读本地快照，把「周/月节点 + 数据里已经算得出的待办量」放在一起。
 * 不生成操作动作、不自动改数；每一条都给出依据，没同步的数据明确写待同步。
 */
export function getOpportunityWindows(userId: number, now = new Date()): OpportunityBoard {
  const today = isoToday(now);
  const month = today.slice(0, 7);
  const board = getMonthlyBoard(month, userId);
  const weekly = getWeeklyRisk(today, userId);
  const hints: OpportunityHint[] = [];

  // 1) 单科周均调控：先处理 A（两周均未排），B/C 作为核实线索，不把计划指标说成确认课消。
  const weekEnd = weekly.thisWeek.end;
  const weekDays = daysBetween(today, weekEnd);
  const subjectPlan = weekly.status === 'ready' ? weekly.subjectPlan : null;
  const unplanned = subjectPlan?.unplanned;
  const unlisted = subjectPlan?.unlisted;
  const lowAverage = subjectPlan?.lowAverage;
  const lowAverageText = lowAverage?.status === 'ready' ? lowAverage.rows.length + ' 个' : '待补数据';
  const healthy = subjectPlan?.healthy;
  const healthyText = healthy?.status === 'ready' ? healthy.rows.length + ' 个' : '待补数据';
  hints.push({
    key: 'weeklyPlan',
    title: '单科周均调控',
    eyebrow: weekdayOf(weekEnd) + ' 24:00 截止 · ' + daysText(weekDays),
    value: unplanned ? unplanned.pairCount : null,
    unit: '个未排科次',
    summary:
      unplanned && unlisted && lowAverage
        ? '上周单科周均分母 ' +
          unplanned.denominatorPairs +
          ' 个科次：A 本周与下周都未排 ' +
          unplanned.pairCount +
          ' 个（' +
          unplanned.studentCount +
          ' 人）；B 本周新排未在上周分母 ' +
          unlisted.pairCount +
          ' 个；C 连续两周低周均 ' +
          lowAverageText +
          '；D 周均达标（良性对照）' +
          healthyText +
          '。'
        : '本周名单还没算出来：' + (weekly.reason ?? '排课或周均快照未同步'),
    detail:
      '科次 = 学生 ID + 科目。A/B 对照本周、下周排课快照（计划小时或课次数 > 0）；C 要求两周排课计划小时均严格小于 2（两周都是 0 的已归 A，不重复列），平均 = 两周计划小时之和 ÷ 2，不是财务确认课消；D 是同一批交集科次里平均 ≥ 2 的良性对照。先处理 A，再核实 B 的统计归属和 C 的低频原因，D 用来看是整个科组偏低还是个别科次。',
    tone: !unplanned
      ? 'muted'
      : unplanned.pairCount === 0 &&
          unlisted?.pairCount === 0 &&
          lowAverage?.status === 'ready' &&
          lowAverage.rows.length === 0
        ? 'calm'
        : weekDays <= 1
          ? 'urgent'
          : weekDays <= 3
            ? 'soon'
            : 'normal',
    view: 'weekly',
    to: null,
    actionLabel: '查看单科周均调控',
  });

  // 2) 续科 12 小时窗口：读当前账号最新批次，回填为 0 时提醒是真实的业务待办，不是展示故障。
  const currentReport = renewalDb
    .prepare(
      'SELECT r.id FROM renewal_report r WHERE r.uploaded_by = ? AND r.stat_month = ?' +
        " AND r.status IN ('committed', 'committed_with_warnings')" +
        ' AND EXISTS (SELECT 1 FROM renewal_subject_detail d WHERE d.report_id = r.id)' +
        ' ORDER BY r.uploaded_at DESC, r.id DESC LIMIT 1',
    )
    .get(userId, month) as { id: number } | undefined;
  if (currentReport) {
    const reportId = currentReport.id;
    const row = renewalDb
      .prepare(
        'SELECT COUNT(*) AS total,' +
          ' COALESCE(SUM(CASE WHEN remaining_hours IS NOT NULL AND remaining_hours <= 12 THEN 1 ELSE 0 END), 0) AS lowAll,' +
          ' COALESCE(SUM(CASE WHEN remaining_hours IS NOT NULL AND remaining_hours <= 12 AND COALESCE(subject_renewed, 0) = 0 THEN 1 ELSE 0 END), 0) AS lowOpen,' +
          ' COALESCE(SUM(CASE WHEN remaining_hours IS NOT NULL AND remaining_hours <= 0 AND COALESCE(subject_renewed, 0) = 0 THEN 1 ELSE 0 END), 0) AS zeroOpen,' +
          ' COALESCE(SUM(CASE WHEN subject_renewed = 1 THEN 1 ELSE 0 END), 0) AS renewed' +
          ' FROM renewal_subject_detail WHERE report_id = ?',
      )
      .get(reportId) as { total: number; lowAll: number; lowOpen: number; zeroOpen: number; renewed: number };
    if (row.total > 0) {
      const label = month + ' ';
      hints.push({
        key: 'renewTwelveHour',
        title: '续科 12 小时窗口',
        eyebrow: '未回填续科 · 剩余 ≤12h · 已回填 ' + row.renewed + '/' + row.total,
        value: row.lowOpen,
        unit: '个科次',
        summary:
          label +
          '续科率统计 ' +
          row.total +
          ' 个科次中，' +
          row.lowAll +
          ' 个剩余 ≤12h；其中尚未回填续科 ' +
          row.lowOpen +
          ' 个（0h ' +
          row.zeroOpen +
          ' 个），本月已回填续科 ' +
          row.renewed +
          ' 条。',
        detail:
          '先核对剩余课时与续科结果，再决定续科/结课；系统按数据原值展示，续科为是的学生在续科率里标紫，仅续生为是的标绿。',
        tone: row.lowOpen === 0 ? 'calm' : 'urgent',
        view: null,
        to: '/renewal?view=window',
        actionLabel: '看续费窗口',
      });
    }
  }

  // 3) 3S 待补：四块的 must - uploaded 相加，只表示待办项次，不代表考核率。
  const blocks = board.service.blocks;
  const unknownBlocks = blocks.filter((block) => block.rate === null);
  const pending = blocks.reduce((sum, block) => {
    if (block.must === null || block.uploaded === null) return sum;
    return sum + Math.max(0, block.must - block.uploaded);
  }, 0);
  const monthEnd = lastDayOfMonth(month);
  const monthDays = daysBetween(today, monthEnd);
  hints.push({
    key: 'service3s',
    title: '教学服务 3S 待补',
    eyebrow:
      month +
      ' · ' +
      (pending > 0
        ? '待补 ' + pending + ' 项次'
        : unknownBlocks.length > 0
          ? unknownBlocks.length + ' 块待同步'
          : '四块都有数'),
    value: pending > 0 || unknownBlocks.length === 0 ? pending : null,
    unit: '项次',
    summary:
      pending > 0
        ? '课堂反馈 / 个辅方案 / 阶段评估 / 课前备课四块，按 must − uploaded 合计还有 ' + pending + ' 项次待补。'
        : unknownBlocks.length > 0
          ? '有 ' +
            unknownBlocks.length +
            ' 块还没取到数：' +
            (board.service.missing.join('、') || unknownBlocks.map((block) => block.label).join('、')) +
            '。'
          : '四块当前都有数；新产生的课堂反馈、阶段评估和课前备课在下次同步后归入当月。',
    detail:
      '3S 只有校区级合计；待补项次是各块 must − uploaded 的和，只用来排优先级，不作考核率。最新同步：' +
      (board.service.syncedAt ?? '从未同步') +
      '。',
    tone: pending > 0 ? (monthDays <= 7 ? 'urgent' : 'soon') : unknownBlocks.length > 0 ? 'muted' : 'calm',
    view: 'service3s',
    to: null,
    actionLabel: '查看 3S 明细',
  });

  // 4) 月底停课/激活复核：沿用经营矩阵同源口径，不重新造数。
  const stopMissing = board.stale.includes('停课 / 停课激活明细（BI 激停比）');
  hints.push({
    key: 'monthEnd',
    title: '月底停课与激活复核',
    eyebrow: '月度统计 · ' + monthEnd.slice(5) + ' 截止 · ' + daysText(monthDays),
    value: stopMissing ? null : board.churn.stop,
    unit: '科次新增停课',
    summary: stopMissing
      ? '本月的停课 / 激活事件还没同步，暂不判断停课规模。'
      : '本月新增停课 ' +
        board.churn.stop +
        ' 科次、停课激活 ' +
        board.churn.reactivated +
        ' 科次、新增结课 ' +
        board.churn.finish +
        ' 科次。',
    detail:
      '停课与激活优先取 BI 激停比明细的状态列；月底前核对仍在停课名单，能复课的及时办理，下月才发生的变动按新月份快照计。',
    tone: stopMissing ? 'muted' : monthDays <= 7 ? 'soon' : 'normal',
    view: null,
    to: null,
    actionLabel: null,
  });

  // 周提醒放首位，其余按「本周截止 → 月度窗口」排序。
  return { today, month, hints };
}
