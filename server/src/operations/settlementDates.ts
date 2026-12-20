import { renewalDb } from '../renewal/db.js';
/** 已结算的实际授课日期（学生 × 科目）；只统计已结算且有实际课时的行，不用排课日期或余额变动日替代。 */
export function normalizedPair(studentId: unknown, subject: unknown): string {
  const id = String(studentId ?? '').replace(/\s+/g, '');
  const name = String(subject ?? '').replace(/\s+/g, '');
  return id + '\u0001' + name;
}
export function readLastSettledDates(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const rows = renewalDb.prepare(`SELECT student_id, subject, MAX(lesson_date) AS last_date FROM renewal_lesson_session WHERE TRIM(status) = '已结算' AND COALESCE(actual_hours, 0) > 0 AND student_id IS NOT NULL AND subject IS NOT NULL AND lesson_date IS NOT NULL GROUP BY student_id, subject`).all() as Array<{ student_id: string; subject: string; last_date: string }>;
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