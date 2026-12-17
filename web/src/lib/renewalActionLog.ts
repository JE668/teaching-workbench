/**
 * 今日该催名单的服务端跟进记录。
 *
 * 以前「已催」只写 localStorage：换台电脑、换个人接手就看不出昨天谁打过电话。
 * 现在服务端按 (报表批次, 日期, 行动项) 存一条，localStorage 退化为离线缓存 ——
 * 断网时仍然能勾选，下次打开以服务端记录为准。
 */
import { api } from '../api/client';

export interface ActionLogRecord {
  reportId: number;
  actionDate: string;
  actionKey: string;
  studentId: string | null;
  studentName: string | null;
  kind: string | null;
  owner: string | null;
  channel: string | null;
  note: string | null;
  updatedBy: number | null;
  updatedAt: string;
}

export interface ActionLogInput {
  reportId: number;
  actionDate: string;
  actionKey: string;
  done: boolean;
  studentId?: string | null;
  studentName?: string | null;
  kind?: string | null;
  owner?: string | null;
  channel?: string | null;
  note?: string | null;
}

export async function fetchActionLog(reportId: number, date: string): Promise<ActionLogRecord[]> {
  const response = await api.get<{ records?: ActionLogRecord[] }>(
    '/renewal/action-log?reportId=' + reportId + '&date=' + encodeURIComponent(date),
  );
  return response.records ?? [];
}

export async function saveActionLog(input: ActionLogInput): Promise<ActionLogRecord | null> {
  const response = await api.post<{ record: ActionLogRecord | null }>('/renewal/action-log', input);
  return response.record;
}
