import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { archiveSourceRows, getArchiveRows, listArchiveBatches, scopeOfSelect } from '../operations/sourceArchive.js';
initRenewalDb();
function clear() {
  renewalDb.prepare('DELETE FROM renewal_source_archive_row').run();
  renewalDb.prepare('DELETE FROM renewal_source_archive_batch').run();
}
test('原始行按内容归档：相同复用、变化新增历史、可按批读回', () => {
  clear();
  const rows = [
    { student_id: 'S1', name: '甲', note: '原值 0', amount: 12.5 },
    { student_id: 'S2', name: '乙' },
  ];
  const first = archiveSourceRows('bi', 'rptTest', 'org_id=O1&month=202612', rows, { kind: 'raw' });
  assert.equal(first.created, true);
  assert.equal(first.rowCount, 2);
  const same = archiveSourceRows('bi', 'rptTest', 'org_id=O1&month=202612', rows);
  assert.equal(same.created, false);
  assert.equal(same.id, first.id);
  const changed = archiveSourceRows('bi', 'rptTest', 'org_id=O1&month=202612', [{ ...rows[0], amount: 99 }, rows[1]]);
  assert.equal(changed.created, true);
  assert.equal(listArchiveBatches('bi').length, 2);
  const oldRows = getArchiveRows(first.id)!;
  assert.equal(oldRows.rows[0].amount, 12.5, '旧批次原始值不能随新同步变化');
  assert.equal(oldRows.rows[0].note, '原值 0');
  assert.equal(getArchiveRows(changed.id)!.rows[0].amount, 99);
  assert.equal(getArchiveRows(999999), null);
});
test('归档查询条件稳定排序；来源、数据集、范围隔离；空结果也能归档', () => {
  clear();
  assert.equal(scopeOfSelect({ z: ['b', 'c'], a: 'O1' }), 'a=O1&z=b$$c');
  const bi = archiveSourceRows('bi', 'rptTest', 'a=O1', []);
  const boss = archiveSourceRows('boss', 'rptTest', 'a=O1', []);
  const other = archiveSourceRows('bi', 'rptOther', 'a=O1', []);
  assert.equal(bi.created, true);
  assert.equal(boss.created, true);
  assert.equal(other.created, true);
  assert.equal(listArchiveBatches().length, 3);
  assert.equal(listArchiveBatches('boss').length, 1);
  assert.deepEqual(getArchiveRows(bi.id)!.rows, []);
  const limited = getArchiveRows(
    archiveSourceRows(
      'bi',
      'many',
      'a=O1',
      Array.from({ length: 8 }, (_, i) => ({ i })),
    ).id,
    3,
  )!;
  assert.equal(limited.rows.length, 3);
  assert.equal(limited.total, 8);
  assert.equal(limited.truncated, true);
});
