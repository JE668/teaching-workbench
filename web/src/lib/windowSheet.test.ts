import { describe, expect, it } from 'vitest';
import { buildWindowSheet, windowRowCells, windowSheetFilename } from './windowSheet';
import type { RenewalWindowRow } from './renewal';

function row(over: Partial<RenewalWindowRow>): RenewalWindowRow {
  return {
    studentName: '张三',
    studentId: 'S001',
    grade: '初三',
    school: '一中',
    subject: '数学',
    studentStatus: '在读',
    subjectStatus: '在读',
    manager: '学管乙',
    managerNo: 'X1',
    remainingHours: 4,
    stopDate: null,
    firstEnrollDate: '2025-03-01',
    ...over,
  };
}

describe('windowSheet', () => {
  it('一行一个科次，剩余课时带 h，空字段给破折号', () => {
    expect(windowRowCells(row({}))).toEqual(['张三', '初三', '数学', '4h', '在读', '—', '2025-03-01', '学管乙']);
    expect(windowRowCells(row({ remainingHours: 7.25 }))[3]).toBe('7.3h');
    expect(windowRowCells(row({ manager: null }))[7]).toBe('未分配学管');
  });

  it('按剩余课时分档，档内升序，空档不出块', () => {
    const sheet = buildWindowSheet({
      rows: [
        row({ studentId: 'S1', studentName: '张三', remainingHours: 3 }),
        row({ studentId: 'S2', studentName: '李四', remainingHours: 0.5 }),
        row({ studentId: 'S3', studentName: '王五', remainingHours: 8 }),
        row({ studentId: 'S4', studentName: '赵六', remainingHours: 30 }),
      ],
    });
    expect(sheet.sections.map((section) => section.heading)).toEqual([
      '≤ 5 课时 · 本周就会结课',
      '5 ~ 10 课时',
      '> 20 课时',
    ]);
    expect(sheet.sections[0].rows.map((cells) => cells[0])).toEqual(['李四', '张三']);
    expect(sheet.sections[0].subheading).toBe('2 个科次 · 2 名学生 · 合计 3.5h');
    expect(sheet.sections[2].heading).toBe('> 20 课时');
  });

  it('每档 12 行、整张 48 行封顶，页脚写清溢出', () => {
    // 20 个科次都落在最紧的一档，才能单独验「每档 12 行」这条上限
    const rows = Array.from({ length: 20 }, (_, index) =>
      row({ studentId: 'S' + index, studentName: '学生' + index, remainingHours: 1 + index * 0.1 }),
    );
    const sheet = buildWindowSheet({ rows });
    expect(sheet.sections[0].rows).toHaveLength(12);
    expect(sheet.sections[0].overflow).toBe(8);
    expect(sheet.footer).toContain('另有 8 个科次没画进来');
    const tight = buildWindowSheet({ rows, rowLimit: 12, totalLimit: 5 });
    expect(tight.sections[0].rows).toHaveLength(5);
    expect(tight.footer).toContain('另有 15 个科次没画进来');
  });

  it('文件名带月份与后缀', () => {
    expect(windowSheetFilename(null)).toBe('续费窗口.png');
    expect(windowSheetFilename('2026-12', '筛选后')).toBe('续费窗口-2026-12-筛选后.png');
  });
});
