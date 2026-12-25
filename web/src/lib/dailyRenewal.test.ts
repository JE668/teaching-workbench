import { describe, expect, it } from 'vitest';
import {
  buildDailyRenewal,
  dateWeekday,
  monthDates,
  renewDateOf,
  studentsRenewedBy,
  studentsRenewedOn,
  studentsRenewedOnDate,
} from './dailyRenewal';
import type { RateStudentRow } from './renewal';

function student(partial: Partial<RateStudentRow> & { studentName: string }): RateStudentRow {
  return {
    studentId: partial.studentName,
    managerName: '郑淼林',
    grade: '初二',
    courseProduct: '1对1',
    enrollDays: 30,
    classLast1: 1,
    classLast2: 1,
    renewed: false,
    renewTime: null,
    sourceRow: 1,
    ...partial,
  };
}

const STUDENTS: RateStudentRow[] = [
  student({ studentName: '甲', renewed: true, renewTime: '2026-12-01 09:00:00', sourceRow: 1 }),
  student({ studentName: '乙', renewed: true, renewTime: '2026-12-03 18:00:00', sourceRow: 2 }),
  student({ studentName: '丙', sourceRow: 3 }),
  student({ studentName: '丁', managerName: '林碧桃', renewed: true, renewTime: '2026-12-01 10:00:00', sourceRow: 4 }),
  student({ studentName: '戊', managerName: '林碧桃', sourceRow: 5 }),
  student({ studentName: '己', renewed: true, renewTime: null, sourceRow: 6 }),
  student({ studentName: '庚', renewed: true, renewTime: '2026-11-30 23:00:00', sourceRow: 7 }),
  student({ studentName: '辛', managerName: '', sourceRow: 8 }),
];
const TODAY = new Date(2026, 11, 5, 12, 0, 0);

describe('dailyRenewal 逐日续生口径', () => {
  it('续费时间只取日期；解析不出返回 null', () => {
    expect(renewDateOf({ renewTime: '2026-12-01 21:35:35' })).toBe('2026-12-01');
    expect(renewDateOf({ renewTime: '2026/1/9 8:00' })).toBe('2026-01-09');
    expect(renewDateOf({ renewTime: null })).toBeNull();
    expect(renewDateOf({ renewTime: '   ' })).toBeNull();
    expect(renewDateOf({ renewTime: '不是日期' })).toBeNull();
  });

  it('月内日期：过去月整月、当月到今天、未来月不画', () => {
    expect(monthDates('2026-11', TODAY)).toHaveLength(30);
    const dec = monthDates('2026-12', TODAY);
    expect(dec).toHaveLength(5);
    expect(dec[0]).toBe('2026-12-01');
    expect(dec[4]).toBe('2026-12-05');
    expect(monthDates('2027-01', TODAY)).toEqual([]);
    expect(monthDates(null, TODAY)).toEqual([]);
  });

  it('按学管基数降序、未分配垫底；累计续生率分母固定为整月基数', () => {
    const matrix = buildDailyRenewal(STUDENTS, '2026-12', TODAY);
    expect(matrix.rows.map(row => row.manager)).toEqual(['郑淼林', '林碧桃', '未分配']);
    const zheng = matrix.rows[0];
    expect(zheng.base).toBe(5);
    expect(zheng.renewed).toBe(4);
    expect(zheng.days.map(day => day.daily)).toEqual([1, 0, 1, 0, 0]);
    expect(zheng.days.map(day => day.cumulative)).toEqual([1, 1, 2, 2, 2]);
    expect(zheng.days[0].rate).toBeCloseTo(20, 6);
    expect(zheng.days[2].rate).toBeCloseTo(40, 6);
    const lin = matrix.rows[1];
    expect(lin.base).toBe(2);
    expect(lin.days[0].rate).toBeCloseTo(50, 6);
    expect(lin.days[1].rate).toBeCloseTo(50, 6);
    // 合计：8 人里已续 5 人；真正落到具体日期的只有 3 人
    expect(matrix.total.base).toBe(8);
    expect(matrix.total.renewed).toBe(5);
    expect(matrix.total.days[4].cumulative).toBe(3);
    expect(matrix.total.days[2].daily).toBe(1);
    // 没续费时间 / 不在本月的单独列出，不塞进任何一天
    expect(matrix.noDate.map(row => row.studentName)).toEqual(['己']);
    expect(matrix.outOfMonth.map(row => row.studentName)).toEqual(['庚']);
  });

  it('下钻：某学管某天、某学管整月、全员某天', () => {
    expect(studentsRenewedOn(STUDENTS, '郑淼林', '2026-12-01').map(row => row.studentName)).toEqual(['甲']);
    expect(studentsRenewedBy(STUDENTS, '郑淼林').map(row => row.studentName)).toEqual(['庚', '甲', '乙', '己']);
    expect(studentsRenewedOnDate(STUDENTS, '2026-12-01').map(row => row.studentName)).toEqual(['丁', '甲']);
    expect(studentsRenewedOnDate(STUDENTS, '2026-12-02')).toEqual([]);
  });

  it('星期按本地日期算，不被 UTC 挪一天', () => {
    expect(dateWeekday('2026-12-01')).toBe('周二');
    expect(dateWeekday('2026-12-06')).toBe('周日');
  });
});