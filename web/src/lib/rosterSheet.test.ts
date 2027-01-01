import { describe, expect, it } from 'vitest';
import {
  UNRENEWED_EMPHASIS,
  UNRENEWED_NUMERIC,
  UNRENEWED_ROW_LIMIT,
  UNRENEWED_SHEET_HEADERS,
  UNRENEWED_TOTAL_LIMIT,
  buildUnrenewedSheet,
  unrenewedRowCells,
  unrenewedSheetFilename,
  ROSTER_EMPHASIS,
  ROSTER_NUMERIC,
  ROSTER_ROW_LIMIT,
  ROSTER_SHEET_HEADERS,
  ROSTER_TOTAL_LIMIT,
  buildRosterSheet,
  rosterRowCells,
  rosterSheetFilename,
} from './rosterSheet';
import type { StudentRosterRow } from './dailyRenewal';
import type { RateStudentRow } from './renewal';

function rate(overrides: Partial<RateStudentRow> = {}): RateStudentRow {
  return {
    studentId: 'S001',
    studentName: '甲',
    managerName: '学管乙',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 100,
    classLast1: 0,
    classLast2: 2,
    renewed: false,
    sourceRow: 1,
    ...overrides,
  };
}

function row(overrides: Partial<StudentRosterRow> = {}): StudentRosterRow {
  return {
    manager: '学管乙',
    studentName: '甲',
    studentId: 'S001',
    grade: '初二',
    renewTime: '2026-12-01 09:00:00',
    date: '2026-12-01',
    weekday: '周二',
    renewed: true,
    note: '',
    ...overrides,
  };
}

describe('rosterSheet 续生名单图片版', () => {
  it('一行名单映射成 7 列：空姓名/ID/年级用 — 占位，续费状态用文字，没归属日期也显示 —', () => {
    expect(ROSTER_SHEET_HEADERS).toEqual(['学生', '学生ID', '年级', '续费状态', '续费时间', '归属日', '备注']);
    expect(ROSTER_NUMERIC).toEqual([]);
    expect(ROSTER_EMPHASIS).toBe(6);
    expect(rosterRowCells(row())).toEqual([
      '甲',
      'S001',
      '初二',
      '已续费',
      '2026-12-01 09:00:00',
      '2026-12-01 周二',
      '',
    ]);
    expect(
      rosterRowCells(
        row({ studentName: '', studentId: '', grade: '', renewTime: '', date: '', weekday: '', note: '没有续费时间' }),
      ),
    ).toEqual(['—', '—', '—', '已续费', '—', '—', '没有续费时间']);
    expect(rosterRowCells(row({ renewed: false, renewTime: '', date: '', weekday: '', note: '未续费' }))).toEqual([
      '甲',
      'S001',
      '初二',
      '未续费',
      '—',
      '—',
      '未续费',
    ]);
  });

  it('按学管分块：块顺序跟名单走，块内行原样保留；块头写人数、有备注的条数，未续费不计入「有备注」', () => {
    const rows = [
      row({ manager: '学管乙', studentName: '甲', date: '2026-12-01' }),
      row({ manager: '沈老师', studentName: '丁', date: '2026-12-01' }),
      row({ manager: '学管乙', studentName: '己', date: '', weekday: '', renewTime: '', note: '没有续费时间' }),
      row({
        manager: '学管乙',
        studentName: '丙',
        date: '',
        weekday: '',
        renewTime: '',
        renewed: false,
        note: '未续费',
      }),
      row({ manager: '', studentName: '辛', date: '', weekday: '', renewTime: '', renewed: false, note: '未续费' }),
    ];
    const sheet = buildRosterSheet({
      rows,
      title: '学管乙 · 续费名单',
      filterText: '学管下钻 · 搜「甲」',
      generatedAt: '2026-12-26 10:00',
    });
    expect(sheet.headers).toEqual(ROSTER_SHEET_HEADERS);
    expect(sheet.numericColumns).toEqual([]);
    expect(sheet.emphasisColumn).toBe(6);
    expect(sheet.title).toBe('学管乙 · 续费名单');
    // 5 人 / 3 位学管 / 有备注 1（未续费不算「有备注」）
    expect(sheet.subtitle).toBe('5 人 / 3 位学管 / 有备注 1 · 学管下钻 · 搜「甲」');
    // 学管顺序按首次出现：学管乙 → 沈老师 → 未分配
    expect(sheet.sections.map((section) => section.heading)).toEqual(['学管乙', '沈老师', '未分配']);
    const first = sheet.sections[0];
    expect(first.subheading).toBe('3 人 · 未续费 1 · 有备注 1');
    expect(first.rows.map((cells) => cells[0])).toEqual(['甲', '己', '丙']);
    expect(first.rows[1][6]).toBe('没有续费时间');
    expect(first.rows[2][6]).toBe('未续费');
    expect(first.overflow).toBe(0);
    expect(first.headers).toEqual(ROSTER_SHEET_HEADERS);
    expect(first.numericColumns).toEqual([]);
    expect(first.emphasisColumn).toBe(6);
    expect(sheet.sections[1].subheading).toBe('1 人');
    expect(sheet.sections[2].subheading).toBe('1 人 · 未续费 1');
    expect(sheet.footer).toContain('归属日 = 续费时间落到统计月的日期');
    expect(sheet.footer).toContain('生成于 2026-12-26 10:00。');
    expect(sheet.footer).not.toContain('没画进来');
  });

  it('超过每块上限或整张图上限的行不画，写明还有多少人没画进来，并提示用 CSV', () => {
    const rows = [
      row({ studentName: '甲' }),
      row({ studentName: '乙' }),
      row({ studentName: '丙' }),
      row({ manager: '沈老师', studentName: '丁' }),
      row({ manager: '沈老师', studentName: '戊' }),
    ];
    const sheet = buildRosterSheet({ rows, title: 't', rowLimit: 2, totalLimit: 3, generatedAt: '2026-12-26 10:00' });
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['甲', '乙']);
    expect(sheet.sections[0].overflow).toBe(1);
    expect(sheet.sections[1].rows.map((cells) => cells[0])).toEqual(['丁']);
    expect(sheet.sections[1].overflow).toBe(1);
    // 3 行画进图，2 行没画进来
    expect(sheet.footer).toContain('另有 2 人没画进来');
    expect(sheet.footer).toContain('整张图最多 3 行');
    expect(sheet.footer).toContain('完整名单用「导出 CSV」');
  });

  it('整张图名额用完后剩下的学管整块跳过，数量仍计入没画进来', () => {
    const rows = [
      row({ manager: '学管乙', studentName: '甲' }),
      row({ manager: '沈老师', studentName: '丁' }),
      row({ manager: '沈老师', studentName: '戊' }),
    ];
    const sheet = buildRosterSheet({ rows, title: 't', totalLimit: 1, rowLimit: 10 });
    expect(sheet.sections).toHaveLength(1);
    expect(sheet.sections[0].heading).toBe('学管乙');
    expect(sheet.footer).toContain('另有 2 人没画进来');
    expect(sheet.footer).toContain('整张图最多 1 行');
  });

  it('默认上限：每块 45 行、整张图 120 行', () => {
    expect(ROSTER_ROW_LIMIT).toBe(45);
    expect(ROSTER_TOTAL_LIMIT).toBe(120);
    const many = Array.from({ length: 60 }, (_, index) => row({ studentName: '学生' + index, studentId: 'S' + index }));
    const one = buildRosterSheet({ rows: many, title: 't' });
    expect(one.sections[0].rows).toHaveLength(45);
    expect(one.sections[0].overflow).toBe(15);
    expect(one.footer).toContain('另有 15 人没画进来');
  });

  it('空名单也能产出空 sheet（不崩）', () => {
    const sheet = buildRosterSheet({ rows: [], title: '空', generatedAt: '2026-12-26 10:00' });
    expect(sheet.sections).toEqual([]);
    expect(sheet.subtitle).toBe('0 人 / 0 位学管');
    expect(sheet.footer).not.toContain('没画进来');
  });

  it('图片文件名：当月已续名单-月[-学管].png，非法字符替换成下划线', () => {
    expect(rosterSheetFilename('2026-12')).toBe('当月已续名单-2026-12.png');
    expect(rosterSheetFilename('2026-12', '学管乙')).toBe('当月已续名单-2026-12-学管乙.png');
    expect(rosterSheetFilename('2026/12', 'a/b:c')).toBe('当月已续名单-2026_12-a_b_c.png');
    expect(rosterSheetFilename('2026-12', null, 'date')).toBe('当月已续名单-按日期-2026-12.png');
    expect(rosterSheetFilename('2026-12', '学管乙', 'date')).toBe('当月已续名单-按日期-2026-12-学管乙.png');
  });
});

describe('rosterSheet 按日期分块', () => {
  it('有归属日的按日期升序成块，块头是「日期 星期」；没有日期的进「未归日」并垫底、按备注计数', () => {
    const rows = [
      row({ studentName: '己', date: '', weekday: '', renewTime: '', note: '没有续费时间' }),
      row({ studentName: '丙', date: '2026-12-03', weekday: '周四' }),
      row({ studentName: '甲', date: '2026-12-01', weekday: '周二' }),
      row({ studentName: '乙', date: '2026-12-01', weekday: '周二', manager: '沈老师' }),
      row({ studentName: '戊', date: '', weekday: '', renewTime: '2026-11-30 10:00:00', note: '不在本月' }),
      row({ studentName: '丁', date: '', weekday: '', renewTime: '', note: '没有续费时间' }),
    ];
    const sheet = buildRosterSheet({ rows, title: '按日期', groupBy: 'date', generatedAt: '2026-12-26 10:00' });
    expect(sheet.sections.map((section) => section.heading)).toEqual(['2026-12-01 周二', '2026-12-03 周四', '未归日']);
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['甲', '乙']);
    expect(sheet.sections[0].subheading).toBe('2 人');
    expect(sheet.sections[1].rows.map((cells) => cells[0])).toEqual(['丙']);
    const undated = sheet.sections[2];
    expect(undated.rows.map((cells) => cells[0])).toEqual(['己', '戊', '丁']);
    expect(undated.subheading).toBe('3 人 · 没有续费时间 2 · 不在本月 1');
    // 6 人 / 3 块（2 个日期 + 未归日）/ 未归日 3 / 有备注 3
    expect(sheet.subtitle).toBe('6 人 / 3 个日期 / 未归日 3 · 有备注 3');
    expect(sheet.footer).toContain('有归属日的按日期升序成块');
    expect(sheet.sections[0].numericColumns).toEqual([]);
  });

  it('日期分块同样受每块与整张图上限约束，超出的行算进没画进来', () => {
    const rows = [
      row({ studentName: '甲', date: '2026-12-01', weekday: '周二' }),
      row({ studentName: '乙', date: '2026-12-01', weekday: '周二' }),
      row({ studentName: '丙', date: '2026-12-02', weekday: '周三' }),
    ];
    const sheet = buildRosterSheet({ rows, title: 't', groupBy: 'date', rowLimit: 1, totalLimit: 2 });
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['甲']);
    expect(sheet.sections[0].overflow).toBe(1);
    expect(sheet.sections[1].rows.map((cells) => cells[0])).toEqual(['丙']);
    expect(sheet.footer).toContain('另有 1 人没画进来');
  });
});

describe('rosterSheet 未续费催办清单', () => {
  it('行映射：空字段用 —，上 1 月课消写数字，在读天数四舍五入', () => {
    expect(UNRENEWED_SHEET_HEADERS).toEqual(['学生', '学生ID', '年级', '课消产品', '上1月课消', '在读天数']);
    expect(UNRENEWED_NUMERIC).toEqual([4, 5]);
    expect(UNRENEWED_EMPHASIS).toBe(4);
    expect(UNRENEWED_ROW_LIMIT).toBe(45);
    expect(UNRENEWED_TOTAL_LIMIT).toBe(120);
    expect(unrenewedRowCells(rate())).toEqual(['甲', 'S001', '初二', '1对1', '0', '100']);
    expect(
      unrenewedRowCells(
        rate({ studentName: '', studentId: '', grade: '', courseProduct: '', classLast1: 2, enrollDays: 12.6 }),
      ),
    ).toEqual(['—', '—', '—', '—', '2', '13']);
    expect(unrenewedRowCells(rate({ enrollDays: null }))[5]).toBe('—');
  });

  it('按学管分块：学管顺序跟 managerOrder，块内课消少的在前、同档在读天数多的在前', () => {
    const rows = [
      rate({ studentName: '甲', managerName: '沈老师', classLast1: 0, enrollDays: 50 }),
      rate({ studentName: '乙', managerName: '学管乙', classLast1: 2, enrollDays: 300 }),
      rate({ studentName: '丙', managerName: '学管乙', classLast1: 0, enrollDays: 100 }),
      rate({ studentName: '丁', managerName: '学管乙', classLast1: 0, enrollDays: 200 }),
      rate({ studentName: '戊', managerName: '学管乙', classLast1: 2, enrollDays: 400 }),
    ];
    const sheet = buildUnrenewedSheet({
      rows,
      title: '催办',
      managerOrder: ['学管乙', '沈老师', '不存在的学管'],
      filterText: '只看学管：学管乙',
      generatedAt: '2026-12-26 10:00',
    });
    expect(sheet.sections.map((section) => section.heading)).toEqual(['学管乙', '沈老师']);
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['丁', '丙', '戊', '乙']);
    expect(sheet.sections[0].subheading).toBe('4 人 · 上1月未消 2');
    expect(sheet.sections[1].subheading).toBe('1 人 · 上1月未消 1');
    expect(sheet.subtitle).toBe('5 人 / 2 位学管 / 上1月未消 3 · 只看学管：学管乙');
    expect(sheet.numericColumns).toEqual([4, 5]);
    expect(sheet.emphasisColumn).toBe(4);
    expect(sheet.footer).toContain('只作催办参考');
    expect(sheet.footer).toContain('生成于 2026-12-26 10:00。');
  });

  it('空学管归「未分配」垫底；整张图名额用完后写明还有多少人没画进来', () => {
    const rows = [
      rate({ studentName: '甲', managerName: '学管乙' }),
      rate({ studentName: '乙', managerName: '' }),
      rate({ studentName: '丙', managerName: '沈老师' }),
    ];
    const sheet = buildUnrenewedSheet({
      rows,
      title: '催办',
      managerOrder: ['学管乙', '沈老师'],
      totalLimit: 1,
      rowLimit: 10,
    });
    expect(sheet.sections).toHaveLength(1);
    expect(sheet.footer).toContain('另有 2 人没画进来');
    expect(sheet.footer).toContain('整张图最多 1 行');
    const all = buildUnrenewedSheet({ rows, title: '催办', managerOrder: ['学管乙', '沈老师'] });
    expect(all.sections.map((section) => section.heading)).toEqual(['学管乙', '沈老师', '未分配']);
  });

  it('图片文件名：未续费催办清单-月[-学管].png', () => {
    expect(unrenewedSheetFilename('2026-12')).toBe('未续费催办清单-2026-12.png');
    expect(unrenewedSheetFilename('2026-12', '学管乙')).toBe('未续费催办清单-2026-12-学管乙.png');
    expect(unrenewedSheetFilename('2026/12', 'a/b')).toBe('未续费催办清单-2026_12-a_b.png');
  });
});
