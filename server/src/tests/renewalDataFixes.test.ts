import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  extractReportMeta,
  parseDepositCoupon,
  parseFunnel,
  parseStudentRenewalDetail,
  parseXukeDetail,
} from '../renewal/parser.js';

/**
 * 数据正确性回归：这些用例锁的是「读哪一列 / 读哪一块 / 占位符怎么算」，
 * 每一条都对应过看板上出现过的错误数字。
 */

function setCells(ws: ExcelJS.Worksheet, row: number, cells: Record<number, string | number>): void {
  for (const [col, value] of Object.entries(cells)) {
    ws.getRow(row).getCell(Number(col)).value = value;
  }
}

test('统计月份取数据行，不取标题里的导出时间戳', () => {
  const wb = new ExcelJS.Workbook();
  const title = wb.addWorksheet('教师统计表(激励)');
  // 真实工作簿的标题是公式缓存：26-27年秋寒 / (26/11/27 10:00)
  // 旧实现只匹配这个串，把 11 月当成统计月份，整个看板错一个月。
  title.getCell('A1').value = '小榄龙山学习中心 26-27年秋寒续生统计\n(26/11/27 10:00)';

  const xuke = wb.addWorksheet('续科率(5分钟)-科次明细');
  setCells(xuke, 1, {
    1: '统计月份',
    4: '学习中心',
    6: '老师',
    8: '学生',
    9: '学生ID',
    15: '科目',
    22: '本月是否续科',
  });
  setCells(xuke, 2, { 1: '2026-12月', 4: '小榄龙山学习中心', 6: '丁玉敏', 8: '张三', 9: 'S1', 15: '数学', 22: '否' });

  assert.deepEqual(extractReportMeta(wb), { statMonth: '2026-12', centerName: '小榄龙山学习中心' });
});

test('续科率左右两块并存时，取已回填的那一块', () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('续科率');
  // 左块 A..AA，右块 AG..BI，两块表头同名，值是两期快照
  setCells(ws, 1, {
    6: '老师',
    8: '学生',
    9: '学生ID',
    15: '科目',
    22: '本月是否续科',
    27: '预存',
    33: '统计月份',
    38: '老师',
    40: '学生',
    41: '学生ID',
    47: '科目',
    54: '本月是否续科',
    59: '预存',
  });
  for (const row of [2, 3, 4]) {
    const idx = row - 1;
    setCells(ws, row, {
      6: '丁玉敏',
      8: '学生' + idx,
      9: 'S' + idx,
      15: '数学',
      22: '否',
      33: '2026-12月',
      38: '丁玉敏',
      40: '学生' + idx,
      41: 'S' + idx,
      47: '数学',
      54: '是',
    });
  }

  const rows = parseXukeDetail(wb);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => r.studentId),
    ['S1', 'S2', 'S3'],
  );
  assert.deepEqual(
    rows.map((r) => r.subjectRenewed),
    [1, 1, 1],
  );
});

test('续科率两块都回填时，按有效值多少选块（不是无脑取右）', () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('续科率');
  setCells(ws, 1, {
    6: '老师',
    8: '学生',
    9: '学生ID',
    15: '科目',
    22: '本月是否续科',
    27: '预存',
    38: '老师',
    40: '学生',
    41: '学生ID',
    47: '科目',
    54: '本月是否续科',
    59: '预存',
  });
  setCells(ws, 2, {
    6: '丁玉敏',
    8: '甲',
    9: 'S1',
    15: '数学',
    22: '是',
    38: '丁玉敏',
    40: '甲',
    41: 'S1',
    47: '数学',
    54: '否',
  });
  setCells(ws, 3, {
    6: '丁玉敏',
    8: '乙',
    9: 'S2',
    15: '数学',
    22: '是',
    38: '丁玉敏',
    40: '乙',
    41: 'S2',
    47: '数学',
    54: '否',
  });
  setCells(ws, 4, {
    6: '丁玉敏',
    8: '丙',
    9: 'S3',
    15: '数学',
    22: '是',
    38: '丁玉敏',
    40: '丙',
    41: 'S3',
    47: '数学',
    54: '否',
  });
  // 第 5 行左块填了、右块没填：左块有效值 5 个 > 右块 4 个，应该选左块
  setCells(ws, 5, { 6: '丁玉敏', 8: '丁', 9: 'S4', 15: '数学', 22: '否' });

  const rows = parseXukeDetail(wb);
  assert.deepEqual(
    rows.map((r) => r.subjectRenewed),
    [1, 1, 1, 0],
  );
});

test('定金券两段表头：表头前的空壳行不算券', () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('定金券');
  setCells(ws, 1, {
    1: '分公司',
    2: '学习中心',
    3: '建券员工',
    4: '金额',
    5: '客户手机号',
    6: '建券时间',
    7: '使用状态',
    8: '使用认款时间',
    9: '关联学生ID',
    10: '关联学生',
    11: '学生年级',
  });
  // 第一段表头下面这三行只有金额和状态，没有员工、没有时间：不是券
  setCells(ws, 2, { 4: 500, 7: '正常' });
  setCells(ws, 3, { 4: 500, 7: '正常' });
  setCells(ws, 4, { 4: 500, 7: '正常' });
  // 第二段表头（第 2 列叫「校区」）
  setCells(ws, 6, {
    1: '分公司',
    2: '校区',
    3: '建券员工',
    4: '金额',
    5: '客户手机号',
    6: '建券时间',
    7: '使用状态',
    8: '使用/退费时间',
    9: '关联学生ID',
    10: '关联学生',
    11: '学生年级',
  });
  setCells(ws, 7, {
    1: '中山分公司',
    2: '小榄龙山学习中心',
    3: '何欣渝',
    4: 500,
    5: '180****5671',
    6: '2026-11-22 17:46:17',
    7: '正常',
  });

  // 一行多学生：真实学生保留，'空' 与线索记录不能混进学生名
  setCells(ws, 8, { 1: '中山分公司', 2: '小榄龙山学习中心', 3: '郑淼林', 4: 500, 6: '2026-11-22 18:00:00', 7: '正常' });
  ws.getRow(8).getCell(9).value = 'STU250928000951,STU260613000314,空,空';
  ws.getRow(8).getCell(10).value = '唐思彤,唐梓淳,家长(线索),未知(线索)';
  ws.getRow(8).getCell(11).value = '高二,三年级,空,空';

  const rows = parseDepositCoupon(wb);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].employee, '何欣渝');
  assert.equal(rows[0].amount, 500);
  assert.equal(rows[0].createdAt, '2026-11-22 17:46:17');
  assert.equal(rows[1].studentId, 'STU250928000951,STU260613000314');
  assert.equal(rows[1].studentName, '唐思彤,唐梓淳');
  assert.equal(rows[1].grade, '高二,三年级');
});

test('续生率列按表头定位：多了「续生来源」也不串列，占位符按空处理', () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('续生率');
  setCells(ws, 1, {
    1: '月份',
    2: '省区',
    3: '分公司',
    4: '学习中心',
    5: '学管师',
    6: '工号',
    7: '人事主岗位',
    8: '学生编号',
    9: '学生',
    10: '年级',
    11: '首次报读个性化日期',
    12: '报读时长',
    13: '系数',
    14: '类型',
    15: '课消产品',
    16: '上1个月是否有课消',
    17: '上2个月是否有课消',
    18: '续生来源',
    19: '本月是否续费',
    20: '前2月上课学习中心',
    21: '续费时间',
    22: '续费产品',
    29: '续费小时(正价)',
  });
  setCells(ws, 2, {
    1: '2026-12月',
    5: '郑淼林',
    6: 'X49763',
    8: 'STU1',
    9: '张三',
    10: '初二',
    11: '2025-09-01',
    12: 400,
    13: 1,
    14: '个性化',
    15: '1对1',
    16: '是',
    17: '否',
    18: '续费',
    19: '是',
    21: '2026-12-01 21:35:35',
  });
  setCells(ws, 3, { 1: '2026-12月', 5: '未知', 6: '-', 8: 'STU2', 9: '李四', 10: '初一', 19: '否', 21: '-' });

  const rows = parseFunnel(wb);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].managerName, '郑淼林');
  assert.equal(rows[0].studentId, 'STU1');
  assert.equal(rows[0].grade, '初二');
  assert.equal(rows[0].renewed, 1);
  // '未知' / '-' 是没填，不是填了这么个值
  assert.equal(rows[1].managerName, null);

  // 导出明细里的「续费时间」同理：'-' 不能变成一次续费时间
  const detail = parseStudentRenewalDetail(wb);
  assert.equal(detail.length, 2);
  assert.equal(detail[0].renewTime, '2026-12-01 21:35:35');
  assert.equal(detail[1].renewTime, null);
  assert.equal(detail[1].manager, null);
});

test('续科率末尾的公式 0 残迹行不算学生，且科目与续科标记同块', () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('续科率');
  // 真实汇总工作簿：左块 A..AA、右块 AG..BI，两块表头同名、内容是两批学生
  setCells(ws, 1, {
    6: '老师',
    8: '学生',
    9: '学生ID',
    15: '科目',
    22: '本月是否续科',
    27: '预存',
    33: '统计月份',
    38: '老师',
    40: '学生',
    41: '学生ID',
    47: '科目',
    54: '本月是否续科',
    59: '预存',
  });
  // 一条真数据：左块写英语、右块写数学；选定右块后科目必须跟着续科标记一起取右块
  setCells(ws, 2, {
    6: '丁玉敏',
    8: '甲',
    9: 'S1',
    15: '英语',
    22: '否',
    33: '2026-12月',
    38: '丁玉敏',
    40: '甲',
    41: 'S1',
    47: '数学',
    54: '是',
  });
  // 第 3、4 行是公式整列下拉的残迹：整行都是 0（真实批次里曾入库 226 行「学生 0」）
  setCells(ws, 3, { 33: 0, 38: 0, 40: 0, 41: 0, 47: 0, 54: 0 });
  setCells(ws, 4, { 33: 0, 38: 0, 40: 0, 41: 0, 47: 0, 54: 0 });

  const rows = parseXukeDetail(wb);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].studentId, 'S1');
  assert.equal(rows[0].subject, '数学');
  assert.equal(rows[0].subjectRenewed, 1);
});
