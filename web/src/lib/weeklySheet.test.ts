import { describe, expect, it } from 'vitest';
import { buildWeeklySheet, weeklySheetFilename, weeklySheetHeaders, weeklySheetRowCells } from './weeklySheet';
import type { WeeklyRiskBoard, WeeklyUnlistedRow, WeeklyUnplannedRow } from './weeklyRisk';

const board = {
  status: 'ready',
  reason: null,
  anchor: '2026-12-19',
  week: {
    weekId: 2026122,
    weekName: '2026-12 第2周',
    weekStart: '2026-12-07',
    weekEnd: '2026-12-13',
    studentRows: 0,
    subjectRows: 0,
    fetchedAt: '',
  },
  beforeWeek: {
    weekId: 2026121,
    weekName: '2026-12 第1周',
    weekStart: '2026-11-30',
    weekEnd: '2026-12-06',
    studentRows: 0,
    subjectRows: 0,
    fetchedAt: '',
  },
  thisWeek: { start: '2026-12-14', end: '2026-12-20' },
  nextWeek: { start: '2026-12-21', end: '2026-12-27' },
  denominatorStudents: 0,
  plannedStudents: 0,
  scheduledStudents: 0,
  riskStudents: [],
  byManager: [],
  planSnapshotAt: null,
  note: '',
  subjectPlan: {
    thisWeek: { start: '2026-12-14', end: '2026-12-20' },
    nextWeek: { start: '2026-12-21', end: '2026-12-27' },
    unplanned: { rows: [], pairCount: 0, studentCount: 0, denominatorPairs: 0, denominatorStudents: 0 },
    unlisted: { rows: [], pairCount: 0, scheduledPairs: 0 },
    lowAverage: {
      status: 'ready',
      reason: null,
      threshold: 2,
      rows: [],
      previousWeek: null,
      lastWeek: null,
      snapshots: [],
    },
  },
} as unknown as WeeklyRiskBoard;

function aRow(over: Partial<WeeklyUnplannedRow>): WeeklyUnplannedRow {
  return {
    key: 'k',
    studentId: 'S1',
    studentName: '张三',
    grade: '初三',
    manager: '学管乙',
    managerNo: null,
    statusFlag: '在读',
    productTypes: ['1对1'],
    subject: '数学',
    group: '数学组',
    teachers: ['王老师'],
    remainingHours: 6.5,
    studentRemainingHours: 20,
    studentRemainingSource: 'register',
    unallocatedHours: null,
    pendingContractHours: null,
    hasUnallocatedContract: false,
    ...over,
  };
}

function bRow(over: Partial<WeeklyUnlistedRow>): WeeklyUnlistedRow {
  return {
    key: 'k2',
    studentId: 'S2',
    studentName: '李四',
    grade: '高二',
    manager: '沈老师',
    subject: '英语',
    group: '文科组',
    teachers: ['张老师'],
    productTypes: ['1对多'],
    courseNum: 2,
    planHours: 3,
    reason: 'student',
    ...over,
  };
}

describe('weeklySheet', () => {
  it('每个 tab 的列数与实际小时/计划小时切换都对得上', () => {
    const aHeaders = weeklySheetHeaders('A', false);
    const bHeaders = weeklySheetHeaders('B', false);
    expect(aHeaders).toHaveLength(12);
    expect(aHeaders[6]).toBe('上次已结算');
    expect(aHeaders[7]).toBe('上次预排');
    expect(aHeaders[aHeaders.length - 1]).toBe('未分配课时合同');
    expect(bHeaders).toHaveLength(13);
    expect(bHeaders[bHeaders.length - 1]).toBe('产品类型');
    expect(weeklySheetHeaders('C', false)[9]).toBe('上上周计划');
    expect(weeklySheetHeaders('C', true)[9]).toBe('上上周实际');
    expect(weeklySheetHeaders('D', false)).toHaveLength(13);
  });

  it('A 名单：未分配合同拼成一句；上次已结算不回退预排，上次预排优先具体排课日、旧数据回退周范围', () => {
    const plain = weeklySheetRowCells('A', aRow({}));
    expect(plain[6]).toBe('—');
    expect(plain[7]).toBe('—');
    expect(plain[8]).toBe('王老师');
    expect(plain[11]).toBe('—');
    const rich = weeklySheetRowCells(
      'A',
      aRow({
        hasUnallocatedContract: true,
        unallocatedHours: 2,
        pendingContractHours: 1.5,
        lastPlanWeekStart: '2026-12-07',
        lastPlanWeekEnd: '2026-12-13',
        lastSettledDate: null,
      }),
    );
    expect(rich[6]).toBe('—');
    expect(rich[7]).toBe('周 2026-12-07~2026-12-13');
    expect(rich[11]).toBe('未分配 2.0h / 待开课 1.5h');
    const dated = weeklySheetRowCells(
      'A',
      aRow({
        lastPlanDate: '2026-12-18',
        lastPlanWeekStart: '2026-12-14',
        lastPlanWeekEnd: '2026-12-20',
        lastSettledDate: '2026-12-11',
      }),
    );
    expect(dated[6]).toBe('2026-12-11');
    expect(dated[7]).toBe('2026-12-18');
    expect(weeklySheetRowCells('A', aRow({ statusFlag: '结课' }))[5]).toBe('结课');
  });

  it('B 名单：多科合计行不摊到单科，科次数写明含合计', () => {
    const cells = weeklySheetRowCells(
      'B',
      bRow({ hasMultiSubjectPlan: true, multiSubjectPlanHours: 2.5, multiSubjectCourseNum: 1 }),
    );
    expect(cells[8]).toBe('上周无该生');
    expect(cells[9]).toBe('3.0h + 多科合计 2.5h');
    expect(cells[10]).toBe('2 + 1 次（含多科合计）');
  });

  it('B 名单：状态优先取余额快照，上次已结算与上次预排独立显示', () => {
    const cells = weeklySheetRowCells(
      'B',
      bRow({
        balanceStatuses: ['停课'],
        statusFlag: '结课',
        lastSettledDate: '2026-12-05',
        lastPlanDate: '2026-12-16',
      }),
    );
    expect(cells[5]).toBe('停课');
    expect(cells[6]).toBe('2026-12-05');
    expect(cells[7]).toBe('2026-12-16');
  });

  it('按科组分块，科次多的在前；行数与总行数都封顶', () => {
    const rows = [
      aRow({ key: 'a1', studentName: '张三', subject: '数学', group: '数学组', remainingHours: 6.5 }),
      aRow({ key: 'a2', studentId: 'S2', studentName: '王五', subject: '物理', group: '数学组', remainingHours: 1.5 }),
      aRow({ key: 'a3', studentId: 'S3', studentName: '赵六', subject: '英语', group: '文科组', remainingHours: 4 }),
    ];
    const sheet = buildWeeklySheet({
      tab: 'A',
      board,
      rows,
      rowLimit: 1,
      totalLimit: 10,
      generatedAt: '2026-12-25 09:00',
    });
    expect(sheet.sections.map((section) => section.heading)).toEqual(['数学组', '文科组']);
    expect(sheet.sections[0].subheading).toBe('2 个科次 · 剩余合计 8.0h');
    expect(sheet.sections[0].rows).toHaveLength(1);
    expect(sheet.sections[0].overflow).toBe(1);
    expect(sheet.footer).toContain('另有 1 个科次没画进来');
    const tight = buildWeeklySheet({ tab: 'A', board, rows, rowLimit: 12, totalLimit: 1 });
    expect(tight.sections).toHaveLength(1);
    expect(tight.sections[0].rows).toHaveLength(1);
    expect(tight.footer).toContain('另有 2 个科次没画进来');
    expect(sheet.subtitle).toContain('3 个科次 / 3 名学生');
  });

  it('文件名带 tab 与周区间，筛选后加后缀', () => {
    expect(weeklySheetFilename('C', '2026-11-30', '2026-12-13')).toBe('单科周均调控-C-2026-11-30至2026-12-13.png');
    expect(weeklySheetFilename('A', '2026-12-14', '2026-12-27', '筛选后')).toBe(
      '单科周均调控-A-2026-12-14至2026-12-27-筛选后.png',
    );
  });
});
