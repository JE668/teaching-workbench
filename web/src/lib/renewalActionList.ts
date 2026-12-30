import { api } from '../api/client';

/** 今日行动类型：含已同步日快照的今天上课，不含定金券或周排课冒充日排课 */
export type ActionKind = 'classToday' | 'hours' | 'unrenewed' | 'noPlan' | 'churn';

export const ACTION_KIND_LABEL: Record<ActionKind, string> = {
  classToday: '今天上课',
  hours: '本周即将结课',
  unrenewed: '续生未续',
  noPlan: '未排课',
  churn: '科次流失',
};

export const ACTION_RANK_LABEL: Record<number, string> = {
  0: '紧急',
  1: '重点',
  2: '跟进',
};

export interface ActionListItem {
  key: string;
  kind: ActionKind;
  studentKey: string;
  studentName: string;
  studentId: string | null;
  owner: string;
  grade: string | null;
  /** 科目（排课口径）或课程产品（续生率口径） */
  subject: string | null;
  remainingHours: number | null;
  /** classToday＝今日排课课时；hours＝本周排课课时；noPlan＝上周排课课时；unrenewed＝null */
  planHours: number | null;
  /** 本周排完后预计剩余课时（仅 hours 有值） */
  afterHours: number | null;
  studentStatus: string | null;
  /** 同一学生在两类及以上行动中出现 */
  alsoOther: boolean;
  /** 0=紧急，1=重点，2=跟进 */
  rank: number;
  riskReason: string;
  advice: string;
}

export interface ActionListStats {
  total: number;
  students: number;
  urgent: number;
  classToday: number;
  hours: number;
  hoursRunout: number;
  unrenewed: number;
  noPlan: number;
  /** 仅新接口返回；旧夹具缺字段时由列表按 items 自行计算 */
  churn?: number;
  multiStudents: number;
  multiItems: number;
}

/** 学管今天配额完成情况：total 手上总数、picked 进今日名单、pending 留在本周池 */
export interface ActionFocusOwner {
  owner: string;
  total: number;
  picked: number;
  pending: number;
}

/** 今日聚焦：每人每天 quotaPerOwner 条，一个学生只推一条，其余进本周池 */
export interface ActionFocusPlan {
  quotaPerOwner: number;
  items: ActionListItem[];
  deferred: number;
  byOwner: ActionFocusOwner[];
}

export interface ActionListPayload {
  date: string;
  items: ActionListItem[];
  stats: ActionListStats;
  /** 服务端算好的今日聚焦；旧接口没有时页面退回全量名单 */
  focus?: ActionFocusPlan;
}

/** 服务端统一算好的今日行动清单；失败时展示加载失败，不再用旧窗口数据编造名单 */
export async function fetchActionList(
  reportId: number,
  date?: string,
  focusQuota?: number,
): Promise<ActionListPayload> {
  const query = new URLSearchParams({ reportId: String(reportId) });
  if (date) query.set('date', date);
  if (focusQuota) query.set('focusQuota', String(focusQuota));
  const res = await api.get<ActionListPayload>('/renewal/analytics/action-list?' + query.toString());
  return { date: res.date, items: res.items ?? [], stats: res.stats, focus: res.focus };
}
