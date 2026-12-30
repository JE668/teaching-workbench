import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initRenewalDb } from '../renewal/db.js';

// 旧库是按账号共享的一份全局同步表。升级时既要补齐 owner_id，也要把旧的主键 / 唯一键扩展成带 owner 的形式，
// 否则第二个账号一同步就会撞主键。这里用真实旧版 DDL 建一个内存库，走完整 initRenewalDb 迁移流程。
function legacyDatabase(): Database.Database {
  const database = new Database(':memory:');
  // 种子阶段先关外键（旧库未必还带得上 renewal_report 的孤立引用），迁移开始前恢复为 ON。
  database.pragma('foreign_keys = OFF');
  database.exec(`
    CREATE TABLE renewal_metric_fact (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER REFERENCES renewal_report(id) ON DELETE CASCADE,
      report_code TEXT NOT NULL,
      stat_month TEXT NOT NULL,
      metric_key TEXT NOT NULL,
      metric_label TEXT,
      unit TEXT,
      value REAL,
      dim_type TEXT NOT NULL DEFAULT 'total',
      dim_value TEXT NOT NULL DEFAULT '',
      rows INTEGER NOT NULL DEFAULT 0,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
      UNIQUE(report_code, stat_month, metric_key, dim_type, dim_value)
    );
    CREATE INDEX idx_metric_fact_month ON renewal_metric_fact(stat_month, report_code);
    CREATE TABLE renewal_active_stop_event (
      stat_month TEXT NOT NULL,
      student_id TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      subject_group TEXT,
      product_type TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      biz_date TEXT NOT NULL DEFAULT '',
      student_name TEXT,
      grade TEXT,
      campus TEXT,
      manager TEXT,
      teacher TEXT,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
      PRIMARY KEY (stat_month, student_id, subject, product_type, status, biz_date)
    );
    CREATE TABLE renewal_metric_sync (
      report_code TEXT PRIMARY KEY,
      title TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      rows INTEGER NOT NULL DEFAULT 0,
      months TEXT,
      columns_used TEXT,
      missing TEXT,
      message TEXT,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
      duration_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE renewal_weekly_avg_week (
      week_id INTEGER PRIMARY KEY,
      week_name TEXT NOT NULL,
      week_start TEXT NOT NULL,
      week_end TEXT NOT NULL,
      student_rows INTEGER NOT NULL DEFAULT 0,
      subject_rows INTEGER NOT NULL DEFAULT 0,
      fetched_at TEXT NOT NULL
    );
    CREATE TABLE renewal_weekly_avg_row (
      week_id INTEGER NOT NULL REFERENCES renewal_weekly_avg_week(week_id) ON DELETE CASCADE,
      source TEXT NOT NULL CHECK(source IN ('student', 'subject')),
      row_index INTEGER NOT NULL,
      student_id TEXT NOT NULL,
      student_name TEXT,
      grade_name TEXT,
      subject_name TEXT,
      teacher_name TEXT,
      last_teacher_name TEXT,
      manager_name TEXT,
      manager_no TEXT,
      product_type_name TEXT,
      status_flag TEXT,
      payload TEXT NOT NULL,
      PRIMARY KEY(week_id, source, row_index)
    );
    CREATE INDEX idx_weekly_avg_student ON renewal_weekly_avg_row(week_id, student_id);
    CREATE TABLE renewal_ops_capacity_snapshot (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      range_from TEXT NOT NULL,
      range_to TEXT NOT NULL,
      total_hours REAL NOT NULL DEFAULT 0,
      total_teachers REAL NOT NULL DEFAULT 0,
      avg_teacher_hours REAL NOT NULL DEFAULT 0,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours'))
    );
    CREATE TABLE renewal_ops_target (
      stat_month TEXT PRIMARY KEY,
      consume_hours REAL NOT NULL DEFAULT 0,
      target_value REAL NOT NULL DEFAULT 0,
      finish_percent REAL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours'))
    );
  `);
  database
    .prepare(
      "INSERT INTO renewal_metric_fact (report_code, stat_month, metric_key, value) VALUES ('R1', '2026-11', 'k', 10)",
    )
    .run();
  database
    .prepare(
      "INSERT INTO renewal_active_stop_event (stat_month, student_id, status, biz_date) VALUES ('2026-11', 'S1', '新增停课', '2026-11-02')",
    )
    .run();
  database
    .prepare(
      "INSERT INTO renewal_metric_sync (report_code, status, rows, fetched_at) VALUES ('R1', 'ok', 7, '2026-12-01 00:00:00')",
    )
    .run();
  database
    .prepare(
      "INSERT INTO renewal_weekly_avg_week (week_id, week_name, week_start, week_end, fetched_at) VALUES (5, '第5周', '2026-11-01', '2026-11-07', '2026-12-01 00:00:00')",
    )
    .run();
  database
    .prepare(
      "INSERT INTO renewal_weekly_avg_row (week_id, source, row_index, student_id, payload) VALUES (5, 'student', 0, 'S1', '{}')",
    )
    .run();
  database
    .prepare(
      "INSERT INTO renewal_ops_capacity_snapshot (id, range_from, range_to, total_hours) VALUES (1, '2026-12-01', '2026-12-30', 120)",
    )
    .run();
  database.prepare("INSERT INTO renewal_ops_target (stat_month, target_value) VALUES ('2026-11', 999)").run();
  database.pragma('foreign_keys = ON');
  return database;
}

test('旧全局同步表迁移：历史数据归管理员 1，新账号可写同名主键，周均明细级联仍按账号隔离', () => {
  // initRenewalDb 末尾的 mergeMonthReports 读取模块默认库；先初始化它，再迁移独立的内存旧库。
  initRenewalDb();
  const database = legacyDatabase();
  initRenewalDb(database);
  try {
    for (const table of [
      'renewal_metric_fact',
      'renewal_active_stop_event',
      'renewal_metric_sync',
      'renewal_weekly_avg_week',
      'renewal_weekly_avg_row',
      'renewal_ops_capacity_snapshot',
      'renewal_ops_target',
    ]) {
      const row = database.prepare('SELECT owner_id FROM ' + table + '').get() as { owner_id: number };
      assert.equal(row.owner_id, 1, table + ' 的旧行应归属管理员');
    }
    const snapshot = database
      .prepare('SELECT range_from, total_hours FROM renewal_ops_capacity_snapshot WHERE owner_id = 1')
      .get() as { range_from: string; total_hours: number };
    assert.deepEqual(snapshot, { range_from: '2026-12-01', total_hours: 120 });
    assert.equal(
      (
        database.prepare("SELECT value FROM renewal_metric_fact WHERE owner_id = 1 AND metric_key = 'k'").get() as {
          value: number;
        }
      ).value,
      10,
    );
    assert.equal(
      (
        database
          .prepare("SELECT rows AS n FROM renewal_metric_sync WHERE owner_id = 1 AND report_code = 'R1'")
          .get() as { n: number }
      ).n,
      7,
    );

    // 第二个账号可以用同一个业务主键写入，不会与管理员的数据冲突。
    database
      .prepare(
        "INSERT INTO renewal_metric_fact (owner_id, report_code, stat_month, metric_key, value) VALUES (2, 'R1', '2026-11', 'k', 20)",
      )
      .run();
    database
      .prepare(
        "INSERT INTO renewal_active_stop_event (owner_id, stat_month, student_id, status, biz_date) VALUES (2, '2026-11', 'S1', '新增停课', '2026-11-02')",
      )
      .run();
    database.prepare("INSERT INTO renewal_metric_sync (owner_id, report_code, status) VALUES (2, 'R1', 'ok')").run();
    database
      .prepare("INSERT INTO renewal_ops_target (owner_id, stat_month, target_value) VALUES (2, '2026-11', 888)")
      .run();
    database
      .prepare(
        "INSERT INTO renewal_ops_capacity_snapshot (owner_id, range_from, range_to) VALUES (2, '2026-12-01', '2026-12-30')",
      )
      .run();
    database
      .prepare(
        "INSERT INTO renewal_weekly_avg_week (owner_id, week_id, week_name, week_start, week_end, fetched_at) VALUES (2, 5, '第5周', '2026-11-01', '2026-11-07', '2026-12-01 00:00:00')",
      )
      .run();
    database
      .prepare(
        "INSERT INTO renewal_weekly_avg_row (owner_id, week_id, source, row_index, student_id, payload) VALUES (2, 5, 'student', 0, 'S2', '{}')",
      )
      .run();
    assert.equal((database.prepare('SELECT COUNT(*) AS n FROM renewal_metric_fact').get() as { n: number }).n, 2);
    assert.equal((database.prepare('SELECT COUNT(*) AS n FROM renewal_active_stop_event').get() as { n: number }).n, 2);

    // 复合外键也带 owner：删账号 2 的周只删账号 2 的明细，不会碰管理员的。
    database.pragma('foreign_keys = ON');
    database.prepare('DELETE FROM renewal_weekly_avg_week WHERE owner_id = 2 AND week_id = 5').run();
    const rows = database
      .prepare('SELECT owner_id, student_id FROM renewal_weekly_avg_row ORDER BY owner_id')
      .all() as Array<{ owner_id: number; student_id: string }>;
    assert.deepEqual(rows, [{ owner_id: 1, student_id: 'S1' }]);
  } finally {
    database.close();
  }
});
