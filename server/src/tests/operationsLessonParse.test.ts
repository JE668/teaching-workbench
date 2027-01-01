import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseLessonSessions } from '../renewal/parser.js';

/**
 * 预排课程逐节解析：课程 ID、日期、产品类型三列必须原样落库，
 * 否则「本月辅导科次」「1对1/1对多拆分」「断档预警」全都失去依据。
 */

async function workbookWith(rows: Array<Array<string | number | Date | null>>): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('预排课程');
  ws.addRow([
    '课程ID',
    '上课日期',
    '上课时间',
    '学管姓名',
    '老师姓名',
    '老师工号',
    '学生姓名',
    '学生编号',
    '年级',
    '科组',
    '科目',
    '预排小时',
    '实际小时',
    '课程状态',
    '学生扣费状态',
    '学生考勤状态',
    '产品名称',
    '产品类型',
    '扣费时间',
  ]);
  for (const row of rows) ws.addRow(row);
  return wb;
}

test('逐节课次：课程 ID / 日期 / 产品类型 都落到行上', async () => {
  const wb = await workbookWith([
    [
      'C1',
      new Date(Date.UTC(2026, 10, 3)),
      '18:00-20:00',
      '学管乙',
      '钱老师',
      'X79916',
      '学生甲',
      'STU001',
      '初二',
      '数学组',
      '数学',
      2,
      2,
      '已结算',
      '已扣',
      '准时上课',
      '一对一',
      '1对1',
      null,
    ],
    [
      'C2',
      new Date(Date.UTC(2026, 10, 4)),
      '18:00-19:30',
      '沈老师',
      '周老师',
      'X129208',
      '学生乙',
      'STU002',
      '高一',
      '英语组',
      '英语',
      1.5,
      1.5,
      '已结算',
      '已扣',
      '准时上课',
      '一对多',
      '1对多',
      null,
    ],
  ]);
  const rows = parseLessonSessions(wb);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].courseId, 'C1');
  assert.equal(rows[0].lessonDate, '2026-11-03');
  assert.equal(rows[0].lessonMonth, '2026-11', '没有扣费时间时退回上课日期归月');
  assert.equal(rows[0].productType, '1对1');
  assert.equal(rows[0].studentId, 'STU001');
  assert.equal(rows[0].teacher, '钱老师');
  assert.equal(rows[0].scheduledHours, 2);
  assert.equal(rows[0].actualHours, 2);
  assert.equal(rows[1].productType, '1对多');
  assert.equal(rows[1].actualHours, 1.5);
});

test('扣费时间跨月时按扣费时间归月，上课日期仍保留原值', async () => {
  const wb = await workbookWith([
    [
      'C3',
      '2026-11-30',
      '18:00-20:00',
      '学管乙',
      '钱老师',
      null,
      '学生丙',
      'STU003',
      '初二',
      '数学组',
      '数学',
      2,
      2,
      '已结算',
      '已扣',
      '准时上课',
      '一对一',
      '1对1',
      '2026/12/01',
    ],
  ]);
  const rows = parseLessonSessions(wb);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lessonDate, '2026-11-30');
  assert.equal(rows[0].lessonMonth, '2026-12');
});

test('整行空白占位不计成一节课', async () => {
  const wb = await workbookWith([
    [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, '  ', null, null, null, null, null, null, null, null, null, null, null, null],
    [
      'C4',
      '2026-11-05',
      null,
      '学管乙',
      '钱老师',
      null,
      '学生丁',
      'STU004',
      '初三',
      '数学组',
      '数学',
      2,
      2,
      '已结算',
      null,
      null,
      null,
      '一对一',
      null,
    ],
  ]);
  const rows = parseLessonSessions(wb);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].studentName, '学生丁');
});

test('没有预排课程表时返回空数组，不炸整个导入', async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('续生率-学生明细(实时)').addRow(['月份']);
  assert.deepEqual(parseLessonSessions(wb), []);
});
