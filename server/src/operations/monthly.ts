import { renewalDb } from '../renewal/db.js';
import { departmentOf, loadManualDepartments, type DepartmentContext } from '../renewal/personDepartment.js';
import { SUBJECT_GROUPS, groupOfSubject, recentMonths, type SubjectGroup } from './monthlyFacts.js';
import { ALL_METRIC_REPORTS } from './metricCatalog.js';
import { teachingServiceBlocks, type TeachingServiceBlock } from './teachingSync.js';
import { getTeachingServiceBoard, TEACHING_MODELS } from './teachingService.js';
import { readPersonalizedConsume } from './personalizedConsume.js';

/** 矩阵的四列：三科组 + 校区合计。顺序即展示顺序。 */
export const MATRIX_COLUMNS = [...SUBJECT_GROUPS, '校区'] as const;
export type MatrixColumn = (typeof MATRIX_COLUMNS)[number];

const TEACHING_CODES = ALL_METRIC_REPORTS.filter((def) => def.source === 'teaching').map((def) => def.code);

export interface MatrixCell {
  value: number | null;
  /** 一格要讲多件事时用它（3S 四块完成率），优先于 value 展示 */
  text?: string;
  /** 单位：pct / hours / count / ratio */
  unit: 'pct' | 'count' | 'hours' | 'ratio';
  /** 分子/分母或拆解说明，鼠标悬停可见 */
  detail: string | null;
  /** 这一格依赖的数据还没同步 */
  stale: boolean;
  /** 这一格没有这个维度：3S 是校区级统计，三个科组格不适用，画「—」而不是「待同步」 */
  na?: boolean;
}

export interface MatrixRow {
  key: string;
  label: string;
  hint: string;
  cells: Record<MatrixColumn, MatrixCell>;
}

export interface ChurnPart {
  label: string;
  value: number;
  /** 点开能看明细的那种 */
  drill: 'finish' | 'stop' | 'active' | null;
}

export interface ChurnDetail {
  key: ChurnDetailScope;
  /** 当前明细按哪一列筛选：科组或校区合计 */
  column: MatrixColumn;
  title: string;
  rows: Array<{
    student: string;
    subject: string;
    /** 科目映射后的科组；映射不出（其他/心理/体育等）记「未归类」，只在校区合计里出现 */
    group: string;
    /** 事件类型：新增结课 / 新增停课 / 停课激活 */
    event: string;
    eventKey: ChurnDetailKey;
    date: string;
    note: string;
  }>;
}

export type ChurnDetailKey = 'finish' | 'stop' | 'active';
export type ChurnDetailScope = ChurnDetailKey | 'all';

export const CHURN_EVENT_LABEL: Record<ChurnDetailKey, string> = {
  finish: '新增结课',
  stop: '新增停课',
  active: '停课激活',
};

export interface StructureSlice {
  label: string;
  value: number;
  share: number;
}

export interface MonthlyBoard {
  month: string;
  months: string[];
  dataThrough: string | null;
  columns: MatrixColumn[];
  rows: MatrixRow[];
  churn: {
    rate: number | null;
    finish: number;
    stop: number;
    reactivated: number;
    subjects: number;
    /** 三组 + 校区各一行，页面按列展示 */
    byColumn: Record<
      MatrixColumn,
      { rate: number | null; finish: number; stop: number; reactivated: number; subjects: number }
    >;
  };
  revenue: { month: string; total: number; byProduct: StructureSlice[] };
  cashflow: {
    month: string;
    total: number;
    byProduct: StructureSlice[];
    byContract: StructureSlice[];
    /** @deprecated BOSS 的 signStaffOrganization 是学习中心，不是部门；新代码用 byDepartment */
    byOrg: StructureSlice[];
    byDepartment: StructureSlice[];
  };
  consumption: { months: string[]; hours: number[]; subjects: number[]; students: number[] };
  /** 3S 四块：每块的完成率 + 上次同步结果，页面按块展示并能点「从教学平台同步」 */
  service: {
    done: number;
    total: number;
    missing: string[];
    syncedAt: string | null;
    blocks: TeachingServiceBlock[];
  };
  stale: string[];
}

function numberAt(
  reportCode: string,
  month: string,
  key: string,
  dimType: 'total' | 'subjectGroup',
  dimValue: string,
  ownerId = 1,
): number | null {
  const row = renewalDb
    .prepare(
      'SELECT value FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ? AND metric_key = ? AND dim_type = ? AND dim_value = ?',
    )
    .get(ownerId, reportCode, month, key, dimType, dimValue === '校区' ? '' : dimValue) as
    { value: number } | undefined;
  return row ? Number(row.value) : null;
}

function dimOf(column: MatrixColumn): { dimType: 'total' | 'subjectGroup'; dimValue: string } {
  return column === '校区' ? { dimType: 'total', dimValue: '' } : { dimType: 'subjectGroup', dimValue: column };
}

/** 快照兜底：相邻两月科目状态相减，按科目映射到科组。BI 激停比明细缺失时才走这里。 */
function statusMoves(month: string, prevMonth: string | null, ownerId = 1): { stop: number; active: number } {
  if (!prevMonth) return { stop: 0, active: 0 };
  const rows = renewalDb
    .prepare(
      'SELECT cur.subject AS subject, cur.subject_status AS cur, prev.subject_status AS prev' +
        ' FROM renewal_subject_status_month cur' +
        ' LEFT JOIN renewal_subject_status_month prev' +
        '   ON prev.owner_id = cur.owner_id AND prev.stat_month = ? AND prev.student_id = cur.student_id AND prev.subject = cur.subject AND prev.product_type = cur.product_type' +
        ' WHERE cur.owner_id = ? AND cur.stat_month = ?',
    )
    .all(prevMonth, ownerId, month) as Array<{ subject: string; cur: string | null; prev: string | null }>;
  let stop = 0;
  let active = 0;
  for (const row of rows) {
    const now = (row.cur ?? '').trim();
    const before = (row.prev ?? '').trim();
    if (now === '停课' && before && before !== '停课') stop += 1;
    if (before === '停课' && now && now !== '停课') active += 1;
  }
  return { stop, active };
}

interface StopEventRow {
  subject: string | null;
  subject_group: string | null;
  status: string;
}

/** 某月的停课事件明细（BI 激停比）。有事件就用它，没有才退回两月快照差值。 */
function stopEventsOf(month: string, ownerId = 1): StopEventRow[] {
  return renewalDb
    .prepare(
      'SELECT subject, subject_group, status FROM renewal_active_stop_event WHERE owner_id = ? AND stat_month = ?',
    )
    .all(ownerId, month) as StopEventRow[];
}

/**
 * 这个月的事件明细同步过没有（哪怕 0 行也算同步过）。
 * 0 行是「这个月真的没人停课」，和「没同步」必须分开：前者可信地报 0，后者才退回快照。
 */
function stopEventsSynced(month: string, ownerId = 1): boolean {
  const row = renewalDb
    .prepare(
      "SELECT status, months FROM renewal_metric_sync WHERE report_code = 'subjectGroupActiveStopDetailMon' AND owner_id = ?",
    )
    .get(ownerId) as { status: string; months: string | null } | undefined;
  if (!row || row.status !== 'ok') return false;
  return (row.months ?? '')
    .split(',')
    .map((text) => text.trim())
    .includes(month);
}

/** BI 状态列的两种取值：本月新增停课 / 停课激活。文案可能带前后缀，用包含关系判定。 */
function isStopStatus(status: string): boolean {
  const text = (status ?? '').trim();
  return text.includes('新增停课') || (text.includes('停课') && !text.includes('激活'));
}

function isActiveStatus(status: string): boolean {
  return (status ?? '').trim().includes('激活');
}

/** BI 的科组名（数学组 / 文科组 / 理综组）→ 矩阵列；认不出时退回按科目映射。 */
function subjectGroupOf(name: string | null): SubjectGroup | null {
  const text = (name ?? '').trim();
  if (!text) return null;
  const hit = SUBJECT_GROUPS.find((group) => text === group || text.includes(group) || group.includes(text));
  return hit ?? null;
}

function pct(value: number | null, digits = 1): number | null {
  return value === null ? null : Math.round(value * 1000) / 10;
}

function num(value: number | null, digits = 1): string {
  return value === null ? '' : String(Math.round(value * 10 ** digits) / 10 ** digits);
}

/** 教学服务 3S：四块里这个月拿到几块（课堂反馈 / 个辅方案 / 阶段评估 / 课前备课）。 */
function serviceDone(month: string, ownerId = 1): { done: number; total: number; missing: string[] } {
  const labels: Record<string, string> = {
    'teaching.feedback': '课堂反馈',
    'teaching.tutorplan': '个辅方案',
    'teaching.evaluate_analysis': '阶段评估',
    'teaching.prepare': '课前备课',
  };
  const missing: string[] = [];
  let done = 0;
  for (const code of TEACHING_CODES) {
    const hit = renewalDb
      .prepare(
        'SELECT COUNT(*) AS n FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ?',
      )
      .get(ownerId, code, month) as { n: number };
    if (Number(hit.n) > 0) done += 1;
    else missing.push(labels[code] ?? code);
  }
  return { done, total: TEACHING_CODES.length, missing };
}

function matrixCell(
  column: MatrixColumn,
  read: (dimType: 'total' | 'subjectGroup', dimValue: string) => number | null,
  toValue: (raw: number | null) => number | null,
  unit: MatrixCell['unit'],
  detail: (raw: number | null) => string | null,
): MatrixCell {
  const dim = dimOf(column);
  const raw = read(dim.dimType, dim.dimValue);
  return { value: toValue(raw), unit, detail: detail(raw), stale: raw === null };
}

/** 3S 上次同步时间：四块里最新的一条 sync 记录，页面用来显示「几号抓的」。 */
function teachingSyncedAt(ownerId = 1): string | null {
  const hit = renewalDb
    .prepare(
      "SELECT MAX(fetched_at) AS t FROM renewal_metric_sync WHERE owner_id = ? AND report_code LIKE 'teaching.%'",
    )
    .get(ownerId) as { t: string | null };
  return hit.t ? String(hit.t).slice(0, 16) : null;
}

/** 现金流：BOSS 个人业绩统计按产品 / 合同类型 / 部门（校区）拆。 */
function structureOf(
  month: string,
  field: 'product_type' | 'contract_type' | 'organization',
  ownerId = 1,
): StructureSlice[] {
  const rows = renewalDb
    .prepare(
      'SELECT COALESCE(NULLIF(TRIM(' +
        field +
        "), ''), '未填') AS label, SUM(COALESCE(total_amount, 0)) AS amount" +
        ' FROM renewal_live_perf WHERE uploaded_by = ? AND stat_month = ? GROUP BY label ORDER BY amount DESC',
    )
    .all(ownerId, month) as Array<{ label: string; amount: number }>;
  const total = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  return rows.map((row) => ({
    label: row.label,
    value: Math.round(Number(row.amount || 0) * 100) / 100,
    share: total === 0 ? 0 : Math.round((Number(row.amount || 0) / total) * 1000) / 10,
  }));
}

/**
 * 现金流按「业绩人员归属部门」拆。
 *
 * 不能拿 BOSS 的 signStaffOrganization 直接当部门：USER 视角里它回的是「小榄龙山学习中心」，
 * 全公司都在同一个学习中心，画出来就是一条 100% 的柱子。这里复用续费看板那套归属规则：
 * 人工设定 > 非机构名组织 > 人事主岗位 > 学管/老师名册兜底。
 */
function cashByDepartment(month: string, userId: number): StructureSlice[] {
  const latest = renewalDb
    .prepare(
      'SELECT MAX(d.report_id) AS id FROM renewal_subject_detail d JOIN renewal_report r ON r.id = d.report_id WHERE r.uploaded_by = ?',
    )
    .get(userId) as { id: number | null } | undefined;
  const reportId = latest?.id ?? null;

  const managers = new Set<string>();
  const teachers = new Set<string>();
  if (reportId !== null) {
    for (const row of renewalDb
      .prepare(
        "SELECT DISTINCT TRIM(manager) AS name FROM renewal_subject_detail WHERE report_id = ? AND TRIM(COALESCE(manager, '')) <> ''",
      )
      .all(reportId) as Array<{ name: string }>)
      managers.add(row.name);
    for (const row of renewalDb
      .prepare(
        "SELECT DISTINCT TRIM(teacher) AS name FROM renewal_subject_detail WHERE report_id = ? AND TRIM(COALESCE(teacher, '')) <> ''",
      )
      .all(reportId) as Array<{ name: string }>)
      teachers.add(row.name);
  }

  const rows = renewalDb
    .prepare(
      "SELECT TRIM(COALESCE(person, '')) AS person, COALESCE(contract_type, '') AS contract_type, " +
        "COALESCE(organization, '') AS organization, COALESCE(total_amount, 0) AS amount " +
        'FROM renewal_live_perf WHERE uploaded_by = ? AND stat_month = ?',
    )
    .all(userId, month) as Array<{ person: string; contract_type: string; organization: string; amount: number }>;

  const organizations = new Map<string, string>();
  for (const row of rows) {
    if (row.person !== '' && row.organization !== '') organizations.set(row.person, row.organization);
  }
  const ctx: DepartmentContext = {
    manual: loadManualDepartments(userId),
    managers,
    teachers,
    roles: new Map(),
    organizations,
  };

  const agg = new Map<string, number>();
  for (const row of rows) {
    const department = departmentOf(row.person, ctx, row.contract_type).department || '未归属';
    agg.set(department, (agg.get(department) ?? 0) + Number(row.amount || 0));
  }
  const total = [...agg.values()].reduce((sum, value) => sum + value, 0);
  return [...agg.entries()]
    .map(([label, amount]) => ({
      label,
      value: Math.round(amount * 100) / 100,
      share: total === 0 ? 0 : Math.round((amount / total) * 1000) / 10,
    }))
    .sort((a, b) => b.value - a.value);
}

function revenueByProduct(month: string, ownerId = 1): { total: number; byProduct: StructureSlice[] } {
  const read = (key: string) => numberAt('rptXhIncomeCampusMon', month, key, 'total', '', ownerId) ?? 0;
  const one = read('one_on_one_income_total');
  const otm = read('otm_class_income_total');
  const small = read('small_class_income_total');
  const others = read('others_income_total');
  const total = read('total_income') || one + otm + small + others;
  const slices = [
    { label: '1对1', value: one },
    { label: '1对多', value: otm },
    { label: '个性化（1对1+1对多）', value: one + otm },
    { label: '小班', value: small },
    { label: '其他', value: others },
  ].filter((slice) => slice.value > 0);
  return {
    total: Math.round(total * 100) / 100,
    byProduct: slices.map((slice) => ({
      label: slice.label,
      value: Math.round(slice.value * 100) / 100,
      share: total === 0 ? 0 : Math.round((slice.value / total) * 1000) / 10,
    })),
  };
}

export function consumptionSeries(ownerId = 1): {
  months: string[];
  hours: number[];
  subjects: number[];
  students: number[];
} {
  const buckets = new Map<string, { hours: number; subjects: number; students: Set<string> }>();
  for (const row of readPersonalizedConsume(ownerId)) {
    const bucket = buckets.get(row.month) ?? { hours: 0, subjects: 0, students: new Set<string>() };
    bucket.hours += row.hours;
    bucket.subjects += 1;
    if (row.studentId) bucket.students.add(row.studentId);
    buckets.set(row.month, bucket);
  }
  const rows = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b));
  return {
    months: rows.map(([month]) => month),
    hours: rows.map(([, row]) => Math.round(row.hours * 10) / 10),
    subjects: rows.map(([, row]) => row.subjects),
    students: rows.map(([, row]) => row.students.size),
  };
}

function availableMonths(ownerId = 1): string[] {
  const rows = renewalDb
    .prepare(
      "SELECT DISTINCT stat_month AS month FROM renewal_metric_fact WHERE owner_id = ? AND stat_month IS NOT NULL AND stat_month <> '' ORDER BY stat_month DESC",
    )
    .all(ownerId) as Array<{ month: string }>;
  return rows.map((row) => row.month);
}

export function getMonthlyBoard(requested: string | null = null, userId = 1): MonthlyBoard {
  const months = availableMonths(userId);
  const month = requested && months.includes(requested) ? requested : (months[0] ?? recentMonths(1)[0]);
  const [yearText, monthText] = month.split('-');
  const prevMonth =
    Number(monthText) === 1
      ? String(Number(yearText) - 1) + '-12'
      : yearText + '-' + String(Number(monthText) - 1).padStart(2, '0');
  const hasSnapshots =
    (
      renewalDb
        .prepare('SELECT COUNT(*) AS n FROM renewal_subject_status_month WHERE owner_id = ? AND stat_month IN (?, ?)')
        .get(userId, month, prevMonth) as { n: number }
    ).n > 0;
  // 停课 / 停课激活优先取 BI 激停比明细的「状态」列；缺失时才退回两月快照相减。
  const events = stopEventsOf(month, userId);
  const hasEventSource = events.length > 0 || stopEventsSynced(month, userId);
  const moves = hasEventSource
    ? {
        stop: events.filter((event) => isStopStatus(event.status)).length,
        active: events.filter((event) => isActiveStatus(event.status)).length,
      }
    : hasSnapshots
      ? statusMoves(month, prevMonth, userId)
      : { stop: 0, active: 0 };

  const readOf = (code: string, key: string) => (dimType: 'total' | 'subjectGroup', dimValue: string) =>
    numberAt(code, month, key, dimType, dimValue, userId);

  const byColumn = {} as MonthlyBoard['churn']['byColumn'];
  for (const column of MATRIX_COLUMNS) {
    const dim = dimOf(column);
    const subjects =
      numberAt('rptXhPersonConsumeSubjectMon', month, 'total_subject_count', dim.dimType, dim.dimValue, userId) ?? 0;
    const finish =
      numberAt('subjectGroupRenewFinishMon', month, 'finish_count', dim.dimType, dim.dimValue, userId) ?? 0;
    const stop = moves.stop;
    const reactivated = moves.active;
    const rate = subjects === 0 ? null : Math.round(((finish + stop - reactivated) / subjects) * 1000) / 10;
    byColumn[column] = { rate, finish, stop, reactivated, subjects };
  }
  // 停课/激活的按组拆分需要快照表带科组；总数已经按全校区算出，分组的用科目映射重算一次。
  // 其他/心理/体育 这类没有科组的科目只进校区合计，页面上要说清楚差在哪，不然三列加不出校区。
  const unclassified = { stop: 0, active: 0 };
  if (hasEventSource) {
    const tally = new Map<SubjectGroup, { stop: number; active: number }>();
    for (const row of events) {
      const group = subjectGroupOf(row.subject_group) ?? groupOfSubject(row.subject);
      const stop = isStopStatus(row.status) ? 1 : 0;
      const active = isActiveStatus(row.status) ? 1 : 0;
      if (!group) {
        unclassified.stop += stop;
        unclassified.active += active;
        continue;
      }
      const hit = tally.get(group) ?? { stop: 0, active: 0 };
      hit.stop += stop;
      hit.active += active;
      tally.set(group, hit);
    }
    for (const group of SUBJECT_GROUPS) {
      const hit = tally.get(group) ?? { stop: 0, active: 0 };
      const cell = byColumn[group];
      cell.stop = hit.stop;
      cell.reactivated = hit.active;
      cell.rate =
        cell.subjects === 0
          ? null
          : Math.round(((cell.finish + cell.stop - cell.reactivated) / cell.subjects) * 1000) / 10;
    }
  } else if (hasSnapshots) {
    const grouped = renewalDb
      .prepare(
        'SELECT cur.subject AS subject, cur.subject_status AS cur, prev.subject_status AS prev' +
          ' FROM renewal_subject_status_month cur' +
          ' LEFT JOIN renewal_subject_status_month prev' +
          '   ON prev.owner_id = cur.owner_id AND prev.stat_month = ? AND prev.student_id = cur.student_id AND prev.subject = cur.subject AND prev.product_type = cur.product_type' +
          ' WHERE cur.owner_id = ? AND cur.stat_month = ?',
      )
      .all(prevMonth, userId, month) as Array<{ subject: string; cur: string | null; prev: string | null }>;
    const tally = new Map<SubjectGroup, { stop: number; active: number }>();
    for (const row of grouped) {
      const now = (row.cur ?? '').trim();
      const before = (row.prev ?? '').trim();
      const wentStop = now === '停课' && before !== '' && before !== '停课';
      const cameBack = before === '停课' && now !== '' && now !== '停课';
      const group = groupOfSubject(row.subject);
      if (!group) {
        if (wentStop) unclassified.stop += 1;
        if (cameBack) unclassified.active += 1;
        continue;
      }
      const hit = tally.get(group) ?? { stop: 0, active: 0 };
      if (wentStop) hit.stop += 1;
      if (cameBack) hit.active += 1;
      tally.set(group, hit);
    }
    for (const group of SUBJECT_GROUPS) {
      const hit = tally.get(group) ?? { stop: 0, active: 0 };
      const cell = byColumn[group];
      cell.stop = hit.stop;
      cell.reactivated = hit.active;
      cell.rate =
        cell.subjects === 0
          ? null
          : Math.round(((cell.finish + cell.stop - cell.reactivated) / cell.subjects) * 1000) / 10;
    }
  }

  const service = {
    ...serviceDone(month, userId),
    syncedAt: teachingSyncedAt(userId),
    blocks: teachingServiceBlocks(month, userId),
  };
  // 逐科组完成率必须来自教学平台原始明细；月汇总事实只用于「校区」格，避免把汇总值冒充成科组值。
  const serviceGroups = getTeachingServiceBoard(month, userId);
  const rows: MatrixRow[] = [
    {
      key: 'saturation',
      label: '当月饱和度',
      hint: '饱和度课消 ÷ 教师产能',
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => [
          column,
          matrixCell(
            column,
            readOf('subjectGroupSaturationMon', 'saturation_value'),
            (v) => pct(v),
            'pct',
            (v) => (v === null ? null : '课消占比，100% = 产能打满'),
          ),
        ]),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    {
      key: 'hours',
      label: '当月个性化课时',
      hint: '1对1 + 1对多 + 小班×1.5 的课消小时',
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => [
          column,
          matrixCell(
            column,
            readOf('subjectGroupSaturationMon', 'consume_hours'),
            (v) => (v === null ? null : Math.round(v * 10) / 10),
            'hours',
            () => null,
          ),
        ]),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    {
      key: 'subjects',
      label: '当月辅导科次数',
      hint: '学生 × 科目 的科次；按语数英理化生拆到科组',
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => [
          column,
          matrixCell(
            column,
            readOf('rptXhPersonConsumeSubjectMon', 'total_subject_count'),
            (v) => v,
            'count',
            () => null,
          ),
        ]),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    {
      key: 'studentAvg',
      label: '最近结算周单位周平均',
      hint: 'BI 单位学员周平均（周）；科组与校区分别取周报原值，记在所选月',
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => [
          column,
          matrixCell(
            column,
            readOf('rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count'),
            (v) => (v === null ? null : Math.round(v * 100) / 100),
            'ratio',
            (v) =>
              v === null
                ? null
                : 'BI 原表：学生课消小时 ÷ 总学生数；同一学生可同时计入多个科组，校区取全中心原值，不把各组人数相加',
          ),
        ]),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    {
      key: 'subjectAvg',
      label: '最近结算周单科周平均',
      hint: 'BI 单科周平均（周）；科组与校区分别取周报原值，记在所选月',
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => [
          column,
          matrixCell(
            column,
            readOf('rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count'),
            (v) => (v === null ? null : Math.round(v * 100) / 100),
            'ratio',
            (v) => (v === null ? null : 'BI 原表：学生课消小时 ÷ 总科次；科组直接取逐组周报，校区取全中心原值'),
          ),
        ]),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    {
      key: 'renewFinish',
      label: '当月续结比',
      hint: '续科科次 ÷（续科 + 结课）；BI 原表口径',
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => {
          const renewDim = dimOf(column);
          const renew = numberAt(
            'subjectGroupRenewFinishMon',
            month,
            'renew_count',
            renewDim.dimType,
            renewDim.dimValue,
            userId,
          );
          const finish = numberAt(
            'subjectGroupRenewFinishMon',
            month,
            'finish_count',
            renewDim.dimType,
            renewDim.dimValue,
            userId,
          );
          const detail =
            renew === null || finish === null
              ? '续科 ÷（续科 + 结课）'
              : '续科 ' + renew + ' ÷（续科 ' + renew + ' + 结课 ' + finish + '）';
          return [
            column,
            matrixCell(
              column,
              readOf('subjectGroupRenewFinishMon', 'renew_finish_rate'),
              (v) => pct(v),
              'pct',
              () => detail,
            ),
          ];
        }),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    {
      key: 'activeStop',
      label: '当月激停比',
      hint: '停课科次 ÷ 在册科次；BI 原表口径',
      // BI 只给比率和几个变动计数，分子分母组合不出这个数（2026-12 实测：新增停课 6 / 激活 2 / 在册 28，
      // 6÷28=21%、6÷(6+2)=75%，都不是 67%）。所以照抄原值并在页面上标「BI 原表」，不假装是本地算出来的。
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => {
          const stopDim = dimOf(column);
          const stop = numberAt(
            'subjectGroupActiveStopMon',
            month,
            'new_stop_subject_count',
            stopDim.dimType,
            stopDim.dimValue,
            userId,
          );
          const back = numberAt(
            'subjectGroupActiveStopMon',
            month,
            'active_subject_count',
            stopDim.dimType,
            stopDim.dimValue,
            userId,
          );
          const stock = numberAt(
            'subjectGroupActiveStopMon',
            month,
            'total_active_subject_count',
            stopDim.dimType,
            stopDim.dimValue,
            userId,
          );
          const detail =
            stop === null
              ? 'BI 原表比率'
              : 'BI 原表：本月新增停课 ' + stop + ' 科次、停课激活 ' + (back ?? '—') + '、在册 ' + (stock ?? '—');
          return [
            column,
            matrixCell(
              column,
              readOf('subjectGroupActiveStopMon', 'subject_active_stop_rate'),
              (v) => pct(v),
              'pct',
              () => detail,
            ),
          ];
        }),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    {
      key: 'churn',
      label: '当月科次流失率',
      hint: '（新增结课 + 新增停课 − 停课激活）÷ 当月辅导科次',
      cells: Object.fromEntries(
        MATRIX_COLUMNS.map((column) => {
          const cell = byColumn[column];
          const base =
            '结课 ' +
            cell.finish +
            ' + 停课 ' +
            cell.stop +
            ' − 激活 ' +
            cell.reactivated +
            ' ＝ ' +
            (cell.finish + cell.stop - cell.reactivated) +
            ' ÷ ' +
            cell.subjects;
          const extra =
            column === '校区' && (unclassified.stop || unclassified.active)
              ? '；另有 ' +
                unclassified.stop +
                ' 科次停课、' +
                unclassified.active +
                ' 科次激活属未归类科目（其他/心理/体育等），只计入校区'
              : '';
          const source = hasEventSource
            ? '；来源：BI 激停比明细的状态列'
            : hasSnapshots
              ? '；来源：相邻两月科目状态快照'
              : '';
          return [
            column,
            {
              value: cell.rate,
              unit: 'pct' as const,
              detail: cell.subjects === 0 ? null : base + extra + source,
              stale: cell.subjects === 0 || (!hasEventSource && !hasSnapshots),
            },
          ];
        }),
      ) as Record<MatrixColumn, MatrixCell>,
    },
    ...TEACHING_MODELS.map((handle) => {
      const key = 'service3s:' + handle.key;
      const block = service.blocks.find((item) => item.code === 'teaching.' + handle.key);
      const cells = Object.fromEntries(
        MATRIX_COLUMNS.map((column) => {
          if (column === '校区') {
            return [
              column,
              {
                value: block?.rate ?? null,
                unit: 'pct' as const,
                detail:
                  block && block.rate !== null
                    ? handle.label +
                      '：' +
                      (block.rateLabel === '完成率' ? '已完成' : '已上传') +
                      ' ' +
                      (block.uploaded ?? '—') +
                      ' / ' +
                      (block.must ?? '—') +
                      ' · ' +
                      block.rows +
                      ' 行'
                    : handle.label + '：' + (block?.message ?? '月汇总尚未同步'),
                stale: !block || block.rate === null,
              },
            ];
          }
          const group = serviceGroups.groups.find((item) => item.label === column);
          if (!serviceGroups.hasRows && !group) {
            return [
              column,
              {
                value: null,
                unit: 'pct' as const,
                detail: '教学平台明细尚未提取，取不到' + column + '的' + handle.label + '完成率',
                stale: true,
              },
            ];
          }
          const item = group?.blocks.find((entry) => entry.code === handle.key);
          if (!item || item.must === 0) {
            return [
              column,
              {
                value: null,
                unit: 'pct' as const,
                detail: group ? column + '本月无' + handle.label + '应完成项' : column + '本月没有教学明细',
                stale: false,
                na: true,
              },
            ];
          }
          return [
            column,
            {
              value: item.rate,
              unit: 'pct' as const,
              detail:
                handle.label +
                ' · ' +
                column +
                '：已完成 ' +
                item.done +
                ' / 应完成 ' +
                item.must +
                '（缺口 ' +
                item.missing +
                '）',
              stale: item.rate === null,
            },
          ];
        }),
      ) as Record<MatrixColumn, MatrixCell>;
      return {
        key,
        label: '3S · ' + handle.label,
        hint:
          '教学服务 3S：' +
          handle.label +
          '完成率 = 已完成应完成项 ÷ 应完成项；科组取自教学平台原始明细，校区取自月汇总',
        cells,
      };
    }),
  ];

  const cashByProduct = structureOf(month, 'product_type', userId);
  const cashByContract = structureOf(month, 'contract_type', userId);
  const cashByOrg = structureOf(month, 'organization', userId);
  const cashByDept = cashByDepartment(month, userId);
  const revenue = revenueByProduct(month, userId);
  const stale: string[] = [];
  if (!hasEventSource && !hasSnapshots) stale.push('停课 / 停课激活明细（BI 激停比）');
  if (service.done < service.total) stale.push('教学服务 3S：' + service.missing.join('、'));

  // 数据截止日：这个月最后一次落库的日期。12 月这种月未过完的时候，
  // 页面上要能看出「最后一根柱子是进行中的数」，不能当成整月。
  const through = renewalDb
    .prepare('SELECT MAX(fetched_at) AS t FROM renewal_metric_fact WHERE owner_id = ? AND stat_month = ?')
    .get(userId, month) as { t: string | null };

  return {
    month,
    months,
    dataThrough: through.t ? through.t.slice(0, 10) : null,
    columns: [...MATRIX_COLUMNS],
    rows,
    churn: {
      rate: byColumn['校区'].rate,
      finish: byColumn['校区'].finish,
      stop: byColumn['校区'].stop,
      reactivated: byColumn['校区'].reactivated,
      subjects: byColumn['校区'].subjects,
      byColumn,
    },
    service,
    revenue: { month, total: revenue.total, byProduct: revenue.byProduct },
    cashflow: {
      month,
      total: Math.round(cashByProduct.reduce((sum, slice) => sum + slice.value, 0) * 100) / 100,
      byProduct: cashByProduct,
      byContract: cashByContract,
      byOrg: cashByOrg,
      byDepartment: cashByDept,
    },
    consumption: consumptionSeries(userId),
    stale,
  };
}

/**
 * 流失三块的明细。
 * 结课取续结比同源事件；停课 / 激活优先取 BI 激停比明细的事件，
 * 该月没有事件明细时才退回两月快照差值（note 里带剩余课时）。
 */
export function getChurnDetail(
  month: string,
  key: ChurnDetailScope = 'finish',
  column: MatrixColumn = '校区',
  userId = 1,
): ChurnDetail {
  const [yearText, monthText] = month.split('-');
  const prevMonth =
    Number(monthText) === 1
      ? String(Number(yearText) - 1) + '-12'
      : yearText + '-' + String(Number(monthText) - 1).padStart(2, '0');
  const rows: ChurnDetail['rows'] = [];
  const wants = (part: ChurnDetailKey) => key === 'all' || key === part;
  // 校区列是合计，包含没有科组的科目；选具体科组时按同一套映射过滤，数字才对得上矩阵那一列。
  const keepGroup = (group: SubjectGroup | null) => column === '校区' || group === column;
  if (wants('finish')) {
    const finishRows = renewalDb
      .prepare(
        'SELECT e.student_name AS student, e.subject, e.month, e.teacher FROM renewal_close_event e' +
          ' JOIN renewal_report r ON r.id = e.report_id AND r.uploaded_by = ?' +
          " WHERE REPLACE(REPLACE(TRIM(e.month), '年', '-'), '月', '') = ? AND e.status LIKE '%结课%'" +
          ' ORDER BY e.student_name LIMIT 500',
      )
      .all(userId, month) as Array<{ student: string; subject: string | null; month: string; teacher: string | null }>;
    for (const row of finishRows) {
      const group = groupOfSubject(row.subject);
      if (!keepGroup(group)) continue;
      rows.push({
        student: row.student || '',
        subject: row.subject || '',
        group: group ?? '未归类',
        event: CHURN_EVENT_LABEL.finish,
        eventKey: 'finish',
        date: row.month,
        note: row.teacher ? '老师 ' + row.teacher : '',
      });
    }
  }
  if (wants('stop') || wants('active')) {
    // 事件明细优先：一个月有事件行，就以它为准（没有激活行 = 真的 0，不再去快照里凑）。
    const events = renewalDb
      .prepare(
        'SELECT student_name AS student, subject, subject_group, biz_date AS date, status, manager, teacher' +
          ' FROM renewal_active_stop_event WHERE owner_id = ? AND stat_month = ? ORDER BY biz_date, student_name LIMIT 500',
      )
      .all(userId, month) as Array<{
      student: string | null;
      subject: string | null;
      subject_group: string | null;
      date: string | null;
      status: string;
      manager: string | null;
      teacher: string | null;
    }>;
    if (events.length > 0 || stopEventsSynced(month, userId)) {
      for (const row of events) {
        const group = subjectGroupOf(row.subject_group) ?? groupOfSubject(row.subject);
        if (!keepGroup(group)) continue;
        const note = [row.manager ? '学管 ' + row.manager : '', row.teacher ? '老师 ' + row.teacher : '']
          .filter(Boolean)
          .join(' · ');
        if (isStopStatus(row.status) && wants('stop')) {
          rows.push({
            student: row.student || '',
            subject: row.subject || '',
            group: group ?? '未归类',
            event: CHURN_EVENT_LABEL.stop,
            eventKey: 'stop',
            date: row.date || '',
            note,
          });
        }
        if (isActiveStatus(row.status) && wants('active')) {
          rows.push({
            student: row.student || '',
            subject: row.subject || '',
            group: group ?? '未归类',
            event: CHURN_EVENT_LABEL.active,
            eventKey: 'active',
            date: row.date || '',
            note,
          });
        }
      }
    } else {
      const moves = renewalDb
        .prepare(
          'SELECT cur.student_name AS student, cur.subject AS subject, cur.subject_status AS curStatus, prev.subject_status AS prevStatus,' +
            ' cur.change_date AS date, cur.remaining_hours AS hours' +
            ' FROM renewal_subject_status_month cur' +
            ' LEFT JOIN renewal_subject_status_month prev' +
            '   ON prev.owner_id = cur.owner_id AND prev.stat_month = ? AND prev.student_id = cur.student_id AND prev.subject = cur.subject AND prev.product_type = cur.product_type' +
            ' WHERE cur.owner_id = ? AND cur.stat_month = ? ORDER BY cur.student_name LIMIT 500',
        )
        .all(prevMonth, userId, month) as Array<{
        student: string;
        subject: string;
        curStatus: string | null;
        prevStatus: string | null;
        date: string | null;
        hours: number | null;
      }>;
      for (const row of moves) {
        const group = groupOfSubject(row.subject);
        if (!keepGroup(group)) continue;
        const now = (row.curStatus ?? '').trim();
        const before = (row.prevStatus ?? '').trim();
        const wentStop = now === '停课' && before !== '' && before !== '停课';
        const cameBack = before === '停课' && now !== '' && now !== '停课';
        const note = row.hours === null ? '' : '剩余 ' + num(row.hours) + ' h';
        if (wentStop && wants('stop')) {
          rows.push({
            student: row.student || '',
            subject: row.subject || '',
            group: group ?? '未归类',
            event: CHURN_EVENT_LABEL.stop,
            eventKey: 'stop',
            date: row.date || '',
            note,
          });
        }
        if (cameBack && wants('active')) {
          rows.push({
            student: row.student || '',
            subject: row.subject || '',
            group: group ?? '未归类',
            event: CHURN_EVENT_LABEL.active,
            eventKey: 'active',
            date: row.date || '',
            note,
          });
        }
      }
    }
  }
  const label = key === 'all' ? '科次流失事件' : CHURN_EVENT_LABEL[key];
  const title = (column === '校区' ? month : month + ' ' + column) + ' ' + label;
  return { key, column, title, rows };
}
