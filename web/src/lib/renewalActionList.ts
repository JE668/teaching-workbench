import { api } from '../api/client';

export type ActionKind = 'hours' | 'deposit';

export interface ActionListItem {
  key: string;
  kind: ActionKind;
  studentKey: string;
  studentName: string;
  studentId: string | null;
  owner: string;
  grade: string | null;
  subject: string | null;
  remainingHours: number | null;
  studentStatus: string | null;
  subjectStatus: string | null;
  amount: number | null;
  ageDays: number | null;
  useStatus: string | null;
  alsoOther: boolean;
  rank: number;
  advice: string;
}

export interface ActionListStats {
  urgent5: number;
  hours10: number;
  hoursStudents: number;
  depositCount: number;
  depositAmount: number;
  oldDeposits: number;
  students: number;
  bothStudents: number;
  bothItems: number;
}

export interface ActionListPayload {
  date: string;
  items: ActionListItem[];
  stats: ActionListStats;
}

/** 服务端统一算好的今日该催名单；失败时调用方回落到本地计算 */
export async function fetchActionList(reportId: number, date: string): Promise<ActionListPayload> {
  const query = new URLSearchParams({ reportId: String(reportId), date });
  const res = await api.get<ActionListPayload>('/renewal/analytics/action-list?' + query.toString());
  return { date: res.date, items: res.items ?? [], stats: res.stats };
}
