# SQLite → PostgreSQL 迁移评估与方案

## 当前状况分析

### SQLite 现状
| 指标 | 现状 | 说明 |
|------|------|------|
| 并发写入 | 单写者 | WAL 模式下读不阻写，写阻读/写 |
| 连接数 | 无连接池 | 每次请求新建连接或复用单连接 |
| 数据量 | ~10MB | 教学数据 + 续费数据 + AI 指标 |
| QPS | < 50 | 单实例单用户场景 |
| 部署 | 单文件 | 便于备份/迁移/边缘部署 |

### 痛点
1. **多用户并发写入**：NAS 多教师同时使用时，写入排队
2. **长事务阻塞**：批量导入续费表、AI 指标批量写入时阻塞读请求
3. **无读写分离**：无法利用只读副本分担查询压力
4. **备份窗口**：大数据量时需要停服备份（WAL checkpoint）

---

## 迁移必要性判断

### 当前**不需要**迁移的情况
- 单机部署、单用户/少量用户
- 日 QPS < 100，写入并发 < 5
- 可接受停机备份

### **需要**迁移的触发条件
| 条件 | 阈值 |
|------|------|
| 同时在线教师数 | > 20 |
| 峰值写入 QPS | > 50 |
| 单表行数 | > 50 万 |
| 备份耗时 | > 5 分钟 |
| 需要读写分离 | 是 |

---

## PostgreSQL 迁移方案

### 1. 架构对比

```
当前 (SQLite)                    目标 (PostgreSQL)
┌─────────────┐                  ┌─────────────┐
│   Express   │                  │   Express   │
│  (单进程)   │                  │  (多进程)   │
└──────┬──────┘                  └──────┬──────┘
       │                                │
       ▼                                ▼
┌─────────────┐                  ┌─────────────┐
│  SQLite     │                  │  PgBouncer  │
│  (文件)     │                  │  (连接池)   │
└─────────────┘                  └──────┬──────┘
                                        │
                    ┌───────────────────┼───────────────────┐
                    ▼                   ▼                   ▼
             ┌─────────────┐    ┌─────────────┐    ┌─────────────┐
             │  Primary    │    │  Replica 1  │    │  Replica 2  │
             │  (读写)     │◄───│  (只读-查询) │    │  (只读-分析) │
             └─────────────┘    └─────────────┘    └─────────────┘
```

### 2. 核心变更清单

#### 数据库驱动
```diff
- import Database from 'better-sqlite3';
+ import pg from 'pg';
+ import { Pool } from 'pg';
```

#### 连接池配置
```typescript
// server/src/config/pgPool.ts
import { Pool } from 'pg';

export const pgPool = new Pool({
  host: process.env.PG_HOST || 'localhost',
  port: parseInt(process.env.PG_PORT || '5432'),
  database: process.env.PG_DATABASE || 'teaching_workbench',
  user: process.env.PG_USER || 'postgres',
  password: process.env.PG_PASSWORD || '',
  max: 20,                    // 最大连接数
  idleTimeoutMillis: 30000,   // 空闲回收
  connectionTimeoutMillis: 5000,
  // SSL 配置（生产环境）
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// 优雅关闭
process.on('SIGTERM', async () => {
  await pgPool.end();
  process.exit(0);
});
```

#### SQL 方言差异适配
| SQLite | PostgreSQL | 处理方式 |
|--------|------------|----------|
| `AUTOINCREMENT` | `GENERATED ALWAYS AS IDENTITY` | 迁移脚本统一转换 |
| `datetime('now', '+8 hours')` | `now() AT TIME ZONE 'Asia/Shanghai'` | 封装 `sqlNow()` 函数 |
| `||` 字符串拼接 | `||` 同 | 保持 |
| `JSON` 类型 | `JSONB` | 迁移时转换，索引用 GIN |
| `PRAGMA` | 无 | 移除，改用 PG 配置 |
| `WAL` 模式 | 默认 MVCC | 无需配置 |

#### 关键函数封装
```typescript
// server/src/utils/sql.ts
import { pgPool } from '../config/pgPool';

/** 获取北京时间 now() */
export const sqlNow = () => `now() AT TIME ZONE 'Asia/Shanghai'`;

/** 参数化查询：自动转换 ? -> $1, $2... */
export function sql(query: string, params: any[] = []) {
  const pgQuery = query.replace(/\?/g, (_, i) => `$${i + 1}`);
  return pgPool.query(pgQuery, params);
}

/** 事务辅助 */
export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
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

/** 批量插入优化：COPY 或 multi-row INSERT */
export async function bulkInsert(table: string, columns: string[], rows: any[][]) {
  if (rows.length === 0) return;
  const placeholders = rows.map((_, ri) =>
    `(${columns.map((_, ci) => `$${ri * columns.length + ci + 1}`).join(', ')})`
  ).join(', ');
  const flatParams = rows.flat();
  await sql(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders}`, flatParams);
}
```

---

## 3. 迁移步骤

### Phase 1: 双写验证期（1-2 周）
```typescript
// server/src/config/db.ts - 双写开关
const USE_PG = process.env.USE_PG === 'true';

export async function exec(sql: string, params: any[]) {
  if (USE_PG) {
    await pgExec(sql, params);
  }
  // 始终写 SQLite（主数据源）
  await sqliteExec(sql, params);
}
```

### Phase 2: 只读切换（1 周）
- SELECT 查询走 PG 副本
- 写入仍双写

### Phase 3: 全切换（1 天窗口）
1. 停服 30 分钟
2. SQLite → PG 最终同步（pgloader 或自定义脚本）
3. 切换 `USE_PG=true`、DNS 切换
4. 启动验证

### Phase 4: 清理（1 周后）
- 移除 SQLite 代码
- 下线 SQLite 备份任务

---

## 4. 数据迁移脚本

```bash
#!/bin/bash
# scripts/migrate_sqlite_to_pg.sh

# 1. 导出 SQLite schema & data
sqlite3 data/teaching.db .dump > /tmp/sqlite_dump.sql

# 2. 方言转换（Python 脚本）
python3 scripts/convert_sqlite_to_pg.py /tmp/sqlite_dump.sql /tmp/pg_dump.sql

# 3. 导入 PostgreSQL
psql -h $PG_HOST -U $PG_USER -d $PG_DATABASE -f /tmp/pg_dump.sql

# 4. 校验行数
python3 scripts/verify_migration.py
```

```python
# scripts/convert_sqlite_to_pg.py
import re
import sys

def convert(content: str) -> str:
    # 1. 移除 SQLite 特有语句
    content = re.sub(r'PRAGMA\s+\w+\s*=\s*\w+;', '', content)
    content = re.sub(r'CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS', 'CREATE TABLE', content, flags=re.IGNORECASE)
    
    # 2. AUTOINCREMENT -> GENERATED ALWAYS AS IDENTITY
    content = re.sub(
        r'(\w+)\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT',
        r'\1 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY',
        content, flags=re.IGNORECASE
    )
    
    # 3. datetime('now', '+8 hours') -> now() AT TIME ZONE 'Asia/Shanghai'
    content = re.sub(
        r"datetime\('now'\s*,\s*['\"](\+|-)\d+\s*hours?['\"]\)",
        "now() AT TIME ZONE 'Asia/Shanghai'",
        content
    )
    
    # 4. 类型映射
    content = content.replace('TEXT', 'TEXT')  # 保持
    content = content.replace('INTEGER', 'BIGINT')
    content = content.replace('REAL', 'DOUBLE PRECISION')
    content = content.replace('BLOB', 'BYTEA')
    
    # 5. JSON -> JSONB
    content = re.sub(r'\bJSON\b', 'JSONB', content)
    
    return content

if __name__ == '__main__':
    with open(sys.argv[1]) as f:
        print(convert(f.read()))
```

---

## 5. 成本估算

| 项 | 成本 | 说明 |
|----|------|------|
| PG 实例 (云) | ¥200-500/月 | 2C4G 主从，含备份 |
| PgBouncer | 免费 | 同机部署 |
| 迁移人力 | 2-3 人周 | 含测试验证 |
| 回滚预案 | 1 天 | 保留 SQLite 双写期 |

---

## 6. 决策建议

**当前建议：暂不迁移，但完成「双写就绪」准备**

1. 先在代码层抽象数据库访问层（已在方案中完成封装）
2. 保持 SQLite 为主，PG 为备选
3. 监控指标触发阈值时，1 周内可完成切换

---

## 附录：监控告警规则（迁移后）

```yaml
# prometheus/rules/pg.yml
groups:
- name: postgresql
  rules:
  - alert: PGConnectionsHigh
    expr: pg_stat_activity_count / pg_settings_max_connections > 0.8
    for: 5m
    labels:
      severity: warning
    annotations:
      summary: "PG 连接数超过 80%"
      
  - alert: PGReplicationLag
    expr: pg_replication_lag > 10
    for: 2m
    labels:
      severity: critical
    annotations:
      summary: "PG 副本延迟超过 10s"
      
  - alert: PGBouncerPoolExhausted
    expr: pgbouncer_pool_used / pgbouncer_pool_max > 0.9
    for: 3m
    labels:
      severity: warning
    annotations:
      summary: "PgBouncer 连接池耗尽"
```

## 结论（2026-11-30 更新）

**迁移暂缓，继续以 SQLite 为运行时默认。** 依据：

1. 当前仍是单实例、低 QPS（< 50）场景，上述痛点尚未成为实际瓶颈；
2. 仓库中已移除 PG 连接层（`server/src/config/pgPool.ts` 已删除，`server/package.json` 无 `pg`/`pg-pool` 依赖），`server/src` 中不存在任何 PG 导入；
3. SQLite WAL 模式下的备份/迁移/单文件部署优势与本项目「NAS 边缘部署」形态更匹配。

**触发重新评估的条件**（与文末一致）：在线教师 > 20 或 写入 QPS > 50。届时按本文档 §实施步骤 执行迁移，并从 PgBouncer 连接池起步。

---

*文档版本：2026-11-30 v1.1（追加结论）；初版 2026-11-28 v1.0*
*下次评估触发：在线教师 > 20 或 写入 QPS > 50*