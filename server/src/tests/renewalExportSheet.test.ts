import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  findSheet,
  parseXukeDetail,
  parseStudentRenewalDetail,
  resolveSubjectColor,
  joinSubjectColors,
  readCell,
  FORMULA_NO_CACHE,
} from '../renewal/parser.js';

/**
 * 系统原始导出表的解析与「学生×科目」染色口径。
 *
 * 三张表是同一个系统导出的，学生ID 必然一致 —— 所以染色只按学生ID关联，
 * 不按姓名。紫是科目级事实（这一科续了），绿是学生级事实（这科没续但整单续了），
 * 紫优先于绿。
 */

function buildExportWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();

  // ===== 续科率(5分钟)-科次明细：26 列，本月是否续科在第 22 列 =====
  const wsX = wb.addWorksheet('续科率(5分钟)-科次明细');
  const xukeHeader = [
    '统计月份',
    '省区',
    '分公司',
    '学习中心',
    '分公司类别',
    '老师',
    '老师工号',
    '学生',
    '学生ID',
    '年级',
    '学管师',
    '学管师工号',
    '大科组',
    '科组',
    '科目',
    '月初科目剩余小时',
    '剩余小时分段',
    '上月末科目状态',
    '课消产品类别',
    '前1个月是否上课',
    '前2个月是否上课',
    '本月是否续科',
    '续费产品类别',
    '续费小时',
    '前2个月上课学习中心',
    '前6个月上课学习中心',
  ];
  xukeHeader.forEach((text, i) => {
    wsX.getCell(1, i + 1).value = text;
  });
  const xukeRows = [
    ['STU001', '张一', '数学', '是', 12],
    ['STU001', '张一', '英语', '否', 8],
    ['STU002', '李二', '数学', '否', 3],
    ['STU003', '王三', '语文', '否', 0],
  ];
  xukeRows.forEach((row, i) => {
    const r = 2 + i;
    wsX.getRow(r).getCell(6).value = '胡老师';
    wsX.getRow(r).getCell(7).value = 'X2846';
    wsX.getRow(r).getCell(8).value = row[1];
    wsX.getRow(r).getCell(9).value = row[0];
    wsX.getRow(r).getCell(10).value = '高三';
    wsX.getRow(r).getCell(11).value = '郑淼林';
    wsX.getRow(r).getCell(14).value = '理综组';
    wsX.getRow(r).getCell(15).value = row[2];
    wsX.getRow(r).getCell(16).value = row[4];
    wsX.getRow(r).getCell(22).value = row[3];
  });

  // ===== 续生率-学生明细(实时)：学生编号唯一，本月是否续费在第 19 列 =====
  const wsR = wb.addWorksheet('续生率-学生明细(实时)');
  const funnelHeader = [
    '月份',
    '省区',
    '分公司',
    '学习中心',
    '学管师',
    '工号',
    '人事主岗位',
    '学生编号',
    '学生',
    '年级',
    '首次报读个性化日期',
    '报读时长',
    '系数',
    '类型',
    '课消产品',
    '上1个月是否有课消',
    '上2个月是否有课消',
    '续生来源',
    '本月是否续费',
    '前2月上课学习中心',
    '续费时间',
    '续费产品',
  ];
  funnelHeader.forEach((text, i) => {
    wsR.getCell(1, i + 1).value = text;
  });
  const funnelRows = [
    ['STU001', '张一', '是'],
    ['STU002', '李二', '是'],
    ['STU003', '王三', '否'],
  ];
  funnelRows.forEach((row, i) => {
    const r = 2 + i;
    wsR.getRow(r).getCell(5).value = '郑淼林';
    wsR.getRow(r).getCell(8).value = row[0];
    wsR.getRow(r).getCell(9).value = row[1];
    wsR.getRow(r).getCell(10).value = '高三';
    wsR.getRow(r).getCell(19).value = row[2];
  });

  return wb;
}

test('导出表的 sheet 名带后缀，仍能被别名与表头指纹认出', () => {
  const wb = buildExportWorkbook();
  const xuke = findSheet(wb, ['续科率(5分钟)-科次明细'], ['老师', '学生', '科目', '本月是否续科']);
  assert.ok(xuke, '续科率导出表应按指纹命中');
  assert.equal(xuke?.name, '续科率(5分钟)-科次明细');

  const funnel = findSheet(wb, ['续生率-学生明细(实时)'], ['学生', '本月是否续费']);
  assert.ok(funnel, '续生率导出表应按指纹命中');

  const missing = findSheet(wb, ['不存在的表'], ['不存在的指纹']);
  assert.equal(missing, null, '认不出必须返回 null，交给质检报错，不静默交空表');
});

test('续科率导出逐科次解析，学生ID 每条都在', () => {
  const rows = parseXukeDetail(buildExportWorkbook());
  assert.equal(rows.length, 4);
  assert.deepEqual(
    rows.map((r) => r.studentId),
    ['STU001', 'STU001', 'STU002', 'STU003'],
  );
  assert.deepEqual(
    rows.map((r) => r.subject),
    ['数学', '英语', '数学', '语文'],
  );
  assert.equal(rows[0].subjectRenewed, 1, '数学这一科标了是');
  assert.equal(rows[1].subjectRenewed, 0, '英语这一科标了否');
  assert.equal(rows[0].manager, '郑淼林');
  assert.equal(rows[0].remainingHours, 12);
});

test('续生率导出按学生编号解析，本月是否续费留得住', () => {
  const rows = parseStudentRenewalDetail(buildExportWorkbook());
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => r.studentId),
    ['STU001', 'STU002', 'STU003'],
  );
  assert.deepEqual(
    rows.map((r) => r.renewed),
    [1, 1, 0],
  );
});

test('同一学生这科续那科没续：续的科紫、未续的科绿，不是整生一个色', () => {
  assert.equal(resolveSubjectColor(1, 1), 'purple');
  assert.equal(resolveSubjectColor(0, 1), 'green');
  assert.equal(resolveSubjectColor(1, 0), 'purple');
  assert.equal(resolveSubjectColor(0, 0), 'none');
  assert.equal(resolveSubjectColor(null, 1), 'none');
  assert.equal(resolveSubjectColor(0, null), 'none');
});

test('按学生ID联表：数学紫、英语绿、整体未续无色', () => {
  const wb = buildExportWorkbook();
  const joined = joinSubjectColors(parseXukeDetail(wb), parseStudentRenewalDetail(wb));
  assert.equal(joined.length, 4);
  assert.deepEqual(
    joined.map((j) => j.color),
    ['purple', 'green', 'green', 'none'],
  );
  assert.deepEqual(
    joined.map((j) => j.matchedStudent),
    [true, true, true, true],
  );
});

test('公式无缓存结果回哨兵值，不当空值', () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('t');
  // ExcelJS 的写回陷阱：setter 只认 formula/result 两个键，其余字段被丢弃，
  // result: undefined 等于「没写结果」，读回来就是 null —— 这条路练不出哨兵。
  // 真实文件里是 <f> 元素旁边没有 <v>，走的是 model 分支，所以直接构造 model。
  ws.getCell('A1').value = { formula: 'V2', result: undefined };
  assert.equal(readCell(ws, 1, 1), FORMULA_NO_CACHE, '公式在、缓存空 → 哨兵，不是 null');
  assert.equal(readCell(ws, 55, 1), null, '真空单元格仍返回 null');
});
