/**
 * winterSchedule 解析算法的单元测试。
 *
 * 覆盖：明确科目行 / 科目组行 / 理综班型行回退主科 / + 拆名 / 班级占位过滤 /
 * 多老师并存 / 去重键（老师|科目|学生）。
 */
import './setup.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  explainKdocsCliFailure,
  getWinterConfigs,
  parseDetailStudents,
  parseManagerLegend,
  parseWinterScheduleGrid,
  parseWinterSchedule,
  redactWinterConfigs,
  resolveKdocsCli,
  resolveFileIdFromUrl,
  saveWinterConfigs,
  toCssColor,
} from '../renewal/winterSchedule.js';
import type { RangeCell } from '../renewal/winterSchedule.js';
import { initRenewalDb } from '../renewal/db.js';

/** 构造行：空 grid，指定 (row, col) 赋值。 */
function makeGrid(rows: Record<string, string>): string[][] {
  const grid: string[][] = [];
  for (const [key, value] of Object.entries(rows)) {
    const [r, col] = key.split(':').map(Number);
    if (!grid[r]) grid[r] = [];
    grid[r][col] = value;
  }
  return grid;
}

describe('parseWinterSchedule', () => {
  test('明确科目行使用该科目', () => {
    const grid = makeGrid({
      '6:10': '数学 张老师',
      '6:11': '高三数学',
      '6:0': '张三',
      '7:10': '数学 张老师',
      '7:11': '190-190',
      '7:0': '李四',
    });
    const rows = parseWinterSchedule(grid);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => r.subject).sort(), ['数学', '数学']);
    assert.equal(rows[0].teacher, '数学 张老师');
  });

  test('科目组行（数学组）使用科目组', () => {
    const grid = makeGrid({
      '6:10': '数学 张伟',
      '6:11': '数学组',
      '6:0': '王五',
      '7:10': '数学 张伟',
      '7:11': 'VIP 11',
      '7:0': '赵六',
    });
    const rows = parseWinterSchedule(grid);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.subject === '数学'));
  });

  test('理综班型行回退老师主科（物理）', () => {
    const grid = makeGrid({
      '6:10': '物理 钱老师',
      '6:11': '高二物理',
      '6:0': '学生A',
      '7:10': '物理 钱老师',
      '7:11': 'X129208',
      '7:0': '学生B',
    });
    const rows = parseWinterSchedule(grid);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.subject === '物理'));
  });

  test('一对二组名按 + 拆成多个学生', () => {
    const grid = makeGrid({
      '6:10': '数学 孙老师',
      '6:11': '高三数学',
      '6:0': '一对二 甲+乙',
    });
    const rows = parseWinterSchedule(grid);
    assert.deepEqual(rows.map((r) => r.student).sort(), ['乙', '甲']);
  });

  test('班级占位名被过滤', () => {
    const grid = makeGrid({
      '6:10': '数学 孙老师',
      '6:11': '高三数学',
      '6:0': '三-数学-基础',
      '6:2': '学生A',
    });
    const rows = parseWinterSchedule(grid);
    assert.deepEqual(
      rows.map((r) => r.student),
      ['学生A'],
    );
  });

  test('同老师同科目同学生去重', () => {
    const grid = makeGrid({
      '6:10': '物理 钱老师',
      '6:11': '高二物理',
      '6:0': '学生A',
      '7:10': '物理 钱老师',
      '7:11': '高二物理',
      '7:0': '学生A',
    });
    const rows = parseWinterSchedule(grid);
    assert.equal(rows.length, 1);
  });

  test('老师主科取众数（跨块合并）', () => {
    const grid = makeGrid({
      '6:10': '物理 周老师',
      '6:11': '高二物理',
      '6:0': '学生A',
      '7:10': '物理 周老师',
      '7:11': '高一化学',
      '7:0': '学生B',
      '8:10': '物理 周老师',
      '8:11': 'X144357',
      '8:0': '学生C',
    });
    const rows = parseWinterSchedule(grid);
    // 学生C 在班型行 → 回退主科；主科 = 众数（物理 vs 化学 1:1，sort 后物理第一）
    const c = rows.find((r) => r.student === '学生C');
    assert.ok(c);
    assert.ok(['物理', '化学'].includes(c.subject), '班型行回退主科应取众数，实际: ' + c.subject);
  });
});

/** 构造含表头/日期轴的网格，便于断言原表结构解析。 */
function makeScheduleGrid(): string[][] {
  const grid: string[][] = [];
  const put = (r: number, c: number, v: string): void => {
    if (!grid[r]) grid[r] = [];
    grid[r][c] = v;
  };
  // 表头
  put(3, 13, 'A段 集中公办小初');
  put(3, 14, 'A段 集中公办小初');
  put(3, 15, 'B段 高三优先/高中');
  put(4, 13, '周一');
  put(4, 14, '周二');
  put(4, 15, '除夕');
  put(5, 13, '1/18');
  put(5, 14, '1/19');
  put(5, 15, '2/4');
  put(4, 10, '老师');
  put(4, 12, '时间');
  // 老师块：row6-11（6 个时段），row12 空行分隔
  put(6, 10, '数学\n罗老师\n(科组长)');
  put(6, 11, '高三数学');
  put(6, 12, '08:00-10:00');
  put(6, 13, '余一');
  put(6, 14, '余一');
  put(6, 15, '陈二');
  put(6, 0, '雷三');
  put(6, 1, '迪茵高三 6');
  put(6, 2, '三-数学-基础');
  put(6, 3, ' 8');
  put(6, 4, '余一');
  put(6, 5, '华辰高一 2');
  put(7, 10, '数学\n罗老师\n(科组长)');
  put(7, 11, '限4段');
  put(7, 12, '10:00-12:00');
  put(7, 13, '');
  put(7, 14, '');
  put(7, 15, '');
  // 第二位老师
  put(13, 10, '物理\n周老师');
  put(13, 11, '高二物理');
  put(13, 12, '13:00-15:00');
  put(13, 13, '学生B');
  put(13, 14, '');
  put(13, 15, '');
  return grid;
}

describe('parseWinterScheduleGrid', () => {
  test('解析日期轴、阶段与节日', () => {
    const g = parseWinterScheduleGrid(makeScheduleGrid());
    assert.deepEqual(g.dates, ['1/18', '1/19', '2/4']);
    assert.deepEqual(g.weekdays, ['周一', '周二', '除夕']);
    assert.deepEqual(g.holidays, ['除夕']);
    assert.deepEqual(g.stages, ['A段 集中公办小初', 'B段 高三优先/高中']);
  });

  test('老师块按时段×日期展开，学生名单由右侧有课格子汇总', () => {
    const g = parseWinterScheduleGrid(makeScheduleGrid());
    assert.equal(g.teachers.length, 2);
    const math = g.teachers.find((t) => t.teacher.includes('罗老师'));
    assert.ok(math);
    assert.equal(math.subject, '数学');
    assert.equal(math.slots.length, 2);
    assert.equal(math.slots[0].time, '08:00-10:00');
    assert.equal(math.slots[0].courseType, '高三数学');
    assert.deepEqual(math.slots[0].cells, ['余一', '余一', '陈二']);
    assert.equal(math.slots[1].time, '10:00-12:00');
    assert.equal(math.sessions, 3);
    // 学生名单来自右侧格子去重汇总：余一（学校 华辰/年级 高一）、陈二（无名单信息）
    assert.deepEqual(
      math.students.map((s) => ({ name: s.name, school: s.school ?? '', grade: s.grade })),
      [
        { name: '余一', school: '华辰', grade: '高一' },
        { name: '陈二', school: '', grade: '' },
      ],
    );
    // 左侧名单里但右侧无课的学生（雷三）不进入列表
    assert.ok(!math.students.some((s) => s.name === '雷三'));
    // 第二位老师
    const phys = g.teachers.find((t) => t.teacher.includes('周老师'));
    assert.ok(phys);
    assert.equal(phys.subject, '物理');
    assert.equal(phys.slots[0].cells[0], '学生B');
    assert.equal(phys.slots[0].cells[1], '');
  });

  test('一对二格子拆分为多个学生并去重', () => {
    const grid = makeScheduleGrid();
    grid[6][15] = '一对二 甲+乙';
    grid[7][15] = '一对二 甲+乙';
    const g = parseWinterScheduleGrid(grid);
    const math = g.teachers.find((t) => t.teacher.includes('罗老师'));
    assert.ok(math);
    const names = math.students.map((s) => s.name);
    assert.ok(names.includes('甲') && names.includes('乙'));
    assert.equal(names.filter((n) => n === '甲').length, 1);
  });

  test('无日期表头时返回空 teachers', () => {
    const g = parseWinterScheduleGrid(makeGrid({ '6:10': '数学 罗老师' }));
    assert.equal(g.teachers.length, 0);
    assert.deepEqual(g.dates, []);
  });

  test('按学生明细的学管给有课格子着色，并按图例给出色值', () => {
    const grid = makeScheduleGrid();
    grid[6][13] = '学生甲';
    const managers = [
      { manager: '王老师', color: '#FF00B0F0', css: '#00B0F0' },
      { manager: '李老师', color: '#FFFFBAF2', css: '#FFBAF2' },
    ];
    const details = new Map([
      ['学生甲', { name: '学生甲', manager: '王老师', grade: '高三', school: '一中' }],
      ['学生乙', { name: '学生乙', manager: '李老师', grade: '高二', school: '二中' }],
    ]);
    const g = parseWinterScheduleGrid(grid, { managers, details });
    const math = g.teachers.find((t) => t.teacher.includes('罗老师'));
    assert.ok(math);
    assert.equal(g.managers.length, 2);
    const studentA = math.students.find((s) => s.name === '学生甲');
    assert.ok(studentA);
    assert.equal(studentA.manager, '王老师');
    assert.equal(studentA.managerColor, '#00B0F0');
    assert.equal(math.slots[0].cellColors?.[0], '#00B0F0');
    // 无学管信息的学生不强行着色
    assert.equal(math.slots[0].cellColors?.[1], '');
  });
});

describe('parseManagerLegend', () => {
  test('从表头学管色块提取图例并过滤表头词', () => {
    const cells: RangeCell[] = [
      { rowFrom: 2, rowTo: 2, colFrom: 1, colTo: 1, cellText: '王老师', cell_background_color: '#FF00FFA6' },
      { rowFrom: 2, rowTo: 2, colFrom: 2, colTo: 2, cellText: '李老师', cell_background_color: '#FFFFFF00' },
      { rowFrom: 2, rowTo: 2, colFrom: 0, colTo: 0, cellText: '学管', cell_background_color: '#FF000000' },
      { rowFrom: 2, rowTo: 2, colFrom: 3, colTo: 3, cellText: '白底老师', cell_background_color: '#FFFFFFFF' },
    ];
    const legend = parseManagerLegend(cells);
    assert.deepEqual(
      legend.map((m) => ({ manager: m.manager, css: m.css })),
      [
        { manager: '王老师', css: '#00FFA6' },
        { manager: '李老师', css: '#FFFF00' },
      ],
    );
    assert.equal(toCssColor('#FFFFFFFF'), '');
  });
});

describe('parseDetailStudents', () => {
  test('解析两段明细并拆开一对二学生，过滤占位文本', () => {
    const cells: RangeCell[] = [
      { rowFrom: 1, rowTo: 1, colFrom: 7, colTo: 7, cellText: '王老师' },
      { rowFrom: 1, rowTo: 1, colFrom: 9, colTo: 9, cellText: '一对二 甲+乙' },
      { rowFrom: 1, rowTo: 1, colFrom: 11, colTo: 11, cellText: '高二' },
      { rowFrom: 1, rowTo: 1, colFrom: 12, colTo: 12, cellText: '一中' },
      { rowFrom: 2, rowTo: 2, colFrom: 9, colTo: 9, cellText: '1-基础' },
      { rowFrom: 2, rowTo: 2, colFrom: 11, colTo: 11, cellText: '高一' },
      { rowFrom: 3, rowTo: 3, colFrom: 42, colTo: 42, cellText: '李老师' },
      { rowFrom: 3, rowTo: 3, colFrom: 46, colTo: 46, cellText: '丙' },
      { rowFrom: 3, rowTo: 3, colFrom: 47, colTo: 47, cellText: '初一' },
      { rowFrom: 3, rowTo: 3, colFrom: 35, colTo: 35, cellText: '三鑫' },
    ];
    const list = parseDetailStudents(cells);
    const byName = new Map(list.map((s) => [s.name, s]));
    assert.equal(byName.get('甲')?.manager, '王老师');
    assert.equal(byName.get('甲')?.school, '一中');
    assert.equal(byName.get('乙')?.grade, '高二');
    assert.equal(byName.get('丙')?.manager, '李老师');
    assert.equal(byName.get('丙')?.school, '三鑫');
    assert.ok(!byName.has('1-基础'));
    assert.ok(!byName.has('学生'));
  });
});

describe('resolveKdocsCli', () => {
  test('候选列表里第一个存在的可执行文件胜出', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdocs-cli-test-'));
    const cliPath = path.join(dir, 'kdocs-cli');
    fs.writeFileSync(cliPath, '#!/bin/sh\nexit 0\n');
    fs.chmodSync(cliPath, 0o755);
    try {
      const cli = resolveKdocsCli([path.join(dir, 'missing'), cliPath]);
      assert.equal(cli, cliPath);
      assert.ok(fs.existsSync(cli), '解析路径应存在：' + cli);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('没有任何候选存在时抛清晰的中文错误', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdocs-cli-test-'));
    const missing = path.join(dir, 'kdocs-cli');
    try {
      assert.throws(
        () => resolveKdocsCli([missing]),
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          return message.includes('kdocs-cli 不存在') && message.includes(missing);
        },
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('resolveFileIdFromUrl', () => {
  function makeFakeCli(dir: string, stdout: string, exitCode = 0): string {
    const cliPath = path.join(dir, 'kdocs-cli');
    const escaped = stdout.replace(/'/g, "'\\''");
    fs.writeFileSync(cliPath, '#!/bin/sh\nprintf %s ' + "'" + escaped + "'\nexit " + exitCode + '\n');
    fs.chmodSync(cliPath, 0o755);
    return cliPath;
  }

  test('用文档链接反查 file_id', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdocs-cli-test-'));
    try {
      const cliPath = makeFakeCli(dir, JSON.stringify({ id: 'FILE_123', name: 'demo.ksheet' }));
      const fileId = await resolveFileIdFromUrl('https://www.kdocs.cn/l/demo', [cliPath]);
      assert.equal(fileId, 'FILE_123');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('链接解析不到 id 时报错', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdocs-cli-test-'));
    try {
      const cliPath = makeFakeCli(dir, JSON.stringify({ name: 'demo.ksheet' }));
      await assert.rejects(
        () => resolveFileIdFromUrl('https://www.kdocs.cn/l/demo', [cliPath]),
        /未能从文档链接解析 file_id/,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('空链接直接报错', async () => {
    await assert.rejects(() => resolveFileIdFromUrl('  '), /文档链接为空/);
  });
});

describe('explainKdocsCliFailure', () => {
  test('401 未授权：stderr 里的 JSON 被解析成可操作的中文提示', () => {
    const err = {
      stderr: '{"code":401,"message":"Unauthorized","http_status":401,"tool":"sheet.get_range_data"}\n',
      stdout: '',
    };
    const msg = explainKdocsCliFailure(err);
    assert.ok(msg.includes('未授权'), msg);
    assert.ok(msg.includes('401'), msg);
    assert.ok(msg.includes('KINGSOFT_DOCS_TOKEN'), msg);
    assert.ok(msg.includes('kdocs.cn/latest'), msg);
  });

  test('非 401 失败：保留原始输出便于排查', () => {
    const msg = explainKdocsCliFailure({ stderr: 'boom: something odd', stdout: '' });
    assert.ok(msg.includes('kdocs-cli 调用失败'), msg);
    assert.ok(msg.includes('boom'), msg);
  });
});

describe('redactWinterConfigs', () => {
  const configs = [
    {
      stage: 'winter',
      name: '寒假课表',
      fileId: 'FILE_SECRET_ID',
      sheetId: 1,
      docUrl: 'https://www.kdocs.cn/l/secret-link',
      enabled: true,
    },
  ];

  test('管理员拿到完整配置', () => {
    const out = redactWinterConfigs(configs, true);
    assert.equal(out[0].fileId, 'FILE_SECRET_ID');
    assert.equal(out[0].docUrl, 'https://www.kdocs.cn/l/secret-link');
  });

  test('普通用户拿不到 fileId 与文档链接', () => {
    const out = redactWinterConfigs(configs, false);
    assert.equal(out[0].fileId, '');
    assert.equal(out[0].docUrl, undefined);
    assert.equal(out[0].name, '寒假课表');
  });
});

describe('saveWinterConfigs', () => {
  initRenewalDb();

  test('fileId 可留空，只要填了文档链接（同步时自动解析）', () => {
    const saved = saveWinterConfigs(9001, [
      {
        stage: 'spring',
        name: '春季课表',
        fileId: '',
        sheetId: 1,
        docUrl: 'https://www.kdocs.cn/l/abc',
        enabled: true,
      },
    ]);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].stage, 'spring');
    assert.equal(saved[0].docUrl, 'https://www.kdocs.cn/l/abc');
    assert.equal(saved[0].fileId, '');
  });

  test('fileId 与文档链接都为空时报错', () => {
    assert.throws(
      () => saveWinterConfigs(9002, [{ stage: 'spring', name: '春季课表', fileId: '', sheetId: 1, enabled: true }]),
      /file_id 不能为空/,
    );
  });

  test('保存多个阶段后都能读回（多课表记忆在库）', () => {
    saveWinterConfigs(9003, [
      { stage: 'winter', name: '寒假课表', fileId: '', sheetId: 1, docUrl: 'https://www.kdocs.cn/l/a', enabled: true },
      { stage: 'spring', name: '春季课表', fileId: '', sheetId: 2, docUrl: 'https://www.kdocs.cn/l/b', enabled: true },
    ]);
    const back = getWinterConfigs(9003);
    assert.deepEqual(
      back.map((c) => c.stage),
      ['spring', 'winter'],
    );
    assert.equal(back.find((c) => c.stage === 'spring')?.sheetId, 2);
  });
});
