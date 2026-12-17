import { getDepositOverview, getWindowList } from './analytics.js';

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

function localDateKey(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return null;
  // new Date('2026-02-30') 会滚到 3 月 2 日，必须回写比对才算合法日期
  const pad = (n: number) => String(n).padStart(2, '0');
  const back = parsed.getFullYear() + '-' + pad(parsed.getMonth() + 1) + '-' + pad(parsed.getDate());
  return back === value ? value : null;
}

function studentKeyOf(name: string | null, id: string | null): string {
  const clean = (name || '').trim();
  if (id) return 'id:' + id;
  return 'name:' + clean;
}

/** 券龄：统一从 date 的本地零点倒推，避免服务器时区与用户看到的「今天」差一天 */
function couponAgeDays(createdAt: string | null, date: string): number {
  if (!createdAt) return 0;
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return 0;
  const start = new Date(date + 'T00:00:00').getTime();
  return Math.max(0, Math.round((start - created) / 86400000));
}

/**
 * 今日该催名单（服务端口径）：与前端原来的 buildItems 完全一致，
 * 差别只在这里能拿到整批数据，且券龄按调用方传来的自然日算。
 */
export function getActionList(reportId: number, dateInput?: string): ActionListPayload {
  const date = validDate(dateInput) ?? localDateKey();
  const windowRows = getWindowList(reportId);
  const depositRows = getDepositOverview(reportId).rows;

  const hoursKeys = new Set<string>();
  const depositKeys = new Set<string>();
  for (const row of windowRows) {
    if (row.remainingHours <= 10) hoursKeys.add(studentKeyOf(row.studentName, row.studentId));
  }
  for (const row of depositRows) {
    if (row.payStatus === '未支付') depositKeys.add(studentKeyOf(row.studentName, row.studentId));
  }

  const items: ActionListItem[] = [];
  for (const row of windowRows) {
    if (row.remainingHours > 10) continue;
    const key = studentKeyOf(row.studentName, row.studentId);
    const urgent = row.remainingHours <= 5;
    items.push({
      key: 'hours:' + key + ':' + (row.subject || ''),
      kind: 'hours',
      studentKey: key,
      studentName: row.studentName,
      studentId: row.studentId,
      owner: row.manager || '未分配',
      grade: row.grade,
      subject: row.subject,
      remainingHours: row.remainingHours,
      studentStatus: row.studentStatus,
      subjectStatus: row.subjectStatus,
      amount: null,
      ageDays: null,
      useStatus: null,
      alsoOther: depositKeys.has(key),
      rank: urgent ? 0 : 1,
      advice: urgent ? '本周内约谈续科' : '排续科沟通',
    });
  }
  for (const row of depositRows) {
    if (row.payStatus !== '未支付') continue;
    const key = studentKeyOf(row.studentName, row.studentId);
    const age = couponAgeDays(row.createdAt, date);
    items.push({
      key: 'deposit:' + row.id,
      kind: 'deposit',
      studentKey: key,
      studentName: row.studentName || '未关联学生',
      studentId: row.studentId,
      owner: row.employee || '未分配',
      grade: row.grade || row.intendedGrade,
      subject: null,
      remainingHours: null,
      studentStatus: null,
      subjectStatus: null,
      amount: row.amount,
      ageDays: age,
      useStatus: row.useStatus,
      alsoOther: hoursKeys.has(key),
      rank: 2,
      advice: age >= 7 ? '今天催付（建券超 7 天易流失）' : '提醒家长完成支付',
    });
  }
  items.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.kind === 'hours' && b.kind === 'hours') return (a.remainingHours ?? 0) - (b.remainingHours ?? 0);
    if (a.kind === 'deposit' && b.kind === 'deposit') return (b.ageDays ?? 0) - (a.ageDays ?? 0);
    return a.studentName.localeCompare(b.studentName, 'zh-CN');
  });

  const urgent5 = items.filter((item) => item.kind === 'hours' && item.rank === 0);
  const hours10 = items.filter((item) => item.kind === 'hours');
  const deposits = items.filter((item) => item.kind === 'deposit');
  const oldDeposits = deposits.filter((item) => (item.ageDays ?? 0) >= 7);
  const stats: ActionListStats = {
    urgent5: urgent5.length,
    hours10: hours10.length,
    hoursStudents: new Set(hours10.map((item) => item.studentKey)).size,
    depositCount: deposits.length,
    depositAmount: deposits.reduce((sum, item) => sum + (item.amount ?? 0), 0),
    oldDeposits: oldDeposits.length,
    students: new Set(items.map((item) => item.studentKey)).size,
    bothStudents: new Set(items.filter((item) => item.alsoOther).map((item) => item.studentKey)).size,
    bothItems: items.filter((item) => item.alsoOther).length,
  };
  return { date, items, stats };
}
