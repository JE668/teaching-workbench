import { renewalDb } from '../renewal/db.js';

/**
 * 口径对账的只读基础层：只比较来源、维度、定义和截止时间可对齐的数值。
 * 跨报表的课时只陈述各自值、时间与未知差额，不强行配平、不覆盖原数据。
 */
export type ReconciliationStatus = 'matched' | 'different' | 'incomplete';
export interface ReconciliationSide {
  label: string;
  source: string;
  asOf: string | null;
}
export interface ReconciliationMetric {
  key: string;
  label: string;
  unit: '元' | '人' | '科次' | '课时';
  left: number | null;
  right: number | null;
  delta: number | null;
  state: ReconciliationStatus;
}
export interface ReconciliationCheck {
  key: 'cashflow_facts' | 'consume_counts' | 'teaching_detail_sum';
  title: string;
  question: string;
  status: ReconciliationStatus;
  summary: string;
  left: ReconciliationSide;
  right: ReconciliationSide;
  metrics: ReconciliationMetric[];
  caveats: string[];
}
export interface HourConcept {
  key: 'personalized_month' | 'teaching_actual' | 'plan_full_weeks' | 'attendance_charged';
  label: string;
  value: number | null;
  unit: 'h';
  source: string;
  scope: string;
  definition: string;
  asOf: string | null;
  range: { from: string; to: string } | null;
  detail: string;
}
export interface ReconciliationCenter {
  month: string;
  months: string[];
  generatedAt: string;
  checks: ReconciliationCheck[];
  hours: {
    sources: HourConcept[];
    monthlyComparison: {
      left: number | null;
      right: number | null;
      delta: number | null;
      status: ReconciliationStatus;
      message: string;
    };
  };
  notes: string[];
}

type DbRow = Record<string, unknown>;
function all(sql: string, ...params: unknown[]): DbRow[] {
  try {
    return renewalDb.prepare(sql).all(...params) as DbRow[];
  } catch {
    return [];
  }
}
function get(sql: string, ...params: unknown[]): DbRow | null {
  try {
    return (renewalDb.prepare(sql).get(...params) as DbRow | undefined) ?? null;
  } catch {
    return null;
  }
}
function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function text(value: unknown): string | null {
  return value === null || value === undefined || value === '' ? null : String(value);
}
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function isMonth(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}
function monthEnd(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
}
function latestIso(...values: Array<string | null>): string | null {
  const present = values.filter((value): value is string => !!value).sort();
  return present[present.length - 1] ?? null;
}
function compareMetric(
  key: string,
  label: string,
  unit: ReconciliationMetric['unit'],
  left: number | null,
  right: number | null,
): ReconciliationMetric {
  if (left === null || right === null) return { key, label, unit, left, right, delta: null, state: 'incomplete' };
  const delta = round2(left - right);
  return { key, label, unit, left, right, delta, state: Math.abs(delta) <= 0.01 ? 'matched' : 'different' };
}
function checkStatus(metrics: ReconciliationMetric[]): ReconciliationStatus {
  if (metrics.some((metric) => metric.state === 'different')) return 'different';
  if (metrics.length === 0 || metrics.some((metric) => metric.state === 'incomplete')) return 'incomplete';
  return 'matched';
}
function summaryFor(
  status: ReconciliationStatus,
  metrics: ReconciliationMetric[],
  complete: string,
  incomplete: string,
  different: string,
): string {
  if (status === 'matched') return complete;
  if (status === 'incomplete') return incomplete;
  const count = metrics.filter((metric) => metric.state === 'different').length;
  return different.replace('{n}', String(count));
}

/** 最近入库的同月月报事实；排除科组拆分，只取可对账的 total 维度。 */
function latestFacts(
  reportCode: string,
  month: string,
  ownerId = 1,
): { values: Map<string, number>; asOf: string | null } {
  const rows = all(
    `SELECT metric_key, value, fetched_at FROM renewal_metric_fact
    WHERE owner_id = ? AND report_code = ? AND stat_month = ? AND dim_type = 'total' AND dim_value = ''
    ORDER BY fetched_at DESC, id DESC`,
    ownerId,
    reportCode,
    month,
  );
  const values = new Map<string, number>();
  let asOf: string | null = null;
  for (const row of rows) {
    const key = text(row.metric_key);
    const value = num(row.value);
    if (!key || value === null) continue;
    if (!values.has(key)) values.set(key, value);
    asOf = latestIso(asOf, text(row.fetched_at));
  }
  return { values, asOf };
}

interface ConsumeHead {
  reportId: number;
  rows: number;
  students: number | null;
  pairs: number | null;
  hours: number | null;
  snapshotDt: string | null;
  fetchedAt: string | null;
}
function latestConsumeHead(month: string, ownerId = 1): ConsumeHead | null {
  const head = get(
    `SELECT c.report_id AS report_id, MAX(c.fetched_at) AS fetched_at FROM renewal_month_consume c
    JOIN renewal_report r ON r.id = c.report_id AND r.uploaded_by = ?
    WHERE c.stat_month = ? GROUP BY c.report_id ORDER BY MAX(c.fetched_at) DESC, c.report_id DESC LIMIT 1`,
    ownerId,
    month,
  );
  const reportId = num(head?.report_id);
  if (reportId === null) return null;
  const stats = get(
    `SELECT COUNT(*) AS rows,
    COUNT(DISTINCT CASE WHEN TRIM(COALESCE(student_id, '')) <> '' THEN student_id END) AS students,
    COUNT(DISTINCT CASE WHEN TRIM(COALESCE(student_id, '')) <> '' THEN student_id || char(1) || COALESCE(subject, '') END) AS pairs,
    SUM(CASE WHEN student_id IS NOT NULL AND TRIM(student_id) <> '' THEN 1 ELSE 0 END) AS identified,
    SUM(consume_hours) AS hours, MAX(snapshot_dt) AS snapshot_dt, MAX(fetched_at) AS fetched_at
    FROM renewal_month_consume WHERE report_id = ? AND stat_month = ?`,
    reportId,
    month,
  );
  const rowCount = num(stats?.rows) ?? 0;
  if (rowCount === 0) return null;
  const identified = num(stats?.identified) ?? 0;
  return {
    reportId,
    rows: rowCount,
    students: identified > 0 ? num(stats?.students) : null,
    pairs: identified > 0 ? num(stats?.pairs) : null,
    hours: num(stats?.hours),
    snapshotDt: text(stats?.snapshot_dt),
    fetchedAt: text(stats?.fetched_at),
  };
}

interface TeachHead {
  detailRows: number;
  summaryRows: number;
  detailActual: number | null;
  summaryActual: number | null;
  detailPlan: number | null;
  summaryPlan: number | null;
  fetchedAt: string | null;
}
function teachHead(month: string, ownerId = 1): TeachHead {
  const head = get(
    `SELECT
    SUM(CASE WHEN is_summary = 0 THEN 1 ELSE 0 END) AS detail_rows,
    SUM(CASE WHEN is_summary = 1 THEN 1 ELSE 0 END) AS summary_rows,
    SUM(CASE WHEN is_summary = 0 THEN actual_hours END) AS detail_actual,
    SUM(CASE WHEN is_summary = 1 THEN actual_hours END) AS summary_actual,
    SUM(CASE WHEN is_summary = 0 THEN plan_hours END) AS detail_plan,
    SUM(CASE WHEN is_summary = 1 THEN plan_hours END) AS summary_plan,
    MAX(fetched_at) AS fetched_at FROM renewal_ops_teach_month WHERE owner_id = ? AND stat_month = ?`,
    ownerId,
    month,
  );
  const detailRows = num(head?.detail_rows) ?? 0;
  const summaryRows = num(head?.summary_rows) ?? 0;
  return {
    detailRows,
    summaryRows,
    detailActual: detailRows > 0 ? num(head?.detail_actual) : null,
    summaryActual: summaryRows > 0 ? num(head?.summary_actual) : null,
    detailPlan: detailRows > 0 ? num(head?.detail_plan) : null,
    summaryPlan: summaryRows > 0 ? num(head?.summary_plan) : null,
    fetchedAt: text(head?.fetched_at),
  };
}

function cashflowCheck(month: string, ownerId = 1): ReconciliationCheck {
  const row = get(
    `SELECT new_amount, renewal_amount, total_amount, target_amount, fetched_at FROM renewal_ops_cashflow_month WHERE owner_id = ? AND stat_month = ?`,
    ownerId,
    month,
  );
  const facts = latestFacts('cashflowOrgViewMon', month, ownerId);
  const metrics = [
    compareMetric('new_amount', '新签合同额', '元', num(row?.new_amount), facts.values.get('new_amount') ?? null),
    compareMetric(
      'renewal_amount',
      '续费合同额',
      '元',
      num(row?.renewal_amount),
      facts.values.get('renewal_amount') ?? null,
    ),
    compareMetric(
      'total_amount',
      '合同业绩合计',
      '元',
      num(row?.total_amount),
      facts.values.get('total_amount') ?? null,
    ),
    compareMetric(
      'target_amount',
      '学管现金流目标',
      '元',
      num(row?.target_amount),
      facts.values.get('target_amount') ?? null,
    ),
  ];
  const status = checkStatus(metrics);
  return {
    key: 'cashflow_facts',
    title: '现金流月表 ↔ 月度指标事实',
    question: '同一张 BI 现金流月报，逐项落库后是否仍保持一致？',
    status,
    summary: summaryFor(
      status,
      metrics,
      '新签、续费、合计与目标 4 项全部对得上。',
      '至少一侧缺少该月快照，暂不下结论。',
      '{n} 项不一致，可能发生在解析、转换或同步环节，需回看原始快照。',
    ),
    left: { label: '本地现金流月表', source: 'renewal_ops_cashflow_month', asOf: text(row?.fetched_at) },
    right: { label: 'BI 月报指标事实', source: 'cashflowOrgViewMon · total', asOf: facts.asOf },
    metrics,
    caveats: [
      '这是同一来源数据经两条落库路径后的一致性检查，可发现漏列、错位或计算变化，不独立证明原报表正确。',
      '金额相差不超过 0.01 元按对得上处理。',
    ],
  };
}

function consumeCountsCheck(month: string, consume: ConsumeHead | null, ownerId = 1): ReconciliationCheck {
  const facts = latestFacts('rptXhPersonConsumeSubjectMon', month, ownerId);
  const metrics = [
    compareMetric(
      'students',
      '去重学生数',
      '人',
      consume?.students ?? null,
      facts.values.get('total_student_count') ?? null,
    ),
    compareMetric(
      'pairs',
      '去重学生×科目数',
      '科次',
      consume?.pairs ?? null,
      facts.values.get('total_subject_count') ?? null,
    ),
  ];
  const status = checkStatus(metrics);
  return {
    key: 'consume_counts',
    title: '月消明细 ↔ 月报人数和科次',
    question: '从明细重新去重计数，能否还原 BI 月报的总人数与总科次？',
    status,
    summary: summaryFor(
      status,
      metrics,
      '去重学生数与去重学生×科目数均与月报总维度一致。',
      '缺少可计数的明细批次或月报总维度，不能以 0 代替。',
      '{n} 项计数不同，需检查明细过滤、学生编号空值或快照版本。',
    ),
    left: {
      label: '个性化月消明细' + (consume ? ' #' + consume.reportId : ''),
      source: 'renewal_month_consume（最新入库批次）',
      asOf: consume?.fetchedAt ?? null,
    },
    right: { label: 'BI 月报指标事实', source: 'rptXhPersonConsumeSubjectMon · total', asOf: facts.asOf },
    metrics,
    caveats: [
      '只比较最新入库的一个明细批次，避免同月多账号的相同快照重复累加；未按学管、科组或排除条件重切。',
      '月报只取 total 汇总，科组拆分不重复计入；明细直接按学生 ID、学生 ID+科目去重，不按姓名。',
    ],
  };
}

function teachingCheck(month: string, teach: TeachHead): ReconciliationCheck {
  const metrics = [
    compareMetric('actual_hours', '实际课时', '课时', teach.detailActual, teach.summaryActual),
    compareMetric('plan_hours', '计划课时', '课时', teach.detailPlan, teach.summaryPlan),
  ];
  const status = checkStatus(metrics);
  return {
    key: 'teaching_detail_sum',
    title: '教学月报分科行 ↔ 汇总行',
    question: '同一张教学月报内，分科明细加总是否等于汇总行？',
    status,
    summary: summaryFor(
      status,
      metrics,
      '实际课时与计划课时的明细合计均与汇总行一致。',
      '缺少分科行或汇总行，暂不能证明内部一致；缺失不按零处理。',
      '{n} 项不一致，可能存在重复汇总、未列科目或解析遗漏。',
    ),
    left: {
      label: '教学月报分科行合计',
      source: 'renewal_ops_teach_month · is_summary=0（' + teach.detailRows + ' 行）',
      asOf: teach.fetchedAt,
    },
    right: {
      label: '教学月报汇总行',
      source: 'renewal_ops_teach_month · is_summary=1（' + teach.summaryRows + ' 行）',
      asOf: teach.fetchedAt,
    },
    metrics,
    caveats: [
      '这是 BI 教学月报落库后的内部加总检查，不是跨系统核销；分科行与汇总行本应同口径。',
      '允许 0.01 课时舍入差；缺失汇总行时明确标为缺数据。',
    ],
  };
}

interface SelectedPlanWeek {
  weekStart: string;
  weekEnd: string;
  reportId: number;
  hours: number;
  fetchedAt: string | null;
}
function planFullWeeks(
  month: string,
  ownerId = 1,
): { hours: number | null; weeks: SelectedPlanWeek[]; asOf: string | null } {
  const from = month + '-01';
  const to = monthEnd(month);
  const groups = all(
    `SELECT report_id, week_start, week_end, SUM(plan_hours) AS hours, MAX(fetched_at) AS fetched_at
    FROM renewal_plan_course WHERE week_start >= ? AND week_end <= ? AND report_id IN (SELECT id FROM renewal_report WHERE uploaded_by = ?) GROUP BY report_id, week_start, week_end`,
    from,
    to,
    ownerId,
  );
  const chosen = new Map<string, SelectedPlanWeek>();
  for (const row of groups) {
    const weekStart = text(row.week_start);
    const weekEnd = text(row.week_end);
    const reportId = num(row.report_id);
    const hours = num(row.hours);
    if (!weekStart || !weekEnd || reportId === null || hours === null) continue;
    const candidate = { weekStart, weekEnd, reportId, hours, fetchedAt: text(row.fetched_at) };
    const old = chosen.get(weekStart);
    if (
      !old ||
      String(candidate.fetchedAt ?? '') > String(old.fetchedAt ?? '') ||
      (String(candidate.fetchedAt ?? '') === String(old.fetchedAt ?? '') && candidate.reportId > old.reportId)
    )
      chosen.set(weekStart, candidate);
  }
  const weeks = [...chosen.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  return {
    hours: weeks.length > 0 ? round2(weeks.reduce((sum, week) => sum + week.hours, 0)) : null,
    weeks,
    asOf: latestIso(...weeks.map((week) => week.fetchedAt)),
  };
}

function attendanceMonth(
  ownerId: number,
  month: string,
): { hours: number | null; rows: number; asOf: string | null; fetchedAt: string | null } {
  const head = get(
    `SELECT snapshot_dt, fetched_at FROM renewal_personal_attendance WHERE owner_id = ? AND stat_month = ? ORDER BY snapshot_dt DESC, fetched_at DESC LIMIT 1`,
    ownerId,
    month,
  );
  const snapshotDt = text(head?.snapshot_dt);
  if (!snapshotDt) return { hours: null, rows: 0, asOf: null, fetchedAt: null };
  const stats = get(
    `SELECT COUNT(*) AS rows, SUM(duration_hours) AS hours, MAX(fetched_at) AS fetched_at FROM renewal_personal_attendance
    WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ? AND charged = 1 AND duration_hours IS NOT NULL`,
    ownerId,
    month,
    snapshotDt,
  );
  const rowCount = num(stats?.rows) ?? 0;
  return {
    hours: rowCount > 0 ? num(stats?.hours) : null,
    rows: rowCount,
    asOf: snapshotDt,
    fetchedAt: text(stats?.fetched_at),
  };
}

export function listReconciliationMonths(ownerId = 1): string[] {
  const rows = all(
    `SELECT stat_month FROM renewal_ops_cashflow_month WHERE owner_id = ?
    UNION SELECT stat_month FROM renewal_ops_teach_month WHERE owner_id = ?
    UNION SELECT stat_month FROM renewal_month_consume c JOIN renewal_report r ON r.id = c.report_id WHERE r.uploaded_by = ?
    UNION SELECT stat_month FROM renewal_personal_attendance WHERE owner_id = ?`,
    ownerId,
    ownerId,
    ownerId,
    ownerId,
  );
  return [...new Set(rows.map((row) => text(row.stat_month)).filter((value): value is string => isMonth(value)))]
    .sort()
    .reverse();
}

export function getReconciliationCenter(
  ownerId: number,
  month?: string | null,
  now = new Date(),
): ReconciliationCenter {
  const selected = isMonth(month)
    ? month
    : new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).format(now);
  const months = listReconciliationMonths(ownerId);
  if (!months.includes(selected)) months.push(selected);
  months.sort().reverse();
  const consume = latestConsumeHead(selected, ownerId);
  const teach = teachHead(selected, ownerId);
  const plan = planFullWeeks(selected, ownerId);
  const attendance = attendanceMonth(ownerId, selected);
  const checks = [
    cashflowCheck(selected, ownerId),
    consumeCountsCheck(selected, consume, ownerId),
    teachingCheck(selected, teach),
  ];
  const left = consume?.hours ?? null;
  const right = teach.summaryActual ?? null;
  const delta = left !== null && right !== null ? round2(left - right) : null;
  const comparisonStatus: ReconciliationStatus =
    delta === null ? 'incomplete' : Math.abs(delta) <= 0.01 ? 'matched' : 'different';
  const comparisonMessage =
    delta === null
      ? '缺少个性化月报课消或教学月报实际课时的汇总值，暂不能比较。'
      : comparisonStatus === 'matched'
        ? '两个已落库月报现值一致；仍需留意各自覆盖范围与采集时点。'
        : '个性化月报课消 ' +
          left +
          ' h，全中心教学月报实际 ' +
          right +
          ' h，差额 ' +
          delta +
          ' h。两张报表的口径与截止时点尚未确认一致，差额只陈列待核实，不归因、不互相覆盖。';
  const planRange =
    plan.weeks.length > 0 ? { from: plan.weeks[0].weekStart, to: plan.weeks[plan.weeks.length - 1].weekEnd } : null;
  const sources: HourConcept[] = [
    {
      key: 'personalized_month',
      label: '个性化月报课消',
      value: left,
      unit: 'h',
      source: consume ? 'renewal_month_consume #' + consume.reportId : 'renewal_month_consume',
      scope: '全中心个性化 · 已落库最新批次',
      definition: 'BI 个性化月报的课消汇总字段按学生明细加总。',
      asOf: consume?.fetchedAt ?? null,
      range: { from: selected + '-01', to: monthEnd(selected) },
      detail: consume
        ? consume.rows + ' 行明细 · 去重 ' + (consume.students ?? '—') + ' 名学生 · 快照 ' + (consume.snapshotDt ?? '—')
        : '所选月份尚未入库',
    },
    {
      key: 'teaching_actual',
      label: '全中心教学月报实际课时',
      value: right,
      unit: 'h',
      source: 'renewal_ops_teach_month · 汇总行',
      scope: '全中心教学月报 · 汇总行',
      definition: 'BI 教学月报中已列示的实际课时汇总，是报表确认值，不一定是逐节考勤的已扣费结果。',
      asOf: teach.fetchedAt,
      range: { from: selected + '-01', to: monthEnd(selected) },
      detail:
        teach.summaryRows > 0
          ? '汇总行 ' + teach.summaryRows + ' 行 · 分科行 ' + teach.detailRows + ' 行'
          : '所选月份尚未入库',
    },
    {
      key: 'plan_full_weeks',
      label: '整周排课计划小时',
      value: plan.hours,
      unit: 'h',
      source: 'renewal_plan_course · 每周最新快照',
      scope: '当前最新排课计划的整周参考 · 含未来计划',
      definition: '仅汇总周一至周日完整落在所选月的自然周，每周取最新入库排课快照的 plan_hours。',
      asOf: plan.asOf,
      range: planRange,
      detail:
        plan.weeks.length > 0
          ? plan.weeks.length +
            ' 个完整周 · ' +
            plan.weeks.map((week) => week.weekStart.slice(5) + '起').join('、') +
            '；跨月周未计入，计划不等于实际消耗。'
          : '没有完整落在本月的已存排课周',
    },
    {
      key: 'attendance_charged',
      label: '当前账号逐节已扣费小时',
      value: attendance.hours,
      unit: 'h',
      source: 'renewal_personal_attendance · 本账号最新快照',
      scope: '仅当前账号 · 已确认且已扣费的课节',
      definition: '按该月最新快照提取 charged=1 且时长有效的课节，累加 duration_hours。',
      asOf: attendance.asOf,
      range: { from: selected + '-01', to: monthEnd(selected) },
      detail:
        attendance.rows > 0
          ? attendance.rows + ' 节已扣费课次' + (attendance.fetchedAt ? ' · 入库 ' + attendance.fetchedAt : '')
          : '本账号所选月份尚无已扣费快照行',
    },
  ];
  return {
    month: selected,
    months,
    generatedAt: now.toISOString(),
    checks,
    hours: { sources, monthlyComparison: { left, right, delta, status: comparisonStatus, message: comparisonMessage } },
    notes: [
      '自动核对只比较可还原的等式：同一来源的两条落库路径、明细去重计数对月报汇总、月报分科对汇总。状态只描述这几项，不代表业务事实都正确。',
      '课时四项观察的是不同颗粒与截止时点：月报、整周计划、账号逐节扣费不能直接相加或互相抵消。差额不会被写回任何来源数据。',
      '月报课消对教学实际课时的差额单列待核实；未确认共同范围与截止时点前，不把差额解释成退费、漏课或记账错误。',
      '所有核对只使用当前账号归属的数据；同月可能有多份快照时，明细示例只选当前账号最新入库批次。',
    ],
  };
}
