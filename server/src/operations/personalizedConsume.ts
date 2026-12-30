import { renewalDb } from '../renewal/db.js';
import { isPersonalizedProduct } from './teacherConsume.js';

/** 个性化月课消的唯一读取口径：同一月只取最新完整 BI 快照，仅保留 1对1 / 1对多。 */
export interface PersonalizedConsumeRow {
  month: string;
  reportId: number;
  teacher: string;
  studentId: string;
  subject: string;
  productType: string;
  hours: number;
  fetchedAt: string | null;
}

export function readPersonalizedConsume(ownerId?: number): PersonalizedConsumeRow[] {
  const sources = renewalDb
    .prepare(
      `
    SELECT c.stat_month AS month, c.report_id AS report_id, MAX(c.fetched_at) AS fetched_at, MAX(c.id) AS last_id
    FROM renewal_month_consume c JOIN renewal_report r ON r.id = c.report_id
    WHERE c.stat_month IS NOT NULL AND c.stat_month <> '' AND r.status IN ('committed', 'committed_with_warnings') AND (? IS NULL OR r.uploaded_by = ?)
    GROUP BY c.stat_month, c.report_id
  `,
    )
    .all(ownerId ?? null, ownerId ?? null) as Array<{
    month: string;
    report_id: number;
    fetched_at: string | null;
    last_id: number;
  }>;
  sources.sort(
    (a, b) =>
      b.month.localeCompare(a.month) ||
      String(b.fetched_at ?? '').localeCompare(String(a.fetched_at ?? '')) ||
      b.last_id - a.last_id,
  );
  const chosen = new Map<string, { reportId: number; fetchedAt: string | null }>();
  for (const row of sources)
    if (!chosen.has(row.month)) chosen.set(row.month, { reportId: row.report_id, fetchedAt: row.fetched_at });
  const read = renewalDb.prepare(`
    SELECT stat_month, report_id, teacher, subject, product_type, student_id, consume_hours, fetched_at
    FROM renewal_month_consume WHERE report_id = ? AND stat_month = ? ORDER BY id
  `);
  const out: PersonalizedConsumeRow[] = [];
  for (const [month, source] of chosen) {
    for (const row of read.all(source.reportId, month) as Array<{
      stat_month: string;
      report_id: number;
      teacher: string | null;
      subject: string | null;
      product_type: string | null;
      student_id: string | null;
      consume_hours: number | null;
      fetched_at: string | null;
    }>) {
      const hours = Number(row.consume_hours ?? 0);
      if (!Number.isFinite(hours) || hours <= 0 || !isPersonalizedProduct(row.product_type)) continue;
      out.push({
        month,
        reportId: source.reportId,
        teacher: String(row.teacher ?? '').trim(),
        studentId: String(row.student_id ?? '').trim(),
        subject: String(row.subject ?? '').trim(),
        productType: String(row.product_type ?? '').trim(),
        hours,
        fetchedAt: row.fetched_at ?? source.fetchedAt,
      });
    }
  }
  return out;
}
