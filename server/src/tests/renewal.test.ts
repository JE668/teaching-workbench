import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { startServer, stopServer, req, createUser } from './helpers.js';

/**
 * 续费看板端到端测试。
 *
 * 核心验证点是「学生网格颜色状态」的复刻：Excel 里的条件格式算不出结果，
 * 解析时必须按同一判定链重算。这里造一份含全部状态分支的 xlsx，
 * 断言解析出的 status 与优先级顺序一致。
 */

let token = '';

/** 造一份覆盖颜色判定全部分支的 xlsx */
function buildWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();

  // ===== 教师统计表(激励)：表头第 3 行，数据第 5 行起，学生网格从 O 列(15) =====
  const wsT = wb.addWorksheet('教师统计表(激励)');
  const header: Record<number, string> = {
    2: '教师', 3: '工号', 4: '科组', 5: '学生基数', 6: '预存人数',
    7: '整体预存率', 8: '续科人数', 10: '系统续科率', 13: '激励差额',
  };
  Object.entries(header).forEach(([c, v]) => wsT.getRow(3).getCell(Number(c)).value = v);
  // 两行教师，验证科组对比会正确归并
  wsT.getRow(5).values = [null, '张老师', 'T001', '数学组', 10, 4, '40%', 3];
  wsT.getRow(5).getCell(13).value = 2;
  wsT.getRow(5).getCell(15).value = '学生A';
  wsT.getRow(5).getCell(16).value = '学生B';
  wsT.getRow(5).getCell(17).value = '学生C';
  wsT.getRow(5).getCell(18).value = '学生D';
  wsT.getRow(6).values = [null, '李老师', 'T002', '数学组', 5, 1, '20%', 0];
  wsT.getRow(6).getCell(15).value = '学生E';

  // ===== 老师学生：L=学生状态(12)，O=预存状态(15) =====
  const wsTS = wb.addWorksheet('老师学生');
  [
    ['张老师', '学生A', '在读'],
    ['张老师', '学生B', '在读'],
    ['张老师', '学生C', '结课'],   // 优先级最高：即便续科率标"是"也应判 closed
    ['张老师', '学生D', '在读'],
    ['李老师', '学生E', '停课'],
  ].forEach((row, i) => {
    const r = 2 + i;
    wsTS.getRow(r).getCell(2).value = row[0];
    wsTS.getRow(r).getCell(3).value = row[1];
    wsTS.getRow(r).getCell(12).value = row[2];
  });
  // O 列预存状态：学生E 走第二条预存路径
  wsTS.getRow(6).getCell(15).value = '是';

  // ===== 续科率：F=老师(6) H=学生(8) V=本月是否续科(22) AA=预存(27) =====
  const wsXK = wb.addWorksheet('续科率');
  [
    ['张老师', '学生A', '是', '否'],
    ['张老师', '学生B', '否', '是'],
    ['张老师', '学生C', '是', '否'],
  ].forEach((row, i) => {
    const r = 2 + i;
    wsXK.getRow(r).getCell(6).value = row[0];
    wsXK.getRow(r).getCell(8).value = row[1];
    wsXK.getRow(r).getCell(22).value = row[2];
    wsXK.getRow(r).getCell(27).value = row[3];
  });

  // ===== 在读学生明细：J=学生(10) L=年级(12) =====
  const wsSD = wb.addWorksheet('在读学生明细');
  [[ '学生A', '初一' ], [ '学生B', '初二' ], [ '学生D', '高三' ]].forEach((row, i) => {
    wsSD.getRow(2 + i).getCell(10).value = row[0];
    wsSD.getRow(2 + i).getCell(12).value = row[1];
  });

  // ===== 续生率：标题区 + A:R 主表 =====
  const wsR = wb.addWorksheet('续生率');
  wsR.getRow(1).getCell(1).value = '小榄龙山学习中心 2026年11月';
  [
    ['张学管', 'S001', '学生F', '初一', '是', '否', '是'],
    ['张学管', 'S002', '学生G', '初二', '否', '是', '否'],
    ['张学管', 'S003', '学生H', '高三', '是', '否', '否'],
  ].forEach((row, i) => {
    const r = 2 + i;
    wsR.getRow(r).getCell(5).value = row[0];   // E 学管师
    wsR.getRow(r).getCell(8).value = row[1];    // H 学生编号
    wsR.getRow(r).getCell(9).value = row[2];    // I 学生
    wsR.getRow(r).getCell(10).value = row[3];   // J 年级
    wsR.getRow(r).getCell(16).value = row[4];   // P 上1个月是否有课消
    wsR.getRow(r).getCell(17).value = row[5];   // Q 上2个月是否有课消
    wsR.getRow(r).getCell(18).value = row[6];    // R 本月是否续费
  });

  // ===== 定金券：第 1 行扁平表头；第 4 行是夹在数据区的重复表头杂行（金额列='金额'），解析必须跳过 =====
  const wsD = wb.addWorksheet('定金券');
  const dHeader = ['分公司', '学习中心', '建券员工', '金额', '客户手机号', '建券时间', '使用状态', '使用/退款时间', '关联合同编号', '支付状态', '关联学生ID', '关联学生', '学生年级', '意向使用年级', '备注'];
  dHeader.forEach((h, i) => wsD.getRow(1).getCell(i + 1).value = h);
  [
    ['B01', '小榄龙山', '王员工', 500, '13800000001', '2026-10-12', '正常', null, null, '已支付', 'S001', '学生F', '初一', '初二', ''],
    ['B01', '小榄龙山', '王员工', 1000, '13800000002', '2026-10-20', '正常', null, null, '未支付', 'S002', '学生G', '初二', '初三', '催一下'],
    ['B01', '小榄龙山', '赵员工', 500, '13800000003', '2026-11-01', '已使用', '2026-11-05', 'HT2026-01', '已支付', 'S003', '学生H', '高三', '高一', ''],
    ['B01', '小榄龙山', '赵员工', 50, '13800000004', '2026-11-03', '正常', null, null, '已取消', null, null, null, '高一', '客户流失'],
    ['金额', '学习中心', '建券员工', '金额', '客户手机号', '建券时间', '使用状态', '使用/退款时间', '关联合同编号', '支付状态', '关联学生ID', '关联学生', '学生年级', '意向使用年级', '备注'],
    ['B01', '小榄龙山', '王员工', 600, '13800000005', '2026-11-08', '正常', null, null, '未支付', 'S001', '学生F', '初一', '初二', '杂行之后仍要计入'],
  ].forEach((row, i) => {
    row.forEach((v, j) => { if (v !== null) wsD.getRow(2 + i).getCell(j + 1).value = v; });
  });

  // ===== 学管业绩统计表：表头两行，数据第 5 行起 =====
  const wsP = wb.addWorksheet('学管业绩统计表');
  wsP.getRow(5).getCell(1).value = '张学管';
  wsP.getRow(5).getCell(6).value = 12000;   // F 续费汇总
  wsP.getRow(5).getCell(11).value = 3000;    // K 新签汇总
  wsP.getRow(5).getCell(12).value = 8;      // L 续生数
  wsP.getRow(5).getCell(13).value = 20;     // M 前2月辅导学生数
  wsP.getRow(5).getCell(14).value = '40%';  // N 续生率
  wsP.getRow(5).getCell(15).value = 500000; // O 任务
  wsP.getRow(5).getCell(16).value = 420000; // P 现金流合计
  wsP.getRow(5).getCell(17).value = '84%';  // Q 完成率

  // ===== 个人业绩统计：第 4 行基础列 + 金额列表头，数据第 5 行起；「总业绩」重名时取最左（个人业绩组合计）=====
  const wsAP = wb.addWorksheet('个人业绩统计');
  // 与真实文件一致：R4 基础列(cols 1-11) + R5 金额列(cols 12-17)，R6 空行，数据从 R7 起。
  // buildHeaderMap(ws, 4) 会合并 R4+R5 两行表头，因此金额表头必须落在 R5（而非 R4），
  // 否则会与第一行数据行(R5)合并、污染「总业绩」键名，导致 findCol 落到空的同名重复列。
  const apBase = ['集团', '分公司', '学习中心', '业绩人员', '归属部门', '业绩来源', '签单人', '合同年级', '学生', '合同类型', '产品类型'];
  apBase.forEach((h, i) => wsAP.getRow(4).getCell(i + 1).value = h);
  const apAmt = ['新签合同业绩', '续费合同业绩', '收款业绩', '退费责任业绩', '总业绩', '总业绩'];
  apAmt.forEach((h, i) => wsAP.getRow(5).getCell(12 + i).value = h);
  const apData = [
    ['甲', '续费合同', '学生A', '初一', '个性化', 10000, 20000, 30000],
    ['乙', '续费合同', '学生B', '初二', '个性化', 5000, 15000, 20000],
  ];
  apData.forEach((row, i) => {
    const r = 7 + i;
    wsAP.getRow(r).getCell(4).value = row[0] as string;
    wsAP.getRow(r).getCell(10).value = row[1] as string;
    wsAP.getRow(r).getCell(9).value = row[2] as string;
    wsAP.getRow(r).getCell(8).value = row[3] as string;
    wsAP.getRow(r).getCell(11).value = row[4] as string;
    wsAP.getRow(r).getCell(12).value = row[5] as number;
    wsAP.getRow(r).getCell(13).value = row[6] as number;
    wsAP.getRow(r).getCell(16).value = row[7] as number;
  });

  // ===== 续结比：第 1 行扁平表头；新增结课/新增续费 事件 =====
  const wsCE = wb.addWorksheet('续结比');
  const ceHeader = ['学生科目', '结课时间', '年月', '科组', '科目', '学生编号', '学生', '状态', '年级', '学管师', '老师'];
  ceHeader.forEach((h, i) => wsCE.getRow(1).getCell(i + 1).value = h);
  const ceData = [
    ['2026-10月', '数学', '学生W1', '新增结课', '初一', '张经理'],
    ['2026-10月', '英语', '学生W2', '新增结课', '初二', '张经理'],
    ['2026-11月', '语文', '学生W3', '新增续费', '初三', '张经理'],
  ];
  ceData.forEach((row, i) => {
    const r = 2 + i;
    wsCE.getRow(r).getCell(3).value = row[0] as string;
    wsCE.getRow(r).getCell(5).value = row[1] as string;
    wsCE.getRow(r).getCell(7).value = row[2] as string;
    wsCE.getRow(r).getCell(8).value = row[3] as string;
    wsCE.getRow(r).getCell(9).value = row[4] as string;
    wsCE.getRow(r).getCell(10).value = row[5] as string;
  });

  // ===== 在册科次明细：第 1 行扁平表头；学生×科目 剩余课时 =====
  const wsRH = wb.addWorksheet('在册科次明细');
  const rhHeader = ['学生', '学生ID', '年级', '在读学校', '学管师', '学管师工号', '学生状态', '科目', '科目状态', '科目剩余小时'];
  rhHeader.forEach((h, i) => wsRH.getRow(1).getCell(i + 1).value = h);
  const rhData = [
    ['学生W1', 'S001', '初一', '一中', '王学管', 'X001', '在读', '数学', '在读', 2],
    ['学生W1', 'S001', '初一', '一中', '王学管', 'X001', '在读', '英语', '在读', 1],
    ['学生W2', 'S002', '初二', '二中', '李学管', 'X002', '停课', '数学', '停课', 8],
    ['学生W3', 'S003', '初三', '三中和', '李学管', 'X002', '在读', '数学', '在读', 28],
  ];
  rhData.forEach((row, i) => {
    const r = 2 + i;
    row.forEach((v, j) => wsRH.getRow(r).getCell(j + 1).value = v as string | number);
  });

  // ===== 预排课程：第 1 行扁平表头；按 月份×老师 聚合课消 =====
  const wsPC = wb.addWorksheet('预排课程');
  const pcHeader = ['上课日期', '学管姓名', '老师姓名', '学生姓名', '年级', '科目', '预排小时', '实际小时', '课程状态'];
  pcHeader.forEach((h, i) => wsPC.getRow(1).getCell(i + 1).value = h);
  const pcData = [
    [new Date(2026, 9, 5), '张经理', '甲', '学生W1', '初一', '数学', 3, 3, '已结算'],
    [new Date(2026, 9, 12), '张经理', '甲', '学生W2', '初二', '英语', 5, 0, '未上课'],
    [new Date(2026, 10, 3), '张经理', '乙', '学生W3', '初三', '语文', 2, 2, '已结算'],
  ];
  pcData.forEach((row, i) => {
    const r = 2 + i;
    row.forEach((v, j) => wsPC.getRow(r).getCell(j + 1).value = v as string | number | Date);
  });

  // ===== 续费分配：第 1 行扁平表头；学科列里是老师姓名；amount=0 的行不计入计划目标池 =====
  const wsPA = wb.addWorksheet('续费分配');
  const paHeader = ['学生', '年级', '学管', '语文', '数学', '英语', '科次', '续费课时', '续个性化金额', '续1对1金额', '续1对多金额', '续班课金额'];
  paHeader.forEach((h, i) => wsPA.getRow(1).getCell(i + 1).value = h);
  const paData = [
    ['学生P1', '初一', '王学管', '甲', null, null, 2, 10, 30000, 25000, 5000, 0],
    ['学生P2', '初二', '张学管', null, '乙', null, 1, 8, 20000, 20000, 0, 0],
    ['学生P3', '初三', '王学管', null, null, '丙', 1, 4, 0, 0, 0, 0],
  ];
  paData.forEach((row, i) => {
    const r = 2 + i;
    row.forEach((v, j) => { if (v !== null) wsPA.getRow(r).getCell(j + 1).value = v as string | number; });
  });

  return wb;
}

async function uploadWorkbook(wb: ExcelJS.Workbook, name: string, authToken = token) {
  // exceljs 的 Buffer 声明遮蔽了 node 全局 Buffer，这里跟仓库其它测试一致地跳过类型
  // exceljs 的 Buffer 声明遮蔽了 node 全局 Buffer，跟仓库其它上传测试一致地跳过类型
  const buf = await wb.xlsx.writeBuffer() as any;
  const form = new FormData();
  form.append('file', new Blob([buf as any], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }), name);
  return req('POST', '/api/renewal/upload', { token: authToken, raw: form });
}

before(async () => {
  await startServer();
  token = await createUser('renewal-user');
});
after(async () => {
  await stopServer();
});

describe('续费看板', () => {
  test('未登录访问被拒', async () => {
    const r = await req('GET', '/api/renewal/reports');
    assert.equal(r.status, 401);
  });

  test('上传后能列出报表并带出月份与中心名', async () => {
    const up = await uploadWorkbook(buildWorkbook(), '续费统计表.xlsx');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const reportId = (up.body.report as any).reportId as number;
    assert.ok(reportId > 0);
    assert.equal((up.body.report as any).statMonth, '2026-11');
    assert.equal((up.body.report as any).centerName, '小榄龙山学习中心');

    const list = await req('GET', '/api/renewal/reports', { token });
    assert.equal(list.status, 200);
    assert.equal((list.body.reports as any[]).length, 1);
    // 中文文件名不能是 mojibake
    assert.equal((list.body.reports[0] as any).fileName, '续费统计表.xlsx');
  });

  test('教师统计明细：指标 + 学生网格颜色状态按优先级复刻', async () => {
    const r = await req('GET', '/api/renewal/dashboard/teacher-stats?tab=incentive', { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = r.body.rows as any[];
    assert.equal(rows.length, 2);

    const zhang = rows.find(x => x.teacherName === '张老师')!;
    assert.equal(zhang.subjectGroup, '数学组');
    assert.equal(zhang.baseCount, 10);
    assert.equal(zhang.prepaidCount, 4);
    assert.equal(zhang.renewedCount, 3);
    assert.equal(zhang.studentCount, 4);

    // 颜色状态：判定链优先级 结课 > 续费 > 预存 > 高三
    const byName = Object.fromEntries(zhang.students.map((s: any) => [s.name, s.status]));
    assert.equal(byName['学生A'], 'renewed', '续科率 V 列"是"→ 已续费（绿）');
    assert.equal(byName['学生B'], 'prepaid', '续科率 AA 列"是"→ 已预存（紫）');
    assert.equal(byName['学生C'], 'closed', '老师学生 L 列结课优先于续科率标记');
    assert.equal(byName['学生D'], 'grade3', '在读学生明细年级高三');
  });

  test('定金券明细：跳过夹行表头，聚合漏斗与意向年级', async () => {
    const r = await req('GET', '/api/renewal/analytics/deposit-overview', { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = r.body.overview as any;
    assert.equal(o.totalCoupons, 5, '第 5 条数据行是夹行表头，必须跳过');
    assert.equal(o.totalAmount, 2650);
    assert.deepEqual(o.paid, { count: 2, amount: 1000 });
    assert.deepEqual(o.unpaid, { count: 2, amount: 1600 });
    assert.deepEqual(o.cancelled, { count: 1, amount: 50 });
    assert.deepEqual(o.used, { count: 1, amount: 500 });
    assert.deepEqual(o.unused, { count: 4, amount: 2150 });
    // 同一学生可持多张券（学生F 有 2 张）：按学生去重，未关联学生的券不计
    assert.equal(o.linkedStudents, 3, '关联学生按人去重，未关联学生的券不计入');
    const chushi = o.byIntendedGrade.find((g: any) => g.grade === '初二');
    assert.equal(chushi.count, 2);
    assert.equal(chushi.amount, 1100);
    const kouichi = o.byIntendedGrade.find((g: any) => g.grade === '高一');
    assert.equal(kouichi.amount, 550);
    const rows = o.rows as any[];
    assert.ok(rows.every((row) => row.amount > 0));
    assert.ok(rows.some((row) => row.remark === '杂行之后仍要计入'), '杂行之后数据要正常解析');
  });

  test('续费全景：计划vs实际 + 续结比 + 待续费窗口 + 课消趋势', async () => {
    const r = await req('GET', '/api/renewal/analytics/panorama', { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = r.body.overview as any;
    // 计划：amount>0 的两行，学生P3（金额为 0）只进名单不进目标池
    assert.equal(o.plan.amount, 50000);
    assert.equal(o.plan.students, 2);
    assert.equal(o.plan.keci, 3);
    assert.equal(o.plan.keshi, 18);
    assert.deepEqual(o.plan.byProduct, { oneToOne: 45000, oneToMany: 5000, classCourse: 0 });
    const wang = o.plan.byManager.find((m: any) => m.manager === '王学管');
    assert.equal(wang.amount, 30000);
    // 实际：个人业绩组合计（「总业绩」重名取最左列）
    assert.equal(o.actual.amount, 50000);
    assert.equal(o.actual.contracts, 2);
    assert.deepEqual(o.achievement, 1);
    // 续结比：2 结课 / 1 续费
    assert.equal(o.closeEvents.total, 3);
    assert.equal(o.closeEvents.closes, 2);
    assert.equal(o.closeEvents.renewals, 1);
    assert.deepEqual(o.closeEvents.rate, 0.5);
    const m10 = o.closeEvents.byMonth.find((m: any) => m.month === '2026-10月');
    assert.deepEqual(m10, { month: '2026-10月', closes: 2, renewals: 0 });
    // 窗口：仅 在读 学生按学生维度汇总剩余课时（W1=3h, W3=28h；W2 停课排除）
    assert.equal(o.window.activeStudents, 2);
    assert.equal(o.window.subjectRows, 4);
    assert.deepEqual(o.window.buckets.map((b: any) => b.count), [1, 0, 0, 1, 0]);
    // 课耗口径：只算「已结算」的课次；未上课那行只进 unsettled，不能摊进课耗
    assert.equal(o.consumption.totalSessions, 2, '3 行里只有 2 行已结算');
    assert.equal(o.consumption.totalScheduled, 5, '已结算课次的预排 3h + 2h');
    assert.equal(o.consumption.totalActual, 5, '已结算课次的实扣 3h + 2h = 课耗');
    assert.equal(o.consumption.totalUnsettled, 1, '未上课那行只算排课');
    assert.equal(o.consumption.totalUnsettledHours, 5, '未上课的 5h 不能进课耗');
    assert.equal(o.consumption.executionRate, 2 / 3, '结算率 = 2 已结算 / 3 排课');
    assert.equal(o.consumption.hoursRate, 0.5, '课时执行率 = 实扣 5h /（已结算预排 5h + 未结算 5h）');
    const c10 = o.consumption.byMonth.find((m: any) => m.month === '2026-10');
    assert.equal(c10.sessions, 1, '2026-10 只有 1 节已结算');
    assert.equal(c10.unsettled, 1, '未上课的课程要计入 unsettled');
    assert.equal(c10.actualHours, 3, '未上课行不计实际课时');
    assert.equal(c10.unsettledHours, 5, '未上课的 5h 单列');
    assert.equal(o.consumption.topTeachers[0].actualHours, 3, '老师甲 3h 排在最前');
  });

  test('续费窗口明细：剩余课时升序', async () => {
    const r = await req('GET', '/api/renewal/analytics/window', { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = r.body.rows as any[];
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.map((x) => x.remainingHours), [1, 2, 8, 28]);
    assert.equal(rows[0].studentName, '学生W1');
    assert.equal(rows[0].subject, '英语');
    // 学管师与工号跟着科次一起出行，窗口视图才能按人分派催续
    assert.equal(rows[0].manager, '王学管');
    assert.equal(rows[0].managerNo, 'X001');
  });
  test('学生网格状态分布', async () => {
    const r = await req('GET', '/api/renewal/analytics/student-status', { token });
    assert.equal(r.status, 200);
    const rows = r.body.rows as any[];
    const total = rows.reduce((s, x) => s + x.count, 0);
    assert.equal(total, 5);   // 张老师 4 个 + 李老师 1 个
    const stopped = rows.find(x => x.status === 'stopped');
    assert.ok(stopped, '李老师的学生E 应判为停课');
  });

  test('科组对比把同科组老师归并', async () => {
    const r = await req('GET', '/api/renewal/analytics/group-compare?tab=incentive', { token });
    assert.equal(r.status, 200);
    const rows = r.body.rows as any[];
    assert.equal(rows.length, 1);
    const math = rows[0];
    assert.equal(math.subjectGroup, '数学组');
    assert.equal(math.teacherCount, 2);
    assert.equal(math.baseCount, 15);
    assert.equal(math.prepaidCount, 5);
  });

  test('学管业绩读出现金流大数', async () => {
    const r = await req('GET', '/api/renewal/analytics/manager-perf', { token });
    assert.equal(r.status, 200);
    const rows = r.body.rows as any[];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].managerName, '张学管');
    assert.equal(rows[0].renew.total, 12000);
    assert.equal(rows[0].taskAmount, 500000, 'O 列"任务"是现金流大数，不是人数');
    assert.equal(rows[0].cashflowTotal, 420000);
  });

  test('续生漏斗按学管聚合', async () => {
    const r = await req('GET', '/api/renewal/analytics/funnel', { token });
    assert.equal(r.status, 200);
    const rows = r.body.rows as any[];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].managerName, '张学管');
    assert.equal(rows[0].students, 3);
    assert.equal(rows[0].renewed, 1);
    assert.ok(Math.abs(rows[0].renewRate - 33.33) < 0.01);
  });

  test('风险清单只收"未续费且上1个月无课消"的学生', async () => {
    const r = await req('GET', '/api/renewal/analytics/risk-list', { token });
    assert.equal(r.status, 200);
    const rows = r.body.rows as any[];
    const names = rows.map(x => x.studentName);
    assert.ok(!names.includes('学生F'), '已续费的学生F 不应进风险清单');
    assert.ok(names.includes('学生G'), '学生G 上1个月无课消且未续费，应入选');
    assert.ok(!names.includes('学生H'), '学生H 上1个月有课消，不算风险');
  });


  test('报表、分析、错误与删除按用户隔离，同文件不跨用户去重', async () => {
    const otherToken = await createUser('renewal-other-user');
    const ownerReports = await req('GET', '/api/renewal/reports', { token });
    const reportId = (ownerReports.body.reports[0] as any).reportId as number;
    const otherReports = await req('GET', '/api/renewal/reports', { token: otherToken });
    assert.deepEqual(otherReports.body.reports, []);

    const paths = [
      '/api/renewal/dashboard/teacher-stats?tab=incentive',
      '/api/renewal/analytics/mentor-matrix',
      '/api/renewal/analytics/teacher-grade-matrix',
      '/api/renewal/analytics/group-grade-matrix',
      '/api/renewal/analytics/rate-overview',
      '/api/renewal/analytics/group-compare?tab=incentive',
      '/api/renewal/analytics/manager-perf',
      '/api/renewal/analytics/funnel',
      '/api/renewal/analytics/risk-list',
      '/api/renewal/analytics/student-status',
      '/api/renewal/analytics/deposit-overview',
      '/api/renewal/analytics/panorama',
      '/api/renewal/analytics/window',
    ];
    for (const path of paths) {
      const separator = path.includes('?') ? '&' : '?';
      const response = await req('GET', path + separator + 'reportId=' + reportId, { token: otherToken });
      assert.equal(response.status, 404, path);
    }
    const privateErrors = await req('GET', '/api/renewal/reports/' + reportId + '/errors', { token: otherToken });
    assert.equal(privateErrors.status, 404);
    const forbiddenDelete = await req('DELETE', '/api/renewal/reports/' + reportId, { token: otherToken });
    assert.equal(forbiddenDelete.status, 404);
    const ownerStillReads = await req('GET', '/api/renewal/analytics/risk-list?reportId=' + reportId + '&page=Infinity&pageSize=Infinity', { token });
    assert.equal(ownerStillReads.status, 200);
    assert.equal(ownerStillReads.body.page, 1);
    assert.equal(ownerStillReads.body.pageSize, 50);

    const shared = buildWorkbook();
    shared.created = new Date('2026-01-01T00:00:00Z');
    shared.modified = new Date('2026-01-01T00:00:00Z');
    const ownerSecond = await uploadWorkbook(shared, '同内容隔离.xlsx');
    assert.equal(ownerSecond.status, 201);
    const otherUpload = await uploadWorkbook(shared, '同内容隔离.xlsx', otherToken);
    assert.equal(otherUpload.status, 201);
    assert.notEqual(otherUpload.body.report.reportId, ownerSecond.body.report.reportId);
    assert.equal(otherUpload.body.report.deduplicated, false);
    const otherAfterUpload = await req('GET', '/api/renewal/reports', { token: otherToken });
    assert.equal((otherAfterUpload.body.reports as any[]).length, 1);
    assert.equal((otherAfterUpload.body.reports[0] as any).reportId, otherUpload.body.report.reportId);

    // 上传改为覆盖式：同一账号只保留最新一批，旧批次连同明细一起下线
    const ownerAfterSecond = await req('GET', '/api/renewal/reports', { token });
    assert.equal((ownerAfterSecond.body.reports as any[]).length, 1);
    assert.equal((ownerAfterSecond.body.reports[0] as any).reportId, ownerSecond.body.report.reportId);
    const replacedReport = await req('GET', '/api/renewal/reports/' + reportId + '/errors', { token });
    assert.equal(replacedReport.status, 404, '被覆盖的旧批次应已删除');

    const cleanup = await req('DELETE', '/api/renewal/reports/' + ownerSecond.body.report.reportId, { token });
    assert.equal(cleanup.status, 200);
    const ownerAfterCleanup = await req('GET', '/api/renewal/reports', { token });
    assert.equal((ownerAfterCleanup.body.reports as any[]).length, 0);
    const otherSurvives = await req('GET', '/api/renewal/reports/' + otherUpload.body.report.reportId + '/errors', { token: otherToken });
    assert.equal(otherSurvives.status, 200);
  });

  test('删除报表后明细级联清空', async () => {
    const up = await uploadWorkbook(buildWorkbook(), '级联删除.xlsx');
    assert.equal(up.status, 201);
    const list = await req('GET', '/api/renewal/reports', { token });
    assert.equal((list.body.reports as any[]).length, 1);
    const reportId = (list.body.reports[0] as any).reportId as number;
    const del = await req('DELETE', '/api/renewal/reports/' + reportId, { token });
    assert.equal(del.status, 200);

    const empty = await req('GET', '/api/renewal/reports', { token });
    assert.equal((empty.body.reports as any[]).length, 0);
    // 没有报表时看板返回 404，而不是 500
    const dash = await req('GET', '/api/renewal/dashboard/teacher-stats?tab=incentive', { token });
    assert.equal(dash.status, 404);
  });

  test('删除不存在的报表返回 404', async () => {
    const r = await req('DELETE', '/api/renewal/reports/99999', { token });
    assert.equal(r.status, 404);
  });

  test('非法 tab 返回 400 而不是 500', async () => {
    const up = await uploadWorkbook(buildWorkbook(), '再传一份.xlsx');
    assert.equal(up.status, 201);
    const r = await req('GET', '/api/renewal/dashboard/teacher-stats?tab=bogus', { token });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /tab/);
  });

  test('上传非 xlsx 被拒', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'text/plain' }), 'a.txt');
    const r = await req('POST', '/api/renewal/upload', { token, raw: form });
    assert.equal(r.status, 400);
  });

  test('缺少文件字段返回 400', async () => {
    const form = new FormData();
    const r = await req('POST', '/api/renewal/upload', { token, raw: form });
    assert.equal(r.status, 400);
  });
});
