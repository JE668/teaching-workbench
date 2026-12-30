import './setup.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getMonthlyBoard, getChurnDetail, MATRIX_COLUMNS } from '../operations/monthly.js';

let reportId = 0;

initRenewalDb();

before(() => {
  const info = renewalDb
    .prepare(
      "INSERT INTO renewal_report (file_name, stat_month, status, uploaded_by) VALUES ('test.xlsx', '2026-12', 'committed', 1)",
    )
    .run();
  reportId = Number(info.lastInsertRowid);

  const fact = renewalDb.prepare(
    'INSERT INTO renewal_metric_fact (owner_id, report_code, stat_month, metric_key, unit, value, dim_type, dim_value)' +
      ' VALUES (1, ?, ?, ?, ?, ?, ?, ?)',
  );
  const total = (code: string, key: string, value: number, unit = 'pct') =>
    fact.run(code, '2026-12', key, unit, value, 'total', '');
  const group = (code: string, key: string, value: number, dim: string, unit = 'pct') =>
    fact.run(code, '2026-12', key, unit, value, 'subjectGroup', dim);

  total('rptXhPersonConsumeSubjectMon', 'total_subject_count', 40, 'count');
  group('rptXhPersonConsumeSubjectMon', 'total_subject_count', 24, '数学组', 'count');
  group('rptXhPersonConsumeSubjectMon', 'total_subject_count', 16, '文科组', 'count');

  group('subjectGroupSaturationMon', 'saturation_value', 0.62, '数学组', 'ratio');
  group('subjectGroupSaturationMon', 'consume_hours', 128.5, '数学组', 'hours');
  group('subjectGroupSaturationMon', 'saturation_value', 0.41, '文科组', 'ratio');

  total('subjectGroupRenewFinishMon', 'renew_finish_rate', 0.9515, 'ratio');
  total('subjectGroupRenewFinishMon', 'finish_count', 5, 'count');
  group('subjectGroupRenewFinishMon', 'renew_finish_rate', 0.9891, '数学组', 'ratio');
  group('subjectGroupRenewFinishMon', 'renew_count', 91, '数学组', 'count');
  group('subjectGroupRenewFinishMon', 'finish_count', 1, '数学组', 'count');

  group('subjectGroupActiveStopMon', 'subject_active_stop_rate', 0.71, '数学组', 'ratio');
  group('subjectGroupActiveStopMon', 'new_stop_subject_count', 5, '数学组', 'count');
  group('subjectGroupActiveStopMon', 'active_subject_count', 1, '数学组', 'count');
  group('subjectGroupActiveStopMon', 'total_active_subject_count', 7, '数学组', 'count');

  // 两张 BI 周报：中心原值与逐科组原值独立保存，不能把中心值复制到三个组。
  total('rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count', 2.43, 'ratio');
  group('rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count', 1.7, '数学组', 'ratio');
  group('rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count', 1.91, '文科组', 'ratio');
  group('rptXhPersonSubjectGroupStudentAvgWeek', 'student_avg_count', 1.92, '理综组', 'ratio');
  total('rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count', 1.73, 'ratio');
  group('rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count', 1.7, '数学组', 'ratio');
  group('rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count', 1.79, '文科组', 'ratio');
  group('rptXhPersonSubjectGroupSubjectAvgWeek', 'subject_avg_count', 1.74, '理综组', 'ratio');

  total('rptXhIncomeCampusMon', 'total_income', 100000);
  total('rptXhIncomeCampusMon', 'one_on_one_income_total', 60000);
  total('rptXhIncomeCampusMon', 'small_class_income_total', 40000);

  // 快照：11 月两条在读到停课，12 月一条复活 → 停课 1 / 激活 1
  const snap = renewalDb.prepare(
    'INSERT INTO renewal_subject_status_month (owner_id, stat_month, student_id, subject, product_type, student_name, subject_status, remaining_hours, change_date)' +
      ' VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  snap.run('2026-11', 'S1', '数学', '1对1', '甲', '在读', 20, null);
  snap.run('2026-11', 'S2', '数学', '1对1', '乙', '在读', 8, null);
  snap.run('2026-11', 'S3', '英语', '1对1', '丙', '停课', 0, null);
  snap.run('2026-11', 'S4', '数学', '1对1', '丁', '停课', 0, null);
  snap.run('2026-11', 'S5', '心理', '1对1', '戊', '在读', 6, null);
  snap.run('2026-12', 'S1', '数学', '1对1', '甲', '停课', 4, '20261205');
  snap.run('2026-12', 'S2', '数学', '1对1', '乙', '在读', 3, '20261206');
  snap.run('2026-12', 'S3', '英语', '1对1', '丙', '在读', 2, '20261207');
  snap.run('2026-12', 'S4', '数学', '1对1', '丁', '在读', 2, '20261208');
  snap.run('2026-12', 'S5', '心理', '1对1', '戊', '停课', 1, '20261209');

  const perf = renewalDb.prepare(
    'INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, organization, product_type, contract_type, total_amount)' +
      ' VALUES (?, 1, ?, ?, ?, ?, ?)',
  );
  perf.run(reportId, '2026-12', '小榄中心', '一对一', '续费合同', 300000);
  perf.run(reportId, '2026-12', '小榄中心', '小班', '续费合同', 100000);
  perf.run(reportId, '2026-12', '古镇中心', '一对一', '新签合同', 50000);

  const consume = renewalDb.prepare(
    'INSERT INTO renewal_month_consume (report_id, stat_month, student_id, subject, teacher, product_type, consume_hours)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  consume.run(reportId, '2026-11', 'S1', '数学', '张老师', '1对1', 10);
  consume.run(reportId, '2026-12', 'S1', '数学', '张老师', '1对1', 8);
  consume.run(reportId, '2026-12', 'S2', '数学', '李老师', '1对多', 4);
  consume.run(reportId, '2026-12', 'S3', '体育', '王老师', '班课', 99);
});

after(() => {
  renewalDb.prepare('DELETE FROM renewal_month_consume WHERE report_id = ?').run(reportId);
  renewalDb.prepare('DELETE FROM renewal_live_perf WHERE report_id = ?').run(reportId);
  renewalDb.prepare('DELETE FROM renewal_report WHERE id = ?').run(reportId);
  renewalDb.prepare("DELETE FROM renewal_metric_fact WHERE stat_month = '2026-12'").run();
  renewalDb.prepare("DELETE FROM renewal_subject_status_month WHERE stat_month IN ('2026-11','2026-12')").run();
});

describe('月度经营矩阵', () => {
  test('十二行 × 四列：3S 四个模型拆开，四个列名固定', () => {
    const board = getMonthlyBoard();
    assert.deepEqual(board.columns, [...MATRIX_COLUMNS]);
    assert.deepEqual(board.columns, ['数学组', '文科组', '理综组', '校区']);
    assert.equal(board.rows.length, 12);
    assert.deepEqual(
      board.rows.slice(-4).map((row) => row.key),
      ['service3s:feedback', 'service3s:tutorplan', 'service3s:evaluate_analysis', 'service3s:prepare'],
    );
    assert.equal(board.month, '2026-12');
    assert.match(board.dataThrough!, /^\d{4}-\d{2}-\d{2}$/, '数据截止日要精确到天，页面据此标「进行中」');
  });

  test('没同步的格子标 stale，不当成 0 —— 理综组一个数都没有', () => {
    const board = getMonthlyBoard();
    const subjects = board.rows.find((row) => row.key === 'subjects')!;
    assert.equal(subjects.cells['理综组'].stale, true);
    assert.equal(subjects.cells['理综组'].value, null);
    assert.equal(subjects.cells['数学组'].value, 24);
    const saturation = board.rows.find((row) => row.key === 'saturation')!;
    assert.equal(saturation.cells['数学组'].value, 62);
    assert.equal(saturation.cells['文科组'].value, 41);
    assert.equal(saturation.cells['理综组'].value, null);
  });

  test('单位与单科周平均按科组取真实原值，校区独立取全中心原值', () => {
    const board = getMonthlyBoard();
    const studentAvg = board.rows.find((row) => row.key === 'studentAvg')!;
    assert.deepEqual(
      MATRIX_COLUMNS.map((column) => studentAvg.cells[column].value),
      [1.7, 1.91, 1.92, 2.43],
    );
    assert.ok(
      MATRIX_COLUMNS.every(
        (column) => studentAvg.cells[column].stale === false && studentAvg.cells[column].na !== true,
      ),
    );
    assert.match(studentAvg.cells['数学组'].detail!, /BI 原表/);
    assert.match(studentAvg.hint, /科组与校区分别取周报原值/);
    const subjectAvg = board.rows.find((row) => row.key === 'subjectAvg')!;
    assert.deepEqual(
      MATRIX_COLUMNS.map((column) => subjectAvg.cells[column].value),
      [1.7, 1.79, 1.74, 1.73],
    );
    assert.ok(
      MATRIX_COLUMNS.every(
        (column) => subjectAvg.cells[column].stale === false && subjectAvg.cells[column].na !== true,
      ),
    );
    assert.doesNotMatch(subjectAvg.cells['文科组'].detail!, /仅提供全中心/);
    // 中心单位周平均 2.43 不是三组算术平均 (1.70+1.91+1.92)/3 = 1.84，也不是按人数加权前直接相加。
    assert.notEqual(studentAvg.cells['校区'].value, 1.84);
  });

  test('续结比带分子分母说明，比率换算成百分数', () => {
    const board = getMonthlyBoard();
    const row = board.rows.find((item) => item.key === 'renewFinish')!;
    assert.equal(row.cells['数学组'].value, 98.9);
    assert.equal(row.cells['数学组'].detail, '续科 91 ÷（续科 91 + 结课 1）');
    assert.equal(row.cells['校区'].value, 95.2);
  });

  test('激停比照抄 BI 原值，并把拆解写进 detail', () => {
    const board = getMonthlyBoard();
    const row = board.rows.find((item) => item.key === 'activeStop')!;
    assert.equal(row.cells['数学组'].value, 71);
    assert.match(row.cells['数学组'].detail!, /本月新增停课 5 科次、停课激活 1、在册 7/);
  });

  test('流失率按快照差值算：结课 + 停课 − 激活 ÷ 科次', () => {
    const board = getMonthlyBoard();
    // 数学组：结课 1 + 停课 1 − 激活 1 = 1 ÷ 24 科次 = 4.2%；文科组：0 + 0 − 1 = −1 ÷ 16 = −6.25% → −6.2%
    // （负数是净回流：激活比新增停课多）
    assert.equal(board.churn.byColumn['数学组'].stop, 1);
    assert.equal(board.churn.byColumn['数学组'].reactivated, 1);
    assert.equal(board.churn.byColumn['数学组'].rate, 4.2);
    assert.equal(board.churn.byColumn['文科组'].rate, -6.2);
    // 校区：结课 5 + 停课 2 − 激活 2 = 5 ÷ 40 = 12.5%（心理没有科组，只进校区）
    assert.equal(board.churn.byColumn['校区'].rate, 12.5);
    assert.equal(board.churn.reactivated, 2);
    const campus = board.rows.find((item) => item.key === 'churn')!;
    assert.match(campus.cells['校区'].detail!, /另有 1 科次停课、0 科次激活属未归类科目/);
    assert.doesNotMatch(campus.cells['数学组'].detail!, /未归类/);
    // 这个月没同步教学服务 3S，页面顶部要说明缺什么（不是静默空着）
    assert.equal(board.stale.length, 1);
    assert.match(board.stale[0], /^教学服务 3S：/);
  });

  test('营业收入按产品拆，总额取 total_income', () => {
    const board = getMonthlyBoard();
    assert.equal(board.revenue.total, 100000);
    const labels = board.revenue.byProduct.map((slice) => slice.label);
    assert.deepEqual(labels, ['1对1', '个性化（1对1+1对多）', '小班']);
    assert.equal(board.revenue.byProduct[0].share, 60);
  });

  test('现金流按产品/合同类型/部门四套结构，份额合计 100', () => {
    const board = getMonthlyBoard();
    assert.equal(board.cashflow.total, 450000);
    assert.deepEqual(
      board.cashflow.byContract.map((slice) => [slice.label, slice.share]),
      [
        ['续费合同', 88.9],
        ['新签合同', 11.1],
      ],
    );
    assert.equal(board.cashflow.byOrg.length, 2);
    // 业绩行没有业绩人员时归「未归属」，不拿学习中心冒充部门
    assert.deepEqual(
      board.cashflow.byDepartment.map((slice) => [slice.label, slice.value, slice.share]),
      [['未归属', 450000, 100]],
    );
  });

  test('课时消耗只按月汇总 BI 个性化实际课消，班课不进趋势', () => {
    const board = getMonthlyBoard();
    assert.deepEqual(board.consumption.months, ['2026-11', '2026-12']);
    assert.deepEqual(board.consumption.hours, [10, 12]);
    assert.deepEqual(board.consumption.subjects, [1, 2], '每条个性化科次明细计一次，11 月 1 条、12 月 2 条');
    assert.deepEqual(board.consumption.students, [1, 2]);
  });

  test('指定的月份不在库里就退回最新一月，不报错', () => {
    assert.equal(getMonthlyBoard('2025-01').month, '2026-12');
  });
});

describe('流失明细', () => {
  test('新增停课给姓名/科目/日期/剩余课时', () => {
    const detail = getChurnDetail('2026-12', 'stop');
    assert.equal(detail.title, '2026-12 新增停课');
    assert.equal(detail.rows.length, 2);
    const jia = detail.rows.find((row) => row.student === '甲')!;
    assert.equal(jia.subject, '数学');
    assert.equal(jia.date, '20261205');
    assert.equal(jia.note, '剩余 4 h');
  });

  test('停课激活是反方向：上月在停、本月不在停', () => {
    const detail = getChurnDetail('2026-12', 'active');
    assert.equal(detail.rows.length, 2, '丙（英语）和丁（数学）都是停课激活');
    assert.deepEqual(detail.rows.map((row) => row.student).sort(), ['丁', '丙']);
    assert.ok(detail.rows.some((row) => row.subject === '英语'));
  });

  test('结课明细来自续结比事件表', () => {
    renewalDb
      .prepare(
        "INSERT INTO renewal_close_event (report_id, student_name, subject, month, teacher, status) VALUES (?, '丁', '英语', '2026年12月', '王老师', '结课')",
      )
      .run(reportId);
    renewalDb
      .prepare(
        "INSERT INTO renewal_close_event (report_id, student_name, subject, month, teacher, status) VALUES (?, '甲', '数学', '2026年12月', '张老师', '结课')",
      )
      .run(reportId);
    const detail = getChurnDetail('2026-12', 'finish');
    assert.equal(detail.rows.length, 2);
    const ding = detail.rows.find((row) => row.student === '丁')!;
    assert.equal(ding.date, '2026年12月');
    assert.equal(ding.note, '老师 王老师');
    assert.equal(ding.group, '文科组');
    assert.equal(ding.event, '新增结课');
    assert.equal(ding.eventKey, 'finish');
    // 结课也按科组筛选：文科组只有英语，数学组只有数学
    const liberal = getChurnDetail('2026-12', 'finish', '文科组');
    assert.deepEqual(
      liberal.rows.map((row) => row.student),
      ['丁'],
    );
    const math = getChurnDetail('2026-12', 'finish', '数学组');
    assert.deepEqual(
      math.rows.map((row) => row.student),
      ['甲'],
    );
    renewalDb.prepare("DELETE FROM renewal_close_event WHERE student_name IN ('丁','甲')").run();
  });

  test('快照明细按科组过滤，未归类科目只进校区合计', () => {
    const all = getChurnDetail('2026-12', 'stop', '校区');
    assert.equal(all.rows.length, 2);
    const psych = all.rows.find((row) => row.student === '戊')!;
    assert.equal(psych.group, '未归类');
    assert.equal(psych.event, '新增停课');
    assert.equal(psych.eventKey, 'stop');
    const math = getChurnDetail('2026-12', 'stop', '数学组');
    assert.deepEqual(
      math.rows.map((row) => row.student),
      ['甲'],
    );
    assert.equal(math.rows[0].group, '数学组');
    assert.equal(getChurnDetail('2026-12', 'stop', '文科组').rows.length, 0);
    // 激活：丁（数学）→ 数学组；丙（英语）→ 文科组；校区含两人
    assert.deepEqual(
      getChurnDetail('2026-12', 'active', '数学组').rows.map((row) => row.student),
      ['丁'],
    );
    assert.deepEqual(
      getChurnDetail('2026-12', 'active', '文科组').rows.map((row) => row.student),
      ['丙'],
    );
    assert.equal(getChurnDetail('2026-12', 'active', '校区').rows.length, 2);
    assert.equal(getChurnDetail('2026-12', 'active', '文科组').rows[0].event, '停课激活');
    // 三类合并：结课没有事件、停课 2、激活 2，按科组各自过滤
    const mathAll = getChurnDetail('2026-12', 'all', '数学组');
    assert.deepEqual(mathAll.rows.map((row) => row.eventKey).sort(), ['active', 'stop']);
    assert.equal(getChurnDetail('2026-12', 'all', '文科组').rows.length, 1);
  });
});

describe('激停比明细（BI 事件优先于快照差值）', () => {
  const insert = renewalDb.prepare(
    'INSERT OR REPLACE INTO renewal_active_stop_event' +
      ' (stat_month, student_id, subject, subject_group, product_type, status, biz_date, student_name, manager, teacher)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );

  before(() => {
    // 与快照故意错开：快照说数学组 1 停 1 激活，事件说 2 停 0 激活、文科组 1 激活。
    // 看板必须信事件，不然这两个数就还是「相减猜出来的」。
    insert.run('2026-12', 'S1', '数学', '数学组', '1对1', '本月新增停课', '2026-12-05', '甲', '郑老师', '王老师');
    insert.run('2026-12', 'S6', '数学', '数学组', '1对1', '本月新增停课', '2026-12-06', '己', '郑老师', '王老师');
    insert.run('2026-12', 'S3', '英语', '文科组', '1对1', '停课激活', '2026-12-07', '丙', '林老师', '李老师');
  });

  after(() => {
    renewalDb.prepare("DELETE FROM renewal_active_stop_event WHERE stat_month = '2026-12'").run();
  });

  test('停课 / 激活按事件计数，按 BI 科组列落列', () => {
    const board = getMonthlyBoard();
    assert.equal(board.churn.byColumn['数学组'].stop, 2);
    assert.equal(board.churn.byColumn['数学组'].reactivated, 0);
    // (结课 1 + 停课 2 − 激活 0) ÷ 24 = 12.5%
    assert.equal(board.churn.byColumn['数学组'].rate, 12.5);
    assert.equal(board.churn.byColumn['文科组'].stop, 0);
    assert.equal(board.churn.byColumn['文科组'].reactivated, 1);
    // (0 + 0 − 1) ÷ 16 = −6.25 → −6.2%
    assert.equal(board.churn.byColumn['文科组'].rate, -6.2);
    // 校区：(结课 5 + 停课 2 − 激活 1) ÷ 40 = 15%
    assert.equal(board.churn.byColumn['校区'].rate, 15);
    assert.equal(board.churn.reactivated, 1);
  });

  test('格子上写明来源是 BI 明细，不再标「待同步」', () => {
    const board = getMonthlyBoard();
    const row = board.rows.find((item) => item.key === 'churn')!;
    assert.match(row.cells['数学组'].detail!, /来源：BI 激停比明细的状态列/);
    assert.equal(row.cells['数学组'].stale, false);
  });

  test('明细直接用事件行，带发生日期与学管/老师', () => {
    const detail = getChurnDetail('2026-12', 'stop');
    assert.equal(detail.rows.length, 2);
    const jia = detail.rows.find((row) => row.student === '甲')!;
    assert.equal(jia.date, '2026-12-05');
    assert.equal(jia.note, '学管 郑老师 · 老师 王老师');
    const active = getChurnDetail('2026-12', 'active');
    assert.deepEqual(
      active.rows.map((row) => row.student),
      ['丙'],
    );
    assert.equal(active.rows[0].subject, '英语');
  });

  test('事件明细按所选科组/校区过滤，并标出事件类型', () => {
    const mathStop = getChurnDetail('2026-12', 'stop', '数学组');
    assert.deepEqual(
      mathStop.rows.map((row) => row.student),
      ['甲', '己'],
    );
    assert.ok(
      mathStop.rows.every((row) => row.group === '数学组' && row.event === '新增停课' && row.eventKey === 'stop'),
    );
    assert.equal(mathStop.title, '2026-12 数学组 新增停课');
    assert.equal(getChurnDetail('2026-12', 'stop', '文科组').rows.length, 0);
    assert.equal(getChurnDetail('2026-12', 'stop', '理综组').rows.length, 0);
    // 校区仍看全部事件（含未归类科目）
    assert.equal(getChurnDetail('2026-12', 'stop', '校区').rows.length, 2);
    const liberalActive = getChurnDetail('2026-12', 'active', '文科组');
    assert.deepEqual(
      liberalActive.rows.map((row) => row.student),
      ['丙'],
    );
    assert.equal(liberalActive.rows[0].event, '停课激活');
    assert.equal(getChurnDetail('2026-12', 'active', '数学组').rows.length, 0);
    // 三类合并：只给数学组的停课事件，不会混入文科组激活
    const allMath = getChurnDetail('2026-12', 'all', '数学组');
    assert.equal(allMath.rows.length, 2);
    assert.ok(allMath.rows.every((row) => row.eventKey === 'stop' && row.event === '新增停课'));
    const allCampus = getChurnDetail('2026-12', 'all', '校区');
    assert.deepEqual(
      allCampus.rows.map((row) => row.eventKey),
      ['stop', 'stop', 'active'],
    );
    assert.equal(allCampus.title, '2026-12 科次流失事件');
  });
});

describe('事件明细同步过但 0 行', () => {
  before(() => {
    renewalDb
      .prepare(
        'INSERT OR REPLACE INTO renewal_metric_sync (owner_id, report_code, title, status, rows, months, fetched_at)' +
          " VALUES (1, 'subjectGroupActiveStopDetailMon', '科组科次激停比（月）明细', 'ok', 0, '2026-12', ?)",
      )
      .run(new Date().toISOString());
  });

  after(() => {
    renewalDb.prepare("DELETE FROM renewal_metric_sync WHERE report_code = 'subjectGroupActiveStopDetailMon'").run();
  });

  test('0 行是「没人停课」，不能退回快照差值', () => {
    const board = getMonthlyBoard();
    // 快照说停课 2 / 激活 2；明细已同步且 0 行，就该报 0 —— 不是「没数据」。
    assert.equal(board.churn.byColumn['校区'].stop, 0);
    assert.equal(board.churn.byColumn['校区'].reactivated, 0);
    // (结课 5 + 0 − 0) ÷ 40 = 12.5%
    assert.equal(board.churn.byColumn['校区'].rate, 12.5);
    const row = board.rows.find((item) => item.key === 'churn')!;
    assert.equal(row.cells['数学组'].stale, false);
    assert.match(row.cells['数学组'].detail!, /来源：BI 激停比明细的状态列/);
    assert.equal(getChurnDetail('2026-12', 'stop').rows.length, 0);
  });
});
