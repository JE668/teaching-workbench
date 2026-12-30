import { renewalDb } from '../renewal/db.js';

/**
 * 经营看板的「月份」从哪来。
 *
 * 三张导出表各有各的月份字段，历史上谁先有数据谁就当月份，结果一换批次就整页空：
 *  - 续费统计表（Excel）带的是「课次流水 + 月×老师」两张表，月份是 lesson_month / month，
 *    而 lesson_month 优先取「扣费时间」——报账口径，常常比统计月早一个月甚至几个月；
 *  - BI「学生已辅导」快照（renewal_month_consume）的月份是 stat_month，只在当月批次的库里有；
 *  - 月末结算的「月 × 老师」聚合（renewal_consumption_monthly）又是另一份 month。
 *
 * 于是「12 月的批次」里可能一节 12 月的课都没有（Excel 还停在 11-30），
 * 而 12 月真实上了多少课只在 BI 快照里。月份轴必须把这三处合起来看，
 * 并且标清每个月的数字到底出自哪个来源，否则「合计 0 课时」和「累计 7,688h」会在同一页同时出现。
 */

export type OpsBasis = 'bi' | 'lesson' | 'monthly';

export const OPS_BASIS_LABEL: Record<OpsBasis, string> = {
  bi: 'BI 已辅导',
  lesson: 'Excel 课次流水',
  monthly: 'Excel 月×老师汇总',
};

export interface OpsMonthOption {
  month: string;
  /** 该月在用口径下的「科次」：BI = 学生×科目行，Excel = 课程 ID 去重 */
  sessions: number;
  actualHours: number;
  /** 优先口径：bi > lesson > monthly */
  basis: OpsBasis;
  /** 这个月一共有哪些来源，前端据此提示「这个月 Excel 还没结算到」 */
  sources: OpsBasis[];
  snapshotAt: string | null;
  /** BI 快照挂在哪个月份的批次上（换批次对比时要用） */
  reportId: number | null;
}

/** 「2026-11月」「2026/11」「2026-11-01」统一成 YYYY-MM；认不出返回 null */
export function opsMonthKey(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  const m = /^(\d{4})[-/.年](\d{1,2})/.exec(text);
  if (!m) return null;
  const month = Number(m[2]);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return m[1] + '-' + String(month).padStart(2, '0');
}

function ownerOf(reportId: number): number | null {
  const row = renewalDb.prepare('SELECT uploaded_by AS owner FROM renewal_report WHERE id = ?').get(reportId) as
    { owner: number | null } | undefined;
  return row?.owner ?? null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

interface MonthBucket {
  sessions: number;
  hours: number;
  snapshotAt: string | null;
  reportId: number | null;
}

/**
 * BI 已辅导快照：按 stat_month 汇总。
 *
 * 只认同一个上传者名下的批次——同一份库可能既有别人的表，也有同月重复上传的批次；
 * 同一个月有多份时取 report_id 最大的那份（与 listReports 的「同月只留最新」一致）。
 */
function biMonths(reportId: number): Map<string, MonthBucket> {
  const owner = ownerOf(reportId);
  const rows = renewalDb
    .prepare(
      `
    SELECT c.report_id AS report_id,
           c.stat_month AS stat_month,
           COUNT(*) AS sessions,
           COALESCE(SUM(c.consume_hours), 0) AS hours,
           MAX(c.snapshot_dt) AS snapshot_dt
    FROM renewal_month_consume c
    JOIN renewal_report r ON r.id = c.report_id
    WHERE (? IS NULL OR r.uploaded_by = ?)
    GROUP BY c.report_id, c.stat_month
    ORDER BY c.report_id ASC
  `,
    )
    .all(owner, owner) as Array<{
    report_id: number;
    stat_month: string | null;
    sessions: number | null;
    hours: number | null;
    snapshot_dt: string | null;
  }>;
  const map = new Map<string, MonthBucket>();
  for (const row of rows) {
    const month = opsMonthKey(row.stat_month);
    if (!month) continue;
    // report_id 递增遍历，后面的（更新的批次）覆盖前面的
    map.set(month, {
      sessions: Number(row.sessions ?? 0),
      hours: round1(Number(row.hours ?? 0)),
      snapshotAt: row.snapshot_dt ?? null,
      reportId: row.report_id,
    });
  }
  return map;
}

/** Excel 课次流水：逐节事实，已结算的才算课耗；月份认不出就归到统计月，别丢整批 */
function lessonMonths(reportId: number): Map<string, MonthBucket> {
  const rows = renewalDb
    .prepare(
      `
    SELECT lesson_month AS month,
           COUNT(DISTINCT COALESCE(NULLIF(TRIM(course_id), ''), 'r' || id)) AS sessions,
           COALESCE(SUM(actual_hours), 0) AS hours
    FROM renewal_lesson_session
    WHERE report_id = ?
      AND status IS NOT NULL
      AND TRIM(status) IN ('已结算', '已扣费', '结算完成')
      AND lesson_month IS NOT NULL AND TRIM(lesson_month) <> ''
    GROUP BY lesson_month
  `,
    )
    .all(reportId) as Array<{ month: string | null; sessions: number | null; hours: number | null }>;
  const map = new Map<string, MonthBucket>();
  for (const row of rows) {
    // 月份写法不统一（2026/11、2026-11月）会分成多组，归一后必须相加，不能后写的盖掉前面的
    const month = opsMonthKey(row.month);
    if (!month) continue;
    const prev = map.get(month);
    map.set(month, {
      sessions: (prev?.sessions ?? 0) + Number(row.sessions ?? 0),
      hours: round1((prev?.hours ?? 0) + Number(row.hours ?? 0)),
      snapshotAt: null,
      reportId,
    });
  }
  return map;
}

/** 月 × 老师聚合（老批次只有这张表）：节数就是会话数 */
function monthlyMonths(reportId: number): Map<string, MonthBucket> {
  const rows = renewalDb
    .prepare(
      `
    SELECT month, SUM(sessions) AS sessions, COALESCE(SUM(actual_hours), 0) AS hours
    FROM renewal_consumption_monthly WHERE report_id = ?
    GROUP BY month
  `,
    )
    .all(reportId) as Array<{ month: string | null; sessions: number | null; hours: number | null }>;
  const map = new Map<string, MonthBucket>();
  for (const row of rows) {
    const month = opsMonthKey(row.month);
    if (!month) continue;
    const prev = map.get(month);
    map.set(month, {
      sessions: (prev?.sessions ?? 0) + Number(row.sessions ?? 0),
      hours: round1((prev?.hours ?? 0) + Number(row.hours ?? 0)),
      snapshotAt: null,
      reportId,
    });
  }
  return map;
}

/**
 * 月份轴：三处来源按月份并起来，倒序。
 *
 * 口径优先级 bi > lesson > monthly：同一个月两个来源都有时，BI 是当下真值，
 * Excel 已结算只到报账日那天，拿它当「本月已上课时」会永远少一截。
 */
export function opsMonths(reportId: number): OpsMonthOption[] {
  const bi = biMonths(reportId);
  const lesson = lessonMonths(reportId);
  const monthly = monthlyMonths(reportId);
  const months = new Set<string>([...bi.keys(), ...lesson.keys(), ...monthly.keys()]);
  const out: OpsMonthOption[] = [];
  for (const month of months) {
    const sources: OpsBasis[] = [];
    if (bi.has(month)) sources.push('bi');
    if (lesson.has(month)) sources.push('lesson');
    if (monthly.has(month)) sources.push('monthly');
    const basis: OpsBasis = sources[0];
    const picked = bi.get(month) ?? lesson.get(month) ?? monthly.get(month)!;
    out.push({
      month,
      sessions: picked.sessions,
      actualHours: picked.hours,
      basis,
      sources,
      snapshotAt: picked.snapshotAt,
      reportId: picked.reportId,
    });
  }
  return out.sort((a, b) => b.month.localeCompare(a.month));
}

/**
 * 这个月的 BI 已辅导快照挂在哪份批次上。
 *
 * 月份轴来自「月×老师汇总」时，手上这个批次里可能根本没有 BI 行——
 * 12 月的已辅导在 12 月那份批次里，得跨批次找同一个上传者的最新一份。
 */
export function biMonthReport(reportId: number, month: string): { reportId: number; snapshotAt: string | null } | null {
  const row = renewalDb
    .prepare(
      `
    SELECT c.report_id AS report_id, MAX(c.snapshot_dt) AS snapshot_dt
    FROM renewal_month_consume c
    JOIN renewal_report r ON r.id = c.report_id
    WHERE c.stat_month = ?
      AND r.uploaded_by = (SELECT uploaded_by FROM renewal_report WHERE id = ?)
    GROUP BY c.report_id
    ORDER BY c.report_id DESC
    LIMIT 1
  `,
    )
    .get(month, reportId) as { report_id: number | null; snapshot_dt: string | null } | undefined;
  if (!row?.report_id) return null;
  return { reportId: row.report_id, snapshotAt: row.snapshot_dt ?? null };
}

export interface OpsTableHealth {
  table: string;
  label: string;
  rows: number;
  months: string[];
  /** 这一行数据能怎么用，缺什么 */
  note: string;
}

/**
 * 数据来源体检：这批货到底有哪些表、各多少行、覆盖哪几个月。
 *
 * 用户看到的「12 月没有选项 / 合计 0 课时」全靠这张表定位——
 * 页面上的数字对不上时先看它，别再去猜是哪张表空的。
 */
export function opsHealth(reportId: number): {
  report: { reportId: number; statMonth: string | null; centerName: string | null };
  tables: OpsTableHealth[];
} {
  const report = renewalDb
    .prepare('SELECT id, stat_month AS statMonth, center_name AS centerName FROM renewal_report WHERE id = ?')
    .get(reportId) as { id: number; statMonth: string | null; centerName: string | null } | undefined;

  const count = (sql: string): number =>
    Number((renewalDb.prepare(sql).get(reportId) as { n: number } | undefined)?.n ?? 0);
  const monthsOf = (sql: string): string[] =>
    (renewalDb.prepare(sql).all(reportId) as Array<{ m: string | null }>)
      .map((row) => opsMonthKey(row.m))
      .filter((m): m is string => Boolean(m));

  const lessonRows = count('SELECT COUNT(*) AS n FROM renewal_lesson_session WHERE report_id = ?');
  const lessonMonthsList = monthsOf(`SELECT DISTINCT lesson_month AS m FROM renewal_lesson_session
     WHERE report_id = ? AND TRIM(COALESCE(lesson_month, '')) <> ''`);
  const lessonNoMonth = count(`SELECT COUNT(*) AS n FROM renewal_lesson_session
     WHERE report_id = ? AND TRIM(COALESCE(lesson_month, '')) = ''`);

  const monthlyRows = count('SELECT COUNT(*) AS n FROM renewal_consumption_monthly WHERE report_id = ?');
  const biRows = count('SELECT COUNT(*) AS n FROM renewal_month_consume WHERE report_id = ?');
  const biMonthsList = monthsOf('SELECT DISTINCT stat_month AS m FROM renewal_month_consume WHERE report_id = ?');
  const subjectRows = count('SELECT COUNT(*) AS n FROM renewal_subject_detail WHERE report_id = ?');
  const studentRows = count('SELECT COUNT(*) AS n FROM renewal_student_detail WHERE report_id = ?');
  const perfRows = count('SELECT COUNT(*) AS n FROM renewal_live_perf WHERE report_id = ?');
  const closeRows = count('SELECT COUNT(*) AS n FROM renewal_close_event WHERE report_id = ?');

  const tables: OpsTableHealth[] = [
    {
      table: 'renewal_lesson_session',
      label: '课次流水（逐节）',
      rows: lessonRows,
      months: lessonMonthsList,
      note:
        lessonRows === 0
          ? '没有这张表：Excel 里没有「预排课程」sheet，经营总览的课时只能退回 BI 已辅导'
          : lessonNoMonth > 0
            ? lessonNoMonth + ' 行没有月份（扣费时间/上课日期都解析不出）——正是「选了月份却合计 0」的原因'
            : '有月份，可按月拆产品与周排课',
    },
    {
      table: 'renewal_month_consume',
      label: 'BI 已辅导快照',
      rows: biRows,
      months: biMonthsList,
      note:
        biRows === 0
          ? '没同步过 BI 已辅导：12 月这类「Excel 还没结算」的月份因此完全空缺'
          : '当月真值，按月覆盖；统计月与 Excel 课次月可能不同月',
    },
    {
      table: 'renewal_consumption_monthly',
      label: '月×老师课时汇总',
      rows: monthlyRows,
      months: monthsOf(`SELECT DISTINCT month AS m FROM renewal_consumption_monthly
        WHERE report_id = ? AND TRIM(COALESCE(month, '')) <> ''`),
      note:
        monthlyRows === 0
          ? '没有汇总表：课时消耗页的月趋势会空'
          : '只有月与老师两维，没有产品/科目，按月求和即「累计课时」',
    },
    {
      table: 'renewal_subject_detail',
      label: '在册科次明细',
      rows: subjectRows,
      // 这两张表没有月份列，月份就是批次的统计月
      months: subjectRows > 0 && report?.statMonth ? [report.statMonth] : [],
      note:
        subjectRows === 0
          ? '没有在册科次：课时库存与学管归属都空'
          : '库存、学科结构、学管名单的来源（月份=批次统计月）',
    },
    {
      table: 'renewal_student_detail',
      label: '续生率学生明细',
      rows: studentRows,
      months: studentRows > 0 && report?.statMonth ? [report.statMonth] : [],
      note: studentRows === 0 ? '没有续生明细：续费看板的漏斗为空' : '续生率与标色用（月份=批次统计月）',
    },
    {
      table: 'renewal_live_perf',
      label: 'Boss 业绩快照',
      rows: perfRows,
      months: monthsOf('SELECT DISTINCT stat_month AS m FROM renewal_live_perf WHERE report_id = ?'),
      note: perfRows === 0 ? '没有业绩快照：营收退回个人业绩表' : '营收唯一来源，业绩月=stat_month',
    },
    {
      table: 'renewal_close_event',
      label: '续结比结课事件',
      rows: closeRows,
      months: monthsOf('SELECT DISTINCT month AS m FROM renewal_close_event WHERE report_id = ?'),
      note: closeRows === 0 ? '没有结课事件：科次流失只算停课' : '结课流失的来源',
    },
  ];

  return {
    report: {
      reportId: report?.id ?? reportId,
      statMonth: report?.statMonth ?? null,
      centerName: report?.centerName ?? null,
    },
    tables,
  };
}
