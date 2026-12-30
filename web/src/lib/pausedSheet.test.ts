import { describe, expect, it } from 'vitest';
import { buildPausedSheet, pausedRowCells, pausedSheetFilename } from './pausedSheet';
import type { PausedStudents, PausedUnitRow } from './renewal';

function unit(overrides: Partial<PausedUnitRow> & { key: string; studentName: string }): PausedUnitRow {
  return {
    studentId: 'STU' + overrides.key,
    grade: null,
    manager: null,
    managerNo: null,
    subject: '数学',
    group: '数学组',
    productType: '一对一',
    remainingHours: 0,
    studentRemainingHours: 0,
    studentStatus: '停课',
    pausedSource: 'subject',
    stopStartDate: null,
    pausedDays: null,
    lastChargedDate: null,
    idleDays: null,
    lastPlanWeekStart: null,
    lastPlanHours: null,
    tier: 'unknown',
    conflict: false,
    ...overrides,
  };
}

const DATA: PausedStudents = {
  rows: [
    unit({
      key: 'a',
      studentName: '陈致文',
      grade: '高二',
      manager: '林家琪',
      subject: '语文',
      group: '文科组',
      remainingHours: 259.6,
      pausedDays: 123,
      tier: 'high',
    }),
    unit({
      key: 'b',
      studentName: '李梓霖',
      grade: '初三',
      manager: '郑淼林',
      remainingHours: 77,
      pausedDays: 101,
      lastChargedDate: '2026-12-13',
      lastPlanWeekStart: '2026-12-07',
      lastPlanHours: 2,
      tier: 'high',
      conflict: true,
    }),
    unit({
      key: 'c',
      studentName: '吴沐雨',
      manager: null,
      subject: '（整生停课）',
      group: '未归类科组',
      remainingHours: 1.82,
      pausedSource: 'student',
    }),
  ],
  totals: { units: 3, students: 3, hours: 338.42, withStopDate: 2, over30Days: 2, over30Hours: 336.6 },
  meta: {
    snapshotDate: '2026-12-18',
    balanceSnapshot: '2026-12-18',
    stopEvents: 595,
    lastChargedRows: 259,
    registerPausedStudents: 116,
    registerPausedHours: 3425.5,
    note: '有 95 个停课科次查不到停课事件',
  },
};

describe('pausedSheet', () => {
  it('一行一个停课科次：停课天数带「天」，查不到写破折号，需核对的写在最后一列', () => {
    expect(pausedRowCells(DATA.rows[0])).toEqual([
      '陈致文',
      '高二',
      '语文',
      '文科组',
      '259.6h',
      '123 天',
      '—',
      '—',
      '',
    ]);
    expect(pausedRowCells(DATA.rows[1])).toEqual([
      '李梓霖',
      '初三',
      '数学',
      '数学组',
      '77.0h',
      '101 天',
      '2026-12-13',
      '2026-12-07 2.0h',
      '近两周有课',
    ]);
  });

  it('按学管分块，块内按剩余课时降序，块按压着的小时数降序；没学管的归「未分配」', () => {
    const sheet = buildPausedSheet({ data: DATA, generatedAt: '2026-12-25 09:00' });
    expect(sheet.title).toBe('停课复课清单');
    expect(sheet.subtitle).toBe('余额快照 2026-12-18 · 3 个停课科次 / 3 名学生 · 压着 338.4h · 超 30 天 2 个');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['林家琪', '郑淼林', '未分配']);
    expect(sheet.sections[0].subheading).toBe('1 个科次 · 259.6h');
    expect(sheet.sections[1].subheading).toBe('1 个科次 · 77.0h · 含需先核对');
    expect(sheet.sections[2].rows[0][2]).toBe('（整生停课）');
    expect(sheet.sections[0].headers).toEqual([
      '学生',
      '年级',
      '科目',
      '科组',
      '剩余课时',
      '停课天数',
      '最近课消',
      '最近排课',
      '需先核对',
    ]);
    expect(sheet.sections[0].numericColumns).toEqual([4, 5]);
    expect(sheet.sections[0].emphasisColumn).toBe(4);
    expect(sheet.footer).toContain('查不到写「—」而不是按快照日期倒推');
    expect(sheet.footer).toContain('生成于 2026-12-25 09:00');
  });

  it('传入筛选后的行就只画这些，单块超页记溢出', () => {
    const sheet = buildPausedSheet({ data: DATA, rows: [DATA.rows[1]], filterText: '只看超 30 天', rowLimit: 1 });
    expect(sheet.subtitle).toContain('只看超 30 天 · 1 个停课科次 / 1 名学生 · 压着 77.0h');
    expect(sheet.sections).toHaveLength(1);
    expect(sheet.sections[0].overflow).toBe(0);
  });

  it('学管多到画不下时按课时从多到少截断，剩下多少写进页脚', () => {
    const managers = ['A', 'B', 'C', 'D', 'E', 'F'];
    const rows = managers.flatMap((manager, index) =>
      Array.from({ length: 10 }, (_, offset) =>
        unit({
          key: manager + offset,
          studentName: manager + offset,
          manager,
          remainingHours: 100 - index * 10 - offset,
        }),
      ),
    );
    const sheet = buildPausedSheet({ data: { ...DATA, rows } });
    // 每块最多 8 行、整张图最多 40 行：前 5 位学管占满，第 6 位整块交给 CSV
    expect(sheet.sections.map((section) => section.heading)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(sheet.sections.reduce((sum, section) => sum + section.rows.length, 0)).toBe(40);
    // 每位学管 10 个科次只画前 8 个（共 10 个没画），第 6 位学管整块 10 个也没画
    expect(sheet.footer).toContain('另有 20 个科次没画进来');
  });

  it('文件名带快照日期与筛选范围', () => {
    expect(pausedSheetFilename('2026-12-18')).toBe('停课复课清单-2026-12-18.png');
    expect(pausedSheetFilename(null, '只看需核对')).toBe('停课复课清单-最新-只看需核对.png');
  });
});
