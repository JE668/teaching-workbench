import './setup.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import renewalRoutes from '../renewal/renewalRoutes.js';
import { getRenewalRecon, setReconGapNote } from '../renewal/analytics.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * 对账差额逐条核销：每条差额有稳定 key，可以标为「已解释」/ 改回「待确认」并附备注。
 * 锁住四件事：默认全部待确认；核销只推进度、不改 pending/业绩口径；无效 key 被拒；记录随批次级联删除。
 */
const USER_A = 42;
const USER_B = 43;

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as AuthenticatedRequest).userId = Number(req.header('x-test-user-id') ?? USER_A);
  next();
});
app.use('/api/renewal', renewalRoutes);

let server: Server;
let baseUrl: string;
initRenewalDb();

before(async () => {
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(() => {
  renewalDb.exec(`
    DELETE FROM renewal_recon_note;
    DELETE FROM renewal_actual_perf;
    DELETE FROM renewal_plan_allocation;
    DELETE FROM renewal_report;
  `);
});

async function request(
  method: string,
  path: string,
  body?: unknown,
  userId = USER_A,
): Promise<{ status: number; body: any }> {
  const response = await fetch(baseUrl + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-test-user-id': String(userId) },
    body: body === undefined ? null : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function seedReport(uploadedBy = USER_A): number {
  const result = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('recon-notes.xlsx', 'recon-notes:' + Math.random(), '2026-12', uploadedBy);
  return Number(result.lastInsertRowid);
}

function insertPlan(reportId: number, studentName: string, amount: number): void {
  renewalDb
    .prepare('INSERT INTO renewal_plan_allocation (report_id, student_name, manager, amount) VALUES (?, ?, ?, ?)')
    .run(reportId, studentName, '王学管', amount);
}

function insertPerf(reportId: number, student: string, productType: string, amount: number): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_actual_perf (report_id, person, product_type, student, renew_amount, total_amount)
    VALUES (?, '王学管', ?, ?, ?, ?)
  `,
    )
    .run(reportId, productType, student, amount, amount);
}

/**
 * 王五：计划 1000（两行 600 + 400），实签小班 1500 → 超出 1500，归到计划外产品；
 * 李四：没有计划，实签一对一 800 → 整笔超出；
 * 陈七：没有计划，两笔同产品同金额 300 → key 需用 #2 区分。
 */
function seedGaps(): { reportId: number; extraKey: string; unplannedKey: string; dupKey: string } {
  const reportId = seedReport();
  insertPlan(reportId, '王五', 600);
  insertPlan(reportId, '王五', 400);
  insertPerf(reportId, '王五', '小班', 1500);
  insertPerf(reportId, '李四', '一对一', 800);
  insertPerf(reportId, '陈七', '一对一', 300);
  insertPerf(reportId, '陈七', '一对一', 300);
  return {
    reportId,
    extraKey: 'extra_product|王五|小班|1500.00',
    unplannedKey: 'unplanned_student|李四|一对一|800.00',
    dupKey: 'unplanned_student|陈七|一对一|300.00#2',
  };
}

test('差额行默认全部待确认，key 稳定且重复行追加 #2', () => {
  const { reportId, extraKey, unplannedKey, dupKey } = seedGaps();
  const recon = getRenewalRecon(reportId);
  assert.equal(recon.gapBreakdown.length, 4);
  assert.deepEqual(
    recon.gapBreakdown.map((l) => l.key),
    [extraKey, unplannedKey, 'unplanned_student|陈七|一对一|300.00', dupKey],
  );
  assert.deepEqual(
    recon.gapBreakdown.map((l) => l.amount),
    [1500, 800, 300, 300],
  );
  assert.equal(
    recon.gapBreakdown.every((l) => l.noteStatus === 'open' && l.note === ''),
    true,
  );
  assert.equal(recon.pendingFromPerf, 2900);
  assert.equal(recon.pending, 2900);
  assert.equal(recon.gapExplainedAmount, 0);
  assert.equal(recon.gapOpenAmount, 2900);
  assert.equal(recon.gapExplainedCount, 0);
});

test('标为已解释只推进核销进度，pending 与业绩口径不变；可改回待确认', () => {
  const { reportId, extraKey } = seedGaps();
  const explained = setReconGapNote(reportId, extraKey, 'explained', '  家长确认小班另签  ', 7);
  const line = explained.gapBreakdown.find((l) => l.key === extraKey);
  assert.equal(line?.noteStatus, 'explained');
  assert.equal(line?.note, '家长确认小班另签');
  assert.equal(explained.pending, 2900);
  assert.equal(explained.pendingFromPerf, 2900);
  assert.equal(explained.perfTotal, 2900);
  assert.equal(explained.gapExplainedAmount, 1500);
  assert.equal(explained.gapOpenAmount, 1400);
  assert.equal(explained.gapExplainedCount, 1);
  assert.equal(explained.gapBreakdown.filter((l) => l.noteStatus === 'open').length, 3);

  // 重新读库仍在，updated_by 落库
  const persisted = getRenewalRecon(reportId);
  assert.equal(persisted.gapBreakdown.find((l) => l.key === extraKey)?.noteStatus, 'explained');
  const noteRow = renewalDb
    .prepare('SELECT status, note, updated_by FROM renewal_recon_note WHERE report_id = ? AND gap_key = ?')
    .get(reportId, extraKey) as any;
  assert.deepEqual({ ...noteRow }, { status: 'explained', note: '家长确认小班另签', updated_by: 7 });

  const reopened = setReconGapNote(reportId, extraKey, 'open', '', 7);
  assert.equal(reopened.gapBreakdown.find((l) => l.key === extraKey)?.noteStatus, 'open');
  assert.equal(reopened.gapBreakdown.find((l) => l.key === extraKey)?.note, '');
  assert.equal(reopened.gapExplainedAmount, 0);
  assert.equal(reopened.gapOpenAmount, 2900);
  assert.equal(reopened.gapExplainedCount, 0);
  assert.equal(reopened.pending, 2900);
});

test('无效 key / 空 key 被拒，不落库也不改口径', () => {
  const { reportId } = seedGaps();
  assert.throws(() => setReconGapNote(reportId, 'no-such|key|一对一|1.00', 'explained', '', 1), /差额行不存在/);
  assert.throws(() => setReconGapNote(reportId, '   ', 'explained', '', 1), /缺少差额行标识/);
  const count = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_recon_note WHERE report_id = ?')
    .get(reportId) as any;
  assert.equal(count.n, 0);
  const recon = getRenewalRecon(reportId);
  assert.equal(recon.gapExplainedAmount, 0);
  assert.equal(recon.pending, 2900);
});

test('PUT /analytics/recon/gap-note 保存并返回整份对账；非法入参返回 400', async () => {
  const { reportId, unplannedKey, dupKey } = seedGaps();
  const saved = await request('PUT', '/api/renewal/analytics/recon/gap-note', {
    reportId,
    key: unplannedKey,
    status: 'explained',
    note: '预存转出，已对流水',
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.recon.gapBreakdown.find((l: any) => l.key === unplannedKey).noteStatus, 'explained');
  assert.equal(saved.body.recon.gapExplainedAmount, 800);
  assert.equal(saved.body.recon.gapOpenAmount, 2100);
  assert.equal(saved.body.recon.pendingFromPerf, 2900);

  // 重复行：只核销第二笔，第一笔仍待确认
  const dup = await request('PUT', '/api/renewal/analytics/recon/gap-note', {
    reportId,
    key: dupKey,
    status: 'explained',
  });
  assert.equal(dup.status, 200);
  assert.equal(dup.body.recon.gapExplainedAmount, 1100);
  assert.equal(dup.body.recon.gapExplainedCount, 2);
  assert.equal(dup.body.recon.gapBreakdown.find((l: any) => l.key === dupKey.replace('#2', '')).noteStatus, 'open');

  const read = await request('GET', `/api/renewal/analytics/recon?reportId=${reportId}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.recon.gapExplainedAmount, 1100);
  assert.equal(read.body.recon.gapBreakdown.find((l: any) => l.key === unplannedKey).note, '预存转出，已对流水');

  const badStatus = await request('PUT', '/api/renewal/analytics/recon/gap-note', {
    reportId,
    key: unplannedKey,
    status: 'done',
  });
  assert.equal(badStatus.status, 400);
  assert.match(String(badStatus.body.error), /无效的核销状态/);
  const missingKey = await request('PUT', '/api/renewal/analytics/recon/gap-note', { reportId, status: 'explained' });
  assert.equal(missingKey.status, 400);
  assert.match(String(missingKey.body.error), /缺少差额行标识/);
  const staleKey = await request('PUT', '/api/renewal/analytics/recon/gap-note', {
    reportId,
    key: 'stale',
    status: 'explained',
  });
  assert.equal(staleKey.status, 400);
  assert.match(String(staleKey.body.error), /差额行不存在/);
});

test('别人的批次与删除后的批次不会泄漏或残留核销记录', async () => {
  const { reportId, extraKey } = seedGaps();
  setReconGapNote(reportId, extraKey, 'explained', '确认', USER_A);
  const foreign = await request(
    'PUT',
    '/api/renewal/analytics/recon/gap-note',
    {
      reportId,
      key: extraKey,
      status: 'explained',
      note: '越权',
    },
    USER_B,
  );
  assert.equal(foreign.status, 404);
  assert.equal(getRenewalRecon(reportId).gapBreakdown.find((l) => l.key === extraKey)?.note, '确认');

  // 同月批次换新：核销记录按 report 隔离，新批次默认待确认
  const nextReport = seedReport();
  insertPlan(nextReport, '王五', 1000);
  insertPerf(nextReport, '王五', '小班', 1500);
  const nextRecon = getRenewalRecon(nextReport);
  assert.equal(nextRecon.gapBreakdown[0].noteStatus, 'open');
  assert.equal(nextRecon.gapExplainedAmount, 0);
  assert.equal(nextRecon.pendingFromPerf, 1500);

  renewalDb.prepare('DELETE FROM renewal_report WHERE id = ?').run(reportId);
  const left = renewalDb
    .prepare('SELECT COUNT(*) AS n FROM renewal_recon_note WHERE report_id = ?')
    .get(reportId) as any;
  assert.equal(left.n, 0);
});
