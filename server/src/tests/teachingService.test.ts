import './setup.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getTeachingServiceBoard } from '../operations/teachingService.js';

const OWNER = 731;
const batchIds: number[] = [];

initRenewalDb();

function addBatch(
  model: string,
  start: string,
  end: string,
  rows: Array<Record<string, unknown>>,
  createdAt = '2026-12-10 10:00:00',
): number {
  const info = renewalDb
    .prepare(
      'INSERT INTO teaching_fetch_batch (owner_id, model_type, dept, start_date, end_date, rows, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(OWNER, model, 'all', start, end, rows.length, createdAt);
  const id = Number(info.lastInsertRowid);
  batchIds.push(id);
  const insert = renewalDb.prepare('INSERT INTO teaching_fetch_row (batch_id, row_index, payload) VALUES (?, ?, ?)');
  rows.forEach((row, index) => insert.run(id, index, JSON.stringify(row)));
  return id;
}

before(() => {
  // 旧批次：同月但更早，必须被最新一批覆盖，不能把 999 算进来
  addBatch(
    'feedback',
    '2026-12-01',
    '2026-12-31',
    [
      {
        科组: '数学组',
        teacherName: '旧老师',
        studentName: '旧学生',
        courseDate: '2026-12-01',
        mustUploadNum: 999,
        uploadNum: 0,
      },
    ],
    '2026-12-05 09:00:00',
  );
  addBatch(
    'feedback',
    '2026-12-01',
    '2026-12-31',
    [
      {
        科组: '数学组',
        teacherName: '许迪麟',
        studentName: '张三',
        subjectName: '数学',
        courseDate: '2026-12-03',
        stateName: '已上课',
        mustUploadNum: 2,
        uploadNum: 0,
      },
      {
        科组: '数学组',
        teacherName: '许迪麟',
        studentName: '李四',
        subjectName: '数学',
        courseDate: '2026-12-04',
        stateName: '已上课',
        mustUploadNum: 2,
        uploadNum: 2,
      },
      {
        科组: '文科组',
        teacherName: '郑裕玲',
        studentName: '王五',
        subjectName: '英语',
        courseDate: '2026-12-05',
        stateName: '已上课',
        mustUploadNum: 1,
        uploadNum: 0,
      },
      {
        科组: '未分组',
        teacherName: '无',
        studentName: '赵六',
        subjectName: '物理',
        courseDate: '2026-12-06',
        stateName: '已上课',
        mustUploadNum: 1,
        uploadNum: 1,
      },
    ],
    '2026-12-11 09:00:00',
  );
  addBatch(
    'prepare',
    '2026-12-01',
    '2026-12-31',
    [
      {
        科组: '数学组',
        teacherName: '许迪麟',
        studentName: '张三',
        courseDate: '2026-12-03',
        mustUploadNum: 3,
        uploadNum: 1,
      },
      {
        科组: '文科组',
        teacherName: '郑裕玲',
        studentName: '王五',
        courseDate: '2026-12-05',
        mustUploadNum: 2,
        uploadNum: 2,
      },
    ],
    '2026-12-11 09:05:00',
  );
  // 11 月批次：查 12 月时不能混进来
  addBatch(
    'feedback',
    '2026-11-01',
    '2026-11-30',
    [
      {
        科组: '数学组',
        teacherName: '十一月',
        studentName: '十一月',
        courseDate: '2026-11-10',
        mustUploadNum: 50,
        uploadNum: 0,
      },
    ],
    '2026-12-01 09:00:00',
  );
  // 真实接口形状：个辅方案用 mustUploadNum/uploadNum；没有科组名，只有 departmentId + subjectName。
  addBatch(
    'tutorplan',
    '2026-09-01',
    '2026-09-30',
    [
      {
        departmentId: 102,
        subjectName: '英语',
        teacherName: '李老师',
        teacherExtId: 'T102',
        studentName: '个辅学生',
        studentExtId: 'PLAN-STU-1',
        deadline: '2026-09-30',
        courseId: 'PLAN-9',
        mustUploadNum: 2,
        uploadNum: 1,
        notUploadNum: 1,
      },
    ],
    '2026-10-01 09:00:00',
  );
  addBatch(
    'evaluate_analysis',
    '2026-09-01',
    '2026-09-30',
    [
      {
        departmentId: 103,
        subjectName: '化学',
        teacherName: '王老师',
        teacherExtId: 'T103',
        studentName: '评估学生',
        studentExtId: 'EVAL-STU-1',
        examTypeName: '期中考试',
        termType: '秋季',
        mustUploadNum: 3,
        uploadNum: 0,
        notUploadNum: 3,
      },
    ],
    '2026-10-01 09:05:00',
  );
  addBatch(
    'prepare',
    '2026-09-01',
    '2026-09-30',
    [
      {
        subjectName: '数学',
        teacherName: '陈老师',
        studentName: '备课学生一',
        prepareStateName: '线上按时备课',
        courseDate: '2026-09-10 (星期四)',
      },
      {
        subjectName: '数学',
        teacherName: '陈老师',
        studentName: '备课学生二',
        prepareStateName: '待备课',
        courseDate: '2026-09-11 (星期五)',
      },
    ],
    '2026-10-01 09:10:00',
  );
});

after(() => {
  for (const id of batchIds) {
    renewalDb.prepare('DELETE FROM teaching_fetch_row WHERE batch_id = ?').run(id);
    renewalDb.prepare('DELETE FROM teaching_fetch_batch WHERE id = ?').run(id);
  }
});

describe('3S 科组拆分与未完成清单', () => {
  test('按科组把四块摊开，同月只取最新一批', () => {
    const board = getTeachingServiceBoard('2026-12', OWNER);
    assert.equal(board.hasRows, true);
    assert.deepEqual(
      board.groups.map((group) => group.label),
      ['数学组', '文科组', '未分组'],
    );
    const math = board.groups.find((group) => group.label === '数学组')!;
    const feedback = math.blocks.find((block) => block.code === 'feedback')!;
    assert.deepEqual([feedback.must, feedback.done, feedback.rate], [4, 2, 50]);
    const prepare = math.blocks.find((block) => block.code === 'prepare')!;
    assert.deepEqual([prepare.must, prepare.done, prepare.rate], [3, 1, 33.33], '完成率保留两位，和公司 3S 系统一致');
    assert.equal(math.rows, 3, '旧批次的 999 不能算进来；反馈 2 行 + 备课 1 行');
  });

  test('未完成只算应完成减已完成大于 0 的明细，并带老师/学生/科组', () => {
    const board = getTeachingServiceBoard('2026-12', OWNER);
    assert.equal(board.unfinished.total, 3);
    const zhang = board.unfinished.items.find((item) => item.student === '张三' && item.model === 'feedback')!;
    assert.equal(zhang.missing, 2);
    assert.equal(zhang.group, '数学组');
    assert.equal(zhang.teacher, '许迪麟');
    assert.equal(zhang.date, '2026-12-03');
    const prepare = board.unfinished.items.find((item) => item.model === 'prepare' && item.student === '张三')!;
    assert.equal(prepare.missing, 2);
    assert.deepEqual(
      board.unfinished.byModel.map((item) => [item.code, item.count, item.missing]),
      [
        ['feedback', 2, 3],
        ['tutorplan', 0, 0],
        ['evaluate_analysis', 0, 0],
        ['prepare', 1, 2],
      ],
    );
    assert.deepEqual(board.byTeacher[0], { teacher: '许迪麟', missing: 4, count: 2 });
  });

  test('超过 200 条未完成也全量返回，供页面分页和导出当前筛选', () => {
    addBatch(
      'feedback',
      '2026-10-01',
      '2026-10-31',
      Array.from({ length: 205 }, (_, i) => ({
        科组: i % 2 === 0 ? '数学组' : '文科组',
        teacherName: '老师' + (i % 3),
        studentName: '学生' + i,
        courseDate: '2026-10-15',
        mustUploadNum: 1,
        uploadNum: 0,
      })),
    );
    const board = getTeachingServiceBoard('2026-10', OWNER);
    assert.equal(board.unfinished.total, 205);
    assert.equal(board.unfinished.items.length, 205);
    assert.equal(board.unfinished.truncated, false);
    assert.equal(board.unfinished.byModel[0].count, 205);
  });

  test('真实个辅字段 mustUploadNum/uploadNum 生效；无科组名时按科目归组；未完成行保留原始字段与编号', () => {
    const board = getTeachingServiceBoard('2026-09', OWNER);
    assert.deepEqual(board.groups.map((group) => group.label).sort(), ['数学组', '文科组', '理综组'].sort());
    const tutor = board.blocks.find((block) => block.code === 'tutorplan')!;
    assert.deepEqual([tutor.must, tutor.done, tutor.missing], [2, 1, 1], '不能再用不存在的 planNum/finishNum 归零');
    const evaluate = board.blocks.find((block) => block.code === 'evaluate_analysis')!;
    assert.deepEqual([evaluate.must, evaluate.done, evaluate.missing], [3, 0, 3]);
    assert.equal(board.unfinished.total, 3);
    const prepare = board.blocks.find((block) => block.code === 'prepare')!;
    assert.deepEqual(
      [prepare.must, prepare.done, prepare.missing],
      [2, 1, 1],
      '真实备课行没有 mustUploadNum，按状态判完成',
    );
    const item = board.unfinished.items.find((row) => row.student === '个辅学生')!;
    assert.equal(item.group, '文科组');
    assert.equal(item.missing, 1);
    assert.equal(item.raw.studentExtId, 'PLAN-STU-1');
    assert.equal(item.raw.deadline, '2026-09-30');
    assert.equal(item.raw.courseId, 'PLAN-9');
    assert.equal(board.unfinished.items.find((row) => row.model === 'evaluate_analysis')!.raw.examTypeName, '期中考试');
    const mathBlock = getTeachingServiceBoard('2026-12', OWNER)
      .groups.find((group) => group.label === '数学组')!
      .blocks.find((block) => block.code === 'feedback')!;
    assert.equal(mathBlock.missing, 2);
    assert.equal(mathBlock.must, 4, '真实反馈行缺 mustUploadNum 时一行算一个应完成');
  });

  test('没有明细行的月份标记 hasRows=false，不拿空数组冒充「没有未完成」', () => {
    const board = getTeachingServiceBoard('2025-01', OWNER);
    assert.equal(board.hasRows, false);
    assert.deepEqual(board.groups, []);
    assert.equal(board.unfinished.total, 0);
    assert.match(board.note, /没有明细行/);
  });
});
