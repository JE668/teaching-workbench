import './setup.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import express from 'express';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getMonthlyBoard } from '../operations/monthly.js';
import operationsRoutes from '../operations/routes.js';
import type { AuthenticatedRequest } from '../types/index.js';

const OWNER = 7788;
const month = '2026-12';
const batchIds: number[] = [];
let server: Server;
let baseUrl = '';
const realFetch = globalThis.fetch;

function addBatch(model: string, rows: Array<Record<string, unknown>>): number {
  const info = renewalDb
    .prepare(
      'INSERT INTO teaching_fetch_batch (owner_id, model_type, dept, start_date, end_date, rows, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(OWNER, model, 'all', month + '-01', month + '-31', rows.length, '2026-12-19 10:00:00');
  const id = Number(info.lastInsertRowid);
  batchIds.push(id);
  const insert = renewalDb.prepare('INSERT INTO teaching_fetch_row (batch_id, row_index, payload) VALUES (?, ?, ?)');
  rows.forEach((row, index) => insert.run(id, index, JSON.stringify(row)));
  return id;
}

before(async () => {
  initRenewalDb();
  const fact = renewalDb.prepare(
    'INSERT INTO renewal_metric_fact (owner_id, report_code, stat_month, metric_key, unit, value, dim_type, dim_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  fact.run(OWNER, 'rptXhPersonSubjectGroupStudentAvgWeek', month, 'student_avg_count', 'ratio', 2.37, 'total', '');
  fact.run(OWNER, 'rptXhPersonSubjectGroupSubjectAvgWeek', month, 'subject_avg_count', 'ratio', 1.69, 'total', '');
  for (const [code, key, group, value] of [
    ['rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count', '数学组', 1.7],
    ['rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count', '文科组', 1.91],
    ['rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count', '理综组', 1.92],
    ['rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count', '数学组', 1.7],
    ['rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count', '文科组', 1.79],
    ['rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count', '理综组', 1.74],
  ] as const)
    fact.run(OWNER, code, month, key, 'ratio', value, 'subjectGroup', group);
  fact.run(OWNER, 'teaching.feedback', month, 'uploadRate', 'pct', 66.7, 'total', '');
  fact.run(OWNER, 'teaching.feedback', month, 'uploadNum', 'count', 2, 'total', '');
  fact.run(OWNER, 'teaching.feedback', month, 'mustUploadNum', 'count', 3, 'total', '');
  fact.run(OWNER, 'teaching.feedback', month, 'rows', 'count', 3, 'total', '');
  fact.run(OWNER, 'teaching.tutorplan', month, 'tutorRate', 'pct', 50, 'total', '');
  fact.run(OWNER, 'teaching.tutorplan', month, 'uploadNum', 'count', 1, 'total', '');
  fact.run(OWNER, 'teaching.tutorplan', month, 'mustUploadNum', 'count', 2, 'total', '');
  fact.run(OWNER, 'teaching.tutorplan', month, 'rows', 'count', 1, 'total', '');
  addBatch('feedback', [
    {
      courseDate: '2026-12-03',
      teacherName: '张老师',
      studentName: '甲',
      subjectName: '数学',
      uploadNum: 1,
      stateName: '已上传',
    },
    {
      courseDate: '2026-12-04',
      teacherName: '张老师',
      studentName: '乙',
      subjectName: '数学',
      uploadNum: 0,
      stateName: '未上传',
    },
    {
      courseDate: '2026-12-05',
      teacherName: '李老师',
      studentName: '丙',
      subjectName: '英语',
      uploadNum: 1,
      stateName: '已上传',
    },
  ]);
  addBatch('tutorplan', [
    {
      courseDate: '2026-12-06',
      teacherName: '王老师',
      studentName: '甲',
      subjectName: '数学',
      mustUploadNum: 2,
      uploadNum: 1,
    },
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as AuthenticatedRequest).userId = OWNER;
    next();
  });
  app.use('/api/operations', operationsRoutes);
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});

after(async () => {
  server.close();
  await once(server, 'close');
  for (const id of batchIds) {
    renewalDb.prepare('DELETE FROM teaching_fetch_row WHERE batch_id = ?').run(id);
    renewalDb.prepare('DELETE FROM teaching_fetch_batch WHERE id = ?').run(id);
  }
  renewalDb
    .prepare(
      "DELETE FROM renewal_metric_fact WHERE stat_month = ? AND (report_code LIKE 'teaching.%' OR report_code LIKE 'rptXhPersonSubjectGroup%AvgWeek')",
    )
    .run(month);
});

describe('经营总览：3S 拆四行与指标下钻', () => {
  test('周均科组读取各自真实事实，不用中心值复制；校区仍读全中心 2.37 / 1.69', () => {
    const board = getMonthlyBoard(null, OWNER);
    const expected = { studentAvg: [1.7, 1.91, 1.92], subjectAvg: [1.7, 1.79, 1.74] } as const;
    for (const key of ['studentAvg', 'subjectAvg'] as const) {
      const row = board.rows.find((item) => item.key === key)!;
      const values: Array<number | null> = [];
      (['数学组', '文科组', '理综组'] as const).forEach((group, index) => {
        const cell = row.cells[group];
        assert.equal(cell.stale, false, key + ' ' + group);
        assert.equal(cell.na, undefined, key + ' ' + group);
        assert.equal(cell.value, expected[key][index], key + ' ' + group);
        assert.match(cell.detail!, /BI 原表/);
        values.push(cell.value);
      });
      assert.ok(!values.includes(row.cells['校区'].value), '中心值不与任何具体科组混用');
      assert.equal(row.cells['校区'].na, undefined);
      assert.equal(row.cells['校区'].stale, false);
    }
    assert.equal(board.rows.find((item) => item.key === 'studentAvg')!.cells['校区'].value, 2.37);
    assert.equal(board.rows.find((item) => item.key === 'subjectAvg')!.cells['校区'].value, 1.69);
  });

  test('3S 每个模型单独一行，每科组读取原始明细的真实完成率，无应完成项标不适用', () => {
    const board = getMonthlyBoard(null, OWNER);
    const feedback = board.rows.find((item) => item.key === 'service3s:feedback')!;
    assert.equal(feedback.label, '3S · 课堂反馈');
    assert.equal(feedback.cells['数学组'].value, 50);
    assert.match(feedback.cells['数学组'].detail!, /已完成 1 \/ 应完成 2/);
    assert.equal(feedback.cells['文科组'].value, 100);
    assert.equal(feedback.cells['理综组'].na, true);
    assert.equal(feedback.cells['理综组'].stale, false);
    assert.equal(feedback.cells['校区'].value, 66.7);
    assert.match(feedback.cells['校区'].detail!, /已完成 2 \/ 3 · 3 行/);

    const tutor = board.rows.find((item) => item.key === 'service3s:tutorplan')!;
    assert.equal(tutor.cells['数学组'].value, 50);
    assert.equal(tutor.cells['文科组'].na, true, '文科组有教学行，但没有个辅方案应完成项');
    assert.match(tutor.cells['文科组'].detail!, /本月无个辅方案应完成项/);
    assert.equal(tutor.cells['校区'].value, 50);

    const evaluate = board.rows.find((item) => item.key === 'service3s:evaluate_analysis')!;
    assert.equal(evaluate.cells['数学组'].na, true);
    assert.equal(evaluate.cells['校区'].stale, true, '没有月汇总事实的校区格仍诚实标待同步');
  });

  test('3S 下钻返回选中模型、科组的全部原始记录（包括已完成项），分子分母可逐条核对', async () => {
    const res = await realFetch(
      baseUrl +
        '/api/operations/monthly/detail?month=' +
        month +
        '&row=service3s:feedback&column=' +
        encodeURIComponent('数学组'),
    );
    const text = await res.text();
    assert.equal(res.status, 200, text);
    const { detail } = JSON.parse(text) as {
      detail: {
        available: boolean;
        title: string;
        headers: string[];
        rows: Array<Array<string | number>>;
        note: string;
      };
    };
    assert.equal(detail.available, true);
    assert.match(detail.title, /3S · 课堂反馈 · 数学组 · 原始明细/);
    assert.equal(detail.headers.length, 10);
    assert.match(detail.note, /批 #/);
    assert.equal(detail.rows.length, 2);
    assert.deepEqual(detail.rows[0].slice(0, 5), ['2026-12-03', '张老师', '甲', '数学', '数学组']);
    assert.equal(detail.rows[0][9], '已完成');
    assert.deepEqual(detail.rows[1].slice(5, 8), [1, 0, 1]);
    assert.equal(detail.rows[1][9], '未完成');

    const all = await realFetch(
      baseUrl +
        '/api/operations/monthly/detail?month=' +
        month +
        '&row=service3s:feedback&column=' +
        encodeURIComponent('校区'),
    );
    const { detail: campus } = (await all.json()) as { detail: typeof detail };
    assert.equal(campus.rows.length, 3);
    assert.equal(
      campus.rows.some((row) => row[2] === '丙' && row[9] === '已完成'),
      true,
    );
  });

  test('BI 仅汇总指标返回该格事实并说明粒度，不伪装成逐条记录；非法参数明确报错', async () => {
    const res = await realFetch(
      baseUrl +
        '/api/operations/monthly/detail?month=' +
        month +
        '&row=studentAvg&column=' +
        encodeURIComponent('校区'),
    );
    assert.equal(res.status, 200);
    const { detail } = (await res.json()) as {
      detail: { rows: Array<Array<string | number>>; note: string; headers: string[] };
    };
    assert.equal(detail.rows.length, 1);
    assert.equal(detail.rows[0][1], 'student_avg_count');
    assert.equal(detail.rows[0][2], 2.37);
    assert.match(detail.note, /只提供汇总粒度/);
    assert.match(detail.note, /没有学生\/教师逐条/);
    const bad = await realFetch(
      baseUrl + '/api/operations/monthly/detail?month=2026-12&row=unknown&column=' + encodeURIComponent('校区'),
    );
    assert.equal(bad.status, 404);
    const invalid = await realFetch(
      baseUrl + '/api/operations/monthly/detail?month=2026-12&row=studentAvg&column=火星组',
    );
    assert.equal(invalid.status, 400);
  });
});
