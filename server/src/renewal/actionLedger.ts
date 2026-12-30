import { renewalDb, SQL_NOW } from './db.js';
import { RenewalActionError } from './actionService.js';
import { getActionList, type ActionKind, type ActionListItem } from './actionList.js';
import { getRateStudents } from './analytics.js';
import { isoToday, planWindows } from './biPlan.js';
import { evaluateChurnRadar, type ChurnEvaluation } from './churnRadar.js';

export const ACTION_LEDGER_STATUSES = ['pending', 'contacted', 'scheduled', 'closed'] as const;
export type ActionLedgerStatus = (typeof ACTION_LEDGER_STATUSES)[number];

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
  updatedBy: number | null;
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

interface LedgerRow {
  user_id: number;
  action_key: string;
  source_report_id: number;
  action_date: string;
  student_id: string | null;
  student_name: string | null;
  kind: string | null;
  owner: string | null;
  assignee: string | null;
  status: ActionLedgerStatus;
  channel: string | null;
  note: string | null;
  next_follow_date: string | null;
  last_verified_date: string | null;
  last_verified_report_id: number | null;
  auto_closed: number;
  close_reason: string | null;
  closed_at: string | null;
  opened_at: string;
  updated_by: number | null;
  updated_at: string;
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return false;
  const pad = (n: number) => String(n).padStart(2, '0');
  return parsed.getFullYear() + '-' + pad(parsed.getMonth() + 1) + '-' + pad(parsed.getDate()) === value;
}

function assertDate(value: unknown, field: string): string {
  if (!validDate(value)) throw new RenewalActionError(`${field} 必须是 YYYY-MM-DD 格式的有效日期`);
  return value;
}

function optionalText(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new RenewalActionError(`${field} 必须是文本`);
  const text = value.trim();
  if (!text) return null;
  if (text.length > maxLength) throw new RenewalActionError(`${field} 不能超过 ${maxLength} 个字符`);
  return text;
}

export function assertOwnedReport(reportId: number, userId: number): void {
  if (!Number.isSafeInteger(reportId) || reportId <= 0) throw new RenewalActionError('reportId 必须是正整数');
  const row = renewalDb.prepare('SELECT id FROM renewal_report WHERE id = ? AND uploaded_by = ?').get(reportId, userId);
  if (!row) throw new RenewalActionError('报表批次不存在', 404);
}

function toRecord(row: LedgerRow): ActionLedgerRecord {
  return {
    actionKey: row.action_key,
    sourceReportId: row.source_report_id,
    actionDate: row.action_date,
    studentId: row.student_id,
    studentName: row.student_name,
    kind: row.kind,
    owner: row.owner,
    assignee: row.assignee,
    status: row.status,
    channel: row.channel,
    note: row.note,
    nextFollowDate: row.next_follow_date,
    lastVerifiedDate: row.last_verified_date,
    lastVerifiedReportId: row.last_verified_report_id,
    autoClosed: row.auto_closed === 1,
    closeReason: row.close_reason,
    closedAt: row.closed_at,
    openedAt: row.opened_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

function rowsForUser(userId: number): LedgerRow[] {
  return renewalDb
    .prepare('SELECT * FROM renewal_action_followup WHERE user_id = ? ORDER BY updated_at DESC, action_key ASC')
    .all(userId) as LedgerRow[];
}

function hasPlanRows(reportId: number, weekStart: string): boolean {
  return Boolean(
    renewalDb
      .prepare('SELECT 1 AS ok FROM renewal_plan_course WHERE report_id = ? AND week_start = ? LIMIT 1')
      .get(reportId, weekStart),
  );
}

/**
 * 自动验证前先确认这一期该动作的来源已经加载。缺少排课/续生数据时宁可保留未闭环，
 * 也不要把「没取到」误判成「风险已解除」。
 */
function verifiableKinds(reportId: number, date: string): Set<string> {
  const ready = new Set<string>();
  const wins = planWindows(date);
  const thisWeek = wins.find((w) => w.key === 'this');
  const lastWeek = wins.find((w) => w.key === 'last');
  if (thisWeek && hasPlanRows(reportId, thisWeek.start)) ready.add('hours');
  if (lastWeek && hasPlanRows(reportId, lastWeek.start)) ready.add('noPlan');
  if (getRateStudents(reportId).length > 0) ready.add('unrenewed');
  return ready;
}

/**
 * 下一周期自动验证：同一风险点到更晚日期/更新批次后不在本期行动清单里，视为条件解除并自动闭环。
 * 仅在对应来源确实有数据时执行；当天上课提醒、当前批次当天不自动关闭。
 */
function reconcile(userId: number, reportId: number, date: string, current: Map<string, ActionListItem>): void {
  const rows = rowsForUser(userId);
  if (rows.length === 0) return;
  const ready = verifiableKinds(reportId, date);
  let churn: ChurnEvaluation | null = null;
  if (rows.some((row) => row.status !== 'closed' && row.kind === 'churn')) {
    churn = evaluateChurnRadar(reportId, date);
    if (churn.radar.status === 'ready') ready.add('churn');
  }
  const markVerified = renewalDb.prepare(
    'UPDATE renewal_action_followup SET last_verified_date = ?, last_verified_report_id = ? WHERE user_id = ? AND action_key = ?',
  );
  const autoClose = renewalDb.prepare(
    `UPDATE renewal_action_followup SET status = 'closed', auto_closed = 1, close_reason = ?, closed_at = ${SQL_NOW}, next_follow_date = NULL, last_verified_date = ?, last_verified_report_id = ?, updated_at = ${SQL_NOW} WHERE user_id = ? AND action_key = ?`,
  );
  renewalDb.transaction(() => {
    for (const row of rows) {
      if (row.status === 'closed') continue;
      if (current.has(row.action_key)) {
        markVerified.run(date, reportId, userId, row.action_key);
        continue;
      }
      if (row.kind === 'classToday') continue;
      const isLaterCycle = row.source_report_id !== reportId || row.action_date < date;
      if (!isLaterCycle || !row.kind || !ready.has(row.kind)) continue;
      if (row.kind === 'churn') {
        // 流失雷达只凭正证据关单：实际课消恢复、重新正式排课，或余额已不在读。
        let reason: string | null = churn?.recovery.get(row.action_key) ?? null;
        const prefix = row.action_key.match(/^churn:(?:silent|low):/);
        if (!reason && prefix && churn?.radar.balanceSnapshotDate) {
          const pairKey = row.action_key.slice(prefix[0].length);
          if (!churn.activePairKeys.has(pairKey)) reason = 'balance_no_longer_active';
        }
        if (!reason) continue;
        autoClose.run(reason, date, reportId, userId, row.action_key);
        continue;
      }
      autoClose.run('next_cycle_absent', date, reportId, userId, row.action_key);
    }
  })();
}

export function getActionLedger(reportId: number, userId: number, rawDate: unknown): ActionLedgerPayload {
  assertOwnedReport(reportId, userId);
  const date = rawDate === undefined || rawDate === '' ? isoToday() : assertDate(rawDate, 'date');
  const list = getActionList(reportId, date);
  const current = new Map(list.items.map((item) => [item.key, item]));
  reconcile(userId, reportId, date, current);
  const rows = rowsForUser(userId);
  const records = rows.map(toRecord);
  const currentTracked = records.filter(
    (record) => current.has(record.actionKey) && record.kind !== 'classToday',
  ).length;
  const openRows = rows.filter((row) => row.status !== 'closed');
  const closedRows = rows.filter((row) => row.status === 'closed');
  const summary: ActionLedgerSummary = {
    total: rows.length,
    open: openRows.length,
    pending: rows.filter((row) => row.status === 'pending').length,
    contacted: rows.filter((row) => row.status === 'contacted').length,
    scheduled: rows.filter((row) => row.status === 'scheduled').length,
    closed: closedRows.length,
    autoClosed: closedRows.filter((row) => row.auto_closed === 1).length,
    overdue: openRows.filter((row) => row.next_follow_date !== null && row.next_follow_date < date).length,
    dueToday: openRows.filter((row) => row.next_follow_date === date).length,
    closureRate: rows.length > 0 ? Math.round((closedRows.length / rows.length) * 1000) / 10 : 0,
    trackedCurrent: currentTracked,
    currentItems: list.items.filter((item) => item.kind !== 'classToday').length,
  };
  return { reportId, date, records, summary };
}

export function saveActionLedger(reportId: number, userId: number, input: unknown): ActionLedgerRecord {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RenewalActionError('请求体必须是对象');
  const body = input as Record<string, unknown>;
  assertOwnedReport(reportId, userId);
  const date = assertDate(body.date ?? body.actionDate, 'date');
  const actionKey = optionalText(body.actionKey, 'actionKey', 200);
  if (!actionKey) throw new RenewalActionError('actionKey 不能为空');
  const status = body.status;
  if (typeof status !== 'string' || !(ACTION_LEDGER_STATUSES as readonly string[]).includes(status)) {
    throw new RenewalActionError('status 必须是 pending、contacted、scheduled 或 closed');
  }
  const assignee = optionalText(body.assignee, 'assignee', 64);
  const channel = optionalText(body.channel, 'channel', 32);
  const note = optionalText(body.note, 'note', 1000);
  let nextFollowDate: string | null = null;
  if (
    status !== 'closed' &&
    body.nextFollowDate !== undefined &&
    body.nextFollowDate !== null &&
    body.nextFollowDate !== ''
  ) {
    nextFollowDate = assertDate(body.nextFollowDate, 'nextFollowDate');
  }
  const list = getActionList(reportId, date);
  const item = list.items.find((candidate) => candidate.key === actionKey);
  if (!item) throw new RenewalActionError('这条行动已不在当前清单中，请刷新后再记录', 409);
  const kind: ActionKind = item.kind;
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_action_followup
      (user_id, action_key, source_report_id, action_date, student_id, student_name, kind, owner,
       assignee, status, channel, note, next_follow_date, auto_closed, close_reason, closed_at,
       opened_at, updated_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, CASE WHEN ? = 'closed' THEN ${SQL_NOW} ELSE NULL END, ${SQL_NOW}, ?, ${SQL_NOW}, ${SQL_NOW})
    ON CONFLICT(user_id, action_key) DO UPDATE SET
      source_report_id = excluded.source_report_id,
      action_date = excluded.action_date,
      student_id = excluded.student_id,
      student_name = excluded.student_name,
      kind = excluded.kind,
      owner = excluded.owner,
      assignee = excluded.assignee,
      status = excluded.status,
      channel = excluded.channel,
      note = excluded.note,
      next_follow_date = excluded.next_follow_date,
      auto_closed = 0,
      close_reason = excluded.close_reason,
      closed_at = excluded.closed_at,
      updated_by = excluded.updated_by,
      updated_at = ${SQL_NOW}
  `,
    )
    .run(
      userId,
      actionKey,
      reportId,
      date,
      item.studentId,
      item.studentName,
      kind,
      item.owner,
      assignee ?? item.owner,
      status,
      channel,
      note,
      nextFollowDate,
      status === 'closed' ? 'manual_closed' : null,
      status,
      userId,
    );
  const row = renewalDb
    .prepare('SELECT * FROM renewal_action_followup WHERE user_id = ? AND action_key = ?')
    .get(userId, actionKey) as LedgerRow | undefined;
  if (!row) throw new RenewalActionError('保存跟进失败', 500);
  return toRecord(row);
}
