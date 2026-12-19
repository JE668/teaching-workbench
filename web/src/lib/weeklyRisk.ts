import { api } from '../api/client';

/** 对应 server/src/operations/weeklyRisk.ts：上周周均分母 × 本周排课快照。 */
export interface WeeklyRiskStudent {
  studentId: string;
  studentName: string;
  grade: string | null;
  manager: string | null;
  managerNo: string | null;
  statusFlag: string | null;
  productTypes: string[];
  subjects: string[];
  teachers: string[];
  sources: Array<'student' | 'subject'>;
}
export interface WeeklyRiskManagerRow { manager: string; denominatorStudents: number; riskCount: number }
export interface WeeklyRiskWeek { weekId: number; weekName: string; weekStart: string; weekEnd: string; studentRows: number; subjectRows: number; fetchedAt: string }
export interface WeeklyRiskBoard {
  status: 'ready' | 'waiting';
  reason: string | null;
  anchor: string;
  week: WeeklyRiskWeek | null;
  nextWeek: { start: string; end: string };
  denominatorStudents: number;
  plannedStudents: number;
  scheduledStudents: number;
  riskStudents: WeeklyRiskStudent[];
  byManager: WeeklyRiskManagerRow[];
  planSnapshotAt: string | null;
  note: string;
}

export async function fetchWeeklyRisk(anchor?: string): Promise<WeeklyRiskBoard> {
  const query = anchor ? '?anchor=' + encodeURIComponent(anchor) : '';
  const res = await api.get<{ risk: WeeklyRiskBoard }>('/operations/weekly-risk' + query);
  return res.risk;
}
