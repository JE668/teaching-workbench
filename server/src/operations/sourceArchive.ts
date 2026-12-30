import crypto from 'crypto';
import { initRenewalDb, renewalDb } from '../renewal/db.js';

/** BI/BOSS 客户端也会被独立脚本或单测直接调用；首次归档时确保快照表已建。 */
let archiveSchemaReady = false;

/** 一个实际取数渠道。教学平台有独立的全量明细表，保持各用各的，避免重复存一份。 */
export type ArchiveSource = 'bi' | 'boss';

export interface ArchivedBatch {
  id: number;
  source: ArchiveSource;
  dataset: string;
  scope: string;
  rowCount: number;
  fetchedAt: string;
  created: boolean;
}

/** 查询条件 → 可读且稳定的归档范围（不保存 token/cookie）。 */
export function scopeOfSelect(select: Record<string, unknown>): string {
  return Object.keys(select)
    .sort()
    .map((key) => {
      const value = select[key];
      return key + '=' + (Array.isArray(value) ? value.join('$$') : String(value ?? ''));
    })
    .join('&');
}

/**
 * 把一次成功取回的全部原始行追加到归档表。调用方拿到的是映射前的 raw rows。
 * 内容完全相同时复用最近一批（不重复插入）；内容变化就新建批次保留历史。
 */
export function archiveSourceRows(
  source: ArchiveSource,
  dataset: string,
  scope: string,
  rows: Array<Record<string, unknown>>,
  meta: Record<string, unknown> = {},
  ownerId = 1,
): ArchivedBatch {
  if (!archiveSchemaReady) {
    const ready = renewalDb
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'renewal_source_archive_row'")
      .get();
    // 已由服务启动初始化过时不能重复跑迁移（合并月度报告会删掉测试/调用方刚建的同月批次）。
    if (!ready) initRenewalDb();
    archiveSchemaReady = true;
  }
  const payloads = rows.map((row) => JSON.stringify(row));
  const contentHash = crypto.createHash('sha256').update(payloads.join('\n')).digest('hex');
  const latest = renewalDb
    .prepare(
      'SELECT id, row_count, fetched_at, content_hash FROM renewal_source_archive_batch WHERE owner_id = ? AND source = ? AND dataset = ? AND scope = ? ORDER BY id DESC LIMIT 1',
    )
    .get(ownerId, source, dataset, scope) as
    { id: number; row_count: number; fetched_at: string; content_hash: string } | undefined;
  if (latest && latest.content_hash === contentHash && latest.row_count === rows.length) {
    return {
      id: latest.id,
      source,
      dataset,
      scope,
      rowCount: rows.length,
      fetchedAt: latest.fetched_at,
      created: false,
    };
  }
  const fetchedAt = new Date().toISOString();
  const insertBatch = renewalDb.prepare(
    'INSERT INTO renewal_source_archive_batch (owner_id, source, dataset, scope, row_count, content_hash, meta_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertRow = renewalDb.prepare(
    'INSERT INTO renewal_source_archive_row (batch_id, row_index, payload) VALUES (?, ?, ?)',
  );
  const id = renewalDb.transaction(() => {
    const info = insertBatch.run(
      ownerId,
      source,
      dataset,
      scope,
      rows.length,
      contentHash,
      JSON.stringify(meta),
      fetchedAt,
    );
    const batchId = Number(info.lastInsertRowid);
    payloads.forEach((payload, index) => insertRow.run(batchId, index, payload));
    return batchId;
  })();
  return { id, source, dataset, scope, rowCount: rows.length, fetchedAt, created: true };
}

export function listArchiveBatches(
  source?: ArchiveSource,
  limit = 100,
  ownerId = 1,
): Array<Omit<ArchivedBatch, 'created'>> {
  const capped = Math.max(1, Math.min(500, Math.floor(limit)));
  const sql = source
    ? 'SELECT id, source, dataset, scope, row_count AS rowCount, fetched_at AS fetchedAt FROM renewal_source_archive_batch WHERE owner_id = ? AND source = ? ORDER BY id DESC LIMIT ?'
    : 'SELECT id, source, dataset, scope, row_count AS rowCount, fetched_at AS fetchedAt FROM renewal_source_archive_batch WHERE owner_id = ? ORDER BY id DESC LIMIT ?';
  return (
    source ? renewalDb.prepare(sql).all(ownerId, source, capped) : renewalDb.prepare(sql).all(ownerId, capped)
  ) as Array<Omit<ArchivedBatch, 'created'>>;
}

export function getArchiveRows(
  batchId: number,
  limit = 1000,
  ownerId = 1,
): { rows: Array<Record<string, unknown>>; total: number; truncated: boolean } | null {
  const head = renewalDb
    .prepare('SELECT row_count FROM renewal_source_archive_batch WHERE id = ? AND owner_id = ?')
    .get(batchId, ownerId) as { row_count: number } | undefined;
  if (!head) return null;
  const capped = Math.max(1, Math.min(5000, Math.floor(limit)));
  const raw = renewalDb
    .prepare('SELECT payload FROM renewal_source_archive_row WHERE batch_id = ? ORDER BY row_index LIMIT ?')
    .all(batchId, capped) as Array<{ payload: string }>;
  const rows = raw.map((item) => {
    try {
      const parsed = JSON.parse(item.payload) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : { value: parsed };
    } catch {
      return { raw: item.payload };
    }
  });
  return { rows, total: head.row_count, truncated: head.row_count > rows.length };
}
