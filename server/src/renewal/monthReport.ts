import { renewalDb } from './db.js';

/**
 * 「一个统计月 = 一条报告」的归属规则。
 *
 * 以前 BI 和 Boss 各建一条报告（bi:202612 / boss:202612），Excel 又是第三条，
 * 于是同一个月的数据散在三条报告里：看板点开哪条都只有一半数，经营看板的
 * 课时（Excel 课次）和营收（Boss 业绩）永远对不上同一行报告。
 *
 * 现在统一成：同一 (用户, 月份) 只留一条报告，
 *  - 有 Excel 上传 → 用那份（它的 file_hash 是文件哈希，不是 bi:/boss: 前缀）；
 *  - 没有 Excel → 复用已有的 bi:/boss: 那条；
 *  - 都没有 → 新建一条 bi:YYYYMM。
 * mergedIntoExcel 只表示「写进了用户上传的那份表」，UI 用它决定要不要提示「会覆盖 Excel 数据」。
 */

export type MonthReportKind = 'excel' | 'synced';

export interface MonthReportTarget {
  reportId: number;
  kind: MonthReportKind;
  /** 这次调用新建了报告（前端可据此提示「已建立这个月的批次」） */
  created: boolean;
}

/** 前缀判定：bi:/boss: 是同步建的报告，其余视为用户上传 */
export const SYNCED_PREFIX = /^(bi|boss):/;

export function resolveMonthReport(
  userId: number,
  statMonth: string,
  create: { fileName: string; fileHashPrefix: string; note: string; centerName?: string },
): MonthReportTarget {
  const excel = renewalDb
    .prepare(
      `
    SELECT id FROM renewal_report
    WHERE uploaded_by = ? AND stat_month = ?
      AND (file_hash IS NULL OR file_hash NOT LIKE 'bi:%' AND file_hash NOT LIKE 'boss:%')
    ORDER BY uploaded_at DESC, id DESC LIMIT 1
  `,
    )
    .get(userId, statMonth) as { id: number } | undefined;
  if (excel) return { reportId: Number(excel.id), kind: 'excel', created: false };

  const synced = renewalDb
    .prepare(
      `
    SELECT id FROM renewal_report
    WHERE uploaded_by = ? AND stat_month = ? AND file_hash LIKE 'bi:%'
    ORDER BY id ASC LIMIT 1
  `,
    )
    .get(userId, statMonth) as { id: number } | undefined;
  if (synced) return { reportId: Number(synced.id), kind: 'synced', created: false };

  // 只有 boss: 前缀的那种也要复用，不能在同一个月份再开一条新报告
  const anyReport = renewalDb
    .prepare(
      `
    SELECT id FROM renewal_report
    WHERE uploaded_by = ? AND stat_month = ?
    ORDER BY id ASC LIMIT 1
  `,
    )
    .get(userId, statMonth) as { id: number } | undefined;
  if (anyReport) return { reportId: Number(anyReport.id), kind: 'synced', created: false };

  const fileHash = create.fileHashPrefix + ':' + statMonth.replace('-', '');
  const inserted = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report
      (file_name, file_hash, file_size, stat_month, center_name, uploaded_by, row_count, error_count, status, note)
    VALUES (?, ?, 0, ?, ?, ?, 0, 0, 'processing', ?)
  `,
    )
    .run(
      create.fileName + ' ' + statMonth,
      fileHash,
      statMonth,
      create.centerName ?? process.env.CAMPUS_NAME ?? '默认校区',
      userId,
      create.note,
    );
  return { reportId: Number(inserted.lastInsertRowid), kind: 'synced', created: true };
}

/**
 * 老库收拾：同一 (用户, 月份) 有多条报告时，把子表行搬到主报告上再删掉多余的。
 *
 * 子表全都没有 (report_id, ...) 唯一索引（2026-12-11 核过 sqlite_master），
 * 所以搬迁不会撞约束；这里的 UPDATE 只改归属，不改任何数值。
 */
export function mergeMonthReports(): { merged: number; reports: number } {
  const groups = renewalDb
    .prepare(
      `
    SELECT uploaded_by AS owner, stat_month AS month, COUNT(*) AS n
    FROM renewal_report
    WHERE uploaded_by IS NOT NULL AND stat_month IS NOT NULL AND TRIM(stat_month) <> ''
    GROUP BY uploaded_by, stat_month HAVING COUNT(*) > 1
  `,
    )
    .all() as Array<{ owner: number; month: string; n: number }>;
  if (groups.length === 0) return { merged: 0, reports: 0 };

  const tables = (
    renewalDb
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'renewal%' OR name IN ('student_funnel', 'teacher_stats', 'manager_perf', 'grid_students', 'sso_credential'))",
      )
      .all() as Array<{ name: string }>
  )
    .map((row) => row.name)
    .filter((name) => name !== 'renewal_report')
    .filter((name) =>
      (renewalDb.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string }>).some(
        (col) => col.name === 'report_id',
      ),
    );

  let merged = 0;
  for (const group of groups) {
    const reports = renewalDb
      .prepare(
        `
      SELECT id, file_hash FROM renewal_report
      WHERE uploaded_by = ? AND stat_month = ? ORDER BY id
    `,
      )
      .all(group.owner, group.month) as Array<{ id: number; file_hash: string | null }>;
    const isExcel = (hash: string | null): boolean => !hash || !SYNCED_PREFIX.test(hash);
    const canonical = reports.find((row) => isExcel(row.file_hash))?.id ?? reports[0].id;
    for (const row of reports) {
      if (row.id === canonical) continue;
      for (const table of tables) {
        renewalDb.prepare(`UPDATE ${table} SET report_id = ? WHERE report_id = ?`).run(canonical, row.id);
      }
      renewalDb.prepare('DELETE FROM renewal_report WHERE id = ?').run(row.id);
      merged += 1;
    }
  }
  return { merged, reports: groups.length };
}
