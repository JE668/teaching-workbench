import { describe, expect, it } from 'vitest';
import {
  buildDailyRenewal,
  buildDailyRenewalExport,
  buildDailyRenewalRoster,
  buildStudentRoster,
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
    expect(matrix.rows.map((row) => row.manager)).toEqual(['郑淼林', '林碧桃', '未分配']);
    const zheng = matrix.rows[0];
    expect(zheng.base).toBe(5);
    expect(zheng.renewed).toBe(4);
    expect(zheng.days.map((day) => day.daily)).toEqual([1, 0, 1, 0, 0]);
    expect(zheng.days.map((day) => day.cumulative)).toEqual([1, 1, 2, 2, 2]);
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
    expect(matrix.noDate.map((row) => row.studentName)).toEqual(['己']);
    expect(matrix.outOfMonth.map((row) => row.studentName)).toEqual(['庚']);
  });

  it('下钻：某学管某天、某学管整月、全员某天', () => {
    expect(studentsRenewedOn(STUDENTS, '郑淼林', '2026-12-01').map((row) => row.studentName)).toEqual(['甲']);
    expect(studentsRenewedBy(STUDENTS, '郑淼林').map((row) => row.studentName)).toEqual(['庚', '甲', '乙', '己']);
    expect(studentsRenewedOnDate(STUDENTS, '2026-12-01').map((row) => row.studentName)).toEqual(['丁', '甲']);
    expect(studentsRenewedOnDate(STUDENTS, '2026-12-02')).toEqual([]);
  });

  it('星期按本地日期算，不被 UTC 挪一天', () => {
    expect(dateWeekday('2026-12-01')).toBe('周二');
    expect(dateWeekday('2026-12-06')).toBe('周日');
  });

  it('导出摊平：每位学管每天一行，整月列每行重复带上，比例是 0-100 的两位小数', () => {
    const matrix = buildDailyRenewal(STUDENTS, '2026-12', TODAY);
    const rows = buildDailyRenewalExport(matrix);
    // 3 位学管 × 5 天；不追加合计行，合计会与学管行重复相加
    expect(rows).toHaveLength(15);
    expect(rows.some((row) => row.manager === '合计' || row.manager === '全员')).toBe(false);
    expect(rows[0]).toEqual({
      manager: '郑淼林',
      date: '2026-12-01',
      weekday: '周二',
      base: 5,
      daily: 1,
      cumulative: 1,
      rate: 20,
      monthRenewed: 4,
      monthRate: 80,
    });
    // 整月已续含没日期的己与跨月的庚；它们不进任何一天的累计
    const zhengLast = rows.filter((row) => row.manager === '郑淼林')[4];
    expect(zhengLast.date).toBe('2026-12-05');
    expect(zhengLast.daily).toBe(0);
    expect(zhengLast.cumulative).toBe(2);
    expect(zhengLast.monthRenewed).toBe(4);
    // 未分配 1 人没续费：有基数所以比例是真实的 0（不是空），和「没有基数」区分开
    const unassigned = rows.find((row) => row.manager === '未分配');
    expect(unassigned).toMatchObject({ base: 1, monthRenewed: 0, rate: 0, monthRate: 0 });
  });

  it('导出只看传入的日期：打开「隐藏无续费的日期」后只导那几天，累计仍按完整日期序列算', () => {
    const matrix = buildDailyRenewal(STUDENTS, '2026-12', TODAY);
    const rows = buildDailyRenewalExport(matrix, ['2026-12-01', '2026-12-03']);
    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.date === '2026-12-01' || row.date === '2026-12-03')).toBe(true);
    const zheng03 = rows.find((row) => row.manager === '郑淼林' && row.date === '2026-12-03');
    // 12-03 当天 1 人，累计仍是 2 人（12-01 的 1 人 + 当天 1 人），不是只有导出的两天里重新从 0 数
    expect(zheng03).toMatchObject({ daily: 1, cumulative: 2, rate: 40, monthRenewed: 4, monthRate: 80 });
    expect(buildDailyRenewalExport(matrix, [])).toEqual([]);
  });

  it('导出比例四舍五入到两位小数', () => {
    const small = buildDailyRenewal(
      [
        student({ studentName: 'A', renewed: true, renewTime: '2026-12-01 09:00:00', sourceRow: 1 }),
        student({ studentName: 'B', renewed: true, renewTime: '2026-12-02 09:00:00', sourceRow: 2 }),
        student({ studentName: 'C', sourceRow: 3 }),
      ],
      '2026-12',
      TODAY,
    );
    const rows = buildDailyRenewalExport(small, ['2026-12-01']);
    expect(rows[0]).toMatchObject({ base: 3, cumulative: 1, rate: 33.33, monthRenewed: 2, monthRate: 66.67 });
  });

  it('已续名单：只含已续学生，学管内按本月日期升序；没时间/不在本月的进备注，不冒充某天', () => {
    const rows = buildDailyRenewalRoster(STUDENTS, '2026-12');
    // 已续 5 人：甲、乙、丁、己、庚；没续费的丙、戊、辛不在名单里
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.studentName).sort()).toEqual(['丁', '乙', '己', '庚', '甲'].sort());
    expect(rows[0]).toEqual({
      manager: '郑淼林',
      studentName: '甲',
      studentId: '甲',
      grade: '初二',
      renewTime: '2026-12-01 09:00:00',
      date: '2026-12-01',
      weekday: '周二',
      note: '',
    });
    // 郑淼林在前（名册 5 人 > 林碧桃 2 人）：甲 12-01、乙 12-03，没归属日期的己/庚垫底
    expect(rows.slice(0, 2).map((row) => row.studentName)).toEqual(['甲', '乙']);
    expect(rows[4]).toMatchObject({
      manager: '林碧桃',
      studentName: '丁',
      date: '2026-12-01',
      weekday: '周二',
      note: '',
    });
    expect(rows.find((row) => row.studentName === '己')).toMatchObject({
      renewTime: '',
      date: '',
      weekday: '',
      note: '没有续费时间',
    });
    expect(rows.find((row) => row.studentName === '庚')).toMatchObject({
      renewTime: '2026-11-30 23:00:00',
      date: '',
      weekday: '',
      note: '不在本月',
    });
    // 没有统计月份时，解析得出的日期都归到「不在本月」
    expect(buildDailyRenewalRoster(STUDENTS, null).every((row) => row.date === '' && row.note !== '')).toBe(true);
  });

  it('已续名单：按传入的学管顺序排；无法识别的续费时间与空 ID/年级有兜底', () => {
    const rows = buildDailyRenewalRoster(
      [
        student({
          studentName: 'B',
          studentId: null,
          grade: null,
          managerName: '甲学管',
          renewed: true,
          renewTime: '2026-12-02 09:00:00',
        }),
        student({
          studentName: 'A',
          studentId: 'S001',
          managerName: '甲学管',
          renewed: true,
          renewTime: '2026-12-01 08:00:00',
        }),
        student({ studentName: 'C', managerName: '乙学管', renewed: true, renewTime: '待确认' }),
        student({ studentName: 'D', managerName: '乙学管', renewTime: null }),
        student({ studentName: 'E', managerName: '丙学管', renewed: true, renewTime: ' 2026-12-01 10:00 ' }),
      ],
      '2026-12',
      ['丙学管', '甲学管'],
    );
    // 丙学管（指定第 1）→ 甲学管（A 12-01、B 12-02）→ 不在顺序里的乙学管垫底
    expect(rows.map((row) => row.studentName)).toEqual(['E', 'A', 'B', 'C']);
    expect(rows.find((row) => row.studentName === 'C')).toMatchObject({
      renewTime: '待确认',
      date: '',
      weekday: '',
      note: '续费时间无法识别',
    });
    expect(rows.find((row) => row.studentName === 'B')).toMatchObject({
      studentId: '',
      grade: '',
      date: '2026-12-02',
      weekday: '周三',
      note: '',
    });
    expect(rows.find((row) => row.studentName === 'A')).toMatchObject({ studentId: 'S001' });
    expect(rows.find((row) => row.studentName === 'E')).toMatchObject({
      renewTime: '2026-12-01 10:00',
      date: '2026-12-01',
    });
  });
});

describe('dailyRenewal 学生名单（下钻抽屉共用）', () => {
  it('onlyRenewed=false 时未续费的也进名单：备注「未续费」、不归属日期、排在已续之后', () => {
    const rows = buildStudentRoster(STUDENTS, '2026-12', { onlyRenewed: false, strictMonth: true });
    expect(rows).toHaveLength(8);
    expect(rows.filter((row) => row.renewed)).toHaveLength(5);
    const bing = rows.find((row) => row.studentName === '丙')!;
    expect(bing).toMatchObject({ manager: '郑淼林', renewed: false, date: '', weekday: '', note: '未续费' });
    // 郑淼林：12-01 甲、12-03 乙在前；没有归属日期的（己 无时间、庚 不在本月、丙 未续费）垫底
    const mine = rows.filter((row) => row.manager === '郑淼林');
    expect(mine.slice(0, 2).map((row) => row.studentName)).toEqual(['甲', '乙']);
    expect(mine.slice(2).every((row) => row.date === '')).toBe(true);
    expect(rows.find((row) => row.studentName === '庚')).toMatchObject({ renewed: true, note: '不在本月', date: '' });
    expect(rows.find((row) => row.studentName === '辛')).toMatchObject({
      manager: '未分配',
      renewed: false,
      note: '未续费',
    });
  });

  it('strictMonth=false（抽屉没有月份上下文）：只解析续费日期，不判本月，跨月日期也照填', () => {
    const rows = buildStudentRoster(STUDENTS, '2026-12', { onlyRenewed: true, strictMonth: false });
    expect(rows).toHaveLength(5);
    const geng = rows.find((row) => row.studentName === '庚')!;
    expect(geng).toMatchObject({ date: '2026-11-30', weekday: '周一', note: '' });
    expect(rows.find((row) => row.studentName === '己')).toMatchObject({ date: '', note: '没有续费时间' });
    // 没传 month 也不受影响
    expect(
      buildStudentRoster(STUDENTS, null, { onlyRenewed: true, strictMonth: false }).find(
        (row) => row.studentName === '甲',
      ),
    ).toMatchObject({ date: '2026-12-01', note: '' });
  });

  it('buildDailyRenewalRoster 仍是原形状（不含 renewed 字段）', () => {
    const rows = buildDailyRenewalRoster(STUDENTS, '2026-12');
    expect(rows[0]).not.toHaveProperty('renewed');
    expect(rows).toHaveLength(5);
  });
});
