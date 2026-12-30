import { api } from '../api/client';

export type ActionLedgerStatus = 'pending' | 'contacted' | 'scheduled' | 'closed';

export const ACTION_LEDGER_STATUS_LABEL: Record<ActionLedgerStatus, string> = {
  pending: '待跟进',
  contacted: '已联系',
  scheduled: '已约定',
  closed: '已闭环',
};

export const ACTION_LEDGER_CLOSE_REASON_LABEL: Record<string, string> = {
  next_cycle_absent: '下一期名单中已不再出现',
  actual_consumption_recovered: '下一期实际课时已恢复',
  actual_consumption_resumed: '下一期实际课时已开始消耗',
  scheduled_recovery: '下一期已重新正式排课',
  balance_no_longer_active: '余额科次已不在读或不再有有效余额',
};

export const ACTION_LEDGER_CHANNEL_LABEL: Record<string, string> = {
  phone: '电话',
  wechat: '微信',
  in_person: '面谈',
  other: '其他',
};

export interface ActionLedgerRecord {
  actionKey: string;
  sourceReportId: number;
  actionDate: string;
  studentId: string | null;
  studentName: string | null;
  kind: string | null;
  owner: string | null;
  assignee: string | null;
  status: ActionLedgerStatus;
  channel: string | null;
  note: string | null;
  nextFollowDate: string | null;
  lastVerifiedDate: string | null;
  lastVerifiedReportId: number | null;
  autoClosed: boolean;
  closeReason: string | null;
  closedAt: string | null;
  openedAt: string;
  updatedAt: string;
}

export interface ActionLedgerSummary {
  total: number;
  open: number;
  pending: number;
  contacted: number;
  scheduled: number;
  closed: number;
  autoClosed: number;
  overdue: number;
  dueToday: number;
  closureRate: number;
  trackedCurrent: number;
  currentItems: number;
}

export interface ActionLedgerPayload {
  reportId: number;
  date: string;
  records: ActionLedgerRecord[];
  summary: ActionLedgerSummary;
}

export interface ActionLedgerInput {
  reportId: number;
  date: string;
  actionKey: string;
  status: ActionLedgerStatus;
  assignee?: string | null;
  channel?: string | null;
  note?: string | null;
  nextFollowDate?: string | null;
}

export async function fetchActionLedger(reportId: number, date: string): Promise<ActionLedgerPayload> {
  return api.get<ActionLedgerPayload>(
    '/renewal/action-ledger?reportId=' + reportId + '&date=' + encodeURIComponent(date),
  );
}

export async function saveActionLedger(input: ActionLedgerInput): Promise<ActionLedgerRecord> {
  const response = await api.post<{ record: ActionLedgerRecord }>('/renewal/action-ledger', input);
  return response.record;
}
