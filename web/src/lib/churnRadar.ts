import { api } from '../api/client';

export type ChurnRiskLevel = 'silent' | 'low_efficiency' | 'pending';
export type ChurnRecoveryReason =
  'actual_consumption_recovered' | 'actual_consumption_resumed' | 'scheduled_recovery' | 'balance_no_longer_active';
export interface ChurnWeek {
  start: string;
  end: string;
}
export interface ChurnRadarRow {
  key: string;
  pairKey: string;
  studentKey: string;
  studentId: string;
  studentName: string;
  owner: string;
  grade: string | null;
  subject: string;
  remainingHours: number;
  previousWeekHours: number | null;
  lastWeekHours: number | null;
  twoWeekAverageHours: number | null;
  lastChargedDate: string | null;
  zeroChargeWeeks: number | null;
  scheduledThisWeek: boolean | null;
  scheduledNextWeek: boolean | null;
  riskLevel: ChurnRiskLevel;
  riskTags: string[];
  pendingReasons: string[];
  riskReason: string;
  advice: string;
}
export interface ChurnRadarStats {
  activePairs: number;
  activeStudents: number;
  silentPairs: number;
  silentStudents: number;
  silentHours: number;
  highBalancePairs: number;
  lowEfficiencyPairs: number;
  confirmedRiskPairs: number;
  confirmedRiskStudents: number;
  pendingPairs: number;
}
export interface ChurnRadarPayload {
  reportId: number;
  date: string;
  status: 'ready' | 'no_balance';
  reason: string | null;
  balanceSnapshotDate: string | null;
  weeks: { previous: ChurnWeek; last: ChurnWeek; current: ChurnWeek; next: ChurnWeek };
  attendanceSnapshots: Array<{ weekStart: string; snapshotDate: string }>;
  thresholds: { lowHours: number; highBalanceHours: number };
  rows: ChurnRadarRow[];
  stats: ChurnRadarStats;
  generatedAt: string;
}

export async function fetchChurnRadar(reportId: number): Promise<ChurnRadarPayload> {
  return api.get<ChurnRadarPayload>('/renewal/churn-radar?reportId=' + reportId);
}
