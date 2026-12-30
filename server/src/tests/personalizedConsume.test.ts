import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { readPersonalizedConsume } from '../operations/personalizedConsume.js';
import { consumptionSeries } from '../operations/monthly.js';

initRenewalDb();

test('个性化课消只取每月最新完整快照，排除班课等其他产品，旧快照不重复累加', () => {
  const owner = 990001;
  const ids: number[] = [];
  const report = (month: string, status: string, uploadedBy = owner) => {
    const info = renewalDb
      .prepare('INSERT INTO renewal_report (file_name, stat_month, status, uploaded_by) VALUES (?, ?, ?, ?)')
      .run('personalized-test', month, status, uploadedBy);
    ids.push(Number(info.lastInsertRowid));
    return Number(info.lastInsertRowid);
  };
  const insert = renewalDb.prepare(
    'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, subject, teacher, product_type, consume_hours, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  try {
    const old = report('2026-11', 'committed');
    insert.run(old, '2026-11', 'S1', '数学', '旧老师', '1对1', 99, '2026-11-01T00:00:00.000Z');
    const latest = report('2026-11', 'committed_with_warnings');
    insert.run(latest, '2026-11', 'S1', '数学', '张老师', '1对1', 8, '2026-12-01T00:00:00.000Z');
    insert.run(latest, '2026-11', 'S2', '英语', '张老师', '1对多', 3, '2026-12-01T00:00:00.000Z');
    insert.run(latest, '2026-11', 'S3', '体育', '张老师', '其他', 11, '2026-12-01T00:00:00.000Z');
    insert.run(latest, '2026-11', 'S3', '班课', '张老师', '班课', 12, '2026-12-01T00:00:00.000Z');
    insert.run(latest, '2026-11', 'S3', '数学', '张老师', '1对1', 0, '2026-12-01T00:00:00.000Z');
    insert.run(latest, '2026-11', 'S4', '化学', ' ', '一对一', 2, '2026-12-01T00:00:00.000Z');
    const oct = report('2026-10', 'committed');
    insert.run(oct, '2026-10', 'S1', '物理', '李老师', '一对多', 4, '2026-11-01T00:00:00.000Z');
    const draft = report('2026-09', 'draft');
    insert.run(draft, '2026-09', 'S1', '物理', '李老师', '1对1', 50, '2026-09-01T00:00:00.000Z');
    const otherOwner = report('2026-08', 'committed', 990002);
    insert.run(otherOwner, '2026-08', 'S8', '数学', '别的账号', '1对1', 70, '2026-08-01T00:00:00.000Z');

    const mine = readPersonalizedConsume(owner);
    assert.deepEqual(
      mine.map((row) => [row.month, row.productType, row.hours]),
      [
        ['2026-11', '1对1', 8],
        ['2026-11', '1对多', 3],
        ['2026-11', '一对一', 2],
        ['2026-10', '一对多', 4],
      ],
    );
    assert.equal(mine[0].reportId, latest, '同月只选最新快照，旧快照的 99h 不重复累计');
    assert.ok(mine.every((row) => row.teacher !== '旧老师'));
    assert.equal(readPersonalizedConsume(990003).length, 0, '无个性化课消的账号返回空，不落回旧表');

    const series = consumptionSeries(owner);
    assert.deepEqual(series.months, ['2026-10', '2026-11'], '只统计当前账号的已入库快照；其他账号与草稿不纳入');
    assert.deepEqual(series.hours, [4, 13]);
    assert.deepEqual(series.subjects, [1, 3]);
    assert.deepEqual(series.students, [1, 3], '无教师姓名的一对一仍计消费，学生不按教师姓名归并');
    assert.deepEqual(consumptionSeries(990002).months, ['2026-08'], '八月其他账号的快照只属于对方');
  } finally {
    for (const id of ids) {
      renewalDb.prepare('DELETE FROM renewal_month_consume WHERE report_id = ?').run(id);
      renewalDb.prepare('DELETE FROM renewal_report WHERE id = ?').run(id);
    }
  }
});
