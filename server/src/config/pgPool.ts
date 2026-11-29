import { Pool, PoolClient } from 'pg';

/**
 * PostgreSQL 连接池配置。
 *
 * 设计原则：
 * - 单实例部署时 max=20 足够（Express 单进程）
 * - 多进程/集群部署时通过 PgBouncer 做二级池化，这里保持较小
 * - 空闲连接 30s 回收，防止占用 PG max_connections
 */
export const pgPool = new Pool({
  host: process.env.PG_HOST || 'localhost',
  port: parseInt(process.env.PG_PORT || '5432', 10),
  database: process.env.PG_DATABASE || 'teaching_workbench',
  user: process.env.PG_USER || 'postgres',
  password: process.env.PG_PASSWORD || '',
  max: parseInt(process.env.PG_POOL_MAX || '20', 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  // 生产环境建议开启 SSL
  ssl: process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: false }
    : false,
  // 应用名，便于 PG 端监控识别
  application_name: 'teaching-workbench',
});

/** 优雅关闭：进程退出时回收连接池 */
if (typeof process !== 'undefined') {
  const shutdown = async () => {
    console.log('[PG] 正在关闭连接池...');
    await pgPool.end();
    console.log('[PG] 连接池已关闭');
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

/** 获取北京时间表达式 */
export const sqlNow = () => `now() AT TIME ZONE 'Asia/Shanghai'`;

/** 将 SQLite 风格的 ? 占位符转换为 PG 的 $1, $2... */
export function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

/** 事务执行辅助 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/** 批量插入：使用 multi-row INSERT，单次最多 1000 行 */
export async function bulkInsert(
  table: string,
  columns: string[],
  rows: any[][]
): Promise<number> {
  if (rows.length === 0) return 0;

  const batchSize = 1000;
  let totalInserted = 0;

  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const placeholders = batch.map((_, ri) =>
      `(${columns.map((_, ci) => `$${ri * columns.length + ci + 1}`).join(', ')})`
    ).join(', ');

    const flatParams = batch.flat();
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders}`;

    await pgPool.query(sql, flatParams);
    totalInserted += batch.length;
  }

  return totalInserted;
}

/** 健康检查 */
export async function healthCheck(): Promise<boolean> {
  try {
    await pgPool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

/** 获取连接池状态（用于监控） */
export function getPoolStatus() {
  return {
    totalCount: pgPool.totalCount,
    idleCount: pgPool.idleCount,
    waitingCount: pgPool.waitingCount,
  };
}