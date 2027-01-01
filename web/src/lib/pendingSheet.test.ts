import { describe, expect, it } from 'vitest';
import { buildPendingSheet, PENDING_HEADERS, unitOf } from './pendingSheet';
import type { OpsTeachingUnfinishedItem } from './operations';

function item(
  overrides: Partial<OpsTeachingUnfinishedItem> & Pick<OpsTeachingUnfinishedItem, 'student' | 'missing'>,
): OpsTeachingUnfinishedItem {
  return {
    model: 'feedback',
    label: '课堂反馈',
    group: '数学组',
    campus: '示例学习中心',
    teacher: '钱老师',
    subject: '数学',
    date: '2026-12-17',
    state: '待完成',
    must: overrides.missing,
    done: 0,
    ...overrides,
  };
}

describe('未完成清单图片版排版', () => {
  it('按校区 / 科组 / 老师取单位，缺校区归到未标注校区', () => {
    const withCampus = item({ student: '甲', missing: 2 });
    const noCampus = item({ student: '乙', missing: 1, campus: undefined });
    expect(unitOf(withCampus, 'campus')).toBe('示例学习中心');
    expect(unitOf(noCampus, 'campus')).toBe('未标注校区');
    expect(unitOf(noCampus, 'group')).toBe('数学组');
    expect(unitOf(noCampus, 'teacher')).toBe('钱老师');
    expect(unitOf({ ...noCampus, teacher: '' }, 'teacher')).toBe('—');
  });

  it('块按缺口降序，块内先列欠得多的；标题和页脚写清口径与截断', () => {
    const sheet = buildPendingSheet({
      items: [
        item({ student: '甲', missing: 3, teacher: '吴老师' }),
        item({ student: '乙', missing: 9, teacher: '吴老师', subject: '英语' }),
        item({ student: '丙', missing: 1, teacher: '钱老师' }),
      ],
      grouping: 'teacher',
      month: '2026-12',
      scopeText: '上周',
      generatedAt: '2026-12-24 16:00',
      rowLimit: 1,
    });
    expect(sheet.title).toBe('3S 未完成清单 · 按老师');
    expect(sheet.subtitle).toContain('2026-12 · 上周');
    expect(sheet.subtitle).toContain('共 3 条 / 缺口 13 · 3 名学生 · 2 个老师');
    expect(sheet.headers).toEqual(PENDING_HEADERS);
    expect(sheet.sections.map((section) => section.heading)).toEqual(['吴老师', '钱老师']);
    // 吴老师两块共 12 条缺口，先出；块内乙 9 比甲 3 靠前，rowLimit=1 只留乙
    expect(sheet.sections[0].subheading).toBe('2 条 · 缺口 12');
    expect(sheet.sections[0].rows).toEqual([['课堂反馈', '乙', '英语', '2026-12-17', '待完成', '9', '0', '9']]);
    expect(sheet.sections[0].overflow).toBe(1);
    expect(sheet.sections[1].overflow).toBe(0);
    expect(sheet.footer).toContain('2026-12-24 16:00');
    expect(sheet.footer).toContain('每块最多列 1 条');
  });

  it('只带筛选后的名单：同一学生多科按条数照算，标题里给出块数', () => {
    const sheet = buildPendingSheet({
      items: [
        item({ student: '甲', missing: 1, campus: '示例学习中心' }),
        item({ student: '甲', missing: 1, campus: '示例学习中心', subject: '英语' }),
        item({ student: '乙', missing: 1, campus: '古镇' }),
      ],
      grouping: 'campus',
      month: '2026-12',
      filterText: '只看 钱老师',
    });
    expect(sheet.subtitle).toContain('只看 钱老师');
    expect(sheet.subtitle).toContain('共 3 条 / 缺口 3 · 2 名学生 · 2 个校区');
    expect(sheet.sections.map((section) => section.heading)).toEqual(['示例学习中心', '古镇']);
  });
});
