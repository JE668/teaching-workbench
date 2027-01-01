import assert from 'node:assert/strict';
import { describe, it, before } from 'node:test';
import { initRenewalDb } from '../renewal/db.js';
import { parsePlanAllocation, parseXukeDetail } from '../renewal/parser.js';
import ExcelJS from 'exceljs';

before(() => initRenewalDb());

/** 造一个「续费分配」形态的 sheet：单行表头 + 学科列里放老师姓名 */
async function makePlanWorkbook(rows: unknown[][]): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('续费分配');
  ws.addRow([
    '学生',
    '年级',
    '学管',
    '语文',
    '数学',
    '英语',
    '物理',
    '化学',
    '生物',
    '地理',
    '政治',
    '历史',
    '科次',
    '续费课时',
    '科均课时',
    '续个性化金额',
    '科均产能',
  ]);
  rows.forEach((r) => ws.addRow(r));
  return wb;
}

describe('续费分配解析', () => {
  it('学科列里的老师姓名合成 subject/teacher，多科用斜杠连接', async () => {
    const wb = await makePlanWorkbook([
      [
        '梁恩旖',
        '高一',
        '学管丙',
        null,
        '江浩龙',
        null,
        '周老师',
        '杨老师',
        null,
        null,
        null,
        null,
        3,
        300,
        100,
        90000,
        30000,
      ],
    ]);
    const rows = parsePlanAllocation(wb);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].subject, '数学/物理/化学');
    assert.equal(rows[0].teacher, '江浩龙/周老师/杨老师');
    assert.equal(rows[0].keciCount, 3);
    assert.equal(rows[0].keshi, 300);
  });

  it('读取科均课时与科均产能原值，不做二次推导', async () => {
    const wb = await makePlanWorkbook([
      ['徐悦', '高一', '学管丙', null, '张晋铭', '陈嘉敏', null, null, null, null, null, null, 2, 64, 32, 18840, 9420],
    ]);
    const [row] = parsePlanAllocation(wb);
    assert.equal(row.keshiPerKeci, 32);
    assert.equal(row.capacityPerKeci, 9420);
    assert.equal(row.amount, 18840);
  });

  it('同一老师带多科只保留一次老师名，科目全留', async () => {
    const wb = await makePlanWorkbook([
      ['徐悦', '高一', '学管丙', null, '张晋铭', '张晋铭', null, null, null, null, null, null, 2, 64, 32, 1000, 500],
    ]);
    const [row] = parsePlanAllocation(wb);
    assert.equal(row.subject, '数学/英语');
    assert.equal(row.teacher, '张晋铭');
  });

  it('没有续费分配 sheet 时返回空数组而不抛错', () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('别的表');
    assert.deepEqual(parsePlanAllocation(wb), []);
  });
});

describe('续科率导出解析', () => {
  async function makeXukeWorkbook(): Promise<ExcelJS.Workbook> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('续科率(5分钟)-科次明细');
    ws.addRow([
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
    ]);
    ws.addRow([
      '2026-12',
      '广东',
      '中山',
      '示例学习中心',
      '个性化',
      '张晋铭',
      'T1',
      '徐悦',
      'S001',
      '高一',
      '学管丙',
      'X139801',
      '数学',
      '初中数学',
      '数学',
      12,
      '12-24',
      '在读',
      '1对1',
      '是',
      '是',
      '否',
      '未知',
      0,
      '示例学习中心',
      '示例学习中心',
    ]);
    ws.addRow([
      '2026-12',
      '广东',
      '中山',
      '示例学习中心',
      '个性化',
      '陈嘉敏',
      'T2',
      '徐悦',
      'S001',
      '高一',
      '学管丙',
      'X139801',
      '英语',
      '初中英语',
      '英语',
      8,
      '0-12',
      '在读',
      '1对1',
      '是',
      '否',
      '否',
      '未知',
      0,
      '示例学习中心',
      '示例学习中心',
    ]);
    return wb;
  }

  it('按表头文本定位列，不依赖硬编码列号', async () => {
    const rows = parseXukeDetail(await makeXukeWorkbook());
    assert.equal(rows.length, 2);
    assert.equal(rows[0].studentId, 'S001');
    assert.equal(rows[0].subject, '数学');
    assert.equal(rows[1].subject, '英语');
    assert.equal(rows[0].subjectRenewed, 0);
  });

  it('同一学生多科次各自成行，粒度为 学生×科目', async () => {
    const rows = parseXukeDetail(await makeXukeWorkbook());
    const perStudent = rows.filter((r) => r.studentId === 'S001');
    assert.equal(perStudent.length, 2);
    assert.deepEqual(
      perStudent.map((r) => r.subject),
      ['数学', '英语'],
    );
  });
});
