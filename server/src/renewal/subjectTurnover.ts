import { renewalDb } from './db.js';
import { groupOfSubject } from '../operations/monthlyFacts.js';

/**
 * 科目周转：同一个「本月课消 ÷ 剩余课时」换到科目维度，回答「课时压在哪个科目里」。
 *
 * 口径：
 *   剩余课时 / 停课课时：余额表最新快照（renewal_plan_balance），按科目合计。
 *   本月课消：续费月课消（renewal_month_consume）里 stat_month = MAX(stat_month) 那一档，按科目合计。
 *   周转率：本月课消 ÷ 该科剩余课时，一位小数；该科剩余为 0 或没有课消数据时留空，不填 0。
 *   科组归并沿用月度矩阵的 groupOfSubject，认不出的科目落「未归类科组」。
 */

export const SUBJECT_UNKNOWN = '（未填科目）';

export interface SubjectTurnoverRow {
  subject: string;
  group: string;
  /** 该科在册学生数（最新余额快照去重） */
  students: number;
  remainingHours: number;
  /** 其中状态为停课的课时：这些人这一科一分课消都不出 */
  pausedHours: number;
  consumeHours: number;
  consumeStudents: number;
  /** 本月课消 ÷ 该科剩余课时，一位小数；剩余为 0 或没有课消数据时 null */
  turnoverRate: number | null;
}

export interface SubjectTurnover {
  rows: SubjectTurnoverRow[];
  totals: {
    students: number;
    remainingHours: number;
    pausedHours: number;
    consumeHours: number;
    consumeStudents: number;
    turnoverRate: number | null;
  };
  meta: {
    /** 余额快照日期；没有余额快照时为 null */
    snapshotDate: string | null;
    /** 本月课消取自哪个统计月份；没有课消数据时 null */
    consumeMonth: string | null;
    note: string;
  };
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function getSubjectTurnover(reportId: number): SubjectTurnover {
  const empty: SubjectTurnover = {
    rows: [],
    totals: { students: 0, remainingHours: 0, pausedHours: 0, consumeHours: 0, consumeStudents: 0, turnoverRate: null },
    meta: { snapshotDate: null, consumeMonth: null, note: '' },
  };

  const snapshotDate =
    (
      renewalDb.prepare('SELECT MAX(snapshot_dt) AS d FROM renewal_plan_balance WHERE report_id = ?').get(reportId) as
        { d: string | null } | undefined
    )?.d ?? null;

  const balance = snapshotDate
    ? (renewalDb
        .prepare(
          `SELECT subject, SUM(remaining_hours) AS hours, COUNT(DISTINCT student_id) AS students,
                  SUM(CASE WHEN subject_status = '停课' THEN remaining_hours ELSE 0 END) AS paused
             FROM renewal_plan_balance WHERE report_id = ? AND snapshot_dt = ? GROUP BY subject`,
        )
        .all(reportId, snapshotDate) as Array<{
        subject: string | null;
        hours: number | null;
        students: number | null;
        paused: number | null;
      }>)
    : [];

  const consumeMonth =
    (
      renewalDb.prepare('SELECT MAX(stat_month) AS m FROM renewal_month_consume WHERE report_id = ?').get(reportId) as
        { m: string | null } | undefined
    )?.m ?? null;

  const consume = consumeMonth
    ? (renewalDb
        .prepare(
          `SELECT subject, SUM(consume_hours) AS hours, COUNT(DISTINCT student_id) AS students
             FROM renewal_month_consume WHERE report_id = ? AND stat_month = ? GROUP BY subject`,
        )
        .all(reportId, consumeMonth) as Array<{
        subject: string | null;
        hours: number | null;
        students: number | null;
      }>)
    : [];

  if (!balance.length && !consume.length) return empty;

  const bySubject = new Map<string, SubjectTurnoverRow>();
  const ensure = (raw: string): SubjectTurnoverRow => {
    const subject = raw || SUBJECT_UNKNOWN;
    const found = bySubject.get(subject);
    if (found) return found;
    const row: SubjectTurnoverRow = {
      subject,
      group: groupOfSubject(subject) ?? '未归类科组',
      students: 0,
      remainingHours: 0,
      pausedHours: 0,
      consumeHours: 0,
      consumeStudents: 0,
      turnoverRate: null,
    };
    bySubject.set(subject, row);
    return row;
  };

  for (const item of balance) {
    const row = ensure(str(item.subject));
    row.students = num(item.students);
    row.remainingHours = round(num(item.hours));
    row.pausedHours = round(num(item.paused));
  }

  for (const item of consume) {
    const row = ensure(str(item.subject));
    row.consumeHours = round(num(item.hours));
    row.consumeStudents = num(item.students);
  }

  const rows = [...bySubject.values()];
  for (const row of rows) {
    row.turnoverRate =
      row.remainingHours > 0 && consumeMonth ? round((row.consumeHours / row.remainingHours) * 100) : null;
  }
  rows.sort(
    (a, b) =>
      b.remainingHours - a.remainingHours || b.consumeHours - a.consumeHours || a.subject.localeCompare(b.subject),
  );

  // 合计直接查一遍总数，不把各行四舍五入后的值再相加：否则合计会比台账少 0.1h 这种对不上的零头
  const balanceTotals = snapshotDate
    ? ((renewalDb
        .prepare(
          `SELECT SUM(remaining_hours) AS hours, COUNT(DISTINCT student_id) AS students,
                  SUM(CASE WHEN subject_status = '停课' THEN remaining_hours ELSE 0 END) AS paused
             FROM renewal_plan_balance WHERE report_id = ? AND snapshot_dt = ?`,
        )
        .get(reportId, snapshotDate) as
        { hours: number | null; students: number | null; paused: number | null } | undefined) ?? {
        hours: 0,
        students: 0,
        paused: 0,
      })
    : { hours: 0, students: 0, paused: 0 };

  const consumeTotals = consumeMonth
    ? ((renewalDb
        .prepare(
          'SELECT SUM(consume_hours) AS hours, COUNT(DISTINCT student_id) AS students FROM renewal_month_consume WHERE report_id = ? AND stat_month = ?',
        )
        .get(reportId, consumeMonth) as { hours: number | null; students: number | null } | undefined) ?? {
        hours: 0,
        students: 0,
      })
    : { hours: 0, students: 0 };

  const remainingTotal = num(balanceTotals.hours);
  const consumeTotal = num(consumeTotals.hours);

  return {
    rows,
    totals: {
      students: num(balanceTotals.students),
      remainingHours: round(remainingTotal),
      pausedHours: round(num(balanceTotals.paused)),
      consumeHours: round(consumeTotal),
      consumeStudents: num(consumeTotals.students),
      turnoverRate: remainingTotal > 0 && consumeMonth ? round((consumeTotal / remainingTotal) * 100) : null,
    },
    meta: {
      snapshotDate,
      consumeMonth,
      note: consumeMonth ? '' : '这个批次没有本月课消数据，科目周转列留空而不是填 0',
    },
  };
}
