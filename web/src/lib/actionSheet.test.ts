import { describe, expect, it } from 'vitest';
import { actionRowCells, actionSheetFilename, buildActionSheet } from './actionSheet';
import type { ActionListItem } from './renewalActionList';

function item(over: Partial<ActionListItem>): ActionListItem {
  return {
    key: 'k', kind: 'unrenewed', studentKey: 'S1', studentName: '张三', studentId: 'S001', owner: '郑淼林', grade: '初三',
    subject: '数学', remainingHours: 4.5, planHours: null, afterHours: null, studentStatus: '在读',
    alsoOther: false, rank: 1, riskReason: '续生率未续', advice: '联系家长', ...over,
  };
}

describe('actionSheet', () => {
  it('一条行动一行，排课课时与剩余课时都按小时格式化', () => {
    expect(actionRowCells(item({}))).toEqual(['重点', '张三', '初三', '续生未续', '数学', '4.5h', '—', '续生率未续 → 联系家长']);
    expect(actionRowCells(item({ kind: 'hours', rank: 0, planHours: 2 }))[5]).toBe('4.5h');
    expect(actionRowCells(item({ subject: null, kind: 'unrenewed' }))[4]).toBe('产品未填');
  });

  it('按学管分块，紧急多的学管在前；块内保持页面顺序', () => {
    const rows = [
      item({ key: 'a1', studentKey: 'S1', studentName: '张三', owner: '郑淼林', rank: 1 }),
      item({ key: 'a2', studentKey: 'S2', studentName: '李四', owner: '郑淼林', rank: 0 }),
      item({ key: 'b1', studentKey: 'S3', studentName: '王五', owner: '林碧桃', rank: 1 }),
      item({ key: 'b2', studentKey: 'S4', studentName: '赵六', owner: '林碧桃', rank: 1 }),
    ];
    const sheet = buildActionSheet({ date: '2026-12-25', items: rows, generatedAt: '2026-12-25 10:00' });
    expect(sheet.sections.map(section => section.heading)).toEqual(['郑淼林', '林碧桃']);
    expect(sheet.sections[0].subheading).toBe('2 条 · 2 名学生 · 紧急 1');
    expect(sheet.sections[0].rows.map(row => row[1])).toEqual(['张三', '李四']);
    expect(sheet.subtitle).toContain('4 条 / 4 名学生 / 2 位学管');
  });

  it('每块 8 条、整张 40 条封顶，页脚写清还有多少没画进来', () => {
    const rows = Array.from({ length: 6 }, (_, owner) => Array.from({ length: 10 }, (_, index) =>
      item({ key: owner + '-' + index, studentKey: 'S' + owner + index, studentName: '学生' + owner + index, owner: '学管' + owner }))).flat();
    const sheet = buildActionSheet({ date: '2026-12-25', items: rows });
    expect(sheet.sections).toHaveLength(5);
    expect(sheet.sections.every(section => section.rows.length === 8 && section.overflow === 2)).toBe(true);
    expect(sheet.footer).toContain('另有 20 条没画进来');
  });

  it('文件名带日期，筛选后加后缀；学管为空归「未分配学管」', () => {
    expect(actionSheetFilename('2026-12-25')).toBe('今日行动-2026-12-25.png');
    expect(actionSheetFilename('2026-12-25', '筛选后')).toBe('今日行动-2026-12-25-筛选后.png');
    const sheet = buildActionSheet({ date: '2026-12-25', items: [item({ owner: '  ' })] });
    expect(sheet.sections[0].heading).toBe('未分配学管');
  });
});
