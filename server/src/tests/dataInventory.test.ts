import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getDataInventory } from '../operations/dataInventory.js';

initRenewalDb();

test('数据体检覆盖三源与 Excel，空表也返回 0 而不是报错', () => {
  const inventory = getDataInventory();
  const keys = inventory.items.map((item) => item.key);
  for (const key of [
    'subject_detail',
    'student_detail',
    'live_perf',
    'metric_fact',
    'teaching_fact',
    'plan_course',
    'status_month',
    'stop_event',
    'lesson_session',
    'month_consume',
    'report',
  ]) {
    assert.ok(keys.includes(key), 'missing ' + key);
  }
  assert.equal(typeof inventory.totalRows, 'number');
  assert.ok(inventory.items.every((item) => item.rows >= 0 && item.months >= 0));
  assert.equal(inventory.items.find((item) => item.key === 'plan_course')?.unit, '周');
  assert.ok(inventory.domains.length > 0, 'domains should not be empty');
  assert.equal(
    inventory.domains.reduce((sum, domain) => sum + domain.rows, 0),
    inventory.totalRows,
  );
  for (const item of inventory.items) {
    assert.ok(item.domain, item.key + ' missing domain');
    assert.ok(['ok', 'stale', 'empty', 'unknown'].includes(item.state), item.key + ' bad state');
    assert.ok(item.stateLabel.length > 0, item.key + ' missing stateLabel');
    assert.ok(item.cadence, item.key + ' missing cadence');
  }
  assert.ok(inventory.items.some((item) => item.state === 'empty'));
});

test('库里每一张经营数据表都有目录条目，没有静默失踪', () => {
  const inventory = getDataInventory();
  const catalogTables = new Set(inventory.items.map((item) => item.table));
  const rows = renewalDb
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'renewal_%' OR name LIKE 'teaching_%')",
    )
    .all() as Array<{ name: string }>;
  const ignored = new Set(['renewal_schema_migrations']);
  for (const row of rows) {
    if (ignored.has(row.name)) continue;
    assert.ok(catalogTables.has(row.name), '目录缺表 ' + row.name);
  }
});

test('新增一条个人业绩后行数与覆盖月份跟着变', () => {
  const before = getDataInventory().items.find((item) => item.key === 'live_perf');
  assert.ok(before);
  const report = renewalDb
    .prepare(
      `
    INSERT INTO renewal_report (file_name, stat_month, center_name, uploaded_by, row_count, status, uploaded_at)
    VALUES ('数据体检测试.xlsx', '2026-09', '测试校区', 1, 1, 'committed', '2026-09-30 10:00:00')
  `,
    )
    .run();
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, person, total_amount, fetched_at)
    VALUES (?, 1, '2026-09', '测试业绩', 1234.5, '2026-09-30 10:00:00')
  `,
    )
    .run(Number(report.lastInsertRowid));
  const after = getDataInventory().items.find((item) => item.key === 'live_perf');
  assert.ok(after);
  assert.equal(after.rows, before.rows + 1);
  assert.ok(after.months >= 1);
  assert.match(after.range, /2026-09/);
  assert.equal(after.latest, '2026-09-30 10:00:00');
  assert.equal(
    getDataInventory(Date.parse('2026-11-01T00:00:00+08:00')).items.find((item) => item.key === 'live_perf')?.state,
    'ok',
  );
  assert.equal(
    getDataInventory(Date.parse('2026-12-01T00:00:00+08:00')).items.find((item) => item.key === 'live_perf')?.state,
    'stale',
  );
});
