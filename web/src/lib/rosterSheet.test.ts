import { describe, expect, it } from 'vitest';
import {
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

function row(overrides: Partial<StudentRosterRow> = {}): StudentRosterRow {
  return {
    manager: '郑淼林',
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
    expect(rosterRowCells(row())).toEqual(['甲', 'S001', '初二', '已续费', '2026-12-01 09:00:00', '2026-12-01 周二', '']);
    expect(rosterRowCells(row({ studentName: '', studentId: '', grade: '', renewTime: '', date: '', weekday: '', note: '没有续费时间' })))
      .toEqual(['—', '—', '—', '已续费', '—', '—', '没有续费时间']);
    expect(rosterRowCells(row({ renewed: false, renewTime: '', date: '', weekday: '', note: '未续费' })))
      .toEqual(['甲', 'S001', '初二', '未续费', '—', '—', '未续费']);
  });

  it('按学管分块：块顺序跟名单走，块内行原样保留；块头写人数、有备注的条数，未续费不计入「有备注」', () => {
    const rows = [
      row({ manager: '郑淼林', studentName: '甲', date: '2026-12-01' }),
      row({ manager: '林碧桃', studentName: '丁', date: '2026-12-01' }),
      row({ manager: '郑淼林', studentName: '己', date: '', weekday: '', renewTime: '', note: '没有续费时间' }),
      row({ manager: '郑淼林', studentName: '丙', date: '', weekday: '', renewTime: '', renewed: false, note: '未续费' }),
      row({ manager: '', studentName: '辛', date: '', weekday: '', renewTime: '', renewed: false, note: '未续费' }),
    ];
    const sheet = buildRosterSheet({
      rows,
      title: '郑淼林 · 续费名单',
      filterText: '学管下钻 · 搜「甲」',
      generatedAt: '2026-12-26 10:00',
    });
    expect(sheet.headers).toEqual(ROSTER_SHEET_HEADERS);
    expect(sheet.numericColumns).toEqual([]);
    expect(sheet.emphasisColumn).toBe(6);
    expect(sheet.title).toBe('郑淼林 · 续费名单');
    // 5 人 / 3 位学管 / 有备注 1（未续费不算「有备注」）
    expect(sheet.subtitle).toBe('5 人 / 3 位学管 / 有备注 1 · 学管下钻 · 搜「甲」');
    // 学管顺序按首次出现：郑淼林 → 林碧桃 → 未分配
    expect(sheet.sections.map(section => section.heading)).toEqual(['郑淼林', '林碧桃', '未分配']);
    const first = sheet.sections[0];
    expect(first.subheading).toBe('3 人 · 未续费 1 · 有备注 1');
    expect(first.rows.map(cells => cells[0])).toEqual(['甲', '己', '丙']);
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
      row({ studentName: '甲' }), row({ studentName: '乙' }), row({ studentName: '丙' }),
      row({ manager: '林碧桃', studentName: '丁' }), row({ manager: '林碧桃', studentName: '戊' }),
    ];
    const sheet = buildRosterSheet({ rows, title: 't', rowLimit: 2, totalLimit: 3, generatedAt: '2026-12-26 10:00' });
    expect(sheet.sections[0].rows.map(cells => cells[0])).toEqual(['甲', '乙']);
    expect(sheet.sections[0].overflow).toBe(1);
    expect(sheet.sections[1].rows.map(cells => cells[0])).toEqual(['丁']);
    expect(sheet.sections[1].overflow).toBe(1);
    // 3 行画进图，2 行没画进来
    expect(sheet.footer).toContain('另有 2 人没画进来');
    expect(sheet.footer).toContain('整张图最多 3 行');
    expect(sheet.footer).toContain('完整名单用「导出 CSV」');
  });

  it('整张图名额用完后剩下的学管整块跳过，数量仍计入没画进来', () => {
    const rows = [row({ manager: '郑淼林', studentName: '甲' }), row({ manager: '林碧桃', studentName: '丁' }), row({ manager: '林碧桃', studentName: '戊' })];
    const sheet = buildRosterSheet({ rows, title: 't', totalLimit: 1, rowLimit: 10 });
    expect(sheet.sections).toHaveLength(1);
    expect(sheet.sections[0].heading).toBe('郑淼林');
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
    expect(rosterSheetFilename('2026-12', '郑淼林')).toBe('当月已续名单-2026-12-郑淼林.png');
    expect(rosterSheetFilename('2026/12', 'a/b:c')).toBe('当月已续名单-2026_12-a_b_c.png');
  });
});