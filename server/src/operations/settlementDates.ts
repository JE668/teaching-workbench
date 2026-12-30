import { renewalDb } from '../renewal/db.js';
/** 已结算的实际授课日期（学生 × 科目）；只统计已结算且有实际课时的行，不用排课日期或余额变动日替代。 */
export function normalizedPair(studentId: unknown, subject: unknown): string {
  const id = String(studentId ?? '').replace(/\s+/g, '');
  const name = String(subject ?? '').replace(/\s+/g, '');
  return id + '\u0001' + name;
}
export function readLastSettledDates(ownerId = 1): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const rows = renewalDb
      .prepare(
        `SELECT l.student_id, l.subject, MAX(l.lesson_date) AS last_date FROM renewal_lesson_session l JOIN renewal_report r ON r.id = l.report_id AND r.uploaded_by = ? WHERE TRIM(l.status) = '已结算' AND COALESCE(l.actual_hours, 0) > 0 AND l.student_id IS NOT NULL AND l.subject IS NOT NULL AND l.lesson_date IS NOT NULL GROUP BY l.student_id, l.subject`,
      )
      .all(ownerId) as Array<{ student_id: string; subject: string; last_date: string }>;
    for (const row of rows) {
      const date = String(row.last_date ?? '').trim();
      const key = normalizedPair(row.student_id, row.subject);
      if (date && (!map.has(key) || date > map.get(key)!)) map.set(key, date);
    }
  } catch {
    // 已结算课次尚未同步时显示「—」，不将余额变动日冒充结算日。
  }
  return map;
}
