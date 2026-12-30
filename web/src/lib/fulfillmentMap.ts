import { api } from '../api/client';

/** 与服务端 operations/fulfillmentMap.ts 对齐：逐节考勤快照的学生×科目×自然周履约视图。 */
export type FulfillmentSessionState =
  'fulfilled' | 'pending_charge' | 'overdue_attendance' | 'overdue_confirm' | 'pending_today' | 'scheduled';
export type FulfillmentCellState =
  'no_class' | 'scheduled' | 'in_progress' | 'fulfilled' | 'pending_charge' | 'pending_today' | 'overdue';
export interface FulfillmentSession {
  id: number;
  courseId: string | null;
  date: string;
  time: string | null;
  hours: number | null;
  attended: boolean;
  charged: boolean;
  paidAt: string | null;
  teacherName: string | null;
  teachStatus: string | null;
  teacherSubmitted: boolean;
  state: FulfillmentSessionState;
}
export interface FulfillmentCounts {
  scheduledSessions: number;
  scheduledHours: number;
  dueSessions: number;
  dueHours: number;
  attendedSessions: number;
  attendedHours: number;
  chargedSessions: number;
  chargedHours: number;
  pendingChargeSessions: number;
  pendingChargeHours: number;
  overdueSessions: number;
  overdueHours: number;
  overdueAttendanceSessions: number;
  overdueConfirmSessions: number;
  pendingTodaySessions: number;
  upcomingSessions: number;
  upcomingHours: number;
  missingDurationSessions: number;
}
export interface FulfillmentCell extends FulfillmentCounts {
  weekStart: string;
  weekEnd: string;
  status: FulfillmentCellState;
}
export interface FulfillmentRow extends FulfillmentCounts {
  key: string;
  studentKey: string;
  studentId: string | null;
  studentName: string;
  subject: string;
  grade: string | null;
  manager: string | null;
  productTypes: string[];
  status: FulfillmentCellState;
  lastScheduledDate: string | null;
  monthClosing: boolean;
  cells: FulfillmentCell[];
  sessions: FulfillmentSession[];
}
export interface FulfillmentMapStats extends FulfillmentCounts {
  pairs: number;
  students: number;
  issuePairs: number;
  closingPairs: number;
  chargedRatePct: number | null;
}
export interface FulfillmentMap {
  month: string;
  monthStart: string;
  monthEnd: string;
  snapshotDate: string;
  fetchedAt: string;
  asOf: string;
  weeks: Array<{ weekStart: string; weekEnd: string; label: string }>;
  rows: FulfillmentRow[];
  stats: FulfillmentMapStats;
  notes: string[];
}
export interface FulfillmentMonth {
  month: string;
  snapshotDate: string;
  rows: number;
}
export interface FulfillmentMapResponse {
  map: FulfillmentMap | null;
  months: FulfillmentMonth[];
}

export function fetchFulfillmentMap(month?: string, asOf?: string): Promise<FulfillmentMapResponse> {
  const query = new URLSearchParams();
  if (month) query.set('month', month);
  if (asOf) query.set('asOf', asOf);
  const suffix = query.toString();
  return api.get<FulfillmentMapResponse>('/operations/fulfillment-map' + (suffix ? '?' + suffix : ''));
}
