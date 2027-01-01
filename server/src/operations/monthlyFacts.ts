import { renewalDb } from '../renewal/db.js';
import {
  DEFAULT_ORG_ID,
  fetchActiveStopDetail,
  fetchMonthConsume,
  fetchReportRows,
  fetchSubjectStatusLive,
  type BiSession,
} from '../renewal/biClient.js';
import { resolveMonthReport } from '../renewal/monthReport.js';
import {
  DEPT_ARTS_ID as PLATFORM_ARTS_ID,
  DEPT_MATH_ID as PLATFORM_MATH_ID,
  DEPT_SCIENCE_ID as PLATFORM_SCIENCE_ID,
} from '../config/platform.js';

/**
 * 月度指标的 BI 取数：一份 select、一次请求，把「三个月一拉」变成「一次拉三个月」。
 *
 * 关键口径（2026-12-12 用真实 BI 抓包核过）：
 *  - 月报表的 sum_month 必须是区间串 "202512$$202612"，传单月或别的键名 BI 直接 401/1002；
 *  - 三科组在 BI 里是一手维度：数学组 / 文科组 / 理综组各有一个维度 ID（由 DEPT_*_ID 环境变量配置）；
 *  - 营业收入没有科组维度，只有校区，所以它只进「校区合计」那列；
 *  - 个性化辅导科次也没有科组维度，但给了分科科次列，按语数英/理化生拆出三组。
 */

export const SUBJECT_GROUPS = ['数学组', '文科组', '理综组'] as const;
export type SubjectGroup = (typeof SUBJECT_GROUPS)[number];

export const GROUP_DIM_ID: Record<SubjectGroup, string> = {
  数学组: PLATFORM_MATH_ID,
  文科组: PLATFORM_ARTS_ID,
  理综组: PLATFORM_SCIENCE_ID,
};

/** 科目名 → 科组。快照表按科目落库，矩阵要按科组，映射只此一处。 */
export function groupOfSubject(subject: string | null): SubjectGroup | null {
  const name = (subject ?? '').trim();
  if (!name) return null;
  if (name.includes('数学')) return '数学组';
  if (/语文|英语|政治|历史|地理/.test(name)) return '文科组';
  if (/物理|化学|生物|科学/.test(name)) return '理综组';
  return null;
}

/** '2026-12' → '202612' */
export function sumMonthOf(month: string): string {
  return month.replace('-', '');
}

/** 月份区间串：BI 只认这个形状，传单月会 401。 */
export function monthRangeOf(months: string[]): string {
  const sorted = [...months].sort();
  return sumMonthOf(sorted[0]) + '$$' + sumMonthOf(sorted[sorted.length - 1]);
}

/** 含当月在内的最近 count 个月，倒序。 */
export function recentMonths(count: number, today = new Date()): string[] {
  const out: string[] = [];
  let year = today.getFullYear();
  let month = today.getMonth() + 1;
  for (let i = 0; i < count; i += 1) {
    out.push(year + '-' + String(month).padStart(2, '0'));
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return out;
}

/**
 * 快照日：取该月最后一天；当月则取今天（BI 对未来的日期会返空）。
 * 例如 2026-11 → 20261130、2026-12 → 20261212。
 */
export function snapshotDtOf(month: string, today = new Date()): string {
  const [yearText, monthText] = month.split('-');
  const year = Number(yearText);
  const mon = Number(monthText);
  const lastDay = new Date(year, mon, 0).getDate();
  const nowMonth = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
  const day = month >= nowMonth ? today.getDate() : lastDay;
  return yearText + monthText.padStart(2, '0') + String(day).padStart(2, '0');
}

interface ReportPlan {
  code: string;
  /** 组级维度传 [三组]，校区只传 ALL_ID */
  withGroups: boolean;
  /** select 里除 sum_month/org_id 之外的必填项 */
  extras: Record<string, string[]>;
  orderBy: Array<{ key: string; asc: boolean }>;
}

const ALL = ['ALL_ID'];

const REPORTS: ReportPlan[] = [
  {
    code: 'subjectGroupSaturationMon',
    withGroups: true,
    extras: { subject_group_id: ALL, subject_id: ALL },
    orderBy: [
      { key: 'sum_month', asc: false },
      { key: 'org_order', asc: true },
      { key: 'subject_group_id', asc: true },
      { key: 'subject_id', asc: true },
    ],
  },
  {
    code: 'subjectGroupRenewFinishMon',
    withGroups: true,
    extras: { subject_group_id: ALL, subject_id: ALL, branch_tag_id: ALL, product_type: ALL, grade_id: ALL },
    orderBy: [
      { key: 'sum_month', asc: false },
      { key: 'org_order', asc: true },
      { key: 'subject_group_id', asc: true },
    ],
  },
  {
    code: 'subjectGroupActiveStopMon',
    withGroups: true,
    extras: { subject_group_id: ALL, subject_id: ALL, branch_tag_id: ALL, product_type: ALL, grade_id: ALL },
    orderBy: [
      { key: 'sum_month', asc: false },
      { key: 'org_order', asc: true },
      { key: 'subject_group_id', asc: true },
    ],
  },
  {
    code: 'rptXhPersonConsumeSubjectMon',
    withGroups: false,
    extras: { branch_tag_id: ALL, product_type: ALL, grade_id: ALL, product_character_id: ALL },
    orderBy: [
      { key: 'sum_month', asc: false },
      { key: 'org_order', asc: true },
    ],
  },
  {
    code: 'rptXhIncomeCampusMon',
    withGroups: false,
    extras: { branch_tag_id: ALL, grade_id: ALL },
    orderBy: [
      { key: 'sum_month', asc: false },
      { key: 'org_order', asc: true },
      { key: 'grade_order', asc: true },
    ],
  },
];

/** 这些列是维度文案，当指标写进事实表只会污染看板。 */
const DIMENSION_PROPS = new Set([
  'sum_month',
  'month',
  'month_name',
  'period_name',
  'between_date',
  'dt_name',
  'group_name',
  'area_name',
  'branch_name',
  'campus_name',
  'branch_tag_name',
  'subject_group_name',
  'subject_name',
  'grade_name',
  'product_type_name',
  'product_character_name',
  'teacher_name',
  'teacher_no',
  'org_order',
  'grade_order',
]);

const PERCENT_PROPS = new Set(['saturation_value', 'renew_finish_rate', 'subject_active_stop_rate']);

interface FactRow {
  report_code: string;
  stat_month: string;
  metric_key: string;
  metric_label: string;
  unit: string;
  value: number;
  dim_type: 'total' | 'subjectGroup';
  dim_value: string;
  rows: number;
}

function monthOfRow(raw: Record<string, unknown>): string | null {
  const value = raw.sum_month ?? raw.month ?? raw.month_name ?? raw.period_name;
  const text = String(value ?? '').trim();
  const dash = text.match(/^(\d{4})-(\d{1,2})/);
  if (dash) return dash[1] + '-' + String(Number(dash[2])).padStart(2, '0');
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 6) return digits.slice(0, 4) + '-' + digits.slice(4, 6);
  return null;
}

function factsOfRow(
  raw: Record<string, unknown>,
  plan: ReportPlan,
  month: string,
  dimType: FactRow['dim_type'],
  dimValue: string,
): FactRow[] {
  const out: FactRow[] = [];
  for (const [key, rawValue] of Object.entries(raw)) {
    if (DIMENSION_PROPS.has(key) || key.endsWith('_order')) continue;
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) continue;
    out.push({
      report_code: plan.code,
      stat_month: month,
      metric_key: key,
      metric_label: key,
      unit: PERCENT_PROPS.has(key) ? 'pct' : 'number',
      value: rawValue,
      dim_type: dimType,
      dim_value: dimValue,
      rows: 1,
    });
  }
  return out;
}

const insertFact = () =>
  renewalDb.prepare(
    'INSERT INTO renewal_metric_fact (owner_id, report_id, report_code, stat_month, metric_key, metric_label, unit, value, dim_type, dim_value, rows, fetched_at)' +
      ' VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)' +
      ' ON CONFLICT(owner_id, report_code, stat_month, metric_key, dim_type, dim_value)' +
      ' DO UPDATE SET value = excluded.value, unit = excluded.unit, metric_label = excluded.metric_label, rows = excluded.rows, fetched_at = excluded.fetched_at',
  );

/** 某张报表某个月的旧事实先清掉：重同步不该留下上一次的残留键。 */
const clearFacts = () =>
  renewalDb.prepare('DELETE FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ?');

export interface MonthlySyncResult {
  months: string[];
  reports: Array<{ code: string; rows: number; months: number; error?: string }>;
  snapshotRows: number;
  /** 停课 / 停课激活事件明细写了几行；0 + stopEventError 表示这次没取到 */
  stopEvents: number;
  stopEventError?: string;
}

/**
 * 把 months 覆盖的区间一次性拉齐，按「报表 × 月 × 维度」写进 renewal_metric_fact。
 * 传 [三组] 时 BI 每个组各回一行，共 3 行/月；校区合计另起一次 ALL_ID 请求。
 */
export async function syncMonthlyFacts(
  session: BiSession,
  months: string[],
  options: { withSnapshots?: boolean; today?: Date; ownerId?: number } = {},
): Promise<MonthlySyncResult> {
  const ownerId = options.ownerId ?? 1;
  const orgId = session.orgId || DEFAULT_ORG_ID;
  const today = options.today ?? new Date();
  const range = monthRangeOf(months);
  const result: MonthlySyncResult = { months: [...months].sort(), reports: [], snapshotRows: 0, stopEvents: 0 };
  const write = insertFact();
  const clear = clearFacts();

  for (const plan of REPORTS) {
    try {
      const requests: Array<{ dimType: FactRow['dim_type']; dimValue: string; dims: string[] }> = [
        { dimType: 'total', dimValue: '', dims: ALL },
      ];
      if (plan.withGroups) {
        for (const group of SUBJECT_GROUPS) {
          requests.push({ dimType: 'subjectGroup', dimValue: group, dims: [GROUP_DIM_ID[group]] });
        }
      }
      let totalRows = 0;
      const touched = new Set<string>();
      for (const request of requests) {
        const select: Record<string, unknown> = { sum_month: [range], org_id: [orgId] };
        for (const [key, value] of Object.entries(plan.extras)) {
          select[key] = key === 'subject_group_id' ? request.dims : value;
        }
        const rows = await fetchReportRows(session, plan.code, select, plan.orderBy);
        totalRows += rows.length;
        const byMonth = new Map<string, FactRow[]>();
        for (const raw of rows) {
          const month = monthOfRow(raw);
          if (!month || !months.includes(month)) continue;
          const facts = factsOfRow(raw, plan, month, request.dimType, request.dimValue);
          const list = byMonth.get(month) ?? [];
          list.push(...facts);
          byMonth.set(month, list);
        }
        for (const [month, facts] of byMonth) {
          if (!touched.has(month)) {
            clear.run(ownerId, plan.code, month);
            touched.add(month);
          }
          for (const fact of facts) {
            write.run(
              ownerId,
              fact.report_code,
              fact.stat_month,
              fact.metric_key,
              fact.metric_label,
              fact.unit,
              fact.value,
              fact.dim_type,
              fact.dim_value,
              fact.rows,
              new Date().toISOString(),
            );
          }
        }
      }
      result.reports.push({ code: plan.code, rows: totalRows, months: touched.size });
    } catch (error) {
      result.reports.push({ code: plan.code, rows: 0, months: 0, error: (error as Error).message });
    }
  }

  // 个性化辅导科次没有科组维度，但给了分科科次列，按科目拆成三组写事实
  const consumeGroups: Array<[SubjectGroup, string[]]> = [
    ['数学组', ['math_subject_count']],
    [
      '文科组',
      ['chn_subject_count', 'eng_subject_count', 'pol_subject_count', 'his_subject_count', 'geo_subject_count'],
    ],
    ['理综组', ['phy_subject_count', 'chem_subject_count', 'bio_subject_count', 'sci_subject_count']],
  ];
  for (const month of months) {
    const totalRow = renewalDb
      .prepare(
        "SELECT value FROM renewal_metric_fact WHERE owner_id = ? AND report_code = 'rptXhPersonConsumeSubjectMon' AND stat_month = ? AND metric_key = 'total_subject_count' AND dim_type = 'total'",
      )
      .get(ownerId, month) as { value: number } | undefined;
    if (!totalRow) continue;
    for (const [group, props] of consumeGroups) {
      let sum = 0;
      for (const prop of props) {
        const hit = renewalDb
          .prepare(
            "SELECT value FROM renewal_metric_fact WHERE owner_id = ? AND report_code = 'rptXhPersonConsumeSubjectMon' AND stat_month = ? AND metric_key = ? AND dim_type = 'total'",
          )
          .get(ownerId, month, prop) as { value: number } | undefined;
        sum += Number(hit?.value ?? 0);
      }
      write.run(
        ownerId,
        'rptXhPersonConsumeSubjectMon',
        month,
        'total_subject_count',
        'total_subject_count',
        'number',
        sum,
        'subjectGroup',
        group,
        1,
        new Date().toISOString(),
      );
    }
  }

  // 停课事件明细：流失率分子两个数的权威来源，取代相邻两月快照相减。
  // 取不到只记错误、不抛：看板会退回快照差值并在格子上写明来源。
  const stopSync = await syncActiveStopEvents(session, months, ownerId);
  result.stopEvents = stopSync.rows;
  if (stopSync.error) result.stopEventError = stopSync.error;

  if (options.withSnapshots !== false) {
    result.snapshotRows = await syncStatusSnapshots(session, months, today, ownerId);
  }
  return result;
}

/**
 * 停课 / 停课激活事件明细落库。
 *
 * BI 的「科组科次激停比（月）」明细里有一列「状态」，取值是「本月新增停课」「停课激活」——
 * 这是 BI 唯一直接给出「激活」的地方。抓一次，按月清掉旧的再写，和别的报表一样可重复同步。
 */
export async function syncActiveStopEvents(
  session: BiSession,
  months: string[],
  ownerId = 1,
): Promise<{ rows: number; error?: string }> {
  const started = Date.now();
  const now = new Date().toISOString();
  const title = '科组科次激停比（月）明细';
  const writeSync = renewalDb.prepare(
    'INSERT INTO renewal_metric_sync (owner_id, report_code, title, status, rows, months, columns_used, missing, message, fetched_at, duration_ms)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)' +
      ' ON CONFLICT(owner_id, report_code) DO UPDATE SET title = excluded.title, status = excluded.status, rows = excluded.rows,' +
      ' months = excluded.months, message = excluded.message, fetched_at = excluded.fetched_at, duration_ms = excluded.duration_ms',
  );
  try {
    const rows = await fetchActiveStopDetail(session, months);
    const clear = renewalDb.prepare('DELETE FROM renewal_active_stop_event WHERE owner_id = ? AND stat_month = ?');
    const insert = renewalDb.prepare(
      'INSERT OR REPLACE INTO renewal_active_stop_event (owner_id, stat_month, student_id, subject, subject_group, product_type, status, biz_date, student_name, grade, campus, manager, teacher, fetched_at)' +
        ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    let written = 0;
    renewalDb.transaction(() => {
      for (const month of months) clear.run(ownerId, month);
      for (const row of rows) {
        if (!row.month || !months.includes(row.month)) continue;
        insert.run(
          ownerId,
          row.month,
          row.studentId,
          row.subject ?? '',
          row.subjectGroup,
          row.productType ?? '',
          row.status,
          row.bizDate,
          row.studentName,
          row.grade,
          row.campus,
          row.manager,
          row.teacher,
          now,
        );
        written += 1;
      }
    })();
    writeSync.run(
      ownerId,
      'subjectGroupActiveStopDetailMon',
      title,
      'ok',
      written,
      months.join(','),
      null,
      null,
      null,
      now,
      Date.now() - started,
    );
    return { rows: written };
  } catch (error) {
    const message = (error as Error).message;
    writeSync.run(
      ownerId,
      'subjectGroupActiveStopDetailMon',
      title,
      'failed',
      0,
      months.join(','),
      null,
      null,
      message,
      now,
      Date.now() - started,
    );
    return { rows: 0, error: message };
  }
}

/**
 * 科目状态月快照。BI 的 rptOooStudentSubjectStatusDetail 支持传历史 dt，
 * 按 dt 重建当日状态与余额，所以历史月份也能补。停课 / 激活已改由激停比明细直接给，快照只作兜底。
 */
export async function syncStatusSnapshots(
  session: BiSession,
  months: string[],
  today = new Date(),
  ownerId = 1,
): Promise<number> {
  const clear = renewalDb.prepare('DELETE FROM renewal_subject_status_month WHERE owner_id = ? AND stat_month = ?');
  const insert = renewalDb.prepare(
    'INSERT OR REPLACE INTO renewal_subject_status_month (owner_id, stat_month, student_id, subject, product_type, student_name, grade, campus, subject_status, remaining_hours, change_date, fetched_at)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  let written = 0;
  for (const month of months) {
    const dt = snapshotDtOf(month, today);
    let rows;
    try {
      rows = await fetchSubjectStatusLive(session, dt);
    } catch {
      continue;
    }
    const run = renewalDb.transaction((items: typeof rows) => {
      clear.run(ownerId, month);
      for (const row of items) {
        if (!row.studentId || !row.subject) continue;
        insert.run(
          ownerId,
          month,
          row.studentId,
          row.subject,
          row.courseProduct ?? '',
          row.studentName,
          row.grade,
          null,
          row.subjectStatus,
          row.remainingHours,
          row.changeDate,
          new Date().toISOString(),
        );
        written += 1;
      }
    });
    run(rows);
  }
  return written;
}

/**
 * 课时消耗按月回填。
 *
 * BI 同步只把「最新统计月」整份写进 renewal_month_consume，所以切到上个月就是空的；
 * 这里缺哪个月补哪个月，已经有的月份不动（Excel 上传的那份优先）。
 * report_id 是 NOT NULL + 外键，所以每个月都要挂到该月那条报告上，没有就现建一条 bi:consume。
 */
export interface ConsumeBackfill {
  month: string;
  rows: number;
  skipped: boolean;
}

export async function syncConsumeHistory(
  session: BiSession,
  months: string[],
  userId: number,
  options: { force?: boolean } = {},
): Promise<ConsumeBackfill[]> {
  const out: ConsumeBackfill[] = [];
  const count = renewalDb.prepare(
    'SELECT COUNT(*) AS n FROM renewal_month_consume c JOIN renewal_report r ON r.id = c.report_id WHERE c.stat_month = ? AND r.uploaded_by = ?',
  );
  const clear = renewalDb.prepare('DELETE FROM renewal_month_consume WHERE report_id = ? AND stat_month = ?');
  const insert = renewalDb.prepare(`
    INSERT INTO renewal_month_consume
      (report_id, stat_month, snapshot_dt, student_id, student_name, grade, manager, manager_no,
       subject, teacher, teacher_no, product_character, product_type, consume_hours,
       real_amount, total_amount, promotion_amount, fetched_at, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const month of [...months].sort()) {
    const existing = (count.get(month, userId) as { n: number }).n;
    if (existing > 0 && !options.force) {
      out.push({ month, rows: existing, skipped: true });
      continue;
    }
    const rows = await fetchMonthConsume(session, Number(sumMonthOf(month)));
    const target = resolveMonthReport(userId, month, {
      fileName: 'BI 课时消耗',
      fileHashPrefix: 'bi:consume',
      note: 'BI 个性化辅导明细（按月回填）',
    });
    const fetchedAt = new Date().toISOString();
    const snapshotDt = snapshotDtOf(month);
    renewalDb.transaction(() => {
      clear.run(target.reportId, month);
      for (const row of rows) {
        insert.run(
          target.reportId,
          month,
          snapshotDt,
          row.studentId,
          row.studentName,
          row.grade,
          row.manager,
          row.managerNo,
          row.subject,
          row.teacher,
          row.teacherNo,
          row.productCharacter,
          row.productType,
          row.consumeHours,
          row.realAmount,
          row.totalAmount,
          row.promotionAmount,
          fetchedAt,
          row.sourceRow,
        );
      }
    })();
    out.push({ month, rows: rows.length, skipped: false });
  }
  return out;
}

/** 已快照的月份（倒序），前端月份选择器用。 */
export function snapshotMonths(ownerId = 1): string[] {
  const rows = renewalDb
    .prepare(
      'SELECT DISTINCT stat_month AS month FROM renewal_subject_status_month WHERE owner_id = ? ORDER BY stat_month DESC',
    )
    .all(ownerId) as Array<{ month: string }>;
  return rows.map((row) => row.month);
}
