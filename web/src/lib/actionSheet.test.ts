import { describe, expect, it } from 'vitest';
import { actionRowCells, actionSheetFilename, buildActionSheet, focusOverviewSection } from './actionSheet';
import type { ActionFocusPlan, ActionListItem } from './renewalActionList';

function item(over: Partial<ActionListItem>): ActionListItem {
  return {
    key: 'k',
    kind: 'unrenewed',
    studentKey: 'S1',
    studentName: '张三',
    studentId: 'S001',
    owner: '学管乙',
    grade: '初三',
    subject: '数学',
    remainingHours: 4.5,
    planHours: null,
    afterHours: null,
    studentStatus: '在读',
    alsoOther: false,
    rank: 1,
    riskReason: '续生率未续',
    advice: '联系家长',
    ...over,
  };
}

describe('actionSheet', () => {
  it('一条行动一行，排课课时与剩余课时都按小时格式化', () => {
    expect(actionRowCells(item({}))).toEqual([
      '重点',
      '张三',
      '初三',
      '续生未续',
      '数学',
      '4.5h',
      '—',
      '续生率未续 → 联系家长',
    ]);
    expect(actionRowCells(item({ kind: 'hours', rank: 0, planHours: 2 }))[5]).toBe('4.5h');
    expect(actionRowCells(item({ subject: null, kind: 'unrenewed' }))[4]).toBe('产品未填');
  });

  it('按学管分块，紧急多的学管在前；块内保持页面顺序', () => {
    const rows = [
      item({ key: 'a1', studentKey: 'S1', studentName: '张三', owner: '学管乙', rank: 1 }),
      item({ key: 'a2', studentKey: 'S2', studentName: '李四', owner: '学管乙', rank: 0 }),
      item({ key: 'b1', studentKey: 'S3', studentName: '王五', owner: '沈老师', rank: 1 }),
      item({ key: 'b2', studentKey: 'S4', studentName: '赵六', owner: '沈老师', rank: 1 }),
    ];
    const sheet = buildActionSheet({ date: '2026-12-25', items: rows, generatedAt: '2026-12-25 10:00' });
    expect(sheet.sections.map((section) => section.heading)).toEqual(['学管乙', '沈老师']);
    expect(sheet.sections[0].subheading).toBe('2 条 · 2 名学生 · 紧急 1');
    expect(sheet.sections[0].rows.map((row) => row[1])).toEqual(['张三', '李四']);
    expect(sheet.subtitle).toContain('4 条 / 4 名学生 / 2 位学管');
  });

  it('每块 8 条、整张 40 条封顶，页脚写清还有多少没画进来', () => {
    const rows = Array.from({ length: 6 }, (_, owner) =>
      Array.from({ length: 10 }, (_, index) =>
        item({
          key: owner + '-' + index,
          studentKey: 'S' + owner + index,
          studentName: '学生' + owner + index,
          owner: '学管' + owner,
        }),
      ),
    ).flat();
    const sheet = buildActionSheet({ date: '2026-12-25', items: rows });
    expect(sheet.sections).toHaveLength(5);
    expect(sheet.sections.every((section) => section.rows.length === 8 && section.overflow === 2)).toBe(true);
    expect(sheet.footer).toContain('另有 20 条没画进来');
  });

  it('今日聚焦总表：每位学管一行带完成度，没排满的在上，合计行按当前范围收人', () => {
    const plan: ActionFocusPlan = {
      quotaPerOwner: 5,
      deferred: 9,
      items: [],
      byOwner: [
        { owner: '学管乙', total: 12, picked: 5, pending: 7 },
        { owner: '沈老师', total: 4, picked: 4, pending: 0 },
        { owner: '学管丙', total: 9, picked: 3, pending: 6 },
      ],
    };
    const section = focusOverviewSection(plan);
    expect(section.heading).toBe('今日聚焦总表 · 谁还没排满、几天能排完');
    // 学管乙与学管丙都没排满，池里余量多的在前；排满的沈老师垫底
    expect(section.rows.map((row) => row[0])).toEqual(['学管乙', '学管丙', '沈老师', '合计']);
    // 排完还需 = 池里余量 ÷ 配额：7 条按每天 5 条要 1.4 天
    expect(section.rows[0]).toEqual(['学管乙', '12', '5', '5', '1.4 天', '7']);
    // 池子被排空的人：今日配额就写他手上实际有的条数，排完还需写「—」而不是 0 天
    expect(section.rows[2]).toEqual(['沈老师', '4', '4', '4', '—', '0']);
    // 合计的天数按全组配额 14 条除池里 13 条，不是把 1.4+1.2 相加
    expect(section.rows[3]).toEqual(['合计', '25', '14', '12', '0.9 天', '13']);
    expect(section.subheading).toBe('3 位学管 · 配额 5 条/人 · 已推 12 条 · 2 位还没排满 · 池里还有 13 条');
    expect(section.headers).toEqual(['学管', '手上待办', '今日配额', '今日已推', '排完还需', '池里余量']);
    expect(section.emphasisColumn).toBe(4);

    // 全部排满时不说「还没排满」
    const full = focusOverviewSection({ ...plan, byOwner: [{ owner: '学管乙', total: 5, picked: 5, pending: 0 }] });
    expect(full.subheading).toContain('全部排满');
  });

  it('总表放在明细块前面；按学管筛选后总表只留这位学管', () => {
    const focus: ActionFocusPlan = {
      quotaPerOwner: 5,
      deferred: 3,
      items: [],
      byOwner: [
        { owner: '学管乙', total: 8, picked: 5, pending: 3 },
        { owner: '沈老师', total: 6, picked: 5, pending: 1 },
      ],
    };
    const rows = [
      item({ key: 'a1', studentKey: 'S1', owner: '学管乙' }),
      item({ key: 'b1', studentKey: 'S2', owner: '沈老师' }),
    ];
    const sheet = buildActionSheet({ date: '2026-12-25', items: rows, focus });
    // 明细块同紧急、同条数时按姓名排：沈老师（lin）在学管乙（zheng）前
    expect(sheet.sections.map((section) => section.heading)).toEqual([
      '今日聚焦总表 · 谁还没排满、几天能排完',
      '沈老师',
      '学管乙',
    ]);
    expect(sheet.sections[0].rows).toHaveLength(3);
    expect(sheet.footer).toContain('第一块是总表：先看谁还没排满');

    const filtered = buildActionSheet({ date: '2026-12-25', items: [rows[0]], focus, filterText: '学管 学管乙' });
    expect(filtered.sections[0].rows.map((row) => row[0])).toEqual(['学管乙', '合计']);
    expect(filtered.sections.map((section) => section.heading)).toEqual([
      '今日聚焦总表 · 谁还没排满、几天能排完',
      '学管乙',
    ]);
  });

  it('文件名带日期，筛选后加后缀；学管为空归「未分配学管」', () => {
    expect(actionSheetFilename('2026-12-25')).toBe('今日行动-2026-12-25.png');
    expect(actionSheetFilename('2026-12-25', '筛选后')).toBe('今日行动-2026-12-25-筛选后.png');
    const sheet = buildActionSheet({ date: '2026-12-25', items: [item({ owner: '  ' })] });
    expect(sheet.sections[0].heading).toBe('未分配学管');
  });
});
