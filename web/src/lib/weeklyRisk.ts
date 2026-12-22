import { api } from '../api/client';

/** 对应 server/src/operations/weeklyRisk.ts：单科周均调控（上周周均分母 × 本周/下周排课快照）。 */
export interface WeeklyRiskStudent {
  studentId: string; studentName: string; grade: string | null; manager: string | null; managerNo: string | null;
  statusFlag: string | null; productTypes: string[]; subjects: string[]; teachers: string[]; sources: Array<'student' | 'subject'>;
}
export interface WeeklyRiskManagerRow { manager: string; denominatorStudents: number; riskCount: number }
export interface WeeklyRiskWeek {
  weekId: number; weekName: string; weekStart: string; weekEnd: string; studentRows: number; subjectRows: number; fetchedAt: string;
  subjectAvgCount?: number | null; totalSubjectCount?: number | null; consumeHours?: number | null;
}
export interface WeeklyArchiveOption extends WeeklyRiskWeek { viewAnchor: string }
export interface WeeklyUnplannedRow {
  key: string; studentId: string; studentName: string; grade: string | null; manager: string | null; managerNo: string | null;
  statusFlag: string | null; productTypes: string[]; subject: string; teachers: string[];
  remainingHours: number | null; studentRemainingHours: number | null;
  studentRemainingSource: 'register' | 'subject-sum' | 'none';
  unallocatedHours: number | null; pendingContractHours: number | null; hasUnallocatedContract: boolean;
  balanceStatuses?: string[]; lastSettledDate?: string | null; lastBalanceChangeDate?: string | null;
}
export interface WeeklyUnlistedRow {
  key: string; studentId: string; studentName: string; grade: string | null; manager: string | null; subject: string;
  teachers: string[]; productTypes: string[]; courseNum: number; planHours: number;
  hasMultiSubjectPlan?: boolean; multiSubjectPlanHours?: number; multiSubjectCourseNum?: number;
  reason: 'student' | 'subject';
}
export type WeeklyLowHoursSource = 'actual_charged' | 'plan';
export interface WeeklyLowAverageRow {
  key: string; studentId: string; studentName: string; grade: string | null; manager: string | null; managerNo: string | null;
  statusFlag: string | null; productTypes: string[]; subject: string; teachers: string[];
  beforeWeekHours: number; lastWeekHours: number; twoWeekAvg: number; hoursSource?: WeeklyLowHoursSource; remainingHours: number | null;
  balanceStatuses?: string[]; lastSettledDate?: string | null; lastBalanceChangeDate?: string | null;
}
/** A = 上周单科明细中本周、下周都没排课的科次；B = 本周新排、不在上周明细的科次；C = 两周逐节考勤已扣费小时完整时按实际小时，否则回退排课计划小时，均严格 < 2h。 */
export interface WeeklySubjectPlanBoard {
  thisWeek: { start: string; end: string }; nextWeek: { start: string; end: string };
  unplanned: { rows: WeeklyUnplannedRow[]; pairCount: number; studentCount: number; denominatorPairs: number; denominatorStudents: number };
  unlisted: { rows: WeeklyUnlistedRow[]; pairCount: number; scheduledPairs: number };
  lowAverage: {
    status: 'ready' | 'waiting'; reason: string | null; threshold: number; rows: WeeklyLowAverageRow[];
    multiSubjectUnknown?: number;
    hoursSource?: WeeklyLowHoursSource;
    attendanceSnapshots?: Array<{ weekStart: string; snapshotDate: string }>;
    previousWeek: WeeklyRiskWeek | null; lastWeek: WeeklyRiskWeek | null; snapshots: Array<{ weekStart: string; fetchedAt: string }>;
  };
}
export interface WeeklyRiskBoard {
  status: 'ready' | 'waiting'; reason: string | null; anchor: string;
  week: WeeklyRiskWeek | null; beforeWeek: WeeklyRiskWeek | null;
  thisWeek: { start: string; end: string }; nextWeek: { start: string; end: string };
  denominatorStudents: number; plannedStudents: number; scheduledStudents: number;
  riskStudents: WeeklyRiskStudent[]; byManager: WeeklyRiskManagerRow[];
  planSnapshotAt: string | null; subjectPlan: WeeklySubjectPlanBoard; note: string;
  /** 已同步且本期已结束的周次（倒序）；老接口缺省按空处理 */
  archiveWeeks?: WeeklyArchiveOption[];
}

export async function fetchWeeklyRisk(anchor?: string): Promise<WeeklyRiskBoard> {
  const query = anchor ? '?anchor=' + encodeURIComponent(anchor) : '';
  const res = await api.get<{ risk: WeeklyRiskBoard }>('/operations/weekly-risk' + query);
  return res.risk;
}
